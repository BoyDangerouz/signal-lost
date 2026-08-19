// ============================================================
// skinning-shaders.js
//
// Separate shader program specifically for skinned mesh rendering.
// Loaded alongside the existing shaders.js (which handles the
// static maze geometry). The skinning program runs GPU-side
// skeletal animation — each vertex's final position is computed
// by blending up to 4 bone transforms weighted by the skin weights.
//
// MAX_BONES 64 covers every Mixamo character comfortably.
// Increase if your model has more (check bone count in Blender).
// ============================================================

const SKINNING_VERT = `
precision mediump float;

// Standard mesh attributes
attribute vec3 a_position;
attribute vec3 a_normal;
attribute vec2 a_texCoord;

// Skinning attributes — added on top of the base attributes
attribute vec4 a_joints;   // indices into u_boneMatrices (up to 4 bones)
attribute vec4 a_weights;  // blend weights (must sum to 1.0)

// MVP matrices
uniform mat4 u_model;
uniform mat4 u_view;
uniform mat4 u_projection;

// Bone matrix palette — one mat4 per joint, updated every frame.
// The GPU reads the 4 bone matrices for each vertex and blends them.
// This is the core of skeletal animation: each bone transforms the
// vertex from bind-pose space to animated world space.
#define MAX_BONES 64
uniform mat4 u_boneMatrices[MAX_BONES];

// Outputs
varying vec3 v_worldPos;
varying vec3 v_normal;
varying vec2 v_texCoord;

void main() {
  // ── Compute the blended skin matrix ──
  // Each vertex can be influenced by up to 4 bones.
  // The skin matrix is the weighted sum of those 4 bone matrices.
  mat4 skinMatrix =
    u_boneMatrices[int(a_joints.x)] * a_weights.x +
    u_boneMatrices[int(a_joints.y)] * a_weights.y +
    u_boneMatrices[int(a_joints.z)] * a_weights.z +
    u_boneMatrices[int(a_joints.w)] * a_weights.w;

  // ── Transform through the full pipeline ──
  // skinMatrix puts the vertex into animated model space.
  // u_model then places the whole character in world space.
  vec4 skinnedPos    = skinMatrix * vec4(a_position, 1.0);
  vec4 worldPos      = u_model * skinnedPos;
  v_worldPos         = worldPos.xyz;

  // Transform normal through skin matrix (no translation — use mat3)
  vec3 skinnedNormal = mat3(skinMatrix) * a_normal;
  v_normal           = normalize(mat3(u_model) * skinnedNormal);

  v_texCoord  = a_texCoord;
  gl_Position = u_projection * u_view * worldPos;
}
`;

// Fragment shader is nearly identical to the main horror shader —
// same fog, same torch, same flicker. Kept separate so we can
// tune the monster's look independently (e.g. red eye emissive).
const SKINNING_FRAG = `
precision mediump float;

varying vec3 v_worldPos;
varying vec3 v_normal;
varying vec2 v_texCoord;

uniform sampler2D u_texture;
uniform vec3  u_camPos;
uniform vec3  u_lightDir;
uniform float u_time;
uniform float u_flicker;
uniform float u_battery;
uniform vec3  u_emissive;

const vec3  FOG_COLOR   = vec3(0.0, 0.0, 0.012);
const float FOG_DENSITY = 0.035;
const float LIGHT_INNER = 0.70;
const float LIGHT_OUTER = 0.40;
const float MAX_DIST    = 30.0;
const vec3  LIGHT_COLOR = vec3(1.0, 0.90, 0.75);

void main() {
  vec4 texColor = texture2D(u_texture, v_texCoord);

  vec3  toFrag     = normalize(v_worldPos - u_camPos);
  float spotDot    = dot(toFrag, normalize(u_lightDir));
  float spotInt    = smoothstep(LIGHT_OUTER, LIGHT_INNER, spotDot);

  float dist       = length(v_worldPos - u_camPos);
  float distFactor = clamp(1.0 - dist / MAX_DIST, 0.0, 1.0);
  distFactor      *= distFactor;
  spotInt         *= distFactor;

  float n1 = fract(sin(u_time * 127.3) * 43758.5);
  float n2 = fract(sin(u_time * 91.7 + 0.42) * 12345.6);
  float flicker = u_flicker * (n1 * 0.6 + n2 * 0.4);
  spotInt *= max(0.02, 1.0 - flicker * 1.2);
  spotInt *= u_battery;

  vec3  norm = normalize(v_normal);
  float diff = max(dot(norm, -normalize(u_lightDir)), 0.0) * spotInt;

  vec3 ambient = vec3(0.12, 0.10, 0.13);
  vec3 lit     = texColor.rgb * (ambient + diff * LIGHT_COLOR);
  lit         += u_emissive;

  float fogFactor = exp(-FOG_DENSITY * dist);
  vec3  final     = mix(FOG_COLOR, lit, clamp(fogFactor, 0.0, 1.0));

  gl_FragColor = vec4(final, texColor.a);
}
`;

// ── SkinningRenderer class ────────────────────────────────
// Compiles the skinning shader program and provides a
// draw method for SkinnedModel instances.

class SkinningRenderer {
  constructor(gl) {
    this.gl      = gl;
    this.program = this._compile();
    this.uni     = this._uniforms();
    this.attr    = this._attributes();
  }

  _compileShader(type, src) {
    const gl = this.gl;
    const s  = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      throw new Error('Skin shader error:\n' + gl.getShaderInfoLog(s));
    return s;
  }

  _compile() {
    const gl = this.gl;
    const p  = gl.createProgram();
    gl.attachShader(p, this._compileShader(gl.VERTEX_SHADER,   SKINNING_VERT));
    gl.attachShader(p, this._compileShader(gl.FRAGMENT_SHADER, SKINNING_FRAG));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error('Skin program link:\n' + gl.getProgramInfoLog(p));
    return p;
  }

  _uniforms() {
    const gl = this.gl, p = this.program;
    return {
      model:        gl.getUniformLocation(p, 'u_model'),
      view:         gl.getUniformLocation(p, 'u_view'),
      projection:   gl.getUniformLocation(p, 'u_projection'),
      boneMatrices: gl.getUniformLocation(p, 'u_boneMatrices'),
      camPos:       gl.getUniformLocation(p, 'u_camPos'),
      lightDir:     gl.getUniformLocation(p, 'u_lightDir'),
      time:         gl.getUniformLocation(p, 'u_time'),
      flicker:      gl.getUniformLocation(p, 'u_flicker'),
      battery:      gl.getUniformLocation(p, 'u_battery'),
      emissive:     gl.getUniformLocation(p, 'u_emissive'),
      texture:      gl.getUniformLocation(p, 'u_texture'),
    };
  }

  _attributes() {
    const gl = this.gl, p = this.program;
    return {
      position: gl.getAttribLocation(p, 'a_position'),
      normal:   gl.getAttribLocation(p, 'a_normal'),
      texCoord: gl.getAttribLocation(p, 'a_texCoord'),
      joints:   gl.getAttribLocation(p, 'a_joints'),
      weights:  gl.getAttribLocation(p, 'a_weights'),
    };
  }

  /**
   * Draw a SkinnedModel.
   * Call this every frame after renderer.beginFrame() has set
   * the shared camera uniforms on the main program.
   *
   * @param {SkinnedModel} model
   * @param {Float32Array} viewMatrix
   * @param {Float32Array} projMatrix
   * @param {Array}        position    — [x, y, z] world position
   * @param {number}       rotY        — world-space yaw (radians)
   * @param {number}       time
   * @param {number}       flicker
   * @param {number}       battery
   * @param {Array}        camPos
   * @param {Array}        lightDir
   * @param {Array}        emissive    — [r,g,b] additive glow
   */
  draw(model, viewMatrix, projMatrix, position, rotY, time, flicker, battery, camPos, lightDir, emissive = [0,0,0]) {
    const gl = this.gl;

    if (!model.resolvedTexture) return; // texture still loading

    gl.useProgram(this.program);

    // Build model matrix: translate to world position, rotate, scale.
    // Mixamo exports in centimetres — Blender imports at 0.01 to convert
    // to metres but doesn't always bake that scale into the glTF vertices.
    // The 0.012 scale here makes the Mutant ~2.5m tall in the maze (walls=3.5m).
    const modelMat = mat4.create();
    mat4.translate(modelMat, modelMat, position);
    mat4.rotateY(modelMat, modelMat, rotY);
    // Blender exports Mixamo with Z-up skeleton orientation even with +Y Up ticked.
    // -90deg X rotation corrects "walking on the wall" to "standing on the floor".
    mat4.rotateX(modelMat, modelMat, Math.PI / 2);
    mat4.scale(modelMat, modelMat, [0.012, 0.012, 0.012]);

    // Upload matrices
    gl.uniformMatrix4fv(this.uni.model,        false, modelMat);
    gl.uniformMatrix4fv(this.uni.view,         false, viewMatrix);
    gl.uniformMatrix4fv(this.uni.projection,   false, projMatrix);
    gl.uniformMatrix4fv(this.uni.boneMatrices, false, model.getBoneMatrices());

    // Lighting and atmosphere uniforms
    gl.uniform3fv(this.uni.camPos,   camPos);
    gl.uniform3fv(this.uni.lightDir, lightDir);
    gl.uniform1f(this.uni.time,      time);
    gl.uniform1f(this.uni.flicker,   flicker);
    gl.uniform1f(this.uni.battery,   battery);
    gl.uniform3fv(this.uni.emissive, emissive);
    gl.uniform1i(this.uni.texture,   0);

    // Bind texture
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, model.resolvedTexture);

    // Bind vertex buffers
    const m = model.gpuMesh;
    const a = this.attr;

    const bindF32 = (buf, loc, size) => {
      if (buf === null || loc === -1) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    const bindU8 = (buf, loc, size) => {
      if (buf === null || loc === -1) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.UNSIGNED_BYTE, false, 0, 0);
    };

    bindF32(m.positionBuf, a.position, 3);
    bindF32(m.normalBuf,   a.normal,   3);
    bindF32(m.uvBuf,       a.texCoord, 2);
    bindU8( m.jointBuf,    a.joints,   4);  // bone indices as unsigned bytes
    bindF32(m.weightBuf,   a.weights,  4);

    // Draw using indexed geometry (gl.drawElements — assignment requirement)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.indexBuf);
    gl.drawElements(gl.TRIANGLES, m.indexCount, m.indexType, 0);

    // CRITICAL: disable the joint and weight attrib slots after drawing.
    // WebGL keeps vertex attrib enabled-state global — if slots 3 & 4 stay
    // enabled after this shader runs, the main maze shader's draw calls next
    // frame will read garbage data from those slots causing visible glitching.
    if (a.joints  !== -1) gl.disableVertexAttribArray(a.joints);
    if (a.weights !== -1) gl.disableVertexAttribArray(a.weights);
  }
}
