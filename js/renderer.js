// ============================================================
// renderer.js — Horror Maze WebGL Renderer
//
// Handles all raw WebGL operations:
//   • Shader compilation and program linking
//   • GPU buffer creation  (positions, normals, UVs, indices)
//   • Procedural texture generation via Canvas 2D
//   • Per-frame state: viewport, clear, uniform upload
//   • New uniforms: u_flicker (torch stutter) and u_emissive (glow)
//   • Public buildPlane() so main.js can size the maze floor/ceiling
// ============================================================

class Renderer {
  constructor(canvas) {
    this.gl = canvas.getContext('webgl', { antialias: true, alpha: false });
    if (!this.gl) throw new Error('WebGL not supported.');

    const gl = this.gl;
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    this.program = this._compileProgram(VERTEX_SHADER_SRC, FRAGMENT_SHADER_SRC);
    gl.useProgram(this.program);

    this.uni  = this._getUniformLocations();
    this.attr = this._getAttributeLocations();

    this.textures = {};
    this.meshes   = {};

    this._buildTextures();
    this._buildMeshes();
  }

  // ── Shader compilation ────────────────────────────────────

  _compileShader(type, src) {
    const gl = this.gl;
    const s  = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      throw new Error('Shader error: ' + gl.getShaderInfoLog(s));
    return s;
  }

  _compileProgram(vs, fs) {
    const gl = this.gl;
    const p  = gl.createProgram();
    gl.attachShader(p, this._compileShader(gl.VERTEX_SHADER,   vs));
    gl.attachShader(p, this._compileShader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error('Program link error: ' + gl.getProgramInfoLog(p));
    return p;
  }

  _getUniformLocations() {
    const gl = this.gl, p = this.program;
    return {
      model:      gl.getUniformLocation(p, 'u_model'),
      view:       gl.getUniformLocation(p, 'u_view'),
      projection: gl.getUniformLocation(p, 'u_projection'),
      camPos:     gl.getUniformLocation(p, 'u_camPos'),
      lightDir:   gl.getUniformLocation(p, 'u_lightDir'),
      time:       gl.getUniformLocation(p, 'u_time'),
      texture:    gl.getUniformLocation(p, 'u_texture'),
      flicker:    gl.getUniformLocation(p, 'u_flicker'),   // NEW
      emissive:   gl.getUniformLocation(p, 'u_emissive'),  // NEW
      battery:    gl.getUniformLocation(p, 'u_battery'),   // NEW
    };
  }

  _getAttributeLocations() {
    const gl = this.gl;
    return {
      position: gl.getAttribLocation(this.program, 'a_position'),
      normal:   gl.getAttribLocation(this.program, 'a_normal'),
      texCoord: gl.getAttribLocation(this.program, 'a_texCoord'),
    };
  }

  // ── Procedural textures ───────────────────────────────────

  _uploadTexture(canvas2d) {
    const gl  = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas2d);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S,       gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T,       gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER,   gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER,   gl.LINEAR);
    return tex;
  }

  _buildTextures() {
    const S = 256;

    // ── Stone / concrete wall ──
    {
      const cv = document.createElement('canvas');
      cv.width = cv.height = S;
      const ctx = cv.getContext('2d');
      const img = ctx.createImageData(S, S);
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const i = y * S + x;
          // Base concrete grey
          const n  = Math.random() * 0.18;
          const n2 = Math.sin(x * 0.6) * Math.sin(y * 0.45) * 0.08;
          // Brick-line pattern
          const bx = (x % 48 === 0 || x % 48 === 1) ? -0.12 : 0;
          const by = (y % 24 === 0 || y % 24 === 1) ? -0.12 : 0;
          // Staggered brick offset
          const brickRow = Math.floor(y / 24);
          const bxOff = (brickRow % 2 === 0 && (x + 24) % 48 <= 1) ? -0.12 : 0;
          const v = 0.35 + n + n2 + bx + by + bxOff;
          const b = Math.max(0, Math.min(255, v * 210));
          img.data[i*4+0] = b * 0.82;
          img.data[i*4+1] = b * 0.78;
          img.data[i*4+2] = b * 0.75;
          img.data[i*4+3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      this.textures.stone = this._uploadTexture(cv);
    }

    // ── Dirty concrete floor ──
    {
      const cv = document.createElement('canvas');
      cv.width = cv.height = S;
      const ctx = cv.getContext('2d');
      const img = ctx.createImageData(S, S);
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const i   = y * S + x;
          const n   = Math.random() * 0.12;
          // Tile lines
          const tx  = (x % 64 < 2 || y % 64 < 2) ? -0.08 : 0;
          // Stain blotches
          const st  = Math.sin(x * 0.08 + 1.3) * Math.sin(y * 0.07 + 0.6) * 0.06;
          const v   = 0.28 + n + tx + st;
          const b   = Math.max(0, Math.min(255, v * 255));
          img.data[i*4+0] = b * 0.9;
          img.data[i*4+1] = b * 0.87;
          img.data[i*4+2] = b * 0.83;
          img.data[i*4+3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      this.textures.floor = this._uploadTexture(cv);
    }

    // ── Ceiling (darker, damp) ──
    {
      const cv = document.createElement('canvas');
      cv.width = cv.height = S;
      const ctx = cv.getContext('2d');
      const img = ctx.createImageData(S, S);
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const i = y * S + x;
          const n = Math.random() * 0.1;
          // Water-stain streaks
          const streak = Math.pow(Math.abs(Math.sin(x * 0.13)), 3) * 0.15;
          const v = 0.18 + n - streak;
          const b = Math.max(0, Math.min(255, v * 255));
          img.data[i*4+0] = b * 0.85;
          img.data[i*4+1] = b * 0.85;
          img.data[i*4+2] = b * 0.9;
          img.data[i*4+3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      this.textures.ceiling = this._uploadTexture(cv);
    }

    // ── Monster — near-black absorber with faint red veins ──
    {
      const cv = document.createElement('canvas');
      cv.width = cv.height = S;
      const ctx = cv.getContext('2d');
      const img = ctx.createImageData(S, S);
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const i    = y * S + x;
          const n    = Math.random() * 0.08;
          // Faint vein lines
          const vein = Math.max(0, Math.sin(x * 0.22 + y * 0.08) * 0.06);
          const v    = 0.05 + n;
          img.data[i*4+0] = Math.min(255, (v + vein) * 255); // R (slight red)
          img.data[i*4+1] = v * 140;
          img.data[i*4+2] = v * 140;
          img.data[i*4+3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      this.textures.monster = this._uploadTexture(cv);
    }

    // ── Exit door — dark metal with green emergency stripe ──
    {
      const cv = document.createElement('canvas');
      cv.width = cv.height = S;
      const ctx = cv.getContext('2d');
      // Dark base
      ctx.fillStyle = '#111a11';
      ctx.fillRect(0, 0, S, S);
      // Green emergency stripe
      ctx.fillStyle = '#1a5c1a';
      ctx.fillRect(0, S*0.15, S, S*0.08);
      ctx.fillRect(0, S*0.77, S, S*0.08);
      // EXIT text simulation (rough lines)
      ctx.strokeStyle = '#2a8a2a';
      ctx.lineWidth = 3;
      for (let l = 0; l < 6; l++) {
        ctx.beginPath();
        ctx.moveTo(S*0.1, S*0.35 + l*14);
        ctx.lineTo(S*0.9, S*0.35 + l*14);
        ctx.stroke();
      }
      // Rivet dots
      ctx.fillStyle = '#333';
      [[0.08,0.08],[0.92,0.08],[0.08,0.92],[0.92,0.92]].forEach(([rx,ry]) => {
        ctx.beginPath();
        ctx.arc(rx*S, ry*S, 6, 0, Math.PI*2);
        ctx.fill();
      });
      this.textures.exit = this._uploadTexture(cv);
    }
  }

  // ── Mesh builders ─────────────────────────────────────────

  _createMesh(positions, normals, texCoords, indices) {
    const gl = this.gl;
    const upload = (data) => {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      return buf;
    };
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
    return {
      posBuffer:   upload(positions),
      normBuffer:  upload(normals),
      uvBuffer:    upload(texCoords),
      indexBuffer: ib,
      count:       indices.length,
    };
  }

  /**
   * Flat grid plane — floor or ceiling.
   * tilesX × tilesZ quads, each split into 2 triangles via indices.
   * PUBLIC so main.js can call it once after maze creation.
   */
  buildPlane(w, d, tilesX, tilesZ, uvScale = 4) {
    const positions = [], normals = [], texCoords = [], indices = [];
    for (let z = 0; z <= tilesZ; z++) {
      for (let x = 0; x <= tilesX; x++) {
        positions.push(
          (x / tilesX) * w,
          0,
          (z / tilesZ) * d
        );
        normals.push(0, 1, 0);
        texCoords.push(
          (x / tilesX) * uvScale,
          (z / tilesZ) * uvScale
        );
      }
    }
    for (let z = 0; z < tilesZ; z++) {
      for (let x = 0; x < tilesX; x++) {
        const tl = z * (tilesX + 1) + x;
        const tr = tl + 1;
        const bl = tl + tilesX + 1;
        const br = bl + 1;
        indices.push(tl, bl, tr,  tr, bl, br);
      }
    }
    return this._createMesh(positions, normals, texCoords, indices);
  }

  /** Axis-aligned box — 6 faces × 4 verts = 24 verts, 36 indices. */
  _buildBox(w, h, d) {
    const hw = w/2, hh = h/2, hd = d/2;
    const faces = [
      { v:[[-hw,-hh, hd],[ hw,-hh, hd],[ hw, hh, hd],[-hw, hh, hd]], n:[0,0,1]  },
      { v:[[ hw,-hh,-hd],[-hw,-hh,-hd],[-hw, hh,-hd],[ hw, hh,-hd]], n:[0,0,-1] },
      { v:[[-hw,-hh,-hd],[-hw,-hh, hd],[-hw, hh, hd],[-hw, hh,-hd]], n:[-1,0,0] },
      { v:[[ hw,-hh, hd],[ hw,-hh,-hd],[ hw, hh,-hd],[ hw, hh, hd]], n:[1,0,0]  },
      { v:[[-hw, hh, hd],[ hw, hh, hd],[ hw, hh,-hd],[-hw, hh,-hd]], n:[0,1,0]  },
      { v:[[-hw,-hh,-hd],[ hw,-hh,-hd],[ hw,-hh, hd],[-hw,-hh, hd]], n:[0,-1,0] },
    ];
    const positions=[], normals=[], texCoords=[], indices=[];
    let base = 0;
    for (const face of faces) {
      for (const vp of face.v) { positions.push(...vp); normals.push(...face.n); }
      texCoords.push(0,0, 1,0, 1,1, 0,1);
      indices.push(base, base+1, base+2,  base, base+2, base+3);
      base += 4;
    }
    return this._createMesh(positions, normals, texCoords, indices);
  }

  _buildMeshes() {
    this.meshes.box  = this._buildBox(1, 1, 1); // scaled per draw call
    this.meshes.exit = this._buildBox(1, 1, 1); // same, different texture
  }

  // ── Bind a mesh to shader attributes ─────────────────────

  _bindMesh(mesh) {
    const gl = this.gl, a = this.attr;
    const bind = (buf, loc, size) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    bind(mesh.posBuffer,  a.position, 3);
    bind(mesh.normBuffer, a.normal,   3);
    bind(mesh.uvBuffer,   a.texCoord, 2);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indexBuffer);
  }

  // ── Public draw API ───────────────────────────────────────

  drawMesh(mesh, modelMatrix, texture) {
    const gl = this.gl;
    gl.uniformMatrix4fv(this.uni.model, false, modelMatrix);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    this._bindMesh(mesh);
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
  }

  /** Set emissive glow for the next draw call. Reset to (0,0,0) after. */
  setEmissive(r, g, b) {
    this.gl.uniform3f(this.uni.emissive, r, g, b);
  }

  /**
   * Called once per frame before any drawMesh calls.
   * @param {Camera} camera
   * @param {number} time      — elapsed seconds
   * @param {number} flicker   — 0=stable, 1=heavy flicker
   * @param {number} battery   — 0-1, dims the torch
   */
  beginFrame(camera, time, flicker = 0, battery = 1) {
    const gl     = this.gl;
    const canvas = gl.canvas;

    if (canvas.width  !== canvas.clientWidth ||
        canvas.height !== canvas.clientHeight) {
      canvas.width  = canvas.clientWidth;
      canvas.height = canvas.clientHeight;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);

    // Always re-assert the main program before setting uniforms.
    // The skinning shader (monster) or particle shader may have been
    // the last active program on the previous frame.
    gl.useProgram(this.program);

    gl.clearColor(0.0, 0.0, 0.01, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const aspect  = canvas.width / canvas.height;
    const view    = camera.getViewMatrix();
    const proj    = camera.getProjectionMatrix(aspect);
    const forward = camera.getForward();

    gl.uniformMatrix4fv(this.uni.view,       false, view);
    gl.uniformMatrix4fv(this.uni.projection, false, proj);
    gl.uniform3fv(this.uni.camPos,   camera.position);
    gl.uniform3fv(this.uni.lightDir, forward);
    gl.uniform1f(this.uni.time,      time);
    gl.uniform1f(this.uni.flicker,   flicker);
    gl.uniform1f(this.uni.battery,   battery);
    gl.uniform1i(this.uni.texture,   0);

    // Reset emissive to off by default
    this.setEmissive(0, 0, 0);
  }
}
