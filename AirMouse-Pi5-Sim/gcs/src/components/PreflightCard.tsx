import React from 'react';
import { CheckCircle2, Crosshair, MapPin, Play, Route, ShieldCheck } from 'lucide-react';
import type { PreflightHomeLockState, TelemetrySnapshot } from '../types/gcs';

interface PreflightCardProps {
  telemetry: TelemetrySnapshot;
  preflight: PreflightHomeLockState;
  pickEntryMode: boolean;
  onConfirmHomeLock: () => void;
  onEntryForwardChange: (meters: number) => void;
  onConfirmEntryPoint: () => void;
  onTogglePickEntryMode: () => void;
  onStartMission: () => void;
}

export const PreflightCard: React.FC<PreflightCardProps> = ({
  telemetry,
  preflight,
  pickEntryMode,
  onConfirmHomeLock,
  onEntryForwardChange,
  onConfirmEntryPoint,
  onTogglePickEntryMode,
  onStartMission,
}) => {
  if (preflight.missionState !== 'IDLE' || telemetry.armState === 'ARMED') {
    return null;
  }

  const canStartMission = preflight.homeLocked && preflight.entryConfirmed && preflight.hflowHealthy;
  const flowQ = telemetry.perception.opticalFlow.quality;
  const tofValid = telemetry.perception.downwardTof.valid;

  return (
    <div className="pointer-events-auto w-[264px] gcs-hud-card rounded-xl p-2.5 flex flex-col gap-2 select-none">
      {/* Header */}
      <div className="flex items-center justify-between pb-1.5 border-b border-white/[0.06]">
        <div className="flex items-center gap-2">
          <div className="h-7 w-7 rounded-lg bg-[#24272d] flex items-center justify-center text-[#e59a6e]">
            <ShieldCheck className="h-3.5 w-3.5" />
          </div>
          <div className="leading-tight">
            <div className="text-[11.5px] font-semibold text-[#f1f3f5]">Preflight Checks</div>
            <div className="text-[9.5px] text-[#8c929c]">Launch Sequence · IDLE</div>
          </div>
        </div>
        <span className="rounded bg-amber-500/15 border border-amber-500/35 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-300">
          DISARMED
        </span>
      </div>

      {/* Sensor & Lock Status Rows */}
      <div className="space-y-1.5 text-[10.5px]">
        <div className="flex items-center justify-between rounded-lg bg-[#121316]/90 border border-white/[0.06] px-2 py-1.5">
          <span className="text-[#8c929c]">Holybro H-Flow</span>
          <span
            className={`font-mono font-semibold ${
              preflight.hflowHealthy ? 'text-emerald-300' : 'text-red-300'
            }`}
          >
            {preflight.hflowHealthy ? `Q:${flowQ} · ToF ${tofValid ? 'OK' : 'ERR'}` : `ERR (Q:${flowQ})`}
          </span>
        </div>

        <div className="flex items-center justify-between rounded-lg bg-[#121316]/90 border border-white/[0.06] px-2 py-1.5">
          <span className="text-[#8c929c]">Home (P_home)</span>
          <span
            className={`font-mono font-semibold ${
              preflight.homeLocked ? 'text-emerald-300' : 'text-zinc-400'
            }`}
          >
            {preflight.homeLocked && preflight.homePose
              ? `${preflight.homePose.x.toFixed(1)}, ${preflight.homePose.y.toFixed(1)} · ${((preflight.homePose.yawRad * 180) / Math.PI).toFixed(0)}°`
              : 'UNLOCKED'}
          </span>
        </div>
      </div>

      {/* Step 1: Lock Home */}
      <button
        type="button"
        onClick={onConfirmHomeLock}
        className={`w-full flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
          preflight.homeLocked
            ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
            : 'border-amber-500/45 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200'
        }`}
      >
        <span className="inline-flex items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5" />
          <span>{preflight.homeLocked ? '1. Home Position Locked' : '1. Lock Home Position'}</span>
        </span>
        {preflight.homeLocked && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
      </button>

      {/* Step 2: Set Maze Entry Point (P_entry) */}
      <div className="rounded-lg border border-white/[0.07] bg-[#121316]/90 p-2 space-y-2">
        <div className="flex items-center justify-between text-[10.5px]">
          <span className="inline-flex items-center gap-1 text-[#c2c7d0] font-medium">
            <Route className="h-3 w-3 text-[#8fa8e8]" />
            <span>2. Entry Point (P_entry)</span>
          </span>
          <span className="font-mono text-[10px] text-[#8c929c]">
            Alt {preflight.takeoffAltM.toFixed(1)}m
          </span>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="range"
            min={1.0}
            max={2.0}
            step={0.25}
            value={preflight.entryForwardM}
            onChange={(e) => onEntryForwardChange(Number(e.target.value))}
            className="flex-1 accent-[#e59a6e] cursor-pointer"
            aria-label="Preflight Maze Entry Distance"
          />
          <span className="font-mono text-[11px] font-semibold text-[#f1f3f5] tabular-nums w-11 text-right">
            {preflight.entryForwardM.toFixed(2)}m
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={!preflight.homeLocked}
            onClick={onTogglePickEntryMode}
            className={`inline-flex items-center justify-center gap-1 rounded-md border py-1 text-[10.5px] font-medium transition-colors ${
              !preflight.homeLocked
                ? 'border-white/[0.05] text-zinc-600 cursor-not-allowed'
                : pickEntryMode
                  ? 'border-amber-500/60 bg-amber-500/20 text-amber-200'
                  : 'border-white/[0.1] bg-[#1b1d22] text-zinc-300 hover:text-white'
            }`}
          >
            <Crosshair className="h-3 w-3" />
            <span>{pickEntryMode ? 'Click Map...' : 'Pick on Map'}</span>
          </button>

          <button
            type="button"
            disabled={!preflight.homeLocked}
            onClick={onConfirmEntryPoint}
            className={`rounded-md border py-1 text-[10.5px] font-semibold transition-colors ${
              !preflight.homeLocked
                ? 'border-white/[0.05] text-zinc-600 cursor-not-allowed'
                : preflight.entryConfirmed
                  ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
                  : 'border-sky-500/45 bg-sky-500/15 hover:bg-sky-500/25 text-sky-200'
            }`}
          >
            {preflight.entryConfirmed ? 'Entry Locked' : 'Confirm Entry'}
          </button>
        </div>

        {preflight.entryWaypoint && (
          <div className="text-[9.5px] font-mono text-[#8c929c] flex justify-between pt-0.5">
            <span>Target Gate:</span>
            <span className={preflight.entryConfirmed ? 'text-emerald-300' : 'text-amber-300'}>
              ({preflight.entryWaypoint.x.toFixed(2)}, {preflight.entryWaypoint.y.toFixed(2)})
            </span>
          </div>
        )}
      </div>

      {/* Step 3: Start Autonomous Flight */}
      <button
        type="button"
        disabled={!canStartMission}
        onClick={onStartMission}
        title={
          canStartMission
            ? 'Arm & Execute ARM_TAKEOFF -> ENTER_MAZE -> EXPLORE'
            : 'Complete Step 1 (Lock Home) and Step 2 (Confirm Entry) with healthy H-Flow'
        }
        className={`w-full inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-[11.5px] font-semibold transition-colors ${
          canStartMission
            ? 'bg-emerald-500 hover:bg-emerald-400 text-[#07130d] cursor-pointer shadow-lg shadow-emerald-500/20'
            : 'bg-[#22252b] text-[#6d737e] border border-white/[0.06] cursor-not-allowed'
        }`}
      >
        <Play className="h-3.5 w-3.5 fill-current" />
        <span>3. Start Autonomous Flight</span>
      </button>
    </div>
  );
};
