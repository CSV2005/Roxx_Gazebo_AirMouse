import {
  ARENA_DEPTH,
  ARENA_WIDTH,
  CAMERA_HFOV_RAD,
  CELL_OCCUPIED,
  DEDUP_RADIUS_M,
  DEFAULT_WAYPOINTS,
  GROUND_TRUTH_VICTIMS,
  HOME_POSITION,
  REPLAY_DURATION_SEC,
  SLAM_COLS,
  clamp,
  createInitialSlamGrid,
  formatWallTime,
  hasLineOfSight,
  isInsideLowTextureZone,
  isPointBlocked,
  normalizeAngle,
  worldToCell,
} from '../data/arena';
import {
  castSlamScan,
  computeAStarPath,
  createCostmap,
  findCandidateFrontiers,
  type Point2D,
  type ScanRay,
} from './slamPlanner';
import type {
  AutonomyMissionState,
  ComputeHealth,
  DetectedTarget,
  EkfNavSource,
  EventSeverity,
  FaultInjectionState,
  FlightControllerHealth,
  MissionEvent,
  MotorDiagnostic,
  PerceptionTelemetry,
  PowerTelemetry,
  PreflightWaypoint,
  RailHealth,
  SimScenario,
  TelemetrySnapshot,
  TrajectoryPoint,
  Waypoint,
} from '../types/gcs';

export interface SimWorldState {
  telemetry: TelemetrySnapshot;
  trajectory: TrajectoryPoint[];
  waypoints: Waypoint[];
  targets: DetectedTarget[];
  events: MissionEvent[];
  lastTrailStamp: number;
  simStartEpochMs: number;
  eventCounter: number;
  lastTargetCheckSec: number;
  discoveredGrid: Int8Array;
  costmapGrid: Uint8Array;
  plannedPath: Point2D[];
  scanRays: ScanRay[];
  explorationComplete: boolean;
  targetObserveTimers: Record<string, number>;
  missionState: AutonomyMissionState;
  homePose: PreflightWaypoint | null;
  entryWaypoint: PreflightWaypoint | null;
}

function isoAt(baseEpochMs: number, missionSec: number): string {
  return new Date(baseEpochMs + missionSec * 1000).toISOString();
}

function wallAt(baseEpochMs: number, missionSec: number): string {
  return formatWallTime(new Date(baseEpochMs + missionSec * 1000));
}

export function detectCellCount(voltage: number): number {
  if (voltage < 5.0) return 3;
  if (voltage <= 13.0) return 3;
  if (voltage <= 17.4) return 4;
  if (voltage <= 21.6) return 5;
  if (voltage <= 25.9) return 6;
  if (voltage <= 30.2) return 7;
  if (voltage <= 34.6) return 8;
  if (voltage <= 43.2) return 10;
  return 12;
}

function buildPower(
  missionSec: number,
  armState: TelemetrySnapshot['armState'],
  speed: number,
  climbing: number,
  railSag: boolean,
  scenario: SimScenario = 'FULL_MISSION'
): PowerTelemetry {
  const mahCapacity = 4200; // 6S1P Molicel P42A Li-ion
  const isSpinning = armState === 'ARMED';
  const baseHoverCurrent = isSpinning ? 13.8 : 1.15;
  const dynamicCurrent = isSpinning
    ? speed * 1.95 + Math.max(0, climbing) * 4.8 + Math.sin(missionSec * 2.7) * 0.42
    : Math.sin(missionSec * 1.1) * 0.04;
  const packCurrent = Math.max(0.9, +(baseHoverCurrent + dynamicCurrent).toFixed(2));

  // In BATTERY_FAILSAFE demo mode, start at ~55% and drain steadily (~0.5%/s) so it crosses <=22% after 2+ survivors
  const mahUsed =
    scenario === 'BATTERY_FAILSAFE'
      ? clamp(Math.round(1890 + missionSec * 22.0), 0, mahCapacity)
      : clamp(Math.round(missionSec * 4.45 + 14), 0, mahCapacity);
  const remainingPct = clamp(+((1 - mahUsed / mahCapacity) * 100).toFixed(1), 0, 100);

  // Realistic 6S1P Li-ion open-circuit curve (4.18V -> 3.20V) minus IR sag
  const baseCellOcv = 3.28 + (remainingPct / 100) * 0.88;
  const sagPerCell = packCurrent * 0.011;
  const offsets = [0.006, -0.004, 0.009, -0.002, railSag ? -0.118 : -0.007, 0.003];
  const cells = offsets.map((off, idx) =>
    +clamp(
      baseCellOcv - sagPerCell + off + Math.sin(missionSec * 1.3 + idx) * 0.003,
      2.95,
      4.22
    ).toFixed(3)
  );

  const packVoltage = +cells.reduce((a, b) => a + b, 0).toFixed(2);
  const minCell = Math.min(...cells);
  const maxCell = Math.max(...cells);
  const cellDeltaMv = Math.round((maxCell - minCell) * 1000);
  const cellWarning: RailHealth =
    minCell < 3.35 || cellDeltaMv > 90
      ? 'CRIT'
      : minCell < 3.55 || cellDeltaMv > 45
        ? 'WARN'
        : 'NOMINAL';

  // 12V / 3A Radxa SBC buck rail
  const radxaCurrent = +(railSag ? 2.86 : 1.48 + Math.sin(missionSec * 1.9) * 0.14).toFixed(2);
  const radxaVoltage = +(railSag ? 11.24 : 12.02 - radxaCurrent * 0.025 + Math.cos(missionSec) * 0.01).toFixed(2);
  const radxaHealth: RailHealth =
    radxaVoltage < 11.4 || radxaCurrent > 2.75
      ? 'CRIT'
      : radxaVoltage < 11.7 || radxaCurrent > 2.4
        ? 'WARN'
        : 'NOMINAL';

  // 5V / 3A (15W) Luxonis OAK-D Lite buck rail
  const oakdCurrent = +(railSag ? 2.94 : 1.76 + Math.sin(missionSec * 3.1) * 0.16).toFixed(2);
  const oakdVoltage = +(railSag ? 4.61 : 5.04 - oakdCurrent * 0.018 + Math.sin(missionSec * 2.1) * 0.008).toFixed(2);
  const oakdPowerW = +(oakdVoltage * oakdCurrent).toFixed(1);
  const oakdHealth: RailHealth =
    oakdVoltage < 4.72 || oakdPowerW > 14.0
      ? 'CRIT'
      : oakdVoltage < 4.86 || oakdPowerW > 12.6
        ? 'WARN'
        : 'NOMINAL';

  const remainAh = (mahCapacity - mahUsed) / 1000;
  const estFlightMin = +(isSpinning ? (remainAh / Math.max(packCurrent, 8)) * 60 : (remainAh / 14.2) * 60).toFixed(1);
  const batteryTempC = +clamp(
    32.6 + Math.min(3.8, missionSec * 0.032) + Math.sin(missionSec * 0.55) * 0.4 + (railSag ? 1.6 : 0),
    32.0,
    38.0
  ).toFixed(1);

  return {
    packVoltage,
    packCurrent,
    packPowerW: Math.round(packVoltage * packCurrent),
    remainingPct,
    mahUsed,
    mahCapacity,
    cellCount: 6,
    packTempC: batteryTempC,
    batteryTempC,
    cells,
    cellDeltaMv,
    cellWarning,
    estFlightMin,
    radxa12v: {
      voltage: radxaVoltage,
      nominalV: 12.0,
      current: radxaCurrent,
      maxCurrent: 3.0,
      powerW: +(radxaVoltage * radxaCurrent).toFixed(1),
      tempC: +(44.2 + radxaCurrent * 6.2).toFixed(1),
      health: radxaHealth,
    },
    oakd5v: {
      voltage: oakdVoltage,
      nominalV: 5.0,
      current: oakdCurrent,
      maxCurrent: 3.0,
      powerW: oakdPowerW,
      maxPowerW: 15.0,
      tempC: +(46.8 + oakdCurrent * 5.8).toFixed(1),
      health: oakdHealth,
    },
  };
}

function buildCompute(missionSec: number, thermalSpike: boolean, oakdDrop: boolean): ComputeHealth {
  const cpuPct = Math.round(clamp(54 + Math.sin(missionSec * 1.4) * 7 + (thermalSpike ? 28 : 0), 18, 99));
  const npuPct = Math.round(clamp(38 + Math.cos(missionSec * 1.8) * 6 + (thermalSpike ? 31 : 0), 10, 98));
  const socTempC = +(58.4 + Math.min(8.5, missionSec * 0.055) + Math.sin(missionSec * 0.4) * 0.9 + (thermalSpike ? 16.8 : 0)).toFixed(1);
  const nvmeTempC = +(47.6 + Math.min(6.0, missionSec * 0.04) + (thermalSpike ? 14.2 : 0)).toFixed(1);
  const vpuLoadPct = oakdDrop ? 0 : Math.round(clamp(74 + Math.sin(missionSec * 2.5) * 5 + (thermalSpike ? 15 : 0), 0, 99));
  const vpuTempC = +(oakdDrop ? 39.2 : 61.8 + Math.min(6.8, missionSec * 0.045) + (thermalSpike ? 17.5 : 0)).toFixed(1);
  const thermalThrottling = socTempC >= 75.0;
  const vpuThrottling = vpuTempC >= 75.0;

  return {
    boardName: 'Radxa Dragon Q6A (QCS6490)',
    osLabel: 'Ubuntu 22.04 · ROS 2 Humble',
    cpuPct,
    npuPct,
    ramUsedGb: +(4.3 + Math.sin(missionSec * 0.3) * 0.14 + (missionSec > 45 ? 0.25 : 0)).toFixed(2),
    ramTotalGb: 8.0,
    socTempC,
    nvmeTempC,
    diskFreeGb: +(184.2 - missionSec * 0.018).toFixed(1),
    thermalThrottling,
    vpuName: 'Intel Movidius Myriad X',
    vpuLoadPct,
    vpuTempC,
    vpuThrottling,
    uptimeSec: Math.round(412 + missionSec),
    nodes: [
      {
        name: '/rust_safety_mux',
        runtime: 'RUST',
        rateHz: +(100.0 + Math.sin(missionSec * 3) * 0.2).toFixed(1),
        targetHz: 100,
        cpuPct: 3.4,
        memMb: 28,
        status: 'OK',
      },
      {
        name: '/mavlink2_ws_bridge',
        runtime: 'RUST',
        rateHz: +(50.0 + Math.cos(missionSec * 2) * 0.3).toFixed(1),
        targetHz: 50,
        cpuPct: 4.8,
        memMb: 42,
        status: 'OK',
      },
      {
        name: '/oakd_vio_node',
        runtime: 'C++',
        rateHz: oakdDrop ? 0 : +(thermalThrottling ? 23.4 : 29.9 + Math.sin(missionSec) * 0.1).toFixed(1),
        targetHz: 30,
        cpuPct: oakdDrop ? 1.2 : 21.6,
        memMb: 685,
        status: oakdDrop ? 'ERR' : thermalThrottling ? 'WARN' : 'OK',
      },
      {
        name: '/yolo_depth_projector',
        runtime: 'PY',
        rateHz: oakdDrop ? 0 : +(thermalThrottling ? 19.2 : 28.4 + Math.cos(missionSec * 1.5) * 0.6).toFixed(1),
        targetHz: 30,
        cpuPct: oakdDrop ? 0.6 : 11.8,
        memMb: 540,
        status: oakdDrop ? 'ERR' : thermalThrottling ? 'WARN' : 'OK',
      },
      {
        name: '/slam_toolbox_3d',
        runtime: 'C++',
        rateHz: +(10.0 + Math.sin(missionSec * 0.9) * 0.2).toFixed(1),
        targetHz: 10,
        cpuPct: 16.5,
        memMb: 1240,
        status: thermalThrottling ? 'WARN' : 'OK',
      },
      {
        name: '/nav2_indoor_planner',
        runtime: 'PY',
        rateHz: 5.0,
        targetHz: 5,
        cpuPct: 7.2,
        memMb: 390,
        status: 'OK',
      },
    ],
  };
}

function buildFc(
  missionSec: number,
  armState: TelemetrySnapshot['armState'],
  navSource: EkfNavSource,
  altitude: number,
  groundSpeed: number,
  vz: number,
  imuVibration: boolean,
  prevClip0: number,
  prevClip1: number,
  dt: number
): FlightControllerHealth {
  const armed = armState === 'ARMED';
  const baseThrottle = armed ? clamp(44 + vz * 11 + groundSpeed * 2.4, 24, 82) : 0;

  const motorSpecs: Array<{ id: number; position: MotorDiagnostic['position']; spin: MotorDiagnostic['spin']; trim: number }> = [
    { id: 1, position: 'FR', spin: 'CCW', trim: 0.8 },
    { id: 2, position: 'RL', spin: 'CCW', trim: -0.6 },
    { id: 3, position: 'FL', spin: 'CW', trim: 0.4 },
    { id: 4, position: 'RR', spin: 'CW', trim: -0.5 },
  ];

  const motors = motorSpecs.map((spec, idx) => {
    const jitter = armed ? Math.sin(missionSec * 6.5 + idx * 1.7) * 1.15 : 0;
    const faultExtra = imuVibration && idx === 0 && armed ? 5.2 : 0;
    const throttlePct = armed ? Math.round(clamp(baseThrottle + spec.trim + jitter + faultExtra, 12, 96)) : 0;
    const rpm = armed ? Math.round(2400 + throttlePct * 156 + jitter * 45) : 0;
    const pwmUs = armed ? Math.round(1080 + throttlePct * 8.4) : 1000;
    const currentA = armed ? +(1.1 + throttlePct * 0.056 + (faultExtra > 0 ? 1.4 : 0)).toFixed(1) : 0.0;
    const escTempC = +(31.5 + (armed ? 10.5 : 1.5) + missionSec * 0.05 + idx * 0.9 + (faultExtra > 0 ? 18.4 : 0)).toFixed(1);
    return {
      id: spec.id,
      position: spec.position,
      spin: spec.spin,
      rpm,
      pwmUs,
      currentA,
      escTempC,
      throttlePct,
    };
  }) as [MotorDiagnostic, MotorDiagnostic, MotorDiagnostic, MotorDiagnostic];

  const vibeBase = armed ? 7.2 : 0.4;
  const vibeSpike = imuVibration && armed ? 23.6 : 0;
  const vibeX = +(vibeBase + Math.abs(Math.sin(missionSec * 5.2)) * 2.6 + vibeSpike).toFixed(1);
  const vibeY = +(vibeBase + 0.6 + Math.abs(Math.cos(missionSec * 4.7)) * 2.9 + vibeSpike * 0.82).toFixed(1);
  const vibeZ = +(vibeBase + 2.1 + Math.abs(Math.sin(missionSec * 6.1)) * 3.4 + vibeSpike * 1.15).toFixed(1);

  const clipInc = imuVibration && armed && dt > 0 ? Math.round(dt * 12) : 0;
  const isFallback = navSource === 'FLOW_TOF_FALLBACK';

  return {
    boardName: 'Zerodrag Strix H7',
    firmware: 'ArduCopter 4.5.7 · EKF3',
    ekfCoreActive: isFallback ? 1 : 0,
    ekfSourceSet: isFallback ? 2 : 1,
    loopRateHz: 400,
    cpuLoadPct: Math.round(clamp(28 + Math.sin(missionSec * 1.7) * 2 + (isFallback ? 4 : 0), 15, 70)),
    imu0Healthy: !imuVibration || vibeZ < 38,
    imu1Healthy: true,
    magDisabledIndoor: true,
    vibeX,
    vibeY,
    vibeZ,
    clip0: prevClip0 + clipInc,
    clip1: prevClip1 + Math.floor(clipInc * 0.25),
    ekfInnovPos: +(isFallback ? 0.62 + Math.sin(missionSec * 2) * 0.09 : 0.14 + Math.sin(missionSec * 1.6) * 0.04).toFixed(2),
    ekfInnovVel: +(isFallback ? 0.34 + Math.cos(missionSec * 2.4) * 0.06 : 0.11 + Math.cos(missionSec * 2) * 0.03).toFixed(2),
    ekfInnovHgt: +(0.09 + Math.abs(Math.sin(missionSec * 1.4)) * 0.04).toFixed(2),
    ekfInnovFlow: +(isFallback ? 0.18 + Math.sin(missionSec * 2.8) * 0.04 : 0.22 + Math.sin(missionSec * 2.1) * 0.05).toFixed(2),
    baroAltM: +(altitude + Math.sin(missionSec * 0.35) * 0.18).toFixed(2),
    rcLink: {
      protocol: 'ELRS 2.4GHz',
      rateHz: 250,
      linkQualityPct: Math.round(clamp(99 - (isFallback ? 3 : 0) + Math.sin(missionSec * 0.8), 88, 100)),
      rssiDbm: Math.round(-54 - (isFallback ? 11 : 0) + Math.sin(missionSec * 0.9) * 3),
      snrDb: +(9.4 - (isFallback ? 2.6 : 0) + Math.cos(missionSec * 0.7) * 0.8).toFixed(1),
      failsafe: false,
    },
    motors,
  };
}

function buildPerception(
  missionSec: number,
  pose: TelemetrySnapshot['pose'],
  inLowLux: boolean,
  faults: FaultInjectionState,
  prevLoopClosures: number,
  prevLastLoopSec: number | null,
  fallbackElapsedSec: number,
  accumulatedDriftM: number
): PerceptionTelemetry {
  const vioLost = faults.vioDropout || faults.oakdLinkDrop || inLowLux;
  const nearEdge = !vioLost && pose.x > 8.6 && pose.x < 9.5 && pose.y > 1.8 && pose.y < 5.6;

  let vioStatus: PerceptionTelemetry['vioStatus'] = 'LOCKED';
  let featureCount = Math.round(186 + Math.sin(missionSec * 3.2) * 28);
  let vioQualityPct = Math.round(clamp(92 + Math.sin(missionSec * 1.9) * 5, 82, 99));
  let inlierRatioPct = Math.round(clamp(88 + Math.cos(missionSec * 2.2) * 4, 78, 96));
  let reason: string | null = null;

  if (faults.oakdLinkDrop) {
    vioStatus = 'LOST';
    featureCount = 0;
    vioQualityPct = 0;
    inlierRatioPct = 0;
    reason = 'OAK-D Lite USB3/DepthAI heartbeat timeout — VIO odometry stream stalled';
  } else if (faults.vioDropout) {
    vioStatus = 'LOST';
    featureCount = Math.max(4, Math.round(11 + Math.sin(missionSec * 5) * 4));
    vioQualityPct = Math.max(5, Math.round(14 + Math.cos(missionSec * 4) * 5));
    inlierRatioPct = Math.round(24 + Math.sin(missionSec * 3) * 6);
    reason = 'Manual fault injection: simulated feature starvation (< 45 tracked ORB keypoints)';
  } else if (inLowLux) {
    vioStatus = 'LOST';
    featureCount = Math.max(6, Math.round(16 + Math.sin(missionSec * 4.4) * 5));
    vioQualityPct = Math.round(19 + Math.cos(missionSec * 3.7) * 6);
    inlierRatioPct = Math.round(31 + Math.sin(missionSec * 2.9) * 7);
    reason = 'Low-texture smoke corridor (< 8 lux) — stereo VIO parallax covariance exceeded threshold';
  } else if (nearEdge) {
    vioStatus = 'DEGRADED';
    featureCount = Math.round(62 + Math.sin(missionSec * 4) * 11);
    vioQualityPct = Math.round(54 + Math.cos(missionSec * 3) * 8);
    inlierRatioPct = Math.round(64 + Math.sin(missionSec * 2.5) * 6);
    reason = 'Approaching low-illumination zone — preparing EKF3 source-set 2 pre-alignment';
  }

  const ambientLux = Math.round(
    clamp(inLowLux || faults.vioDropout ? 5 + Math.sin(missionSec * 2) * 1.5 : nearEdge ? 24 : 118 + Math.sin(missionSec * 0.7) * 14, 1, 260)
  );
  const flowQuality = Math.round(clamp(224 + Math.sin(missionSec * 2.8) * 14 - (inLowLux ? 16 : 0), 160, 251));
  const tofRange = +clamp(pose.z + Math.sin(missionSec * 4.1) * 0.012, 0.04, 4.0).toFixed(2);
  const driftCmPerM = +(vioLost ? 4.8 + Math.sin(missionSec) * 0.4 : nearEdge ? 1.4 : 0.42 + Math.abs(Math.cos(missionSec)) * 0.08).toFixed(2);

  return {
    fps: faults.oakdLinkDrop ? 0 : +(faults.thermalSpike ? 23.6 : 29.9 + Math.sin(missionSec * 2) * 0.1).toFixed(1),
    resolution: '640×400 · Stereo SGBM',
    modelName: 'YOLOv8n-SAR-FP16',
    inferenceMs: faults.oakdLinkDrop ? 0 : +(faults.thermalSpike ? 26.8 : 18.2 + Math.sin(missionSec * 3.4) * 1.1).toFixed(1),
    stereoBaselineCm: 7.5,
    vioStatus,
    vioQualityPct,
    featureCount,
    inlierRatioPct,
    loopClosures: prevLoopClosures,
    lastLoopClosureSec: prevLastLoopSec,
    driftCmPerM,
    accumulatedDriftM: +accumulatedDriftM.toFixed(2),
    vioFallbackReason: reason,
    fallbackElapsedSec: +fallbackElapsedSec.toFixed(1),
    ambientLux,
    imuAccelZ: +(9.81 + pose.vz * 0.7 + Math.sin(missionSec * 7.2) * (faults.imuVibration ? 2.4 : 0.14)).toFixed(2),
    imuGyroRateDps: +(Math.abs(Math.sin(missionSec * 2.4)) * 12 + pose.groundSpeed * 6).toFixed(1),
    opticalFlow: {
      vx: +(pose.vx + Math.sin(missionSec * 4.8) * 0.03).toFixed(2),
      vy: +(pose.vy + Math.cos(missionSec * 5.1) * 0.03).toFixed(2),
      quality: flowQuality,
      surfaceLock: flowQuality >= 120 && pose.z <= 3.6,
      sensorName: 'MicoAir MTF-01P (Optical Flow)',
    },
    downwardTof: {
      rangeM: tofRange,
      minRangeM: 0.04,
      maxRangeM: 8.0,
      signalRateMcps: +(14.6 - tofRange * 1.9 + Math.sin(missionSec * 3.1) * 0.4).toFixed(1),
      valid: tofRange >= 0.04 && tofRange <= 4.0,
      sensorName: 'Downward LiDAR / ToF (VL53L1X)',
    },
  };
}

export function createInitialSimState(autoStart = false, scenario: SimScenario = 'FULL_MISSION'): SimWorldState {
  const baseEpochMs = Date.now();
  const pose: TelemetrySnapshot['pose'] = {
    x: HOME_POSITION.x,
    y: HOME_POSITION.y,
    z: 0.12,
    rollDeg: 0,
    pitchDeg: 0,
    yawRad: Math.PI / 2,
    vx: 0,
    vy: 0,
    vz: 0,
    groundSpeed: 0,
  };
  const faults: FaultInjectionState = {
    vioDropout: false,
    thermalSpike: false,
    railSag: false,
    imuVibration: false,
    oakdLinkDrop: false,
  };

  const discoveredGrid = createInitialSlamGrid();
  const costmapGrid = createCostmap();
  const scanRays = castSlamScan(discoveredGrid, costmapGrid, pose.x, pose.y, pose.yawRad, true);

  const initialArmState: TelemetrySnapshot['armState'] = autoStart ? 'ARMED' : 'DISARMED';
  const initialFlightMode: TelemetrySnapshot['flightMode'] = autoStart ? 'AUTO' : 'GUIDED';
  const initialMissionState: AutonomyMissionState = autoStart ? 'EXPLORE' : 'IDLE';

  return {
    telemetry: {
      missionId: 'NIDAR 2026-27',
      vehicleName: 'AirMouse',
      teamName: 'Team Roxx Air Vehicles',
      missionSec: 0,
      armState: initialArmState,
      flightMode: initialFlightMode,
      navSource: 'VIO_PRIMARY',
      activeWaypointId: null,
      guidedGoal: null,
      links: {
        companion: { id: 'companion', label: 'COMP', hardware: 'Radxa Dragon Q6A', protocol: 'ROS 2 / WS', connected: true, degraded: false, latencyMs: 11, rateHz: 50 },
        fc: { id: 'fc', label: 'FC', hardware: 'Zerodrag Strix H7', protocol: 'MAVLink 2 (921600)', connected: true, degraded: false, latencyMs: 6, rateHz: 400 },
        oakd: { id: 'oakd', label: 'OAK-D', hardware: 'Luxonis OAK-D Lite', protocol: 'USB3 / Myriad X', connected: true, degraded: false, latencyMs: 18, rateHz: 30 },
      },
      pose,
      home: { ...HOME_POSITION },
      distFromHomeM: 0,
      pathLengthM: 0,
      power: buildPower(0, 'ARMED', 0, 0, false, scenario),
      perception: buildPerception(0, pose, false, faults, 0, null, 0, 0),
      compute: buildCompute(0, false, false),
      fc: buildFc(0, 'ARMED', 'VIO_PRIMARY', pose.z, 0, 0, false, 0, 0, 0),
      alertBannerDismissed: false,
    },
    trajectory: [{ x: pose.x, y: pose.y, z: pose.z, t: 0, navSource: 'VIO_PRIMARY' }],
    waypoints: [],
    targets: [],
    events: [
      {
        id: 'evt-2',
        missionSec: 0,
        wallTime: wallAt(baseEpochMs, 0),
        severity: 'NAV',
        source: 'ROS2',
        message: 'Frontier SLAM Explorer initialized — occupancy grid unknown outside Launch Area.',
      },
      {
        id: 'evt-1',
        missionSec: 0,
        wallTime: wallAt(baseEpochMs, 0),
        severity: 'INFO',
        source: 'EKF3',
        message: 'AirMouse armed at Launch Area · EKF_SRC_SET=1 (PRIMARY: OAK-D Lite VIO).',
      },
    ],
    lastTrailStamp: 0,
    simStartEpochMs: baseEpochMs,
    eventCounter: 2,
    lastTargetCheckSec: 0,
    discoveredGrid,
    costmapGrid,
    plannedPath: [{ x: 0.5, y: 0.5 }],
    scanRays,
    explorationComplete: false,
    targetObserveTimers: {},
    missionState: initialMissionState,
    homePose: null,
    entryWaypoint: null,
  };
}

export function pushEvent(
  events: MissionEvent[],
  counter: number,
  baseEpochMs: number,
  missionSec: number,
  severity: EventSeverity,
  source: MissionEvent['source'],
  message: string
): { events: MissionEvent[]; counter: number } {
  const nextCounter = counter + 1;
  const entry: MissionEvent = {
    id: `evt-${nextCounter}`,
    missionSec,
    wallTime: wallAt(baseEpochMs, missionSec),
    severity,
    source,
    message,
  };
  return {
    events: [entry, ...events].slice(0, 140),
    counter: nextCounter,
  };
}

export function stepSimulation(
  state: SimWorldState,
  dtRaw: number,
  faults: FaultInjectionState,
  scenario: SimScenario = 'FULL_MISSION'
): SimWorldState {
  const dt = clamp(dtRaw, 0.01, 0.25);
  const prev = state.telemetry;
  const missionSec = prev.missionSec + dt;
  let events = state.events;
  let eventCounter = state.eventCounter;
  let waypoints = state.waypoints;
  let activeWaypointId = prev.activeWaypointId;
  let guidedGoal = prev.guidedGoal;
  let armState = prev.armState;
  let flightMode = prev.flightMode;

  let { x, y, z, yawRad, vx, vy, vz, rollDeg, pitchDeg } = prev.pose;
  let pathLengthM = prev.pathLengthM;
  const discoveredGrid = state.discoveredGrid;
  const costmapGrid = state.costmapGrid;
  let plannedPath = [...state.plannedPath];
  let explorationComplete = state.explorationComplete;
  let missionState = state.missionState;
  const homePose = state.homePose;
  const entryWaypoint = state.entryWaypoint;
  const rtlHome = homePose ?? HOME_POSITION;
  const rtlEntry = entryWaypoint ?? { x: 0.5, y: 0.5 };

  // 1. Cast onboard OAK-D Lite / local safety rays to dynamically build occupancy grid & costmap
  const scanRays = castSlamScan(
    discoveredGrid,
    costmapGrid,
    x,
    y,
    yawRad,
    !faults.oakdLinkDrop
  );

  // Low-battery failsafe RTL & All-6-survivors mission completion RTL
  const confirmedCount = state.targets.filter((t) => t.dedupStatus === 'LOGGED').length;
  const lowBattery =
    scenario === 'BATTERY_FAILSAFE'
      ? confirmedCount >= 2 && (prev.power.remainingPct <= 22 || prev.power.packVoltage <= 20.4)
      : prev.power.remainingPct <= 22 || prev.power.packVoltage <= 20.4;
  if (armState === 'ARMED' && flightMode !== 'RTL' && flightMode !== 'LAND') {
    if (lowBattery) {
      flightMode = 'RTL';
      missionState = 'ASTAR_RTL';
      explorationComplete = true;
      const rtlPath = computeAStarPath(discoveredGrid, costmapGrid, x, y, rtlEntry.x, rtlEntry.y);
      plannedPath = [...rtlPath, { x: rtlEntry.x, y: rtlEntry.y }, { x: rtlHome.x, y: rtlHome.y }];
      const res = pushEvent(
        events,
        eventCounter,
        state.simStartEpochMs,
        missionSec,
        'WARN',
        'SAFETY',
        `LOW BATTERY FAILSAFE (${prev.power.remainingPct.toFixed(0)}% / ${prev.power.packVoltage.toFixed(1)}V) — Returning to Launch Area.`
      );
      events = res.events;
      eventCounter = res.counter;
    } else if (flightMode === 'AUTO' && !explorationComplete && confirmedCount >= GROUND_TRUTH_VICTIMS.length) {
      flightMode = 'RTL';
      missionState = 'ASTAR_RTL';
      explorationComplete = true;
      const rtlPath = computeAStarPath(discoveredGrid, costmapGrid, x, y, rtlEntry.x, rtlEntry.y);
      plannedPath = [...rtlPath, { x: rtlEntry.x, y: rtlEntry.y }, { x: rtlHome.x, y: rtlHome.y }];
      const res = pushEvent(
        events,
        eventCounter,
        state.simStartEpochMs,
        missionSec,
        'NAV',
        'ROS2',
        `All ${GROUND_TRUTH_VICTIMS.length} survivors located & confirmed — mission complete! Returning to Launch Area.`
      );
      events = res.events;
      eventCounter = res.counter;
    }
  }

  if (armState === 'KILLED') {
    vx *= 0.85;
    vy *= 0.85;
    vz = z > 0.08 ? -3.4 : 0;
    z = Math.max(0.08, z + vz * dt);
    x = clamp(x + vx * dt, 0.35, ARENA_WIDTH - 0.35);
    y = clamp(y + vy * dt, -0.85, ARENA_DEPTH - 0.35);
    rollDeg = z > 0.08 ? rollDeg + 25 * dt : 8;
    pitchDeg = z > 0.08 ? pitchDeg - 18 * dt : -4;
  } else if (armState === 'DISARMED') {
    vx = 0;
    vy = 0;
    vz = 0;
    z = Math.max(0.08, z - 0.5 * dt);
    rollDeg *= 0.85;
    pitchDeg *= 0.85;
  } else {
    // Active ARMED kinematics based on ArduPilot flight mode
    let targetPt: { x: number; y: number; z: number } | null = null;
    let cruiseSpeed = 0.92;

    if (flightMode === 'AUTO') {
      if (missionState === 'ARM_TAKEOFF') {
        targetPt = { x: rtlHome.x, y: rtlHome.y, z: 1.2 };
        cruiseSpeed = 0.55;
        if (z >= 1.15) {
          missionState = 'ENTER_MAZE';
          const res = pushEvent(
            events,
            eventCounter,
            state.simStartEpochMs,
            missionSec,
            'NAV',
            'ROS2',
            `ARM_TAKEOFF complete (1.2 m AGL) -> ENTER_MAZE toward P_entry (${rtlEntry.x.toFixed(2)}, ${rtlEntry.y.toFixed(2)}).`
          );
          events = res.events;
          eventCounter = res.counter;
        }
      } else if (missionState === 'ENTER_MAZE') {
        targetPt = { x: rtlEntry.x, y: rtlEntry.y, z: 1.2 };
        cruiseSpeed = 0.82;
        if (Math.hypot(rtlEntry.x - x, rtlEntry.y - y) < 0.15) {
          missionState = 'EXPLORE';
          plannedPath = [];
          const res = pushEvent(
            events,
            eventCounter,
            state.simStartEpochMs,
            missionSec,
            'NAV',
            'ROS2',
            'Reached P_entry — transitioning ENTER_MAZE -> EXPLORE (WFD + A*).'
          );
          events = res.events;
          eventCounter = res.counter;
        }
      } else if (y < 0.28 && !explorationComplete) {
        // Initial entry fallback from Launch Area into (0.5, 0.5)
        targetPt = { x: 0.5, y: 0.5, z: 1.25 };
        cruiseSpeed = 0.78;
      } else {
        // Check if current A* path is blocked by a newly discovered OCCUPIED cell
        const pathBlocked = plannedPath.some((pt) => {
          const cell = worldToCell(pt.x, pt.y);
          return discoveredGrid[cell.r * SLAM_COLS + cell.c] === CELL_OCCUPIED;
        });
        if (pathBlocked) {
          plannedPath = [];
        }

        // Replan using Frontier Exploration + A* when path is empty
        if (plannedPath.length === 0 && !explorationComplete) {
          const candidates = findCandidateFrontiers(discoveredGrid, costmapGrid, x, y, yawRad);
          for (const cand of candidates) {
            const goalW = { x: (cand.c + 0.5) * 0.25, y: (cand.r + 0.5) * 0.25 };
            const path = computeAStarPath(discoveredGrid, costmapGrid, x, y, goalW.x, goalW.y);
            if (path.length > 0) {
              plannedPath = path;
              break;
            }
          }
          if (plannedPath.length === 0) {
            explorationComplete = true;
            flightMode = 'RTL';
            const rtlPath = computeAStarPath(discoveredGrid, costmapGrid, x, y, 0.5, 0.5);
            plannedPath = [...rtlPath, { x: HOME_POSITION.x, y: HOME_POSITION.y }];
            const res = pushEvent(
              events,
              eventCounter,
              state.simStartEpochMs,
              missionSec,
              'NAV',
              'ROS2',
              'All reachable frontiers explored — A* RTL planned back to Launch Area.'
            );
            events = res.events;
            eventCounter = res.counter;
          }
        }

        if (plannedPath.length > 0) {
          const nextPt = plannedPath[0];
          if (Math.hypot(nextPt.x - x, nextPt.y - y) < 0.26) {
            plannedPath = plannedPath.slice(1);
          }
          if (plannedPath.length > 0) {
            targetPt = { x: plannedPath[0].x, y: plannedPath[0].y, z: 1.25 };
            cruiseSpeed = 0.94;
          } else if (explorationComplete && Math.hypot(HOME_POSITION.x - x, HOME_POSITION.y - y) < 0.35) {
            armState = 'DISARMED';
            const res = pushEvent(
              events,
              eventCounter,
              state.simStartEpochMs,
              missionSec,
              'NAV',
              'MAVLINK',
              'Autonomous SLAM sweep complete — landed at Launch Area & disarmed.'
            );
            events = res.events;
            eventCounter = res.counter;
          }
        }
      }
    } else if (flightMode === 'GUIDED' && guidedGoal) {
      targetPt = guidedGoal;
      cruiseSpeed = 1.05;
    } else if (flightMode === 'RTL') {
      missionState = 'ASTAR_RTL';
      if (plannedPath.length === 0) {
        const rtlPath = computeAStarPath(discoveredGrid, costmapGrid, x, y, rtlEntry.x, rtlEntry.y);
        if (rtlPath.length > 0) {
          plannedPath = [...rtlPath, { x: rtlEntry.x, y: rtlEntry.y }, { x: rtlHome.x, y: rtlHome.y }];
        } else {
          // Breadcrumb fallback: retrace flown trajectory back to P_entry -> P_home
          const reversed = [...state.trajectory]
            .reverse()
            .filter((_, idx) => idx % 2 === 0)
            .map((pt) => ({ x: pt.x, y: pt.y }));
          plannedPath = [...reversed, { x: rtlEntry.x, y: rtlEntry.y }, { x: rtlHome.x, y: rtlHome.y }];
        }
      }
      if (plannedPath.length > 0) {
        const nextPt = plannedPath[0];
        if (Math.hypot(nextPt.x - x, nextPt.y - y) < 0.26 && plannedPath.length > 1) {
          plannedPath = plannedPath.slice(1);
        }
        targetPt = { x: plannedPath[0].x, y: plannedPath[0].y, z: 1.25 };
      }
      cruiseSpeed = 1.05;
      const distHome = Math.hypot(rtlHome.x - x, rtlHome.y - y);
      if (distHome < 0.35) {
        targetPt = { x: rtlHome.x, y: rtlHome.y, z: 0.08 };
        if (z <= 0.14) {
          armState = 'DISARMED';
          missionState = 'DONE';
          const res = pushEvent(events, eventCounter, state.simStartEpochMs, missionSec, 'NAV', 'MAVLINK', 'RTL touchdown at Launch Area — motors automatically disarmed.');
          events = res.events;
          eventCounter = res.counter;
        }
      }
    } else if (flightMode === 'LAND') {
      vx *= 0.82;
      vy *= 0.82;
      vz = -0.45;
      z = Math.max(0.08, z + vz * dt);
      if (z <= 0.1) {
        armState = 'DISARMED';
        const res = pushEvent(events, eventCounter, state.simStartEpochMs, missionSec, 'WARN', 'SAFETY', 'Touchdown confirmed by downward ToF (0.08m) — Strix H7 disarmed.');
        events = res.events;
        eventCounter = res.counter;
      }
    } else {
      const hoverJitter = prev.navSource === 'FLOW_TOF_FALLBACK' ? 0.035 : 0.012;
      vx = Math.sin(missionSec * 1.4) * hoverJitter;
      vy = Math.cos(missionSec * 1.1) * hoverJitter;
      vz = Math.sin(missionSec * 1.9) * 0.02;
      z = clamp(z + vz * dt, 0.35, 2.35);
      const nx = clamp(x + vx * dt, 0.35, ARENA_WIDTH - 0.35);
      const ny = clamp(y + vy * dt, -0.85, ARENA_DEPTH - 0.35);
      if (!isPointBlocked(nx, ny, 0.18)) {
        x = nx;
        y = ny;
      }
      rollDeg = Math.sin(missionSec * 1.3) * 0.9;
      pitchDeg = Math.cos(missionSec * 1.1) * 0.9;
    }

    if (targetPt) {
      const dx = targetPt.x - x;
      const dy = targetPt.y - y;
      const dz = targetPt.z - z;
      const dist2d = Math.hypot(dx, dy);

      if (flightMode === 'GUIDED' && dist2d < 0.25 && Math.abs(dz) < 0.2) {
        guidedGoal = null;
        vx = 0;
        vy = 0;
        vz = 0;
        const res = pushEvent(
          events,
          eventCounter,
          state.simStartEpochMs,
          missionSec,
          'NAV',
          'ROS2',
          `Guided setpoint (${targetPt.x.toFixed(1)}, ${targetPt.y.toFixed(1)}, ${targetPt.z.toFixed(1)})m achieved. Holding hover.`
        );
        events = res.events;
        eventCounter = res.counter;
      } else {
        const speedFactor = prev.navSource === 'FLOW_TOF_FALLBACK' ? 0.72 : 1.0;
        const desiredSpeed = Math.min(cruiseSpeed * speedFactor, Math.max(0.24, dist2d * 1.4));
        const desiredVx = dist2d > 0.03 ? (dx / dist2d) * desiredSpeed : 0;
        const desiredVy = dist2d > 0.03 ? (dy / dist2d) * desiredSpeed : 0;
        const desiredVz = clamp(dz * 1.4, -0.55, 0.55);

        const blend = Math.min(1, dt * 4.5);
        vx += (desiredVx - vx) * blend;
        vy += (desiredVy - vy) * blend;
        vz += (desiredVz - vz) * blend;

        const stepX = vx * dt;
        const stepY = vy * dt;
        const candX = clamp(x + stepX, 0.35, ARENA_WIDTH - 0.35);
        const candY = clamp(y + stepY, -0.85, ARENA_DEPTH - 0.35);

        // Hard collision guard against ground-truth walls (nudge toward 1m cell center if grazing)
        if (!isPointBlocked(candX, candY, 0.14)) {
          x = candX;
          y = candY;
          pathLengthM += Math.hypot(stepX, stepY);
        } else {
          if (!isPointBlocked(candX, y, 0.14)) {
            x = candX;
            pathLengthM += Math.abs(stepX);
          } else if (!isPointBlocked(x, candY, 0.14)) {
            y = candY;
            pathLengthM += Math.abs(stepY);
          } else {
            const cx = Math.floor(x) + 0.5;
            const cy = Math.floor(y) + 0.5;
            x += (cx - x) * Math.min(1, dt * 4);
            y += (cy - y) * Math.min(1, dt * 4);
            vx = 0;
            vy = 0;
            plannedPath = [];
          }
        }
        z = clamp(z + vz * dt, 0.08, 2.35);

        if (dist2d > 0.12) {
          const desiredYaw = Math.atan2(dy, dx);
          const diff = normalizeAngle(desiredYaw - yawRad);
          yawRad = normalizeAngle(yawRad + diff * Math.min(1, dt * 4.2));
        }
        pitchDeg = clamp(Math.hypot(vx, vy) * 5.2, 0, 12);
        rollDeg = clamp(Math.sin(missionSec * 1.8) * 1.6, -8, 8);
      }
    }
  }

  const groundSpeed = +Math.hypot(vx, vy).toFixed(2);
  const pose: TelemetrySnapshot['pose'] = {
    x: +x.toFixed(3),
    y: +y.toFixed(3),
    z: +z.toFixed(3),
    rollDeg: +rollDeg.toFixed(1),
    pitchDeg: +pitchDeg.toFixed(1),
    yawRad,
    vx: +vx.toFixed(2),
    vy: +vy.toFixed(2),
    vz: +vz.toFixed(2),
    groundSpeed,
  };

  // EKF3 Navigation source determination
  const lowLuxZone = isInsideLowTextureZone(pose.x, pose.y);
  const vioLost = faults.vioDropout || faults.oakdLinkDrop || Boolean(lowLuxZone);
  const navSource: EkfNavSource = vioLost ? 'FLOW_TOF_FALLBACK' : 'VIO_PRIMARY';

  let loopClosures = prev.perception.loopClosures;
  let lastLoopClosureSec = prev.perception.lastLoopClosureSec;
  let fallbackElapsedSec = prev.perception.fallbackElapsedSec;
  let accumulatedDriftM = prev.perception.accumulatedDriftM;
  let alertBannerDismissed = prev.alertBannerDismissed;

  if (navSource === 'FLOW_TOF_FALLBACK') {
    fallbackElapsedSec += dt;
    accumulatedDriftM += groundSpeed * dt * 0.048;
  } else {
    fallbackElapsedSec = 0;
    accumulatedDriftM += groundSpeed * dt * 0.004;
  }

  if (prev.navSource === 'VIO_PRIMARY' && navSource === 'FLOW_TOF_FALLBACK') {
    alertBannerDismissed = false;
    const cause = faults.oakdLinkDrop
      ? 'OAK-D Lite link dropped'
      : faults.vioDropout
        ? 'manual fault injected'
        : `entered ${lowLuxZone?.label ?? 'low-texture zone'}`;
    const res = pushEvent(
      events,
      eventCounter,
      state.simStartEpochMs,
      missionSec,
      'CRIT',
      'EKF3',
      `VIO TRACKING LOST (${cause}). Switched EKF_SRC_SET → 2 [FALLBACK: OPTICAL FLOW + TOF].`
    );
    events = res.events;
    eventCounter = res.counter;
  } else if (prev.navSource === 'FLOW_TOF_FALLBACK' && navSource === 'VIO_PRIMARY') {
    loopClosures += 1;
    lastLoopClosureSec = missionSec;
    accumulatedDriftM = Math.max(0.03, accumulatedDriftM * 0.25);
    const res = pushEvent(
      events,
      eventCounter,
      state.simStartEpochMs,
      missionSec,
      'NAV',
      'EKF3',
      `OAK-D Lite VIO relocalized + loop closure #${loopClosures}. Restored EKF_SRC_SET → 1 [PRIMARY: VIO].`
    );
    events = res.events;
    eventCounter = res.counter;
  }

  // Record trajectory point periodically
  let trajectory = state.trajectory;
  let lastTrailStamp = state.lastTrailStamp;
  if (missionSec - lastTrailStamp >= 0.45) {
    const lastPt = trajectory[trajectory.length - 1];
    if (!lastPt || Math.hypot(pose.x - lastPt.x, pose.y - lastPt.y) > 0.08 || Math.abs(pose.z - lastPt.z) > 0.08) {
      trajectory = [
        ...trajectory.slice(-480),
        { x: pose.x, y: pose.y, z: pose.z, t: missionSec, navSource },
      ];
    }
    lastTrailStamp = missionSec;
  }

  // Dynamic line-of-sight target discovery (within 3.5m & 120° FOV): Pending -> Confirmed after 1.5s
  let targets = state.targets;
  const targetObserveTimers = { ...state.targetObserveTimers };
  const lastTargetCheckSec = state.lastTargetCheckSec;
  if (!faults.oakdLinkDrop && !lowLuxZone) {
    for (const v of GROUND_TRUTH_VICTIMS) {
      const dx = v.x - pose.x;
      const dy = v.y - pose.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 3.5 || dist < 0.35) continue;
      const bearing = Math.atan2(dy, dx);
      const relAngle = Math.abs(normalizeAngle(bearing - pose.yawRad));
      if (relAngle > CAMERA_HFOV_RAD * 0.52) continue;
      if (!hasLineOfSight(pose.x, pose.y, v.x, v.y)) continue;

      targetObserveTimers[v.id] = (targetObserveTimers[v.id] ?? 0) + dt;
      const existingIdx = targets.findIndex((t) => Math.hypot(t.x - v.x, t.y - v.y) <= DEDUP_RADIUS_M);
      if (existingIdx === -1) {
        const conf = +clamp(v.baseConfidence - dist * 0.012, 0.74, 0.98).toFixed(2);
        const created: DetectedTarget = {
          id: v.id,
          label: v.label,
          posture: v.posture,
          x: +(v.x + Math.sin(missionSec * 2) * 0.04).toFixed(2),
          y: +(v.y + Math.cos(missionSec * 2) * 0.04).toFixed(2),
          z: v.z,
          uncertaintyM: +(0.09 + dist * 0.025).toFixed(2),
          confidence: conf,
          firstSeenSec: missionSec,
          lastSeenSec: missionSec,
          firstSeenIso: isoAt(state.simStartEpochMs, missionSec),
          lastSeenIso: isoAt(state.simStartEpochMs, missionSec),
          sightings: 1,
          mergedDuplicates: 0,
          dedupStatus: 'NEW',
          roomLabel: v.roomLabel,
          distanceAtDetectM: +dist.toFixed(2),
          bboxHint: { w: v.widthM, h: v.heightM },
        };
        targets = [created, ...targets];
        const res = pushEvent(
          events,
          eventCounter,
          state.simStartEpochMs,
          missionSec,
          'DETECT',
          'OAK-D',
          `Pending target ${created.id} [PERSON · ${created.posture}] @ (${created.x.toFixed(2)}, ${created.y.toFixed(2)})m · observing...`
        );
        events = res.events;
        eventCounter = res.counter;
      } else {
        const existing = targets[existingIdx];
        if (existing.dedupStatus === 'NEW' && targetObserveTimers[v.id] >= 1.5) {
          const confirmed: DetectedTarget = {
            ...existing,
            sightings: existing.sightings + 1,
            mergedDuplicates: existing.mergedDuplicates + 1,
            lastSeenSec: missionSec,
            lastSeenIso: isoAt(state.simStartEpochMs, missionSec),
            uncertaintyM: +Math.max(0.05, existing.uncertaintyM - 0.03).toFixed(2),
            dedupStatus: 'LOGGED',
          };
          targets = targets.map((t, i) => (i === existingIdx ? confirmed : t));
          const res = pushEvent(
            events,
            eventCounter,
            state.simStartEpochMs,
            missionSec,
            'INFO',
            'ROS2',
            `Confirmed target ${existing.id} after ${targetObserveTimers[v.id].toFixed(1)}s observation & spatial deduplication.`
          );
          events = res.events;
          eventCounter = res.counter;
        }
      }
    }
  }

  const perception = buildPerception(
    missionSec,
    pose,
    Boolean(lowLuxZone),
    faults,
    loopClosures,
    lastLoopClosureSec,
    fallbackElapsedSec,
    accumulatedDriftM
  );
  const power = buildPower(missionSec, armState, groundSpeed, vz, faults.railSag, scenario);
  const compute = buildCompute(missionSec, faults.thermalSpike, faults.oakdLinkDrop);
  const fc = buildFc(
    missionSec,
    armState,
    navSource,
    pose.z,
    groundSpeed,
    vz,
    faults.imuVibration,
    prev.fc.clip0,
    prev.fc.clip1,
    dt
  );

  return {
    telemetry: {
      ...prev,
      missionSec,
      armState,
      flightMode,
      navSource,
      activeWaypointId,
      guidedGoal,
      links: {
        companion: {
          ...prev.links.companion,
          latencyMs: Math.round(10 + Math.sin(missionSec * 2.1) * 3 + (faults.thermalSpike ? 9 : 0)),
          degraded: faults.thermalSpike,
        },
        fc: {
          ...prev.links.fc,
          latencyMs: Math.round(5 + Math.cos(missionSec * 2.7) * 2),
          degraded: faults.imuVibration,
        },
        oakd: {
          ...prev.links.oakd,
          connected: !faults.oakdLinkDrop,
          degraded: !faults.oakdLinkDrop && (navSource === 'FLOW_TOF_FALLBACK' || faults.thermalSpike),
          latencyMs: faults.oakdLinkDrop ? 0 : Math.round(17 + Math.sin(missionSec * 3.1) * 3),
          rateHz: faults.oakdLinkDrop ? 0 : Math.round(perception.fps),
        },
      },
      pose,
      distFromHomeM: +Math.hypot(pose.x - HOME_POSITION.x, pose.y - HOME_POSITION.y).toFixed(2),
      pathLengthM: +pathLengthM.toFixed(2),
      power,
      perception,
      compute,
      fc,
      alertBannerDismissed,
    },
    trajectory,
    waypoints,
    targets,
    events,
    lastTrailStamp,
    simStartEpochMs: state.simStartEpochMs,
    eventCounter,
    lastTargetCheckSec,
    discoveredGrid,
    costmapGrid,
    plannedPath,
    scanRays,
    explorationComplete,
    targetObserveTimers,
    missionState,
    homePose,
    entryWaypoint,
  };
}

// Deterministic keyframes for the 110-second Mission Replay track in 15x15m Reference Arena
const REPLAY_KEYFRAMES: Array<{ t: number; x: number; y: number; z: number; wp: number }> = [
  { t: 0, x: 0.5, y: -0.7, z: 0.08, wp: 1 },
  { t: 4, x: 0.5, y: 0.5, z: 1.25, wp: 2 },
  { t: 12, x: 4.5, y: 0.5, z: 1.25, wp: 3 },
  { t: 18, x: 3.5, y: 2.5, z: 1.25, wp: 4 },
  { t: 28, x: 7.5, y: 0.5, z: 1.25, wp: 6 },
  { t: 40, x: 12.5, y: 2.5, z: 1.25, wp: 8 },
  { t: 54, x: 13.5, y: 8.5, z: 1.25, wp: 11 },
  { t: 68, x: 9.5, y: 5.5, z: 1.25, wp: 12 },
  { t: 82, x: 8.5, y: 7.5, z: 1.25, wp: 13 },
  { t: 96, x: 2.5, y: 8.5, z: 1.25, wp: 14 },
  { t: 110, x: 0.5, y: 5.5, z: 1.25, wp: 15 },
];

function interpReplayPose(sec: number): { x: number; y: number; z: number; vx: number; vy: number; vz: number; yawRad: number; wp: number } {
  const t = clamp(sec, 0, REPLAY_DURATION_SEC);
  let i = 0;
  while (i < REPLAY_KEYFRAMES.length - 2 && REPLAY_KEYFRAMES[i + 1].t < t) {
    i++;
  }
  const a = REPLAY_KEYFRAMES[i];
  const b = REPLAY_KEYFRAMES[i + 1];
  const span = Math.max(0.001, b.t - a.t);
  const u = (t - a.t) / span;
  const x = a.x + (b.x - a.x) * u;
  const y = a.y + (b.y - a.y) * u;
  const z = a.z + (b.z - a.z) * u;
  const vx = (b.x - a.x) / span;
  const vy = (b.y - a.y) / span;
  const vz = (b.z - a.z) / span;
  const yawRad = Math.hypot(vx, vy) > 0.05 ? Math.atan2(vy, vx) + Math.sin(t * 0.7) * 0.2 : 0.56;
  return { x, y, z, vx, vy, vz, yawRad, wp: a.wp };
}

const REPLAY_EPOCH = Date.UTC(2026, 10, 14, 9, 42, 0);

export function sampleReplayState(secRaw: number, faults: FaultInjectionState): SimWorldState {
  const sec = clamp(secRaw, 0, REPLAY_DURATION_SEC);
  const p = interpReplayPose(sec);
  const inCorridor = (sec >= 64 && sec <= 74) || Boolean(isInsideLowTextureZone(p.x, p.y));
  const navSource: EkfNavSource = inCorridor || faults.vioDropout || faults.oakdLinkDrop ? 'FLOW_TOF_FALLBACK' : 'VIO_PRIMARY';
  const fallbackElapsed = navSource === 'FLOW_TOF_FALLBACK' ? Math.max(0.2, sec - 64) : 0;

  const trajectory: TrajectoryPoint[] = [];
  let pathLengthM = 0;
  for (let t = 0; t <= sec; t += 0.65) {
    const sp = interpReplayPose(t);
    const fb = (t >= 37 && t <= 51) || Boolean(isInsideLowTextureZone(sp.x, sp.y));
    if (trajectory.length > 0) {
      const prev = trajectory[trajectory.length - 1];
      pathLengthM += Math.hypot(sp.x - prev.x, sp.y - prev.y);
    }
    trajectory.push({
      x: sp.x,
      y: sp.y,
      z: sp.z,
      t,
      navSource: fb ? 'FLOW_TOF_FALLBACK' : 'VIO_PRIMARY',
    });
  }
  trajectory.push({ x: p.x, y: p.y, z: p.z, t: sec, navSource });

  const groundSpeed = +Math.hypot(p.vx, p.vy).toFixed(2);
  const pose: TelemetrySnapshot['pose'] = {
    x: +p.x.toFixed(3),
    y: +p.y.toFixed(3),
    z: +p.z.toFixed(3),
    rollDeg: +(Math.sin(sec * 1.4) * 1.6).toFixed(1),
    pitchDeg: +(groundSpeed * 5.0).toFixed(1),
    yawRad: p.yawRad,
    vx: +p.vx.toFixed(2),
    vy: +p.vy.toFixed(2),
    vz: +p.vz.toFixed(2),
    groundSpeed,
  };

  const loopClosures = sec >= 92 ? 4 : sec >= 70 ? 3 : sec >= 51 ? 2 : sec >= 14 ? 1 : 0;
  const lastLoop = sec >= 92 ? 92 : sec >= 70 ? 70 : sec >= 51 ? 51 : sec >= 14 ? 14 : null;
  const drift = navSource === 'FLOW_TOF_FALLBACK' ? 0.08 + fallbackElapsed * 0.022 : 0.04 + (sec % 18) * 0.004;

  const schedule: Array<{ victimIdx: number; firstSec: number; logSec: number; dist: number; sightingsMax: number }> = [
    { victimIdx: 0, firstSec: 16, logSec: 21, dist: 1.9, sightingsMax: 4 },
    { victimIdx: 1, firstSec: 28, logSec: 34, dist: 1.8, sightingsMax: 3 },
    { victimIdx: 2, firstSec: 40, logSec: 46, dist: 2.1, sightingsMax: 4 },
    { victimIdx: 5, firstSec: 54, logSec: 60, dist: 2.0, sightingsMax: 3 },
    { victimIdx: 4, firstSec: 82, logSec: 88, dist: 1.9, sightingsMax: 3 },
    { victimIdx: 3, firstSec: 96, logSec: 102, dist: 2.2, sightingsMax: 2 },
  ];

  const targets: DetectedTarget[] = schedule
    .filter((s) => sec >= s.firstSec)
    .map((s) => {
      const v = GROUND_TRUTH_VICTIMS[s.victimIdx];
      const sightings = clamp(1 + Math.floor((sec - s.firstSec) / 2.2), 1, s.sightingsMax);
      const dedupStatus: DetectedTarget['dedupStatus'] =
        sec >= s.logSec ? 'LOGGED' : sightings > 1 ? 'MERGED' : 'NEW';
      return {
        id: v.id,
        label: v.label,
        posture: v.posture,
        x: v.x,
        y: v.y,
        z: v.z,
        uncertaintyM: +Math.max(0.06, 0.16 - sightings * 0.02).toFixed(2),
        confidence: v.baseConfidence,
        firstSeenSec: s.firstSec,
        lastSeenSec: Math.min(sec, s.firstSec + sightings * 1.9),
        firstSeenIso: isoAt(REPLAY_EPOCH, s.firstSec),
        lastSeenIso: isoAt(REPLAY_EPOCH, Math.min(sec, s.firstSec + sightings * 1.9)),
        sightings,
        mergedDuplicates: sightings - 1,
        dedupStatus,
        roomLabel: v.roomLabel,
        distanceAtDetectM: s.dist,
        bboxHint: { w: v.widthM, h: v.heightM },
      };
    })
    .reverse();

  const timelineEvents: Array<{ sec: number; severity: EventSeverity; source: MissionEvent['source']; message: string }> = [
    { sec: 0, severity: 'INFO', source: 'EKF3', message: '[REPLAY BAG] Flight log airmouse_nidar_run07.mcap loaded · 15×15m Reference Arena.' },
    { sec: 4, severity: 'NAV', source: 'MAVLINK', message: 'Entered arena via Launch Area (AGL 1.25m ToF verified).' },
    { sec: 16, severity: 'DETECT', source: 'OAK-D', message: 'NEW target S1 [PERSON · SUPINE] @ (2.35, 3.05, 0.34)m · conf 94%.' },
    { sec: 28, severity: 'DETECT', source: 'OAK-D', message: 'NEW target S2 [PERSON · SEATED] @ (7.45, 1.35, 0.58)m · conf 91%.' },
    { sec: 40, severity: 'DETECT', source: 'OAK-D', message: 'NEW target S3 [PERSON · CROUCHED] @ (11.45, 2.45, 0.52)m · conf 88%.' },
    { sec: 54, severity: 'DETECT', source: 'OAK-D', message: 'NEW target S6 [PERSON · SEATED] @ (13.35, 9.25, 0.56)m · conf 90%.' },
    { sec: 64, severity: 'CRIT', source: 'EKF3', message: 'VIO TRACKING LOST in Low-Lux Corridor (<8 lux). Fallback: OPTICAL FLOW + TOF.' },
    { sec: 74, severity: 'NAV', source: 'EKF3', message: 'OAK-D Lite VIO relocalized + loop closure #2. Restored PRIMARY: OAK-D LITE VIO.' },
    { sec: 82, severity: 'DETECT', source: 'OAK-D', message: 'NEW target S5 [PERSON · PARTIAL_OCCLUDED] @ (7.35, 8.15, 0.44)m · conf 86%.' },
    { sec: 96, severity: 'DETECT', source: 'OAK-D', message: 'NEW target S4 [PERSON · SUPINE] @ (2.35, 9.25, 0.34)m · conf 92%.' },
  ];

  const events: MissionEvent[] = timelineEvents
    .filter((e) => sec >= e.sec)
    .reverse()
    .map((e, idx) => ({
      id: `rep-${idx}`,
      missionSec: e.sec,
      wallTime: wallAt(REPLAY_EPOCH, e.sec),
      severity: e.severity,
      source: e.source,
      message: e.message,
    }));

  const armState: TelemetrySnapshot['armState'] = sec < 0.2 ? 'DISARMED' : 'ARMED';
  const perception = buildPerception(sec, pose, inCorridor, faults, loopClosures, lastLoop, fallbackElapsed, drift);

  const discoveredGrid = createInitialSlamGrid();
  const costmapGrid = createCostmap();
  let scanRays: ScanRay[] = [];
  for (const pt of trajectory) {
    scanRays = castSlamScan(discoveredGrid, costmapGrid, pt.x, pt.y, pose.yawRad, !faults.oakdLinkDrop);
  }

  return {
    telemetry: {
      missionId: 'NIDAR 2026-27',
      vehicleName: 'AirMouse',
      teamName: 'Team Roxx Air Vehicles',
      missionSec: sec,
      armState,
      flightMode: sec >= 102 ? 'RTL' : 'AUTO',
      navSource,
      activeWaypointId: p.wp,
      guidedGoal: null,
      links: {
        companion: { id: 'companion', label: 'COMP', hardware: 'Radxa Dragon Q6A', protocol: 'MCAP Replay', connected: true, degraded: false, latencyMs: 4, rateHz: 50 },
        fc: { id: 'fc', label: 'FC', hardware: 'Zerodrag Strix H7', protocol: 'MAVLink 2 Log', connected: true, degraded: false, latencyMs: 2, rateHz: 400 },
        oakd: { id: 'oakd', label: 'OAK-D', hardware: 'Luxonis OAK-D Lite', protocol: 'Stereo Replay', connected: !faults.oakdLinkDrop, degraded: navSource === 'FLOW_TOF_FALLBACK', latencyMs: 12, rateHz: 30 },
      },
      pose,
      home: { ...HOME_POSITION },
      distFromHomeM: +Math.hypot(pose.x - HOME_POSITION.x, pose.y - HOME_POSITION.y).toFixed(2),
      pathLengthM: +pathLengthM.toFixed(2),
      power: buildPower(sec, armState, groundSpeed, p.vz, faults.railSag),
      perception,
      compute: buildCompute(sec, faults.thermalSpike, faults.oakdLinkDrop),
      fc: buildFc(sec, armState, navSource, pose.z, groundSpeed, p.vz, faults.imuVibration, 0, 0, 0),
      alertBannerDismissed: false,
    },
    trajectory,
    waypoints: DEFAULT_WAYPOINTS.map((w) => ({ ...w, reached: w.id < p.wp })),
    targets,
    events,
    lastTrailStamp: sec,
    simStartEpochMs: REPLAY_EPOCH,
    eventCounter: events.length,
    lastTargetCheckSec: sec,
    discoveredGrid,
    costmapGrid,
    plannedPath: [],
    scanRays,
    explorationComplete: sec >= 102,
    targetObserveTimers: {},
    missionState: sec >= 102 ? 'ASTAR_RTL' : 'EXPLORE',
    homePose: null,
    entryWaypoint: null,
  };
}
