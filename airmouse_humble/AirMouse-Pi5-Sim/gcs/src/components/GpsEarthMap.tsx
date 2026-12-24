import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  Crosshair,
  Globe,
  Layers,
  LocateFixed,
  Navigation,
  Radar,
  Satellite,
  Send,
  Settings2,
  X,
} from 'lucide-react';
import type { GlobalPose, HomeGlobalPosition, TelemetrySnapshot } from '../types/gcs';

const DEFAULT_ONLINE_TILES =
  'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg';
const DEFAULT_OFFLINE_TILES = 'http://192.168.0.10:8081/tiles/{z}/{x}/{y}.jpg';
const TILE_URL_STORAGE_KEY = 'roxx-gcs-earth-tile-url-v1';

function loadSavedTileUrl(): string {
  try {
    return localStorage.getItem(TILE_URL_STORAGE_KEY) || DEFAULT_ONLINE_TILES;
  } catch {
    return DEFAULT_ONLINE_TILES;
  }
}

function fixTypeLabel(fixType: number): string {
  switch (fixType) {
    case 0:
      return 'NO GPS';
    case 1:
      return 'NO FIX';
    case 2:
      return '2D FIX';
    case 3:
      return '3D FIX';
    case 4:
      return 'DGPS';
    case 5:
      return 'RTK FLT';
    case 6:
      return 'RTK FIX';
    default:
      return `FIX ${fixType}`;
  }
}

interface GpsEarthMapProps {
  telemetry: TelemetrySnapshot;
  globalPose: GlobalPose | null;
  lastKnownGlobalPose: GlobalPose | null;
  homePosition: HomeGlobalPosition | null;
  globalTrail: Array<[number, number]>;
  simGpsActive: boolean;
  onToggleSimGps: () => void;
  onSwitchToSlam: () => void;
  onSendGuidedGlobalWaypoint: (lat: number, lon: number, altRelM: number) => void;
}

export const GpsEarthMap: React.FC<GpsEarthMapProps> = ({
  telemetry,
  globalPose,
  lastKnownGlobalPose,
  homePosition,
  globalTrail,
  simGpsActive,
  onToggleSimGps,
  onSwitchToSlam,
  onSendGuidedGlobalWaypoint,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const droneMarkerRef = useRef<maplibregl.Marker | null>(null);
  const droneArrowElRef = useRef<HTMLDivElement | null>(null);
  const homeMarkerRef = useRef<maplibregl.Marker | null>(null);
  const pendingWpMarkerRef = useRef<maplibregl.Marker | null>(null);
  const activeWpMarkerRef = useRef<maplibregl.Marker | null>(null);

  const [tileUrl, setTileUrl] = useState<string>(loadSavedTileUrl);
  const [tileConfigOpen, setTileConfigOpen] = useState(false);
  const [followDrone, setFollowDrone] = useState(true);
  const [clickToFlyArmed, setClickToFlyArmed] = useState(false);
  const [pendingTarget, setPendingTarget] = useState<{ lat: number; lon: number } | null>(null);
  const [targetAltM, setTargetAltM] = useState('5.0');
  const [activeGuidedTarget, setActiveGuidedTarget] = useState<{ lat: number; lon: number; alt: number } | null>(
    null,
  );
  const [mapReady, setMapReady] = useState(false);

  const clickToFlyArmedRef = useRef(clickToFlyArmed);
  clickToFlyArmedRef.current = clickToFlyArmed;

  const activePose = globalPose ?? lastKnownGlobalPose;

  // Initialize MapLibre GL instance
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    const initCenter: [number, number] = activePose
      ? [activePose.lon, activePose.lat]
      : homePosition
        ? [homePosition.lon, homePosition.lat]
        : [77.5946, 12.9716];

    const map = new maplibregl.Map({
      container,
      style: {
        version: 8,
        sources: {
          'sat-raster': {
            type: 'raster',
            tiles: [tileUrl],
            tileSize: 256,
            maxzoom: 19,
            attribution: 'ROXX GCS Earth Map',
          },
        },
        layers: [
          {
            id: 'sat-background',
            type: 'background',
            paint: { 'background-color': '#0b0e14' },
          },
          {
            id: 'sat-raster-layer',
            type: 'raster',
            source: 'sat-raster',
            paint: { 'raster-opacity': 0.96 },
          },
        ],
      },
      center: initCenter,
      zoom: activePose || homePosition ? 18 : 3,
      attributionControl: false,
    });

    map.on('load', () => {
      map.addSource('drone-trail', {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [],
          },
        },
      });
      map.addLayer({
        id: 'drone-trail-line',
        type: 'line',
        source: 'drone-trail',
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
        },
        paint: {
          'line-color': '#60a5fa',
          'line-width': 3,
          'line-opacity': 0.9,
        },
      });
      setMapReady(true);
    });

    map.on('dragstart', () => {
      setFollowDrone(false);
    });

    map.on('click', (e: maplibregl.MapMouseEvent) => {
      if (!clickToFlyArmedRef.current) return;
      setPendingTarget({ lat: e.lngLat.lat, lon: e.lngLat.lng });
      setClickToFlyArmed(false);
    });

    // Drone marker DOM
    const droneEl = document.createElement('div');
    droneEl.className = 'relative flex items-center justify-center w-9 h-9 pointer-events-none';
    const arrowEl = document.createElement('div');
    arrowEl.className = 'w-8 h-8 flex items-center justify-center transition-transform duration-75';
    arrowEl.innerHTML = `
      <svg viewBox="0 0 32 32" class="w-7 h-7 drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]">
        <polygon points="16,2 27,27 16,21 5,27" fill="#38bdf8" stroke="#0b0e14" stroke-width="2" stroke-linejoin="round"/>
      </svg>
    `;
    droneEl.appendChild(arrowEl);
    droneArrowElRef.current = arrowEl;

    const droneMarker = new maplibregl.Marker({ element: droneEl, anchor: 'center' })
      .setLngLat(initCenter)
      .addTo(map);
    droneMarkerRef.current = droneMarker;

    mapRef.current = map;

    const ro = new ResizeObserver(() => {
      map.resize();
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      setMapReady(false);
      droneMarker.remove();
      homeMarkerRef.current?.remove();
      pendingWpMarkerRef.current?.remove();
      activeWpMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
    // Re-init map when tileUrl changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tileUrl]);

  // Update drone marker, heading, and follow-drone camera
  useEffect(() => {
    const map = mapRef.current;
    const marker = droneMarkerRef.current;
    if (!map || !marker || !activePose) return;

    marker.setLngLat([activePose.lon, activePose.lat]);
    if (droneArrowElRef.current) {
      droneArrowElRef.current.style.transform = `rotate(${activePose.headingDeg}deg)`;
    }
    if (followDrone) {
      map.easeTo({
        center: [activePose.lon, activePose.lat],
        zoom: Math.max(map.getZoom(), 17.5),
        duration: 250,
      });
    }
  }, [activePose, followDrone]);

  // Update breadcrumb trail GeoJSON
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource('drone-trail') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    src.setData({
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: globalTrail,
      },
    });
  }, [globalTrail, mapReady]);

  // Update Home Marker (H)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!homePosition) {
      homeMarkerRef.current?.remove();
      homeMarkerRef.current = null;
      return;
    }

    if (!homeMarkerRef.current) {
      const el = document.createElement('div');
      el.className =
        'w-6 h-6 rounded-full bg-emerald-500 border-2 border-[#0b0e14] text-[#07130d] font-mono font-bold text-[11px] flex items-center justify-center shadow-lg';
      el.textContent = 'H';
      homeMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([homePosition.lon, homePosition.lat])
        .addTo(map);
    } else {
      homeMarkerRef.current.setLngLat([homePosition.lon, homePosition.lat]);
    }
  }, [homePosition, tileUrl]);

  // Update Pending & Active Guided Waypoint markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    pendingWpMarkerRef.current?.remove();
    pendingWpMarkerRef.current = null;
    if (pendingTarget) {
      const el = document.createElement('div');
      el.className =
        'w-5 h-5 rounded-full bg-amber-400 border-2 border-[#0b0e14] shadow-lg animate-pulse';
      pendingWpMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([pendingTarget.lon, pendingTarget.lat])
        .addTo(map);
    }
  }, [pendingTarget, tileUrl]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    activeWpMarkerRef.current?.remove();
    activeWpMarkerRef.current = null;
    if (activeGuidedTarget) {
      const el = document.createElement('div');
      el.className =
        'px-1.5 py-0.5 rounded bg-sky-500 border border-[#0b0e14] text-[9px] font-mono font-bold text-[#07111a] shadow-lg';
      el.textContent = `WP ${activeGuidedTarget.alt.toFixed(0)}m`;
      activeWpMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([activeGuidedTarget.lon, activeGuidedTarget.lat])
        .addTo(map);
    }
  }, [activeGuidedTarget, tileUrl]);

  const handleSaveTileUrl = (nextUrl: string) => {
    const trimmed = nextUrl.trim() || DEFAULT_ONLINE_TILES;
    setTileUrl(trimmed);
    try {
      localStorage.setItem(TILE_URL_STORAGE_KEY, trimmed);
    } catch {
      // ignore storage errors
    }
  };

  const handleConfirmGuided = () => {
    if (!pendingTarget) return;
    const alt = Math.max(0.5, Number.parseFloat(targetAltM) || 5.0);
    onSendGuidedGlobalWaypoint(pendingTarget.lat, pendingTarget.lon, alt);
    setActiveGuidedTarget({ lat: pendingTarget.lat, lon: pendingTarget.lon, alt });
    setPendingTarget(null);
  };

  const gs = telemetry.pose.groundSpeed;
  const vs = telemetry.pose.vz;
  const fixText = activePose ? fixTypeLabel(activePose.fixType) : 'NO GPS';
  const satCount = activePose ? activePose.satellites : 0;

  const isOnlinePreset = useMemo(() => tileUrl === DEFAULT_ONLINE_TILES, [tileUrl]);

  return (
    <div className="relative h-full w-full bg-[#0b0e14] overflow-hidden">
      {/* MapLibre GL Canvas */}
      <div
        ref={mapContainerRef}
        className={`h-full w-full ${clickToFlyArmed ? 'cursor-crosshair' : ''}`}
      />

      {/* Mission Planner HUD Strip (offset below Map Mode Switcher & right of VisionPanel) */}
      <div className="pointer-events-none absolute top-12 left-[256px] right-3 z-10 flex flex-wrap items-start justify-between gap-2">
        <div className="pointer-events-auto gcs-hud-card rounded-xl px-3 py-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10.5px] tabular-nums">
          <div>
            <span className="text-[#7a808a] mr-1">LAT</span>
            <span className="text-[#f1f3f5] font-semibold">
              {activePose ? activePose.lat.toFixed(6) : '---.------'}
            </span>
          </div>
          <div>
            <span className="text-[#7a808a] mr-1">LON</span>
            <span className="text-[#f1f3f5] font-semibold">
              {activePose ? activePose.lon.toFixed(6) : '---.------'}
            </span>
          </div>
          <div>
            <span className="text-[#7a808a] mr-1">ALT(REL)</span>
            <span className="text-sky-300 font-semibold">
              {activePose ? `${activePose.altRelM.toFixed(1)}m` : `${telemetry.pose.z.toFixed(1)}m`}
            </span>
          </div>
          <div>
            <span className="text-[#7a808a] mr-1">GS/VS</span>
            <span className="text-[#f1f3f5]">
              {gs.toFixed(1)} / {vs >= 0 ? '+' : ''}
              {vs.toFixed(1)} m/s
            </span>
          </div>
          <div className="flex items-center gap-1">
            <Satellite className="h-3 w-3 text-emerald-400" />
            <span
              className={`font-semibold ${
                activePose && activePose.fixType >= 3 ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {satCount} SAT · {fixText}
            </span>
          </div>
          <div>
            <span className="rounded bg-white/[0.07] px-1.5 py-0.5 text-[9.5px] font-semibold text-[#e59a6e]">
              {telemetry.flightMode}
            </span>
          </div>
        </div>

        {/* Right Map Controls */}
        <div className="pointer-events-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setFollowDrone((v) => !v);
              if (activePose && mapRef.current) {
                mapRef.current.easeTo({
                  center: [activePose.lon, activePose.lat],
                  zoom: Math.max(mapRef.current.getZoom(), 18),
                });
              }
            }}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium backdrop-blur-md transition-colors ${
              followDrone
                ? 'border-sky-500/45 bg-sky-500/20 text-sky-200'
                : 'border-white/[0.12] bg-[#13151a]/90 text-zinc-300 hover:bg-[#1a1d24]'
            }`}
            title="Follow live drone marker"
          >
            <LocateFixed className="h-3.5 w-3.5" />
            <span>Follow</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setPendingTarget(null);
              setClickToFlyArmed((v) => !v);
            }}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium backdrop-blur-md transition-colors ${
              clickToFlyArmed
                ? 'border-amber-500/55 bg-amber-500/20 text-amber-200 animate-pulse'
                : 'border-white/[0.12] bg-[#13151a]/90 text-zinc-200 hover:bg-[#1a1d24]'
            }`}
            title="Arm click-to-fly GUIDED waypoint selection"
          >
            <Crosshair className="h-3.5 w-3.5 text-amber-400" />
            <span>{clickToFlyArmed ? 'Click Map Target...' : 'Fly-To (GUIDED)'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleSimGps}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium backdrop-blur-md transition-colors ${
              simGpsActive
                ? 'border-emerald-500/45 bg-emerald-500/20 text-emerald-200'
                : 'border-white/[0.12] bg-[#13151a]/90 text-zinc-300 hover:bg-[#1a1d24]'
            }`}
            title="Toggle simulated GPS fix for UI testing"
          >
            <Globe className="h-3.5 w-3.5" />
            <span>{simGpsActive ? 'Sim GPS On' : 'Test Sim GPS Fix'}</span>
          </button>

          <button
            type="button"
            onClick={() => setTileConfigOpen((v) => !v)}
            className="flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#13151a]/90 px-2 py-1.5 text-[11px] text-zinc-300 hover:bg-[#1a1d24] backdrop-blur-md"
            title="Configure Satellite / Offline LAN Tile Server"
          >
            <Settings2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Tile Server Config Popover */}
      {tileConfigOpen && (
        <div className="absolute top-24 right-3 z-20 w-80 gcs-hud-card rounded-xl p-3 space-y-2.5 text-[11px]">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-zinc-100 flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-sky-400" />
              Earth Tile Source
            </span>
            <button
              type="button"
              onClick={() => setTileConfigOpen(false)}
              className="text-zinc-400 hover:text-zinc-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => handleSaveTileUrl(DEFAULT_ONLINE_TILES)}
              className={`rounded border px-2 py-1 text-[10.5px] font-medium ${
                isOnlinePreset
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                  : 'border-white/[0.08] bg-[#121316] text-zinc-400'
              }`}
            >
              Online Satellite
            </button>
            <button
              type="button"
              onClick={() => handleSaveTileUrl(DEFAULT_OFFLINE_TILES)}
              className={`rounded border px-2 py-1 text-[10.5px] font-medium ${
                !isOnlinePreset
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                  : 'border-white/[0.08] bg-[#121316] text-zinc-400'
              }`}
            >
              5 GHz Offline LAN
            </button>
          </div>

          <input
            type="text"
            value={tileUrl}
            onChange={(e) => handleSaveTileUrl(e.target.value)}
            className="w-full rounded border border-white/[0.08] bg-[#0b0e14] px-2 py-1 font-mono text-[10px] text-zinc-100 outline-none"
            placeholder="https://.../{z}/{y}/{x}.jpg"
          />
        </div>
      )}

      {/* No GPS Fix Banner */}
      {!globalPose && (
        <div className="pointer-events-auto absolute top-28 left-1/2 -translate-x-1/2 z-10 max-w-lg w-[92%] rounded-xl border border-amber-500/40 bg-[#14161c]/95 px-3.5 py-2.5 shadow-2xl backdrop-blur-md flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-amber-200">
              <Radar className="h-3.5 w-3.5 text-amber-400" />
              <span>No Live GPS Fix Received</span>
            </div>
            <p className="text-[10.5px] text-zinc-400">
              {lastKnownGlobalPose
                ? `Showing last known position (${lastKnownGlobalPose.lat.toFixed(5)}, ${lastKnownGlobalPose.lon.toFixed(5)}).`
                : 'Indoor GPS-denied operation or waiting for MAVLink GLOBAL_POSITION_INT lock.'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onSwitchToSlam}
              className="rounded-md bg-[#e59a6e] hover:bg-[#eba880] px-2.5 py-1 text-[10.5px] font-semibold text-[#17191d]"
            >
              GPS-DENIED (SLAM)
            </button>
            <button
              type="button"
              onClick={onToggleSimGps}
              className="rounded-md border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-2.5 py-1 text-[10.5px] font-medium text-emerald-200"
            >
              Test Sim GPS Fix
            </button>
          </div>
        </div>
      )}

      {/* Click-to-Fly GUIDED Confirmation Bar */}
      {pendingTarget && (
        <div className="pointer-events-auto absolute bottom-14 left-1/2 -translate-x-1/2 z-20 rounded-xl border border-amber-500/45 bg-[#12151d]/95 px-3.5 py-2.5 shadow-2xl backdrop-blur-md flex flex-wrap items-center gap-3 text-[11px]">
          <div className="flex items-center gap-2">
            <Navigation className="h-4 w-4 text-amber-400" />
            <div className="font-mono">
              <div className="text-zinc-200 font-semibold">
                GUIDED Target: {pendingTarget.lat.toFixed(6)}, {pendingTarget.lon.toFixed(6)}
              </div>
              {telemetry.flightMode !== 'GUIDED' && (
                <div className="text-[10px] text-amber-300">
                  Note: Vehicle is in {telemetry.flightMode} (switch to GUIDED to execute)
                </div>
              )}
            </div>
          </div>

          <label className="flex items-center gap-1 rounded border border-white/[0.1] bg-[#0b0e14] px-2 py-1 font-mono text-[10.5px]">
            <span className="text-zinc-400">Alt(m)</span>
            <input
              type="number"
              step="0.5"
              min="0.5"
              value={targetAltM}
              onChange={(e) => setTargetAltM(e.target.value)}
              className="w-12 bg-transparent text-zinc-100 outline-none"
            />
          </label>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleConfirmGuided}
              className="flex items-center gap-1 rounded-md bg-emerald-500 hover:bg-emerald-400 px-2.5 py-1 font-semibold text-[#07130d]"
            >
              <Send className="h-3 w-3" />
              <span>Confirm Fly-To</span>
            </button>
            <button
              type="button"
              onClick={() => setPendingTarget(null)}
              className="rounded-md border border-white/[0.1] bg-[#1a1d24] px-2 py-1 text-zinc-300 hover:text-white"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
