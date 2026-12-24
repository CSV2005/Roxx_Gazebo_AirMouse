import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ARENA_DEPTH,
  ARENA_WIDTH,
  DEDUP_RADIUS_M,
  REPLAY_DURATION_SEC,
  clamp,
  isPointBlocked,
} from './data/arena';
import {
  TelemetryBridgeClient,
  isTauriRuntime,
  type IncomingTelemetryPatch,
  type LiveVisionDetection,
} from './engine/liveBridge';
import {
  createInitialSimState,
  detectCellCount,
  pushEvent,
  sampleReplayState,
  stepSimulation,
  type SimWorldState,
} from './engine/telemetryEngine';
import type {
  AutonomyMissionState,
  BatteryProfileConfig,
  DataSourceMode,
  DetectedTarget,
  FaultInjectionState,
  FcProfileOption,
  FlightMode,
  GlobalPose,
  LiveBridgeConfig,
  MapViewMode,
  NavMapMode,
  NavMapModeSelection,
  PreflightHomeLockState,
  SafetyActionType,
  SimScenario,
  VisionFeedMode,
} from './types/gcs';
import { exportMissionJson, exportTargetsCsv } from './utils/exportSnapshot';
import { TopStatusBar, type WorkspaceTab } from './components/TopStatusBar';
import { MissionControlStrip } from './components/MissionControlStrip';
import { SlamMapCanvas } from './components/SlamMapCanvas';
import { GpsEarthMap } from './components/GpsEarthMap';
import { VisionPanel } from './components/VisionPanel';
import { PreflightCard } from './components/PreflightCard';
import { SpeedAltitudeGraph, type TelemetrySample } from './components/SpeedAltitudeGraph';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { ParametersPanel } from './components/ParametersPanel';
import { RadxaTerminalPanel, TerminalDrawerToggle } from './components/RadxaTerminalPanel';
import { BottomDock, type DockTab } from './components/BottomDock';
import { BridgeConfigModal, SafetyConfirmModal, ShortcutsModal } from './components/Modals';

const FEED_ORDER: VisionFeedMode[] = ['RGB_AI', 'STEREO_DEPTH', 'VIO_IMU', 'FLOW_TOF'];

const DEFAULT_FAULTS: FaultInjectionState = {
  vioDropout: false,
  thermalSpike: false,
  railSag: false,
  imuVibration: false,
  oakdLinkDrop: false,
};

interface ToastNotice {
  id: number;
  text: string;
  tone: 'info' | 'warn' | 'crit' | 'ok';
}

export function App() {
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('OVERVIEW');
  const [dataSource, setDataSource] = useState<DataSourceMode>('SIMULATION');
  const [simScenario, setSimScenario] = useState<SimScenario>('FULL_MISSION');
  const simScenarioRef = useRef(simScenario);
  simScenarioRef.current = simScenario;
  const [simState, setSimState] = useState<SimWorldState>(() => createInitialSimState(false, 'FULL_MISSION'));
  const [simPaused, setSimPaused] = useState(false);

  const [replaySec, setReplaySec] = useState(33);
  const [replayPlaying, setReplayPlaying] = useState(true);
  const [replaySpeed, setReplaySpeed] = useState(1);

  const [faults, setFaults] = useState<FaultInjectionState>(DEFAULT_FAULTS);
  const faultsRef = useRef(faults);
  faultsRef.current = faults;

  const [mapView, setMapView] = useState<MapViewMode>('2D');
  const [visionFeed, setVisionFeed] = useState<VisionFeedMode>('RGB_AI');
  const [showCostmap, setShowCostmap] = useState(true);
  const [showWaypoints, setShowWaypoints] = useState(true);
  const [showFov, setShowFov] = useState(true);

  const [dockTab, setDockTab] = useState<DockTab>('TARGETS');
  const [selectedTargetId, setSelectedTargetId] = useState<string | null>(null);
  const [replayVerifiedIds, setReplayVerifiedIds] = useState<Record<string, boolean>>({});
  const [telemetryHistory, setTelemetryHistory] = useState<TelemetrySample[]>([]);

  const [pendingSafety, setPendingSafety] = useState<SafetyActionType | null>(null);
  const [bridgeModalOpen, setBridgeModalOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [terminalDrawerOpen, setTerminalDrawerOpen] = useState(false);
  const [toast, setToast] = useState<ToastNotice | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [liveBridge, setLiveBridge] = useState<LiveBridgeConfig>({
    url: 'ws://192.168.0.10:9090',
    protocol: 'rosbridge_v2',
    status: 'DISCONNECTED',
    rxHz: 0,
    rxTotal: 0,
    lastError: null,
  });
  const [cameraStreamUrl, setCameraStreamUrl] = useState(
    'http://192.168.0.10:8080/stream?topic=/oak/annotated'
  );
  const [liveDetections, setLiveDetections] = useState<LiveVisionDetection[]>([]);
  const [navMapSelection, setNavMapSelection] = useState<NavMapModeSelection>('auto');
  const [simGpsActive, setSimGpsActive] = useState(false);
  const [lastKnownGlobalPose, setLastKnownGlobalPose] = useState<GlobalPose | null>(null);
  const [globalTrail, setGlobalTrail] = useState<Array<[number, number]>>([]);
  const [preflightState, setPreflightState] = useState<PreflightHomeLockState>({
    missionState: 'IDLE',
    homeLocked: false,
    entryConfirmed: false,
    entryForwardM: 1.5,
    takeoffAltM: 1.2,
    homePose: null,
    entryWaypoint: null,
    hflowHealthy: true,
  });
  const [pickEntryMode, setPickEntryMode] = useState(false);
  const [batteryProfile, setBatteryProfile] = useState<BatteryProfileConfig>(() => {
    try {
      const raw = localStorage.getItem('roxx-gcs-battery-profile-v1');
      if (raw) return JSON.parse(raw) as BatteryProfileConfig;
    } catch {
      // ignore storage errors
    }
    return { cells: 'AUTO', capacityMah: 'AUTO' };
  });
  const [fcProfile, setFcProfile] = useState<FcProfileOption>(() => {
    try {
      return (localStorage.getItem('roxx-gcs-fc-profile-v1') as FcProfileOption) || 'AUTO';
    } catch {
      return 'AUTO';
    }
  });
  const [detectedFcName, setDetectedFcName] = useState<string | null>(null);
  const [detectedBattCapacityMah, setDetectedBattCapacityMah] = useState<number | null>(null);
  const [radxaWsUrl, setRadxaWsUrl] = useState('ws://192.168.0.10:8765');
  const bridgeClientRef = useRef<TelemetryBridgeClient | null>(null);
  if (!bridgeClientRef.current) {
    bridgeClientRef.current = new TelemetryBridgeClient();
  }

  const showToast = useCallback((text: string, tone: ToastNotice['tone'] = 'info') => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), text, tone });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3400);
  }, []);

  useEffect(() => {
    return () => {
      bridgeClientRef.current?.disconnect();
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Main 10Hz telemetry update loop (Simulation & Replay timer)
  useEffect(() => {
    if (dataSource === 'SIMULATION' && !simPaused) {
      let last = performance.now();
      const id = window.setInterval(() => {
        const now = performance.now();
        const dt = (now - last) / 1000;
        last = now;
        setSimState((prev) => stepSimulation(prev, dt, faultsRef.current, simScenarioRef.current));
      }, 100);
      return () => window.clearInterval(id);
    }

    if (dataSource === 'REPLAY' && replayPlaying) {
      let last = performance.now();
      const id = window.setInterval(() => {
        const now = performance.now();
        const dt = ((now - last) / 1000) * replaySpeed;
        last = now;
        setReplaySec((prev) => {
          const next = prev + dt;
          return next >= REPLAY_DURATION_SEC ? 0 : next;
        });
      }, 100);
      return () => window.clearInterval(id);
    }
  }, [dataSource, simPaused, replayPlaying, replaySpeed]);

  // Active derived mission view state
  const fcDisplayName = useMemo(() => {
    if (fcProfile !== 'AUTO') return fcProfile;
    if (dataSource === 'LIVE') return detectedFcName ?? 'MAVLink FC';
    return 'AirMouse Sim';
  }, [dataSource, detectedFcName, fcProfile]);

  const activeWorld = useMemo<SimWorldState>(() => {
    let base: SimWorldState;
    if (dataSource === 'REPLAY') {
      const snap = sampleReplayState(replaySec, faults);
      base =
        Object.keys(replayVerifiedIds).length > 0
          ? {
              ...snap,
              targets: snap.targets.map((t) =>
                replayVerifiedIds[t.id] ? { ...t, dedupStatus: 'LOGGED' } : t
              ),
            }
          : snap;
    } else if (dataSource === 'LIVE') {
      const liveConnected = liveBridge.status === 'CONNECTED';
      base = {
        ...simState,
        telemetry: {
          ...simState.telemetry,
          links: {
            companion: {
              ...simState.telemetry.links.companion,
              connected: liveConnected,
              rateHz: liveConnected ? liveBridge.rxHz : 0,
            },
            fc: {
              ...simState.telemetry.links.fc,
              hardware: fcDisplayName,
              connected: liveConnected,
            },
            oakd: {
              ...simState.telemetry.links.oakd,
              connected: liveConnected && !faults.oakdLinkDrop,
            },
          },
        },
      };
    } else {
      base = simState;
    }

    const rawPower = base.telemetry.power;
    const isBenchUsb = rawPower.packVoltage < 5.0;
    const targetCells =
      batteryProfile.cells !== 'AUTO'
        ? batteryProfile.cells
        : dataSource === 'LIVE'
          ? rawPower.cellCount > 0 && !isBenchUsb
            ? rawPower.cellCount
            : detectCellCount(rawPower.packVoltage)
          : rawPower.cellCount;

    const targetCapacityMah =
      batteryProfile.capacityMah !== 'AUTO'
        ? batteryProfile.capacityMah
        : dataSource === 'LIVE' && detectedBattCapacityMah
          ? detectedBattCapacityMah
          : rawPower.mahCapacity;

    const simScale =
      dataSource !== 'LIVE' && batteryProfile.cells !== 'AUTO' && rawPower.cellCount > 0
        ? targetCells / rawPower.cellCount
        : 1;
    const packVoltage = +(rawPower.packVoltage * simScale).toFixed(2);
    const perCell = packVoltage < 5.0 ? 0 : packVoltage / Math.max(1, targetCells);
    const cells = Array.from({ length: targetCells }, (_, idx) => {
      if (packVoltage < 5.0) return 0;
      const existing = rawPower.cells[idx];
      if (existing !== undefined && simScale === 1 && rawPower.cells.length === targetCells) {
        return existing;
      }
      return +perCell.toFixed(3);
    });
    const cellWarning =
      packVoltage < 5.0
        ? ('NOMINAL' as const)
        : perCell < 3.3
          ? ('CRIT' as const)
          : perCell < 3.5
            ? ('WARN' as const)
            : ('NOMINAL' as const);

    return {
      ...base,
      telemetry: {
        ...base.telemetry,
        fc: {
          ...base.telemetry.fc,
          boardName: fcDisplayName,
        },
        power: {
          ...rawPower,
          packVoltage,
          cellCount: targetCells,
          mahCapacity: targetCapacityMah,
          cells,
          cellWarning,
        },
      },
    };
  }, [
    batteryProfile,
    dataSource,
    detectedBattCapacityMah,
    fcDisplayName,
    replaySec,
    faults,
    replayVerifiedIds,
    simState,
    liveBridge,
  ]);

  // Effective GPS / GPS-Denied Pose & Mode Resolution
  const effectiveGlobalPose = useMemo<GlobalPose | null>(() => {
    const liveGp = activeWorld.telemetry.globalPose;
    if (liveGp && (liveGp.lat !== 0 || liveGp.lon !== 0) && liveGp.fixType >= 2) {
      return liveGp;
    }
    if (simGpsActive) {
      const originLat = 12.9716;
      const originLon = 77.5946;
      const dLat = activeWorld.telemetry.pose.y / 111111;
      const dLon = activeWorld.telemetry.pose.x / (111111 * Math.cos((originLat * Math.PI) / 180));
      const headingDeg =
        ((90 - (activeWorld.telemetry.pose.yawRad * 180) / Math.PI) % 360 + 360) % 360;
      return {
        lat: originLat + dLat,
        lon: originLon + dLon,
        altRelM: activeWorld.telemetry.pose.z,
        headingDeg,
        fixType: 3,
        satellites: 14,
      };
    }
    return null;
  }, [activeWorld.telemetry.globalPose, activeWorld.telemetry.pose, simGpsActive]);

  const effectiveHomePosition = useMemo(() => {
    if (activeWorld.telemetry.homePosition) return activeWorld.telemetry.homePosition;
    if (simGpsActive) return { lat: 12.9716, lon: 77.5946, altM: 920 };
    return null;
  }, [activeWorld.telemetry.homePosition, simGpsActive]);

  useEffect(() => {
    if (!effectiveGlobalPose) return;
    setLastKnownGlobalPose(effectiveGlobalPose);
    setGlobalTrail((prev) => {
      const last = prev[prev.length - 1];
      if (
        last &&
        Math.abs(last[0] - effectiveGlobalPose.lon) < 0.000002 &&
        Math.abs(last[1] - effectiveGlobalPose.lat) < 0.000002
      ) {
        return prev;
      }
      return [...prev.slice(-399), [effectiveGlobalPose.lon, effectiveGlobalPose.lat]];
    });
  }, [effectiveGlobalPose]);

  const activeNavMapMode: NavMapMode = useMemo(() => {
    if (navMapSelection !== 'auto') return navMapSelection;
    return effectiveGlobalPose && effectiveGlobalPose.fixType >= 3 ? 'gps-earth' : 'gps-denied';
  }, [navMapSelection, effectiveGlobalPose]);

  const handleSendGuidedGlobalWaypoint = useCallback(
    (lat: number, lon: number, altRelM: number) => {
      setSimState((prev) => {
        const res = pushEvent(
          prev.events,
          prev.eventCounter,
          prev.simStartEpochMs,
          prev.telemetry.missionSec,
          'INFO',
          'MAVLINK',
          `GUIDED Global Waypoint -> ${lat.toFixed(6)}, ${lon.toFixed(6)} @ ${altRelM.toFixed(1)}m`
        );
        return { ...prev, events: res.events, eventCounter: res.counter };
      });
      if (dataSource === 'LIVE' && isTauriRuntime()) {
        void bridgeClientRef.current
          ?.sendNativeGuidedGlobalWaypoint(lat, lon, altRelM)
          .then(() => {
            showToast(`Sent GUIDED target (${lat.toFixed(5)}, ${lon.toFixed(5)})`, 'ok');
          })
          .catch((err) => {
            showToast(err instanceof Error ? err.message : 'Failed to send GUIDED target', 'crit');
          });
      } else {
        showToast(`Sim GUIDED Global Target -> ${lat.toFixed(5)}, ${lon.toFixed(5)} @ ${altRelM.toFixed(1)}m`, 'info');
      }
    },
    [dataSource, showToast]
  );

  // Rolling Speed & Altitude graph buffer
  useEffect(() => {
    const t = activeWorld.telemetry;
    setTelemetryHistory((prev) => {
      const last = prev[prev.length - 1];
      if (last && Math.abs(t.missionSec - last.t) < 0.35) return prev;
      return [
        ...prev.slice(-48),
        { t: t.missionSec, speed: t.pose.groundSpeed, alt: t.pose.z },
      ];
    });
  }, [activeWorld.telemetry]);

  const applyLivePatch = useCallback((patch: IncomingTelemetryPatch) => {
    if (patch.detections !== undefined) {
      setLiveDetections(patch.detections);
    }
    if (patch.fcName || patch.autopilotName) {
      setDetectedFcName(patch.fcName || `${patch.autopilotName} FC`);
    }
    if (patch.battCapacityMah && patch.battCapacityMah > 0) {
      setDetectedBattCapacityMah(patch.battCapacityMah);
    }
    if (
      patch.missionState !== undefined ||
      patch.homeLocked !== undefined ||
      patch.homePose !== undefined ||
      patch.entryWaypoint !== undefined ||
      patch.hflowHealthy !== undefined
    ) {
      setPreflightState((prev) => ({
        ...prev,
        missionState: (patch.missionState as AutonomyMissionState) ?? prev.missionState,
        homeLocked: patch.homeLocked ?? prev.homeLocked,
        homePose: patch.homePose ?? prev.homePose,
        entryWaypoint: patch.entryWaypoint ?? prev.entryWaypoint,
        hflowHealthy: patch.hflowHealthy ?? prev.hflowHealthy,
      }));
    }
    setSimState((prev) => {
      const t = prev.telemetry;
      const nextPose = {
        ...t.pose,
        x: patch.pose?.x ?? t.pose.x,
        y: patch.pose?.y ?? t.pose.y,
        z: patch.pose?.z ?? t.pose.z,
        yawRad: patch.pose?.yawRad ?? t.pose.yawRad,
        vx: patch.pose?.vx ?? t.pose.vx,
        vy: patch.pose?.vy ?? t.pose.vy,
        vz: patch.pose?.vz ?? t.pose.vz,
        rollDeg: patch.pose?.rollDeg ?? t.pose.rollDeg,
        pitchDeg: patch.pose?.pitchDeg ?? t.pose.pitchDeg,
      };
      nextPose.groundSpeed = +Math.hypot(nextPose.vx, nextPose.vy).toFixed(2);
      const nextNav =
        patch.ekfSourceSet === 2
          ? 'FLOW_TOF_FALLBACK'
          : patch.ekfSourceSet === 1
            ? 'VIO_PRIMARY'
            : patch.vioActive === undefined
              ? t.navSource
              : patch.vioActive
                ? 'VIO_PRIMARY'
                : 'FLOW_TOF_FALLBACK';

      const lastPt = prev.trajectory[prev.trajectory.length - 1];
      const moved = !lastPt || Math.hypot(nextPose.x - lastPt.x, nextPose.y - lastPt.y) > 0.08;
      const trajectory = moved
        ? [...prev.trajectory.slice(-480), { x: nextPose.x, y: nextPose.y, z: nextPose.z, t: t.missionSec, navSource: nextNav }]
        : prev.trajectory;

      let events = prev.events;
      let eventCounter = prev.eventCounter;
      if (patch.statusText) {
        const res = pushEvent(
          events,
          eventCounter,
          prev.simStartEpochMs,
          t.missionSec,
          nextNav === 'FLOW_TOF_FALLBACK' ? 'WARN' : 'INFO',
          'MAVLINK',
          patch.statusText
        );
        events = res.events;
        eventCounter = res.counter;
      }

      return {
        ...prev,
        events,
        eventCounter,
        trajectory,
        telemetry: {
          ...t,
          pose: nextPose,
          globalPose: patch.globalPose
            ? {
                lat: patch.globalPose.lat ?? t.globalPose?.lat ?? 0,
                lon: patch.globalPose.lon ?? t.globalPose?.lon ?? 0,
                altRelM: patch.globalPose.altRelM ?? t.globalPose?.altRelM ?? nextPose.z,
                headingDeg: patch.globalPose.headingDeg ?? t.globalPose?.headingDeg ?? 0,
                fixType: patch.globalPose.fixType ?? t.globalPose?.fixType ?? 0,
                satellites: patch.globalPose.satellites ?? t.globalPose?.satellites ?? 0,
              }
            : t.globalPose,
          homePosition: patch.homePosition ?? t.homePosition,
          flightMode: patch.flightMode ?? t.flightMode,
          armState: patch.armed === undefined ? t.armState : patch.armed ? 'ARMED' : 'DISARMED',
          navSource: nextNav,
          power: {
            ...t.power,
            packVoltage: patch.packVoltage ?? t.power.packVoltage,
            packCurrent: patch.packCurrent ?? t.power.packCurrent,
            remainingPct: patch.remainingPct ?? t.power.remainingPct,
            mahUsed: patch.mahUsed ?? t.power.mahUsed,
            cellCount: patch.batteryCells ?? t.power.cellCount,
            batteryTempC: patch.batteryTempC ?? t.power.batteryTempC,
            packTempC: patch.batteryTempC ?? t.power.packTempC,
          },
          compute: {
            ...t.compute,
            cpuPct: patch.radxaCpuPct ?? t.compute.cpuPct,
            socTempC: patch.radxaTempC ?? t.compute.socTempC,
          },
          fc: {
            ...t.fc,
            ekfSourceSet: patch.ekfSourceSet ?? t.fc.ekfSourceSet,
            vibeX: patch.vibeX ?? t.fc.vibeX,
            vibeY: patch.vibeY ?? t.fc.vibeY,
            vibeZ: patch.vibeZ ?? t.fc.vibeZ,
            clip0: patch.clip0 ?? t.fc.clip0,
            clip1: patch.clip1 ?? t.fc.clip1,
            rcLink: {
              ...t.fc.rcLink,
              linkQualityPct: patch.linkQualityPct ?? t.fc.rcLink.linkQualityPct,
              rssiDbm: patch.rssiDbm ?? t.fc.rcLink.rssiDbm,
            },
          },
          perception: {
            ...t.perception,
            fps: patch.oakdFps ?? t.perception.fps,
            ambientLux: patch.ambientLux ?? t.perception.ambientLux,
            featureCount: patch.featureCount ?? t.perception.featureCount,
            vioStatus: patch.vioActive === false ? 'LOST' : patch.vioActive === true ? 'LOCKED' : t.perception.vioStatus,
            opticalFlow: {
              ...t.perception.opticalFlow,
              quality: patch.flowQuality ?? t.perception.opticalFlow.quality,
              vx: patch.flowVx ?? t.perception.opticalFlow.vx,
              vy: patch.flowVy ?? t.perception.opticalFlow.vy,
            },
            downwardTof: {
              ...t.perception.downwardTof,
              rangeM: patch.tofRangeM ?? t.perception.downwardTof.rangeM,
            },
          },
        },
      };
    });
  }, []);

  const handleConnectBridge = useCallback(
    (url: string, protocol: LiveBridgeConfig['protocol']) => {
      setDataSource('LIVE');
      setLiveBridge((prev) => ({ ...prev, url, protocol, lastError: null }));
      bridgeClientRef.current?.connect(url, protocol, {
        onStatus: (status, error) => {
          setLiveBridge((prev) => ({
            ...prev,
            status,
            lastError: error ?? null,
            rxHz: status === 'CONNECTED' ? prev.rxHz : 0,
          }));
          if (status === 'CONNECTED') {
            showToast(`Connected live bridge: ${url}`, 'ok');
          }
        },
        onRate: (rxHz, rxTotal) => {
          setLiveBridge((prev) => ({ ...prev, rxHz, rxTotal }));
        },
        onPatch: applyLivePatch,
      });
    },
    [applyLivePatch, showToast]
  );

  const handleDisconnectBridge = useCallback(() => {
    bridgeClientRef.current?.disconnect();
    setLiveBridge((prev) => ({ ...prev, status: 'DISCONNECTED', rxHz: 0, lastError: null }));
    showToast('Telemetry link disconnected', 'info');
  }, [showToast]);

  const handleConnectNativeLink = useCallback(
    async (cfg: {
      mode: 'serial' | 'udp' | 'simulation';
      simScenario?: SimScenario;
      port?: string;
      baud?: number;
      udpAddress?: string;
      radxaUrl?: string;
      streamUrl?: string;
    }) => {
      if (cfg.streamUrl !== undefined) {
        setCameraStreamUrl(cfg.streamUrl.trim());
      }
      if (cfg.radxaUrl !== undefined) {
        setRadxaWsUrl(cfg.radxaUrl.trim() || 'ws://192.168.0.10:8765');
      }
      if (cfg.mode === 'simulation') {
        const nextScenario = cfg.simScenario ?? simScenarioRef.current;
        bridgeClientRef.current?.disconnect();
        setLiveDetections([]);
        setLiveBridge((prev) => ({ ...prev, status: 'DISCONNECTED', rxHz: 0, lastError: null }));
        setSimScenario(nextScenario);
        setDataSource('SIMULATION');
        setFaults(DEFAULT_FAULTS);
        setSelectedTargetId(null);
        setSimPaused(false);
        setTelemetryHistory([]);
        setSimState(createInitialSimState(false, nextScenario));
        setPickEntryMode(false);
        setPreflightState({
          missionState: 'IDLE',
          homeLocked: false,
          entryConfirmed: false,
          entryForwardM: 1.5,
          takeoffAltM: 1.2,
          homePose: null,
          entryWaypoint: null,
          hflowHealthy: true,
        });
        showToast(
          nextScenario === 'BATTERY_FAILSAFE'
            ? 'Started Battery Failsafe Demo (~50% RTL)'
            : 'Started Full Mission Simulation (All 6 Survivors)',
          nextScenario === 'BATTERY_FAILSAFE' ? 'warn' : 'info'
        );
        return;
      }

      if (!isTauriRuntime()) {
        setBridgeModalOpen(true);
        showToast('Direct Serial/UDP MAVLink requires the Tauri desktop app — use WS bridge in browser', 'warn');
        return;
      }

      setDataSource('LIVE');
      const targetDesc = cfg.mode === 'serial' ? `serial:${cfg.port}:${cfg.baud ?? 57600}` : (cfg.udpAddress ?? 'udpin:0.0.0.0:14550');
      setLiveBridge((prev) => ({ ...prev, url: targetDesc, lastError: null }));

      try {
        const msg = await bridgeClientRef.current!.connectNativeMavlink(cfg, {
          onStatus: (status, error) => {
            setLiveBridge((prev) => ({
              ...prev,
              status,
              lastError: error ?? null,
              rxHz: status === 'CONNECTED' ? prev.rxHz : 0,
            }));
          },
          onRate: (rxHz, rxTotal) => {
            setLiveBridge((prev) => ({ ...prev, rxHz, rxTotal }));
          },
          onPatch: applyLivePatch,
        });
        showToast(msg, 'ok');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'MAVLink connect failed', 'crit');
      }
    },
    [applyLivePatch, showToast]
  );

  const handleDataSourceChange = useCallback(
    (mode: DataSourceMode) => {
      if (mode !== 'LIVE' && liveBridge.status !== 'DISCONNECTED') {
        bridgeClientRef.current?.disconnect();
        setLiveBridge((prev) => ({ ...prev, status: 'DISCONNECTED', rxHz: 0 }));
      }
      setDataSource(mode);
      if (mode === 'REPLAY') {
        showToast('Switched to recorded MCAP replay (airmouse_nidar_run07.mcap)', 'info');
      } else if (mode === 'LIVE') {
        setBridgeModalOpen(true);
      } else {
        showToast('Mock telemetry simulation active', 'info');
      }
    },
    [liveBridge.status, showToast]
  );

  const handleModeChange = useCallback(
    (mode: FlightMode) => {
      if (dataSource === 'LIVE') {
        if (isTauriRuntime()) {
          void bridgeClientRef.current
            ?.sendNativeFlightMode(mode)
            .then((ack) => {
              if (!ack) return;
              setSimState((prev) => {
                const res = pushEvent(prev.events, prev.eventCounter, prev.simStartEpochMs, prev.telemetry.missionSec, ack.accepted ? 'NAV' : 'WARN', 'MAVLINK', `ACK ${ack.message}`);
                return { ...prev, events: res.events, eventCounter: res.counter };
              });
            })
            .catch((err) => showToast(`Mode ACK error: ${String(err)}`, 'warn'));
        } else {
          bridgeClientRef.current?.sendCommand('SET_MODE', { mode });
        }
      }
      if (dataSource === 'REPLAY') {
        setDataSource('SIMULATION');
      }
      setSimState((prev) => {
        const res = pushEvent(
          prev.events,
          prev.eventCounter,
          prev.simStartEpochMs,
          prev.telemetry.missionSec,
          'NAV',
          'MAVLINK',
          `Flight mode command accepted: ${prev.telemetry.flightMode} → ${mode}.`
        );
        return {
          ...prev,
          plannedPath: mode === 'RTL' || mode === 'AUTO' ? [] : prev.plannedPath,
          explorationComplete: mode === 'RTL' ? true : mode === 'AUTO' ? false : prev.explorationComplete,
          events: res.events,
          eventCounter: res.counter,
          telemetry: {
            ...prev.telemetry,
            flightMode: mode,
          },
        };
      });
      showToast(
        mode === 'GUIDED'
          ? 'Mode: GUIDED — click open floor area on 2D map to send setpoint'
          : `Flight mode set to ${mode}`,
        'info'
      );
    },
    [dataSource, showToast]
  );

  const handleConfirmSafety = useCallback(
    (action: SafetyActionType) => {
      setPendingSafety(null);
      if (dataSource === 'LIVE') {
        if (isTauriRuntime()) {
          const logAck = (msg: string, ok = true) => {
            setSimState((prev) => {
              const res = pushEvent(prev.events, prev.eventCounter, prev.simStartEpochMs, prev.telemetry.missionSec, ok ? 'NAV' : 'CRIT', 'MAVLINK', msg);
              return { ...prev, events: res.events, eventCounter: res.counter };
            });
          };
          if (action === 'KILL') {
            void bridgeClientRef.current
              ?.sendNativeEmergencyKill()
              .then((res) => {
                if (res) {
                  logAck(`KILL ACK: ${res.forceDisarm.message} | ${res.flightTermination.message}`, res.forceDisarm.accepted);
                }
              })
              .catch((err) => logAck(`KILL transmit error: ${String(err)}`, false));
          } else if (action === 'HOLD') {
            void bridgeClientRef.current?.sendNativeHold().then((ack) => ack && logAck(`ACK ${ack.message}`, ack.accepted));
          } else if (action === 'LAND') {
            void bridgeClientRef.current?.sendNativeLand().then((ack) => ack && logAck(`ACK ${ack.message}`, ack.accepted));
          } else if (action === 'ARM_TOGGLE') {
            const willArm = activeWorld.telemetry.armState !== 'ARMED';
            void bridgeClientRef.current?.sendNativeArmDisarm(willArm).then((ack) => ack && logAck(`ACK ${ack.message}`, ack.accepted));
          }
        } else {
          bridgeClientRef.current?.sendCommand(action);
        }
      }
      if (dataSource === 'REPLAY') {
        setReplayPlaying(false);
        setDataSource('SIMULATION');
      }

      setSimState((prev) => {
        const t = prev.telemetry;
        if (action === 'HOLD') {
          const res = pushEvent(prev.events, prev.eventCounter, prev.simStartEpochMs, t.missionSec, 'WARN', 'SAFETY', 'EMERGENCY HOLD engaged — AirMouse commanding zero-velocity LOITER hover.');
          return {
            ...prev,
            events: res.events,
            eventCounter: res.counter,
            telemetry: { ...t, flightMode: 'LOITER', guidedGoal: null },
          };
        }
        if (action === 'LAND') {
          const res = pushEvent(prev.events, prev.eventCounter, prev.simStartEpochMs, t.missionSec, 'WARN', 'SAFETY', 'VERTICAL LAND engaged — controlled descent guided by downward ToF rangefinder.');
          return {
            ...prev,
            events: res.events,
            eventCounter: res.counter,
            telemetry: { ...t, flightMode: 'LAND', guidedGoal: null },
          };
        }
        if (action === 'KILL') {
          const res = pushEvent(prev.events, prev.eventCounter, prev.simStartEpochMs, t.missionSec, 'CRIT', 'SAFETY', 'MAV_CMD_COMPONENT_ARM_DISARM (0, 21196) + MAV_CMD_DO_FLIGHTTERMINATION transmitted — ALL ESC OUTPUTS CUT (KILLED).');
          return {
            ...prev,
            events: res.events,
            eventCounter: res.counter,
            telemetry: { ...t, armState: 'KILLED', guidedGoal: null },
          };
        }
        const nextArm = t.armState === 'ARMED' ? 'DISARMED' : 'ARMED';
        const res = pushEvent(
          prev.events,
          prev.eventCounter,
          prev.simStartEpochMs,
          t.missionSec,
          nextArm === 'ARMED' ? 'WARN' : 'INFO',
          'SAFETY',
          nextArm === 'ARMED'
            ? 'Strix H7 ARMED via operator confirmation.'
            : 'Strix H7 DISARMED — ESC outputs locked at 1000 µs.'
        );
        return {
          ...prev,
          events: res.events,
          eventCounter: res.counter,
          telemetry: {
            ...t,
            armState: nextArm,
            flightMode: nextArm === 'ARMED' && t.armState === 'KILLED' ? 'LOITER' : t.flightMode,
          },
        };
      });

      if (action === 'KILL') showToast('EMERGENCY KILL EXECUTED — ESC OUTPUTS CUT', 'crit');
      else if (action === 'HOLD') showToast('HOLD ENGAGED — Station-keeping in LOITER', 'warn');
      else if (action === 'LAND') showToast('LAND ENGAGED — Descending on downward ToF', 'warn');
      else showToast(activeWorld.telemetry.armState === 'ARMED' ? 'Vehicle DISARMED' : 'Vehicle ARMED', 'warn');
    },
    [dataSource, activeWorld.telemetry.armState, showToast]
  );

  const handleSetGuidedGoal = useCallback(
    (x: number, y: number, z: number) => {
      if (dataSource === 'LIVE') {
        if (isTauriRuntime()) {
          void bridgeClientRef.current?.sendNativeGuidedGoto(x, y, z);
        } else {
          bridgeClientRef.current?.sendCommand('GOTO', { x, y, z });
        }
      }
      setSimState((prev) => {
        const res = pushEvent(
          prev.events,
          prev.eventCounter,
          prev.simStartEpochMs,
          prev.telemetry.missionSec,
          'NAV',
          'ROS2',
          `Guided Nav2 setpoint dispatched: (${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)})m.`
        );
        return {
          ...prev,
          events: res.events,
          eventCounter: res.counter,
          telemetry: {
            ...prev.telemetry,
            guidedGoal: { x, y, z },
          },
        };
      });
      showToast(`Guided setpoint → (${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)})m`, 'info');
    },
    [dataSource, showToast]
  );

  const handleToggleFault = useCallback(
    (key: keyof FaultInjectionState) => {
      const nextVal = !faultsRef.current[key];
      const labels: Record<keyof FaultInjectionState, string> = {
        vioDropout: nextVal ? 'Injected VIO dropout → Optical Flow + ToF fallback' : 'VIO fault cleared — relocalizing',
        thermalSpike: nextVal ? 'Injected thermal spike (>75°C throttling active)' : 'Thermal spike cleared',
        railSag: nextVal ? 'Injected 5V/12V buck sag & 6S1P cell imbalance' : 'Power rail fault cleared',
        imuVibration: nextVal ? 'Injected Strix H7 high IMU vibration & clipping' : 'IMU vibration fault cleared',
        oakdLinkDrop: nextVal ? 'Dropped OAK-D Lite USB3 video & VIO stream' : 'Restored OAK-D Lite USB3 link',
      };
      setFaults((prev) => ({ ...prev, [key]: nextVal }));
      setSimState((st) => {
        const res = pushEvent(
          st.events,
          st.eventCounter,
          st.simStartEpochMs,
          st.telemetry.missionSec,
          nextVal ? 'WARN' : 'INFO',
          'SIM',
          labels[key]
        );
        return { ...st, events: res.events, eventCounter: res.counter };
      });
      showToast(labels[key], nextVal ? 'warn' : 'ok');
    },
    [showToast]
  );

  const handleSpawnTarget = useCallback(() => {
    if (dataSource === 'REPLAY') setDataSource('SIMULATION');
    const nextNum =
      simState.targets.reduce((max, t) => {
        const n = parseInt(t.id.replace(/\D/g, ''), 10);
        return Number.isFinite(n) ? Math.max(max, n) : max;
      }, 5) + 1;
    const createdId = `TGT-${String(nextNum).padStart(2, '0')}`;

    setSimState((prev) => {
      const { pose, missionSec } = prev.telemetry;
      let tx = pose.x + Math.cos(pose.yawRad) * 2.5;
      let ty = pose.y + Math.sin(pose.yawRad) * 2.5;
      if (isPointBlocked(tx, ty, 0.35)) {
        tx = clamp(pose.x + Math.cos(pose.yawRad) * 1.45, 0.9, ARENA_WIDTH - 0.9);
        ty = clamp(pose.y + Math.sin(pose.yawRad) * 1.45, 0.9, ARENA_DEPTH - 0.9);
      }
      const postures: DetectedTarget['posture'][] = ['SEATED', 'SUPINE', 'CROUCHED', 'PARTIAL_OCCLUDED'];
      const posture = postures[nextNum % postures.length];
      const conf = +(0.84 + (nextNum % 11) * 0.01).toFixed(2);
      const nowIso = new Date().toISOString();

      const item: DetectedTarget = {
        id: createdId,
        label: 'PERSON',
        posture,
        x: +tx.toFixed(2),
        y: +ty.toFixed(2),
        z: posture === 'SUPINE' ? 0.34 : 0.56,
        uncertaintyM: 0.12,
        confidence: conf,
        firstSeenSec: missionSec,
        lastSeenSec: missionSec,
        firstSeenIso: nowIso,
        lastSeenIso: nowIso,
        sightings: 1,
        mergedDuplicates: 0,
        dedupStatus: 'NEW',
        roomLabel: 'OAK-D FOV Projection',
        distanceAtDetectM: +Math.hypot(tx - pose.x, ty - pose.y).toFixed(2),
        bboxHint: { w: posture === 'SUPINE' ? 0.85 : 0.64, h: posture === 'SUPINE' ? 0.62 : 1.04 },
      };

      const res = pushEvent(
        prev.events,
        prev.eventCounter,
        prev.simStartEpochMs,
        missionSec,
        'DETECT',
        'OAK-D',
        `NEW target ${createdId} [PERSON · ${posture}] stereo-projected @ (${item.x.toFixed(2)}, ${item.y.toFixed(2)}, ${item.z.toFixed(2)})m · conf ${Math.round(conf * 100)}%`
      );
      return {
        ...prev,
        targets: [item, ...prev.targets],
        events: res.events,
        eventCounter: res.counter,
      };
    });

    setSelectedTargetId(createdId);
    showToast(`New victim detection ${createdId} projected into SLAM map`, 'crit');
  }, [dataSource, simState.targets, showToast]);

  const handleSimulateDedup = useCallback(() => {
    if (dataSource === 'REPLAY') setDataSource('SIMULATION');
    const target = simState.targets[0];
    if (!target) {
      showToast('No logged targets yet — spawn a target first', 'warn');
      return;
    }
    const jitterM = +(0.18 + Math.random() * 0.42).toFixed(2);
    const nextSightings = target.sightings + 1;

    setSimState((prev) => {
      const nowSec = prev.telemetry.missionSec;
      const updatedTargets = prev.targets.map((t) =>
        t.id === target.id
          ? {
              ...t,
              sightings: t.sightings + 1,
              mergedDuplicates: t.mergedDuplicates + 1,
              lastSeenSec: nowSec,
              lastSeenIso: new Date().toISOString(),
              uncertaintyM: +Math.max(0.05, t.uncertaintyM - 0.01).toFixed(2),
              confidence: +Math.min(0.99, t.confidence + 0.01).toFixed(2),
              dedupStatus: (t.dedupStatus === 'LOGGED' ? 'LOGGED' : 'MERGED') as DetectedTarget['dedupStatus'],
            }
          : t
      );
      const res = pushEvent(
        prev.events,
        prev.eventCounter,
        prev.simStartEpochMs,
        nowSec,
        'INFO',
        'ROS2',
        `DEDUP MERGE: Re-detection Δ=${jitterM}m (< ${DEDUP_RADIUS_M}m) matched existing ${target.id} — sightings ×${nextSightings}, no duplicate created.`
      );
      return {
        ...prev,
        targets: updatedTargets,
        events: res.events,
        eventCounter: res.counter,
      };
    });
    setSelectedTargetId(target.id);
    showToast(`Merged duplicate sighting (Δ=${jitterM}m) into ${target.id} (×${nextSightings})`, 'ok');
  }, [dataSource, simState.targets, showToast]);

  const handleAcknowledgeTarget = useCallback(
    (id: string) => {
      if (dataSource === 'REPLAY') {
        setReplayVerifiedIds((prev) => ({ ...prev, [id]: true }));
        showToast(`${id} marked VERIFIED & LOGGED`, 'ok');
        return;
      }
      setSimState((prev) => {
        const res = pushEvent(
          prev.events,
          prev.eventCounter,
          prev.simStartEpochMs,
          prev.telemetry.missionSec,
          'INFO',
          'ROS2',
          `Operator verified and locked ${id} into deduplicated rescue manifest.`
        );
        return {
          ...prev,
          targets: prev.targets.map((t) => (t.id === id ? { ...t, dedupStatus: 'LOGGED' } : t)),
          events: res.events,
          eventCounter: res.counter,
        };
      });
      showToast(`${id} verified & logged in manifest`, 'ok');
    },
    [dataSource, showToast]
  );

  const handleTriggerLoopClosure = useCallback(() => {
    setSimState((prev) => {
      const nextCount = prev.telemetry.perception.loopClosures + 1;
      const before = prev.telemetry.perception.accumulatedDriftM;
      const after = +Math.max(0.02, before * 0.22).toFixed(2);
      const res = pushEvent(
        prev.events,
        prev.eventCounter,
        prev.simStartEpochMs,
        prev.telemetry.missionSec,
        'NAV',
        'RADXA',
        `SLAM pose-graph loop closure #${nextCount} converged — drift snapped ${before.toFixed(2)}m → ${after.toFixed(2)}m.`
      );
      return {
        ...prev,
        events: res.events,
        eventCounter: res.counter,
        telemetry: {
          ...prev.telemetry,
          perception: {
            ...prev.telemetry.perception,
            loopClosures: nextCount,
            lastLoopClosureSec: prev.telemetry.missionSec,
            accumulatedDriftM: after,
          },
        },
      };
    });
    showToast('SLAM loop closure converged — drift reset', 'ok');
  }, [showToast]);

  const handleResetMission = useCallback(() => {
    setFaults(DEFAULT_FAULTS);
    setSelectedTargetId(null);
    setSimPaused(false);
    setTelemetryHistory([]);
    setSimState(createInitialSimState(false, simScenarioRef.current));
    setPickEntryMode(false);
    setPreflightState({
      missionState: 'IDLE',
      homeLocked: false,
      entryConfirmed: false,
      entryForwardM: 1.5,
      takeoffAltM: 1.2,
      homePose: null,
      entryWaypoint: null,
      hflowHealthy: true,
    });
    showToast('Sortie reset to Preflight IDLE — 1. Lock Home -> 2. Set Entry -> 3. Start', 'info');
  }, [showToast]);

  const handleExportJson = useCallback(async () => {
    const file = await exportMissionJson(activeWorld.telemetry, activeWorld.targets, activeWorld.events);
    if (file) showToast(`Exported ${file}`, 'ok');
  }, [activeWorld, showToast]);

  const handleExportCsv = useCallback(async () => {
    const file = await exportTargetsCsv(activeWorld.targets, activeWorld.events);
    if (file) showToast(`Exported ${file}`, 'ok');
  }, [activeWorld, showToast]);

  const handleWorkspaceTabChange = useCallback((tab: WorkspaceTab) => {
    setWorkspaceTab(tab);
    if (tab === 'TARGETS') setDockTab('TARGETS');
    else if (tab === 'LOGBOOK') setDockTab('LOG');
  }, []);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (pendingSafety) return;

      if (e.key === 'Escape') {
        if (bridgeModalOpen) setBridgeModalOpen(false);
        else if (shortcutsOpen) setShortcutsOpen(false);
        else if (selectedTargetId) setSelectedTargetId(null);
        else if (workspaceTab !== 'OVERVIEW') setWorkspaceTab('OVERVIEW');
        return;
      }

      if (isTyping || bridgeModalOpen) return;

      if (e.key === ' ') {
        e.preventDefault();
        setPendingSafety('HOLD');
      } else if ((e.key === 'l' || e.key === 'L') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setPendingSafety('LAND');
      } else if (e.key === 'K' && e.shiftKey && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setPendingSafety('KILL');
      } else if (e.key === '1') {
        setMapView('2D');
      } else if (e.key === '2') {
        setMapView('3D');
      } else if (e.key === 'v' || e.key === 'V') {
        setVisionFeed((prev) => FEED_ORDER[(FEED_ORDER.indexOf(prev) + 1) % FEED_ORDER.length]);
      } else if (e.key === 'd' || e.key === 'D') {
        handleToggleFault('vioDropout');
      } else if (e.key === 'p' || e.key === 'P') {
        if (dataSource === 'REPLAY') setReplayPlaying((v) => !v);
        else if (dataSource === 'SIMULATION') setSimPaused((v) => !v);
      } else if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingSafety, bridgeModalOpen, shortcutsOpen, selectedTargetId, workspaceTab, dataSource, handleToggleFault]);

  const effectivePreflight = useMemo<PreflightHomeLockState>(() => {
    const p = activeWorld.telemetry.pose;
    const hflowOk =
      dataSource === 'LIVE'
        ? preflightState.hflowHealthy &&
          activeWorld.telemetry.perception.opticalFlow.quality >= 100 &&
          activeWorld.telemetry.perception.downwardTof.valid
        : activeWorld.telemetry.perception.opticalFlow.quality >= 100 &&
          activeWorld.telemetry.perception.downwardTof.valid;
    const baseHome = preflightState.homePose ?? { x: p.x, y: p.y, yawRad: p.yawRad };
    const projectedEntry = preflightState.entryWaypoint ?? {
      x: +(baseHome.x + preflightState.entryForwardM * Math.cos(baseHome.yawRad)).toFixed(2),
      y: +(baseHome.y + preflightState.entryForwardM * Math.sin(baseHome.yawRad)).toFixed(2),
      yawRad: baseHome.yawRad,
    };
    const liveMissionState =
      dataSource === 'SIMULATION' ? simState.missionState : preflightState.missionState;
    return {
      ...preflightState,
      missionState: liveMissionState,
      hflowHealthy: hflowOk,
      entryWaypoint: projectedEntry,
    };
  }, [activeWorld.telemetry.perception, activeWorld.telemetry.pose, dataSource, preflightState, simState.missionState]);

  const handleEnterPreflightIdle = useCallback(() => {
    setSimPaused(false);
    setSimState(() => createInitialSimState(false, simScenarioRef.current));
    setPickEntryMode(false);
    setPreflightState((prev) => ({
      ...prev,
      missionState: 'IDLE',
      homeLocked: false,
      entryConfirmed: false,
      homePose: null,
      entryWaypoint: null,
    }));
    showToast('Entered Preflight IDLE — 1. Lock Home -> 2. Set Entry -> 3. Start Flight', 'info');
  }, [showToast]);

  const handleConfirmHomeLock = useCallback(() => {
    const p = activeWorld.telemetry.pose;
    const homePose = { x: +p.x.toFixed(2), y: +p.y.toFixed(2), yawRad: p.yawRad };
    const d = preflightState.entryForwardM;
    const entryWaypoint = {
      x: +(homePose.x + d * Math.cos(homePose.yawRad)).toFixed(2),
      y: +(homePose.y + d * Math.sin(homePose.yawRad)).toFixed(2),
      yawRad: homePose.yawRad,
    };
    setPreflightState((prev) => ({
      ...prev,
      homeLocked: true,
      homePose,
      entryWaypoint,
    }));
    if (dataSource === 'LIVE') {
      // Step 1 (§7a): omit entry_forward_m so relay locks P_home first
      bridgeClientRef.current?.sendPreflightHomeLock(undefined, preflightState.takeoffAltM, radxaWsUrl);
    }
    showToast(
      `Step 1 Complete: Home Locked (${homePose.x.toFixed(1)}, ${homePose.y.toFixed(1)}) — Next: Set Entry Point`,
      'ok'
    );
  }, [activeWorld.telemetry.pose, dataSource, preflightState.entryForwardM, preflightState.takeoffAltM, radxaWsUrl, showToast]);

  const handleEntryForwardChange = useCallback((meters: number) => {
    setPreflightState((prev) => {
      const nextEntry = prev.homePose
        ? {
            x: +(prev.homePose.x + meters * Math.cos(prev.homePose.yawRad)).toFixed(2),
            y: +(prev.homePose.y + meters * Math.sin(prev.homePose.yawRad)).toFixed(2),
            yawRad: prev.homePose.yawRad,
          }
        : null;
      return {
        ...prev,
        entryForwardM: meters,
        entryWaypoint: nextEntry,
      };
    });
  }, []);

  const handleConfirmEntryPoint = useCallback(() => {
    if (!effectivePreflight.homeLocked || !effectivePreflight.entryWaypoint) return;
    setPickEntryMode(false);
    setPreflightState((prev) => ({
      ...prev,
      entryConfirmed: true,
    }));
    if (dataSource === 'LIVE') {
      bridgeClientRef.current?.sendPreflightHomeLock(
        effectivePreflight.entryForwardM,
        effectivePreflight.takeoffAltM,
        radxaWsUrl
      );
    }
    showToast(
      `Step 2 Complete: P_entry (${effectivePreflight.entryWaypoint.x.toFixed(1)}, ${effectivePreflight.entryWaypoint.y.toFixed(1)}) — Ready to Start`,
      'ok'
    );
  }, [dataSource, effectivePreflight, radxaWsUrl, showToast]);

  const handlePickEntryPoint = useCallback(
    (wx: number, wy: number) => {
      const home = effectivePreflight.homePose ?? {
        x: activeWorld.telemetry.pose.x,
        y: activeWorld.telemetry.pose.y,
        yawRad: activeWorld.telemetry.pose.yawRad,
      };
      const dist = +Math.max(0.5, Math.hypot(wx - home.x, wy - home.y)).toFixed(2);
      const yaw = Math.atan2(wy - home.y, wx - home.x);
      setPickEntryMode(false);
      setPreflightState((prev) => ({
        ...prev,
        homeLocked: true,
        homePose: home,
        entryConfirmed: true,
        entryForwardM: Math.min(2.0, Math.max(1.0, dist)),
        entryWaypoint: { x: wx, y: wy, yawRad: yaw },
      }));
      if (dataSource === 'LIVE') {
        bridgeClientRef.current?.sendPreflightHomeLock(
          Math.min(2.0, Math.max(1.0, dist)),
          effectivePreflight.takeoffAltM,
          radxaWsUrl
        );
      }
      showToast(`Step 2 Complete: P_entry set at (${wx.toFixed(1)}, ${wy.toFixed(1)})`, 'ok');
    },
    [activeWorld.telemetry.pose, dataSource, effectivePreflight.homePose, effectivePreflight.takeoffAltM, radxaWsUrl, showToast]
  );

  const handleStartMission = useCallback(() => {
    if (!effectivePreflight.homeLocked || !effectivePreflight.entryConfirmed || !effectivePreflight.hflowHealthy) {
      return;
    }
    setPickEntryMode(false);
    setPreflightState((prev) => ({ ...prev, missionState: 'ARM_TAKEOFF' }));
    setSimState((prev) => {
      const res = pushEvent(
        prev.events,
        prev.eventCounter,
        prev.simStartEpochMs,
        prev.telemetry.missionSec,
        'INFO',
        'SAFETY',
        `Start Mission: ARM_TAKEOFF (1.2m) -> ENTER_MAZE (${effectivePreflight.entryForwardM.toFixed(2)}m) -> EXPLORE`
      );
      return {
        ...prev,
        missionState: 'ARM_TAKEOFF',
        homePose: effectivePreflight.homePose,
        entryWaypoint: effectivePreflight.entryWaypoint,
        events: res.events,
        eventCounter: res.counter,
        telemetry: {
          ...prev.telemetry,
          armState: 'ARMED',
          flightMode: 'AUTO',
        },
      };
    });
    if (dataSource === 'SIMULATION') {
      setSimPaused(false);
    } else {
      bridgeClientRef.current?.sendCompanionCommand(
        'START_MISSION',
        {
          entry_forward_m: effectivePreflight.entryForwardM,
          takeoff_alt_m: effectivePreflight.takeoffAltM,
          entry_waypoint: effectivePreflight.entryWaypoint,
        },
        radxaWsUrl
      );
    }
    showToast('Autonomous Flight Started: ARM_TAKEOFF -> ENTER_MAZE -> EXPLORE', 'ok');
  }, [dataSource, effectivePreflight, showToast]);

  const confirmedTargetCount = activeWorld.targets.filter((t) => t.dedupStatus === 'LOGGED').length;
  const pendingTargetCount = activeWorld.targets.length - confirmedTargetCount;
  const newTargetCount = activeWorld.targets.filter((t) => t.dedupStatus === 'NEW').length;

  return (
    <div className="h-screen overflow-hidden flex flex-col bg-[#111214] text-[#e8eaed]">
      {/* 1. Matte-Graphite Top Navigation Bar */}
      <TopStatusBar
        telemetry={activeWorld.telemetry}
        activeTab={workspaceTab}
        confirmedTargetCount={confirmedTargetCount}
        pendingTargetCount={pendingTargetCount}
        newTargetCount={newTargetCount}
        dataSource={dataSource}
        simScenario={simScenario}
        liveBridge={liveBridge}
        manualVioFault={faults.vioDropout || faults.oakdLinkDrop}
        fcDisplayName={fcDisplayName}
        fcProfile={fcProfile}
        onFcProfileChange={(fc) => {
          setFcProfile(fc);
          try {
            localStorage.setItem('roxx-gcs-fc-profile-v1', fc);
          } catch {
            // ignore storage errors
          }
        }}
        batteryProfile={batteryProfile}
        onBatteryProfileChange={(next) => {
          setBatteryProfile(next);
          try {
            localStorage.setItem('roxx-gcs-battery-profile-v1', JSON.stringify(next));
          } catch {
            // ignore storage errors
          }
        }}
        onTabChange={handleWorkspaceTabChange}
        onSafetyAction={setPendingSafety}
        onRestoreVio={() => {
          setFaults((prev) => ({ ...prev, vioDropout: false, oakdLinkDrop: false }));
          showToast('OAK-D Lite VIO tracking restored', 'ok');
        }}
        onDismissBanner={() =>
          setSimState((prev) => ({
            ...prev,
            telemetry: { ...prev.telemetry, alertBannerDismissed: true },
          }))
        }
        onOpenBridgeModal={() => setBridgeModalOpen(true)}
        onConnectNativeLink={(cfg) => void handleConnectNativeLink(cfg)}
        onDisconnectLink={handleDisconnectBridge}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      {/* 2. Top Mission Control & Parameter Strip */}
      <MissionControlStrip
        telemetry={activeWorld.telemetry}
        dataSource={dataSource}
        simPaused={simPaused}
        targetCount={activeWorld.targets.length}
        showCostmap={showCostmap}
        showWaypoints={showWaypoints}
        showFov={showFov}
        onToggleCostmap={() => setShowCostmap((v) => !v)}
        onToggleWaypoints={() => setShowWaypoints((v) => !v)}
        onToggleFov={() => setShowFov((v) => !v)}
        onModeChange={handleModeChange}
        onSafetyAction={setPendingSafety}
        onToggleSimPause={() => setSimPaused((v) => !v)}
        onResetMission={handleResetMission}
        onExportJson={handleExportJson}
        onExportCsv={handleExportCsv}
        onOpenBench={() => {
          setDockTab('SIM');
          setWorkspaceTab('LOGBOOK');
        }}
        isPreflightIdle={effectivePreflight.missionState === 'IDLE' && activeWorld.telemetry.armState !== 'ARMED'}
        onEnterPreflightIdle={handleEnterPreflightIdle}
      />

      {/* 3. Full-Bleed Interactive Stage */}
      <main className="relative flex-1 min-h-0 overflow-hidden">
        {workspaceTab === 'OVERVIEW' && (
          <div className="flex h-full flex-col">
            <div className="relative flex-1 min-h-0 overflow-hidden">
              {/* GPS-Denied (SLAM) / AUTO / GPS Earth (SAT) Mode Switcher */}
              <div className="pointer-events-auto absolute top-3 left-[256px] z-20 inline-flex items-center rounded-lg border border-white/[0.1] bg-[#13151a]/92 p-0.5 shadow-xl backdrop-blur-md text-[10.5px]">
                {(
                  [
                    { id: 'gps-denied', label: 'GPS-DENIED (SLAM)' },
                    { id: 'auto', label: 'AUTO' },
                    { id: 'gps-earth', label: 'GPS EARTH (SAT)' },
                  ] as const
                ).map((opt) => {
                  const selected = navMapSelection === opt.id;
                  const isActiveAutoTarget =
                    navMapSelection === 'auto' &&
                    ((opt.id === 'gps-denied' && activeNavMapMode === 'gps-denied') ||
                      (opt.id === 'gps-earth' && activeNavMapMode === 'gps-earth'));
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setNavMapSelection(opt.id)}
                      className={`px-2.5 py-1 rounded-md font-semibold tracking-tight transition-colors ${
                        selected
                          ? opt.id === 'gps-earth'
                            ? 'bg-sky-500/25 text-sky-200 border border-sky-500/45'
                            : opt.id === 'gps-denied'
                              ? 'bg-[#e59a6e] text-[#17191d]'
                              : 'bg-white/[0.14] text-white'
                          : isActiveAutoTarget
                            ? 'text-emerald-300'
                            : 'text-[#8c929c] hover:text-zinc-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {activeNavMapMode === 'gps-denied' ? (
                <SlamMapCanvas
                  telemetry={activeWorld.telemetry}
                  trajectory={activeWorld.trajectory}
                  waypoints={activeWorld.waypoints}
                  targets={activeWorld.targets}
                  discoveredGrid={activeWorld.discoveredGrid}
                  costmapGrid={activeWorld.costmapGrid}
                  plannedPath={activeWorld.plannedPath}
                  scanRays={activeWorld.scanRays}
                  viewMode={mapView}
                  selectedTargetId={selectedTargetId}
                  showCostmap={showCostmap}
                  showWaypoints={showWaypoints}
                  showFov={showFov}
                  preflightHomePose={effectivePreflight.homePose}
                  preflightEntryWaypoint={effectivePreflight.entryWaypoint}
                  preflightHomeLocked={effectivePreflight.homeLocked}
                  pickEntryMode={pickEntryMode}
                  onPickEntryPoint={handlePickEntryPoint}
                  onViewModeChange={setMapView}
                  onSelectTarget={setSelectedTargetId}
                  onAcknowledgeTarget={handleAcknowledgeTarget}
                  onSetGuidedGoal={handleSetGuidedGoal}
                />
              ) : (
                <GpsEarthMap
                  telemetry={activeWorld.telemetry}
                  globalPose={effectiveGlobalPose}
                  lastKnownGlobalPose={lastKnownGlobalPose}
                  homePosition={effectiveHomePosition}
                  globalTrail={globalTrail}
                  simGpsActive={simGpsActive}
                  onToggleSimGps={() => setSimGpsActive((v) => !v)}
                  onSwitchToSlam={() => setNavMapSelection('gps-denied')}
                  onSendGuidedGlobalWaypoint={handleSendGuidedGlobalWaypoint}
                />
              )}

              {/* Floating Left HUD Column: Altitude + Live OAK-D Camera + Stacked Telemetry */}
              <div className="pointer-events-none absolute top-3 left-3 bottom-3 z-10 flex flex-col justify-between overflow-y-auto">
                <VisionPanel
                  telemetry={activeWorld.telemetry}
                  targets={activeWorld.targets}
                  feedMode={visionFeed}
                  onFeedModeChange={setVisionFeed}
                  dataSource={dataSource}
                  liveConnected={liveBridge.status === 'CONNECTED'}
                  streamUrl={cameraStreamUrl}
                  liveDetections={liveDetections}
                />
              </div>

              {/* Floating Preflight Checks & Home Lock Card beside Camera Feed */}
              <div className="pointer-events-none absolute top-12 left-[256px] z-10">
                <PreflightCard
                  telemetry={activeWorld.telemetry}
                  preflight={effectivePreflight}
                  pickEntryMode={pickEntryMode}
                  onConfirmHomeLock={handleConfirmHomeLock}
                  onEntryForwardChange={handleEntryForwardChange}
                  onConfirmEntryPoint={handleConfirmEntryPoint}
                  onTogglePickEntryMode={() => setPickEntryMode((v) => !v)}
                  onStartMission={handleStartMission}
                />
              </div>

              {/* Floating Bottom-Center Toggle for Collapsible Radxa SSH Drawer */}
              <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-10 hidden md:block">
                <TerminalDrawerToggle
                  open={terminalDrawerOpen}
                  onClick={() => setTerminalDrawerOpen((v) => !v)}
                />
              </div>

              {/* Floating Bottom-Right HUD: Speed & Altitude Graph + Coordinate Footer */}
              <div className="pointer-events-none hidden sm:block absolute bottom-3 right-3 z-10">
                <SpeedAltitudeGraph
                  samples={telemetryHistory}
                  x={activeWorld.telemetry.pose.x}
                  y={activeWorld.telemetry.pose.y}
                  z={activeWorld.telemetry.pose.z}
                  navLabel={
                    activeWorld.telemetry.navSource === 'FLOW_TOF_FALLBACK'
                      ? 'EKF3 Flow + ToF'
                      : 'EKF3 OAK-D VIO'
                  }
                />
              </div>
            </div>

            {terminalDrawerOpen && (
              <div className="h-[290px] shrink-0 border-t border-white/[0.08] bg-[#0b0e14] p-2 z-20">
                <RadxaTerminalPanel
                  dataSource={dataSource}
                  compact
                  onCloseDrawer={() => setTerminalDrawerOpen(false)}
                />
              </div>
            )}
          </div>
        )}

        {workspaceTab === 'DIAGNOSTICS' && (
          <div className="h-full p-3 bg-[#121316]">
            <DiagnosticsPanel telemetry={activeWorld.telemetry} />
          </div>
        )}

        {workspaceTab === 'PARAMETERS' && (
          <div className="h-full p-3 bg-[#0b0e14]">
            <ParametersPanel
              dataSource={dataSource}
              liveConnected={liveBridge.status === 'CONNECTED'}
              onLogEvent={(severity, message) => {
                setSimState((prev) => {
                  const res = pushEvent(
                    prev.events,
                    prev.eventCounter,
                    prev.simStartEpochMs,
                    prev.telemetry.missionSec,
                    severity,
                    'MAVLINK',
                    message
                  );
                  return { ...prev, events: res.events, eventCounter: res.counter };
                });
              }}
              onToast={showToast}
            />
          </div>
        )}

        {workspaceTab === 'TERMINAL' && (
          <div className="h-full p-3 bg-[#0b0e14]">
            <RadxaTerminalPanel dataSource={dataSource} />
          </div>
        )}

        {(workspaceTab === 'TARGETS' || workspaceTab === 'LOGBOOK') && (
          <div className="h-full p-3 bg-[#121316]">
            <BottomDock
              activeTab={dockTab}
              collapsed={false}
              targets={activeWorld.targets}
              events={activeWorld.events}
              selectedTargetId={selectedTargetId}
              dataSource={dataSource}
              simPaused={simPaused}
              replaySec={replaySec}
              replayPlaying={replayPlaying}
              replaySpeed={replaySpeed}
              faults={faults}
              liveBridge={liveBridge}
              onTabChange={(t) => {
                setDockTab(t);
                setWorkspaceTab(t === 'TARGETS' ? 'TARGETS' : 'LOGBOOK');
              }}
              onToggleCollapse={() => setWorkspaceTab('OVERVIEW')}
              onSelectTarget={(id) => {
                setSelectedTargetId(id);
                setWorkspaceTab('OVERVIEW');
              }}
              onAcknowledgeTarget={handleAcknowledgeTarget}
              onExportJson={handleExportJson}
              onExportCsv={handleExportCsv}
              onDataSourceChange={handleDataSourceChange}
              onToggleSimPause={() => setSimPaused((v) => !v)}
              onReplaySeek={(sec) => {
                setReplaySec(sec);
                setReplayPlaying(false);
              }}
              onToggleReplayPlay={() => setReplayPlaying((v) => !v)}
              onReplaySpeedChange={setReplaySpeed}
              onToggleFault={handleToggleFault}
              onSpawnTarget={handleSpawnTarget}
              onSimulateDedup={handleSimulateDedup}
              onTriggerLoopClosure={handleTriggerLoopClosure}
              onResetMission={handleResetMission}
              onOpenBridgeModal={() => setBridgeModalOpen(true)}
            />
          </div>
        )}
      </main>

      {/* Modals */}
      <SafetyConfirmModal
        action={pendingSafety}
        telemetry={activeWorld.telemetry}
        onConfirm={handleConfirmSafety}
        onCancel={() => setPendingSafety(null)}
      />
      <BridgeConfigModal
        open={bridgeModalOpen}
        config={liveBridge}
        onClose={() => setBridgeModalOpen(false)}
        onConnect={handleConnectBridge}
        onDisconnect={handleDisconnectBridge}
        onUseSim={() => handleDataSourceChange('SIMULATION')}
      />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {/* Transient Operator Feedback Toast */}
      {toast && (
        <div
          key={toast.id}
          role="status"
          className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-40 rounded-lg px-3.5 py-2 border text-[11.5px] font-medium shadow-2xl pointer-events-none ${
            toast.tone === 'crit'
              ? 'bg-[#2a1416] border-red-500/70 text-red-100'
              : toast.tone === 'warn'
                ? 'bg-[#261d12] border-[#e59a6e]/70 text-amber-100'
                : toast.tone === 'ok'
                  ? 'bg-[#13251e] border-emerald-500/55 text-emerald-100'
                  : 'bg-[#1d2026] border-white/15 text-[#e8eaed]'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}

export default App;
