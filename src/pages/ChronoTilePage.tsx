import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Compass,
  Crosshair,
  Gauge,
  HelpCircle,
  Minus,
  Mouse,
  Pause,
  Play,
  Plus,
  Rewind,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { TileSoundEngine } from '../audio/tileSound';
import {
  BreadcrumbItem,
  ChronotileInstance,
  HudState,
  LandmarkItem,
  TileRecord,
} from '../wasm/chronotileClient';

interface ChronoTilePageProps {
  onNavigate: (path: string) => void;
}

const SLIDER_MIN = -64;
const SLIDER_MAX = 64;

const INITIAL_HUD: HudState = {
  log10Span: 5.72,
  nowScreenY: 0,
  nowScreenX: 0,
  primaryLevel: 5,
  tileCount: 0,
  dotCount: 0,
  soloTileActive: false,
  nowVisible: true,
  autopilotMode: 0,
  centerLabel: 'Initializing WASM...',
  scaleLabel: '—',
  soloLabel: '',
  spanExp: 5,
};

export function ChronoTilePage({ onNavigate }: ChronoTilePageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const clientRef = useRef<ChronotileInstance | null>(null);
  const tilesRef = useRef<TileRecord[]>([]);
  const hoveredTileIdRef = useRef<string | null>(null);
  const pointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const keyboardFocusRef = useRef(false);
  const soundRef = useRef<TileSoundEngine | null>(null);
  if (!soundRef.current) {
    soundRef.current = new TileSoundEngine();
  }
  const wheelModeRef = useRef<'scroll' | 'zoom'>('scroll');
  const holdZoomDirRef = useRef<-1 | 0 | 1>(0);
  const soundEnabledRef = useRef(true);

  const [ready, setReady] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hud, setHud] = useState<HudState>(INITIAL_HUD);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([]);
  const [landmarks, setLandmarks] = useState<LandmarkItem[]>([]);
  const [wasmMicros, setWasmMicros] = useState(0);
  const [wheelMode, setWheelMode] = useState<'scroll' | 'zoom'>('scroll');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [showHint, setShowHint] = useState(true);

  const syncHoverAndSound = useCallback((tiles: TileRecord[], x: number, y: number) => {
    const idx = pickTileIndexAt(tiles, x, y);
    if (idx < 0) {
      hoveredTileIdRef.current = null;
      return;
    }
    const tile = tiles[idx];
    if (tile.idKey !== hoveredTileIdRef.current) {
      hoveredTileIdRef.current = tile.idKey;
      soundRef.current?.playTileSwitch(tile.idKey, tile.levelId);
    }
  }, []);

  useEffect(() => {
    wheelModeRef.current = wheelMode;
  }, [wheelMode]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    soundRef.current?.setEnabled(soundEnabled);
  }, [soundEnabled]);

  useEffect(() => {
    return () => {
      soundRef.current?.dispose();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let rafId = 0;

    ChronotileInstance.create(5.72)
      .then((inst) => {
        if (cancelled) return;
        clientRef.current = inst;
        setReady(true);

        let lastPerf = performance.now();
        let lastUiSync = 0;

        const frame = (nowPerf: number) => {
          if (cancelled || !clientRef.current) return;
          const canvas = canvasRef.current;
          if (!canvas) return;

          const dt = Math.min(0.05, Math.max(0.0, (nowPerf - lastPerf) * 0.001));
          lastPerf = nowPerf;

          const rect = canvas.getBoundingClientRect();
          const vw = Math.max(200, rect.width);
          const vh = Math.max(200, rect.height);
          const dpr = Math.min(window.devicePixelRatio || 1, 2);

          const targetW = Math.round(vw * dpr);
          const targetH = Math.round(vh * dpr);
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }

          if (holdZoomDirRef.current !== 0) {
            clientRef.current.zoomAt(holdZoomDirRef.current * 1.45 * dt, vh * 0.5);
          }

          const t0 = performance.now();
          const count = clientRef.current.tick(dt, Date.now(), vw, vh);
          const tiles = clientRef.current.readTiles(count);
          const curHud = clientRef.current.readHud();
          const curLandmarks = clientRef.current.readLandmarks();
          const t1 = performance.now();

          tilesRef.current = tiles;

          // Keep hover highlight + switch sound reactive even as tiles glide under the pointer or center reticle
          const activePos = pointerPosRef.current ?? (keyboardFocusRef.current ? { x: vw * 0.5, y: vh * 0.5 } : null);
          if (activePos) {
            syncHoverAndSound(tiles, activePos.x, activePos.y);
          }

          if (nowPerf - lastUiSync > 55) {
            lastUiSync = nowPerf;
            setHud(curHud);
            setBreadcrumbs(clientRef.current.readBreadcrumbs());
            setLandmarks(curLandmarks);
            setWasmMicros(Math.max(1, Math.round((t1 - t0) * 1000)));
          }

          const ctx = canvas.getContext('2d');
          if (ctx) {
            drawCanvas(
              ctx,
              vw,
              vh,
              dpr,
              tiles,
              curHud,
              curLandmarks,
              hoveredTileIdRef.current,
              pointerPosRef.current === null && keyboardFocusRef.current,
              soundEnabledRef.current,
              nowPerf
            );
          }

          rafId = requestAnimationFrame(frame);
        };

        rafId = requestAnimationFrame(frame);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to load WebAssembly engine');
        }
      });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, []);

  // Pointer + Pinch + Wheel interactions directly on canvas (infinite 2D all-direction)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const pointers = new Map<number, { x: number; y: number }>();
    let dragActive = false;
    let lastX = 0;
    let lastY = 0;
    let lastMoveTime = 0;
    let velX = 0;
    let velY = 0;
    let lastPinchDist = 0;
    let lastPinchMidX = 0;
    let lastPinchMidY = 0;

    const onPointerDown = (e: PointerEvent) => {
      const client = clientRef.current;
      if (!client) return;
      soundRef.current?.unlock();
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      client.setFling2d(0, 0);
      velX = 0;
      velY = 0;

      const rect = canvas.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      pointerPosRef.current = { x: localX, y: localY };
      keyboardFocusRef.current = false;
      syncHoverAndSound(tilesRef.current, localX, localY);

      if (pointers.size === 1) {
        dragActive = true;
        lastX = e.clientX;
        lastY = e.clientY;
        lastMoveTime = performance.now();
      } else if (pointers.size === 2) {
        dragActive = false;
        const pts = Array.from(pointers.values());
        lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        lastPinchMidX = (pts[0].x + pts[1].x) * 0.5;
        lastPinchMidY = (pts[0].y + pts[1].y) * 0.5;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const client = clientRef.current;
      if (!client) return;

      const rect = canvas.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      pointerPosRef.current = { x: localX, y: localY };
      keyboardFocusRef.current = false;

      if (!pointers.has(e.pointerId)) {
        syncHoverAndSound(tilesRef.current, localX, localY);
        return;
      }

      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size === 2) {
        const pts = Array.from(pointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const midX = (pts[0].x + pts[1].x) * 0.5;
        const midY = (pts[0].y + pts[1].y) * 0.5;
        const localMidX = midX - rect.left;
        const localMidY = midY - rect.top;

        if (lastPinchDist > 8 && dist > 8) {
          const dLog = Math.log10(lastPinchDist / dist) * 1.45;
          client.zoomAt2d(dLog, localMidX, localMidY);
        }
        const panDx = midX - lastPinchMidX;
        const panDy = midY - lastPinchMidY;
        if (Math.abs(panDx) > 0.1 || Math.abs(panDy) > 0.1) {
          client.panPixels2d(panDx, panDy);
        }
        lastPinchDist = dist;
        lastPinchMidX = midX;
        lastPinchMidY = midY;
        return;
      }

      if (dragActive && pointers.size === 1) {
        const now = performance.now();
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        const dt = Math.max(0.004, (now - lastMoveTime) * 0.001);
        client.panPixels2d(dx, dy);
        velX = velX * 0.45 + (dx / dt) * 0.55;
        velY = velY * 0.45 + (dy / dt) * 0.55;
        lastX = e.clientX;
        lastY = e.clientY;
        lastMoveTime = now;
        syncHoverAndSound(tilesRef.current, localX, localY);
      }
    };

    const onPointerUpOrCancel = (e: PointerEvent) => {
      const client = clientRef.current;
      pointers.delete(e.pointerId);
      if (pointers.size < 2) {
        lastPinchDist = 0;
      }
      if (pointers.size === 0 && dragActive && client) {
        dragActive = false;
        if (performance.now() - lastMoveTime < 85 && Math.hypot(velX, velY) > 60) {
          client.setFling2d(velX, velY);
        }
      }
    };

    const onPointerLeave = () => {
      if (pointers.size === 0) {
        pointerPosRef.current = null;
        if (!keyboardFocusRef.current) {
          hoveredTileIdRef.current = null;
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      const client = clientRef.current;
      if (!client) return;
      e.preventDefault();
      soundRef.current?.unlock();

      const rect = canvas.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      pointerPosRef.current = { x: localX, y: localY };
      keyboardFocusRef.current = false;

      const shouldZoom =
        e.ctrlKey || e.metaKey || wheelModeRef.current === 'zoom';

      if (shouldZoom) {
        const dy = Math.sign(e.deltaY) * Math.min(180, Math.abs(e.deltaY));
        const deltaLog = dy * (e.ctrlKey ? 0.0065 : 0.0032);
        client.zoomAt2d(deltaLog, localX, localY);
      } else if (e.shiftKey) {
        // Shift+Wheel pans horizontally left/right
        client.panPixels2d(-e.deltaY * 1.05, 0);
      } else {
        // 2D trackpad/wheel scroll in all directions (top, bottom, left, right)
        client.panPixels2d(-e.deltaX * 1.05, -e.deltaY * 1.05);
      }
    };

    const onDoubleClick = (e: MouseEvent) => {
      const client = clientRef.current;
      if (!client) return;
      soundRef.current?.unlock();
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const idx = pickTileIndexAt(tilesRef.current, x, y);
      if (idx >= 0) {
        client.zoomToTile(idx);
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUpOrCancel);
    canvas.addEventListener('pointercancel', onPointerUpOrCancel);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', onDoubleClick);

    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUpOrCancel);
      canvas.removeEventListener('pointercancel', onPointerUpOrCancel);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('dblclick', onDoubleClick);
    };
  }, [syncHoverAndSound]);

  // Keyboard navigation (4-direction arrows + WASD + zoom + mute)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const client = clientRef.current;
      if (!client) return;
      soundRef.current?.unlock();
      const vh = window.innerHeight || 800;
      const vw = window.innerWidth || 1280;
      if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        client.zoomAt2d(-0.22, vw * 0.5, vh * 0.5);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        client.zoomAt2d(0.22, vw * 0.5, vh * 0.5);
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        keyboardFocusRef.current = true;
        pointerPosRef.current = null;
        client.panPixels2d(0, -120);
      } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        keyboardFocusRef.current = true;
        pointerPosRef.current = null;
        client.panPixels2d(0, 120);
      } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        keyboardFocusRef.current = true;
        pointerPosRef.current = null;
        client.panPixels2d(120, 0);
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        keyboardFocusRef.current = true;
        pointerPosRef.current = null;
        client.panPixels2d(-120, 0);
      } else if (e.key === 'n' || e.key === 'N') {
        client.jumpToNow();
      } else if (e.key === 'm' || e.key === 'M') {
        setSoundEnabled((prev) => !prev);
      } else if (e.key === ' ') {
        e.preventDefault();
        client.setAutopilot(0);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleSliderChange = useCallback((val: number) => {
    clientRef.current?.setLog10Span(val);
  }, []);

  const sliderVal = Math.max(SLIDER_MIN, Math.min(SLIDER_MAX, hud.log10Span));
  const outOfSliderRange = hud.log10Span < SLIDER_MIN || hud.log10Span > SLIDER_MAX;

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-[#05070e] text-slate-100 select-none">
      {/* Full-viewport WASM Render Canvas */}
      <canvas
        ref={canvasRef}
        className="fixed inset-0 block h-full w-full cursor-grab active:cursor-grabbing touch-none"
      />

      {errorMsg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6">
          <div className="max-w-md rounded-2xl border border-rose-500/40 bg-slate-950 p-6 text-center">
            <p className="text-base font-semibold text-rose-300">WASM Initialization Failed</p>
            <p className="mt-2 text-xs font-mono text-slate-400">{errorMsg}</p>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="mt-4 cursor-pointer rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white hover:bg-slate-700"
            >
              Back to Home
            </button>
          </div>
        </div>
      )}

      {/* Top Observatory HUD */}
      <header className="pointer-events-none fixed top-0 right-0 left-0 z-20 p-3 sm:p-4">
        <div className="pointer-events-auto mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-800/80 bg-[#060913]/85 px-3.5 py-2.5 shadow-xl shadow-black/40 backdrop-blur-md">
          {/* Left: Back + Brand */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/90 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-400/50 hover:text-cyan-200"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Lab Home</span>
            </button>

            <div className="flex items-center gap-2">
              <span className="text-sm font-bold tracking-tight text-white">ChronoTile</span>
              <span className="hidden rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-mono text-cyan-200 sm:inline">
                RUST WASM
              </span>
            </div>
          </div>

          {/* Center: Exact Time & Scale Readout */}
          <div className="flex flex-col items-start sm:items-center">
            <div className="text-xs font-mono font-semibold text-cyan-200 sm:text-sm">
              {hud.centerLabel}
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400">
              <span>{hud.scaleLabel}</span>
              <span className="text-slate-600">•</span>
              <span className="text-emerald-300/90">10^{hud.log10Span.toFixed(2)} s</span>
            </div>
          </div>

          {/* Right: Telemetry Pill */}
          <div className="hidden items-center gap-2 text-[11px] font-mono text-slate-300 lg:flex">
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1">
              <Gauge className="h-3.5 w-3.5 text-cyan-300" />
              <span>{ready ? `${wasmMicros} µs` : 'loading'}</span>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1">
              {hud.tileCount} tiles · {hud.dotCount} dots
            </div>
          </div>
        </div>

        {/* Depth Breadcrumb Bar */}
        {breadcrumbs.length > 0 && (
          <div className="pointer-events-auto mx-auto mt-2 flex max-w-fit items-center gap-1 overflow-x-auto rounded-full border border-slate-800/80 bg-[#060913]/80 px-3 py-1 text-[11px] font-mono text-slate-300 backdrop-blur-md no-scrollbar">
            <span className="mr-1 text-slate-500">SCALE:</span>
            {breadcrumbs.map((bc, idx) => (
              <div key={bc.levelId} className="flex items-center gap-1">
                {idx > 0 && <span className="text-slate-600">›</span>}
                <button
                  type="button"
                  onClick={() => clientRef.current?.zoomToLevel(bc.levelId)}
                  className={`cursor-pointer rounded-full px-2 py-0.5 transition ${
                    bc.levelId === hud.primaryLevel
                      ? 'bg-cyan-500/20 font-semibold text-cyan-200 ring-1 ring-cyan-400/40'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {bc.label}
                </button>
              </div>
            ))}
          </div>
        )}
      </header>

      {/* Solo Tile Indicator when one tile expands past full screen */}
      {hud.soloTileActive && hud.soloLabel && (
        <div className="pointer-events-none fixed top-28 left-4 z-20 hidden items-center gap-2 rounded-full border border-cyan-400/30 bg-[#060913]/80 px-3 py-1 text-xs font-mono text-cyan-100 backdrop-blur sm:inline-flex">
          <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
          <span>INSIDE: {hud.soloLabel}</span>
        </div>
      )}

      {/* Right Floating Zoom & Autopilot Control Rail */}
      <aside className="fixed top-1/2 right-3 z-20 flex -translate-y-1/2 flex-col items-center gap-2 rounded-2xl border border-slate-800/85 bg-[#060913]/88 p-2 shadow-2xl shadow-black/60 backdrop-blur-md sm:right-4">
        <button
          type="button"
          title="Zoom In (hold for infinite dive)"
          onPointerDown={() => {
            holdZoomDirRef.current = -1;
          }}
          onPointerUp={() => {
            holdZoomDirRef.current = 0;
          }}
          onPointerLeave={() => {
            holdZoomDirRef.current = 0;
          }}
          onClick={() => clientRef.current?.zoomAt(-0.35, (window.innerHeight || 800) * 0.5)}
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-cyan-200 transition hover:border-cyan-400/60 hover:bg-cyan-500/15"
        >
          <Plus className="h-4 w-4" />
        </button>

        {/* Logarithmic Zoom Slider (-64 to +64) */}
        <div className="relative flex h-36 w-8 items-center justify-center py-1">
          <input
            type="range"
            aria-label="Logarithmic Time Scale"
            min={SLIDER_MIN}
            max={SLIDER_MAX}
            step={0.05}
            value={sliderVal}
            onChange={(e) => handleSliderChange(parseFloat(e.target.value))}
            className="h-1.5 w-32 -rotate-90 cursor-pointer accent-cyan-400"
          />
        </div>

        <button
          type="button"
          title="Zoom Out (hold for infinite pull-out)"
          onPointerDown={() => {
            holdZoomDirRef.current = 1;
          }}
          onPointerUp={() => {
            holdZoomDirRef.current = 0;
          }}
          onPointerLeave={() => {
            holdZoomDirRef.current = 0;
          }}
          onClick={() => clientRef.current?.zoomAt(0.35, (window.innerHeight || 800) * 0.5)}
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-cyan-200 transition hover:border-cyan-400/60 hover:bg-cyan-500/15"
        >
          <Minus className="h-4 w-4" />
        </button>

        {outOfSliderRange && (
          <span className="rounded bg-violet-500/20 px-1 py-0.5 text-[9px] font-mono text-violet-200">
            ∞{hud.spanExp}
          </span>
        )}

        <div className="my-0.5 h-px w-5 bg-slate-800" />

        {/* Autopilot Controls */}
        <button
          type="button"
          title="Autopilot: Dive In continuously"
          onClick={() =>
            clientRef.current?.setAutopilot(hud.autopilotMode === -1 ? 0 : -1)
          }
          className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border text-xs transition ${
            hud.autopilotMode === -1
              ? 'border-cyan-400 bg-cyan-500/25 text-cyan-200'
              : 'border-slate-800 bg-slate-900/90 text-slate-300 hover:border-slate-600'
          }`}
        >
          <Play className="h-3.5 w-3.5 rotate-90" />
        </button>

        <button
          type="button"
          title="Pause Autopilot"
          onClick={() => clientRef.current?.setAutopilot(0)}
          className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border text-xs transition ${
            hud.autopilotMode === 0
              ? 'border-slate-700 bg-slate-800 text-slate-200'
              : 'border-slate-800 bg-slate-900/90 text-slate-400 hover:text-white'
          }`}
        >
          <Pause className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          title="Autopilot: Pull Out continuously"
          onClick={() =>
            clientRef.current?.setAutopilot(hud.autopilotMode === 1 ? 0 : 1)
          }
          className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border text-xs transition ${
            hud.autopilotMode === 1
              ? 'border-amber-400 bg-amber-500/25 text-amber-200'
              : 'border-slate-800 bg-slate-900/90 text-slate-300 hover:border-slate-600'
          }`}
        >
          <Rewind className="h-3.5 w-3.5 rotate-90" />
        </button>

        <div className="my-0.5 h-px w-5 bg-slate-800" />

        {/* Wheel Mode Toggle */}
        <button
          type="button"
          title={`Mouse wheel mode: ${wheelMode}. Ctrl+Wheel always zooms.`}
          onClick={() => setWheelMode((m) => (m === 'scroll' ? 'zoom' : 'scroll'))}
          className="flex flex-col items-center gap-0.5 rounded-lg border border-slate-800 bg-slate-900/90 px-1.5 py-1.5 text-[9px] font-mono text-slate-300 transition hover:border-cyan-400/50 hover:text-cyan-200 cursor-pointer"
        >
          <Mouse className="h-3.5 w-3.5" />
          <span>{wheelMode === 'scroll' ? 'SCRL' : 'ZOOM'}</span>
        </button>

        {/* Sound Toggle */}
        <button
          type="button"
          title={soundEnabled ? 'Mute tile switch sound (M)' : 'Enable tile switch sound (M)'}
          onClick={() => {
            soundRef.current?.unlock();
            setSoundEnabled((prev) => !prev);
          }}
          className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border transition ${
            soundEnabled
              ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
              : 'border-slate-800 bg-slate-900/90 text-slate-500 hover:text-slate-300'
          }`}
        >
          {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
        </button>

        {/* Jump to NOW */}
        <button
          type="button"
          title="Jump back to NOW (N)"
          onClick={() => clientRef.current?.jumpToNow()}
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 transition hover:bg-emerald-500/25"
        >
          <Crosshair className="h-4 w-4" />
        </button>
      </aside>

      {/* Bottom Landmark Jump Dock + Hint */}
      <footer className="pointer-events-none fixed right-0 bottom-0 left-0 z-20 p-3 sm:p-4">
        <div className="mx-auto flex max-w-5xl flex-col items-center gap-2">
          {showHint && (
            <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-slate-700/80 bg-[#060913]/90 px-3.5 py-1.5 text-[11px] text-slate-300 shadow-lg backdrop-blur">
              <HelpCircle className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
              <span>
                Drag or arrow-pan endlessly in all directions (top, bottom, left, right) •{' '}
                <span className="text-cyan-200">Ctrl+Wheel</span> / Pinch to zoom •{' '}
                <span className="text-emerald-200">Hover</span> squares for highlight &amp; sound
              </span>
              <button
                type="button"
                aria-label="Dismiss hint"
                onClick={() => setShowHint(false)}
                className="ml-1 cursor-pointer text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="pointer-events-auto flex max-w-full items-center gap-1.5 overflow-x-auto rounded-2xl border border-slate-800/85 bg-[#060913]/88 px-3 py-2 shadow-xl shadow-black/50 backdrop-blur-md no-scrollbar">
            <Compass className="mr-1 h-4 w-4 shrink-0 text-slate-400" />
            {landmarks.map((lm) => (
              <button
                key={lm.index}
                type="button"
                onClick={() => clientRef.current?.jumpToLandmark(lm.index)}
                className={`shrink-0 cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-mono transition ${
                  lm.isNow
                    ? 'border border-emerald-400/45 bg-emerald-500/20 font-semibold text-emerald-200 hover:bg-emerald-500/30'
                    : 'border border-slate-800 bg-slate-900/80 text-slate-300 hover:border-cyan-400/50 hover:text-cyan-200'
                }`}
              >
                <span>{lm.name}</span>
                {!lm.isNow && <span className="ml-1.5 text-slate-500">{lm.era}</span>}
              </button>
            ))}
          </div>
        </div>
      </footer>
    </div>
  );
}

function pickTileIndexAt(tiles: TileRecord[], x: number, y: number): number {
  // Prefer visible square tiles over collapsed dots so hovering inside a square stays stable
  for (let i = tiles.length - 1; i >= 0; i--) {
    const t = tiles[i];
    if (
      t.morphT >= 0.35 &&
      y >= t.yTop &&
      y <= t.yBottom &&
      x >= t.xLeft &&
      x <= t.xLeft + t.width
    ) {
      return i;
    }
  }
  for (let i = tiles.length - 1; i >= 0; i--) {
    const t = tiles[i];
    if (y >= t.yTop && y <= t.yBottom && x >= t.xLeft && x <= t.xLeft + t.width) {
      return i;
    }
  }
  return -1;
}

function drawCanvas(
  ctx: CanvasRenderingContext2D,
  vw: number,
  vh: number,
  dpr: number,
  tiles: TileRecord[],
  hud: HudState,
  landmarks: LandmarkItem[],
  hoveredId: string | null,
  showCenterReticle: boolean,
  soundEnabled: boolean,
  nowPerf: number
) {
  ctx.save();
  ctx.scale(dpr, dpr);

  // 1. Deep obsidian studio backdrop
  const hueShift = ((hud.primaryLevel * 17) % 360 + 360) % 360;
  const bg = ctx.createRadialGradient(vw * 0.5, vh * 0.45, 20, vw * 0.5, vh * 0.5, Math.max(vw, vh) * 0.85);
  bg.addColorStop(0, `hsla(${hueShift}, 32%, 8%, 1)`);
  bg.addColorStop(0.6, '#05070e');
  bg.addColorStop(1, '#020308');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, vw, vh);

  // 2. Subtle X=0 vertical meridian when visible
  if (Number.isFinite(hud.nowScreenX) && hud.nowScreenX >= -40 && hud.nowScreenX <= vw + 40) {
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.10)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hud.nowScreenX, 0);
    ctx.lineTo(hud.nowScreenX, vh);
    ctx.stroke();
  }

  // Identify deepest solo tile so only one floating header pins at top-left without overlapping
  let deepestSoloIdx = -1;
  for (let i = tiles.length - 1; i >= 0; i--) {
    if (tiles[i].isSolo) {
      deepestSoloIdx = i;
      break;
    }
  }

  // 3. Render 2D square mosaic back-to-front, saving hovered square to pop on top
  let hoveredIdx = -1;
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    if (hoveredId !== null && hoveredId === t.idKey) {
      hoveredIdx = i;
      continue;
    }
    drawSingleSquareTile(ctx, vw, vh, t, i === deepestSoloIdx, false, soundEnabled, nowPerf);
  }

  if (hoveredIdx >= 0) {
    drawSingleSquareTile(
      ctx,
      vw,
      vh,
      tiles[hoveredIdx],
      hoveredIdx === deepestSoloIdx,
      true,
      soundEnabled,
      nowPerf
    );
  }

  // 4. Landmark hairline markers visible on screen
  for (let i = 0; i < landmarks.length; i++) {
    const lm = landmarks[i];
    if (!lm.visible || lm.isNow) continue;
    const y = lm.screenY;
    if (y < 76 || y > vh - 76) continue;

    ctx.save();
    ctx.setLineDash([4, 5]);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(16, y);
    ctx.lineTo(vw - 16, y);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = 'rgba(251, 191, 36, 0.9)';
    ctx.font = '500 10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`★ ${lm.name} (${lm.era})`, vw - 24, y - 3);
  }

  // 5. Live pulsing NOW horizontal laser marker + X=0 diamond
  if (hud.nowVisible) {
    const y = hud.nowScreenY;
    const diamondX =
      Number.isFinite(hud.nowScreenX) && hud.nowScreenX >= 0 && hud.nowScreenX <= vw
        ? hud.nowScreenX
        : vw * 0.5;
    ctx.save();
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.92)';
    ctx.lineWidth = 1.6;
    ctx.shadowColor = 'rgba(16, 185, 129, 0.7)';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(12, y);
    ctx.lineTo(vw - 12, y);
    ctx.stroke();

    ctx.fillStyle = '#34d399';
    ctx.beginPath();
    ctx.moveTo(diamondX, y - 4.5);
    ctx.lineTo(diamondX + 4.5, y);
    ctx.lineTo(diamondX, y + 4.5);
    ctx.lineTo(diamondX - 4.5, y);
    ctx.closePath();
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = '#6ee7b7';
    ctx.fillText('NOW', 20, y - 4);
    ctx.restore();
  }

  // 6. Subtle center reticle during keyboard arrow panning
  if (showCenterReticle) {
    const cx = vw * 0.5;
    const cy = vh * 0.5;
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx - 10, cy);
    ctx.lineTo(cx - 4, cy);
    ctx.moveTo(cx + 4, cy);
    ctx.lineTo(cx + 10, cy);
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx, cy - 4);
    ctx.moveTo(cx, cy + 4);
    ctx.lineTo(cx, cy + 10);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

function drawSingleSquareTile(
  ctx: CanvasRenderingContext2D,
  vw: number,
  vh: number,
  t: TileRecord,
  isDeepestSolo: boolean,
  isHovered: boolean,
  soundEnabled: boolean,
  nowPerf: number
) {
  const h = t.yBottom - t.yTop;
  const cy = (t.yTop + t.yBottom) * 0.5;
  const tileCx = t.xLeft + t.width * 0.5;

  if (t.yBottom < -40 || t.yTop > vh + 40 || t.xLeft + t.width < -40 || t.xLeft > vw + 40) {
    return;
  }

  // A) Dot phase (collapsed sub-square nested inside its parent square)
  if (t.morphT < 0.14) {
    const r = Math.max(1.5, Math.min(3.0, h * 0.38)) * (isHovered ? 1.5 : 1.0);
    const alpha = Math.min(1, t.opacity * 0.85);
    ctx.fillStyle = isHovered
      ? `rgba(125, 211, 252, ${alpha * 0.45})`
      : `hsla(${t.hue}, ${t.sat}%, ${t.light + 10}%, ${alpha * 0.18})`;
    ctx.beginPath();
    ctx.arc(tileCx, cy, r * 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = isHovered
      ? `rgba(224, 242, 254, ${alpha})`
      : `hsla(${t.hue}, ${t.sat}%, ${t.light + 18}%, ${alpha})`;
    ctx.beginPath();
    ctx.arc(tileCx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  // B) Exact 1:1 square geometry with crisp mosaic gutters
  const gap = h > 44 ? 8 : h > 16 ? 4 : Math.max(0.75, h * 0.15);
  const rawSide = Math.max(2.5, Math.min(t.width, h) - gap);
  const maxDim = Math.max(vw, vh);

  // Pop hovered square forward slightly (1.1x) like the spotlighted card in the mosaic
  const popScale = isHovered && rawSide < maxDim * 0.78 ? 1.1 : 1.0;
  const side = rawSide * popScale;

  let rx = tileCx - side * 0.5;
  let ry = cy - side * 0.5;
  let rw = side;
  let rh = side;
  if (side > maxDim * 4) {
    const x1 = Math.max(-40, rx);
    const x2 = Math.min(vw + 40, rx + rw);
    const y1 = Math.max(-40, ry);
    const y2 = Math.min(vh + 40, ry + rh);
    rx = x1;
    rw = Math.max(2.5, x2 - x1);
    ry = y1;
    rh = Math.max(2.5, y2 - y1);
  }
  const radius = Math.min(isHovered ? 12 : t.borderRadius, rh * 0.5, rw * 0.5);

  const isMacroFrame = !t.isPrimary && t.morphT > 1.0 && !t.isSolo;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(rx, ry, rw, rh, radius);

  if (isHovered) {
    // Deep luminous midnight card fill + neon cyan-to-gold gradient border
    const popGrad = ctx.createLinearGradient(rx, ry, rx + rw, ry + rh);
    popGrad.addColorStop(0, 'rgba(19, 30, 58, 0.96)');
    popGrad.addColorStop(1, 'rgba(7, 11, 24, 0.98)');
    ctx.fillStyle = popGrad;
    ctx.fill();

    const rimGrad = ctx.createLinearGradient(rx, ry, rx + rw, ry + rh);
    rimGrad.addColorStop(0, '#22d3ee');
    rimGrad.addColorStop(0.5, '#38bdf8');
    rimGrad.addColorStop(1, '#fbbf24');

    ctx.shadowColor = 'rgba(34, 211, 238, 0.72)';
    ctx.shadowBlur = 24;
    ctx.strokeStyle = rimGrad;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.shadowBlur = 0;
  } else if (isMacroFrame) {
    // Subtle outer container frame so the primary 1:1 square wall stays clean
    ctx.strokeStyle = `hsla(${t.hue}, ${t.sat}%, ${t.light + 10}%, ${0.14 * t.opacity})`;
    ctx.lineWidth = 1;
    ctx.stroke();
  } else {
    // Clean dark-glass square card with subtle per-square tonal variation (no images)
    const baseFill = t.isSolo ? 0.25 : t.isPrimary ? 0.88 : 0.45;
    const cardGrad = ctx.createLinearGradient(rx, ry, rx + rw, ry + rh);
    cardGrad.addColorStop(
      0,
      `hsla(${t.hue}, ${Math.min(45, t.sat * 0.5)}%, 14%, ${baseFill * t.opacity})`
    );
    cardGrad.addColorStop(
      1,
      `hsla(${t.hue}, ${Math.min(35, t.sat * 0.4)}%, 8%, ${baseFill * t.opacity})`
    );
    ctx.fillStyle = cardGrad;
    ctx.fill();

    const strokeAlpha = (t.containsNow ? 0.85 : t.isPrimary ? 0.32 : 0.16) * t.opacity;
    ctx.strokeStyle = t.containsNow
      ? `rgba(52, 211, 153, ${strokeAlpha})`
      : `hsla(${t.hue}, ${t.sat * 0.7}%, ${t.light + 12}%, ${strokeAlpha})`;
    ctx.lineWidth = t.containsNow ? 1.6 : 1;
    ctx.stroke();
  }

  // Label rendering clipped cleanly inside the square
  if (t.labelAlpha > 0.05 && rw > 48 && rh > 32 && !isMacroFrame) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, radius);
    ctx.clip();

    const fontSize = t.isSolo ? 13 : rw < 96 ? 10 : t.isPrimary ? 12 : 10.5;
    let labelY = isHovered && rw >= 64 ? ry + 20 : ry + 10;
    if (isDeepestSolo && ry < 104) {
      labelY = Math.min(ry + rh - 26, 108);
    }
    if (labelY >= -16 && labelY <= vh + 16) {
      ctx.fillStyle = isHovered
        ? 'rgba(248, 250, 252, 0.98)'
        : t.containsNow
          ? `rgba(167, 243, 208, ${t.labelAlpha})`
          : `rgba(226, 232, 240, ${t.labelAlpha * 0.88})`;
      ctx.font = `${t.isPrimary || t.isSolo || isHovered ? 600 : 500} ${fontSize}px "Space Grotesk", sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(t.label, rx + 10, labelY);

      if (t.sub && rh > 48 && rw > 72) {
        ctx.fillStyle = isHovered
          ? 'rgba(186, 230, 253, 0.92)'
          : `rgba(148, 163, 184, ${t.labelAlpha * 0.7})`;
        ctx.font = '500 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(t.sub, rx + 10, labelY + fontSize + 4);
      }
    }
    ctx.restore();
  }

  // Circular sound-wave badge centered on top edge of the highlighted square
  if (isHovered && rw >= 56 && rh >= 56) {
    const badgeR = 15;
    const bx = rx + rw * 0.5;
    const by = ry;

    ctx.save();
    ctx.fillStyle = '#090e1d';
    ctx.shadowColor = 'rgba(34, 211, 238, 0.6)';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(bx, by, badgeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    const badgeRim = ctx.createLinearGradient(bx - badgeR, by, bx + badgeR, by);
    badgeRim.addColorStop(0, '#22d3ee');
    badgeRim.addColorStop(1, '#fbbf24');
    ctx.strokeStyle = badgeRim;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // 5 vertical equalizer / sound-wave bars inside badge
    const barHeights = [4, 9, 13, 8, 5];
    const barColors = ['#22d3ee', '#38bdf8', '#e0f2fe', '#fcd34d', '#fbbf24'];
    const phase = soundEnabled ? nowPerf * 0.012 : 0;
    for (let b = 0; b < 5; b++) {
      const pulse = soundEnabled ? 0.72 + 0.28 * Math.sin(phase + b * 1.1) : 0.45;
      const bh = barHeights[b] * pulse;
      const barX = bx + (b - 2) * 3.6 - 0.9;
      ctx.fillStyle = soundEnabled ? barColors[b] : 'rgba(148, 163, 184, 0.6)';
      ctx.beginPath();
      ctx.roundRect(barX, by - bh * 0.5, 1.8, bh, 1);
      ctx.fill();
    }
    ctx.restore();
  }

  ctx.restore();
}
