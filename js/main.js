// ============================================================
// main.js — SIGNAL LOST: Horror Maze — Final submission version
// ============================================================

const EXIT_COL       = MAZE_COLS - 1;
const EXIT_ROW       = MAZE_ROWS - 1;
const EYE_HEIGHT     = 1.7;
const PLAYER_RADIUS  = 0.38;
const CATCH_DIST     = 1.0;   // monster must be THIS close AND attacking to kill
const PUNCH_RANGE    = 3.0;   // how far the player's punch reaches
const PUNCH_STUN     = 4.0;   // seconds the monster is stunned after a hit
const PUNCH_COOLDOWN = 1.5;   // seconds between punches

// Animation names from Mixamo export
const ANIM_WALK   = 'mixamo.com';
const ANIM_IDLE   = 'mixamo.com.001';
const ANIM_ATTACK = 'mixamo.com.002';

// ── Core modules ──────────────────────────────────────────
const renderer  = new Renderer(document.getElementById('glCanvas'));
const camera    = new Camera();
const maze      = new Maze(MAZE_COLS, MAZE_ROWS);
const particles = new ParticleSystem(renderer.gl, 0, 250);
const minimap   = new Minimap('minimap', maze);
const skinRend  = new SkinningRenderer(renderer.gl);

const mazeW       = maze.worldWidth;
const mazeD       = maze.worldDepth;
const floorMesh   = renderer.buildPlane(mazeW, mazeD, MAZE_COLS*2, MAZE_ROWS*2, 5);
const ceilingMesh = renderer.buildPlane(mazeW, mazeD, MAZE_COLS*2, MAZE_ROWS*2, 5);

// ── Fallback monster while GLB loads ──────────────────────
let monster = {
  x: maze.cellCenter(MAZE_COLS-1, 0)[0],
  z: maze.cellCenter(MAZE_COLS-1, 0)[2],
  stunned: false, path: [], pathTimer: 0, state: 'idle',
  distanceTo(p) { return Math.sqrt((p[0]-this.x)**2+(p[2]-this.z)**2); },
  update(){}, draw(){}, stun(){},
  getPosition() { return [this.x, WALL_HEIGHT*0.5, this.z]; },
};

GLTFLoader.load('monster.glb', renderer.gl).then(model => {
  console.log('Monster loaded. Animations:', Object.keys(model.animations));
  const prev = monster;
  monster = new AnimatedMonster(model, skinRend, maze, MAZE_COLS-1, 0,
    { walk: ANIM_WALK, idle: ANIM_IDLE, attack: ANIM_ATTACK });
  monster.x = prev.x; monster.z = prev.z;
}).catch(err => console.error('GLB load failed:', err));

// ── Game state ────────────────────────────────────────────
const state = {
  phase: 'start', battery: 100,
  stunTimer: 0, punchCooldown: 0,
};
const exploredCells = new Set();

// ── DOM refs ──────────────────────────────────────────────
const batteryFill = document.getElementById('battery-fill');
const batteryPct  = document.getElementById('battery-pct');
const dangerEl    = document.getElementById('danger');
const messageEl   = document.getElementById('message');
const startScreen = document.getElementById('start-screen');
const endScreen   = document.getElementById('end-screen');
const endTitle    = document.getElementById('end-title');
const endSub      = document.getElementById('end-subtitle');
const punchEl     = document.getElementById('punch-ready');

// ── Punch input ───────────────────────────────────────────
document.addEventListener('mousedown', e => {
  if (state.phase === 'playing' && e.button === 0) tryPunch();
});
document.addEventListener('keydown', e => {
  if (e.code === 'KeyF' && state.phase === 'playing') tryPunch();
});

function tryPunch() {
  if (state.punchCooldown > 0) return;
  state.punchCooldown = PUNCH_COOLDOWN;

  const dist = monster.distanceTo(camera.position);
  if (dist <= PUNCH_RANGE && !monster.stunned) {
    // Knock monster back away from player
    const dx = monster.x - camera.position[0];
    const dz = monster.z - camera.position[2];
    const len = Math.sqrt(dx*dx + dz*dz) || 1;
    monster.x += (dx/len) * 2.5;
    monster.z += (dz/len) * 2.5;
    monster.stun(PUNCH_STUN);
    state.stunTimer = PUNCH_STUN;
    showMessage('You hit it! RUN!', 2000);
  } else if (dist <= PUNCH_RANGE && monster.stunned) {
    showMessage("Already stunned — keep running!", 1500);
  } else {
    showMessage('Too far away.', 1000);
  }
}

// ── Messages ──────────────────────────────────────────────
let msgTimer;
function showMessage(text, ms = 3500) {
  messageEl.textContent = text;
  messageEl.style.opacity = '1';
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => { messageEl.style.opacity = '0'; }, ms);
}

// ── HUD ───────────────────────────────────────────────────
function updateHUD(monsterDist) {
  const pct = Math.max(0, Math.min(100, state.battery));
  batteryFill.style.width = pct + '%';
  batteryFill.style.background = pct > 60 ? '#88ff66' : pct > 30 ? '#ffaa33' : '#ff3333';
  batteryPct.textContent = Math.ceil(pct) + '%';

  dangerEl.className = '';
  if (monsterDist < 4)       dangerEl.className = 'critical';
  else if (monsterDist < 8)  dangerEl.className = 'close';
  else if (monsterDist < 14) dangerEl.className = 'near';

  // Punch indicator
  if (state.stunTimer > 0) {
    punchEl.style.opacity = '1';
    punchEl.textContent   = `STUNNED — ${state.stunTimer.toFixed(1)}s`;
    punchEl.style.color   = 'rgba(100,200,255,0.9)';
  } else if (monsterDist <= PUNCH_RANGE && state.punchCooldown <= 0) {
    punchEl.style.opacity = '1';
    punchEl.textContent   = 'PUNCH READY — CLICK OR F';
    punchEl.style.color   = 'rgba(255,140,60,0.9)';
  } else {
    punchEl.style.opacity = '0';
  }
}

// ── Collision resolution ──────────────────────────────────
function resolveCollision(pos) {
  const CS = maze.cellSize;
  const WT = WALL_THICKNESS * 0.5 + PLAYER_RADIUS;
  for (let r = 0; r <= maze.rows; r++)
    for (let c = 0; c < maze.cols; c++) {
      if (!maze.hWalls[r][c]) continue;
      const wZ = r*CS;
      if (pos[0] > c*CS-PLAYER_RADIUS && pos[0] < (c+1)*CS+PLAYER_RADIUS &&
          Math.abs(pos[2]-wZ) < WT) {
        const ov = WT-Math.abs(pos[2]-wZ);
        pos[2] += pos[2] < wZ ? -ov : ov;
      }
    }
  for (let r = 0; r < maze.rows; r++)
    for (let c = 0; c <= maze.cols; c++) {
      if (!maze.vWalls[r][c]) continue;
      const wX = c*CS;
      if (pos[2] > r*CS-PLAYER_RADIUS && pos[2] < (r+1)*CS+PLAYER_RADIUS &&
          Math.abs(pos[0]-wX) < WT) {
        const ov = WT-Math.abs(pos[0]-wX);
        pos[0] += pos[0] < wX ? -ov : ov;
      }
    }
  pos[0] = Math.max(PLAYER_RADIUS+0.1, Math.min(mazeW-PLAYER_RADIUS-0.1, pos[0]));
  pos[2] = Math.max(PLAYER_RADIUS+0.1, Math.min(mazeD-PLAYER_RADIUS-0.1, pos[2]));
  pos[1] = EYE_HEIGHT;
}

// ── End game ──────────────────────────────────────────────
function endGame(won) {
  state.phase = won ? 'escaped' : 'caught';
  endTitle.textContent = won ? 'YOU ESCAPED' : 'YOU DIED';
  endTitle.style.color = won ? '#88ff66' : '#cc2222';
  endSub.textContent   = won ? 'You made it out of Sub-Level 7.' : 'It found you in the dark.';
  endScreen.style.display = 'flex';
}

function modelMatrix(pos, rotY, scale) {
  const m = mat4.create();
  mat4.translate(m, m, pos);
  mat4.rotateY(m, m, rotY);
  mat4.scale(m, m, scale);
  return m;
}

// ── Game loop ─────────────────────────────────────────────
let lastTime = 0, elapsed = 0;

function gameLoop(timestamp) {
  if (state.phase !== 'playing') return;

  const dt = Math.min((timestamp - lastTime) / 1000, 0.05);
  lastTime = timestamp;
  elapsed += dt;

  // Check if we are currently mid-death sequence so we can freeze the player
  const currentDist = monster.distanceTo(camera.position);
  const isBeingCaught = !monster.stunned && monster.state === 'attack' && currentDist < CATCH_DIST;

  // Only move player when alive and not currently being drop-kicked
  if (state.phase === 'playing' && !isBeingCaught) {
    camera.update(dt);
    resolveCollision(camera.position);
  }

  // Timers
  state.punchCooldown = Math.max(0, state.punchCooldown - dt);
  if (state.stunTimer > 0) state.stunTimer = Math.max(0, state.stunTimer - dt);

  monster.update(dt, elapsed, camera.position);
  particles.update(dt, elapsed, camera.position);

  const monsterDist = monster.distanceTo(camera.position);

  // ── Caught: Wait for the drop kick animation to finish ──
  if (!monster.stunned && monster.state === 'attack' && monsterDist < CATCH_DIST) {
    const clip = monster.model ? monster.model.currentClip : null;
    
    // Trigger the death screen when the animation reaches 90% completion
    if (clip && monster.model.currentTime >= clip.duration * 0.9) {
      endGame(false); 
      return;
    } else if (!clip) {
      // Fallback in case the model hasn't fully loaded yet
      endGame(false);
      return;
    }
  }

  // ── Win ──
  if (state.phase === 'playing') {
    const [pc, pr] = maze.worldToCell(camera.position[0], camera.position[2]);
    if (pc === EXIT_COL && pr === EXIT_ROW) { endGame(true); return; }
    exploredCells.add(`${pc},${pr}`);
  }

  updateHUD(monsterDist);

  const distFactor = Math.max(0, Math.min(1, 1-(monsterDist-3)/14));
  const flicker    = Math.min(1, distFactor * 0.7);

  // ── Render ──
  renderer.beginFrame(camera, elapsed, flicker, 1.0);
  renderer.drawMesh(floorMesh, mat4.create(), renderer.textures.floor);
  renderer.drawMesh(ceilingMesh, modelMatrix([0,WALL_HEIGHT,0],0,[1,-1,1]), renderer.textures.ceiling);

  for (const seg of maze.wallSegments)
    renderer.drawMesh(renderer.meshes.box, modelMatrix(seg.pos,0,seg.scale), renderer.textures.stone);

  // Exit door
  const ec = maze.cellCenter(EXIT_COL, EXIT_ROW);
  renderer.setEmissive(0.0, 0.25, 0.06);
  renderer.drawMesh(renderer.meshes.box,
    modelMatrix([ec[0], WALL_HEIGHT*0.425, (EXIT_ROW+1)*CELL_SIZE-0.1], 0,
                [CELL_SIZE*0.55, WALL_HEIGHT*0.85, 0.15]),
    renderer.textures.exit);
  renderer.setEmissive(0, 0, 0);

  const gl     = renderer.gl;
  const aspect = gl.canvas.width / gl.canvas.height;
  const view   = camera.getViewMatrix();
  const proj   = camera.getProjectionMatrix(aspect);

  monster.draw(view, proj, elapsed, flicker, 1.0,
               camera.position, camera.getForward(), monsterDist);
  gl.useProgram(renderer.program);

  particles.draw(view, proj);
  gl.useProgram(renderer.program);

  minimap.draw(camera, monster, exploredCells, EXIT_COL, EXIT_ROW);
  requestAnimationFrame(gameLoop);
}

// ── Start / restart ───────────────────────────────────────
function startGame() {
  state.battery = 100; state.stunTimer = 0;
  state.punchCooldown = 0; state.phase = 'playing';
  exploredCells.clear();

  camera.position = [CELL_SIZE*0.5, EYE_HEIGHT, CELL_SIZE*0.5];
  camera.yaw = 0; camera.pitch = 0;

  monster.x = maze.cellCenter(MAZE_COLS-1, 0)[0];
  monster.z = maze.cellCenter(MAZE_COLS-1, 0)[2];
  monster.stunned = false;
  monster.path = []; monster.pathTimer = 0;
  if (monster.model) monster.model.playAnimation(ANIM_IDLE, false);

  endScreen.style.display   = 'none';
  startScreen.style.display = 'none';
  messageEl.style.opacity   = '0';
  punchEl.style.opacity     = '0';

  showMessage('Find the exit. Do not let it catch you.', 4000);
  lastTime = performance.now(); elapsed = 0;
  requestAnimationFrame(gameLoop);
}

document.getElementById('start-btn').addEventListener('click', startGame);
document.getElementById('restart-btn').addEventListener('click', () => location.reload());