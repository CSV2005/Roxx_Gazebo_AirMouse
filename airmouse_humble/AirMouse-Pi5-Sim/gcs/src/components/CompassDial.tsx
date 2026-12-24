import React from 'react';

interface CompassDialProps {
  headingDeg: number;
}

function cardinalLabel(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(((deg % 360) / 45)) % 8];
}

export const CompassDial: React.FC<CompassDialProps> = ({ headingDeg }) => {
  const hdg = ((Math.round(headingDeg) % 360) + 360) % 360;
  const ticks = Array.from({ length: 36 }, (_, i) => i * 10);

  return (
    <div
      className="gcs-hud-card rounded-xl h-[76px] w-[76px] flex items-center justify-center relative select-none"
      title={`Heading ${hdg}° (${cardinalLabel(hdg)})`}
    >
      <svg viewBox="0 0 76 76" className="h-[72px] w-[72px]">
        <g transform={`rotate(${-hdg} 38 38)`}>
          {ticks.map((deg) => {
            const major = deg % 90 === 0;
            const med = deg % 30 === 0;
            const r1 = major ? 26 : med ? 27.5 : 29;
            const r2 = 32.5;
            const rad = ((deg - 90) * Math.PI) / 180;
            const x1 = 38 + Math.cos(rad) * r1;
            const y1 = 38 + Math.sin(rad) * r1;
            const x2 = 38 + Math.cos(rad) * r2;
            const y2 = 38 + Math.sin(rad) * r2;
            return (
              <line
                key={deg}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={deg === 0 ? '#e59a6e' : major ? '#d5d8de' : 'rgba(255,255,255,0.22)'}
                strokeWidth={deg === 0 ? 2 : major ? 1.4 : 0.9}
                strokeLinecap="round"
              />
            );
          })}
          {/* Peach North pointer */}
          <polygon points="38,7 35.5,12 40.5,12" fill="#e59a6e" />
        </g>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-tight pointer-events-none">
        <span className="text-[12px] font-semibold text-[#f1f3f5] tabular-nums">{hdg}°</span>
        <span className="text-[9.5px] font-medium text-[#8c929c]">{cardinalLabel(hdg)}</span>
      </div>
    </div>
  );
};
