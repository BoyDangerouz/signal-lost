// ============================================================
// minimap.js — Orthographic top-down maze map with fog of war
// ============================================================

// ── Proximity beep (Web Audio API) ───────────────────────
const _audioCtx = new (window.AudioContext || window.webkitAudioContext)();
let _lastBeep   = 0;

function _playBeep(freq, dur) {
  const osc  = _audioCtx.createOscillator();
  const gain = _audioCtx.createGain();
  osc.connect(gain);
  gain.connect(_audioCtx.destination);
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, _audioCtx.currentTime);
  gain.gain.setValueAtTime(0.15, _audioCtx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, _audioCtx.currentTime + dur);
  osc.start(_audioCtx.currentTime);
  osc.stop(_audioCtx.currentTime + dur);
}

function maybeBeep(monsterDist) {
  if (monsterDist > 14) return;
  const now      = performance.now() / 1000;
  const interval = Math.max(0.25, 0.25 + (monsterDist / 14) * 2.25);
  if (now - _lastBeep < interval) return;
  _lastBeep = now;
  const freq = 280 + Math.max(0, (14 - monsterDist) / 14) * 320;
  _playBeep(freq, 0.08);
}

class Minimap {
  constructor(canvasId, maze) {
    this.canvas = document.getElementById(canvasId);
    this.ctx    = this.canvas.getContext('2d');
    this.maze   = maze;
    this.W      = this.canvas.width;
    this.H      = this.canvas.height;
  }

  // Orthographic projection: world XZ → minimap pixel
  _project(worldX, worldZ) {
    return [
      (worldX / this.maze.worldWidth)  * this.W,
      (worldZ / this.maze.worldDepth)  * this.H,
    ];
  }

  draw(camera, monster, exploredCells, exitCol, exitRow) {
    const ctx  = this.ctx;
    const W    = this.W, H = this.H;
    const maze = this.maze;
    const CS   = maze.cellSize;
    const pxPC = W / maze.worldWidth;
    const pyPC = H / maze.worldDepth;

    // Beep based on distance (self-throttled)
    const monsterDist = monster.distanceTo(camera.position);
    maybeBeep(monsterDist);

    ctx.clearRect(0, 0, W, H);

    // ── Background ──
    ctx.fillStyle = 'rgba(0,0,0,0.88)';
    ctx.fillRect(0, 0, W, H);

    // ── Cell floors with fog of war ──
    for (let r = 0; r < maze.rows; r++) {
      for (let c = 0; c < maze.cols; c++) {
        const [px, py] = this._project(c * CS, r * CS);
        const pw = CS * pxPC;
        const ph = CS * pyPC;
        if (c === exitCol && r === exitRow) {
          ctx.fillStyle = 'rgba(0, 120, 40, 0.55)';
        } else if (exploredCells.has(`${c},${r}`)) {
          ctx.fillStyle = 'rgba(60, 60, 70, 0.45)';
        } else {
          ctx.fillStyle = 'rgba(10, 10, 12, 0.9)'; // unexplored = dark
        }
        ctx.fillRect(px, py, pw, ph);
      }
    }

    // ── Walls ──
    ctx.strokeStyle = 'rgba(150, 140, 130, 0.85)';
    ctx.lineWidth   = 1;

    for (let r = 0; r <= maze.rows; r++) {
      for (let c = 0; c < maze.cols; c++) {
        if (!maze.hWalls[r][c]) continue;
        const [x0, y0] = this._project(c * CS,       r * CS);
        const [x1, y1] = this._project((c + 1) * CS, r * CS);
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      }
    }
    for (let r = 0; r < maze.rows; r++) {
      for (let c = 0; c <= maze.cols; c++) {
        if (!maze.vWalls[r][c]) continue;
        const [x0, y0] = this._project(c * CS, r * CS);
        const [x1, y1] = this._project(c * CS, (r + 1) * CS);
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      }
    }

    // ── Exit marker (always visible) ──
    {
      const [ex, ey] = this._project(exitCol * CS + CS * 0.5, exitRow * CS + CS * 0.5);
      ctx.fillStyle   = 'rgba(0, 220, 80, 0.9)';
      ctx.strokeStyle = 'rgba(0, 255, 100, 0.5)';
      ctx.lineWidth   = 1;
      ctx.beginPath();
      ctx.rect(ex - 4, ey - 4, 8, 8);
      ctx.fill();
      ctx.stroke();
    }

    // ── Monster dot: only in explored cells OR within 8m ──
    {
      const mp         = monster.getPosition();
      const [mx, my]   = this._project(mp[0], mp[2]);
      const [mc, mr]   = maze.worldToCell(mp[0], mp[2]);
      const nearEnough = monsterDist < 8;
      const inExplored = exploredCells.has(`${mc},${mr}`);

      if (nearEnough || inExplored) {
        ctx.fillStyle = 'rgba(220, 40, 40, 0.9)';
        ctx.beginPath();
        ctx.arc(mx, my, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // ── Player dot + direction arrow ──
    const [pp_x, pp_y] = this._project(camera.position[0], camera.position[2]);
    ctx.save();
    ctx.translate(pp_x, pp_y);
    ctx.rotate(camera.yaw);

    ctx.beginPath();
    ctx.arc(0, 0, 5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(180, 220, 255, 0.3)';
    ctx.lineWidth   = 1.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#aaddff';
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -8); ctx.lineTo(2.5, -4); ctx.lineTo(-2.5, -4);
    ctx.closePath();
    ctx.fill();

    ctx.restore();

    // ── Border + label ──
    ctx.strokeStyle = 'rgba(200, 180, 160, 0.2)';
    ctx.lineWidth   = 1;
    ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
    ctx.fillStyle = 'rgba(200, 180, 160, 0.3)';
    ctx.font      = '8px Courier New';
    ctx.fillText('SUB-LEVEL 7', 4, 10);
  }
}
