// ============================================================
// maze.js — Procedural maze generation + pathfinding
//
// GENERATION: Recursive Backtracker (depth-first search)
//   Produces a "perfect maze" — exactly one path between
//   any two cells, guaranteeing the monster can always find
//   the player and the exit is always reachable.
//
// WALL REPRESENTATION:
//   hWalls[r][c] — horizontal wall at the NORTH edge of cell (c, r)
//                  r = 0..ROWS (0 and ROWS are border walls, always true)
//   vWalls[r][c] — vertical wall at the WEST edge of cell (c, r)
//                  c = 0..COLS (0 and COLS are border walls, always true)
//
// PATHFINDING: BFS (breadth-first search) through the maze graph.
//   Used by the Monster class to navigate toward the player.
// ============================================================

const MAZE_COLS       = 9;
const MAZE_ROWS       = 9;
const CELL_SIZE       = 4.0;   // world metres per cell
const WALL_HEIGHT     = 3.5;   // metres tall
const WALL_THICKNESS  = 0.3;   // metres thick

class Maze {
  constructor(cols = MAZE_COLS, rows = MAZE_ROWS) {
    this.cols     = cols;
    this.rows     = rows;
    this.cellSize = CELL_SIZE;

    // Initialise all walls as solid (true = wall present)
    // hWalls: (rows+1) × cols
    this.hWalls = Array.from({ length: rows + 1 }, () =>
      new Array(cols).fill(true)
    );
    // vWalls: rows × (cols+1)
    this.vWalls = Array.from({ length: rows }, () =>
      new Array(cols + 1).fill(true)
    );

    this._generate();

    // Pre-cache wall segments for the renderer (called once, not per frame)
    this._wallSegments = this._buildWallSegments();
  }

  // ── Recursive backtracker DFS ─────────────────────────────
  _generate() {
    const visited = Array.from({ length: this.rows }, () =>
      new Array(this.cols).fill(false)
    );

    const stack = [[0, 0]];
    visited[0][0] = true;
    let remaining = this.rows * this.cols - 1;

    while (remaining > 0 && stack.length > 0) {
      const [col, row] = stack[stack.length - 1];

      // Collect unvisited neighbours (N/S/E/W)
      const nbrs = [];
      if (row > 0            && !visited[row-1][col]) nbrs.push(['N', col,   row-1]);
      if (row < this.rows-1  && !visited[row+1][col]) nbrs.push(['S', col,   row+1]);
      if (col > 0            && !visited[row][col-1]) nbrs.push(['W', col-1, row  ]);
      if (col < this.cols-1  && !visited[row][col+1]) nbrs.push(['E', col+1, row  ]);

      if (nbrs.length === 0) {
        stack.pop(); // backtrack
        continue;
      }

      // Choose a random unvisited neighbour
      const [dir, nc, nr] = nbrs[Math.floor(Math.random() * nbrs.length)];

      // Carve passage — remove the wall between current cell and chosen neighbour
      if (dir === 'N') this.hWalls[row][col]   = false; // current's north edge
      if (dir === 'S') this.hWalls[row+1][col] = false; // current's south edge
      if (dir === 'W') this.vWalls[row][col]   = false; // current's west edge
      if (dir === 'E') this.vWalls[row][col+1] = false; // current's east edge

      visited[nr][nc] = true;
      stack.push([nc, nr]);
      remaining--;
    }
  }

  // ── Geometry helpers ──────────────────────────────────────

  /** World-space XZ centre of a cell (Y = 0, the floor level) */
  cellCenter(col, row) {
    const CS = this.cellSize;
    return [col * CS + CS * 0.5, 0, row * CS + CS * 0.5];
  }

  /** Which cell (col, row) contains world position (x, z)? */
  worldToCell(x, z) {
    const col = Math.floor(x / this.cellSize);
    const row = Math.floor(z / this.cellSize);
    return [
      Math.max(0, Math.min(this.cols - 1, col)),
      Math.max(0, Math.min(this.rows - 1, row)),
    ];
  }

  /** Total world width / depth of the maze */
  get worldWidth()  { return this.cols * this.cellSize; }
  get worldDepth()  { return this.rows * this.cellSize; }

  // ── Passable-neighbour query (used by BFS) ────────────────
  /**
   * Returns all cells directly reachable from (col, row)
   * i.e. neighbours with no wall between them.
   */
  getPassableNeighbors(col, row) {
    const nbrs = [];
    if (row > 0           && !this.hWalls[row][col])   nbrs.push([col,   row-1]);
    if (row < this.rows-1 && !this.hWalls[row+1][col]) nbrs.push([col,   row+1]);
    if (col > 0           && !this.vWalls[row][col])   nbrs.push([col-1, row  ]);
    if (col < this.cols-1 && !this.vWalls[row][col+1]) nbrs.push([col+1, row  ]);
    return nbrs;
  }

  // ── BFS pathfinding ───────────────────────────────────────
  /**
   * Returns an array of [col, row] pairs from (sc, sr) to (ec, er).
   * path[0] = start, path[last] = end.
   * Returns [] if no path exists (shouldn't happen in a perfect maze).
   */
  findPath(sc, sr, ec, er) {
    const key    = (c, r) => c * 100 + r;
    const queue  = [[sc, sr]];
    const parent = { [key(sc, sr)]: null };

    outer: while (queue.length > 0) {
      const [col, row] = queue.shift();
      if (col === ec && row === er) break outer;
      for (const [nc, nr] of this.getPassableNeighbors(col, row)) {
        const k = key(nc, nr);
        if (!(k in parent)) {
          parent[k] = [col, row];
          queue.push([nc, nr]);
        }
      }
    }

    // Reconstruct path by walking parent pointers back from end
    const path = [];
    let curr   = [ec, er];
    while (curr !== null) {
      path.unshift(curr);
      curr = parent[key(curr[0], curr[1])] ?? null;
      if (curr && key(curr[0], curr[1]) === key(sc, sr)) {
        path.unshift([sc, sr]);
        break;
      }
    }
    return path;
  }

  // ── Wall segment builder ──────────────────────────────────
  /**
   * Builds an array of { pos, scale } objects for the renderer.
   * Each entry is one wall box (rendered with gl.drawElements).
   *
   * Horizontal walls (hWalls) run East–West.
   * Vertical walls   (vWalls) run North–South.
   * Walls are extended slightly (CS + WT) so corners are solid.
   */
  _buildWallSegments() {
    const CS  = this.cellSize;
    const WT  = WALL_THICKNESS;
    const WH  = WALL_HEIGHT;
    const segs = [];

    // Horizontal walls (run E-W along Z = r * CS)
    for (let r = 0; r <= this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        if (this.hWalls[r][c]) {
          segs.push({
            pos:   [c * CS + CS * 0.5, WH * 0.5, r * CS],
            scale: [CS + WT, WH, WT],   // extend in X to cover pillar gaps
          });
        }
      }
    }

    // Vertical walls (run N-S along X = c * CS)
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c <= this.cols; c++) {
        if (this.vWalls[r][c]) {
          segs.push({
            pos:   [c * CS, WH * 0.5, r * CS + CS * 0.5],
            scale: [WT, WH, CS + WT],   // extend in Z to cover pillar gaps
          });
        }
      }
    }

    return segs;
  }

  /** Returns the cached wall segment array (do not call per-frame) */
  get wallSegments() {
    return this._wallSegments;
  }
}
