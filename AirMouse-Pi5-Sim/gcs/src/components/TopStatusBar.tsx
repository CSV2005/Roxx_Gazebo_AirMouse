import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Battery,
  BatteryWarning,
  BookOpen,
  ChevronDown,
  Compass,
  Keyboard,
  OctagonX,
  Pause,
  PlaneLanding,
  Radio,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Terminal,
  Usb,
  Users,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import { isTauriRuntime, listSerialPorts, type SerialPortEntry } from '../engine/liveBridge';
import type {
  BatteryCellOption,
  BatteryProfileConfig,
  DataSourceMode,
  FcProfileOption,
  LiveBridgeConfig,
  RailHealth,
  SafetyActionType,
  SimScenario,
  TelemetrySnapshot,
} from '../types/gcs';

export type WorkspaceTab = 'OVERVIEW' | 'TARGETS' | 'DIAGNOSTICS' | 'LOGBOOK' | 'PARAMETERS' | 'TERMINAL';

interface TopStatusBarProps {
  telemetry: TelemetrySnapshot;
  activeTab: WorkspaceTab;
  confirmedTargetCount: number;
  pendingTargetCount: number;
  newTargetCount: number;
  dataSource: DataSourceMode;
  simScenario: SimScenario;
  liveBridge: LiveBridgeConfig;
  manualVioFault: boolean;
  fcDisplayName: string;
  fcProfile: FcProfileOption;
  onFcProfileChange: (fc: FcProfileOption) => void;
  batteryProfile: BatteryProfileConfig;
  onBatteryProfileChange: (next: BatteryProfileConfig) => void;
  onTabChange: (tab: WorkspaceTab) => void;
  onSafetyAction: (action: SafetyActionType) => void;
  onRestoreVio: () => void;
  onDismissBanner: () => void;
  onOpenBridgeModal: () => void;
  onConnectNativeLink: (config: {
    mode: 'serial' | 'udp' | 'simulation';
    simScenario?: SimScenario;
    port?: string;
    baud?: number;
    udpAddress?: string;
    radxaUrl?: string;
    streamUrl?: string;
  }) => void;
  onDisconnectLink: () => void;
  onOpenShortcuts: () => void;
}

function railColor(health: RailHealth) {
  if (health === 'CRIT') return 'text-red-400';
  if (health === 'WARN') return 'text-amber-300';
  return 'text-[#e8eaed]';
}

export const TopStatusBar: React.FC<TopStatusBarProps> = ({
  telemetry,
  activeTab,
  confirmedTargetCount,
  pendingTargetCount,
  newTargetCount,
  dataSource,
  simScenario,
  liveBridge,
  manualVioFault,
  fcDisplayName,
  fcProfile,
  onFcProfileChange,
  batteryProfile,
  onBatteryProfileChange,
  onTabChange,
  onSafetyAction,
  onRestoreVio,
  onDismissBanner,
  onOpenBridgeModal,
  onConnectNativeLink,
  onDisconnectLink,
  onOpenShortcuts,
}) => {
  const [powerOpen, setPowerOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkMode, setLinkMode] = useState<'simulation' | 'serial' | 'udp'>('simulation');
  const [draftScenario, setDraftScenario] = useState<SimScenario>(simScenario);
  const [serialPorts, setSerialPorts] = useState<SerialPortEntry[]>([]);
  const [selectedPort, setSelectedPort] = useState('');
  const [baud, setBaud] = useState(57600);
  const [udpAddress, setUdpAddress] = useState('udpin:0.0.0.0:14550');
  const [radxaUrl, setRadxaUrl] = useState('ws://192.168.0.10:8765');
  const [streamUrl, setStreamUrl] = useState('http://192.168.0.10:8080/stream?topic=/oak/annotated');

  const powerRef = useRef<HTMLDivElement>(null);
  const linkRef = useRef<HTMLDivElement>(null);

  const refreshPorts = async () => {
    const ports = await listSerialPorts();
    setSerialPorts(ports);
    if (ports.length > 0 && !selectedPort) {
      setSelectedPort(ports[0].portName);
    }
  };

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (powerRef.current && !powerRef.current.contains(e.target as Node)) {
        setPowerOpen(false);
      }
      if (linkRef.current && !linkRef.current.contains(e.target as Node)) {
        setLinkOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const { power, perception, navSource, armState, fc } = telemetry;
  const isFallback = navSource === 'FLOW_TOF_FALLBACK';
  const isDegraded = !isFallback && perception.vioStatus === 'DEGRADED';
  const showNavBanner = isFallback || (isDegraded && !telemetry.alertBannerDismissed);
  const showThermalStrip =
    !showNavBanner && (telemetry.compute.thermalThrottling || telemetry.compute.vpuThrottling);

  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    badgeTitle?: string;
    alert?: boolean;
  }> = [
    { id: 'OVERVIEW', label: 'Overview', icon: <Compass className="h-3.5 w-3.5" /> },
    {
      id: 'TARGETS',
      label: 'Targets',
      icon: <Users className="h-3.5 w-3.5" />,
      badge: confirmedTargetCount,
      badgeTitle: `Confirmed targets: ${confirmedTargetCount} · Pending / Unconfirmed: ${pendingTargetCount}`,
      alert: newTargetCount > 0,
    },
    { id: 'DIAGNOSTICS', label: 'Diagnostics', icon: <Activity className="h-3.5 w-3.5" /> },
    { id: 'LOGBOOK', label: 'Logbook', icon: <BookOpen className="h-3.5 w-3.5" /> },
    { id: 'PARAMETERS', label: 'Parameters', icon: <SlidersHorizontal className="h-3.5 w-3.5" /> },
    { id: 'TERMINAL', label: 'Terminal', icon: <Terminal className="h-3.5 w-3.5" /> },
  ];

  const sourceLabel =
    dataSource === 'LIVE'
      ? liveBridge.status === 'CONNECTED'
        ? 'Live Connected'
        : 'Bridge Offline'
      : dataSource === 'REPLAY'
        ? 'MCAP Replay'
        : simScenario === 'BATTERY_FAILSAFE'
          ? 'Sim · Batt Failsafe'
          : 'Sim · Full Mission';

  return (
    <header className="shrink-0 z-30 select-none">
      {/* Matte Graphite Top Nav */}
      <div className="bg-[#131417] border-b border-white/[0.07] px-3.5 h-[46px] flex items-center justify-between gap-3">
        {/* Left: Brand + Clean Nav Tabs */}
        <div className="flex items-center gap-5 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <div className="h-6 w-6 flex items-center justify-center">
              <svg viewBox="0 0 28 28" className="h-5 w-5" aria-hidden="true">
                <path
                  d="M6 6L22 22M22 6L6 22"
                  stroke="#8fa8e8"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <circle cx="6" cy="6" r="2.7" fill="none" stroke="#a1a6b0" strokeWidth="1.5" />
                <circle cx="22" cy="6" r="2.7" fill="none" stroke="#a1a6b0" strokeWidth="1.5" />
                <circle cx="6" cy="22" r="2.7" fill="none" stroke="#a1a6b0" strokeWidth="1.5" />
                <circle cx="22" cy="22" r="2.7" fill="none" stroke="#a1a6b0" strokeWidth="1.5" />
                <rect x="11.5" y="10" width="5" height="8" rx="1.5" fill="#e8eaed" />
              </svg>
            </div>
            <span className="text-[14px] font-semibold tracking-tight text-[#f1f3f5]">
              ROXX GCS
            </span>
          </div>

          <nav className="flex items-center gap-1" aria-label="Primary sections">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  title={item.badgeTitle}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-medium transition-colors ${
                    active
                      ? 'bg-[#22252b] text-white'
                      : 'text-[#8c929c] hover:text-[#d5d8de] hover:bg-white/[0.04]'
                  }`}
                >
                  <span className={active ? 'text-[#8fa8e8]' : 'opacity-75'}>{item.icon}</span>
                  <span>{item.label}</span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={`ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] tabular-nums font-semibold ${
                        item.alert
                          ? 'bg-red-500/20 text-red-300 border border-red-500/40'
                          : 'bg-white/[0.08] text-[#c2c7d0]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Right: Vehicle Selector + Battery + Link + Safety */}
        <div className="flex items-center gap-3 shrink-0">
          {/* Vehicle & Telemetry Link Selector + Connection Popover */}
          <div className="relative hidden sm:block" ref={linkRef}>
            <button
              type="button"
              onClick={() => {
                const next = !linkOpen;
                setLinkOpen(next);
                if (next && isTauriRuntime()) {
                  void refreshPorts();
                }
              }}
              title="Switch Simulation, Serial (Holybro 433 MHz / USB), or UDP (5 GHz Radxa)"
              className="inline-flex items-center gap-2 rounded-lg bg-[#1d1f24] hover:bg-[#24272d] border border-white/[0.07] px-2.5 py-1 text-left transition-colors"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  armState === 'KILLED'
                    ? 'bg-red-500 animate-gcs-pulse'
                    : isFallback
                      ? 'bg-amber-400 animate-gcs-pulse'
                      : dataSource === 'LIVE' && liveBridge.status !== 'CONNECTED'
                        ? 'bg-amber-400'
                        : 'bg-emerald-400'
                }`}
              />
              <div className="leading-tight">
                <div className="text-[11px] font-medium text-[#e8eaed] max-w-[116px] truncate">
                  {fcDisplayName}
                </div>
                <div className="text-[9.5px] text-[#8c929c]">{sourceLabel}</div>
              </div>
              <ChevronDown className="h-3.5 w-3.5 text-[#7a808a] ml-1" />
            </button>

            {linkOpen && (
              <div className="absolute right-0 mt-2 w-80 rounded-xl bg-[#191b1f] border border-white/[0.1] shadow-2xl p-3.5 z-50 space-y-3 text-[11.5px]">
                <div className="flex items-center justify-between pb-2 border-b border-white/[0.07]">
                  <span className="font-semibold text-[#e8eaed]">MAVLink 2 &amp; Companion Link</span>
                  <button
                    type="button"
                    onClick={() => {
                      setLinkOpen(false);
                      onOpenBridgeModal();
                    }}
                    className="text-[10.5px] text-[#8fa8e8] hover:underline"
                  >
                    Advanced WS
                  </button>
                </div>

                {/* Mode Switch */}
                <div className="grid grid-cols-3 gap-1 bg-[#121316] p-1 rounded-lg border border-white/[0.06] text-[10.5px]">
                  {[
                    { id: 'simulation' as const, label: 'Simulation' },
                    { id: 'serial' as const, label: 'Serial / SiK' },
                    { id: 'udp' as const, label: 'UDP 5 GHz' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setLinkMode(m.id);
                        if (m.id === 'serial' && isTauriRuntime()) void refreshPorts();
                      }}
                      className={`py-1 rounded-md font-medium transition-colors ${
                        linkMode === m.id ? 'bg-[#2a2e36] text-white' : 'text-[#8c929c] hover:text-white'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {linkMode === 'simulation' && (
                  <div className="space-y-1.5">
                    <span className="block text-[10.5px] text-[#8c929c]">
                      Simulation Scenario
                    </span>
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => setDraftScenario('FULL_MISSION')}
                        className={`w-full text-left rounded-lg px-2.5 py-2 border transition-colors ${
                          draftScenario === 'FULL_MISSION'
                            ? 'border-[#8fa8e8]/70 bg-[#8fa8e8]/12 text-white'
                            : 'border-white/[0.07] bg-[#121316] text-[#9ba1ab] hover:text-white'
                        }`}
                      >
                        <div className="font-medium text-[11px]">Full Mission (All 6 Survivors)</div>
                        <div className="text-[9.5px] opacity-75">
                          Locates S1–S6 via Frontier SLAM + returns to Launch Area
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDraftScenario('BATTERY_FAILSAFE')}
                        className={`w-full text-left rounded-lg px-2.5 py-2 border transition-colors ${
                          draftScenario === 'BATTERY_FAILSAFE'
                            ? 'border-amber-400/70 bg-amber-500/12 text-amber-100'
                            : 'border-white/[0.07] bg-[#121316] text-[#9ba1ab] hover:text-white'
                        }`}
                      >
                        <div className="font-medium text-[11px]">Battery Failsafe Demo (~50% RTL)</div>
                        <div className="text-[9.5px] opacity-75">
                          Drains to &le;22% mid-sortie, triggers Low-Batt RTL &amp; lands
                        </div>
                      </button>
                    </div>
                  </div>
                )}

                {linkMode === 'serial' && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[#8c929c] inline-flex items-center gap-1 text-[10.5px]">
                        <Usb className="h-3 w-3" /> USB / Holybro 433 MHz
                      </span>
                      <button
                        type="button"
                        onClick={() => void refreshPorts()}
                        className="text-[10px] text-[#8fa8e8] inline-flex items-center gap-1 hover:underline"
                      >
                        <RefreshCw className="h-2.5 w-2.5" /> Scan
                      </button>
                    </div>
                    <select
                      value={selectedPort}
                      onChange={(e) => setSelectedPort(e.target.value)}
                      className="w-full rounded-md bg-[#121316] border border-white/[0.08] px-2.5 py-1.5 text-[11px] text-[#e8eaed]"
                    >
                      {serialPorts.length === 0 ? (
                        <option value="">No serial ports detected</option>
                      ) : (
                        serialPorts.map((p) => (
                          <option key={p.portName} value={p.portName}>
                            {p.friendlyName} ({p.hardwareHint})
                          </option>
                        ))
                      )}
                    </select>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#8c929c] text-[10.5px]">Baud rate</span>
                      <select
                        value={baud}
                        onChange={(e) => setBaud(Number(e.target.value))}
                        className="rounded-md bg-[#121316] border border-white/[0.08] px-2 py-1 text-[11px] text-[#e8eaed]"
                      >
                        <option value={57600}>57600 (Holybro SiK)</option>
                        <option value={115200}>115200 (USB Strix H7)</option>
                        <option value={921600}>921600 (High-rate UART)</option>
                      </select>
                    </div>
                  </div>
                )}

                {linkMode === 'udp' && (
                  <div className="space-y-1.5">
                    <label className="block text-[10.5px] text-[#8c929c] inline-flex items-center gap-1">
                      <Radio className="h-3 w-3" /> UDP MAVLink Endpoint (5 GHz Router)
                    </label>
                    <input
                      type="text"
                      value={udpAddress}
                      onChange={(e) => setUdpAddress(e.target.value)}
                      className="w-full rounded-md bg-[#121316] border border-white/[0.08] px-2.5 py-1.5 font-mono text-[11px] text-[#e8eaed]"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="block text-[10.5px] text-[#8c929c]">
                    Flight Controller Profile
                  </label>
                  <select
                    value={fcProfile}
                    onChange={(e) => onFcProfileChange(e.target.value as FcProfileOption)}
                    className="w-full rounded-md bg-[#121316] border border-white/[0.08] px-2.5 py-1.5 text-[11px] text-[#e8eaed]"
                  >
                    <option value="AUTO">Auto-Detect (MAVLink / USB)</option>
                    <option value="Pixhawk 6C">Pixhawk 6C (FMUv6C)</option>
                    <option value="Zerodrag Strix H7">Zerodrag Strix H7</option>
                    <option value="Cube Orange+">Cube Orange+ / CubeBlack</option>
                    <option value="Matek H743">Matek H743 / F765</option>
                    <option value="SpeedyBee F405/F7">SpeedyBee F405 / F7</option>
                    <option value="Generic MAVLink">Generic MAVLink FC</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-[10.5px] text-[#8c929c]">
                    Radxa Dragon Q6A Stream (5 GHz WS)
                  </label>
                  <input
                    type="text"
                    value={radxaUrl}
                    onChange={(e) => setRadxaUrl(e.target.value)}
                    placeholder="ws://192.168.0.10:8765"
                    className="w-full rounded-md bg-[#121316] border border-white/[0.08] px-2.5 py-1.5 font-mono text-[11px] text-[#e8eaed]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[10.5px] text-[#8c929c]">
                    OAK-D Lite MJPEG Video URL
                  </label>
                  <input
                    type="text"
                    value={streamUrl}
                    onChange={(e) => setStreamUrl(e.target.value)}
                    placeholder="http://192.168.0.10:8080/stream?topic=/oak/annotated"
                    className="w-full rounded-md bg-[#121316] border border-white/[0.08] px-2.5 py-1.5 font-mono text-[11px] text-[#e8eaed]"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1 border-t border-white/[0.07]">
                  {dataSource === 'LIVE' && liveBridge.status === 'CONNECTED' && (
                    <button
                      type="button"
                      onClick={() => {
                        onDisconnectLink();
                        setLinkOpen(false);
                      }}
                      className="px-2.5 py-1 rounded-md bg-red-500/20 border border-red-500/45 text-red-200 text-[11px] font-medium"
                    >
                      Disconnect
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onConnectNativeLink({
                        mode: linkMode,
                        simScenario: draftScenario,
                        port: selectedPort || undefined,
                        baud,
                        udpAddress,
                        radxaUrl,
                        streamUrl,
                      });
                      setLinkOpen(false);
                    }}
                    className="px-3 py-1 rounded-md bg-[#e59a6e] hover:bg-[#eba880] text-[#17191d] text-[11px] font-semibold"
                  >
                    {linkMode === 'simulation' ? 'Use Simulation' : 'Connect MAVLink 2'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Battery Readout + 6S1P Popover */}
          <div className="relative" ref={powerRef}>
            <button
              type="button"
              onClick={() => setPowerOpen((v) => !v)}
              title="Inspect 6S1P cells and 12V/5V buck rails"
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-white/[0.05] text-[12px] font-medium tabular-nums transition-colors"
            >
              {power.cellWarning !== 'NOMINAL' ? (
                <BatteryWarning className="h-4 w-4 text-amber-400 animate-gcs-pulse" />
              ) : (
                <Battery className="h-4 w-4 text-[#9ba1ab]" />
              )}
              <span className={railColor(power.remainingPct < 20 ? 'CRIT' : power.cellWarning)}>
                {Math.round(power.remainingPct)}%
              </span>
            </button>

            {powerOpen && (
              <div className="absolute right-0 mt-2 w-80 rounded-xl bg-[#191b1f] border border-white/[0.1] shadow-2xl p-3.5 z-50">
                <div className="flex items-center justify-between pb-2 border-b border-white/[0.07]">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#e8eaed]">
                    <Zap className="h-3.5 w-3.5 text-[#e59a6e]" />
                    <span>{power.cellCount}S · {power.mahCapacity} mAh Pack</span>
                  </div>
                  <span className="text-[11px] tabular-nums text-[#9ba1ab]">
                    Δ {power.cellDeltaMv} mV
                  </span>
                </div>

                {/* Battery Cells (3S–12S) & Capacity Config */}
                <div className="grid grid-cols-2 gap-2 my-2 text-[10.5px]">
                  <label className="flex flex-col gap-1">
                    <span className="text-[#8c929c]">Cell Count (3S–12S)</span>
                    <select
                      value={String(batteryProfile.cells)}
                      onChange={(e) => {
                        const v = e.target.value;
                        onBatteryProfileChange({
                          ...batteryProfile,
                          cells: v === 'AUTO' ? 'AUTO' : (Number(v) as BatteryCellOption),
                        });
                      }}
                      className="rounded-md bg-[#121316] border border-white/[0.08] px-2 py-1 text-[#e8eaed] font-mono text-[11px]"
                    >
                      <option value="AUTO">Auto ({power.cellCount}S)</option>
                      <option value="3">3S (11.1V)</option>
                      <option value="4">4S (14.8V)</option>
                      <option value="5">5S (18.5V)</option>
                      <option value="6">6S (22.2V)</option>
                      <option value="7">7S (25.9V)</option>
                      <option value="8">8S (29.6V)</option>
                      <option value="10">10S (37.0V)</option>
                      <option value="12">12S (44.4V)</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[#8c929c]">Capacity (mAh)</span>
                    <select
                      value={String(batteryProfile.capacityMah)}
                      onChange={(e) => {
                        const v = e.target.value;
                        onBatteryProfileChange({
                          ...batteryProfile,
                          capacityMah: v === 'AUTO' ? 'AUTO' : Number(v),
                        });
                      }}
                      className="rounded-md bg-[#121316] border border-white/[0.08] px-2 py-1 text-[#e8eaed] font-mono text-[11px]"
                    >
                      <option value="AUTO">Auto (FC / {power.mahCapacity})</option>
                      <option value="1500">1500 mAh</option>
                      <option value="2200">2200 mAh</option>
                      <option value="3300">3300 mAh</option>
                      <option value="4200">4200 mAh</option>
                      <option value="5000">5000 mAh</option>
                      <option value="6000">6000 mAh</option>
                      <option value="8000">8000 mAh</option>
                      <option value="10000">10000 mAh</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-6 gap-1.5 my-2.5">
                  {power.cells.map((v, i) => {
                    const pct = Math.max(5, Math.min(100, ((v - 3.0) / 1.2) * 100));
                    const health: RailHealth = v < 3.35 ? 'CRIT' : v < 3.55 ? 'WARN' : 'NOMINAL';
                    return (
                      <div key={i} className="gcs-recess rounded-md p-1.5 flex flex-col items-center">
                        <div className="w-full h-10 bg-[#121417] rounded-sm overflow-hidden flex items-end">
                          <div
                            className={`w-full ${
                              health === 'CRIT'
                                ? 'bg-red-500'
                                : health === 'WARN'
                                  ? 'bg-amber-400'
                                  : 'bg-[#8fa8e8]'
                            }`}
                            style={{ height: `${pct}%` }}
                          />
                        </div>
                        <span className="text-[9.5px] font-mono tabular-nums text-[#e8eaed] mt-1">
                          {v.toFixed(2)}
                        </span>
                        <span className="text-[8.5px] text-[#7a808a]">C{i + 1}</span>
                      </div>
                    );
                  })}
                </div>

                <div className="space-y-1.5 pt-2 border-t border-white/[0.07] text-[11px] tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-[#8c929c]">12V/3A Radxa Buck</span>
                    <span className="text-[#e8eaed]">
                      {power.radxa12v.voltage.toFixed(2)}V · {power.radxa12v.current.toFixed(2)}A · {power.radxa12v.tempC}°C
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#8c929c]">5V/3A OAK-D Buck</span>
                    <span className="text-[#e8eaed]">
                      {power.oakd5v.voltage.toFixed(2)}V · {power.oakd5v.powerW.toFixed(1)}W · {power.oakd5v.tempC}°C
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* ELRS Link Quality */}
          <div
            className="hidden md:inline-flex items-center gap-1.5 text-[12px] font-medium tabular-nums text-[#d5d8de]"
            title={`${fc.rcLink.protocol} · ${fc.rcLink.rssiDbm} dBm`}
          >
            <Wifi className="h-3.5 w-3.5 text-[#9ba1ab]" />
            <span>{fc.rcLink.linkQualityPct}%</span>
          </div>

          {/* Compact Safety Controls */}
          <div className="flex items-center gap-1 pl-2.5 border-l border-white/[0.08]">
            <button
              type="button"
              onClick={() => onSafetyAction('HOLD')}
              title="Emergency Hold / Loiter (Space)"
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium bg-[#272a30] hover:bg-[#32363e] text-[#e8eaed] border border-white/[0.08] transition-colors"
            >
              <Pause className="h-3 w-3 text-[#8fa8e8]" />
              <span>Hold</span>
            </button>
            <button
              type="button"
              onClick={() => onSafetyAction('LAND')}
              title="Controlled Vertical Land (L)"
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium bg-[#272a30] hover:bg-[#32363e] text-[#e8eaed] border border-white/[0.08] transition-colors"
            >
              <PlaneLanding className="h-3 w-3 text-[#e59a6e]" />
              <span>Land</span>
            </button>
            <button
              type="button"
              onClick={() => onSafetyAction('KILL')}
              title="Emergency Motor Cutoff (Shift+K)"
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold bg-red-600/90 hover:bg-red-500 text-white transition-colors"
            >
              <OctagonX className="h-3 w-3" />
              <span>Kill</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenShortcuts}
            title="Keyboard shortcuts (?)"
            className="hidden sm:inline-flex items-center justify-center h-7 w-7 rounded-md text-[#8c929c] hover:text-white hover:bg-white/[0.06] transition-colors"
            aria-label="Keyboard shortcuts"
          >
            <Keyboard className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Conditional EKF3 VIO Dropout Banner */}
      {showNavBanner && (
        <div
          role="alert"
          className={`px-4 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 text-[11.5px] ${
            isFallback
              ? 'hazard-stripe-amber bg-[#221a0e] border-amber-500/50 text-amber-100'
              : 'bg-[#1e1a12] border-amber-500/35 text-amber-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 animate-gcs-pulse" />
            <span className="font-semibold text-amber-300 shrink-0">
              {isFallback
                ? `EKF3 Failsafe Active (Set ${fc.ekfSourceSet}: OPTICAL FLOW + ToF):`
                : 'VIO Degradation:'}
            </span>
            <span className="text-amber-100/90 truncate">
              {perception.vioFallbackReason ?? 'OAK-D tracking degraded'} ·{' '}
              <span className="font-mono text-[11px] tabular-nums">
                FEAT {perception.featureCount} · LUX {perception.ambientLux} · FLOW Q{perception.opticalFlow.quality}/255 · TOF {perception.downwardTof.rangeM.toFixed(2)}m
              </span>
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onSafetyAction('HOLD')}
              className="px-2.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/50 text-amber-200 text-[11px] font-medium"
            >
              Hold Hover
            </button>
            {manualVioFault && (
              <button
                type="button"
                onClick={onRestoreVio}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-emerald-200 text-[11px] font-medium"
              >
                <RotateCcw className="h-3 w-3" />
                Restore VIO
              </button>
            )}
            {!isFallback && (
              <button
                type="button"
                onClick={onDismissBanner}
                className="p-0.5 text-amber-300/70 hover:text-amber-100"
                aria-label="Dismiss warning"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Thermal Throttle Strip */}
      {showThermalStrip && (
        <div
          role="alert"
          className="px-4 py-1 border-b hazard-stripe-red bg-[#231214] border-red-500/45 text-red-200 flex items-center gap-2 text-[11px]"
        >
          <AlertTriangle className="h-3.5 w-3.5 text-red-400 animate-gcs-pulse" />
          <span className="font-semibold text-red-300">Thermal Throttling (&gt;75°C):</span>
          <span className="tabular-nums font-mono text-[10.5px]">
            Radxa SoC {telemetry.compute.socTempC}°C · Myriad X {telemetry.compute.vpuTempC}°C · {perception.fps.toFixed(1)} FPS
          </span>
        </div>
      )}
    </header>
  );
};
