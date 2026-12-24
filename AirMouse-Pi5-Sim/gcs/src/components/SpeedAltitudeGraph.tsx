import React from 'react';
import { formatMissionTime } from '../data/arena';

export interface TelemetrySample {
  t: number;
  speed: number;
  alt: number;
}

interface SpeedAltitudeGraphProps {
  samples: TelemetrySample[];
  x: number;
  y: number;
  z: number;
  navLabel: string;
}

export const SpeedAltitudeGraph: React.FC<SpeedAltitudeGraphProps> = ({
  samples,
  x,
  y,
  z,
  navLabel,
}) => {
  const w = 278;
  const h = 112;
  const padL = 26;
  const padR = 28;
  const padT = 10;
  const padB = 18;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const list = samples.length >= 2 ? samples : [
    { t: 0, speed: 0, alt: z },
    { t: 1, speed: 0, alt: z },
  ];

  const maxSpeed = 2.0; // m/s
  const maxAlt = 3.0; // m

  const speedPts = list.map((s, idx) => {
    const px = padL + (idx / Math.max(1, list.length - 1)) * innerW;
    const py = padT + innerH - Math.min(1, Math.max(0, s.speed / maxSpeed)) * innerH;
    return [px, py] as const;
  });

  const altPts = list.map((s, idx) => {
    const px = padL + (idx / Math.max(1, list.length - 1)) * innerW;
    const py = padT + innerH - Math.min(1, Math.max(0, s.alt / maxAlt)) * innerH;
    return [px, py] as const;
  });

  const toLine = (pts: ReadonlyArray<readonly [number, number]>) =>
    pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');

  const toArea = (pts: ReadonlyArray<readonly [number, number]>) => {
    if (pts.length === 0) return '';
    const base = padT + innerH;
    return `${toLine(pts)} L${pts[pts.length - 1][0].toFixed(1)},${base} L${pts[0][0].toFixed(1)},${base} Z`;
  };

  const firstT = list[0]?.t ?? 0;
  const midT = list[Math.floor(list.length / 2)]?.t ?? firstT;

  return (
    <div className="flex flex-col gap-1.5 w-[298px] select-none pointer-events-auto">
      <div className="gcs-hud-card rounded-xl px-3 py-2.5">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11.5px] font-medium text-[#e8eaed]">
            Speed &amp; altitude graph
          </span>
          <div className="flex items-center gap-2.5 text-[10.5px]">
            <span className="inline-flex items-center gap-1 text-[#c2c7d0]">
              <span className="h-[2px] w-2 bg-[#8fa8e8] rounded-full" />
              Speed
            </span>
            <span className="inline-flex items-center gap-1 text-[#c2c7d0]">
              <span className="h-[2px] w-2 bg-[#e59a6e] rounded-full" />
              Altitude
            </span>
          </div>
        </div>

        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[112px] overflow-visible">
          <defs>
            <linearGradient id="gcsSpeedGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#8fa8e8" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#8fa8e8" stopOpacity="0.02" />
            </linearGradient>
            <linearGradient id="gcsAltGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#e59a6e" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#e59a6e" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Horizontal Gridlines */}
          {[0, 0.33, 0.66, 1].map((frac, idx) => {
            const gy = padT + innerH * (1 - frac);
            return (
              <g key={idx}>
                <line
                  x1={padL}
                  y1={gy}
                  x2={padL + innerW}
                  y2={gy}
                  stroke="rgba(255,255,255,0.06)"
                  strokeWidth="1"
                />
                <text
                  x={padL - 4}
                  y={gy + 3}
                  textAnchor="end"
                  fill="#7a808a"
                  fontSize="8.5"
                  fontFamily="Inter, sans-serif"
                >
                  {(frac * maxAlt).toFixed(1)}m
                </text>
                <text
                  x={padL + innerW + 4}
                  y={gy + 3}
                  textAnchor="start"
                  fill="#7a808a"
                  fontSize="8.5"
                  fontFamily="Inter, sans-serif"
                >
                  {(frac * maxSpeed).toFixed(1)}
                </text>
              </g>
            );
          })}

          {/* Area Fills + Traces */}
          <path d={toArea(speedPts)} fill="url(#gcsSpeedGrad)" />
          <path d={toArea(altPts)} fill="url(#gcsAltGrad)" />
          <path d={toLine(speedPts)} fill="none" stroke="#8fa8e8" strokeWidth="1.6" strokeLinejoin="round" />
          <path d={toLine(altPts)} fill="none" stroke="#e59a6e" strokeWidth="1.6" strokeLinejoin="round" />

          {/* X Axis Time Stamps */}
          <text x={padL} y={h - 2} fill="#7a808a" fontSize="8.5" textAnchor="start">
            {formatMissionTime(firstT)}
          </text>
          <text x={padL + innerW / 2} y={h - 2} fill="#7a808a" fontSize="8.5" textAnchor="middle">
            {formatMissionTime(midT)}
          </text>
          <text x={padL + innerW} y={h - 2} fill="#8fa8e8" fontSize="8.5" fontWeight="600" textAnchor="end">
            Now
          </text>
        </svg>
      </div>

      {/* Bottom Coordinate / Nav Footer Pill */}
      <div className="gcs-hud-card rounded-lg px-3 py-1.5 text-[10.5px] text-[#c2c7d0] tabular-nums flex items-center justify-between">
        <span>
          X {x.toFixed(2)}m, Y {y.toFixed(2)}m, Z {z.toFixed(2)}m
        </span>
        <span className="text-[#8c929c]">{navLabel}</span>
      </div>
    </div>
  );
};
