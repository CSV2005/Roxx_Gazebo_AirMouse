import React, { useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Flag,
  Lock,
  MapPin,
  Pause,
  Play,
  Route,
  Settings2,
  SkipForward,
  Unlock,
} from 'lucide-react';
import { formatMissionTime } from '../data/arena';
import type {
  DataSourceMode,
  FlightMode,
  SafetyActionType,
  TelemetrySnapshot,
} from '../types/gcs';

const FLIGHT_MODES: FlightMode[] = ['AUTO', 'GUIDED', 'LOITER', 'POSHOLD', 'ALT_HOLD', 'RTL', 'LAND'];

interface MissionControlStripProps {
  telemetry: TelemetrySnapshot;
  dataSource: DataSourceMode;
  simPaused: boolean;
  targetCount: number;
  showCostmap: boolean;
  showWaypoints: boolean;
  showFov: boolean;
  isPreflightIdle: boolean;
  onToggleCostmap: () => void;
  onToggleWaypoints: () => void;
  onToggleFov: () => void;
  onModeChange: (mode: FlightMode) => void;
  onSafetyAction: (action: SafetyActionType) => void;
  onToggleSimPause: () => void;
  onResetMission: () => void;
  onExportJson: () => void;
  onExportCsv: () => void;
  onOpenBench: () => void;
  onEnterPreflightIdle: () => void;
}

export const MissionControlStrip: React.FC<MissionControlStripProps> = ({
  telemetry,
  dataSource,
  simPaused,
  targetCount,
  showCostmap,
  showWaypoints,
  showFov,
  isPreflightIdle,
  onToggleCostmap,
  onToggleWaypoints,
  onToggleFov,
  onModeChange,
  onSafetyAction,
  onToggleSimPause,
  onResetMission,
  onExportJson,
  onExportCsv,
  onOpenBench,
  onEnterPreflightIdle,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  const { power, perception, compute, fc, pose, armState, flightMode, navSource } = telemetry;
  const isFallback = navSource === 'FLOW_TOF_FALLBACK';

  return (
    <section
      aria-label="Mission Control and Parameters"
      className="bg-[#16171a] border-b border-white/[0.08] shrink-0 select-none"
    >
      {collapsed ? (
        <div className="px-4 py-1.5 flex items-center justify-between text-[11.5px] text-[#9ba1ab]">
          <div className="flex items-center gap-3">
            <span className="font-medium text-[#e8eaed]">{telemetry.missionId}</span>
            <span>T+{formatMissionTime(telemetry.missionSec)}</span>
            <span className="px-2 py-0.5 rounded bg-[#22252b] text-[#d5d8de] text-[10.5px]">
              {flightMode}
            </span>
            <span className={isFallback ? 'text-amber-300' : 'text-emerald-300'}>
              {isFallback ? 'Fallback: Flow + ToF' : 'Primary: OAK-D VIO'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            className="inline-flex items-center gap-1 text-[#9ba1ab] hover:text-white"
          >
            <span>Expand controls</span>
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <div className="flex items-stretch">
          {/* Left Vertical Mini Icon Rail (matching reference photo) */}
          <div className="hidden md:flex flex-col items-center justify-between py-2.5 px-1.5 border-r border-white/[0.06] bg-[#141518]">
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={onToggleWaypoints}
                title="Toggle Waypoints"
                className={`h-7 w-7 rounded-md flex items-center justify-center transition-colors ${
                  showWaypoints ? 'bg-[#25282f] text-white' : 'text-[#7a808a] hover:text-white'
                }`}
              >
                <Route className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onToggleFov}
                title="Toggle OAK-D FOV"
                className={`h-7 w-7 rounded-md flex items-center justify-center transition-colors ${
                  showFov ? 'bg-[#25282f] text-white' : 'text-[#7a808a] hover:text-white'
                }`}
              >
                <MapPin className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onOpenBench}
                title="Open Sim / Replay / Bench Tools"
                className="h-7 w-7 rounded-md flex items-center justify-center text-[#7a808a] hover:text-white transition-colors"
              >
                <Settings2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              title="Collapse mission strip"
              className="h-6 w-6 rounded flex items-center justify-center text-[#7a808a] hover:text-white"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Main Strip Content */}
          <div className="flex-1 px-3.5 py-2.5 flex flex-wrap xl:flex-nowrap items-center justify-between gap-3.5 overflow-x-auto">
            {/* Block 1: Mission Info + LCD Battery Readout + 2x2 Tactile Controls */}
            <div className="flex items-stretch gap-3 bg-[#1c1e22] border border-white/[0.07] rounded-xl p-2.5 shrink-0">
              <div className="flex flex-col justify-between min-w-[116px] pr-2 border-r border-white/[0.06]">
                <div className="flex items-center gap-2">
                  <div className="h-7 w-7 rounded-md bg-[#25282e] flex items-center justify-center text-[#8fa8e8]">
                    <Route className="h-3.5 w-3.5" />
                  </div>
                  <div className="leading-tight">
                    <div className="text-[12px] font-semibold text-[#f1f3f5]">Sortie № 07</div>
                    <div className="text-[10px] text-[#8c929c]">Indoor SAR · Zone-B</div>
                  </div>
                </div>
                <div className="space-y-1 mt-2 text-[11px] tabular-nums">
                  <div className="flex justify-between text-[#c2c7d0]">
                    <span className="text-[#7a808a]">Time</span>
                    <span>{formatMissionTime(telemetry.missionSec)}</span>
                  </div>
                  <div className="flex justify-between text-[#c2c7d0]">
                    <span className="text-[#7a808a]">Nav</span>
                    <span className={isFallback ? 'text-amber-300 font-medium' : 'text-[#8fa8e8]'}>
                      {isFallback ? 'Flow+ToF' : 'OAK-D VIO'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-[#c2c7d0]">
                    <span className="text-[#7a808a]">Targets</span>
                    <span className="inline-flex items-center gap-1">
                      {targetCount}
                      {isFallback && <AlertCircle className="h-3 w-3 text-amber-400" />}
                    </span>
                  </div>
                </div>
              </div>

              {/* Right sub-column: Backlit LCD + 2x2 buttons */}
              <div className="flex flex-col justify-between gap-2 w-[156px]">
                <div
                  className="gcs-lcd rounded-md px-2.5 py-1.5 font-mono text-[11px] font-bold tabular-nums leading-snug"
                  title={`${power.cellCount}S Pack (${power.mahCapacity} mAh) · Temp: ${power.batteryTempC.toFixed(1)}°C`}
                >
                  <div className="flex justify-between gap-2">
                    <span>{power.packVoltage.toFixed(1)} VOLT</span>
                    <span>
                      {power.packVoltage < 5.0
                        ? 'USB / 0V'
                        : `${(power.packVoltage / Math.max(1, power.cellCount)).toFixed(2)}V/cell`}
                    </span>
                  </div>
                  <div className="flex justify-between text-[10px] opacity-85 mt-0.5">
                    <span>{power.mahUsed} / {power.mahCapacity} MAH</span>
                    <span>{power.cellCount}S · {power.batteryTempC.toFixed(0)}°C</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSafetyAction('ARM_TOGGLE')}
                    title={armState === 'ARMED' ? 'Disarm motors' : 'Arm motors'}
                    className={`h-8 rounded-md flex items-center justify-center transition-colors ${
                      armState === 'ARMED'
                        ? 'bg-[#2a2d34] hover:bg-[#343841] text-[#e8eaed]'
                        : 'bg-[#e59a6e] text-[#17191d]'
                    }`}
                  >
                    {armState === 'ARMED' ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onModeChange(flightMode === 'AUTO' ? 'GUIDED' : 'AUTO')}
                    title={`Toggle AUTO / GUIDED (Current: ${flightMode})`}
                    className={`h-8 rounded-md flex items-center justify-center transition-colors ${
                      flightMode === 'GUIDED'
                        ? 'bg-[#e59a6e]/25 border border-[#e59a6e]/60 text-[#f3b692]'
                        : 'bg-[#2a2d34] hover:bg-[#343841] text-[#e8eaed]'
                    }`}
                  >
                    <Flag className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => (dataSource === 'SIMULATION' ? onToggleSimPause() : onSafetyAction('HOLD'))}
                    title={dataSource === 'SIMULATION' ? (simPaused ? 'Resume sim' : 'Pause sim') : 'Hold position'}
                    className="h-8 rounded-md bg-[#8fa8e8] hover:bg-[#9fb5ee] text-[#15181e] flex items-center justify-center transition-colors"
                  >
                    {simPaused ? <Play className="h-3.5 w-3.5 fill-current" /> : <Pause className="h-3.5 w-3.5 fill-current" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onModeChange('RTL')}
                    title="Return to Launch (Home Pad H)"
                    className="h-8 rounded-md bg-[#2a2d34] hover:bg-[#343841] text-[#e8eaed] flex items-center justify-center transition-colors"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Block 2: Structured 3-Column Parameter Grid */}
            <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-x-5 gap-y-1.5 min-w-[460px] text-[11.5px]">
              {/* Col 1 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8c929c]">Flight mode</span>
                  <select
                    aria-label="Flight mode"
                    value={flightMode}
                    onChange={(e) => onModeChange(e.target.value as FlightMode)}
                    className="gcs-field rounded-md px-2.5 py-1 text-[#e8eaed] text-[11.5px] font-medium w-[142px] focus:outline-none focus:border-[#8fa8e8]"
                  >
                    {FLIGHT_MODES.map((m) => (
                      <option key={m} value={m} className="bg-[#181a1d]">
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8c929c]">EKF3 source</span>
                  <div className="gcs-field rounded-md px-2.5 py-1 text-[11.5px] font-medium w-[142px] flex items-center justify-between">
                    <span className={isFallback ? 'text-amber-300' : 'text-[#e8eaed]'}>
                      {isFallback ? 'Flow + ToF' : 'OAK-D VIO'}
                    </span>
                    <span className="text-[10px] text-[#7a808a] tabular-nums">
                      Set {fc.ekfSourceSet}
                    </span>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8c929c]">VIO keypoints</span>
                  <div className="gcs-field rounded-md px-2.5 py-1 text-[#e8eaed] w-[142px] tabular-nums flex justify-between">
                    <span>{perception.featureCount} pts</span>
                    <span className="text-[#8c929c]">{perception.inlierRatioPct}%</span>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8c929c]">Drift / Loops</span>
                  <div className="gcs-field rounded-md px-2.5 py-1 text-[#e8eaed] w-[142px] tabular-nums flex justify-between">
                    <span>{perception.accumulatedDriftM.toFixed(2)} m</span>
                    <span className="text-[#8fa8e8]">#{perception.loopClosures}</span>
                  </div>
                </div>
              </div>

              {/* Col 2 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8c929c]">Altitude AGL</span>
                  <div className="gcs-field rounded-md px-2.5 py-1 text-[#e8eaed] w-[136px] tabular-nums">
                    {pose.z.toFixed(2)} m (ToF)
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8c929c]">Dist. from home</span>
                  <div className="gcs-field rounded-md px-2.5 py-1 text-[#e8eaed] w-[136px] tabular-nums">
                    {telemetry.distFromHomeM.toFixed(2)} m
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8c929c]">Path length</span>
                  <div className="gcs-field rounded-md px-2.5 py-1 text-[#e8eaed] w-[136px] tabular-nums">
                    {telemetry.pathLengthM.toFixed(1)} m
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8c929c]">Flow quality</span>
                  <div className="gcs-field rounded-md px-2.5 py-1 text-[#e8eaed] w-[136px] tabular-nums">
                    {perception.opticalFlow.quality} / 255
                  </div>
                </div>
              </div>

              {/* Col 3 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8c929c]">Dragon Q6A</span>
                  <div className="gcs-field rounded-md px-2.5 py-1 text-[#e8eaed] w-[136px] tabular-nums flex justify-between">
                    <span>CPU {compute.cpuPct}%</span>
                    <span className={compute.thermalThrottling ? 'text-red-400' : 'text-[#8c929c]'}>
                      {compute.socTempC.toFixed(0)}°C
                    </span>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8c929c]">OAK-D VPU</span>
                  <div className="gcs-field rounded-md px-2.5 py-1 text-[#e8eaed] w-[136px] tabular-nums flex justify-between">
                    <span>{perception.fps.toFixed(0)} FPS</span>
                    <span className="text-[#8c929c]">{perception.inferenceMs.toFixed(0)} ms</span>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8c929c]">12V / 5V rails</span>
                  <div className="gcs-field rounded-md px-2.5 py-1 text-[#e8eaed] w-[136px] tabular-nums">
                    {power.radxa12v.voltage.toFixed(1)}V · {power.oakd5v.voltage.toFixed(2)}V
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8c929c]">Waypoints</span>
                  <div className="gcs-field rounded-md px-2.5 py-1 text-[#e8eaed] w-[136px] tabular-nums">
                    WP-{telemetry.activeWaypointId ?? 1} / {telemetry.fc.loopRateHz}Hz
                  </div>
                </div>
              </div>
            </div>

            {/* Block 3: Toggles + Action Buttons (matching Photo 1 & 3 right column) */}
            <div className="flex flex-col justify-between gap-2 shrink-0 w-[166px]">
              <div className="space-y-1.5 text-[11.5px]">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-[#9ba1ab]">Costmap layer</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showCostmap}
                    onClick={onToggleCostmap}
                    className={`w-9 h-5 rounded-full p-0.5 transition-colors ${
                      showCostmap ? 'bg-[#e59a6e]' : 'bg-[#2a2d34]'
                    }`}
                  >
                    <span
                      className={`block h-4 w-4 rounded-full bg-[#16171a] transition-transform ${
                        showCostmap ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-[#9ba1ab]">Show waypoints</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showWaypoints}
                    onClick={onToggleWaypoints}
                    className={`w-9 h-5 rounded-full p-0.5 transition-colors ${
                      showWaypoints ? 'bg-[#e59a6e]' : 'bg-[#2a2d34]'
                    }`}
                  >
                    <span
                      className={`block h-4 w-4 rounded-full bg-[#16171a] transition-transform ${
                        showWaypoints ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </label>
              </div>

              <div className="space-y-1.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={onResetMission}
                    className="rounded-md bg-[#2a2d34] hover:bg-[#353942] text-[#e8eaed] py-1.5 px-2 text-[11px] font-medium transition-colors"
                  >
                    Reset sortie
                  </button>
                  <button
                    type="button"
                    onClick={onEnterPreflightIdle}
                    title="Enter Preflight IDLE (Disarmed) for Home Lock & Maze Entry"
                    className={`rounded-md py-1.5 px-2 text-[11px] font-medium transition-colors ${
                      isPreflightIdle
                        ? 'bg-amber-500/20 border border-amber-500/45 text-amber-200'
                        : 'bg-[#2a2d34] hover:bg-[#353942] text-[#e8eaed]'
                    }`}
                  >
                    Preflight
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={onExportJson}
                    className="rounded-md bg-[#2a2d34] hover:bg-[#353942] text-[#e8eaed] py-1.5 px-2 text-[11px] font-medium transition-colors"
                  >
                    Export JSON
                  </button>
                  <button
                    type="button"
                    onClick={onExportCsv}
                    className="rounded-md bg-[#e59a6e] hover:bg-[#eba880] text-[#17191d] py-1.5 px-2 text-[11px] font-semibold transition-colors"
                  >
                    Save CSV
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
