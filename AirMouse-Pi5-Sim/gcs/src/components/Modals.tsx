import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  Keyboard,
  Pause,
  PlaneLanding,
  Plug,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { LiveBridgeConfig, SafetyActionType, TelemetrySnapshot } from '../types/gcs';

interface SafetyConfirmModalProps {
  action: SafetyActionType | null;
  telemetry: TelemetrySnapshot;
  onConfirm: (action: SafetyActionType) => void;
  onCancel: () => void;
}

export const SafetyConfirmModal: React.FC<SafetyConfirmModalProps> = ({
  action,
  telemetry,
  onConfirm,
  onCancel,
}) => {
  const [killText, setKillText] = useState('');

  useEffect(() => {
    setKillText('');
  }, [action]);

  useEffect(() => {
    if (!action) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      } else if (e.key === 'Enter' && action !== 'KILL') {
        e.preventDefault();
        onConfirm(action);
      } else if (e.key === 'Enter' && action === 'KILL' && killText.trim().toUpperCase() === 'KILL') {
        e.preventDefault();
        onConfirm('KILL');
      } else if (e.key === ' ' && action === 'HOLD') {
        // Double-tap Space rapidly confirms emergency HOLD hover
        e.preventDefault();
        onConfirm('HOLD');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [action, killText, onCancel, onConfirm]);

  if (!action) return null;

  const isKill = action === 'KILL';
  const isLand = action === 'LAND';
  const isHold = action === 'HOLD';
  const willArm = telemetry.armState !== 'ARMED';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      onClick={onCancel}
    >
      <div
        className={`w-full max-w-md rounded-xl bg-[#181a1d] border shadow-2xl overflow-hidden ${
          isKill
            ? 'border-red-500/75'
            : isLand
              ? 'border-[#e59a6e]/70'
              : isHold
                ? 'border-[#8fa8e8]/70'
                : 'border-white/15'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`px-4 py-3 border-b flex items-center justify-between ${
            isKill
              ? 'hazard-stripe-red bg-[#230b0d] border-red-500/50 text-red-200'
              : isLand
                ? 'bg-[#211408] border-orange-500/45 text-orange-200'
                : isHold
                  ? 'hazard-stripe-amber bg-[#1f1706] border-amber-500/45 text-amber-200'
                  : 'bg-[#0e1724] border-[#213147] text-slate-100'
          }`}
        >
          <div className="flex items-center gap-2 font-mono text-[12px] font-bold tracking-wider uppercase">
            {isKill && <AlertOctagon className="h-4 w-4 text-red-400" />}
            {isLand && <PlaneLanding className="h-4 w-4 text-orange-400" />}
            {isHold && <Pause className="h-4 w-4 text-amber-400" />}
            {action === 'ARM_TOGGLE' &&
              (willArm ? (
                <ShieldAlert className="h-4 w-4 text-amber-400" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
              ))}
            <span>
              {isKill
                ? 'Emergency Motor Cutoff (KILL)'
                : isLand
                  ? 'Confirm Vertical Landing'
                  : isHold
                    ? 'Confirm Emergency Hold'
                    : willArm
                      ? 'Confirm Arm Motors'
                      : 'Confirm Disarm Motors'}
            </span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-slate-400 hover:text-white p-0.5"
            aria-label="Cancel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3 text-[12.5px] text-slate-300">
          {isKill && (
            <>
              <p className="text-red-200 leading-relaxed">
                Transmits ArduPilot force-disarm{' '}
                <code className="font-mono text-[11px] bg-red-950/70 px-1 py-0.5 rounded">
                  MAV_CMD_COMPONENT_ARM_DISARM (param1=0, param2=21196)
                </code>{' '}
                alongside{' '}
                <code className="font-mono text-[11px] bg-red-950/70 px-1 py-0.5 rounded">
                  MAV_CMD_DO_FLIGHTTERMINATION
                </code>{' '}
                to Zerodrag Strix H7 and immediately cuts all four ESC outputs.{' '}
                <strong className="text-white">AirMouse will free-fall immediately.</strong>
              </p>
              <div className="gcs-recess rounded p-2.5 grid grid-cols-3 gap-2 font-mono text-[10.5px] tabular-nums text-center">
                <div>
                  <div className="text-[8.5px] text-slate-500">ALTITUDE AGL</div>
                  <div className="text-red-300 font-bold">{telemetry.pose.z.toFixed(2)} m</div>
                </div>
                <div>
                  <div className="text-[8.5px] text-slate-500">SPEED</div>
                  <div className="text-slate-200 font-bold">{telemetry.pose.groundSpeed.toFixed(2)} m/s</div>
                </div>
                <div>
                  <div className="text-[8.5px] text-slate-500">STATE</div>
                  <div className="text-red-300 font-bold">{telemetry.armState}</div>
                </div>
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-400 mb-1">
                  Type <span className="text-red-400 font-bold">KILL</span> to arm cutoff button
                </label>
                <input
                  type="text"
                  autoFocus
                  value={killText}
                  onChange={(e) => setKillText(e.target.value)}
                  placeholder="Type KILL"
                  className="w-full rounded bg-[#070a0f] border border-red-500/50 focus:border-red-400 focus:outline-none px-3 py-2 font-mono text-[12px] tracking-widest uppercase text-red-200 placeholder:text-slate-600"
                />
              </div>
            </>
          )}

          {isLand && (
            <>
              <p className="leading-relaxed">
                Aborts autonomous trajectory execution and commands ArduPilot{' '}
                <code className="font-mono text-[11px] text-orange-300 bg-orange-950/50 px-1 py-0.5 rounded">LAND</code>{' '}
                mode at current horizontal position using downward ToF rangefinder ({telemetry.perception.downwardTof.rangeM.toFixed(2)}m AGL).
              </p>
              <div className="gcs-recess rounded px-3 py-2 font-mono text-[10.5px] text-slate-300 flex justify-between tabular-nums">
                <span>Active Nav Source</span>
                <span className={telemetry.navSource === 'VIO_PRIMARY' ? 'text-emerald-300' : 'text-amber-300'}>
                  {telemetry.navSource === 'VIO_PRIMARY' ? 'OAK-D VIO' : 'OPTICAL FLOW + TOF'}
                </span>
              </div>
            </>
          )}

          {isHold && (
            <>
              <p className="leading-relaxed">
                Immediately interrupts autonomous waypoint navigation and transitions AirMouse to zero-velocity{' '}
                <code className="font-mono text-[11px] text-amber-300 bg-amber-950/50 px-1 py-0.5 rounded">LOITER</code>{' '}
                station-keeping at ({telemetry.pose.x.toFixed(1)}, {telemetry.pose.y.toFixed(1)}, {telemetry.pose.z.toFixed(1)})m.
              </p>
              <p className="font-mono text-[10px] text-amber-300/80">
                Tip: Press Space again or Enter to engage immediately.
              </p>
            </>
          )}

          {action === 'ARM_TOGGLE' && (
            <>
              <p className="leading-relaxed">
                {willArm
                  ? 'Verify indoor flight net perimeter and clear prop arc before arming Zerodrag Strix H7.'
                  : 'Command Strix H7 to disarm motors. Ensure AirMouse is resting cleanly on the ground before disarming.'}
              </p>
              <div className="gcs-recess rounded p-2.5 space-y-1 font-mono text-[10px] tabular-nums">
                <div className="flex justify-between">
                  <span className="text-slate-500">6S1P Pack</span>
                  <span className="text-emerald-300">{telemetry.power.packVoltage.toFixed(2)}V ({Math.round(telemetry.power.remainingPct)}%)</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">12V / 5V Buck Rails</span>
                  <span className="text-slate-200">{telemetry.power.radxa12v.voltage.toFixed(2)}V / {telemetry.power.oakd5v.voltage.toFixed(2)}V</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">EKF3 Source</span>
                  <span className={telemetry.navSource === 'VIO_PRIMARY' ? 'text-emerald-300' : 'text-amber-300'}>
                    {telemetry.navSource === 'VIO_PRIMARY' ? 'PRIMARY: OAK-D VIO' : 'FALLBACK: FLOW + TOF'}
                  </span>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 bg-[#080d14] border-t border-[#1b2636] flex items-center justify-end gap-2 font-mono text-[11px]">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 rounded border border-[#28384f] text-slate-300 hover:text-white hover:bg-[#121b28] transition-colors"
          >
            CANCEL [ESC]
          </button>
          <button
            type="button"
            disabled={isKill && killText.trim().toUpperCase() !== 'KILL'}
            onClick={() => onConfirm(action)}
            className={`px-3.5 py-1.5 rounded font-bold tracking-wider transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
              isKill
                ? 'bg-red-600 hover:bg-red-500 text-white border border-red-400'
                : isLand
                  ? 'bg-orange-500 hover:bg-orange-400 text-slate-950'
                  : isHold
                    ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                    : willArm
                      ? 'bg-red-500/85 hover:bg-red-500 text-white'
                      : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
            }`}
          >
            {isKill
              ? 'EXECUTE KILL'
              : isLand
                ? 'CONFIRM LAND'
                : isHold
                  ? 'ENGAGE HOLD'
                  : willArm
                    ? 'ARM VEHICLE'
                    : 'DISARM VEHICLE'}
          </button>
        </div>
      </div>
    </div>
  );
};

interface BridgeConfigModalProps {
  open: boolean;
  config: LiveBridgeConfig;
  onClose: () => void;
  onConnect: (url: string, protocol: LiveBridgeConfig['protocol']) => void;
  onDisconnect: () => void;
  onUseSim: () => void;
}

export const BridgeConfigModal: React.FC<BridgeConfigModalProps> = ({
  open,
  config,
  onClose,
  onConnect,
  onDisconnect,
  onUseSim,
}) => {
  const [url, setUrl] = useState(config.url);
  const [protocol, setProtocol] = useState<LiveBridgeConfig['protocol']>(config.protocol);

  useEffect(() => {
    setUrl(config.url);
    setProtocol(config.protocol);
  }, [config.url, config.protocol, open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl bg-[#181a1d] border border-white/[0.12] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-[#1d2024] border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[#f1f3f5]">
            <Plug className="h-4 w-4 text-[#8fa8e8]" />
            <span>MAVLink 2 / ROS 2 WebSocket Bridge</span>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-[11px]">
          <div className="flex items-center justify-between gcs-recess rounded px-3 py-2">
            <span className="text-slate-400">Bridge Status</span>
            <span
              className={`font-bold ${
                config.status === 'CONNECTED'
                  ? 'text-emerald-300'
                  : config.status === 'CONNECTING'
                    ? 'text-amber-300'
                    : config.status === 'ERROR'
                      ? 'text-red-400'
                      : 'text-slate-400'
              }`}
            >
              {config.status} · {config.rxHz} msg/s ({config.rxTotal} rx)
            </span>
          </div>

          {config.lastError && (
            <div className="rounded bg-red-950/35 border border-red-500/45 px-3 py-2 text-[10px] text-red-200">
              {config.lastError}
            </div>
          )}

          <div>
            <label className="block text-[9.5px] uppercase tracking-wider text-slate-400 mb-1">
              Protocol Adapter
            </label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { id: 'rosbridge_v2' as const, label: 'ROS 2 rosbridge_suite', sub: 'Default :9090 JSON' },
                { id: 'mavlink_ws_json' as const, label: 'Rust MAVLink 2 WS', sub: 'Default :8765/ws' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setProtocol(opt.id);
                    if (opt.id === 'mavlink_ws_json' && url.includes(':9090')) {
                      setUrl('ws://192.168.10.10:8765/ws');
                    } else if (opt.id === 'rosbridge_v2' && url.includes(':8765')) {
                      setUrl('ws://192.168.10.10:9090');
                    }
                  }}
                  className={`text-left rounded p-2 border transition-colors ${
                    protocol === opt.id
                      ? 'border-cyan-400/70 bg-cyan-500/12 text-cyan-100'
                      : 'border-[#202e42] bg-[#080d14] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="font-bold text-[10.5px]">{opt.label}</div>
                  <div className="text-[9px] opacity-70">{opt.sub}</div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[9.5px] uppercase tracking-wider text-slate-400 mb-1">
              Companion Computer Endpoint (Radxa SBC)
            </label>
            <input
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="w-full rounded bg-[#070a0f] border border-[#25354c] focus:border-cyan-400 focus:outline-none px-3 py-2 text-[11.5px] text-slate-100"
              placeholder="ws://192.168.10.10:9090"
            />
          </div>

          <div className="gcs-recess rounded p-2.5 text-[9.5px] text-slate-400 space-y-1">
            <div className="text-slate-300 font-semibold">Auto-Subscribed Topics &amp; Command Channel:</div>
            <div className="text-cyan-300/80 leading-relaxed">
              RX: /airmouse/gcs_telemetry · /mavros/state · /mavros/local_position/pose · /mavros/battery · /oakd/vio/status · /airmouse/detections_3d
            </div>
            <div className="text-emerald-300/80">
              TX: /airmouse/gcs_command (HOLD, LAND, KILL, SET_MODE, ARM, GOTO)
            </div>
          </div>
        </div>

        <div className="px-4 py-2.5 bg-[#080d14] border-t border-[#1b2636] flex items-center justify-between gap-2 text-[10.5px]">
          <button
            type="button"
            onClick={() => {
              onUseSim();
              onClose();
            }}
            className="px-2.5 py-1.5 rounded border border-[#26364d] text-slate-300 hover:text-white"
          >
            SWITCH TO MOCK SIM
          </button>
          <div className="flex items-center gap-2">
            {config.status === 'CONNECTED' || config.status === 'CONNECTING' ? (
              <button
                type="button"
                onClick={onDisconnect}
                className="px-3 py-1.5 rounded bg-red-500/20 hover:bg-red-500/30 border border-red-500/60 text-red-200 font-bold"
              >
                DISCONNECT
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onConnect(url.trim(), protocol)}
                className="px-3.5 py-1.5 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold"
              >
                CONNECT LIVE
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS = [
  { keys: 'Space', desc: 'Emergency Position Hold (double-tap confirms immediately)', tone: 'amber' },
  { keys: 'L', desc: 'Open Controlled Vertical Land confirmation dialog', tone: 'amber' },
  { keys: 'Shift + K', desc: 'Open Emergency Motor Cutoff (KILL) safety dialog', tone: 'red' },
  { keys: '1 / 2', desc: 'Switch Indoor SLAM map between 2D Grid and 3D Point Cloud', tone: 'default' },
  { keys: 'V', desc: 'Cycle OAK-D feed (RGB+AI → Depth → VIO+IMU → Flow+ToF)', tone: 'default' },
  { keys: 'D', desc: 'Toggle simulated VIO Dropout → Optical Flow + ToF fallback', tone: 'default' },
  { keys: 'P', desc: 'Pause / Resume telemetry simulation or MCAP replay', tone: 'default' },
  { keys: 'B', desc: 'Collapse / Expand bottom Targets / Log / Sim dock', tone: 'default' },
  { keys: '?', desc: 'Open or close keyboard shortcuts reference', tone: 'default' },
  { keys: 'Esc', desc: 'Cancel active modal or deselect map target', tone: 'default' },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl bg-[#181a1d] border border-white/[0.12] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-[#1d2024] border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[#f1f3f5]">
            <Keyboard className="h-4 w-4 text-[#8fa8e8]" />
            <span>Operator Keyboard Shortcuts</span>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-3 divide-y divide-[#16202e] text-[10.5px]">
          {SHORTCUTS.map((s) => (
            <div key={s.keys} className="py-1.5 flex items-center justify-between gap-3">
              <span className="text-slate-300 font-sans text-[12px]">{s.desc}</span>
              <kbd
                className={`px-2 py-0.5 rounded border text-[10px] font-bold shrink-0 ${
                  s.tone === 'red'
                    ? 'border-red-500/60 bg-red-500/15 text-red-300'
                    : s.tone === 'amber'
                      ? 'border-amber-500/55 bg-amber-500/15 text-amber-200'
                      : 'border-[#2b3c54] bg-[#080d14] text-cyan-200'
                }`}
              >
                {s.keys}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
