export type FlightMode =
  | 'AUTO'
  | 'GUIDED'
  | 'LOITER'
  | 'POSHOLD'
  | 'ALT_HOLD'
  | 'RTL'
  | 'LAND';

export type ArmState = 'DISARMED' | 'ARMED' | 'KILLED';

export type EkfNavSource = 'VIO_PRIMARY' | 'FLOW_TOF_FALLBACK';

export type VioStatus = 'LOCKED' | 'DEGRADED' | 'LOST';

export type DataSourceMode = 'SIMULATION' | 'REPLAY' | 'LIVE';

export type SimScenario = 'FULL_MISSION' | 'BATTERY_FAILSAFE';

export type VisionFeedMode = 'RGB_AI' | 'STEREO_DEPTH' | 'VIO_IMU' | 'FLOW_TOF';

export type MapViewMode = '2D' | '3D';

export type TargetDedupStatus = 'NEW' | 'LOGGED' | 'MERGED';

export type RailHealth = 'NOMINAL' | 'WARN' | 'CRIT';

export type EventSeverity = 'INFO' | 'NAV' | 'DETECT' | 'WARN' | 'CRIT';

export type SafetyActionType = 'HOLD' | 'LAND' | 'KILL' | 'ARM_TOGGLE';

export interface NodeLinkStatus {
  id: 'companion' | 'fc' | 'oakd';
  label: string;
  hardware: string;
  protocol: string;
  connected: boolean;
  degraded: boolean;
  latencyMs: number;
  rateHz: number;
}

export interface DronePose {
  x: number; // meters, East (+right)
  y: number; // meters, North (+up in 2D map)
  z: number; // meters, Up (altitude AGL)
  rollDeg: number;
  pitchDeg: number;
  yawRad: number; // 0 = +X East, CCW positive
  vx: number;
  vy: number;
  vz: number;
  groundSpeed: number;
}

export interface TrajectoryPoint {
  x: number;
  y: number;
  z: number;
  t: number;
  navSource: EkfNavSource;
}

export interface Waypoint {
  id: number;
  label: string;
  x: number;
  y: number;
  z: number;
  action: 'TAKEOFF' | 'SCAN' | 'TRANSIT' | 'CORRIDOR' | 'LOITER' | 'RTL';
  reached: boolean;
}

export interface DetectedTarget {
  id: string;
  label: string;
  posture: 'SUPINE' | 'SEATED' | 'CROUCHED' | 'PARTIAL_OCCLUDED';
  x: number;
  y: number;
  z: number;
  uncertaintyM: number;
  confidence: number; // 0..1
  firstSeenSec: number;
  lastSeenSec: number;
  firstSeenIso: string;
  lastSeenIso: string;
  sightings: number;
  mergedDuplicates: number;
  dedupStatus: TargetDedupStatus;
  roomLabel: string;
  distanceAtDetectM: number;
  bboxHint: { w: number; h: number };
}

export type BatteryCellOption = 'AUTO' | 3 | 4 | 5 | 6 | 7 | 8 | 10 | 12;

export interface BatteryProfileConfig {
  cells: BatteryCellOption;
  capacityMah: number | 'AUTO';
}

export type FcProfileOption =
  | 'AUTO'
  | 'Pixhawk 6C'
  | 'Zerodrag Strix H7'
  | 'Cube Orange+'
  | 'Matek H743'
  | 'SpeedyBee F405/F7'
  | 'Generic MAVLink';

export interface PowerTelemetry {
  packVoltage: number;
  packCurrent: number;
  packPowerW: number;
  remainingPct: number;
  mahUsed: number;
  mahCapacity: number;
  cellCount: number;
  packTempC: number;
  batteryTempC: number;
  cells: number[];
  cellDeltaMv: number;
  cellWarning: RailHealth;
  estFlightMin: number;
  radxa12v: {
    voltage: number;
    nominalV: number;
    current: number;
    maxCurrent: number;
    powerW: number;
    tempC: number;
    health: RailHealth;
  };
  oakd5v: {
    voltage: number;
    nominalV: number;
    current: number;
    maxCurrent: number;
    powerW: number;
    maxPowerW: number;
    tempC: number;
    health: RailHealth;
  };
}

export interface PerceptionTelemetry {
  fps: number;
  resolution: string;
  modelName: string;
  inferenceMs: number;
  stereoBaselineCm: number;
  vioStatus: VioStatus;
  vioQualityPct: number;
  featureCount: number;
  inlierRatioPct: number;
  loopClosures: number;
  lastLoopClosureSec: number | null;
  driftCmPerM: number;
  accumulatedDriftM: number;
  vioFallbackReason: string | null;
  fallbackElapsedSec: number;
  ambientLux: number;
  imuAccelZ: number;
  imuGyroRateDps: number;
  opticalFlow: {
    vx: number;
    vy: number;
    quality: number; // 0..255
    surfaceLock: boolean;
    sensorName: string;
  };
  downwardTof: {
    rangeM: number;
    minRangeM: number;
    maxRangeM: number;
    signalRateMcps: number;
    valid: boolean;
    sensorName: string;
  };
}

export interface RosNodeHealth {
  name: string;
  runtime: 'RUST' | 'C++' | 'PY';
  rateHz: number;
  targetHz: number;
  cpuPct: number;
  memMb: number;
  status: 'OK' | 'WARN' | 'ERR';
}

export interface ComputeHealth {
  boardName: string;
  osLabel: string;
  cpuPct: number;
  npuPct: number;
  ramUsedGb: number;
  ramTotalGb: number;
  socTempC: number;
  nvmeTempC: number;
  diskFreeGb: number;
  thermalThrottling: boolean;
  vpuName: string;
  vpuLoadPct: number;
  vpuTempC: number;
  vpuThrottling: boolean;
  uptimeSec: number;
  nodes: RosNodeHealth[];
}

export interface MotorDiagnostic {
  id: number; // 1..4 ArduPilot Quad-X
  position: 'FR' | 'RL' | 'FL' | 'RR';
  spin: 'CCW' | 'CW';
  rpm: number;
  pwmUs: number;
  currentA: number;
  escTempC: number;
  throttlePct: number;
}

export interface FlightControllerHealth {
  boardName: string;
  firmware: string;
  ekfCoreActive: 0 | 1;
  ekfSourceSet: 1 | 2;
  loopRateHz: number;
  cpuLoadPct: number;
  imu0Healthy: boolean;
  imu1Healthy: boolean;
  magDisabledIndoor: boolean;
  vibeX: number; // m/s^2
  vibeY: number;
  vibeZ: number;
  clip0: number;
  clip1: number;
  ekfInnovPos: number; // 0..1+ normalized ratio
  ekfInnovVel: number;
  ekfInnovHgt: number;
  ekfInnovFlow: number;
  baroAltM: number;
  rcLink: {
    protocol: string;
    rateHz: number;
    linkQualityPct: number;
    rssiDbm: number;
    snrDb: number;
    failsafe: boolean;
  };
  motors: [MotorDiagnostic, MotorDiagnostic, MotorDiagnostic, MotorDiagnostic];
}

export interface MissionEvent {
  id: string;
  missionSec: number;
  wallTime: string;
  severity: EventSeverity;
  source: 'EKF3' | 'RADXA' | 'OAK-D' | 'MAVLINK' | 'SAFETY' | 'ROS2' | 'SIM';
  message: string;
}

export interface FaultInjectionState {
  vioDropout: boolean;
  thermalSpike: boolean;
  railSag: boolean;
  imuVibration: boolean;
  oakdLinkDrop: boolean;
}

export interface ReplayMarker {
  sec: number;
  label: string;
  kind: 'NAV' | 'WARN' | 'DETECT' | 'LOOP';
}

export interface LiveBridgeConfig {
  url: string;
  protocol: 'rosbridge_v2' | 'mavlink_ws_json';
  status: 'DISCONNECTED' | 'CONNECTING' | 'CONNECTED' | 'ERROR';
  rxHz: number;
  rxTotal: number;
  lastError: string | null;
}

export type NavMapMode = 'gps-denied' | 'gps-earth';
export type NavMapModeSelection = 'auto' | NavMapMode;

export type AutonomyMissionState =
  | 'IDLE'
  | 'ARM_TAKEOFF'
  | 'ENTER_MAZE'
  | 'EXPLORE'
  | 'ASTAR_RTL'
  | 'LAND'
  | 'DONE';

export interface PreflightWaypoint {
  x: number;
  y: number;
  yawRad: number;
}

export interface PreflightHomeLockState {
  missionState: AutonomyMissionState;
  homeLocked: boolean;
  entryConfirmed: boolean;
  entryForwardM: number;
  takeoffAltM: number;
  homePose: PreflightWaypoint | null;
  entryWaypoint: PreflightWaypoint | null;
  hflowHealthy: boolean;
}

export interface GlobalPose {
  lat: number;
  lon: number;
  altRelM: number;
  headingDeg: number;
  fixType: number;
  satellites: number;
}

export interface HomeGlobalPosition {
  lat: number;
  lon: number;
  altM: number;
}

export interface TelemetrySnapshot {
  missionId: string;
  vehicleName: string;
  teamName: string;
  missionSec: number;
  armState: ArmState;
  flightMode: FlightMode;
  navSource: EkfNavSource;
  activeWaypointId: number | null;
  guidedGoal: { x: number; y: number; z: number } | null;
  links: {
    companion: NodeLinkStatus;
    fc: NodeLinkStatus;
    oakd: NodeLinkStatus;
  };
  pose: DronePose;
  globalPose?: GlobalPose | null;
  homePosition?: HomeGlobalPosition | null;
  home: { x: number; y: number; z: number };
  distFromHomeM: number;
  pathLengthM: number;
  power: PowerTelemetry;
  perception: PerceptionTelemetry;
  compute: ComputeHealth;
  fc: FlightControllerHealth;
  alertBannerDismissed: boolean;
}
