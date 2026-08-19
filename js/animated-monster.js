// ============================================================
// animated-monster.js — Final submission version
// ============================================================

class AnimatedMonster {
  constructor(model, skinRend, maze, startCol, startRow, animNames = {}) {
    this.model    = model;
    this.skinRend = skinRend;
    this.maze     = maze;
    this.animNames = {
      idle:    animNames.idle    || Object.keys(model.animations)[0] || 'idle',
      walk:    animNames.walk    || Object.keys(model.animations)[1] || 'walk',
      attack:  animNames.attack  || Object.keys(model.animations)[2] || 'attack',
      stunned: animNames.stunned || animNames.idle || Object.keys(model.animations)[0],
    };
    const center = maze.cellCenter(startCol, startRow);
    this.x = center[0]; this.z = center[2]; this.yaw = Math.PI;
    this.state = 'idle'; this.stunned = false; this.stunTimer = 0;
    this.speed = 1.2; this.path = []; this.pathTimer = 0;
    this.model.playAnimation(this.animNames.idle, false);
  }

  distanceTo(pos) {
    const dx = pos[0] - this.x, dz = pos[2] - this.z;
    return Math.sqrt(dx*dx + dz*dz);
  }

  getPosition() { return [this.x, WALL_HEIGHT * 0.5, this.z]; }

  update(dt, elapsed, playerPos) {
    this.speed = Math.min(3.0, 1.2 + elapsed * 0.018);

    if (this.stunned) {
      this.stunTimer -= dt;
      if (this.stunTimer <= 0) { this.stunned = false; this._setState('chase'); }
      this.model.update(dt);
      return;
    }

    const dist = this.distanceTo(playerPos);

    if (dist < 3.5)       this._setState('attack');
    else if (dist < 30)   this._setState('chase');
    else                  this._setState('idle');

    // ATTACK: go straight at player — no BFS grid snapping
    // CHASE:  use BFS to navigate corridors
    if (this.state === 'attack')     this._moveDirectly(dt, playerPos);
    else if (this.state === 'chase') this._navigate(dt, playerPos);

    if (dist < 8) {
      const dx = playerPos[0] - this.x, dz = playerPos[2] - this.z;
      this.yaw = Math.atan2(dx, dz);
    }

    this.model.update(dt);
  }

  // Move straight toward player — used in attack state.
  // Slightly faster than walk speed to feel aggressive.
  _moveDirectly(dt, playerPos) {
    const dx = playerPos[0] - this.x, dz = playerPos[2] - this.z;
    const dist = Math.sqrt(dx*dx + dz*dz);
    if (dist < 0.05) return;
    const step = Math.min(this.speed * 1.3 * dt, dist);
    this.x += (dx/dist) * step;
    this.z += (dz/dist) * step;
    this.yaw = Math.atan2(dx/dist, dz/dist);
    this._resolveWalls();
  }

  _setState(newState) {
    if (this.state === newState) return;
    this.state = newState;
    const n = this.animNames;
    const anim = { idle:n.idle, chase:n.walk, attack:n.attack, stunned:n.stunned }[newState];
    if (anim) this.model.playAnimation(anim, true);
  }

  stun(duration) {
    this.stunned = true; this.stunTimer = duration;
    this.state = 'stunned';
    this.model.playAnimation(this.animNames.stunned, true);
    this.path = [];
  }

  _navigate(dt, playerPos) {
    this.pathTimer -= dt;
    if (this.pathTimer <= 0) {
      this.pathTimer = 0.6;
      const [mc, mr] = this.maze.worldToCell(this.x, this.z);
      const [pc, pr] = this.maze.worldToCell(playerPos[0], playerPos[2]);
      const p = this.maze.findPath(mc, mr, pc, pr);
      if (p.length > 0) this.path = p;
    }
    if (this.path.length < 2) return;
    const t = this.maze.cellCenter(this.path[1][0], this.path[1][1]);
    const dx = t[0]-this.x, dz = t[2]-this.z;
    const dist = Math.sqrt(dx*dx+dz*dz);
    if (dist < 0.1) { this.path.shift(); return; }
    const step = Math.min(this.speed * dt, dist);
    this.x += (dx/dist)*step; this.z += (dz/dist)*step;
    this.yaw = Math.atan2(dx/dist, dz/dist);
    this._resolveWalls();
  }

  _resolveWalls() {
    const maze = this.maze, CS = maze.cellSize, R = 0.45, WT = WALL_THICKNESS*0.5+R;
    for (let r = 0; r <= maze.rows; r++)
      for (let c = 0; c < maze.cols; c++) {
        if (!maze.hWalls[r][c]) continue;
        const wZ = r*CS;
        if (this.x>c*CS-R && this.x<(c+1)*CS+R && Math.abs(this.z-wZ)<WT) {
          const ov=WT-Math.abs(this.z-wZ); this.z+=this.z<wZ?-ov:ov;
        }
      }
    for (let r = 0; r < maze.rows; r++)
      for (let c = 0; c <= maze.cols; c++) {
        if (!maze.vWalls[r][c]) continue;
        const wX = c*CS;
        if (this.z>r*CS-R && this.z<(r+1)*CS+R && Math.abs(this.x-wX)<WT) {
          const ov=WT-Math.abs(this.x-wX); this.x+=this.x<wX?-ov:ov;
        }
      }
    this.x=Math.max(R,Math.min(maze.worldWidth-R,this.x));
    this.z=Math.max(R,Math.min(maze.worldDepth-R,this.z));
  }

  draw(viewMatrix, projMatrix, time, flicker, battery, camPos, lightDir, monsterDist) {
    const g = monsterDist < 3 ? Math.max(0,(3-monsterDist)/3)*0.10 : 0;
    this.skinRend.draw(this.model, viewMatrix, projMatrix,
      [this.x,0,this.z], this.yaw, time, flicker, battery, camPos, lightDir, [g,0,0]);
  }
}
