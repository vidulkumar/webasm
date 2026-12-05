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
  X,
} from 'lucide-react';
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
  log10Span: 5.4,
  nowScreenY: 0,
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
  const wheelModeRef = useRef<'scroll' | 'zoom'>('scroll');
  const holdZoomDirRef = useRef<-1 | 0 | 1>(0);

  const [ready, setReady] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hud, setHud] = useState<HudState>(INITIAL_HUD);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([]);
  const [landmarks, setLandmarks] = useState<LandmarkItem[]>([]);
  const [wasmMicros, setWasmMicros] = useState(0);
  const [wheelMode, setWheelMode] = useState<'scroll' | 'zoom'>('scroll');
  const [showHint, setShowHint] = useState(true);

  useEffect(() => {
    wheelModeRef.current = wheelMode;
  }, [wheelMode]);

  useEffect(() => {
    let cancelled = false;
    let rafId = 0;

    ChronotileInstance.create(5.4)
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
              hoveredTileIdRef.current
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

  // Pointer + Pinch + Wheel interactions directly on canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const pointers = new Map<number, { x: number; y: number }>();
    let dragActive = false;
    let lastY = 0;
    let lastMoveTime = 0;
    let velY = 0;
    let lastPinchDist = 0;
    let lastPinchMidY = 0;

    const onPointerDown = (e: PointerEvent) => {
      const client = clientRef.current;
      if (!client) return;
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      client.setFling(0);
      velY = 0;

      if (pointers.size === 1) {
        dragActive = true;
        lastY = e.clientY;
        lastMoveTime = performance.now();
      } else if (pointers.size === 2) {
        dragActive = false;
        const pts = Array.from(pointers.values());
        lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        lastPinchMidY = (pts[0].y + pts[1].y) * 0.5;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const client = clientRef.current;
      if (!client) return;

      if (!pointers.has(e.pointerId)) {
        // Update hover highlight
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        hoveredTileIdRef.current = pickTileIdAt(tilesRef.current, x, y);
        return;
      }

      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size === 2) {
        const pts = Array.from(pointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const midY = (pts[0].y + pts[1].y) * 0.5;
        const rect = canvas.getBoundingClientRect();
        const localMidY = midY - rect.top;

        if (lastPinchDist > 8 && dist > 8) {
          const dLog = Math.log10(lastPinchDist / dist) * 1.45;
          client.zoomAt(dLog, localMidY);
        }
        const panDy = midY - lastPinchMidY;
        if (Math.abs(panDy) > 0.1) {
          client.panPixels(panDy);
        }
        lastPinchDist = dist;
        lastPinchMidY = midY;
        return;
      }

      if (dragActive && pointers.size === 1) {
        const now = performance.now();
        const dy = e.clientY - lastY;
        const dt = Math.max(0.004, (now - lastMoveTime) * 0.001);
        client.panPixels(dy);
        velY = velY * 0.45 + (dy / dt) * 0.55;
        lastY = e.clientY;
        lastMoveTime = now;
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
        if (performance.now() - lastMoveTime < 85 && Math.abs(velY) > 60) {
          client.setFling(velY);
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      const client = clientRef.current;
      if (!client) return;
      e.preventDefault();

      const rect = canvas.getBoundingClientRect();
      const localY = e.clientY - rect.top;
      const shouldZoom =
        e.ctrlKey || e.metaKey || e.shiftKey || wheelModeRef.current === 'zoom';

      if (shouldZoom) {
        // Normalize wheel delta cleanly across mice & trackpads
        const dy = Math.sign(e.deltaY) * Math.min(180, Math.abs(e.deltaY));
        const deltaLog = dy * (e.ctrlKey ? 0.0065 : 0.0032);
        client.zoomAt(deltaLog, localY);
      } else {
        // Scroll down (deltaY > 0) reveals future (moves timeline upward = negative pan)
        client.panPixels(-e.deltaY * 1.05);
      }
    };

    const onDoubleClick = (e: MouseEvent) => {
      const client = clientRef.current;
      if (!client) return;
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
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', onDoubleClick);

    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUpOrCancel);
      canvas.removeEventListener('pointercancel', onPointerUpOrCancel);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('dblclick', onDoubleClick);
    };
  }, []);

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const client = clientRef.current;
      if (!client) return;
      const vh = window.innerHeight || 800;
      if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        client.zoomAt(-0.22, vh * 0.5);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        client.zoomAt(0.22, vh * 0.5);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        client.panPixels(-120);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        client.panPixels(120);
      } else if (e.key === 'n' || e.key === 'N') {
        client.jumpToNow();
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
                Drag to scroll endlessly • <span className="text-cyan-200">Ctrl+Wheel</span> / Pinch
                / <span className="text-cyan-200">+ −</span> to zoom infinitely •{' '}
                <span className="text-emerald-200">Double-click</span> any tile to fill screen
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
  for (let i = tiles.length - 1; i >= 0; i--) {
    const t = tiles[i];
    if (y >= t.yTop && y <= t.yBottom && x >= t.xLeft && x <= t.xLeft + t.width) {
      return i;
    }
  }
  // If user clicked slightly outside narrow dot spine, pick the enclosing vertical tile
  for (let i = tiles.length - 1; i >= 0; i--) {
    const t = tiles[i];
    if (y >= t.yTop && y <= t.yBottom) {
      return i;
    }
  }
  return -1;
}

function pickTileIdAt(tiles: TileRecord[], x: number, y: number): string | null {
  const idx = pickTileIndexAt(tiles, x, y);
  return idx >= 0 ? tiles[idx].idKey : null;
}

function drawCanvas(
  ctx: CanvasRenderingContext2D,
  vw: number,
  vh: number,
  dpr: number,
  tiles: TileRecord[],
  hud: HudState,
  landmarks: LandmarkItem[],
  hoveredId: string | null
) {
  ctx.save();
  ctx.scale(dpr, dpr);

  // 1. Scale-reactive observatory gradient background
  const hueShift = ((hud.primaryLevel * 17) % 360 + 360) % 360;
  const bg = ctx.createRadialGradient(vw * 0.5, vh * 0.45, 20, vw * 0.5, vh * 0.5, Math.max(vw, vh) * 0.85);
  bg.addColorStop(0, `hsla(${hueShift}, 45%, 10%, 1)`);
  bg.addColorStop(0.55, '#070a14');
  bg.addColorStop(1, '#04060c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, vw, vh);

  // 2. Subtle center telescope axis hairline (dots collapse cleanly onto this axis)
  const cx = vw * 0.5;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx, 0);
  ctx.lineTo(cx, vh);
  ctx.stroke();

  // Identify deepest solo tile so only one floating header pins at top-left without overlapping
  let deepestSoloIdx = -1;
  for (let i = tiles.length - 1; i >= 0; i--) {
    if (tiles[i].isSolo) {
      deepestSoloIdx = i;
      break;
    }
  }

  // 3. Render tiles back-to-front (macro containers -> primary tiles -> blooming/dot children)
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const h = t.yBottom - t.yTop;
    const cy = (t.yTop + t.yBottom) * 0.5;

    if (t.yBottom < -40 || t.yTop > vh + 40) continue;

    // A) Dot phase (collapsed sub-tile nested inside its parent tile!)
    if (t.morphT < 0.14) {
      const r = Math.max(1.6, Math.min(3.4, h * 0.42));
      const alpha = Math.min(1, t.opacity * 0.95);
      // Soft outer halo
      ctx.fillStyle = `hsla(${t.hue}, ${t.sat}%, ${t.light + 10}%, ${alpha * 0.22})`;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 2.3, 0, Math.PI * 2);
      ctx.fill();
      // Luminous bead core
      ctx.fillStyle = `hsla(${t.hue}, ${t.sat}%, ${t.light + 18}%, ${alpha})`;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }

    // B) Blooming or full tile (including solo viewport-filling containers)
    const gap = h > 16 ? 3.5 : Math.max(0.75, h * 0.15);
    const ry = Math.max(-40, t.yTop + gap * 0.5);
    const rb = Math.min(vh + 40, t.yBottom - gap * 0.5);
    const rh = Math.max(2.5, rb - ry);
    const radius = Math.min(t.borderRadius, rh * 0.5, t.width * 0.5);

    const isHovered = hoveredId !== null && hoveredId === t.idKey;
    const fillBase = t.isSolo ? 0.08 : t.isPrimary ? 0.14 : 0.075;
    const fillAlpha = (fillBase + (isHovered ? 0.07 : 0) + (t.containsNow ? 0.04 : 0)) * t.opacity;

    const grad = ctx.createLinearGradient(t.xLeft, ry, t.xLeft + t.width, rb);
    grad.addColorStop(0, `hsla(${t.hue}, ${t.sat}%, ${t.light + 6}%, ${fillAlpha * 1.15})`);
    grad.addColorStop(1, `hsla(${t.hue}, ${t.sat}%, ${t.light - 8}%, ${fillAlpha * 0.65})`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(t.xLeft, ry, t.width, rh, radius);
    ctx.fill();

    const strokeAlpha =
      (t.containsNow ? 0.85 : isHovered ? 0.9 : t.isPrimary ? 0.58 : 0.26) * t.opacity;
    ctx.strokeStyle = t.containsNow
      ? `rgba(52, 211, 153, ${strokeAlpha})`
      : `hsla(${t.hue}, ${t.sat}%, ${t.light + 16}%, ${strokeAlpha})`;
    ctx.lineWidth = isHovered || t.containsNow ? 1.5 : t.isPrimary ? 1.15 : 0.85;
    ctx.stroke();

    // Label rendering
    if (t.labelAlpha > 0.05 && t.width > 90) {
      const fontSize = t.isSolo ? 13 : t.isPrimary ? 13 : 11;
      let labelY = t.yTop + 10;
      if (i === deepestSoloIdx && t.yTop < 104) {
        labelY = Math.min(t.yBottom - 26, 108);
      }
      if (labelY >= -16 && labelY <= vh + 16) {
        ctx.fillStyle = t.containsNow
          ? `rgba(167, 243, 208, ${t.labelAlpha})`
          : `rgba(241, 245, 249, ${t.labelAlpha * 0.95})`;
        ctx.font = `${t.isPrimary || t.isSolo ? 600 : 500} ${fontSize}px "Space Grotesk", sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(t.label, t.xLeft + 14, labelY);

        if (t.sub && t.width > 180) {
          ctx.fillStyle = `rgba(148, 163, 184, ${t.labelAlpha * 0.78})`;
          ctx.font = '500 10.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'right';
          ctx.fillText(t.sub, t.xLeft + t.width - 14, labelY + 1);
        }
      }
    }
  }

  // 4. Landmark hairline markers visible on screen
  const railLeft = Math.max(16, cx - (vw >= 640 ? Math.min(760, vw * 0.72) : vw - 24) * 0.5);
  const railRight = vw - railLeft;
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
    ctx.moveTo(railLeft, y);
    ctx.lineTo(railRight, y);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = 'rgba(251, 191, 36, 0.9)';
    ctx.font = '500 10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`★ ${lm.name} (${lm.era})`, railRight - 8, y - 3);
  }

  // 5. Live pulsing NOW horizontal laser marker
  if (hud.nowVisible) {
    const y = hud.nowScreenY;
    ctx.save();
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.92)';
    ctx.lineWidth = 1.6;
    ctx.shadowColor = 'rgba(16, 185, 129, 0.7)';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(railLeft - 8, y);
    ctx.lineTo(railRight + 8, y);
    ctx.stroke();

    // Center diamond
    ctx.fillStyle = '#34d399';
    ctx.beginPath();
    ctx.moveTo(cx, y - 4.5);
    ctx.lineTo(cx + 4.5, y);
    ctx.lineTo(cx, y + 4.5);
    ctx.lineTo(cx - 4.5, y);
    ctx.closePath();
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = '#6ee7b7';
    ctx.fillText('NOW', railLeft + 4, y - 4);
    ctx.restore();
  }

  ctx.restore();
}
