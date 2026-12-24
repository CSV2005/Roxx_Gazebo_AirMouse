import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { FlightMode, LiveBridgeConfig } from '../types/gcs';

export interface SerialPortEntry {
  portName: string;
  friendlyName: string;
  hardwareHint: string;
}

export interface CommandAckResult {
  command: string;
  accepted: boolean;
  resultCode: number;
  message: string;
}

export interface KillCommandResponse {
  forceDisarm: CommandAckResult;
  flightTermination: CommandAckResult;
}

export interface MavlinkTelemetryPayload {
  connected: boolean;
  linkAddress: string;
  flightMode: string;
  armed: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  groundSpeed: number;
  rollDeg: number;
  pitchDeg: number;
  yawRad: number;
  headingDeg: number;
  packVoltage: number;
  packCurrent: number;
  remainingPct: number;
  mahUsed: number;
  perCellVoltage: number;
  batteryTempC: number | null;
  altitudeAgl: number;
  flowQuality: number;
  flowVx: number;
  flowVy: number;
  ekfSourceSet: number;
  vioActive: boolean;
  linkQualityPct: number;
  rssiDbm: number;
  vibeX: number;
  vibeY: number;
  vibeZ: number;
  clip0: number;
  clip1: number;
  statusText: string | null;
  lat: number | null;
  lon: number | null;
  altRelM: number | null;
  gpsHeadingDeg: number | null;
  fixType: number;
  satellites: number;
  homeLat: number | null;
  homeLon: number | null;
  homeAltM: number | null;
  fcName?: string | null;
  autopilotName?: string | null;
  batteryCells?: number | null;
  battCapacityMah?: number | null;
}

export interface IncomingTelemetryPatch {
  pose?: {
    x?: number;
    y?: number;
    z?: number;
    yawRad?: number;
    vx?: number;
    vy?: number;
    vz?: number;
    rollDeg?: number;
    pitchDeg?: number;
  };
  flightMode?: FlightMode;
  armed?: boolean;
  packVoltage?: number;
  packCurrent?: number;
  remainingPct?: number;
  mahUsed?: number;
  batteryTempC?: number;
  vioActive?: boolean;
  ekfSourceSet?: 1 | 2;
  featureCount?: number;
  tofRangeM?: number;
  flowQuality?: number;
  flowVx?: number;
  flowVy?: number;
  linkQualityPct?: number;
  rssiDbm?: number;
  vibeX?: number;
  vibeY?: number;
  vibeZ?: number;
  clip0?: number;
  clip1?: number;
  radxaCpuPct?: number;
  radxaTempC?: number;
  oakdFps?: number;
  ambientLux?: number;
  statusText?: string;
  detections?: LiveVisionDetection[];
  globalPose?: {
    lat?: number;
    lon?: number;
    altRelM?: number;
    headingDeg?: number;
    fixType?: number;
    satellites?: number;
  };
  homePosition?: {
    lat: number;
    lon: number;
    altM: number;
  };
  missionState?: string;
  homeLocked?: boolean;
  hflowHealthy?: boolean;
  homePose?: { x: number; y: number; yawRad: number };
  entryWaypoint?: { x: number; y: number; yawRad: number };
  fcName?: string;
  autopilotName?: string;
  batteryCells?: number;
  battCapacityMah?: number;
}

export interface LiveVisionDetection {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label: string;
  conf: number;
  depthM?: number;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function listSerialPorts(): Promise<SerialPortEntry[]> {
  if (!isTauriRuntime()) return [];
  return invoke<SerialPortEntry[]>('list_serial_ports');
}

export class TelemetryBridgeClient {
  private ws: WebSocket | null = null;
  private unlistenMavlink: UnlistenFn | null = null;
  private rxWindowCount = 0;
  private rxTotal = 0;
  private rateTimer: number | null = null;
  private protocol: LiveBridgeConfig['protocol'] = 'rosbridge_v2';

  async connectNativeMavlink(
    config: { mode: 'serial' | 'udp' | 'simulation'; port?: string; baud?: number; udpAddress?: string },
    callbacks: {
      onStatus: (status: LiveBridgeConfig['status'], error?: string | null) => void;
      onRate: (rxHz: number, rxTotal: number) => void;
      onPatch: (patch: IncomingTelemetryPatch) => void;
    }
  ): Promise<string> {
    this.disconnect();
    if (!isTauriRuntime()) {
      throw new Error('Native MAVLink requires the Tauri desktop runtime.');
    }

    callbacks.onStatus('CONNECTING', null);
    this.rxWindowCount = 0;

    try {
      this.unlistenMavlink = await listen<MavlinkTelemetryPayload>('mavlink-telemetry', (event) => {
        const p = event.payload;
        this.rxWindowCount += 1;
        this.rxTotal += 1;
        callbacks.onPatch({
          pose: {
            x: p.x,
            y: p.y,
            z: p.z,
            vx: p.vx,
            vy: p.vy,
            vz: p.vz,
            rollDeg: p.rollDeg,
            pitchDeg: p.pitchDeg,
            yawRad: p.yawRad,
          },
          flightMode: (p.flightMode || 'AUTO') as FlightMode,
          armed: p.armed,
          packVoltage: p.packVoltage > 0 ? p.packVoltage : undefined,
          packCurrent: p.packCurrent,
          remainingPct: p.remainingPct > 0 ? p.remainingPct : undefined,
          mahUsed: p.mahUsed > 0 ? p.mahUsed : undefined,
          batteryTempC: p.batteryTempC ?? undefined,
          tofRangeM: p.altitudeAgl > 0 ? p.altitudeAgl : undefined,
          flowQuality: p.flowQuality,
          flowVx: p.flowVx,
          flowVy: p.flowVy,
          ekfSourceSet: p.ekfSourceSet === 2 ? 2 : 1,
          vioActive: p.vioActive,
          linkQualityPct: p.linkQualityPct > 0 ? p.linkQualityPct : undefined,
          globalPose:
            p.lat !== null && p.lon !== null
              ? {
                  lat: p.lat,
                  lon: p.lon,
                  altRelM: p.altRelM ?? p.z,
                  headingDeg: p.gpsHeadingDeg ?? p.headingDeg,
                  fixType: p.fixType,
                  satellites: p.satellites,
                }
              : p.fixType > 0 || p.satellites > 0
                ? {
                    altRelM: p.altRelM ?? p.z,
                    headingDeg: p.gpsHeadingDeg ?? p.headingDeg,
                    fixType: p.fixType,
                    satellites: p.satellites,
                  }
                : undefined,
          homePosition:
            p.homeLat !== null && p.homeLon !== null
              ? {
                  lat: p.homeLat,
                  lon: p.homeLon,
                  altM: p.homeAltM ?? 0,
                }
              : undefined,
          fcName: p.fcName ?? undefined,
          autopilotName: p.autopilotName ?? undefined,
          batteryCells: p.batteryCells ?? undefined,
          battCapacityMah: p.battCapacityMah ?? undefined,
          rssiDbm: p.rssiDbm !== 0 ? p.rssiDbm : undefined,
          vibeX: p.vibeX,
          vibeY: p.vibeY,
          vibeZ: p.vibeZ,
          clip0: p.clip0,
          clip1: p.clip1,
          statusText: p.statusText ?? undefined,
        });
      });

      const msg = await invoke<string>('connect_link', { config });
      callbacks.onStatus('CONNECTED', null);

      this.rateTimer = window.setInterval(() => {
        callbacks.onRate(this.rxWindowCount, this.rxTotal);
        this.rxWindowCount = 0;
      }, 1000);

      return msg;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      callbacks.onStatus('ERROR', message);
      throw new Error(message);
    }
  }

  connect(
    url: string,
    protocol: LiveBridgeConfig['protocol'],
    callbacks: {
      onStatus: (status: LiveBridgeConfig['status'], error?: string | null) => void;
      onRate: (rxHz: number, rxTotal: number) => void;
      onPatch: (patch: IncomingTelemetryPatch) => void;
    }
  ) {
    this.disconnect();
    this.protocol = protocol;
    this.rxWindowCount = 0;
    callbacks.onStatus('CONNECTING', null);

    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch (err) {
      callbacks.onStatus('ERROR', err instanceof Error ? err.message : 'Invalid WebSocket URL');
      return;
    }

    this.ws = socket;

    const timeoutId = window.setTimeout(() => {
      if (this.ws && this.ws.readyState === WebSocket.CONNECTING) {
        this.ws.close();
        callbacks.onStatus('ERROR', `Connection timed out (${url})`);
      }
    }, 4500);

    socket.onopen = () => {
      window.clearTimeout(timeoutId);
      callbacks.onStatus('CONNECTED', null);

      if (protocol === 'rosbridge_v2') {
        const topics = [
          '/airmouse/gcs_telemetry',
          '/mavros/state',
          '/mavros/local_position/pose',
          '/mavros/battery',
          '/oakd/vio/status',
          '/airmouse/detections_3d',
        ];
        for (const topic of topics) {
          this.sendRaw({ op: 'subscribe', topic });
        }
      }

      this.rateTimer = window.setInterval(() => {
        callbacks.onRate(this.rxWindowCount, this.rxTotal);
        this.rxWindowCount = 0;
      }, 1000);
    };

    socket.onmessage = (evt) => {
      this.rxWindowCount += 1;
      this.rxTotal += 1;
      try {
        const parsed = JSON.parse(String(evt.data));
        const body = protocol === 'rosbridge_v2' && parsed?.msg ? parsed.msg : parsed;
        if (body && typeof body === 'object') {
          const patch: IncomingTelemetryPatch = {};
          if (body.pose?.position) {
            patch.pose = {
              x: Number(body.pose.position.x),
              y: Number(body.pose.position.y),
              z: Number(body.pose.position.z),
            };
          } else if (body.pose && typeof body.pose.x === 'number') {
            patch.pose = body.pose;
          }
          if (typeof body.mode === 'string') patch.flightMode = body.mode as FlightMode;
          if (typeof body.armed === 'boolean') patch.armed = body.armed;
          if (typeof body.voltage === 'number') patch.packVoltage = body.voltage;
          if (typeof body.current === 'number') patch.packCurrent = Math.abs(body.current);
          if (typeof body.percentage === 'number') {
            patch.remainingPct = body.percentage <= 1 ? body.percentage * 100 : body.percentage;
          }
          if (typeof body.vioActive === 'boolean') patch.vioActive = body.vioActive;
          if (typeof body.featureCount === 'number') patch.featureCount = body.featureCount;
          if (typeof body.tofRangeM === 'number') patch.tofRangeM = body.tofRangeM;
          if (typeof body.radxaCpuPct === 'number') patch.radxaCpuPct = body.radxaCpuPct;
          if (typeof body.radxaTempC === 'number') patch.radxaTempC = body.radxaTempC;
          if (typeof body.oakdFps === 'number') patch.oakdFps = body.oakdFps;
          if (typeof body.ambientLux === 'number') patch.ambientLux = body.ambientLux;
          if (typeof body.flowQuality === 'number') patch.flowQuality = body.flowQuality;
          if (typeof body.flowVx === 'number') patch.flowVx = body.flowVx;
          if (typeof body.flowVy === 'number') patch.flowVy = body.flowVy;
          if (typeof body.statusText === 'string') patch.statusText = body.statusText;
          if (typeof body.missionState === 'string') patch.missionState = body.missionState;
          else if (typeof body.mission_state === 'string') patch.missionState = body.mission_state;
          if (typeof body.homeLocked === 'boolean') patch.homeLocked = body.homeLocked;
          else if (typeof body.home_locked === 'boolean') patch.homeLocked = body.home_locked;
          if (typeof body.hflowHealthy === 'boolean') patch.hflowHealthy = body.hflowHealthy;
          else if (typeof body.hflow_healthy === 'boolean') patch.hflowHealthy = body.hflow_healthy;
          const rawHome = body.homePose ?? body.home_pose;
          if (rawHome && typeof rawHome === 'object') {
            patch.homePose = {
              x: Number(rawHome.x ?? 0),
              y: Number(rawHome.y ?? 0),
              yawRad: Number(rawHome.yawRad ?? rawHome.yaw ?? 0),
            };
          }
          const rawEntry = body.entryWaypoint ?? body.entry_waypoint;
          if (rawEntry && typeof rawEntry === 'object') {
            patch.entryWaypoint = {
              x: Number(rawEntry.x ?? 0),
              y: Number(rawEntry.y ?? 0),
              yawRad: Number(rawEntry.yawRad ?? rawEntry.yaw ?? 0),
            };
          }
          if (Array.isArray(body.detections)) {
            patch.detections = body.detections
              .map((item: unknown): LiveVisionDetection | null => {
                if (Array.isArray(item) && item.length >= 6) {
                  return {
                    x1: Number(item[0]),
                    y1: Number(item[1]),
                    x2: Number(item[2]),
                    y2: Number(item[3]),
                    label: String(item[4]),
                    conf: Number(item[5]),
                    depthM: item[6] !== undefined ? Number(item[6]) : undefined,
                  };
                }
                if (item && typeof item === 'object') {
                  const d = item as Record<string, unknown>;
                  return {
                    x1: Number(d.x1 ?? 0),
                    y1: Number(d.y1 ?? 0),
                    x2: Number(d.x2 ?? 0),
                    y2: Number(d.y2 ?? 0),
                    label: String(d.label ?? 'Target'),
                    conf: Number(d.conf ?? d.confidence ?? 0),
                    depthM: d.depthM !== undefined ? Number(d.depthM) : d.depth_m !== undefined ? Number(d.depth_m) : undefined,
                  };
                }
                return null;
              })
              .filter((d: LiveVisionDetection | null): d is LiveVisionDetection => d !== null);
          }
          callbacks.onPatch(patch);
        }
      } catch {
        // Ignore malformed frames cleanly during bench tests
      }
    };

    socket.onerror = () => {
      window.clearTimeout(timeoutId);
      callbacks.onStatus('ERROR', `Unable to reach ${url} — check companion network or CORS/TLS`);
    };

    socket.onclose = (evt) => {
      window.clearTimeout(timeoutId);
      if (this.rateTimer !== null) {
        window.clearInterval(this.rateTimer);
        this.rateTimer = null;
      }
      if (!evt.wasClean && this.ws === socket) {
        callbacks.onStatus('ERROR', `Bridge socket closed (code ${evt.code || 1006})`);
      } else {
        callbacks.onStatus('DISCONNECTED', null);
      }
      if (this.ws === socket) {
        this.ws = null;
      }
    };
  }

  async sendNativeFlightMode(mode: FlightMode): Promise<CommandAckResult | null> {
    if (!isTauriRuntime()) return null;
    return invoke<CommandAckResult>('set_flight_mode', { mode });
  }

  async sendNativeHold(): Promise<CommandAckResult | null> {
    if (!isTauriRuntime()) return null;
    return invoke<CommandAckResult>('cmd_hold');
  }

  async sendNativeLand(): Promise<CommandAckResult | null> {
    if (!isTauriRuntime()) return null;
    return invoke<CommandAckResult>('cmd_land');
  }

  async sendNativeArmDisarm(arm: boolean): Promise<CommandAckResult | null> {
    if (!isTauriRuntime()) return null;
    return invoke<CommandAckResult>('cmd_arm_disarm', { arm });
  }

  async sendNativeGuidedGoto(x: number, y: number, z: number): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke<void>('cmd_guided_goto', { x, y, z });
  }

  async sendNativeGuidedGlobalWaypoint(lat: number, lon: number, altRelM: number): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke<void>('send_guided_global_waypoint', { lat, lon, altRelM });
  }

  async sendNativeEmergencyKill(): Promise<KillCommandResponse | null> {
    if (!isTauriRuntime()) return null;
    return invoke<KillCommandResponse>('cmd_emergency_kill');
  }

  sendPreflightHomeLock(
    entryForwardM?: number,
    takeoffAltM = 1.2,
    radxaWsUrl = 'ws://192.168.0.10:8765'
  ): boolean {
    const payload: Record<string, unknown> = {
      type: 'preflight_home_lock',
      confirm_home: true,
      takeoff_alt_m: takeoffAltM,
      require_hflow_lock: true,
    };
    if (entryForwardM !== undefined) {
      payload.entry_forward_m = entryForwardM;
    }
    return this.sendOrOneShotWs(payload, radxaWsUrl);
  }

  sendCompanionCommand(
    command: string,
    params: Record<string, unknown> = {},
    radxaWsUrl = 'ws://192.168.0.10:8765'
  ): boolean {
    if (this.sendCommand(command, params)) return true;
    return this.sendOrOneShotWs(
      { type: 'MAV_CMD', command, params, ts: Date.now() },
      radxaWsUrl
    );
  }

  private sendOrOneShotWs(payload: unknown, radxaWsUrl: string): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return this.sendRaw(payload);
    }
    try {
      const oneShot = new WebSocket(radxaWsUrl);
      oneShot.onopen = () => {
        try {
          oneShot.send(JSON.stringify(payload));
        } finally {
          window.setTimeout(() => oneShot.close(1000, 'GCS command sent'), 250);
        }
      };
      return true;
    } catch {
      return false;
    }
  }

  sendCommand(command: string, params: Record<string, unknown> = {}): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    if (command === 'KILL') {
      const forceDisarm = this.publishCommand('MAV_CMD_COMPONENT_ARM_DISARM', {
        param1: 0,
        param2: 21196,
      });
      const terminate = this.publishCommand('MAV_CMD_DO_FLIGHTTERMINATION', {
        param1: 1,
      });
      return forceDisarm && terminate;
    }
    return this.publishCommand(command, params);
  }

  private publishCommand(command: string, params: Record<string, unknown>): boolean {
    if (this.protocol === 'rosbridge_v2') {
      return this.sendRaw({
        op: 'publish',
        topic: '/airmouse/gcs_command',
        msg: { data: JSON.stringify({ command, params, ts: Date.now() }) },
      });
    }
    return this.sendRaw({ type: 'MAV_CMD', command, params, ts: Date.now() });
  }

  private sendRaw(payload: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  disconnect() {
    if (this.rateTimer !== null) {
      window.clearInterval(this.rateTimer);
      this.rateTimer = null;
    }
    if (this.unlistenMavlink) {
      this.unlistenMavlink();
      this.unlistenMavlink = null;
    }
    if (isTauriRuntime()) {
      void invoke('disconnect_link').catch(() => {});
    }
    if (this.ws) {
      const s = this.ws;
      this.ws = null;
      try {
        s.close(1000, 'Operator disconnected');
      } catch {
        // Ignore close errors
      }
    }
  }
}
