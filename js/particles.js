// ============================================================
// particles.js
// Two-layer WebGL particle system using POINT SPRITES.
//
// BUBBLES  — spawn continuously at the camera position,
//            rise upward with gentle horizontal drift,
//            fade out as they rise.
//
// DUST     — hundreds of tiny particles distributed in a
//            sphere around the camera, slowly drifting in
//            random directions, giving the water "presence".
//
// Both use a dedicated shader pair that sets gl_PointSize
// per-vertex and reads gl_PointCoord in the fragment shader
// to draw soft circular sprites — no textures needed.
// ============================================================

// ── Particle shaders ──────────────────────────────────────

const PARTICLE_VERT = `
attribute vec3  a_position;
attribute float a_alpha;
attribute float a_size;

uniform mat4 u_view;
uniform mat4 u_projection;

varying float v_alpha;

void main() {
  vec4 eyePos = u_view * vec4(a_position, 1.0);
  gl_Position = u_projection * eyePos;

  // Perspective-correct point size:
  // further away = smaller sprite (divides by eye-space Z depth)
  gl_PointSize = max(1.5, a_size * 90.0 / -eyePos.z);
  v_alpha = a_alpha;
}
`;

const PARTICLE_FRAG = `
precision mediump float;
varying float v_alpha;

void main() {
  // gl_PointCoord is UV space within the point sprite (0,0)→(1,1)
  vec2  coord = gl_PointCoord - vec2(0.5);
  float r     = length(coord);

  // Discard pixels outside the circle
  if (r > 0.5) discard;

  // Soft edge: bright centre, transparent edge
  float soft = smoothstep(0.5, 0.15, r);
  // Slightly iridescent: shift colour toward white at centre
  vec3 col = mix(vec3(0.6, 0.88, 1.0), vec3(1.0, 1.0, 1.0), soft * 0.4);

  gl_FragColor = vec4(col, v_alpha * soft);
}
`;

// ── ParticleSystem class ──────────────────────────────────

class ParticleSystem {
  /**
   * @param {WebGLRenderingContext} gl  — shared GL context from Renderer
   * @param {number} maxBubbles         — max simultaneous bubble particles
   * @param {number} maxDust            — max simultaneous dust particles
   */
  constructor(gl, maxBubbles = 120, maxDust = 300) {
    this.gl         = gl;
    this.maxBubbles = maxBubbles;
    this.maxDust    = maxDust;

    // Compile the dedicated particle shader program
    this.program = this._compileProgram();
    gl.useProgram(this.program);

    // Uniform/attribute locations
    this.uni  = {
      view:       gl.getUniformLocation(this.program, 'u_view'),
      projection: gl.getUniformLocation(this.program, 'u_projection'),
    };
    this.attr = {
      position: gl.getAttribLocation(this.program, 'a_position'),
      alpha:    gl.getAttribLocation(this.program, 'a_alpha'),
      size:     gl.getAttribLocation(this.program, 'a_size'),
    };

    // ── Bubble pool ──
    // Each bubble: { x, y, z, vx, vy, vz, life, maxLife, size }
    this.bubbles     = [];
    this.bubbleTimer = 0;

    // GPU buffers for bubble attributes (updated every frame = DYNAMIC_DRAW)
    this.bubblePosBuf   = gl.createBuffer();
    this.bubbleAlphaBuf = gl.createBuffer();
    this.bubbleSizeBuf  = gl.createBuffer();

    // ── Dust pool ──
    // Pre-spawn all dust particles, distributed in a sphere around origin
    this.dust = this._initDust(maxDust);

    this.dustPosBuf   = gl.createBuffer();
    this.dustAlphaBuf = gl.createBuffer();
    this.dustSizeBuf  = gl.createBuffer();
  }

  // ── Shader helpers ────────────────────────────────────────

  _compileShader(type, src) {
    const gl     = this.gl;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error('Particle shader error: ' + gl.getShaderInfoLog(shader));
    }
    return shader;
  }

  _compileProgram() {
    const gl   = this.gl;
    const prog = gl.createProgram();
    gl.attachShader(prog, this._compileShader(gl.VERTEX_SHADER,   PARTICLE_VERT));
    gl.attachShader(prog, this._compileShader(gl.FRAGMENT_SHADER, PARTICLE_FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error('Particle program link error: ' + gl.getProgramInfoLog(prog));
    }
    return prog;
  }

  // ── Dust initialisation ───────────────────────────────────

  _initDust(count) {
    const particles = [];
    for (let i = 0; i < count; i++) {
      // Spread dust in a sphere of radius ~12 around the origin
      const r     = 8 + Math.random() * 8;
      const theta = Math.random() * Math.PI * 2;
      const phi   = Math.acos(2 * Math.random() - 1);
      particles.push({
        x:    r * Math.sin(phi) * Math.cos(theta),
        y:   -4 + (Math.random() - 0.5) * 8,   // scattered vertically in scene
        z:    r * Math.sin(phi) * Math.sin(theta),
        // Slow random drift velocity
        vx:  (Math.random() - 0.5) * 0.1,
        vy:  (Math.random() - 0.5) * 0.05,
        vz:  (Math.random() - 0.5) * 0.1,
        // Random size and opacity for depth variety
        size:  0.03 + Math.random() * 0.04,
        alpha: 0.15 + Math.random() * 0.25,
        phase: Math.random() * Math.PI * 2,   // for alpha pulsing
      });
    }
    return particles;
  }

  // ── Bubble spawning ───────────────────────────────────────

  _spawnBubble(camPos) {
    if (this.bubbles.length >= this.maxBubbles) return;
    // Spawn near the camera with a small random offset
    this.bubbles.push({
      x:    camPos[0] + (Math.random() - 0.5) * 0.4,
      y:    camPos[1] + (Math.random() - 0.3) * 0.3,
      z:    camPos[2] + (Math.random() - 0.5) * 0.4,
      vx:   (Math.random() - 0.5) * 0.3,  // gentle horizontal drift
      vy:   0.6 + Math.random() * 0.8,    // rise speed (positive Y = up)
      vz:   (Math.random() - 0.5) * 0.3,
      life:    0,
      maxLife: 2.5 + Math.random() * 2.0, // seconds before disappearing
      size:    0.04 + Math.random() * 0.06,
    });
  }

  // ── Per-frame update ──────────────────────────────────────

  update(dt, elapsed, camPos) {
    // Spawn new bubbles on a timer
    this.bubbleTimer -= dt;
    if (this.bubbleTimer <= 0) {
      this._spawnBubble(camPos);
      this._spawnBubble(camPos); // two at a time for visual richness
      this.bubbleTimer = 0.12 + Math.random() * 0.1;
    }

    // Advance bubbles
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i];
      b.life += dt;
      if (b.life >= b.maxLife) {
        this.bubbles.splice(i, 1);
        continue;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;
      // Wobble: small horizontal sine wave (translate transform)
      b.x += Math.sin(b.life * 3.0 + i) * 0.01;
    }

    // Drift dust particles — wrap them around the camera so they
    // always feel local (infinite ambient field effect)
    const WRAP = 12;
    for (const d of this.dust) {
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      // Keep dust within a cube around the camera
      if (Math.abs(d.x - camPos[0]) > WRAP) d.x = camPos[0] + (Math.random() - 0.5) * WRAP * 2;
      if (Math.abs(d.y - camPos[1]) > WRAP * 0.5) d.y = camPos[1] + (Math.random() - 0.5) * WRAP;
      if (Math.abs(d.z - camPos[2]) > WRAP) d.z = camPos[2] + (Math.random() - 0.5) * WRAP * 2;
      // Gentle alpha pulse for shimmering effect
      d.alpha = 0.12 + Math.abs(Math.sin(elapsed * 0.8 + d.phase)) * 0.2;
    }
  }

  // ── Upload a Float32Array to a buffer ─────────────────────

  _upload(buffer, data, usage) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), usage);
  }

  // ── Bind a float attribute ─────────────────────────────────

  _bindAttrib(loc, buffer, size) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
  }

  // ── Render both particle layers ───────────────────────────

  draw(view, projection) {
    const gl = this.gl;

    // Switch to particle shader
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.uni.view,       false, view);
    gl.uniformMatrix4fv(this.uni.projection, false, projection);

    // Enable additive-ish blending for glowing particle look
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);   // additive blending

    // ── 1. Draw dust ──
    if (this.dust.length > 0) {
      const posArr   = [], alphaArr = [], sizeArr = [];
      for (const d of this.dust) {
        posArr.push(d.x, d.y, d.z);
        alphaArr.push(d.alpha);
        sizeArr.push(d.size);
      }
      this._upload(this.dustPosBuf,   posArr,   gl.DYNAMIC_DRAW);
      this._upload(this.dustAlphaBuf, alphaArr, gl.DYNAMIC_DRAW);
      this._upload(this.dustSizeBuf,  sizeArr,  gl.DYNAMIC_DRAW);

      this._bindAttrib(this.attr.position, this.dustPosBuf,   3);
      this._bindAttrib(this.attr.alpha,    this.dustAlphaBuf, 1);
      this._bindAttrib(this.attr.size,     this.dustSizeBuf,  1);

      gl.drawArrays(gl.POINTS, 0, this.dust.length);
    }

    // ── 2. Draw bubbles ──
    if (this.bubbles.length > 0) {
      const posArr = [], alphaArr = [], sizeArr = [];
      for (const b of this.bubbles) {
        const t     = b.life / b.maxLife;
        const alpha = t < 0.1
          ? t * 10              // fade in
          : t > 0.7
            ? (1 - t) / 0.3    // fade out
            : 1.0;
        posArr.push(b.x, b.y, b.z);
        alphaArr.push(alpha * 0.7);
        sizeArr.push(b.size * (1 + t * 0.5)); // grow slightly as they rise
      }
      this._upload(this.bubblePosBuf,   posArr,   gl.DYNAMIC_DRAW);
      this._upload(this.bubbleAlphaBuf, alphaArr, gl.DYNAMIC_DRAW);
      this._upload(this.bubbleSizeBuf,  sizeArr,  gl.DYNAMIC_DRAW);

      this._bindAttrib(this.attr.position, this.bubblePosBuf,   3);
      this._bindAttrib(this.attr.alpha,    this.bubbleAlphaBuf, 1);
      this._bindAttrib(this.attr.size,     this.bubbleSizeBuf,  1);

      gl.drawArrays(gl.POINTS, 0, this.bubbles.length);
    }

    // Restore normal alpha blending for subsequent draw calls
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }
}
