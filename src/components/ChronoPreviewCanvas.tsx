import { useEffect, useRef, useState } from 'react';
import { ChronotileInstance } from '../wasm/chronotileClient';

/**
 * Compact live Rust/WASM ChronoTile preview embedded directly on the Home Page.
 * Oscillates gently across seconds -> milliseconds -> hours so users immediately see
 * tiles morphing smoothly between glowing dots, nested tiles, and solo containers.
 */
export function ChronoPreviewCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [scaleBadge, setScaleBadge] = useState('WASM boot...');

  useEffect(() => {
    let cancelled = false;
    let rafId = 0;
    let client: ChronotileInstance | null = null;

    ChronotileInstance.create(4.6).then((inst) => {
      if (cancelled) return;
      client = inst;
      const startTime = performance.now();
      let lastTime = startTime;
      let lastHudUpdate = 0;

      const render = (nowPerf: number) => {
        if (cancelled || !client) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const vw = Math.max(240, rect.width);
        const vh = Math.max(160, rect.height);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        if (canvas.width !== Math.round(vw * dpr) || canvas.height !== Math.round(vh * dpr)) {
          canvas.width = Math.round(vw * dpr);
          canvas.height = Math.round(vh * dpr);
        }

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dt = Math.min(0.05, (nowPerf - lastTime) * 0.001);
        lastTime = nowPerf;
        const elapsed = (nowPerf - startTime) * 0.001;

        // Smooth ping-pong zoom across 7 orders of magnitude (-0.6 .. +6.4) + gentle 2D drift
        const wave = Math.sin(elapsed * 0.42);
        const targetSpan = 2.9 + 3.4 * wave;
        client.setLog10Span(targetSpan);
        client.panPixels2d(Math.cos(elapsed * 0.55) * 18 * dt, 0);

        const nowMs = Date.now();
        const count = client.tick(dt, nowMs, vw, vh);
        const tiles = client.readTiles(count);
        const hud = client.readHud();

        if (nowPerf - lastHudUpdate > 140) {
          lastHudUpdate = nowPerf;
          setScaleBadge(`${hud.scaleLabel} • ${hud.tileCount} squares`);
        }

        ctx.save();
        ctx.scale(dpr, dpr);

        const bg = ctx.createLinearGradient(0, 0, 0, vh);
        bg.addColorStop(0, '#070b16');
        bg.addColorStop(1, '#04060d');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, vw, vh);

        for (let i = 0; i < tiles.length; i++) {
          const t = tiles[i];
          const h = t.yBottom - t.yTop;
          const cy = (t.yTop + t.yBottom) * 0.5;
          const tileCx = t.xLeft + t.width * 0.5;
          if (t.yBottom < -8 || t.yTop > vh + 8 || t.xLeft + t.width < -8 || t.xLeft > vw + 8) {
            continue;
          }

          if (t.morphT < 0.14) {
            const r = Math.max(1.4, Math.min(2.8, h * 0.35));
            ctx.fillStyle = `hsla(${t.hue}, ${t.sat}%, ${t.light + 12}%, ${Math.min(1, t.opacity * 0.9)})`;
            ctx.beginPath();
            ctx.arc(tileCx, cy, r, 0, Math.PI * 2);
            ctx.fill();
            continue;
          }

          const gap = h > 24 ? 5 : h > 14 ? 2.5 : 0.6;
          const side = Math.max(2, Math.min(t.width, h) - gap);
          const rx = tileCx - side * 0.5;
          const ry = cy - side * 0.5;
          const rw = side;
          const rh = side;

          const fillAlpha = t.isPrimary ? 0.16 : 0.07;
          ctx.fillStyle = `hsla(${t.hue}, ${t.sat}%, ${t.light}%, ${fillAlpha * t.opacity})`;
          ctx.strokeStyle = `hsla(${t.hue}, ${t.sat}%, ${t.light + 12}%, ${(t.isPrimary ? 0.65 : 0.28) * t.opacity})`;
          ctx.lineWidth = t.isPrimary ? 1.2 : 0.8;

          ctx.beginPath();
          ctx.roundRect(rx, ry, rw, rh, Math.min(t.borderRadius, rh * 0.5, rw * 0.5));
          ctx.fill();
          ctx.stroke();

          if (t.labelAlpha > 0.15 && rw > 48 && rh > 24) {
            ctx.save();
            ctx.beginPath();
            ctx.roundRect(rx, ry, rw, rh, Math.min(t.borderRadius, rh * 0.5, rw * 0.5));
            ctx.clip();
            ctx.fillStyle = `rgba(226, 232, 240, ${t.labelAlpha * 0.9})`;
            ctx.font = '500 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            const ly = Math.max(6, Math.min(ry + rh - 14, ry + 6));
            ctx.fillText(t.label, rx + 7, ly);
            ctx.restore();
          }
        }

        if (hud.nowVisible) {
          ctx.strokeStyle = 'rgba(52, 211, 153, 0.85)';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(14, hud.nowScreenY);
          ctx.lineTo(vw - 14, hud.nowScreenY);
          ctx.stroke();
        }

        ctx.restore();
        rafId = requestAnimationFrame(render);
      };

      rafId = requestAnimationFrame(render);
    }).catch(() => {
      if (!cancelled) setScaleBadge('WASM loading');
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div className="relative h-52 w-full overflow-hidden rounded-xl border border-cyan-500/20 bg-[#050811]">
      <canvas ref={canvasRef} className="block h-full w-full" />
      <div className="pointer-events-none absolute top-2.5 left-2.5 flex items-center gap-1.5 rounded-full border border-cyan-400/25 bg-[#060913]/85 px-2.5 py-1 text-[10px] font-mono text-cyan-200 backdrop-blur">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
        <span>LIVE RUST WASM</span>
      </div>
      <div className="pointer-events-none absolute right-2.5 bottom-2.5 rounded-full border border-slate-700/70 bg-[#060913]/85 px-2.5 py-1 text-[10px] font-mono text-slate-300 backdrop-blur">
        {scaleBadge}
      </div>
    </div>
  );
}
