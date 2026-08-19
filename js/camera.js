// ============================================================
// camera.js — First-person camera for the horror maze
//
// Changes from Deep Dive version:
//   • Start position: centre of first cell, eye height 1.7
//   • Faces INTO the maze (yaw = Math.PI) not at the start wall
//   • No swim up/down — movement is horizontal only (maze walkthrough)
//   • Y position is managed externally by main.js collision resolution
//   • Boundary clamping removed — main.js handles collision
// ============================================================

class Camera {
  constructor() {
    // Start at the centre of cell (0,0), eye height 1.7 m
    this.position = [CELL_SIZE * 0.5, 1.7, CELL_SIZE * 0.5];

    // Face "south" into the maze (positive Z direction)
    this.yaw   = 0;
    this.pitch = 0;

    this.moveSpeed        = 3.5;
    this.mouseSensitivity = 0.0018;

    this.keys        = {};
    this._lastTouch  = null;
    this.pointerLocked = false;

    this._initInput();
  }

  _initInput() {
    document.addEventListener('keydown', e => {
      this.keys[e.code] = true;
      if (['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code))
        e.preventDefault();
    });
    document.addEventListener('keyup', e => { this.keys[e.code] = false; });

    // Mouse look via Pointer Lock API
    document.addEventListener('mousemove', e => {
      if (!this.pointerLocked) return;
      this.yaw   += e.movementX * this.mouseSensitivity;
      this.pitch  -= e.movementY * this.mouseSensitivity;
      this._clampPitch();
    });

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = !!document.pointerLockElement;
    });

    document.getElementById('glCanvas').addEventListener('click', () => {
      document.getElementById('glCanvas').requestPointerLock();
    });

    // Touch: single finger drag = look around
    document.addEventListener('touchstart', e => {
      if (e.touches.length === 1)
        this._lastTouch = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }, { passive: true });

    document.addEventListener('touchmove', e => {
      if (e.touches.length === 1 && this._lastTouch) {
        const dx = e.touches[0].clientX - this._lastTouch.x;
        const dy = e.touches[0].clientY - this._lastTouch.y;
        this.yaw   += dx * 0.004;
        this.pitch  -= dy * 0.004;
        this._clampPitch();
        this._lastTouch = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }
    }, { passive: true });

    document.addEventListener('touchend', () => { this._lastTouch = null; });
  }

  _clampPitch() {
    const LIMIT = Math.PI / 2 - 0.05;
    this.pitch = Math.max(-LIMIT, Math.min(LIMIT, this.pitch));
  }

  // Forward vector (includes pitch for looking up/down)
  getForward() {
    return [
       Math.sin(this.yaw) * Math.cos(this.pitch),
       Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch),
    ];
  }

  // Horizontal right vector (no Y component — stays level)
  getRight() {
    return [Math.cos(this.yaw), 0, Math.sin(this.yaw)];
  }

  /**
   * Horizontal-only movement (no vertical swim).
   * Y is NOT modified here — main.js keeps it at eye height via
   * the collision resolution function.
   */
  update(dt) {
    const spd   = this.moveSpeed * dt;
    const fwd   = this.getForward();
    const right = this.getRight();

    if (this.keys['KeyW'] || this.keys['ArrowUp']) {
      this.position[0] += fwd[0] * spd;
      this.position[2] += fwd[2] * spd;
    }
    if (this.keys['KeyS'] || this.keys['ArrowDown']) {
      this.position[0] -= fwd[0] * spd;
      this.position[2] -= fwd[2] * spd;
    }
    if (this.keys['KeyA'] || this.keys['ArrowLeft']) {
      this.position[0] -= right[0] * spd;
      this.position[2] -= right[2] * spd;
    }
    if (this.keys['KeyD'] || this.keys['ArrowRight']) {
      this.position[0] += right[0] * spd;
      this.position[2] += right[2] * spd;
    }
  }

  // View matrix: eye → center (eye + forward) → up
  getViewMatrix() {
    const fwd  = this.getForward();
    const eye  = this.position;
    const center = [eye[0]+fwd[0], eye[1]+fwd[1], eye[2]+fwd[2]];
    const view = mat4.create();
    mat4.lookAt(view, eye, center, [0, 1, 0]);
    return view;
  }

  // Perspective projection: 65° FOV, near=0.1, far=60
  getProjectionMatrix(aspect) {
    const proj = mat4.create();
    mat4.perspective(proj, 65 * Math.PI / 180, aspect, 0.1, 60.0);
    return proj;
  }
}
