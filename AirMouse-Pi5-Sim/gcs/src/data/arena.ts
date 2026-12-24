import type { DetectedTarget, ReplayMarker, Waypoint } from '../types/gcs';

export interface ArenaObstacle {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  heightM: number;
  kind: 'wall' | 'pillar' | 'debris' | 'equipment';
  colorRgb: [number, number, number];
}

export interface LowTextureZone {
  id: string;
  label: string;
  sublabel: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SurvivorRoom {
  id: string;
  code: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RoomLabel {
  id: string;
  name: string;
  code: string;
  x: number;
  y: number;
}

export interface PointCloudSample {
  x: number;
  y: number;
  z: number;
  kind: ArenaObstacle['kind'];
}

export interface GroundTruthVictim {
  id: string;
  label: string;
  posture: DetectedTarget['posture'];
  x: number;
  y: number;
  z: number;
  baseConfidence: number;
  roomLabel: string;
  heightM: number;
  widthM: number;
}

// Annexure 5: Reference Arena for PS 2 - NIDAR AirMouse (15m x 15m, 8ft = 2.44m height)
export const ARENA_WIDTH = 15;
export const ARENA_DEPTH = 15;
export const ARENA_CEILING = 2.44;
export const COSTMAP_INFLATION = 0.35; // ~0.4m safety buffer around discovered occupied cells
export const DEDUP_RADIUS_M = 1.25;
export const CAMERA_HFOV_RAD = (120 * Math.PI) / 180; // 120° forward OAK-D Lite stereo depth FOV
export const CAMERA_MAX_RANGE_M = 4.5; // 4.5m max SLAM sensor range

// Occupancy Grid Constants (0.25m resolution -> 60 x 60 = 3600 cells)
export const SLAM_CELL_SIZE = 0.25;
export const SLAM_COLS = Math.round(ARENA_WIDTH / SLAM_CELL_SIZE);
export const SLAM_ROWS = Math.round(ARENA_DEPTH / SLAM_CELL_SIZE);
export const CELL_UNKNOWN = -1;
export const CELL_FREE = 0;
export const CELL_OCCUPIED = 1;

// 2ft x 2ft (0.61m x 0.61m) Launch Area just outside bottom-left entry/exit
export const HOME_POSITION = { x: 0.5, y: -0.7, z: 0 };

// 6 x (2m x 2m) Survivor Rooms (S1..S6) matching Annexure 5 Figure 2
export const SURVIVOR_ROOMS: SurvivorRoom[] = [
  { id: 'room-s1', code: 'S1', x: 2, y: 2, w: 2, h: 2 },
  { id: 'room-s2', code: 'S2', x: 6, y: 1, w: 2, h: 2 },
  { id: 'room-s3', code: 'S3', x: 11, y: 2, w: 2, h: 2 },
  { id: 'room-s4', code: 'S4', x: 1, y: 8, w: 2, h: 2 },
  { id: 'room-s5', code: 'S5', x: 7, y: 7, w: 2, h: 2 },
  { id: 'room-s6', code: 'S6', x: 12, y: 8, w: 2, h: 2 },
];

const WALL_T = 0.12;
const WALL_H = 2.44;
const WALL_RGB: [number, number, number] = [105, 114, 128];

function hWall(id: string, x1: number, x2: number, y: number): ArenaObstacle {
  return {
    id,
    x: x1,
    y: y - WALL_T / 2,
    w: x2 - x1,
    h: WALL_T,
    heightM: WALL_H,
    kind: 'wall',
    colorRgb: WALL_RGB,
  };
}

function vWall(id: string, x: number, y1: number, y2: number): ArenaObstacle {
  return {
    id,
    x: x - WALL_T / 2,
    y: y1,
    w: WALL_T,
    h: y2 - y1,
    heightM: WALL_H,
    kind: 'wall',
    colorRgb: WALL_RGB,
  };
}

// Deterministic PRNG
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a guaranteed 100%-connected 15x15m maze with 1m corridors,
 * preserving the 6 (2m x 2m) survivor rooms (S1..S6), the Low-Lux corridor,
 * and the bottom-left Launch Area entrance.
 */
function buildReferenceMazeObstacles(): ArenaObstacle[] {
  const N = 15;
  // Track open passages between adjacent 1m x 1m cells
  // openH[x][y] = passage between (x, y-1) and (x, y) across horizontal line y (y=1..14)
  // openV[x][y] = passage between (x-1, y) and (x, y) across vertical line x (x=1..14)
  const openH: boolean[][] = Array.from({ length: N }, () => Array(N + 1).fill(false));
  const openV: boolean[][] = Array.from({ length: N + 1 }, () => Array(N).fill(false));

  // Pre-open interiors of the 6 (2m x 2m) survivor rooms
  for (const r of SURVIVOR_ROOMS) {
    openV[r.x + 1][r.y] = true;
    openV[r.x + 1][r.y + 1] = true;
    openH[r.x][r.y + 1] = true;
    openH[r.x + 1][r.y + 1] = true;
  }

  // Keep Low-Lux corridor (x: 9..12, y: 5..6) open along X
  openV[10][5] = true;
  openV[11][5] = true;

  // Randomized DFS spanning tree so all 225 cells are guaranteed reachable from (0, 0)
  const rand = mulberry32(20262705);
  const visited: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));

  const isInsideRoom = (cx: number, cy: number) =>
    SURVIVOR_ROOMS.find((r) => cx >= r.x && cx < r.x + r.w && cy >= r.y && cy < r.y + r.h);

  const stack: Array<[number, number]> = [[0, 0]];
  visited[0][0] = true;

  while (stack.length > 0) {
    const [cx, cy] = stack[stack.length - 1];
    const dirs: Array<[number, number]> = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    // Shuffle directions deterministically
    for (let i = dirs.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
    }

    let moved = false;
    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= N || ny < 0 || ny >= N || visited[nx][ny]) continue;
      visited[nx][ny] = true;
      if (dx === 1) openV[cx + 1][cy] = true;
      else if (dx === -1) openV[cx][cy] = true;
      else if (dy === 1) openH[cx][cy + 1] = true;
      else if (dy === -1) openH[cx][cy] = true;
      stack.push([nx, ny]);
      moved = true;
      break;
    }
    if (!moved) stack.pop();
  }

  // Add a few tactical corridor loops (outside rooms) for realistic indoor multi-path navigation
  for (let x = 1; x < N - 1; x++) {
    for (let y = 1; y < N - 1; y++) {
      if (isInsideRoom(x, y)) continue;
      if (rand() < 0.08 && !isInsideRoom(x + 1, y)) openV[x + 1][y] = true;
      if (rand() < 0.08 && !isInsideRoom(x, y + 1)) openH[x][y + 1] = true;
    }
  }

  const walls: ArenaObstacle[] = [
    // Perimeter walls (south wall leaves x=0..1 open for Launch Area)
    hWall('perim-s', 1, 15, 0),
    hWall('perim-n', 0, 15, 15),
    vWall('perim-w', 0, 0, 15),
    vWall('perim-e', 15, 0, 15),
  ];

  // Merge contiguous horizontal wall segments
  for (let y = 1; y < N; y++) {
    let start: number | null = null;
    for (let x = 0; x <= N; x++) {
      const closed = x < N && !openH[x][y];
      if (closed && start === null) {
        start = x;
      } else if (!closed && start !== null) {
        walls.push(hWall(`h-${y}-${start}`, start, x, y));
        start = null;
      }
    }
  }

  // Merge contiguous vertical wall segments
  for (let x = 1; x < N; x++) {
    let start: number | null = null;
    for (let y = 0; y <= N; y++) {
      const closed = y < N && !openV[x][y];
      if (closed && start === null) {
        start = y;
      } else if (!closed && start !== null) {
        walls.push(vWall(`v-${x}-${start}`, x, start, y));
        start = null;
      }
    }
  }

  return walls;
}

export const ARENA_OBSTACLES: ArenaObstacle[] = buildReferenceMazeObstacles();

export const LOW_TEXTURE_ZONES: LowTextureZone[] = [
  {
    id: 'ltz-corridor',
    label: 'LOW-LUX CORRIDOR',
    sublabel: '< 8 lux · VIO dropout hazard',
    x: 9.0,
    y: 5.0,
    w: 3.0,
    h: 1.0,
  },
];

export const ROOM_LABELS: RoomLabel[] = SURVIVOR_ROOMS.map((r) => ({
  id: r.id,
  code: r.code,
  name: 'SURVIVOR',
  x: r.x + r.w / 2,
  y: r.y + r.h / 2,
}));

// Waypoints are now populated dynamically by the Frontier + A* Planner
export const DEFAULT_WAYPOINTS: Waypoint[] = [];

// 6 Ground-Truth Survivors (S1..S6) placed inside the 6 (2m x 2m) rooms
export const GROUND_TRUTH_VICTIMS: GroundTruthVictim[] = [
  {
    id: 'S1',
    label: 'PERSON',
    posture: 'SUPINE',
    x: 2.65,
    y: 2.95,
    z: 0.34,
    baseConfidence: 0.94,
    roomLabel: 'Room S1 (2×2m)',
    heightM: 0.62,
    widthM: 0.85,
  },
  {
    id: 'S2',
    label: 'PERSON',
    posture: 'SEATED',
    x: 7.05,
    y: 1.85,
    z: 0.58,
    baseConfidence: 0.91,
    roomLabel: 'Room S2 (2×2m)',
    heightM: 1.05,
    widthM: 0.62,
  },
  {
    id: 'S3',
    label: 'PERSON',
    posture: 'CROUCHED',
    x: 11.95,
    y: 2.85,
    z: 0.52,
    baseConfidence: 0.88,
    roomLabel: 'Room S3 (2×2m)',
    heightM: 1.02,
    widthM: 0.64,
  },
  {
    id: 'S4',
    label: 'PERSON',
    posture: 'SUPINE',
    x: 2.05,
    y: 8.95,
    z: 0.34,
    baseConfidence: 0.92,
    roomLabel: 'Room S4 (2×2m)',
    heightM: 0.62,
    widthM: 0.85,
  },
  {
    id: 'S5',
    label: 'PERSON',
    posture: 'PARTIAL_OCCLUDED',
    x: 7.95,
    y: 8.05,
    z: 0.44,
    baseConfidence: 0.86,
    roomLabel: 'Room S5 (2×2m)',
    heightM: 0.88,
    widthM: 0.66,
  },
  {
    id: 'S6',
    label: 'PERSON',
    posture: 'SEATED',
    x: 13.05,
    y: 8.95,
    z: 0.56,
    baseConfidence: 0.90,
    roomLabel: 'Room S6 (2×2m)',
    heightM: 1.04,
    widthM: 0.62,
  },
];

export const REPLAY_DURATION_SEC = 110;

export const REPLAY_MARKERS: ReplayMarker[] = [
  { sec: 4, label: 'Launch Entry', kind: 'NAV' },
  { sec: 16, label: 'S1 Detected', kind: 'DETECT' },
  { sec: 28, label: 'S2 Detected', kind: 'DETECT' },
  { sec: 40, label: 'S3 Detected', kind: 'DETECT' },
  { sec: 54, label: 'S6 Detected', kind: 'DETECT' },
  { sec: 64, label: 'VIO Dropout → Flow+ToF', kind: 'WARN' },
  { sec: 74, label: 'VIO Relocalized', kind: 'LOOP' },
  { sec: 82, label: 'S5 Detected', kind: 'DETECT' },
  { sec: 96, label: 'S4 Detected', kind: 'DETECT' },
];

export function buildArenaPointCloud(): PointCloudSample[] {
  const rand = mulberry32(202627);
  const pts: PointCloudSample[] = [];
  for (const obs of ARENA_OBSTACLES) {
    const len = Math.max(obs.w, obs.h);
    const countAlong = Math.max(2, Math.floor(len / 0.65));
    const layers = 3;

    for (let i = 0; i < countAlong; i++) {
      const frac = (i + 0.5) / countAlong;
      const px = obs.w >= obs.h ? obs.x + frac * obs.w : obs.x + obs.w * 0.5;
      const py = obs.h > obs.w ? obs.y + frac * obs.h : obs.y + obs.h * 0.5;

      for (let l = 0; l < layers; l++) {
        const zFrac = (l + 0.3 + (rand() - 0.5) * 0.35) / layers;
        pts.push({
          x: px + (rand() - 0.5) * 0.05,
          y: py + (rand() - 0.5) * 0.05,
          z: Math.max(0.08, Math.min(obs.heightM, zFrac * obs.heightM)),
          kind: obs.kind,
        });
      }
    }
  }
  return pts;
}

export const STATIC_POINT_CLOUD: PointCloudSample[] = buildArenaPointCloud();

// Hidden Ground-Truth Occupancy Grid (0.25m cells)
export function buildGroundTruthGrid(): Int8Array {
  const grid = new Int8Array(SLAM_COLS * SLAM_ROWS);
  grid.fill(CELL_FREE);
  for (let r = 0; r < SLAM_ROWS; r++) {
    for (let c = 0; c < SLAM_COLS; c++) {
      const cx = (c + 0.5) * SLAM_CELL_SIZE;
      const cy = (r + 0.5) * SLAM_CELL_SIZE;
      if (isPointBlocked(cx, cy, 0.06)) {
        grid[r * SLAM_COLS + c] = CELL_OCCUPIED;
      }
    }
  }
  return grid;
}

export const GROUND_TRUTH_GRID: Int8Array = buildGroundTruthGrid();

export function createInitialSlamGrid(): Int8Array {
  const grid = new Int8Array(SLAM_COLS * SLAM_ROWS);
  grid.fill(CELL_UNKNOWN);
  // Mark only the immediate Launch Area entry (x: 0..1m, y: 0..0.75m) as FREE
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      const cx = (c + 0.5) * SLAM_CELL_SIZE;
      const cy = (r + 0.5) * SLAM_CELL_SIZE;
      if (!isPointBlocked(cx, cy, 0.06)) {
        grid[r * SLAM_COLS + c] = CELL_FREE;
      }
    }
  }
  return grid;
}

export function worldToCell(x: number, y: number): { c: number; r: number } {
  return {
    c: clamp(Math.floor(x / SLAM_CELL_SIZE), 0, SLAM_COLS - 1),
    r: clamp(Math.floor(y / SLAM_CELL_SIZE), 0, SLAM_ROWS - 1),
  };
}

export function cellToWorld(c: number, r: number): { x: number; y: number } {
  return {
    x: (c + 0.5) * SLAM_CELL_SIZE,
    y: (r + 0.5) * SLAM_CELL_SIZE,
  };
}

export function isInsideLowTextureZone(x: number, y: number): LowTextureZone | null {
  for (const zone of LOW_TEXTURE_ZONES) {
    if (x >= zone.x && x <= zone.x + zone.w && y >= zone.y && y <= zone.y + zone.h) {
      return zone;
    }
  }
  return null;
}

export function isPointBlocked(x: number, y: number, margin = 0.22): boolean {
  if (x < margin || x > ARENA_WIDTH - margin || y < margin || y > ARENA_DEPTH - margin) {
    // Allow Launch Area entrance at x in (0..1), y <= 0.25
    if (!(x >= 0.15 && x <= 0.85 && y >= -0.95 && y <= 0.25)) {
      return true;
    }
  }
  for (const obs of ARENA_OBSTACLES) {
    if (
      x >= obs.x - margin &&
      x <= obs.x + obs.w + margin &&
      y >= obs.y - margin &&
      y <= obs.y + obs.h + margin
    ) {
      return true;
    }
  }
  return false;
}

export interface RayHit {
  dist: number;
  x: number;
  y: number;
  obstacle: ArenaObstacle | null;
  hitVertical: boolean;
}

export function castArenaRay(
  ox: number,
  oy: number,
  angleRad: number,
  maxDist = CAMERA_MAX_RANGE_M
): RayHit {
  const dx = Math.cos(angleRad);
  const dy = Math.sin(angleRad);
  const invDx = Math.abs(dx) > 1e-7 ? 1 / dx : 1e9;
  const invDy = Math.abs(dy) > 1e-7 ? 1 / dy : 1e9;

  let closest = maxDist;
  let hitObs: ArenaObstacle | null = null;
  let hitVertical = false;

  for (let i = 0; i < ARENA_OBSTACLES.length; i++) {
    const o = ARENA_OBSTACLES[i];
    const tx1 = (o.x - ox) * invDx;
    const tx2 = (o.x + o.w - ox) * invDx;
    const tminX = tx1 < tx2 ? tx1 : tx2;
    const tmaxX = tx1 > tx2 ? tx1 : tx2;

    const ty1 = (o.y - oy) * invDy;
    const ty2 = (o.y + o.h - oy) * invDy;
    const tminY = ty1 < ty2 ? ty1 : ty2;
    const tmaxY = ty1 > ty2 ? ty1 : ty2;

    const tEnter = tminX > tminY ? tminX : tminY;
    const tExit = tmaxX < tmaxY ? tmaxX : tmaxY;

    if (tExit >= 0 && tEnter <= tExit && tEnter >= 0.05 && tEnter < closest) {
      closest = tEnter;
      hitObs = o;
      hitVertical = tminX > tminY;
    }
  }

  return {
    dist: closest,
    x: ox + dx * closest,
    y: oy + dy * closest,
    obstacle: hitObs,
    hitVertical,
  };
}

export function hasLineOfSight(x1: number, y1: number, x2: number, y2: number): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 0.05) return true;
  const hit = castArenaRay(x1, y1, Math.atan2(dy, dx), dist);
  return hit.dist >= dist - 0.12;
}

export function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function formatMissionTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export function formatWallTime(date = new Date()): string {
  return date.toTimeString().slice(0, 8);
}

export function headingDegFromYaw(yawRad: number): number {
  const deg = (90 - (yawRad * 180) / Math.PI) % 360;
  return (deg + 360) % 360;
}
