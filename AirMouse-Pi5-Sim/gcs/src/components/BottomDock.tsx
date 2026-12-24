import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CopyCheck,
  Crosshair,
  Download,
  EyeOff,
  FileJson,
  Flame,
  FlaskConical,
  GitCommitHorizontal,
  Pause,
  Play,
  Plug,
  RotateCcw,
  ScrollText,
  UserPlus,
  Users,
  Zap,
} from 'lucide-react';
import { REPLAY_DURATION_SEC, REPLAY_MARKERS, formatMissionTime } from '../data/arena';
import type {
  DataSourceMode,
  DetectedTarget,
  EventSeverity,
  FaultInjectionState,
  LiveBridgeConfig,
  MissionEvent,
} from '../types/gcs';

export type DockTab = 'TARGETS' | 'LOG' | 'SIM';

interface BottomDockProps {
  activeTab: DockTab;
  collapsed: boolean;
  targets: DetectedTarget[];
  events: MissionEvent[];
  selectedTargetId: string | null;
  dataSource: DataSourceMode;
  simPaused: boolean;
  replaySec: number;
  replayPlaying: boolean;
  replaySpeed: number;
  faults: FaultInjectionState;
  liveBridge: LiveBridgeConfig;
  onTabChange: (tab: DockTab) => void;
  onToggleCollapse: () => void;
  onSelectTarget: (id: string) => void;
  onAcknowledgeTarget: (id: string) => void;
  onExportJson: () => void;
  onExportCsv: () => void;
  onDataSourceChange: (mode: DataSourceMode) => void;
  onToggleSimPause: () => void;
  onReplaySeek: (sec: number) => void;
  onToggleReplayPlay: () => void;
  onReplaySpeedChange: (speed: number) => void;
  onToggleFault: (key: keyof FaultInjectionState) => void;
  onSpawnTarget: () => void;
  onSimulateDedup: () => void;
  onTriggerLoopClosure: () => void;
  onResetMission: () => void;
  onOpenBridgeModal: () => void;
}

type LogFilter = 'ALL' | 'WARN' | 'DETECT' | 'NAV';

function severityBadge(sev: EventSeverity) {
  switch (sev) {
    case 'CRIT':
      return 'text-red-300 bg-red-500/20 border-red-500/50';
    case 'WARN':
      return 'text-amber-300 bg-amber-500/18 border-amber-500/45';
    case 'DETECT':
      return 'text-rose-200 bg-rose-500/18 border-rose-500/45';
    case 'NAV':
      return 'text-cyan-300 bg-cyan-500/12 border-cyan-500/35';
    default:
      return 'text-slate-300 bg-slate-700/35 border-slate-600/40';
  }
}

export const BottomDock: React.FC<BottomDockProps> = ({
  activeTab,
  collapsed,
  targets,
  events,
  selectedTargetId,
  dataSource,
  simPaused,
  replaySec,
  replayPlaying,
  replaySpeed,
  faults,
  liveBridge,
  onTabChange,
  onToggleCollapse,
  onSelectTarget,
  onAcknowledgeTarget,
  onExportJson,
  onExportCsv,
  onDataSourceChange,
  onToggleSimPause,
  onReplaySeek,
  onToggleReplayPlay,
  onReplaySpeedChange,
  onToggleFault,
  onSpawnTarget,
  onSimulateDedup,
  onTriggerLoopClosure,
  onResetMission,
  onOpenBridgeModal,
}) => {
  const [logFilter, setLogFilter] = useState<LogFilter>('ALL');

  const newTargetCount = targets.filter((t) => t.dedupStatus === 'NEW').length;
  const activeFaultCount = Object.values(faults).filter(Boolean).length;

  const filteredEvents = events.filter((e) => {
    if (logFilter === 'ALL') return true;
    if (logFilter === 'WARN') return e.severity === 'WARN' || e.severity === 'CRIT';
    return e.severity === logFilter;
  });

  const handleTabClick = (tab: DockTab) => {
    if (collapsed) onToggleCollapse();
    onTabChange(tab);
  };

  return (
    <section
      aria-label="Mission Registry, Event Log, and Simulation Controls"
      className="gcs-panel rounded-xl flex flex-col overflow-hidden h-full"
    >
      {/* Dock Header Bar */}
      <div className="bg-[#1b1d21] border-b border-white/[0.07] px-3 flex items-center justify-between gap-2 h-[42px] shrink-0">
        <div className="flex items-center gap-1.5 h-full overflow-x-auto">
          <button
            type="button"
            onClick={() => handleTabClick('TARGETS')}
            className={`h-full px-3 inline-flex items-center gap-1.5 text-[12px] font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'TARGETS'
                ? 'border-[#8fa8e8] text-white'
                : 'border-transparent text-[#8c929c] hover:text-white'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>Targets</span>
            <span className="px-1.5 py-0.2 rounded-full bg-white/[0.08] text-[#e8eaed] text-[10.5px] tabular-nums">
              {targets.length}
            </span>
            {newTargetCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-red-500/20 border border-red-500/45 text-red-300 text-[10px] tabular-nums animate-gcs-pulse">
                {newTargetCount} new
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => handleTabClick('LOG')}
            className={`h-full px-3 inline-flex items-center gap-1.5 text-[12px] font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'LOG'
                ? 'border-[#8fa8e8] text-white'
                : 'border-transparent text-[#8c929c] hover:text-white'
            }`}
          >
            <ScrollText className="h-3.5 w-3.5" />
            <span>Mission Log</span>
            <span className="text-[11px] text-[#7a808a] tabular-nums">({events.length})</span>
          </button>

          <button
            type="button"
            onClick={() => handleTabClick('SIM')}
            className={`h-full px-3 inline-flex items-center gap-1.5 text-[12px] font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'SIM'
                ? 'border-[#8fa8e8] text-white'
                : 'border-transparent text-[#8c929c] hover:text-white'
            }`}
          >
            <FlaskConical className="h-3.5 w-3.5" />
            <span>Sim / Replay / Bench</span>
            {activeFaultCount > 0 && (
              <span className="px-1.5 rounded-full bg-[#e59a6e]/20 border border-[#e59a6e]/45 text-[#e59a6e] text-[10px] tabular-nums">
                {activeFaultCount} fault
              </span>
            )}
          </button>
        </div>

        {/* Right Quick Controls */}
        <div className="flex items-center gap-1.5 shrink-0 text-[11px]">
          {dataSource === 'SIMULATION' && (
            <button
              type="button"
              onClick={onToggleSimPause}
              title={simPaused ? 'Resume live simulation' : 'Freeze live simulation'}
              className={`hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                simPaused
                  ? 'border-emerald-500/45 bg-emerald-500/12 text-emerald-300'
                  : 'border-white/[0.08] bg-[#24272d] text-[#d5d8de] hover:text-white'
              }`}
            >
              {simPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
              <span>{simPaused ? 'Resume' : 'Pause'}</span>
            </button>
          )}

          {dataSource === 'SIMULATION' && (
            <button
              type="button"
              onClick={() => onToggleFault('vioDropout')}
              title="Quick fault test: Toggle VIO Dropout → Optical Flow + ToF fallback (Shortcut: D)"
              className={`hidden md:inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                faults.vioDropout
                  ? 'border-[#e59a6e] bg-[#e59a6e]/20 text-[#f3b692]'
                  : 'border-white/[0.08] bg-[#24272d] text-[#d5d8de] hover:text-white'
              }`}
            >
              <AlertTriangle className="h-3 w-3 text-[#e59a6e]" />
              <span>{faults.vioDropout ? 'Restore VIO' : 'Test VIO Drop'}</span>
            </button>
          )}

          <div className="hidden sm:block h-4 w-px bg-white/[0.08]" />

          <button
            type="button"
            onClick={onExportJson}
            title="Download full JSON mission snapshot"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-white/[0.08] bg-[#24272d] hover:bg-[#2d3139] text-[#e8eaed] text-[11px] font-medium transition-colors"
          >
            <FileJson className="h-3 w-3 text-[#8fa8e8]" />
            <span>JSON</span>
          </button>
          <button
            type="button"
            onClick={onExportCsv}
            title="Download CSV target coordinates and timeline"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#e59a6e] hover:bg-[#eba880] text-[#17191d] text-[11px] font-semibold transition-colors"
          >
            <Download className="h-3 w-3" />
            <span>CSV</span>
          </button>

          <button
            type="button"
            onClick={onToggleCollapse}
            title="Return to map overview"
            className="h-7 w-7 rounded-md border border-white/[0.08] bg-[#24272d] text-[#9ba1ab] hover:text-white flex items-center justify-center transition-colors"
            aria-label="Close drawer"
          >
            {collapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Dock Body */}
      {!collapsed && (
        <div className="flex-1 min-h-0 overflow-hidden bg-[#16181b]">
          {activeTab === 'TARGETS' && (
            <div className="h-full overflow-auto">
              {targets.length === 0 ? (
                <div className="h-full flex items-center justify-center font-mono text-[11px] text-slate-500 gap-2">
                  <span>No targets localized yet — autonomous YOLOv8n-SAR + stereo depth sweep active.</span>
                  {dataSource === 'SIMULATION' && (
                    <button
                      type="button"
                      onClick={onSpawnTarget}
                      className="px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/45 text-cyan-200 text-[10px]"
                    >
                      Simulate Detection
                    </button>
                  )}
                </div>
              ) : (
                <table className="w-full text-left font-mono text-[10.5px] tabular-nums border-collapse">
                  <thead className="sticky top-0 bg-[#0b1119] border-b border-[#1b2738] text-[9px] uppercase tracking-wider text-slate-500 z-10">
                    <tr>
                      <th className="px-3 py-1.5">ID</th>
                      <th className="px-2 py-1.5">Status / Dedup</th>
                      <th className="px-2 py-1.5">Class / Posture</th>
                      <th className="px-2 py-1.5">3D Coords (X, Y, Z) m</th>
                      <th className="px-2 py-1.5">Conf</th>
                      <th className="px-2 py-1.5">Sightings</th>
                      <th className="px-2 py-1.5 hidden md:table-cell">Sector</th>
                      <th className="px-2 py-1.5 hidden sm:table-cell">First Seen</th>
                      <th className="px-3 py-1.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#141d2a]">
                    {targets.map((t) => {
                      const isSel = t.id === selectedTargetId;
                      return (
                        <tr
                          key={t.id}
                          onClick={() => onSelectTarget(t.id)}
                          className={`cursor-pointer transition-colors ${
                            isSel
                              ? 'bg-cyan-500/12'
                              : t.dedupStatus === 'NEW'
                                ? 'bg-red-950/15 hover:bg-red-950/28'
                                : 'hover:bg-[#101824]'
                          }`}
                        >
                          <td className="px-3 py-1.5 font-bold text-slate-100 whitespace-nowrap">
                            {t.id}
                          </td>
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            {t.dedupStatus === 'NEW' ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/20 border border-red-500/55 text-red-300 text-[9px] font-bold">
                                <span className="h-1.5 w-1.5 rounded-full bg-red-400 animate-gcs-pulse" />
                                NEW TARGET
                              </span>
                            ) : t.dedupStatus === 'LOGGED' ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[9px] font-semibold">
                                <CheckCircle2 className="h-2.5 w-2.5" />
                                LOGGED · DEDUP
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/45 text-amber-300 text-[9px] font-semibold">
                                <CopyCheck className="h-2.5 w-2.5" />
                                MERGED DUP
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1.5 text-slate-300 whitespace-nowrap">
                            {t.label}{' '}
                            <span className="text-slate-500 text-[9.5px]">
                              {t.posture.replace('_', ' ')}
                            </span>
                          </td>
                          <td className="px-2 py-1.5 text-slate-100 whitespace-nowrap">
                            ({t.x.toFixed(2)}, {t.y.toFixed(2)},{' '}
                            <span className="text-cyan-300">{t.z.toFixed(2)}</span>)
                            <span className="text-slate-500 text-[9px] ml-1">±{t.uncertaintyM.toFixed(2)}</span>
                          </td>
                          <td className="px-2 py-1.5 font-semibold text-emerald-300">
                            {Math.round(t.confidence * 100)}%
                          </td>
                          <td className="px-2 py-1.5 text-slate-300 whitespace-nowrap">
                            ×{t.sightings}
                            {t.mergedDuplicates > 0 && (
                              <span className="text-slate-500 text-[9px] ml-1">
                                ({t.mergedDuplicates} dup)
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1.5 text-slate-400 hidden md:table-cell truncate max-w-[170px]">
                            {t.roomLabel}
                          </td>
                          <td className="px-2 py-1.5 text-slate-400 hidden sm:table-cell">
                            T+{formatMissionTime(t.firstSeenSec)}
                          </td>
                          <td
                            className="px-3 py-1.5 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onSelectTarget(t.id)}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#26364c] bg-[#0e1520] hover:border-cyan-500/50 text-slate-300 hover:text-cyan-200 text-[9.5px]"
                              >
                                <Crosshair className="h-2.5 w-2.5" />
                                LOCATE
                              </button>
                              {t.dedupStatus !== 'LOGGED' && (
                                <button
                                  type="button"
                                  onClick={() => onAcknowledgeTarget(t.id)}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-emerald-500/50 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-[9.5px] font-semibold"
                                >
                                  VERIFY
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {activeTab === 'LOG' && (
            <div className="h-full flex flex-col">
              <div className="px-3 py-1 bg-[#0b1017] border-b border-[#172130] flex items-center gap-1.5 font-mono text-[9.5px] shrink-0">
                <span className="text-slate-500 mr-1">FILTER:</span>
                {(['ALL', 'WARN', 'DETECT', 'NAV'] as LogFilter[]).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setLogFilter(f)}
                    className={`px-2 py-0.5 rounded border transition-colors ${
                      logFilter === f
                        ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200 font-semibold'
                        : 'border-[#1e2a3b] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {f === 'WARN' ? 'WARN / CRIT' : f}
                  </button>
                ))}
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto px-3 py-1 divide-y divide-[#121a26] font-mono text-[10px] tabular-nums">
                {filteredEvents.map((e) => (
                  <div key={e.id} className="py-1 flex items-center gap-2">
                    <span className="text-slate-500 shrink-0 w-[48px]">
                      T+{formatMissionTime(e.missionSec)}
                    </span>
                    <span className="text-slate-600 hidden sm:inline shrink-0 w-[56px]">
                      {e.wallTime}
                    </span>
                    <span className={`px-1.5 py-0 rounded border text-[8.5px] font-bold w-[52px] text-center shrink-0 ${severityBadge(e.severity)}`}>
                      {e.severity}
                    </span>
                    <span className="text-cyan-400/80 w-[54px] shrink-0 font-semibold text-[9.5px]">
                      [{e.source}]
                    </span>
                    <span className="text-slate-200 truncate">{e.message}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'SIM' && (
            <div className="h-full overflow-y-auto p-2.5 flex flex-col gap-2.5 font-mono">
              {/* Row 1: Telemetry Data Source Switch + Inline Replay Scrubber or Bridge Status */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="inline-flex rounded bg-[#060a0f] border border-[#1f2c3f] p-0.5 text-[10px] shrink-0">
                  {(['SIMULATION', 'REPLAY', 'LIVE'] as DataSourceMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onDataSourceChange(mode)}
                      className={`px-2.5 py-1 rounded-sm font-bold tracking-wider transition-colors ${
                        dataSource === mode
                          ? mode === 'REPLAY'
                            ? 'bg-violet-500/25 text-violet-200 border border-violet-400/55'
                            : mode === 'LIVE'
                              ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/55'
                              : 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/50'
                          : 'text-slate-400 hover:text-slate-200 border border-transparent'
                      }`}
                    >
                      {mode === 'SIMULATION' ? 'MOCK SIM' : mode === 'REPLAY' ? 'MCAP REPLAY' : 'LIVE WS BRIDGE'}
                    </button>
                  ))}
                </div>

                {dataSource === 'REPLAY' && (
                  <div className="flex-1 min-w-[280px] flex items-center gap-2 gcs-recess rounded px-2.5 py-1">
                    <button
                      type="button"
                      onClick={onToggleReplayPlay}
                      className="h-6 w-6 rounded bg-violet-500/25 hover:bg-violet-500/35 border border-violet-400/60 text-violet-100 flex items-center justify-center shrink-0"
                      aria-label={replayPlaying ? 'Pause replay' : 'Play replay'}
                    >
                      {replayPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                    </button>
                    <span className="text-[10px] tabular-nums text-violet-200 shrink-0 w-[86px]">
                      {formatMissionTime(replaySec)} / {formatMissionTime(REPLAY_DURATION_SEC)}
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={REPLAY_DURATION_SEC}
                      step={0.2}
                      value={replaySec}
                      onChange={(e) => onReplaySeek(Number(e.target.value))}
                      className="gcs-slider flex-1"
                      aria-label="Mission replay timeline"
                    />
                    <div className="flex items-center gap-0.5 shrink-0">
                      {[0.5, 1, 2, 4].map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => onReplaySpeedChange(spd)}
                          className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                            replaySpeed === spd
                              ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-500/50'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {spd}×
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {dataSource === 'LIVE' && (
                  <div className="flex-1 min-w-[260px] flex items-center justify-between gap-2 gcs-recess rounded px-2.5 py-1 text-[10px]">
                    <div className="flex items-center gap-2 truncate">
                      <span
                        className={`h-2 w-2 rounded-full shrink-0 ${
                          liveBridge.status === 'CONNECTED'
                            ? 'bg-emerald-400'
                            : liveBridge.status === 'CONNECTING'
                              ? 'bg-amber-400 animate-gcs-pulse'
                              : 'bg-red-400'
                        }`}
                      />
                      <span className="text-slate-200 truncate">{liveBridge.url}</span>
                      <span className="text-slate-500 tabular-nums">
                        ({liveBridge.status} · {liveBridge.rxHz} msg/s)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenBridgeModal}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/18 border border-cyan-500/45 text-cyan-200 text-[9.5px] font-semibold shrink-0"
                    >
                      <Plug className="h-3 w-3" />
                      CONFIGURE
                    </button>
                  </div>
                )}

                {dataSource === 'SIMULATION' && (
                  <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                    <span>Simulated autonomous loop active · NIDAR Zone-B SAR Bay</span>
                    <button
                      type="button"
                      onClick={onResetMission}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#27374e] bg-[#0d141e] hover:border-cyan-500/50 text-slate-200 text-[9.5px] font-semibold"
                    >
                      <RotateCcw className="h-3 w-3" />
                      RESET SORTIE
                    </button>
                  </div>
                )}
              </div>

              {/* Row 2: Replay Markers when in REPLAY mode, or Fault Injection & Demo Buttons */}
              {dataSource === 'REPLAY' ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[9px] text-slate-500 uppercase mr-1">KEYFRAMES:</span>
                  {REPLAY_MARKERS.map((m) => (
                    <button
                      key={m.sec}
                      type="button"
                      onClick={() => onReplaySeek(m.sec)}
                      className={`px-2 py-1 rounded border text-[9.5px] tabular-nums transition-colors ${
                        m.kind === 'WARN'
                          ? 'border-amber-500/45 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200'
                          : m.kind === 'DETECT'
                            ? 'border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200'
                            : m.kind === 'LOOP'
                              ? 'border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-200'
                              : 'border-[#243449] bg-[#0d141e] hover:border-cyan-500/45 text-slate-300'
                      }`}
                    >
                      <span className="opacity-70 mr-1">{formatMissionTime(m.sec)}</span>
                      {m.label}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5 text-[9.5px]">
                  <span className="text-[9px] text-slate-500 uppercase mr-1">BENCH TRIGGERS:</span>
                  <button
                    type="button"
                    onClick={() => onToggleFault('vioDropout')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded border font-semibold transition-colors ${
                      faults.vioDropout
                        ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                        : 'border-[#25354b] bg-[#0e1520] hover:border-amber-500/55 text-slate-200'
                    }`}
                  >
                    <AlertTriangle className="h-3 w-3 text-amber-400" />
                    {faults.vioDropout ? 'VIO Dropout: ON' : 'Inject VIO Dropout'}
                  </button>
                  <button
                    type="button"
                    onClick={onSpawnTarget}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#25354b] bg-[#0e1520] hover:border-rose-500/55 text-slate-200 font-semibold transition-colors"
                  >
                    <UserPlus className="h-3 w-3 text-rose-400" />
                    Spawn New Target
                  </button>
                  <button
                    type="button"
                    onClick={onSimulateDedup}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#25354b] bg-[#0e1520] hover:border-emerald-500/55 text-slate-200 font-semibold transition-colors"
                  >
                    <CopyCheck className="h-3 w-3 text-emerald-400" />
                    Test Dedup Re-Sight
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleFault('thermalSpike')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded border font-semibold transition-colors ${
                      faults.thermalSpike
                        ? 'border-red-400 bg-red-500/25 text-red-100'
                        : 'border-[#25354b] bg-[#0e1520] hover:border-red-500/55 text-slate-200'
                    }`}
                  >
                    <Flame className="h-3 w-3 text-red-400" />
                    {faults.thermalSpike ? 'Thermal >75°C: ON' : 'Thermal Spike'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleFault('railSag')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded border font-semibold transition-colors ${
                      faults.railSag
                        ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                        : 'border-[#25354b] bg-[#0e1520] hover:border-amber-500/55 text-slate-200'
                    }`}
                  >
                    <Zap className="h-3 w-3 text-amber-300" />
                    {faults.railSag ? 'Rail Sag: ON' : 'Buck Sag / Cell Δ'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleFault('imuVibration')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded border font-semibold transition-colors ${
                      faults.imuVibration
                        ? 'border-red-400 bg-red-500/25 text-red-100'
                        : 'border-[#25354b] bg-[#0e1520] hover:border-red-500/55 text-slate-200'
                    }`}
                  >
                    <Activity className="h-3 w-3 text-orange-400" />
                    {faults.imuVibration ? 'IMU Vib: ON' : 'IMU Vib / Clip'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleFault('oakdLinkDrop')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded border font-semibold transition-colors ${
                      faults.oakdLinkDrop
                        ? 'border-red-400 bg-red-500/25 text-red-100'
                        : 'border-[#25354b] bg-[#0e1520] hover:border-red-500/55 text-slate-200'
                    }`}
                  >
                    <EyeOff className="h-3 w-3 text-red-400" />
                    {faults.oakdLinkDrop ? 'OAK-D Lost: ON' : 'Drop OAK-D USB3'}
                  </button>
                  <button
                    type="button"
                    onClick={onTriggerLoopClosure}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#25354b] bg-[#0e1520] hover:border-cyan-500/55 text-slate-200 font-semibold transition-colors"
                  >
                    <GitCommitHorizontal className="h-3 w-3 text-cyan-400" />
                    Loop Closure
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
