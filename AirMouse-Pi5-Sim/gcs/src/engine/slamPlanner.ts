import {
  ARENA_DEPTH,
  ARENA_WIDTH,
  CAMERA_HFOV_RAD,
  CAMERA_MAX_RANGE_M,
  CELL_FREE,
  CELL_OCCUPIED,
  CELL_UNKNOWN,
  SLAM_CELL_SIZE,
  SLAM_COLS,
  SLAM_ROWS,
  castArenaRay,
  cellToWorld,
  clamp,
  normalizeAngle,
  worldToCell,
} from '../data/arena';

export interface ScanRay {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  hit: boolean;
}

export interface Point2D {
  x: number;
  y: number;
}

export function createCostmap(): Uint8Array {
  return new Uint8Array(SLAM_COLS * SLAM_ROWS);
}

/**
 * Casts simulated OAK-D Lite 120° forward stereo depth rays (4.5m max)
 * plus a short-range 360° local safety ring (1.6m) against the hidden
 * ground-truth arena, updating the discovered occupancy grid & costmap.
 */
export function castSlamScan(
  grid: Int8Array,
  costmap: Uint8Array,
  ox: number,
  oy: number,
  yawRad: number,
  oakdConnected: boolean
): ScanRay[] {
  const rays: ScanRay[] = [];
  let gridChanged = false;

  const castOne = (angle: number, maxRange: number, recordRay: boolean) => {
    const hit = castArenaRay(ox, oy, angle, maxRange);
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const freeDist = Math.max(0, hit.dist - 0.1);

    for (let d = 0.1; d <= freeDist; d += 0.14) {
      const wx = ox + dx * d;
      const wy = oy + dy * d;
      if (wx < 0 || wx >= ARENA_WIDTH || wy < 0 || wy >= ARENA_DEPTH) continue;
      const { c, r } = worldToCell(wx, wy);
      const idx = r * SLAM_COLS + c;
      if (grid[idx] === CELL_UNKNOWN) {
        grid[idx] = CELL_FREE;
        gridChanged = true;
      }
    }

    if (hit.obstacle && hit.dist < maxRange - 0.04) {
      if (hit.x >= 0 && hit.x < ARENA_WIDTH && hit.y >= 0 && hit.y < ARENA_DEPTH) {
        const { c, r } = worldToCell(hit.x, hit.y);
        const idx = r * SLAM_COLS + c;
        if (grid[idx] !== CELL_OCCUPIED) {
          grid[idx] = CELL_OCCUPIED;
          gridChanged = true;
        }
      }
    }

    if (recordRay) {
      rays.push({
        x1: ox,
        y1: oy,
        x2: hit.x,
        y2: hit.y,
        hit: Boolean(hit.obstacle && hit.dist < maxRange - 0.04),
      });
    }
  };

  if (oakdConnected) {
    const numForward = 45;
    const half = CAMERA_HFOV_RAD / 2;
    for (let i = 0; i <= numForward; i++) {
      const ang = yawRad - half + (i / numForward) * CAMERA_HFOV_RAD;
      castOne(ang, CAMERA_MAX_RANGE_M, i % 2 === 0);
    }
  }

  // Short-range 360° local safety scan (2.0m) for close-quarters corridor awareness
  const numSafety = 24;
  for (let i = 0; i < numSafety; i++) {
    const ang = (i / numSafety) * Math.PI * 2;
    castOne(ang, 2.0, false);
  }

  if (gridChanged) {
    rebuildCostmap(grid, costmap);
  }

  return rays;
}

/**
 * Inflates a ~0.38m safety buffer around newly discovered OCCUPIED cells only.
 * costmap values: 0 = clear center, 1 = inflated buffer, 2 = occupied wall.
 */
export function rebuildCostmap(grid: Int8Array, costmap: Uint8Array): void {
  costmap.fill(0);
  const rad = 1; // 1 cell = 0.25m (+ 0.125m half-cell = 0.375m buffer)
  for (let r = 0; r < SLAM_ROWS; r++) {
    for (let c = 0; c < SLAM_COLS; c++) {
      const idx = r * SLAM_COLS + c;
      if (grid[idx] !== CELL_OCCUPIED) continue;
      costmap[idx] = 2;
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= SLAM_ROWS || nc < 0 || nc >= SLAM_COLS) continue;
          const nIdx = nr * SLAM_COLS + nc;
          if (costmap[nIdx] < 1) {
            costmap[nIdx] = 1;
          }
        }
      }
    }
  }
}

function isFrontierCell(grid: Int8Array, c: number, r: number): boolean {
  const idx = r * SLAM_COLS + c;
  if (grid[idx] !== CELL_FREE) return false;
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (const [dc, dr] of dirs) {
    const nc = c + dc;
    const nr = r + dr;
    if (nc < 0 || nc >= SLAM_COLS || nr < 0 || nr >= SLAM_ROWS) continue;
    if (grid[nr * SLAM_COLS + nc] === CELL_UNKNOWN) return true;
  }
  return false;
}

/**
 * Finds clustered frontier cells (FREE adjacent to UNKNOWN) and returns
 * candidate goal cells sorted by distance with forward-momentum bias.
 */
export function findCandidateFrontiers(
  grid: Int8Array,
  costmap: Uint8Array,
  droneX: number,
  droneY: number,
  yawRad: number
): Array<{ c: number; r: number; score: number }> {
  const visited = new Uint8Array(SLAM_COLS * SLAM_ROWS);
  const candidates: Array<{ c: number; r: number; score: number }> = [];

  for (let r = 0; r < SLAM_ROWS; r++) {
    for (let c = 0; c < SLAM_COLS; c++) {
      const idx = r * SLAM_COLS + c;
      if (visited[idx] || !isFrontierCell(grid, c, r)) continue;

      // BFS cluster connected frontier cells
      const queue: Array<[number, number]> = [[c, r]];
      visited[idx] = 1;
      const cluster: Array<[number, number]> = [];

      while (queue.length > 0) {
        const [cc, cr] = queue.shift()!;
        cluster.push([cc, cr]);
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dc === 0 && dr === 0) continue;
            const nc = cc + dc;
            const nr = cr + dr;
            if (nc < 0 || nc >= SLAM_COLS || nr < 0 || nr >= SLAM_ROWS) continue;
            const nIdx = nr * SLAM_COLS + nc;
            if (!visited[nIdx] && isFrontierCell(grid, nc, nr)) {
              visited[nIdx] = 1;
              queue.push([nc, nr]);
            }
          }
        }
      }

      if (cluster.length < 1) continue;

      // Pick cluster cell closest to center (preferring non-inflated cells)
      let sumC = 0;
      let sumR = 0;
      for (const [cc, cr] of cluster) {
        sumC += cc;
        sumR += cr;
      }
      const avgC = sumC / cluster.length;
      const avgR = sumR / cluster.length;

      let bestCell = cluster[0];
      let bestCost = Infinity;
      for (const cell of cluster) {
        const cIdx = cell[1] * SLAM_COLS + cell[0];
        if (costmap[cIdx] >= 2) continue;
        const penalty = costmap[cIdx] * 6;
        const d = Math.hypot(cell[0] - avgC, cell[1] - avgR) + penalty;
        if (d < bestCost) {
          bestCost = d;
          bestCell = cell;
        }
      }
      if (costmap[bestCell[1] * SLAM_COLS + bestCell[0]] >= 2) continue;

      const w = cellToWorld(bestCell[0], bestCell[1]);
      const dist = Math.hypot(w.x - droneX, w.y - droneY);
      if (dist < 0.45) continue;

      const ang = Math.atan2(w.y - droneY, w.x - droneX);
      const angDiff = Math.abs(normalizeAngle(ang - yawRad));
      const forwardBonus = angDiff < 1.1 ? 1.8 * Math.cos(angDiff) : 0;
      const score = dist - forwardBonus - Math.min(1.5, cluster.length * 0.12);

      candidates.push({ c: bestCell[0], r: bestCell[1], score });
    }
  }

  candidates.sort((a, b) => a.score - b.score);
  return candidates;
}

function isLineClearOnSlam(
  grid: Int8Array,
  costmap: Uint8Array,
  a: Point2D,
  b: Point2D
): boolean {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(2, Math.ceil(dist / (SLAM_CELL_SIZE * 0.4)));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const wx = a.x + (b.x - a.x) * t;
    const wy = a.y + (b.y - a.y) * t;
    const { c, r } = worldToCell(wx, wy);
    const idx = r * SLAM_COLS + c;
    // Require costmap === 0 so smoothed shortcuts never graze wall corners
    if (grid[idx] !== CELL_FREE || costmap[idx] !== 0) return false;
  }
  return true;
}

/**
 * Computes a collision-free A* shortest path through discovered FREE cells,
 * applying a high cost penalty to inflated costmap cells so the drone stays
 * centered in 1m corridors and never clips walls.
 */
export function computeAStarPath(
  grid: Int8Array,
  costmap: Uint8Array,
  startX: number,
  startY: number,
  goalX: number,
  goalY: number
): Point2D[] {
  const start = worldToCell(clamp(startX, 0.1, ARENA_WIDTH - 0.1), clamp(startY, 0.1, ARENA_DEPTH - 0.1));
  const goal = worldToCell(clamp(goalX, 0.1, ARENA_WIDTH - 0.1), clamp(goalY, 0.1, ARENA_DEPTH - 0.1));

  const startIdx = start.r * SLAM_COLS + start.c;
  const goalIdx = goal.r * SLAM_COLS + goal.c;
  if (startIdx === goalIdx) return [cellToWorld(goal.c, goal.r)];

  const total = SLAM_COLS * SLAM_ROWS;
  const gScore = new Float32Array(total).fill(Infinity);
  const fScore = new Float32Array(total).fill(Infinity);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);

  gScore[startIdx] = 0;
  fScore[startIdx] = Math.hypot(goal.c - start.c, goal.r - start.r);

  const open: number[] = [startIdx];

  const dirs: Array<[number, number, number]> = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, 1.414],
    [1, -1, 1.414],
    [-1, 1, 1.414],
    [-1, -1, 1.414],
  ];

  while (open.length > 0) {
    // Pop lowest fScore
    let bestPos = 0;
    for (let i = 1; i < open.length; i++) {
      if (fScore[open[i]] < fScore[open[bestPos]]) bestPos = i;
    }
    const curr = open[bestPos];
    open[bestPos] = open[open.length - 1];
    open.pop();

    if (curr === goalIdx) {
      const raw: Point2D[] = [];
      let trace = curr;
      while (trace !== -1 && trace !== startIdx) {
        const tc = trace % SLAM_COLS;
        const tr = Math.floor(trace / SLAM_COLS);
        raw.push(cellToWorld(tc, tr));
        trace = cameFrom[trace];
      }
      raw.reverse();
      if (raw.length <= 2) return raw;

      // Smooth path with string-pulling only along clear corridor centers
      const smoothed: Point2D[] = [];
      let anchor: Point2D = { x: startX, y: startY };
      let i = 0;
      while (i < raw.length) {
        let furthest = i;
        for (let j = i + 1; j < raw.length; j++) {
          if (isLineClearOnSlam(grid, costmap, anchor, raw[j])) {
            furthest = j;
          }
        }
        smoothed.push(raw[furthest]);
        anchor = raw[furthest];
        i = furthest + 1;
      }
      return smoothed;
    }

    if (closed[curr]) continue;
    closed[curr] = 1;

    const cc = curr % SLAM_COLS;
    const cr = Math.floor(curr / SLAM_COLS);

    for (const [dc, dr, stepCost] of dirs) {
      const nc = cc + dc;
      const nr = cr + dr;
      if (nc < 0 || nc >= SLAM_COLS || nr < 0 || nr >= SLAM_ROWS) continue;
      const nIdx = nr * SLAM_COLS + nc;
      if (closed[nIdx]) continue;

      if (grid[nIdx] !== CELL_FREE && nIdx !== goalIdx) continue;
      if (costmap[nIdx] >= 2) continue;

      // Prevent diagonal corner cutting across walls
      if (dc !== 0 && dr !== 0) {
        const s1 = cr * SLAM_COLS + nc;
        const s2 = nr * SLAM_COLS + cc;
        if (grid[s1] !== CELL_FREE || grid[s2] !== CELL_FREE || costmap[s1] >= 2 || costmap[s2] >= 2) {
          continue;
        }
      }

      const bufferPenalty = costmap[nIdx] === 1 ? 6.5 : 0;
      const tentativeG = gScore[curr] + stepCost + bufferPenalty;
      if (tentativeG < gScore[nIdx]) {
        cameFrom[nIdx] = curr;
        gScore[nIdx] = tentativeG;
        fScore[nIdx] = tentativeG + Math.hypot(goal.c - nc, goal.r - nr);
        open.push(nIdx);
      }
    }
  }

  return [];
}
