export interface FcParam {
  name: string;
  value: number;
  paramType: number;
  index: number;
}

export interface ParamChange {
  name: string;
  value: number;
  paramType?: number;
}

export interface ParamWriteResult {
  name: string;
  success: boolean;
  confirmedValue: number | null;
  error: string | null;
}

export interface ParamSyncProgress {
  received: number;
  total: number;
}

export interface ParamEnumOption {
  value: number;
  label: string;
}

export interface ParamMeta {
  description: string;
  units?: string;
  rebootRequired?: boolean;
  options?: ParamEnumOption[];
}

export type ParamCategoryId =
  | 'QUICK'
  | 'NAV_EKF3'
  | 'FLOW_RNG'
  | 'SERIAL_TLM'
  | 'BATTERY'
  | 'RC_MODES'
  | 'SAFETY'
  | 'FRAME_MOT'
  | 'PID_STAB'
  | 'ALL_AZ';

export interface ParamCategoryDef {
  id: ParamCategoryId;
  label: string;
  subtitle: string;
  pinned?: boolean;
}

export const PARAM_CATEGORIES: ParamCategoryDef[] = [
  { id: 'QUICK', label: 'AirMouse Quick Setup', subtitle: 'Pinned NIDAR essentials', pinned: true },
  { id: 'NAV_EKF3', label: 'Navigation & EKF3', subtitle: 'EK3, AHRS, VISO, Compass, GPS' },
  { id: 'FLOW_RNG', label: 'Optical Flow & Rangefinder', subtitle: 'FLOW_*, RNGFND*' },
  { id: 'SERIAL_TLM', label: 'Serial & Telemetry', subtitle: 'SERIAL*, SR*, BRD_*, LOG_*' },
  { id: 'BATTERY', label: 'Battery & Power', subtitle: 'BATT_*, BATT2_*, MOT_BAT_*' },
  { id: 'RC_MODES', label: 'RC & Flight Modes', subtitle: 'FLTMODE*, RC*, RSSI_*' },
  { id: 'SAFETY', label: 'Safety & Failsafes', subtitle: 'ARMING_*, FS_*, FENCE_*, AFS_*' },
  { id: 'FRAME_MOT', label: 'Frame, Motors & ESC', subtitle: 'FRAME_*, MOT_*, SERVO*' },
  { id: 'PID_STAB', label: 'PID & Stabilization', subtitle: 'ATC_*, PSC_*, INS_*, WPNAV_*' },
  { id: 'ALL_AZ', label: 'All Parameters (A–Z)', subtitle: 'Grouped by prefix' },
];

const SERIAL_PROTOCOL_OPTS: ParamEnumOption[] = [
  { value: -1, label: '-1: None' },
  { value: 1, label: '1: MAVLink1' },
  { value: 2, label: '2: MAVLink2' },
  { value: 5, label: '5: GPS' },
  { value: 9, label: '9: Rangefinder' },
  { value: 23, label: '23: RCIN' },
  { value: 33, label: '33: Scripting' },
];

const FLTMODE_OPTS: ParamEnumOption[] = [
  { value: 0, label: '0: STABILIZE' },
  { value: 2, label: '2: ALT_HOLD' },
  { value: 3, label: '3: AUTO' },
  { value: 4, label: '4: GUIDED' },
  { value: 5, label: '5: LOITER' },
  { value: 6, label: '6: RTL' },
  { value: 9, label: '9: LAND' },
  { value: 16, label: '16: POSHOLD' },
];

const EK3_POSXY_OPTS: ParamEnumOption[] = [
  { value: 0, label: '0: None' },
  { value: 3, label: '3: GPS' },
  { value: 4, label: '4: Beacon' },
  { value: 6, label: '6: ExternalNav (VIO)' },
];

const EK3_VELXY_OPTS: ParamEnumOption[] = [
  { value: 0, label: '0: None' },
  { value: 3, label: '3: GPS' },
  { value: 5, label: '5: OpticalFlow' },
  { value: 6, label: '6: ExternalNav (VIO)' },
];

const EK3_POSZ_OPTS: ParamEnumOption[] = [
  { value: 1, label: '1: Baro' },
  { value: 2, label: '2: RangeFinder (ToF)' },
  { value: 3, label: '3: GPS' },
  { value: 6, label: '6: ExternalNav (VIO)' },
];

export const PARAM_METADATA: Record<string, ParamMeta> = {
  // EKF3 & VIO
  EK3_ENABLE: { description: 'Enable EKF3 state estimator', rebootRequired: true, options: [{ value: 0, label: '0: Disabled' }, { value: 1, label: '1: Enabled' }] },
  EK3_SRC1_POSXY: { description: 'Primary horizontal position source (OAK-D VIO)', rebootRequired: true, options: EK3_POSXY_OPTS },
  EK3_SRC1_VELXY: { description: 'Primary horizontal velocity source (OAK-D VIO)', rebootRequired: true, options: EK3_VELXY_OPTS },
  EK3_SRC1_POSZ: { description: 'Primary vertical position source', rebootRequired: true, options: EK3_POSZ_OPTS },
  EK3_SRC1_YAW: { description: 'Primary yaw source (ExternalNav indoor)', rebootRequired: true, options: [{ value: 1, label: '1: Compass' }, { value: 6, label: '6: ExternalNav' }] },
  EK3_SRC2_POSXY: { description: 'Fallback horizontal position source (Set 2)', rebootRequired: true, options: EK3_POSXY_OPTS },
  EK3_SRC2_VELXY: { description: 'Fallback horizontal velocity source (Optical Flow)', rebootRequired: true, options: EK3_VELXY_OPTS },
  EK3_SRC2_POSZ: { description: 'Fallback vertical position source (Downward ToF)', rebootRequired: true, options: EK3_POSZ_OPTS },
  EK3_SRC2_YAW: { description: 'Fallback yaw source', rebootRequired: true, options: [{ value: 0, label: '0: None (Gyro)' }, { value: 1, label: '1: Compass' }] },
  VISO_TYPE: { description: 'Visual Odometry driver type (OAK-D Lite MAVLink)', rebootRequired: true, options: [{ value: 0, label: '0: None' }, { value: 1, label: '1: MAVLink' }, { value: 2, label: '2: IntelT265' }] },
  VISO_DELAY_MS: { description: 'Visual Odometry measurement delay', units: 'ms' },
  VISO_POS_M_NSE: { description: 'Visual Odometry position noise floor', units: 'm' },
  AHRS_EKF_TYPE: { description: 'Active EKF core selector (3 = EKF3)', rebootRequired: true },
  COMPASS_ENABLE: { description: 'Enable magnetometer (0 recommended indoors)', rebootRequired: true, options: [{ value: 0, label: '0: Disabled' }, { value: 1, label: '1: Enabled' }] },
  GPS_TYPE: { description: 'Primary GPS receiver type (0 indoors)', rebootRequired: true, options: [{ value: 0, label: '0: None' }, { value: 1, label: '1: Auto' }] },

  // Optical Flow & Rangefinder
  FLOW_TYPE: { description: 'Optical flow sensor driver (MicoAir MTF-01P / MAVLink)', rebootRequired: true, options: [{ value: 0, label: '0: None' }, { value: 5, label: '5: MAVLink' }, { value: 6, label: '6: MSP' }] },
  FLOW_FXSCALER: { description: 'Optical flow X axis scale factor' },
  FLOW_FYSCALER: { description: 'Optical flow Y axis scale factor' },
  FLOW_POS_Z: { description: 'Optical flow sensor Z mounting offset', units: 'm' },
  RNGFND1_TYPE: { description: 'Downward rangefinder driver (VL53L1X / MAVLink)', rebootRequired: true, options: [{ value: 0, label: '0: None' }, { value: 10, label: '10: MAVLink' }, { value: 20, label: '20: Benewake TFmini' }] },
  RNGFND1_MIN_CM: { description: 'Minimum valid rangefinder distance', units: 'cm' },
  RNGFND1_MAX_CM: { description: 'Maximum valid rangefinder distance', units: 'cm' },
  RNGFND1_ORIENT: { description: 'Rangefinder orientation (25 = Downward)', rebootRequired: true },

  // Serial & Telemetry
  SERIAL1_PROTOCOL: { description: 'Telem1 protocol (Holybro 433 MHz SiK)', rebootRequired: true, options: SERIAL_PROTOCOL_OPTS },
  SERIAL1_BAUD: { description: 'Telem1 baud rate (57 = 57600)', rebootRequired: true },
  SERIAL2_PROTOCOL: { description: 'Telem2 protocol (Radxa Dragon Q6A companion)', rebootRequired: true, options: SERIAL_PROTOCOL_OPTS },
  SERIAL2_BAUD: { description: 'Telem2 baud rate (921 = 921600)', rebootRequired: true },
  SR1_POSITION: { description: 'Telem1 local/global position stream rate', units: 'Hz' },
  SR1_EXTRA1: { description: 'Telem1 attitude stream rate', units: 'Hz' },
  SR2_POSITION: { description: 'Telem2 companion position stream rate', units: 'Hz' },
  BRD_SAFETY_DEFLT: { description: 'Hardware safety switch enable at boot', rebootRequired: true },
  LOG_BITMASK: { description: 'DataFlash onboard logging bitmask' },

  // Battery & Power
  BATT_MONITOR: { description: '6S1P battery monitor type (4 = Analog Volt+Curr)', rebootRequired: true, options: [{ value: 0, label: '0: Disabled' }, { value: 4, label: '4: Analog V+I' }] },
  BATT_CAPACITY: { description: '6S1P Molicel P42A pack capacity', units: 'mAh' },
  BATT_LOW_VOLT: { description: 'Low battery failsafe voltage', units: 'V' },
  BATT_CRT_VOLT: { description: 'Critical battery failsafe voltage', units: 'V' },
  BATT_LOW_MAH: { description: 'Low battery remaining capacity threshold', units: 'mAh' },
  MOT_BAT_VOLT_MAX: { description: '6S full charge voltage for thrust scaling', units: 'V' },
  MOT_BAT_VOLT_MIN: { description: '6S minimum voltage for thrust scaling', units: 'V' },

  // RC & Flight Modes
  FLTMODE1: { description: 'Flight mode slot 1', options: FLTMODE_OPTS },
  FLTMODE2: { description: 'Flight mode slot 2', options: FLTMODE_OPTS },
  FLTMODE3: { description: 'Flight mode slot 3', options: FLTMODE_OPTS },
  FLTMODE4: { description: 'Flight mode slot 4', options: FLTMODE_OPTS },
  FLTMODE5: { description: 'Flight mode slot 5', options: FLTMODE_OPTS },
  FLTMODE6: { description: 'Flight mode slot 6', options: FLTMODE_OPTS },
  RC6_OPTION: { description: 'Aux channel 6 switch (EKF3 Source Set toggle)' },
  RSSI_TYPE: { description: 'ELRS / RC RSSI reporting type' },

  // Safety & Failsafes
  ARMING_CHECK: { description: 'Pre-arm check bitmask (1 = All)' },
  FS_THR_ENABLE: { description: 'RC throttle failsafe action', options: [{ value: 0, label: '0: Disabled' }, { value: 1, label: '1: Always RTL' }, { value: 3, label: '3: Always Land' }] },
  FS_GCS_ENABLE: { description: 'GCS heartbeat failsafe action', options: [{ value: 0, label: '0: Disabled' }, { value: 1, label: '1: RTL' }, { value: 2, label: '2: Continue Auto' }, { value: 5, label: '5: Land' }] },
  FS_EKF_ACTION: { description: 'EKF variance failsafe action', options: [{ value: 1, label: '1: Land' }, { value: 2, label: '2: AltHold' }, { value: 3, label: '3: Land even in Stabilize' }] },
  FENCE_ENABLE: { description: 'Indoor geofence enable' },
  FENCE_ALT_MAX: { description: 'Maximum indoor ceiling altitude', units: 'm' },

  // Frame, Motors & ESC
  FRAME_CLASS: { description: 'Multicopter frame class (1 = Quad)', rebootRequired: true, options: [{ value: 1, label: '1: Quad' }, { value: 2, label: '2: Hexa' }] },
  FRAME_TYPE: { description: 'Quad motor layout (1 = X)', rebootRequired: true, options: [{ value: 0, label: '0: Plus' }, { value: 1, label: '1: X' }] },
  MOT_SPIN_ARM: { description: 'Motor output when armed at idle' },
  MOT_SPIN_MIN: { description: 'Minimum motor output during flight' },
  MOT_THST_HOVER: { description: 'Learned hover throttle fraction' },
  SERVO1_FUNCTION: { description: 'Output 1 function (33 = Motor 1)', rebootRequired: true },

  // PID & Stabilization
  ATC_RAT_RLL_P: { description: 'Roll rate P gain' },
  ATC_RAT_RLL_I: { description: 'Roll rate I gain' },
  ATC_RAT_RLL_D: { description: 'Roll rate D gain' },
  ATC_RAT_PIT_P: { description: 'Pitch rate P gain' },
  ATC_RAT_PIT_I: { description: 'Pitch rate I gain' },
  ATC_RAT_PIT_D: { description: 'Pitch rate D gain' },
  ATC_RAT_YAW_P: { description: 'Yaw rate P gain' },
  PSC_POSXY_P: { description: 'Horizontal position controller P gain' },
  PSC_POSZ_P: { description: 'Vertical altitude controller P gain' },
  INS_ACCEL_FILTER: { description: 'IMU accelerometer low-pass filter', units: 'Hz' },
  INS_GYRO_FILTER: { description: 'IMU gyro low-pass filter', units: 'Hz' },
  WPNAV_SPEED: { description: 'Autonomous horizontal waypoint speed', units: 'cm/s' },
  WPNAV_SPEED_UP: { description: 'Autonomous climb speed', units: 'cm/s' },
};

const QUICK_SETUP_SET = new Set([
  'EK3_SRC1_POSXY',
  'EK3_SRC1_VELXY',
  'EK3_SRC1_POSZ',
  'EK3_SRC1_YAW',
  'EK3_SRC2_POSXY',
  'EK3_SRC2_VELXY',
  'EK3_SRC2_POSZ',
  'VISO_TYPE',
  'FLOW_TYPE',
  'RNGFND1_TYPE',
  'RNGFND1_MAX_CM',
  'SERIAL1_PROTOCOL',
  'SERIAL1_BAUD',
  'SERIAL2_PROTOCOL',
  'SERIAL2_BAUD',
  'BATT_CAPACITY',
  'BATT_LOW_VOLT',
  'FS_THR_ENABLE',
  'FS_GCS_ENABLE',
  'FS_EKF_ACTION',
]);

export function isQuickSetupParam(name: string): boolean {
  return QUICK_SETUP_SET.has(name);
}

export function classifyParamCategory(name: string): Exclude<ParamCategoryId, 'QUICK' | 'ALL_AZ'> {
  if (name.startsWith('FLOW_') || name.startsWith('RNGFND')) return 'FLOW_RNG';
  if (
    name.startsWith('EK3_') ||
    name.startsWith('AHRS_') ||
    name.startsWith('COMPASS_') ||
    name.startsWith('GPS_') ||
    name.startsWith('VISO_')
  ) {
    return 'NAV_EKF3';
  }
  if (
    name.startsWith('SERIAL') ||
    /^SR\d_/.test(name) ||
    name.startsWith('BRD_') ||
    name.startsWith('LOG_')
  ) {
    return 'SERIAL_TLM';
  }
  if (name.startsWith('BATT') || name.startsWith('MOT_BAT_')) return 'BATTERY';
  if (name.startsWith('FLTMODE') || /^RC\d+_/.test(name) || name.startsWith('RSSI_')) return 'RC_MODES';
  if (
    name.startsWith('ARMING_') ||
    name.startsWith('FS_') ||
    name.startsWith('FENCE_') ||
    name.startsWith('AFS_')
  ) {
    return 'SAFETY';
  }
  if (name.startsWith('FRAME_') || name.startsWith('MOT_') || name.startsWith('SERVO')) {
    return 'FRAME_MOT';
  }
  return 'PID_STAB';
}

export function isRebootRequiredParam(name: string): boolean {
  if (PARAM_METADATA[name]?.rebootRequired) return true;
  return (
    /^SERIAL\d+_PROTOCOL$/.test(name) ||
    /^SERIAL\d+_BAUD$/.test(name) ||
    name.startsWith('EK3_SRC') ||
    name === 'FLOW_TYPE' ||
    name === 'VISO_TYPE' ||
    name === 'FRAME_CLASS' ||
    name === 'FRAME_TYPE'
  );
}

const RAW_MOCK_PARAMS: Array<[string, number]> = [
  ['EK3_ENABLE', 1],
  ['EK3_SRC1_POSXY', 6],
  ['EK3_SRC1_VELXY', 6],
  ['EK3_SRC1_POSZ', 2],
  ['EK3_SRC1_YAW', 6],
  ['EK3_SRC2_POSXY', 0],
  ['EK3_SRC2_VELXY', 5],
  ['EK3_SRC2_POSZ', 2],
  ['EK3_SRC2_YAW', 0],
  ['VISO_TYPE', 1],
  ['VISO_DELAY_MS', 50],
  ['VISO_POS_M_NSE', 0.15],
  ['AHRS_EKF_TYPE', 3],
  ['COMPASS_ENABLE', 0],
  ['GPS_TYPE', 0],
  ['FLOW_TYPE', 5],
  ['FLOW_FXSCALER', 0],
  ['FLOW_FYSCALER', 0],
  ['FLOW_POS_Z', 0.04],
  ['RNGFND1_TYPE', 10],
  ['RNGFND1_MIN_CM', 4],
  ['RNGFND1_MAX_CM', 800],
  ['RNGFND1_ORIENT', 25],
  ['SERIAL1_PROTOCOL', 2],
  ['SERIAL1_BAUD', 57],
  ['SERIAL2_PROTOCOL', 2],
  ['SERIAL2_BAUD', 921],
  ['SR1_POSITION', 5],
  ['SR1_EXTRA1', 10],
  ['SR2_POSITION', 20],
  ['BRD_SAFETY_DEFLT', 0],
  ['LOG_BITMASK', 176126],
  ['BATT_MONITOR', 4],
  ['BATT_CAPACITY', 4200],
  ['BATT_LOW_VOLT', 20.4],
  ['BATT_CRT_VOLT', 19.2],
  ['BATT_LOW_MAH', 600],
  ['MOT_BAT_VOLT_MAX', 25.2],
  ['MOT_BAT_VOLT_MIN', 19.2],
  ['FLTMODE1', 5],
  ['FLTMODE2', 3],
  ['FLTMODE3', 4],
  ['FLTMODE4', 2],
  ['FLTMODE5', 6],
  ['FLTMODE6', 9],
  ['RC6_OPTION', 90],
  ['RSSI_TYPE', 3],
  ['ARMING_CHECK', 1],
  ['FS_THR_ENABLE', 3],
  ['FS_GCS_ENABLE', 5],
  ['FS_EKF_ACTION', 1],
  ['FENCE_ENABLE', 1],
  ['FENCE_ALT_MAX', 2.4],
  ['FRAME_CLASS', 1],
  ['FRAME_TYPE', 1],
  ['MOT_SPIN_ARM', 0.08],
  ['MOT_SPIN_MIN', 0.12],
  ['MOT_THST_HOVER', 0.42],
  ['SERVO1_FUNCTION', 33],
  ['ATC_RAT_RLL_P', 0.135],
  ['ATC_RAT_RLL_I', 0.135],
  ['ATC_RAT_RLL_D', 0.0036],
  ['ATC_RAT_PIT_P', 0.135],
  ['ATC_RAT_PIT_I', 0.135],
  ['ATC_RAT_PIT_D', 0.0036],
  ['ATC_RAT_YAW_P', 0.18],
  ['PSC_POSXY_P', 1.0],
  ['PSC_POSZ_P', 1.0],
  ['INS_ACCEL_FILTER', 20],
  ['INS_GYRO_FILTER', 80],
  ['WPNAV_SPEED', 90],
  ['WPNAV_SPEED_UP', 100],
];

export const MOCK_ARDUPILOT_PARAMS: FcParam[] = RAW_MOCK_PARAMS.map(([name, value], index) => ({
  name,
  value,
  paramType: 9,
  index,
}));

export function serializeParamFile(params: FcParam[]): string {
  const lines = [
    '# ROXX GCS — ArduPilot Parameter Backup',
    `# Exported ${new Date().toISOString()}`,
    ...params
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => `${p.name},${Number.isInteger(p.value) ? p.value : Number(p.value.toFixed(6))}`),
  ];
  return lines.join('\n');
}

export function parseParamFile(content: string): Array<{ name: string; value: number }> {
  const out: Array<{ name: string; value: number }> = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const sep = line.includes(',') ? ',' : /\s+/;
    const parts = line.split(sep).map((s) => s.trim());
    if (parts.length < 2) continue;
    const name = parts[0].toUpperCase();
    const val = Number(parts[1]);
    if (name && Number.isFinite(val)) {
      out.push({ name, value: val });
    }
  }
  return out;
}

function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function exportParamFile(params: FcParam[]): Promise<string | null> {
  const content = serializeParamFile(params);
  const defaultFilename = 'roxx-gcs-params.param';

  if (isTauri()) {
    try {
      const { save } = await import('@tauri-apps/plugin-dialog');
      const { writeTextFile } = await import('@tauri-apps/plugin-fs');
      const path = await save({
        defaultPath: defaultFilename,
        filters: [{ name: 'ArduPilot Param File', extensions: ['param'] }],
      });
      if (!path) return null;
      await writeTextFile(path, content);
      return path.split(/[/\\]/).pop() ?? defaultFilename;
    } catch (err) {
      console.warn('Native param export failed, falling back to browser download:', err);
    }
  }

  const blob = new Blob([content], { type: 'text/plain;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = defaultFilename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return defaultFilename;
}

export async function importParamFile(): Promise<Array<{ name: string; value: number }> | null> {
  if (isTauri()) {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const { readTextFile } = await import('@tauri-apps/plugin-fs');
      const selected = await open({
        multiple: false,
        filters: [{ name: 'ArduPilot Param File', extensions: ['param', 'txt'] }],
      });
      if (!selected || Array.isArray(selected)) return null;
      const text = await readTextFile(selected);
      return parseParamFile(text);
    } catch (err) {
      console.warn('Native param import failed, falling back to file input:', err);
    }
  }

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.param,.txt';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      const text = await file.text();
      resolve(parseParamFile(text));
    };
    input.click();
  });
}
