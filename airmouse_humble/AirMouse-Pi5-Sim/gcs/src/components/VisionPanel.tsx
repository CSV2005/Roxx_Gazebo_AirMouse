import React, { useEffect, useRef, useState } from 'react';
import {
  Compass,
  Gauge,
  MapPin,
  Mountain,
  Navigation,
  Scan,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import {
  ARENA_CEILING,
  CAMERA_HFOV_RAD,
  CAMERA_MAX_RANGE_M,
  GROUND_TRUTH_VICTIMS,
  castArenaRay,
  clamp,
  headingDegFromYaw,
  isInsideLowTextureZone,
  normalizeAngle,
} from '../data/arena';
import type { DataSourceMode, DetectedTarget, TelemetrySnapshot, VisionFeedMode } from '../types/gcs';
import type { LiveVisionDetection } from '../engine/liveBridge';

interface VisionPanelProps {
  telemetry: TelemetrySnapshot;
  targets: DetectedTarget[];
  feedMode: VisionFeedMode;
  onFeedModeChange: (mode: VisionFeedMode) => void;
  dataSource?: DataSourceMode;
  liveConnected?: boolean;
  streamUrl?: string;
  liveDetections?: LiveVisionDetection[];
}

const FEED_TABS: Array<{ id: VisionFeedMode; label: string }> = [
  { id: 'RGB_AI', label: 'RGB' },
  { id: 'STEREO_DEPTH', label: 'Depth' },
  { id: 'VIO_IMU', label: 'VIO' },
  { id: 'FLOW_TOF', label: 'Flow' },
];

// Fast perceptual turbo-like colormap mapping t in [0 (near), 1 (far)] to RGB
function depthColor(tRaw: number): [number, number, number] {
  const t = clamp(tRaw, 0, 1);
  if (t < 0.25) {
    const u = t / 0.25;
    return [Math.round(240 - u * 18), Math.round(62 + u * 138), Math.round(42 + u * 8)];
  }
  if (t < 0.5) {
    const u = (t - 0.25) / 0.25;
    return [Math.round(222 - u * 165), Math.round(200 + u * 24), Math.round(50 + u * 102)];
  }
  if (t < 0.75) {
    const u = (t - 0.5) / 0.25;
    return [Math.round(57 - u * 29), Math.round(224 - u * 98), Math.round(152 + u * 72)];
  }
  const u = (t - 0.75) / 0.25;
  return [Math.round(28 - u * 16), Math.round(126 - u * 98), Math.round(224 - u * 124)];
}

export const VisionPanel: React.FC<VisionPanelProps> = ({
  telemetry,
  targets,
  feedMode,
  onFeedModeChange,
  dataSource = 'SIMULATION',
  liveConnected = false,
  streamUrl = '',
  liveDetections = [],
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [showBoxes, setShowBoxes] = useState(true);
  const [showFeaturesOverlay, setShowFeaturesOverlay] = useState(true);
  const [streamError, setStreamError] = useState(false);

  useEffect(() => {
    setStreamError(false);
  }, [streamUrl, liveConnected, dataSource]);

  const stateRef = useRef({
    telemetry,
    targets,
    feedMode,
    showBoxes,
    showFeaturesOverlay,
  });
  stateRef.current = { telemetry, targets, feedMode, showBoxes, showFeaturesOverlay };

  const flowOffsetRef = useRef({ x: 0, y: 0, lastMs: 0 });
  const centerDepthRef = useRef(3.2);

  useEffect(() => {
    let rafId = 0;

    const render = (nowMs: number) => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (canvas && container) {
        const rect = container.getBoundingClientRect();
        const w = Math.max(1, Math.floor(rect.width));
        const h = Math.max(1, Math.floor(rect.height));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
          canvas.width = Math.floor(w * dpr);
          canvas.height = Math.floor(h * dpr);
        }

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const s = stateRef.current;
          const dt = flowOffsetRef.current.lastMs ? Math.min(0.1, (nowMs - flowOffsetRef.current.lastMs) / 1000) : 0.016;
          flowOffsetRef.current.lastMs = nowMs;
          flowOffsetRef.current.x += s.telemetry.perception.opticalFlow.vx * dt * 44;
          flowOffsetRef.current.y -= s.telemetry.perception.opticalFlow.vy * dt * 44;

          if (s.feedMode === 'FLOW_TOF') {
            drawFlowTof(ctx, w, h, s.telemetry, flowOffsetRef.current.x, flowOffsetRef.current.y);
          } else if (!s.telemetry.links.oakd.connected) {
            drawNoSignal(ctx, w, h, nowMs);
          } else {
            drawCameraScene(ctx, w, h, s, nowMs);
          }
        }
      }
      rafId = window.requestAnimationFrame(render);
    };

    const drawNoSignal = (ctx: CanvasRenderingContext2D, w: number, h: number, nowMs: number) => {
      ctx.fillStyle = '#070a0f';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(148, 163, 184, 0.05)';
      for (let y = 0; y < h; y += 3) {
        if (((y + Math.floor(nowMs * 0.08)) % 9) === 0) {
          ctx.fillRect(0, y, w, 1);
        }
      }
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f87171';
      ctx.font = '700 12px "JetBrains Mono", monospace';
      ctx.fillText('NO OAK-D LITE VIDEO STREAM', w / 2, h / 2 - 4);
      ctx.fillStyle = '#64748b';
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.fillText('USB3 / DepthAI pipeline offline — switch to FLOW + TOF tab', w / 2, h / 2 + 14);
    };

    const drawCameraScene = (
      ctx: CanvasRenderingContext2D,
      w: number,
      h: number,
      s: typeof stateRef.current,
      nowMs: number
    ) => {
      const { pose, perception } = s.telemetry;
      const isDepth = s.feedMode === 'STEREO_DEPTH';
      const isVio = s.feedMode === 'VIO_IMU';
      const isSmoke = Boolean(isInsideLowTextureZone(pose.x, pose.y)) || perception.vioStatus === 'LOST';
      const dimFactor = isSmoke ? 0.34 : perception.vioStatus === 'DEGRADED' ? 0.66 : 1.0;

      const horizonY = h * 0.5 + pose.pitchDeg * 2.2;
      const rollRad = (pose.rollDeg * Math.PI) / 180;

      ctx.save();
      ctx.fillStyle = '#05080d';
      ctx.fillRect(0, 0, w, h);

      // Gentle camera roll tilt matching real airframe motion
      ctx.translate(w / 2, h / 2);
      ctx.rotate(-rollRad * 0.5);
      ctx.translate(-w / 2, -h / 2);

      // Ceiling & Floor gradients
      const pad = 32;
      if (isDepth) {
        const ceilG = ctx.createLinearGradient(0, -pad, 0, horizonY);
        ceilG.addColorStop(0, '#1e5b9e');
        ceilG.addColorStop(1, '#0c1845');
        ctx.fillStyle = ceilG;
        ctx.fillRect(-pad, -pad, w + pad * 2, horizonY + pad);

        const floorG = ctx.createLinearGradient(0, horizonY, 0, h + pad);
        floorG.addColorStop(0, '#0e2256');
        floorG.addColorStop(0.55, '#1ca4a8');
        floorG.addColorStop(1, '#e8a234');
        ctx.fillStyle = floorG;
        ctx.fillRect(-pad, horizonY, w + pad * 2, h - horizonY + pad);
      } else {
        const ceilLum = Math.round(14 * dimFactor);
        const ceilG = ctx.createLinearGradient(0, -pad, 0, horizonY);
        ceilG.addColorStop(0, `rgb(${ceilLum + 6},${ceilLum + 10},${ceilLum + 16})`);
        ceilG.addColorStop(1, `rgb(${ceilLum},${ceilLum + 2},${ceilLum + 5})`);
        ctx.fillStyle = ceilG;
        ctx.fillRect(-pad, -pad, w + pad * 2, horizonY + pad);

        const flLum = Math.round(28 * dimFactor);
        const floorG = ctx.createLinearGradient(0, horizonY, 0, h + pad);
        floorG.addColorStop(0, `rgb(${Math.round(flLum * 0.45)},${Math.round(flLum * 0.52)},${Math.round(flLum * 0.62)})`);
        floorG.addColorStop(1, `rgb(${flLum + 8},${flLum + 12},${flLum + 18})`);
        ctx.fillStyle = floorG;
        ctx.fillRect(-pad, horizonY, w + pad * 2, h - horizonY + pad);
      }

      // Subtle concrete depth horizon grid strips on floor
      if (!isDepth) {
        ctx.strokeStyle = isVio
          ? `rgba(180, 198, 214, ${0.14 * dimFactor})`
          : `rgba(100, 132, 162, ${0.15 * dimFactor})`;
        ctx.lineWidth = 1;
        const driftPhase = ((pose.x * 0.8 + pose.y * 0.8) % 1 + 1) % 1;
        for (let i = 1; i <= 7; i++) {
          const depthRow = i - driftPhase;
          if (depthRow <= 0.25) continue;
          const sy = horizonY + (h * 0.58 * Math.max(0.4, pose.z)) / depthRow;
          if (sy > horizonY && sy < h + pad) {
            ctx.beginPath();
            ctx.moveTo(-pad, sy);
            ctx.lineTo(w + pad, sy);
            ctx.stroke();
          }
        }
      }

      // 1D Column Raycaster synchronized with real ARENA_OBSTACLES
      const cols = Math.min(180, Math.max(96, Math.floor(w / 2.6)));
      const colW = w / cols + 0.7;
      const zBuffer = new Float32Array(cols);
      const focalPx = (w * 0.5) / Math.tan(CAMERA_HFOV_RAD * 0.5);

      for (let i = 0; i < cols; i++) {
        const u = (i + 0.5) / cols - 0.5;
        const relAng = Math.atan2(u * w, focalPx);
        const rayAng = pose.yawRad - relAng; // right on screen = clockwise = negative yaw delta
        const hit = castArenaRay(pose.x, pose.y, rayAng, CAMERA_MAX_RANGE_M + 2.5);
        const perpDist = Math.max(0.22, hit.dist * Math.cos(relAng));
        zBuffer[i] = perpDist;

        if (i === Math.floor(cols / 2)) {
          centerDepthRef.current = perpDist;
        }

        if (!hit.obstacle) continue;
        const obsH = hit.obstacle.heightM;
        const topWorld = obsH - pose.z;
        const botWorld = -pose.z;
        const topY = horizonY - (topWorld / perpDist) * focalPx * 0.72;
        const botY = horizonY - (botWorld / perpDist) * focalPx * 0.72;
        const sliceH = Math.max(1, botY - topY);

        if (isDepth) {
          const norm = clamp((perpDist - 0.5) / (CAMERA_MAX_RANGE_M - 0.5), 0, 1);
          const [r, g, b] = depthColor(norm);
          const noise = isSmoke ? (((i * 73 + Math.floor(nowMs * 0.05)) % 29) - 14) : 0;
          ctx.fillStyle = `rgb(${clamp(r + noise, 0, 255)},${clamp(g + noise, 0, 255)},${clamp(b + noise, 0, 255)})`;
        } else {
          const atten = clamp(1.18 - perpDist / 8.8, 0.16, 1) * (hit.hitVertical ? 0.78 : 1.0) * dimFactor;
          const [br, bg, bb] = hit.obstacle.colorRgb;
          // Subtle structural concrete panel striping
          const seam = ((Math.floor((hit.x + hit.y) * 2.1) % 2) === 0 ? 1.0 : 0.91);
          if (isVio) {
            const lum = Math.round((br * 0.3 + bg * 0.59 + bb * 0.11) * atten * seam * 1.18);
            ctx.fillStyle = `rgb(${lum},${lum + 4},${lum + 7})`;
          } else {
            ctx.fillStyle = `rgb(${Math.round(br * atten * seam * 1.15)},${Math.round(bg * atten * seam * 1.2)},${Math.round(bb * atten * seam * 1.28)})`;
          }
        }
        ctx.fillRect(i * (w / cols), topY, colW, sliceH);

        // Top ledge highlight edge for spatial legibility in dark indoor hallways
        if (!isDepth && obsH < ARENA_CEILING - 0.25) {
          ctx.fillStyle = isVio
            ? `rgba(210, 224, 236, ${0.22 * dimFactor})`
            : `rgba(120, 165, 200, ${0.26 * dimFactor})`;
          ctx.fillRect(i * (w / cols), topY, colW, 1.4);
        }
      }

      // Project visible ground-truth rescue victims + any dynamically detected custom targets
      const allScenePeople = [
        ...GROUND_TRUTH_VICTIMS.map((v) => ({
          id: v.id,
          posture: v.posture,
          x: v.x,
          y: v.y,
          z: v.z,
          h: v.heightM,
          w: v.widthM,
          conf: v.baseConfidence,
        })),
        ...s.targets
          .filter((t) => !GROUND_TRUTH_VICTIMS.some((g) => g.id === t.id))
          .map((t) => ({
            id: t.id,
            posture: t.posture,
            x: t.x,
            y: t.y,
            z: t.z,
            h: t.bboxHint.h,
            w: t.bboxHint.w,
            conf: t.confidence,
          })),
      ].sort((a, b) => Math.hypot(b.x - pose.x, b.y - pose.y) - Math.hypot(a.x - pose.x, a.y - pose.y));

      const boxesToDraw: Array<{
        x: number;
        y: number;
        w: number;
        h: number;
        id: string;
        posture: string;
        dist: number;
        conf: number;
        status: DetectedTarget['dedupStatus'] | 'TRACK';
      }> = [];

      for (const person of allScenePeople) {
        const dx = person.x - pose.x;
        const dy = person.y - pose.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.45 || dist > CAMERA_MAX_RANGE_M) continue;
        const bearing = Math.atan2(dy, dx);
        const relAng = normalizeAngle(pose.yawRad - bearing);
        if (Math.abs(relAng) > CAMERA_HFOV_RAD * 0.56) continue;

        const perpDist = dist * Math.cos(relAng);
        if (perpDist < 0.35) continue;
        const sx = w * 0.5 + Math.tan(relAng) * focalPx;
        const colIdx = clamp(Math.floor((sx / w) * cols), 0, cols - 1);
        if (zBuffer[colIdx] < perpDist - 0.18) continue;

        const topY = horizonY - ((person.h - pose.z) / perpDist) * focalPx * 0.72;
        const botY = horizonY - ((0 - pose.z) / perpDist) * focalPx * 0.72;
        const boxH = clamp(botY - topY, 16, h * 0.78);
        const boxW = clamp((person.w / perpDist) * focalPx * 0.72, 14, w * 0.5);
        const bx = sx - boxW / 2;
        const by = topY;

        // Draw stylized human rescue dummy silhouette
        if (isDepth) {
          const [r, g, b] = depthColor(clamp((perpDist - 0.5) / (CAMERA_MAX_RANGE_M - 0.5), 0, 1));
          ctx.fillStyle = `rgb(${clamp(r + 22, 0, 255)},${clamp(g + 15, 0, 255)},${clamp(b + 10, 0, 255)})`;
        } else if (isVio) {
          const l = Math.round(168 * dimFactor);
          ctx.fillStyle = `rgb(${l},${l + 4},${l + 6})`;
        } else {
          // High-vis rescue jacket hue damped realistically by indoor darkness
          ctx.fillStyle = `rgba(${Math.round(218 * dimFactor)}, ${Math.round(108 * dimFactor)}, ${Math.round(54 * dimFactor)}, 0.92)`;
        }

        if (person.posture === 'SUPINE') {
          ctx.beginPath();
          ctx.roundRect(bx + boxW * 0.1, by + boxH * 0.42, boxW * 0.76, boxH * 0.44, 5);
          ctx.fill();
          ctx.beginPath();
          ctx.arc(bx + boxW * 0.16, by + boxH * 0.52, Math.max(3, boxH * 0.2), 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(sx, by + boxH * 0.18, Math.max(3.5, boxW * 0.22), 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.roundRect(bx + boxW * 0.2, by + boxH * 0.32, boxW * 0.6, boxH * 0.62, 4);
          ctx.fill();
        }

        const matched = s.targets.find((t) => Math.hypot(t.x - person.x, t.y - person.y) < 1.25);
        boxesToDraw.push({
          x: bx - 4,
          y: by - 4,
          w: boxW + 8,
          h: boxH + 8,
          id: matched?.id ?? person.id,
          posture: person.posture,
          dist,
          conf: matched?.confidence ?? person.conf,
          status: matched?.dedupStatus ?? 'TRACK',
        });
      }

      // Smoke haze wash in low-texture zone
      if (isSmoke && !isDepth) {
        const haze = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w * 0.65);
        haze.addColorStop(0, 'rgba(38, 42, 48, 0.48)');
        haze.addColorStop(1, 'rgba(10, 12, 16, 0.72)');
        ctx.fillStyle = haze;
        ctx.fillRect(-pad, -pad, w + pad * 2, h + pad * 2);
      }

      ctx.restore();

      // Dynamic Stereo ORB / FAST Keypoint Feature Overlay (in VIO+IMU or toggled on RGB)
      if (isVio || (s.feedMode === 'RGB_AI' && s.showFeaturesOverlay)) {
        const count = Math.min(isVio ? 78 : 34, Math.max(4, Math.round(perception.featureCount * (isVio ? 0.38 : 0.16))));
        const locked = perception.vioStatus === 'LOCKED';
        const degraded = perception.vioStatus === 'DEGRADED';

        for (let i = 0; i < count; i++) {
          const seedA = (i * 197.31) % 1;
          const seedB = (i * 353.77) % 1;
          const driftX = ((seedA * w + pose.yawRad * 260 + pose.x * 38) % (w - 20) + (w - 20)) % (w - 20) + 10;
          const driftY = ((seedB * (h * 0.76) + pose.z * 26) % (h * 0.78)) + h * 0.11;
          const isOutlier = !locked && (i % 2 === 0 || perception.vioStatus === 'LOST');
          const vxTail = clamp(-pose.vy * 8 - Math.sin(nowMs * 0.002 + i) * 2.5, -14, 14);
          const vyTail = clamp(pose.groundSpeed * 4.5, -10, 10);

          ctx.strokeStyle = isOutlier
            ? 'rgba(239, 68, 68, 0.72)'
            : degraded
              ? 'rgba(245, 158, 11, 0.78)'
              : 'rgba(52, 211, 153, 0.72)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(driftX, driftY);
          ctx.lineTo(driftX + vxTail, driftY + vyTail);
          ctx.stroke();

          ctx.fillStyle = isOutlier
            ? '#ef4444'
            : degraded
              ? '#fbbf24'
              : '#34d399';
          ctx.fillRect(driftX - 1.4, driftY - 1.4, 2.8, 2.8);
        }
      }

      // YOLO Corner-Bracketed AI Bounding Boxes
      if (s.showBoxes && (s.feedMode === 'RGB_AI' || isDepth) && !isSmoke) {
        for (const b of boxesToDraw) {
          const color = b.status === 'LOGGED' ? '#10b981' : b.status === 'MERGED' ? '#f59e0b' : '#ef4444';
          const cLen = Math.min(11, b.w * 0.28, b.h * 0.28);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.8;
          ctx.fillStyle = b.status === 'LOGGED' ? 'rgba(16,185,129,0.08)' : 'rgba(239,68,68,0.10)';
          ctx.fillRect(b.x, b.y, b.w, b.h);

          // Crisp corner brackets
          ctx.beginPath();
          ctx.moveTo(b.x, b.y + cLen); ctx.lineTo(b.x, b.y); ctx.lineTo(b.x + cLen, b.y);
          ctx.moveTo(b.x + b.w - cLen, b.y); ctx.lineTo(b.x + b.w, b.y); ctx.lineTo(b.x + b.w, b.y + cLen);
          ctx.moveTo(b.x, b.y + b.h - cLen); ctx.lineTo(b.x, b.y + b.h); ctx.lineTo(b.x + cLen, b.y + b.h);
          ctx.moveTo(b.x + b.w - cLen, b.y + b.h); ctx.lineTo(b.x + b.w, b.y + b.h); ctx.lineTo(b.x + b.w, b.y + b.h - cLen);
          ctx.stroke();

          const caption = `${b.id} ${Math.round(b.conf * 100)}% · ${b.dist.toFixed(1)}m`;
          ctx.font = '700 9px "JetBrains Mono", monospace';
          const tw = ctx.measureText(caption).width + 6;
          const ly = Math.max(4, b.y - 14);
          ctx.fillStyle = color;
          ctx.fillRect(b.x, ly, tw, 13);
          ctx.fillStyle = '#06090e';
          ctx.textAlign = 'left';
          ctx.fillText(caption, b.x + 3, ly + 9.5);
        }
      }

      // Subtle lens vignette
      const vig = ctx.createRadialGradient(w / 2, h / 2, w * 0.28, w / 2, h / 2, w * 0.72);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(3,5,9,0.52)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);

      // Mode-specific tactical HUD reticle overlays
      if (isDepth) {
        // Center depth spot meter
        const cx = w / 2;
        const cy = h / 2;
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(cx - 7, cy); ctx.lineTo(cx - 2, cy);
        ctx.moveTo(cx + 2, cy); ctx.lineTo(cx + 7, cy);
        ctx.moveTo(cx, cy - 7); ctx.lineTo(cx, cy - 2);
        ctx.moveTo(cx, cy + 2); ctx.lineTo(cx, cy + 7);
        ctx.stroke();
        ctx.fillStyle = 'rgba(6,9,14,0.8)';
        ctx.fillRect(cx + 8, cy - 8, 52, 15);
        ctx.fillStyle = '#f8fafc';
        ctx.font = '700 9.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`${Math.min(8.0, centerDepthRef.current).toFixed(2)}m`, cx + 12, cy + 3);

        // Right-edge vertical disparity colorbar
        const barH = h - 38;
        const barX = w - 16;
        const barY = 19;
        for (let py = 0; py < barH; py++) {
          const [r, g, b] = depthColor(py / barH);
          ctx.fillStyle = `rgb(${r},${g},${b})`;
          ctx.fillRect(barX, barY + py, 6, 1.5);
        }
        ctx.strokeStyle = 'rgba(255,255,255,0.28)';
        ctx.strokeRect(barX, barY, 6, barH);
        ctx.font = '600 8px "JetBrains Mono", monospace';
        ctx.fillStyle = '#e2e8f0';
        ctx.textAlign = 'right';
        ctx.fillText('0.5m', barX - 3, barY + 7);
        ctx.fillText('4.0m', barX - 3, barY + barH / 2 + 3);
        ctx.fillText('8.0m', barX - 3, barY + barH);
      } else if (isVio) {
        // Mini artificial horizon gauge bottom-right
        const r = 24;
        const cx = w - r - 12;
        const cy = h - r - 12;
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(7,11,17,0.82)';
        ctx.fill();
        ctx.clip();
        ctx.translate(cx, cy);
        ctx.rotate(-rollRad);
        const py = pose.pitchDeg * 0.9;
        ctx.fillStyle = 'rgba(34,211,238,0.16)';
        ctx.fillRect(-r, -r, r * 2, r + py);
        ctx.fillStyle = 'rgba(100,116,139,0.25)';
        ctx.fillRect(-r, py, r * 2, r - py);
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(-r, py); ctx.lineTo(r, py);
        ctx.stroke();
        ctx.restore();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = '#334864';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cx - 8, cy); ctx.lineTo(cx - 2, cy);
        ctx.moveTo(cx + 2, cy); ctx.lineTo(cx + 8, cy);
        ctx.stroke();

        // Top-right IMU metrics
        ctx.fillStyle = 'rgba(6,9,14,0.78)';
        ctx.fillRect(w - 114, 8, 106, 30);
        ctx.font = '600 8.5px "JetBrains Mono", monospace';
        ctx.fillStyle = '#cbd5e1';
        ctx.textAlign = 'left';
        ctx.fillText(`R ${pose.rollDeg.toFixed(1)}°  P ${pose.pitchDeg.toFixed(1)}°`, w - 108, 20);
        ctx.fillStyle = '#67e8f9';
        ctx.fillText(`AZ ${perception.imuAccelZ.toFixed(2)}  G ${perception.imuGyroRateDps}°/s`, w - 108, 32);
      } else {
        // Dotted aviation bore reticle (matching reference camera HUD)
        const cx = w / 2;
        const cy = h / 2;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(cx, cy, 4, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
        for (let k = 1; k <= 5; k++) {
          ctx.fillRect(cx - 5 - k * 6, cy - 0.8, 2, 1.6);
          ctx.fillRect(cx + 3 + k * 6, cy - 0.8, 2, 1.6);
          if (k <= 3) {
            ctx.fillRect(cx - 0.8, cy - 5 - k * 5, 1.6, 2);
            ctx.fillRect(cx - 0.8, cy + 3 + k * 5, 1.6, 2);
          }
        }
      }

      if (isSmoke) {
        ctx.font = '600 9px "JetBrains Mono", monospace';
        const warn = 'LOW-LUX / LOW-TEXTURE — VIO STARVED';
        const ww = ctx.measureText(warn).width + 14;
        ctx.fillStyle = 'rgba(68, 38, 5, 0.88)';
        ctx.strokeStyle = '#f59e0b';
        ctx.fillRect(w / 2 - ww / 2, h - 26, ww, 18);
        ctx.strokeRect(w / 2 - ww / 2, h - 26, ww, 18);
        ctx.fillStyle = '#fde68a';
        ctx.textAlign = 'center';
        ctx.fillText(warn, w / 2, h - 14);
      }
    };

    const drawFlowTof = (
      ctx: CanvasRenderingContext2D,
      w: number,
      h: number,
      tel: TelemetrySnapshot,
      offX: number,
      offY: number
    ) => {
      const { opticalFlow, downwardTof } = tel.perception;
      const isActiveNav = tel.navSource === 'FLOW_TOF_FALLBACK';
      const fieldW = w - 76;

      ctx.fillStyle = '#070b11';
      ctx.fillRect(0, 0, w, h);

      // Scrolling downward-facing concrete optical surface tile grid
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, fieldW, h);
      ctx.clip();

      const step = 28;
      const sx0 = ((offX % step) + step) % step;
      const sy0 = ((offY % step) + step) % step;
      ctx.strokeStyle = 'rgba(51, 72, 98, 0.34)';
      ctx.lineWidth = 1;
      for (let x = sx0; x < fieldW; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = sy0; y < h; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(fieldW, y);
        ctx.stroke();
      }

      // 5x4 Optical flow vector grid
      const cols = 5;
      const rows = 4;
      const vecColor = isActiveNav ? '#fbbf24' : '#22d3ee';
      const vxPx = clamp(opticalFlow.vx * 24, -22, 22);
      const vyPx = clamp(-opticalFlow.vy * 24, -22, 22);

      for (let r = 1; r <= rows; r++) {
        for (let c = 1; c <= cols; c++) {
          const px = (c / (cols + 1)) * fieldW;
          const py = (r / (rows + 1)) * h;
          ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
          ctx.beginPath();
          ctx.arc(px, py, 1.8, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = vecColor;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + vxPx, py + vyPx);
          ctx.stroke();
        }
      }

      // Center resultant velocity vector & reticle ring
      const cx = fieldW / 2;
      const cy = h / 2;
      ctx.strokeStyle = 'rgba(100, 126, 158, 0.4)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(cx, cy, 40, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = isActiveNav ? '#f59e0b' : '#10b981';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + vxPx * 1.9, cy + vyPx * 1.9);
      ctx.stroke();
      ctx.fillStyle = isActiveNav ? '#fde68a' : '#6ee7b7';
      ctx.beginPath();
      ctx.arc(cx + vxPx * 1.9, cy + vyPx * 1.9, 3.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 9.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(
        `VX ${opticalFlow.vx >= 0 ? '+' : ''}${opticalFlow.vx.toFixed(2)}   VY ${opticalFlow.vy >= 0 ? '+' : ''}${opticalFlow.vy.toFixed(2)}`,
        10,
        h - 10
      );
      ctx.restore();

      // Right-hand Vertical Downward ToF Rangefinder Beam Column
      ctx.fillStyle = '#090e15';
      ctx.fillRect(fieldW, 0, 76, h);
      ctx.strokeStyle = '#1c2838';
      ctx.beginPath();
      ctx.moveTo(fieldW + 0.5, 0);
      ctx.lineTo(fieldW + 0.5, h);
      ctx.stroke();

      const colTop = 26;
      const colBot = h - 30;
      const colH = Math.max(20, colBot - colTop);
      const frac = clamp(downwardTof.rangeM / 3.5, 0, 1);
      const droneY = colBot - frac * colH;
      const midX = fieldW + 38;

      ctx.fillStyle = '#64748b';
      ctx.font = '700 8.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('TOF AGL', midX, 16);

      // Floor bar
      ctx.fillStyle = '#334862';
      ctx.fillRect(fieldW + 12, colBot, 52, 3);

      // Laser beam
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 2]);
      ctx.beginPath();
      ctx.moveTo(midX, droneY + 5);
      ctx.lineTo(midX, colBot);
      ctx.stroke();
      ctx.setLineDash([]);

      // Drone bar icon
      ctx.fillStyle = isActiveNav ? '#fbbf24' : '#22d3ee';
      ctx.fillRect(midX - 15, droneY, 30, 5);

      ctx.fillStyle = '#6ee7b7';
      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.fillText(`${downwardTof.rangeM.toFixed(2)}m`, midX, h - 10);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const { perception, navSource, pose } = telemetry;
  const isFallback = navSource === 'FLOW_TOF_FALLBACK';
  const hdg = Math.round(headingDegFromYaw(pose.yawRad));
  const cleanStreamUrl = streamUrl.trim();
  const isLiveStreamActive =
    dataSource === 'LIVE' &&
    liveConnected &&
    cleanStreamUrl.length > 0 &&
    !streamError &&
    feedMode !== 'FLOW_TOF';

  const feedHeaderLabel =
    feedMode === 'STEREO_DEPTH'
      ? 'OAK-D DEPTH'
      : feedMode === 'VIO_IMU'
        ? `VIO · ${perception.featureCount}p`
        : feedMode === 'FLOW_TOF'
          ? isFallback
            ? 'FLOW · ACTIVE'
            : 'FLOW · STBY'
          : 'OAK-D RGB';

  return (
    <div className="flex flex-col gap-2 w-[232px] select-none pointer-events-auto">
      {/* Floating Card 1: Altitude + Live OAK-D Viewport + Heading */}
      <div className="gcs-hud-card rounded-xl p-2.5 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="h-7 w-7 rounded-lg bg-[#24272d] flex items-center justify-center text-[#9ba1ab]">
              <Mountain className="h-3.5 w-3.5" />
            </div>
            <div className="leading-tight">
              <div className="text-[10.5px] text-[#8c929c]">Altitude AGL</div>
              <div className="text-[12.5px] font-semibold text-[#f1f3f5] tabular-nums">
                {pose.z.toFixed(2)} m
              </div>
            </div>
          </div>
          {!telemetry.links.oakd.connected && (
            <WifiOff className="h-3.5 w-3.5 text-red-400" />
          )}
        </div>

        {/* Live Raycasted Camera Viewport or Live MJPEG Stream */}
        <div
          ref={containerRef}
          className="relative h-[138px] w-full rounded-lg bg-[#0d0f12] overflow-hidden border border-white/[0.08]"
        >
          {isLiveStreamActive && (
            <img
              src={cleanStreamUrl}
              alt="OAK-D Lite Live Stream"
              onError={() => setStreamError(true)}
              className="w-full h-full object-contain bg-[#070a0f]"
            />
          )}

          {isLiveStreamActive && showBoxes && liveDetections.length > 0 && (
            <div className="pointer-events-none absolute inset-0">
              {liveDetections.map((det, idx) => {
                const isNorm = det.x2 <= 1.05 && det.y2 <= 1.05;
                const leftPct = clamp(isNorm ? det.x1 * 100 : (det.x1 / 640) * 100, 0, 100);
                const topPct = clamp(isNorm ? det.y1 * 100 : (det.y1 / 480) * 100, 0, 100);
                const widthPct = clamp(
                  (isNorm ? det.x2 * 100 : (det.x2 / 640) * 100) - leftPct,
                  2,
                  100 - leftPct,
                );
                const heightPct = clamp(
                  (isNorm ? det.y2 * 100 : (det.y2 / 480) * 100) - topPct,
                  2,
                  100 - topPct,
                );
                return (
                  <div
                    key={`${det.label}-${idx}`}
                    style={{
                      left: `${leftPct}%`,
                      top: `${topPct}%`,
                      width: `${widthPct}%`,
                      height: `${heightPct}%`,
                    }}
                    className="absolute border border-emerald-400 bg-emerald-500/10"
                  >
                    <span className="absolute -top-4 left-0 whitespace-nowrap rounded bg-emerald-500/90 px-1 text-[8px] font-mono font-bold text-[#07100c]">
                      {det.label} {Math.round(det.conf * (det.conf <= 1 ? 100 : 1))}%
                      {det.depthM !== undefined ? ` · ${det.depthM.toFixed(1)}m` : ''}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          <canvas ref={canvasRef} className={isLiveStreamActive ? 'hidden' : 'w-full h-full block'} />

          {/* Clean non-overlapping top overlay header bar */}
          <div className="absolute top-0 inset-x-0 px-1.5 py-1 bg-[#0b0d10]/80 backdrop-blur-sm border-b border-white/[0.06] flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1 min-w-0">
              <span
                className={`shrink-0 font-mono text-[8.5px] font-semibold tracking-tight truncate max-w-[74px] ${
                  perception.vioStatus === 'LOST' ? 'text-amber-300' : 'text-[#d5d8de]'
                }`}
                title={`${feedHeaderLabel} · ${perception.modelName}`}
              >
                {feedHeaderLabel}
              </span>
              <span
                className={`shrink-0 rounded px-1 py-0.5 font-mono text-[7.5px] font-semibold tracking-tight ${
                  isLiveStreamActive
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'bg-white/[0.06] text-[#9ba1ab] border border-white/[0.08]'
                }`}
                title={isLiveStreamActive ? `Streaming ${cleanStreamUrl}` : 'Simulated OAK-D Lite feed'}
              >
                {isLiveStreamActive ? 'LIVE' : 'SIM'}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <span className="shrink-0 font-mono text-[8.5px] tabular-nums text-[#9ba1ab]">
                {perception.fps.toFixed(0)} FPS
              </span>
              {(feedMode === 'RGB_AI' || feedMode === 'STEREO_DEPTH') && telemetry.links.oakd.connected && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowBoxes((v) => !v)}
                    title="Toggle AI bounding boxes"
                    className={`shrink-0 inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[8.5px] font-medium border transition-colors ${
                      showBoxes
                        ? 'bg-[#181a1d]/90 text-[#8fa8e8] border-[#8fa8e8]/45'
                        : 'bg-[#181a1d]/70 text-[#7a808a] border-white/[0.08]'
                    }`}
                  >
                    <Scan className="h-2.5 w-2.5" />
                    AI
                  </button>
                  {feedMode === 'RGB_AI' && (
                    <button
                      type="button"
                      onClick={() => setShowFeaturesOverlay((v) => !v)}
                      title="Toggle VIO keypoints"
                      className={`shrink-0 inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[8.5px] font-medium border transition-colors ${
                        showFeaturesOverlay
                          ? 'bg-[#181a1d]/90 text-[#e59a6e] border-[#e59a6e]/45'
                          : 'bg-[#181a1d]/70 text-[#7a808a] border-white/[0.08]'
                      }`}
                    >
                      <Sparkles className="h-2.5 w-2.5" />
                      Pts
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Compact Feed Switcher */}
        <div className="grid grid-cols-4 gap-1 bg-[#141619] rounded-lg p-0.5 border border-white/[0.06] text-[10px]">
          {FEED_TABS.map((tab) => {
            const active = feedMode === tab.id;
            const highlightFallback = tab.id === 'FLOW_TOF' && isFallback && !active;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onFeedModeChange(tab.id)}
                className={`py-1 rounded-md font-medium transition-colors ${
                  active
                    ? tab.id === 'FLOW_TOF' && isFallback
                      ? 'bg-[#e59a6e] text-[#17191d]'
                      : 'bg-[#2a2e36] text-white'
                    : highlightFallback
                      ? 'text-[#e59a6e]'
                      : 'text-[#8c929c] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Bearing / Heading Row */}
        <div className="flex items-center justify-between pt-1 border-t border-white/[0.06]">
          <div className="flex items-center gap-2">
            <div className="h-7 w-7 rounded-lg bg-[#24272d] flex items-center justify-center text-[#9ba1ab]">
              <Compass className="h-3.5 w-3.5" />
            </div>
            <div className="leading-tight">
              <div className="text-[10.5px] text-[#8c929c]">Bearing</div>
              <div className="text-[12px] font-semibold text-[#f1f3f5] tabular-nums">
                {hdg}° · {perception.vioStatus}
              </div>
            </div>
          </div>
          <span className="text-[10px] text-[#7a808a] tabular-nums">
            {perception.fps.toFixed(0)} fps
          </span>
        </div>
      </div>

      {/* Floating Card 2: Stacked Telemetry Metrics (matching Photo 1 & 2) */}
      <div className="gcs-hud-card rounded-xl p-2.5 space-y-2">
        <div className="flex items-center gap-2">
          <div className="h-7 w-7 rounded-lg bg-[#24272d] flex items-center justify-center text-[#9ba1ab]">
            <MapPin className="h-3.5 w-3.5" />
          </div>
          <div className="leading-tight">
            <div className="text-[10.5px] text-[#8c929c]">Home Distance</div>
            <div className="text-[12px] font-semibold text-[#f1f3f5] tabular-nums">
              {telemetry.distFromHomeM.toFixed(2)} m
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="h-7 w-7 rounded-lg bg-[#24272d] flex items-center justify-center text-[#9ba1ab]">
            <Navigation className="h-3.5 w-3.5" />
          </div>
          <div className="leading-tight">
            <div className="text-[10.5px] text-[#8c929c]">Downward ToF</div>
            <div className="text-[12px] font-semibold text-[#f1f3f5] tabular-nums">
              {perception.downwardTof.rangeM.toFixed(2)} m
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="h-7 w-7 rounded-lg bg-[#24272d] flex items-center justify-center text-[#9ba1ab]">
            <Gauge className="h-3.5 w-3.5" />
          </div>
          <div className="leading-tight">
            <div className="text-[10.5px] text-[#8c929c]">Ground speed</div>
            <div className="text-[12px] font-semibold text-[#f1f3f5] tabular-nums">
              {pose.groundSpeed.toFixed(2)} m/s
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="h-7 w-7 rounded-lg bg-[#24272d] flex items-center justify-center text-[#9ba1ab]">
            <Sparkles className="h-3.5 w-3.5" />
          </div>
          <div className="leading-tight">
            <div className="text-[10.5px] text-[#8c929c]">VIO Drift / Lux</div>
            <div className="text-[12px] font-semibold text-[#f1f3f5] tabular-nums">
              {perception.accumulatedDriftM.toFixed(2)} m · {perception.ambientLux} lx
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
