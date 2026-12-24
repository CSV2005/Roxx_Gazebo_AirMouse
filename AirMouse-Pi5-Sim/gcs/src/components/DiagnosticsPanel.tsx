import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Flame,
  Gauge,
  Radio,
  Zap,
} from 'lucide-react';
import type { MotorDiagnostic, RailHealth, TelemetrySnapshot } from '../types/gcs';

type DiagTab = 'OVERVIEW' | 'COMPUTE' | 'FC_ESC' | 'POWER';

interface DiagnosticsPanelProps {
  telemetry: TelemetrySnapshot;
}

function MeterBar({
  pct,
  tone,
  thresholdPct,
}: {
  pct: number;
  tone: 'cyan' | 'emerald' | 'amber' | 'red' | 'blue';
  thresholdPct?: number;
}) {
  const fill =
    tone === 'red'
      ? 'bg-red-500'
      : tone === 'amber'
        ? 'bg-amber-400'
        : tone === 'emerald'
          ? 'bg-emerald-400'
          : tone === 'blue'
            ? 'bg-blue-400'
            : 'bg-cyan-400';

  return (
    <div className="relative h-1.5 w-full rounded-full bg-[#131d2b] overflow-hidden">
      <div
        className={`h-full transition-all duration-300 ${fill}`}
        style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
      />
      {thresholdPct !== undefined && (
        <div
          className="absolute top-0 bottom-0 w-px bg-amber-300/80"
          style={{ left: `${thresholdPct}%` }}
        />
      )}
    </div>
  );
}

function tempTone(c: number): 'emerald' | 'amber' | 'red' {
  if (c >= 75) return 'red';
  if (c >= 66) return 'amber';
  return 'emerald';
}

function railTone(h: RailHealth): 'emerald' | 'amber' | 'red' {
  if (h === 'CRIT') return 'red';
  if (h === 'WARN') return 'amber';
  return 'emerald';
}

const MotorCard: React.FC<{ motor: MotorDiagnostic; killed: boolean }> = ({ motor, killed }) => {
  const hot = motor.escTempC >= 60;
  return (
    <div
      className={`gcs-recess rounded px-2 py-1.5 font-mono tabular-nums ${
        hot ? 'border-amber-500/55 bg-amber-950/15' : ''
      }`}
    >
      <div className="flex items-center justify-between text-[9px]">
        <span className="font-bold text-slate-200">
          M{motor.id} <span className="text-slate-500 font-normal">{motor.position}</span>
        </span>
        <span className={motor.spin === 'CW' ? 'text-cyan-400/85' : 'text-emerald-400/85'}>
          {motor.spin}
        </span>
      </div>
      <div className={`text-[11.5px] font-bold mt-0.5 ${killed ? 'text-red-400' : 'text-slate-100'}`}>
        {motor.rpm.toLocaleString()} <span className="text-[8.5px] text-slate-500 font-normal">RPM</span>
      </div>
      <div className="flex items-center justify-between text-[9px] text-slate-400 mt-0.5">
        <span>{motor.currentA.toFixed(1)}A</span>
        <span className={hot ? 'text-amber-300 font-semibold' : 'text-slate-400'}>
          {motor.escTempC.toFixed(0)}°C
        </span>
      </div>
    </div>
  );
};

export const DiagnosticsPanel: React.FC<DiagnosticsPanelProps> = ({ telemetry }) => {
  const [tab, setTab] = useState<DiagTab>('OVERVIEW');
  const { compute, fc, power, armState } = telemetry;

  const computeWarn = compute.thermalThrottling || compute.vpuThrottling || compute.nodes.some((n) => n.status === 'ERR');
  const maxVibe = Math.max(fc.vibeX, fc.vibeY, fc.vibeZ);
  const fcWarn = maxVibe >= 20 || fc.clip0 > 0 || !fc.imu0Healthy || fc.rcLink.failsafe;
  const powerWarn =
    power.cellWarning !== 'NOMINAL' ||
    power.radxa12v.health !== 'NOMINAL' ||
    power.oakd5v.health !== 'NOMINAL';

  // Arrange ArduPilot Quad-X physical positions: FL=M3, FR=M1, RL=M2, RR=M4
  const m1 = fc.motors[0];
  const m2 = fc.motors[1];
  const m3 = fc.motors[2];
  const m4 = fc.motors[3];

  const tabs: Array<{ id: DiagTab; label: string; alert?: boolean }> = [
    { id: 'OVERVIEW', label: 'HEALTH' },
    { id: 'COMPUTE', label: 'RADXA', alert: computeWarn },
    { id: 'FC_ESC', label: 'FC / ESC', alert: fcWarn },
    { id: 'POWER', label: 'POWER', alert: powerWarn },
  ];

  return (
    <section
      aria-label="Hardware Health and Diagnostics"
      className="gcs-panel rounded-xl flex flex-col overflow-hidden h-full"
    >
      {/* Header + Sub-tabs */}
      <div className="bg-[#1b1d21] border-b border-white/[0.07] px-3.5 py-2.5 flex items-center justify-between gap-2 shrink-0 flex-wrap">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-[#8fa8e8] shrink-0" />
          <h2 className="text-[13px] font-semibold text-[#f1f3f5]">
            System Diagnostics
          </h2>
        </div>

        <div className="inline-flex rounded-lg bg-[#141518] border border-white/[0.07] p-0.5 text-[11px]">
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`relative px-2.5 py-1 rounded-md font-medium inline-flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-[#282b32] text-white'
                    : 'text-[#8c929c] hover:text-white'
                }`}
              >
                <span>{t.label}</span>
                {t.alert && <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-gcs-pulse" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Inner Content */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5">
        {tab === 'OVERVIEW' && (
          <>
            {/* Compute + VPU Quick Row */}
            <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
              <div
                className={`gcs-recess rounded p-2 ${
                  compute.thermalThrottling ? 'border-red-500/60 bg-red-950/20' : ''
                }`}
              >
                <div className="flex items-center justify-between text-[9px] text-slate-400">
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-200">
                    <Cpu className="h-3 w-3 text-cyan-400" />
                    RADXA SBC
                  </span>
                  <span
                    className={`font-bold ${
                      compute.socTempC >= 75
                        ? 'text-red-400'
                        : compute.socTempC >= 66
                          ? 'text-amber-300'
                          : 'text-emerald-300'
                    }`}
                  >
                    {compute.socTempC.toFixed(1)}°C
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1 mt-1.5 text-[9.5px]">
                  <div>
                    <div className="text-[8px] text-slate-500">CPU</div>
                    <div className="text-slate-100 font-bold">{compute.cpuPct}%</div>
                  </div>
                  <div>
                    <div className="text-[8px] text-slate-500">NPU</div>
                    <div className="text-slate-100 font-bold">{compute.npuPct}%</div>
                  </div>
                  <div>
                    <div className="text-[8px] text-slate-500">RAM</div>
                    <div className="text-slate-100 font-bold">{compute.ramUsedGb.toFixed(1)}G</div>
                  </div>
                </div>
                <div className="mt-1.5">
                  <MeterBar pct={compute.socTempC} tone={tempTone(compute.socTempC)} thresholdPct={75} />
                </div>
                {compute.thermalThrottling && (
                  <div className="mt-1 inline-flex items-center gap-1 text-[8.5px] text-red-300 font-bold">
                    <Flame className="h-2.5 w-2.5" /> THROTTLE (&gt;75°C)
                  </div>
                )}
              </div>

              <div
                className={`gcs-recess rounded p-2 ${
                  compute.vpuThrottling ? 'border-red-500/60 bg-red-950/20' : ''
                }`}
              >
                <div className="flex items-center justify-between text-[9px] text-slate-400">
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-200">
                    <Gauge className="h-3 w-3 text-emerald-400" />
                    MYRIAD X
                  </span>
                  <span
                    className={`font-bold ${
                      compute.vpuTempC >= 75
                        ? 'text-red-400'
                        : compute.vpuTempC >= 66
                          ? 'text-amber-300'
                          : 'text-emerald-300'
                    }`}
                  >
                    {compute.vpuTempC.toFixed(1)}°C
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1 mt-1.5 text-[9.5px]">
                  <div>
                    <div className="text-[8px] text-slate-500">VPU LOAD</div>
                    <div className="text-slate-100 font-bold">{compute.vpuLoadPct}%</div>
                  </div>
                  <div>
                    <div className="text-[8px] text-slate-500">NVMe °C</div>
                    <div className="text-slate-100 font-bold">{compute.nvmeTempC.toFixed(0)}°C</div>
                  </div>
                </div>
                <div className="mt-1.5">
                  <MeterBar pct={compute.vpuTempC} tone={tempTone(compute.vpuTempC)} thresholdPct={75} />
                </div>
                {compute.vpuThrottling && (
                  <div className="mt-1 inline-flex items-center gap-1 text-[8.5px] text-red-300 font-bold">
                    <Flame className="h-2.5 w-2.5" /> VPU HOT (&gt;75°C)
                  </div>
                )}
              </div>
            </div>

            {/* Strix H7 Key Flight Controller Summary Strip */}
            <div
              className={`gcs-recess rounded px-2.5 py-1.5 font-mono text-[9.5px] tabular-nums flex items-center justify-between gap-2 ${
                fcWarn ? 'border-amber-500/55 bg-amber-950/15' : ''
              }`}
            >
              <div>
                <div className="text-[8px] text-slate-500">STRIX H7 VIBE (m/s²)</div>
                <div className={maxVibe >= 25 ? 'text-red-400 font-bold' : maxVibe >= 15 ? 'text-amber-300 font-semibold' : 'text-slate-200 font-semibold'}>
                  {fc.vibeX.toFixed(0)} / {fc.vibeY.toFixed(0)} / {fc.vibeZ.toFixed(0)}
                </div>
              </div>
              <div>
                <div className="text-[8px] text-slate-500">CLIP</div>
                <div className={fc.clip0 > 0 ? 'text-red-400 font-bold' : 'text-emerald-300 font-semibold'}>
                  {fc.clip0}/{fc.clip1}
                </div>
              </div>
              <div>
                <div className="text-[8px] text-slate-500">LOOP</div>
                <div className="text-slate-200 font-semibold">{fc.loopRateHz}Hz</div>
              </div>
              <div className="text-right">
                <div className="text-[8px] text-slate-500 inline-flex items-center gap-0.5">
                  <Radio className="h-2.5 w-2.5 text-cyan-400" /> ELRS
                </div>
                <div className="text-emerald-300 font-semibold">
                  {fc.rcLink.linkQualityPct}% · {fc.rcLink.rssiDbm}
                </div>
              </div>
            </div>

            {/* Quad-X Per-Motor RPM / Current / ESC Temp */}
            <div>
              <div className="flex items-center justify-between text-[9px] font-mono uppercase tracking-wider text-slate-500 mb-1">
                <span>Quad-X Motors / ESC</span>
                <span className="text-cyan-400/80">▲ FRONT (OAK-D)</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <MotorCard motor={m3} killed={armState === 'KILLED'} />
                <MotorCard motor={m1} killed={armState === 'KILLED'} />
                <MotorCard motor={m2} killed={armState === 'KILLED'} />
                <MotorCard motor={m4} killed={armState === 'KILLED'} />
              </div>
            </div>
          </>
        )}

        {tab === 'COMPUTE' && (
          <div className="space-y-2.5 font-mono text-[10px] tabular-nums">
            <div className="flex items-center justify-between text-[9.5px] text-slate-400">
              <span className="font-semibold text-slate-200">{compute.boardName}</span>
              <span>NVMe Free {compute.diskFreeGb} GB</span>
            </div>

            <div className="gcs-recess rounded p-2 space-y-1 text-[9.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">SoC</span>
                <span className="text-slate-100 text-right">Qualcomm QCS6490 (8-Core Kryo 670)</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">AI / VPU</span>
                <span className="text-slate-100 text-right">Hexagon NPU + OAK-D Lite Myriad X VPU</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Link</span>
                <span className="text-slate-100 text-right">Wi-Fi 6 (5 GHz Offline LAN) + UART 921600</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Camera Interface</span>
                <span className="text-slate-100 text-right">OAK-D Lite (USB 3.1 Port)</span>
              </div>
            </div>

            <div className="gcs-recess rounded p-2 space-y-1.5">
              <div>
                <div className="flex justify-between mb-0.5">
                  <span className="text-slate-400">CPU Load (8-Core Kryo 670)</span>
                  <span className="text-slate-100 font-semibold">{compute.cpuPct}%</span>
                </div>
                <MeterBar pct={compute.cpuPct} tone={compute.cpuPct > 85 ? 'amber' : 'cyan'} />
              </div>
              <div>
                <div className="flex justify-between mb-0.5">
                  <span className="text-slate-400">Hexagon NPU Load</span>
                  <span className="text-slate-100 font-semibold">{compute.npuPct}%</span>
                </div>
                <MeterBar pct={compute.npuPct} tone="blue" />
              </div>
              <div>
                <div className="flex justify-between mb-0.5">
                  <span className="text-slate-400">Myriad X VPU</span>
                  <span className="text-slate-100 font-semibold">{compute.vpuLoadPct}%</span>
                </div>
                <MeterBar pct={compute.vpuLoadPct} tone={compute.vpuLoadPct > 88 ? 'amber' : 'emerald'} />
              </div>
              <div>
                <div className="flex justify-between mb-0.5">
                  <span className="text-slate-400">System RAM</span>
                  <span className="text-slate-100 font-semibold">
                    {compute.ramUsedGb.toFixed(2)} / {compute.ramTotalGb.toFixed(0)} GB
                  </span>
                </div>
                <MeterBar pct={(compute.ramUsedGb / compute.ramTotalGb) * 100} tone="cyan" />
              </div>
            </div>

            {/* Thermal Limit Bars (75°C marker) */}
            <div className="gcs-recess rounded p-2 space-y-1.5">
              <div className="flex items-center justify-between text-[9px] text-slate-500 uppercase">
                <span>Thermals (Throttle @ 75°C)</span>
                {(compute.thermalThrottling || compute.vpuThrottling) && (
                  <span className="text-red-400 font-bold inline-flex items-center gap-1">
                    <AlertTriangle className="h-2.5 w-2.5" /> THROTTLING
                  </span>
                )}
              </div>
              {[
                { label: 'QCS6490 SoC', temp: compute.socTempC },
                { label: 'Myriad X VPU', temp: compute.vpuTempC },
                { label: 'NVMe SSD', temp: compute.nvmeTempC },
              ].map((item) => (
                <div key={item.label}>
                  <div className="flex justify-between mb-0.5">
                    <span className="text-slate-400">{item.label}</span>
                    <span
                      className={`font-bold ${
                        item.temp >= 75
                          ? 'text-red-400'
                          : item.temp >= 66
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                      }`}
                    >
                      {item.temp.toFixed(1)}°C
                    </span>
                  </div>
                  <MeterBar pct={item.temp} tone={tempTone(item.temp)} thresholdPct={75} />
                </div>
              ))}
            </div>

            {/* Active ROS 2 / Rust / Python Nodes */}
            <div className="gcs-recess rounded overflow-hidden">
              <div className="px-2 py-1 bg-[#0b1119] border-b border-[#182230] text-[9px] text-slate-400 uppercase flex justify-between">
                <span>ROS 2 Autonomy Nodes</span>
                <span>Hz / CPU</span>
              </div>
              <div className="divide-y divide-[#151e2b]">
                {compute.nodes.map((n) => (
                  <div key={n.name} className="px-2 py-1 flex items-center justify-between text-[9.5px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                          n.status === 'OK'
                            ? 'bg-emerald-400'
                            : n.status === 'WARN'
                              ? 'bg-amber-400'
                              : 'bg-red-500 animate-gcs-pulse'
                        }`}
                      />
                      <span className="text-slate-200 truncate">{n.name}</span>
                      <span className="text-[8px] px-1 rounded bg-[#131d2b] text-slate-400 border border-[#223044]">
                        {n.runtime}
                      </span>
                    </div>
                    <span className="text-slate-300 shrink-0 ml-2">
                      {n.rateHz.toFixed(0)}Hz · {n.cpuPct.toFixed(0)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'FC_ESC' && (
          <div className="space-y-2.5 font-mono text-[10px] tabular-nums">
            <div className="flex items-center justify-between text-[9.5px]">
              <span className="font-semibold text-slate-200">{fc.boardName}</span>
              <span className="text-slate-400">{fc.firmware}</span>
            </div>

            <div className="flex flex-wrap gap-1.5 text-[9px]">
              {[
                { label: 'IMU0 GYRO/ACC', ok: fc.imu0Healthy },
                { label: 'IMU1 GYRO/ACC', ok: fc.imu1Healthy },
                { label: `EKF3 CORE ${fc.ekfCoreActive}`, ok: true },
                { label: 'MAG INHIBITED', ok: fc.magDisabledIndoor },
              ].map((b) => (
                <span
                  key={b.label}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border ${
                    b.ok
                      ? 'border-emerald-500/35 bg-emerald-500/8 text-emerald-300'
                      : 'border-red-500/55 bg-red-500/15 text-red-300'
                  }`}
                >
                  {b.ok ? <CheckCircle2 className="h-2.5 w-2.5" /> : <AlertTriangle className="h-2.5 w-2.5" />}
                  {b.label}
                </span>
              ))}
            </div>

            {/* IMU Vibration & Clipping */}
            <div className="gcs-recess rounded p-2 space-y-1.5">
              <div className="flex justify-between text-[9px] text-slate-500 uppercase">
                <span>IMU Vibration (m/s² · limit 30)</span>
                <span className={fc.clip0 > 0 ? 'text-red-400 font-bold' : 'text-slate-400'}>
                  CLIP {fc.clip0} / {fc.clip1}
                </span>
              </div>
              {[
                { axis: 'VIBE X', val: fc.vibeX },
                { axis: 'VIBE Y', val: fc.vibeY },
                { axis: 'VIBE Z', val: fc.vibeZ },
              ].map((v) => (
                <div key={v.axis} className="grid grid-cols-[48px_1fr_36px] items-center gap-2">
                  <span className="text-slate-400 text-[9px]">{v.axis}</span>
                  <MeterBar
                    pct={(v.val / 40) * 100}
                    tone={v.val >= 28 ? 'red' : v.val >= 15 ? 'amber' : 'emerald'}
                    thresholdPct={75}
                  />
                  <span className="text-right font-semibold text-slate-200">{v.val.toFixed(1)}</span>
                </div>
              ))}
            </div>

            {/* EKF3 Innovations + ELRS Link */}
            <div className="grid grid-cols-4 gap-1.5 text-center">
              {[
                { k: 'INN POS', v: fc.ekfInnovPos },
                { k: 'INN VEL', v: fc.ekfInnovVel },
                { k: 'INN HGT', v: fc.ekfInnovHgt },
                { k: 'INN FLW', v: fc.ekfInnovFlow },
              ].map((i) => (
                <div key={i.k} className="gcs-recess rounded py-1">
                  <div className="text-[8px] text-slate-500">{i.k}</div>
                  <div className={`font-bold ${i.v >= 0.6 ? 'text-amber-300' : 'text-cyan-300'}`}>
                    {i.v.toFixed(2)}
                  </div>
                </div>
              ))}
            </div>

            {/* Full ESC Table */}
            <div className="gcs-recess rounded overflow-hidden">
              <table className="w-full text-[9.5px] text-left">
                <thead className="bg-[#0b1119] border-b border-[#182230] text-[8.5px] text-slate-500">
                  <tr>
                    <th className="px-2 py-1">MTR</th>
                    <th className="px-1.5 py-1">RPM</th>
                    <th className="px-1.5 py-1">PWM</th>
                    <th className="px-1.5 py-1">CUR</th>
                    <th className="px-2 py-1 text-right">ESC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#151e2b]">
                  {fc.motors.map((m) => (
                    <tr key={m.id}>
                      <td className="px-2 py-1 font-bold text-slate-200">
                        M{m.id} <span className="text-slate-500 font-normal">{m.position}</span>
                      </td>
                      <td className="px-1.5 py-1 text-slate-100">{m.rpm}</td>
                      <td className="px-1.5 py-1 text-slate-400">{m.pwmUs}</td>
                      <td className="px-1.5 py-1 text-slate-200">{m.currentA.toFixed(1)}A</td>
                      <td className={`px-2 py-1 text-right font-semibold ${m.escTempC >= 60 ? 'text-amber-300' : 'text-slate-300'}`}>
                        {m.escTempC.toFixed(1)}°C
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="gcs-recess rounded px-2 py-1.5 flex items-center justify-between text-[9.5px] text-slate-300">
              <span>{fc.rcLink.protocol} · {fc.rcLink.rateHz}Hz</span>
              <span className="text-emerald-300 font-semibold">
                LQ {fc.rcLink.linkQualityPct}% · {fc.rcLink.rssiDbm} dBm · SNR {fc.rcLink.snrDb}
              </span>
            </div>
          </div>
        )}

        {tab === 'POWER' && (
          <div className="space-y-2.5 font-mono text-[10px] tabular-nums">
            <div className="grid grid-cols-4 gap-1.5 text-center">
              <div className="gcs-recess rounded py-1.5">
                <div className="text-[8px] text-slate-500">PACK V</div>
                <div className="text-[11px] font-bold text-slate-100">{power.packVoltage.toFixed(2)}V</div>
              </div>
              <div className="gcs-recess rounded py-1.5">
                <div className="text-[8px] text-slate-500">REMAIN</div>
                <div className="text-[11px] font-bold text-emerald-300">{power.remainingPct.toFixed(0)}%</div>
              </div>
              <div className="gcs-recess rounded py-1.5">
                <div className="text-[8px] text-slate-500">DRAW</div>
                <div className="text-[11px] font-bold text-cyan-300">{power.packCurrent.toFixed(1)}A</div>
              </div>
              <div className="gcs-recess rounded py-1.5">
                <div className="text-[8px] text-slate-500">EST TIME</div>
                <div className="text-[11px] font-bold text-slate-200">{power.estFlightMin}m</div>
              </div>
            </div>

            <div className="gcs-recess rounded p-2">
              <div className="flex items-center justify-between text-[9px] text-slate-400 mb-1.5">
                <span>6S1P Li-ion (4200mAh · {power.packTempC}°C)</span>
                <span className={power.cellWarning === 'CRIT' ? 'text-red-400 font-bold' : power.cellWarning === 'WARN' ? 'text-amber-300 font-bold' : 'text-emerald-300'}>
                  Δ {power.cellDeltaMv} mV
                </span>
              </div>
              <div className="grid grid-cols-6 gap-1">
                {power.cells.map((v, i) => {
                  const pct = Math.max(5, Math.min(100, ((v - 3.0) / 1.2) * 100));
                  const health: RailHealth = v < 3.35 ? 'CRIT' : v < 3.55 ? 'WARN' : 'NOMINAL';
                  return (
                    <div key={i} className="bg-[#060a0f] border border-[#1a2535] rounded p-1 text-center">
                      <div className="h-9 bg-[#121c29] rounded-sm overflow-hidden flex items-end">
                        <div
                          className={`w-full ${health === 'CRIT' ? 'bg-red-500' : health === 'WARN' ? 'bg-amber-400' : 'bg-emerald-400/85'}`}
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <div className="text-[8.5px] font-bold text-slate-200 mt-1">{v.toFixed(2)}</div>
                      <div className="text-[7.5px] text-slate-500">C{i + 1}</div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="gcs-recess rounded p-2 space-y-2">
              <div className="flex items-center gap-1 text-[9px] text-slate-400 uppercase">
                <Zap className="h-3 w-3 text-cyan-400" />
                Regulated Buck Rails
              </div>
              <div>
                <div className="flex justify-between mb-0.5">
                  <span className="text-slate-300">12V / 3A Radxa Rail</span>
                  <span className={power.radxa12v.health === 'NOMINAL' ? 'text-cyan-300 font-semibold' : power.radxa12v.health === 'WARN' ? 'text-amber-300 font-bold' : 'text-red-400 font-bold'}>
                    {power.radxa12v.voltage.toFixed(2)}V · {power.radxa12v.current.toFixed(2)}A / 3.0A
                  </span>
                </div>
                <MeterBar pct={(power.radxa12v.current / 3.0) * 100} tone={railTone(power.radxa12v.health)} />
                <div className="flex justify-between text-[8.5px] text-slate-500 mt-0.5">
                  <span>{power.radxa12v.powerW.toFixed(1)} W · Buck {power.radxa12v.tempC}°C</span>
                  <span>{power.radxa12v.health}</span>
                </div>
              </div>
              <div>
                <div className="flex justify-between mb-0.5">
                  <span className="text-slate-300">5V / 3A (15W) OAK-D Rail</span>
                  <span className={power.oakd5v.health === 'NOMINAL' ? 'text-emerald-300 font-semibold' : power.oakd5v.health === 'WARN' ? 'text-amber-300 font-bold' : 'text-red-400 font-bold'}>
                    {power.oakd5v.voltage.toFixed(2)}V · {power.oakd5v.powerW.toFixed(1)}W / 15W
                  </span>
                </div>
                <MeterBar pct={(power.oakd5v.powerW / 15.0) * 100} tone={railTone(power.oakd5v.health)} />
                <div className="flex justify-between text-[8.5px] text-slate-500 mt-0.5">
                  <span>{power.oakd5v.current.toFixed(2)} A · Buck {power.oakd5v.tempC}°C</span>
                  <span>{power.oakd5v.health}</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
