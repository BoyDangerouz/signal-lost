// ============================================================
// gltf-loader.js — Binary glTF (.glb) loader for WebGL
//
// Reads a .glb file and extracts everything needed to render
// a skinned, animated 3D character in raw WebGL:
//
//   • Mesh geometry  : positions, normals, UVs, bone indices, bone weights
//   • Skeleton       : bone hierarchy, inverse bind matrices
//   • Animations     : named clips, per-bone keyframe channels
//   • Texture        : base colour image
//
// No dependencies beyond gl-matrix (already loaded).
//
// USAGE:
//   const model = await GLTFLoader.load('monster.glb', gl);
//   // each frame:
//   model.update(deltaTime, 'walk');   // advance animation
//   model.getBoneMatrices();           // Float32Array for shader
// ============================================================

class GLTFLoader {

  // ── Public entry point ──────────────────────────────────
  /**
   * Fetches, parses and uploads a .glb file to the GPU.
   * @param {string}                   url  — path to the .glb file
   * @param {WebGLRenderingContext}     gl
   * @returns {Promise<SkinnedModel>}
   */
  static async load(url, gl) {
    const buffer = await fetch(url).then(r => r.arrayBuffer());
    return GLTFLoader._parse(buffer, gl);
  }

  // ── GLB binary container ─────────────────────────────────
  // A .glb file is a simple wrapper:
  //   Bytes 0-11  : header  (magic 0x46546C67, version, total length)
  //   Bytes 12+   : chunks  (JSON chunk, then binary chunk)
  static _parse(buffer, gl) {
    const view = new DataView(buffer);

    // Validate magic number "glTF"
    const magic = view.getUint32(0, true);
    if (magic !== 0x46546C67) throw new Error('Not a valid GLB file.');

    // JSON chunk
    const jsonChunkLen  = view.getUint32(12, true);
    const jsonBytes     = new Uint8Array(buffer, 20, jsonChunkLen);
    const json          = JSON.parse(new TextDecoder().decode(jsonBytes));

    // Binary chunk (starts after JSON chunk header = 20 + jsonChunkLen + 8)
    const binOffset = 20 + jsonChunkLen + 8;
    const bin       = buffer.slice(binOffset);

    return GLTFLoader._build(json, bin, gl);
  }

  // ── Accessor reader ──────────────────────────────────────
  // glTF stores all typed arrays indirectly via "accessors".
  // An accessor points to a bufferView which points into the binary chunk.
  static _readAccessor(json, bin, accessorIndex) {
    if (accessorIndex === undefined || accessorIndex === null) return null;

    const acc    = json.accessors[accessorIndex];
    const bv     = json.bufferViews[acc.bufferView];
    const offset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const count  = acc.count;

    // Component count per element
    const SIZES = { SCALAR:1, VEC2:2, VEC3:3, VEC4:4, MAT4:16 };
    const size  = SIZES[acc.type];

    // Typed array based on componentType
    const TYPE_MAP = {
      5120: Int8Array,    5121: Uint8Array,
      5122: Int16Array,   5123: Uint16Array,
      5125: Uint32Array,  5126: Float32Array,
    };
    const TypedArray = TYPE_MAP[acc.componentType];
    return new TypedArray(bin, offset, count * size);
  }

  // ── Main builder ──────────────────────────────────────────
  static _build(json, bin, gl) {
    // ── 1. Mesh geometry ──
    // Take the first primitive of the first mesh
    const prim     = json.meshes[0].primitives[0];
    const attrs    = prim.attributes;

    const positions = GLTFLoader._readAccessor(json, bin, attrs.POSITION);
    const normals   = GLTFLoader._readAccessor(json, bin, attrs.NORMAL);
    const uvs       = GLTFLoader._readAccessor(json, bin, attrs.TEXCOORD_0);
    const joints    = GLTFLoader._readAccessor(json, bin, attrs.JOINTS_0);   // bone indices (4 per vertex)
    const weights   = GLTFLoader._readAccessor(json, bin, attrs.WEIGHTS_0);  // bone weights (4 per vertex)
    const indices   = GLTFLoader._readAccessor(json, bin, prim.indices);

    // ── 2. Texture ──
    let texture = null;
    if (prim.material !== undefined) {
      const mat = json.materials[prim.material];
      const texIdx = mat?.pbrMetallicRoughness?.baseColorTexture?.index;
      if (texIdx !== undefined) {
        const imgIdx = json.textures[texIdx].source;
        const imgBV  = json.bufferViews[json.images[imgIdx].bufferView];
        const imgData = new Uint8Array(bin, imgBV.byteOffset || 0, imgBV.byteLength);
        texture = GLTFLoader._uploadImageData(gl, imgData);
      }
    }

    // ── 3. Skeleton (skin) ──
    // inverseBindMatrices: one mat4 per joint, transforms from model
    // space into the bone's local space at bind pose
    const skin = json.skins ? json.skins[0] : null;
    let inverseBindMatrices = [];
    let joints_arr = [];

    if (skin) {
      joints_arr = skin.joints; // array of node indices for each bone
      const ibmData = GLTFLoader._readAccessor(json, bin, skin.inverseBindMatrices);
      // Each mat4 is 16 floats — split into per-bone matrices
      for (let i = 0; i < joints_arr.length; i++) {
        inverseBindMatrices.push(ibmData.slice(i * 16, i * 16 + 16));
      }
    }

    // ── 4. Animations ──
    const animations = {};
    if (json.animations) {
      for (const anim of json.animations) {
        const clip = { name: anim.name || 'default', duration: 0, channels: {} };

        for (const ch of anim.channels) {
          const sampler   = anim.samplers[ch.sampler];
          const nodeIndex = ch.target.node;
          const path      = ch.target.path; // 'translation', 'rotation', 'scale'

          const times  = GLTFLoader._readAccessor(json, bin, sampler.input);
          const values = GLTFLoader._readAccessor(json, bin, sampler.output);

          // Map glTF node index → bone index in our joint array
          const boneIdx = joints_arr.indexOf(nodeIndex);
          if (boneIdx === -1) continue; // not a skinned bone

          if (!clip.channels[boneIdx]) clip.channels[boneIdx] = {};
          clip.channels[boneIdx][path] = {
            times:  Array.from(times),
            values: Array.from(values),
            interp: sampler.interpolation || 'LINEAR',
          };
          clip.duration = Math.max(clip.duration, times[times.length - 1]);
        }

        animations[clip.name] = clip;
      }
    }

    // ── 5. Upload mesh to GPU ──
    const gpuMesh = GLTFLoader._uploadMesh(gl, positions, normals, uvs, joints, weights, indices);

    // ── 6. Build rest-pose transforms for each joint ──
    // glTF stores the rest pose as TRS on each node
    const restPoses = joints_arr.map(nodeIdx => {
      const node = json.nodes[nodeIdx];
      return {
        translation: node.translation || [0, 0, 0],
        rotation:    node.rotation    || [0, 0, 0, 1], // quaternion xyzw
        scale:       node.scale       || [1, 1, 1],
        children:    (node.children || []).map(ci => joints_arr.indexOf(ci)),
        parent:      -1, // filled below
      };
    });

    // Fill parent references
    for (let i = 0; i < restPoses.length; i++) {
      for (const childIdx of restPoses[i].children) {
        if (childIdx !== -1) restPoses[childIdx].parent = i;
      }
    }

    return new SkinnedModel(
      gl, gpuMesh, texture,
      restPoses, inverseBindMatrices, animations,
      indices.length
    );
  }

  // ── Upload vertex buffers ─────────────────────────────────
  static _uploadMesh(gl, positions, normals, uvs, joints, weights, indices) {
    const buf = (data, isDynamic) => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, isDynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      return b;
    };
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);

    // Use Uint32Array if index count > 65535, else Uint16Array
    const idxData = indices.length > 65535
      ? new Uint32Array(indices)
      : new Uint16Array(indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idxData, gl.STATIC_DRAW);

    return {
      positionBuf: buf(new Float32Array(positions)),
      normalBuf:   buf(new Float32Array(normals)),
      uvBuf:       uvs ? buf(new Float32Array(uvs)) : null,
      jointBuf:    joints  ? buf(new Uint8Array(joints))      : null,
      weightBuf:   weights ? buf(new Float32Array(weights))   : null,
      indexBuf:    ib,
      indexCount:  indices.length,
      indexType:   indices.length > 65535 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
    };
  }

  // ── Upload image blob as WebGL texture ───────────────────
  static _uploadImageData(gl, bytes) {
    return new Promise(resolve => {
      const blob = new Blob([bytes]);
      const url  = URL.createObjectURL(blob);
      const img  = new Image();
      img.onload = () => {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        URL.revokeObjectURL(url);
        resolve(tex);
      };
      img.src = url;
    });
  }
}

// ============================================================
// SkinnedModel — manages playback state and bone matrix maths
//
// Each frame:
//   1. Advance animation clock
//   2. Sample keyframes for each bone (lerp translations, slerp rotations)
//   3. Build global bone matrices by traversing hierarchy (parent * local)
//   4. Multiply by inverse bind matrix (brings verts from bind pose to animated)
//   5. Upload flat Float32Array to u_boneMatrices in shader
// ============================================================

class SkinnedModel {
  constructor(gl, gpuMesh, texture, restPoses, inverseBindMatrices, animations, indexCount) {
    this.gl                   = gl;
    this.gpuMesh              = gpuMesh;
    this.texture              = texture;          // may be a Promise if image was embedded
    this.resolvedTexture      = null;
    this.restPoses            = restPoses;
    this.inverseBindMatrices  = inverseBindMatrices;
    this.animations           = animations;
    this.numBones             = restPoses.length;
    this.indexCount           = indexCount;

    // Animation state
    this.currentClip   = null;
    this.currentTime   = 0;
    this.clipName      = '';
    this.blendFrom     = null;   // previous clip during crossfade
    this.blendTime     = 0;
    this.blendDuration = 0.25;   // seconds to crossfade between clips

    // Pre-allocate bone matrix arrays (avoids GC pressure every frame)
    this.localMatrices  = Array.from({ length: this.numBones }, () => mat4.create());
    this.globalMatrices = Array.from({ length: this.numBones }, () => mat4.create());
    this.skinMatrices   = Array.from({ length: this.numBones }, () => mat4.create());
    this.flatMatrices   = new Float32Array(this.numBones * 16);

    // Resolve texture Promise if needed
    if (texture && texture.then) {
      texture.then(t => { this.resolvedTexture = t; });
    } else {
      this.resolvedTexture = texture;
    }

    // Start first available animation
    const firstClip = Object.keys(animations)[0];
    if (firstClip) this.playAnimation(firstClip);
  }

  // ── Animation control ─────────────────────────────────────

  /**
   * Switch to a named animation clip with optional crossfade blending.
   * @param {string}  name     — animation name from the glTF file
   * @param {boolean} blend    — crossfade from current clip (default true)
   */
  playAnimation(name, blend = true) {
    if (name === this.clipName) return;
    const clip = this.animations[name];
    if (!clip) { console.warn(`Animation "${name}" not found.`); return; }

    if (blend && this.currentClip) {
      this.blendFrom = { clip: this.currentClip, time: this.currentTime };
      this.blendTime = 0;
    }

    this.currentClip = clip;
    this.currentTime = 0;
    this.clipName    = name;
  }

  // ── Per-frame update ──────────────────────────────────────

  update(dt) {
    if (!this.currentClip) return;

    this.currentTime += dt;
    // Loop animation
    if (this.currentTime > this.currentClip.duration) {
      this.currentTime = this.currentTime % this.currentClip.duration;
    }

    // Advance blend timer
    if (this.blendFrom) {
      this.blendTime += dt;
      this.blendFrom.time += dt;
      if (this.blendTime >= this.blendDuration) this.blendFrom = null;
    }

    this._computeBoneMatrices();
  }

  // ── Bone matrix computation ───────────────────────────────

  _computeBoneMatrices() {
    const clip     = this.currentClip;
    const t        = this.currentTime;
    const blendW   = this.blendFrom
      ? Math.min(1, this.blendTime / this.blendDuration)
      : 1.0;

    // ── Step 1: Build local matrix for each bone ──
    for (let i = 0; i < this.numBones; i++) {
      const rest = this.restPoses[i];

      // Sample animated TRS for this bone at current time
      let translation = rest.translation.slice();
      let rotation    = rest.rotation.slice();   // quaternion [x,y,z,w]
      let scale       = rest.scale.slice();

      const ch = clip.channels[i];
      if (ch) {
        if (ch.translation) translation = _sampleVec3(ch.translation, t);
        if (ch.rotation)    rotation    = _sampleQuat(ch.rotation,    t);
        if (ch.scale)       scale       = _sampleVec3(ch.scale,       t);
      }

      // Crossfade: blend with the previous clip's sample
      if (this.blendFrom) {
        const prevCh = this.blendFrom.clip.channels[i];
        const pt     = this.blendFrom.time;
        if (prevCh) {
          const pT = prevCh.translation ? _sampleVec3(prevCh.translation, pt) : rest.translation;
          const pR = prevCh.rotation    ? _sampleQuat(prevCh.rotation,    pt) : rest.rotation;
          const pS = prevCh.scale       ? _sampleVec3(prevCh.scale,       pt) : rest.scale;
          translation = _lerpVec3(pT, translation, blendW);
          rotation    = _slerpQuat(pR, rotation,    blendW);
          scale       = _lerpVec3(pS, scale,        blendW);
        }
      }

      // Build local matrix from TRS: T * R * S
      _trsToMat4(translation, rotation, scale, this.localMatrices[i]);
    }

    // ── Step 2: Compute global (world) matrix for each bone ──
    // Process bones in order — parents always come before children in glTF
    for (let i = 0; i < this.numBones; i++) {
      const parent = this.restPoses[i].parent;
      if (parent === -1) {
        mat4.copy(this.globalMatrices[i], this.localMatrices[i]);
      } else {
        mat4.multiply(
          this.globalMatrices[i],
          this.globalMatrices[parent],  // parent's global transform
          this.localMatrices[i]         // this bone's local transform
        );
      }
    }

    // ── Step 3: Compute final skin matrix ──
    // skin_matrix[i] = global_matrix[i] * inverse_bind_matrix[i]
    // The inverse bind matrix converts vertices from their bind-pose
    // positions into the bone's local coordinate space so the bone
    // can then transform them to their animated position.
    for (let i = 0; i < this.numBones; i++) {
      mat4.multiply(
        this.skinMatrices[i],
        this.globalMatrices[i],
        this.inverseBindMatrices[i]
      );
    }

    // ── Step 4: Flatten into a single Float32Array for the shader ──
    for (let i = 0; i < this.numBones; i++) {
      this.flatMatrices.set(this.skinMatrices[i], i * 16);
    }
  }

  /** Returns the flat Float32Array to pass to u_boneMatrices */
  getBoneMatrices() {
    return this.flatMatrices;
  }
}

// ============================================================
// Keyframe interpolation helpers
// ============================================================

/** Sample a VEC3 channel (translation or scale) at time t */
function _sampleVec3(channel, t) {
  const times  = channel.times;
  const values = channel.values;
  if (t <= times[0])                    return [values[0], values[1], values[2]];
  if (t >= times[times.length - 1]) {
    const b = (times.length - 1) * 3;
    return [values[b], values[b+1], values[b+2]];
  }
  // Find surrounding keyframes
  let lo = 0;
  while (lo < times.length - 1 && times[lo + 1] < t) lo++;
  const alpha = (t - times[lo]) / (times[lo + 1] - times[lo]);
  const a = lo * 3, b = (lo + 1) * 3;
  return [
    values[a]   + (values[b]   - values[a])   * alpha,
    values[a+1] + (values[b+1] - values[a+1]) * alpha,
    values[a+2] + (values[b+2] - values[a+2]) * alpha,
  ];
}

/** Sample a VEC4 quaternion channel at time t using SLERP */
function _sampleQuat(channel, t) {
  const times  = channel.times;
  const values = channel.values;
  if (t <= times[0])                    return values.slice(0, 4);
  if (t >= times[times.length - 1]) {
    const b = (times.length - 1) * 4;
    return Array.from(values.slice(b, b + 4));
  }
  let lo = 0;
  while (lo < times.length - 1 && times[lo + 1] < t) lo++;
  const alpha = (t - times[lo]) / (times[lo + 1] - times[lo]);
  const a     = lo * 4, b = (lo + 1) * 4;
  const qa    = Array.from(values.slice(a, a + 4));
  const qb    = Array.from(values.slice(b, b + 4));
  return _slerpQuat(qa, qb, alpha);
}

/** Linear interpolation for vec3 */
function _lerpVec3(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

/**
 * Spherical linear interpolation (SLERP) between two quaternions.
 * Regular lerp on quaternions produces incorrect rotations —
 * slerp travels along the shortest arc on the unit 4-sphere.
 */
function _slerpQuat(qa, qb, t) {
  let dot = qa[0]*qb[0] + qa[1]*qb[1] + qa[2]*qb[2] + qa[3]*qb[3];
  // If dot is negative, negate qb to take the shorter path
  if (dot < 0) { qb = qb.map(v => -v); dot = -dot; }
  if (dot > 0.9995) {
    // Quaternions nearly identical — use lerp to avoid divide-by-zero
    return _normaliseQuat([
      qa[0] + t*(qb[0]-qa[0]),
      qa[1] + t*(qb[1]-qa[1]),
      qa[2] + t*(qb[2]-qa[2]),
      qa[3] + t*(qb[3]-qa[3]),
    ]);
  }
  const theta0 = Math.acos(dot);
  const theta  = theta0 * t;
  const s0 = Math.cos(theta) - dot * Math.sin(theta) / Math.sin(theta0);
  const s1 = Math.sin(theta) / Math.sin(theta0);
  return [
    s0*qa[0] + s1*qb[0],
    s0*qa[1] + s1*qb[1],
    s0*qa[2] + s1*qb[2],
    s0*qa[3] + s1*qb[3],
  ];
}

function _normaliseQuat(q) {
  const len = Math.sqrt(q[0]*q[0] + q[1]*q[1] + q[2]*q[2] + q[3]*q[3]);
  return q.map(v => v / len);
}

/**
 * Build a mat4 from Translation, Rotation (quaternion), Scale.
 * This is exactly what every game engine does for each bone each frame.
 */
function _trsToMat4(t, r, s, out) {
  const [x, y, z, w] = r;
  const [tx, ty, tz]  = t;
  const [sx, sy, sz]  = s;

  // Convert quaternion to rotation matrix entries
  const x2=x+x, y2=y+y, z2=z+z;
  const xx=x*x2, xy=x*y2, xz=x*z2;
  const yy=y*y2, yz=y*z2, zz=z*z2;
  const wx=w*x2, wy=w*y2, wz=w*z2;

  // Column-major (WebGL convention)
  out[ 0] = (1-(yy+zz))*sx;  out[ 1] = (xy+wz)*sx;      out[ 2] = (xz-wy)*sx;      out[ 3] = 0;
  out[ 4] = (xy-wz)*sy;      out[ 5] = (1-(xx+zz))*sy;  out[ 6] = (yz+wx)*sy;      out[ 7] = 0;
  out[ 8] = (xz+wy)*sz;      out[ 9] = (yz-wx)*sz;      out[10] = (1-(xx+yy))*sz;  out[11] = 0;
  out[12] = tx;              out[13] = ty;               out[14] = tz;              out[15] = 1;
}
