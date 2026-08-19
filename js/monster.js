// ============================================================
// monster.js — Horror maze enemy AI
//
// The monster navigates the maze using BFS pathfinding
// (from maze.js) and moves smoothly between cell waypoints.
//
// MATRIX TRANSFORMS used every frame:
//   mat4.translate  — moves the monster through the world
//   mat4.rotateY    — rotates it to face its movement direction
//   mat4.scale      — gives it an inhuman tall/thin silhouette
//
// Speed scales with elapsed time — the longer the player
// survives, the faster the monster gets. This creates a
// natural difficulty curve without any explicit levels.
// ============================================================

class Monster {
  /**
   * @param {number} startCol  — starting cell column
   * @param {number} startRow  — starting cell row
   * @param {Maze}   maze      — the Maze instance for navigation
   */
  constructor(startCol, startRow, maze) {
    this.maze = maze;

    // World position (feet on floor)
    const center  = maze.cellCenter(startCol, startRow);
    this.x        = center[0];
    this.z        = center[2];
    this.yaw      = 0;         // radians, rotation around Y axis

    // Pathfinding state
    this.path      = [];        // array of [col, row] waypoints (BFS result)
    this.pathTimer = 0;        // seconds until next BFS recalculation

    // Speed (m/s) — starts slow, increases with elapsed time
    this.speed     = 1.2;

    // BFS recalculate interval (seconds)
    this.BFS_INTERVAL = 0.75;
  }

  /** Eye-level world position (for distance checks and rendering hints) */
  getPosition() {
    return [this.x, WALL_HEIGHT * 0.5, this.z];
  }

  /** Euclidean XZ distance from this monster to any world position */
  distanceTo(worldPos) {
    const dx = worldPos[0] - this.x;
    const dz = worldPos[2] - this.z;
    return Math.sqrt(dx * dx + dz * dz);
  }

  // ── Per-frame update ──────────────────────────────────────
  /**
   * @param {number} dt        — delta time in seconds
   * @param {number} elapsed   — total time since game start
   * @param {Array}  playerPos — [x, y, z] camera world position
   */
  update(dt, elapsed, playerPos) {
    // Speed ramps up over time — gets truly scary after ~90 seconds
    // Starts at 1.2, caps at 4.2 m/s
    this.speed = Math.min(4.2, 1.2 + elapsed * 0.022);

    // ── BFS path refresh ──
    this.pathTimer -= dt;
    if (this.pathTimer <= 0) {
      this.pathTimer = this.BFS_INTERVAL;
      this._recalculatePath(playerPos);
    }

    // ── Follow the path ──
    if (this.path.length < 2) return; // already at destination

    const nextCell   = this.path[1]; // path[0] is current cell, path[1] is next
    const nextCenter = this.maze.cellCenter(nextCell[0], nextCell[1]);
    const targetX    = nextCenter[0];
    const targetZ    = nextCenter[2];

    const dx   = targetX - this.x;
    const dz   = targetZ - this.z;
    const dist = Math.sqrt(dx * dx + dz * dz);

    if (dist < 0.15) {
      // Reached the waypoint — advance to next cell
      this.path.shift();
    } else {
      // Move toward waypoint at current speed
      const step = Math.min(this.speed * dt, dist);
      const nx   = dx / dist;
      const nz   = dz / dist;
      this.x    += nx * step;
      this.z    += nz * step;

      // Rotate to face direction of movement
      // atan2(dx, dz) gives yaw in our coordinate system (Z = forward)
      this.yaw = Math.atan2(nx, nz);
    }
  }

  // ── BFS path recalculation ────────────────────────────────
  _recalculatePath(playerPos) {
    // Find which cells monster and player are currently in
    const [mc, mr] = this.maze.worldToCell(this.x, this.z);
    const [pc, pr] = this.maze.worldToCell(playerPos[0], playerPos[2]);

    // Run BFS — returns full path from monster cell to player cell
    const newPath = this.maze.findPath(mc, mr, pc, pr);
    if (newPath.length > 0) {
      this.path = newPath;
    }
  }

  // ── Model matrix ──────────────────────────────────────────
  /**
   * Builds the monster's 4×4 model matrix for the renderer.
   *
   * Transform pipeline (applied right-to-left in memory):
   *   1. Scale: stretch to tall inhuman proportions [0.55, 2.9, 0.55]
   *   2. RotateY: face the direction of movement (this.yaw)
   *   3. Translate: place at current world position
   *
   * The renderer multiplies: Projection × View × Model × vertex
   */
  getModelMatrix() {
    const m = mat4.create();
    mat4.translate(m, m, [this.x, 0, this.z]);
    mat4.rotateY(m, m, this.yaw);
    mat4.scale(m, m, [0.55, 2.9, 0.55]); // tall and inhuman
    return m;
  }
}
