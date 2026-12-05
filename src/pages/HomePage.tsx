import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Clock,
  Cpu,
  ExternalLink,
  FlaskConical,
  Github,
  Globe2,
  Layers,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { ChronoPreviewCanvas } from '../components/ChronoPreviewCanvas';

interface HomePageProps {
  onNavigate: (path: string) => void;
}

export function HomePage({ onNavigate }: HomePageProps) {
  const [utcNow, setUtcNow] = useState(() => new Date().toISOString().replace('T', ' ').slice(0, 19));

  useEffect(() => {
    const id = window.setInterval(() => {
      setUtcNow(new Date().toISOString().replace('T', ' ').slice(0, 19));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#06080f] text-slate-100">
      {/* Subtle radial observatory ambience + coordinate grid */}
      <div className="pointer-events-none fixed inset-0 bg-observatory-grid opacity-70" />
      <div
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            'radial-gradient(ellipse 80% 50% at 50% -10%, rgba(34, 211, 238, 0.14), transparent 65%), radial-gradient(ellipse 60% 40% at 85% 90%, rgba(16, 185, 129, 0.09), transparent 60%)',
        }}
      />

      {/* Top telemetry bar */}
      <header className="relative z-10 border-b border-slate-800/80 bg-[#06080f]/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3.5 sm:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-400/35 bg-cyan-500/10">
              <Cpu className="h-4 w-4 text-cyan-300" />
            </div>
            <div className="flex items-baseline gap-2.5">
              <span className="text-sm font-semibold tracking-wider text-slate-100">VIDUL</span>
              <span className="hidden text-xs font-mono text-slate-500 sm:inline">
                // WEBASM OBSERVATORY
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs font-mono">
            <div className="hidden items-center gap-2 rounded-full border border-slate-800 bg-slate-900/80 px-3 py-1 text-slate-300 md:flex">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              <span>RUST → WASM32</span>
              <span className="text-slate-600">|</span>
              <span className="text-cyan-300">{utcNow} UTC</span>
            </div>

            <a
              href="https://github.com/vidulkumar/webasm"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-400/50 hover:text-cyan-200"
            >
              <Github className="h-3.5 w-3.5" />
              <span>vidulkumar/webasm</span>
            </a>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-6xl px-5 py-12 sm:px-8 sm:py-16">
        {/* Hero */}
        <section className="mb-14 max-w-3xl">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-cyan-500/25 bg-cyan-500/10 px-3 py-1 text-xs font-mono text-cyan-200">
            <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
            <span>EXPERIMENTAL SYSTEMS &amp; INTERACTIVE COMPUTE</span>
          </div>

          <h1 className="text-4xl font-bold tracking-tight text-white sm:text-5xl md:text-6xl">
            Engineering playgrounds built in{' '}
            <span className="bg-gradient-to-r from-cyan-300 via-sky-300 to-emerald-300 bg-clip-text text-transparent">
              Rust &amp; WebAssembly
            </span>
            .
          </h1>

          <p className="mt-5 max-w-2xl text-base leading-relaxed text-slate-300 sm:text-lg">
            Welcome to <span className="font-semibold text-white">vidul.orosant.com</span> — a
            dedicated home for systems experiments, zero-overhead browser compute, and interactive
            visualizers alongside civic data platforms.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3.5">
            <button
              type="button"
              onClick={() => onNavigate('/chronotile')}
              className="group inline-flex cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 px-5 py-2.5 text-sm font-semibold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-110"
            >
              <Clock className="h-4 w-4" />
              <span>Launch ChronoTile</span>
              <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </button>

            <a
              href="https://indiadata.orosant.com"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900/75 px-5 py-2.5 text-sm font-medium text-slate-100 transition hover:border-emerald-400/50 hover:bg-slate-900"
            >
              <Globe2 className="h-4 w-4 text-emerald-300" />
              <span>Visit IndiaData.viz</span>
              <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
            </a>
          </div>
        </section>

        {/* Projects Grid */}
        <section aria-label="Projects and Experiments">
          <div className="mb-5 flex items-center justify-between">
            <h2 className="text-xs font-mono uppercase tracking-[0.2em] text-slate-400">
              Deployed Projects &amp; Active Experiments
            </h2>
            <span className="text-xs font-mono text-slate-500">02 LIVE // 01 STAGED</span>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Project Card 1: ChronoTile (Live Rust/WASM Experiment) */}
            <article className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-cyan-500/25 bg-slate-950/80 p-6 shadow-xl shadow-black/40 transition hover:border-cyan-400/55">
              <div>
                <div className="mb-4 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-7 items-center rounded-md border border-cyan-400/30 bg-cyan-500/15 px-2.5 text-xs font-mono font-medium text-cyan-200">
                      WASM LAB · 01
                    </span>
                    <span className="text-xs font-mono text-emerald-300">● INTERACTIVE</span>
                  </div>
                  <span className="text-xs font-mono text-slate-500">/chronotile</span>
                </div>

                <ChronoPreviewCanvas />

                <h3 className="mt-5 text-2xl font-bold tracking-tight text-white">ChronoTile</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-300">
                  Infinite-scale temporal explorer powered by a dependency-free Rust{' '}
                  <code className="rounded bg-slate-900 px-1.5 py-0.5 text-xs text-cyan-300">
                    wasm32
                  </code>{' '}
                  fixed-point engine. Scroll endlessly in every direction—top, bottom, left, and
                  right—across square tiles that glow and chime as you move across them, zoom in
                  until a single square fills the screen, or zoom out until epochs collapse into
                  dots.
                </p>

                <div className="mt-4 flex flex-wrap gap-2 text-[11px] font-mono text-slate-300">
                  <span className="rounded-md border border-slate-800 bg-slate-900/90 px-2.5 py-1">
                    Rust wasm32-unknown-unknown
                  </span>
                  <span className="rounded-md border border-slate-800 bg-slate-900/90 px-2.5 py-1">
                    10⁻¹⁴⁴s – 10⁺¹⁴⁴s BigTime
                  </span>
                  <span className="rounded-md border border-slate-800 bg-slate-900/90 px-2.5 py-1">
                    Gregorian + Cosmic Scale
                  </span>
                </div>
              </div>

              <div className="mt-6 flex items-center justify-between border-t border-slate-800/80 pt-4">
                <span className="text-xs font-mono text-slate-400">
                  Zero JS math in layout loop
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('/chronotile')}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-cyan-400/15 px-3.5 py-1.5 text-xs font-semibold text-cyan-200 ring-1 ring-cyan-400/35 transition hover:bg-cyan-400/25"
                >
                  <span>Open Explorer</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </article>

            {/* Project Card 2: IndiaData.viz (External Link) */}
            <article className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-emerald-500/25 bg-slate-950/80 p-6 shadow-xl shadow-black/40 transition hover:border-emerald-400/55">
              <div>
                <div className="mb-4 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-7 items-center rounded-md border border-emerald-400/30 bg-emerald-500/15 px-2.5 text-xs font-mono font-medium text-emerald-200">
                      CIVIC GIS PLATFORM
                    </span>
                    <span className="text-xs font-mono text-slate-400">EXTERNAL</span>
                  </div>
                  <span className="text-xs font-mono text-slate-500">indiadata.orosant.com</span>
                </div>

                {/* Stylized GIS topographic telemetry artwork */}
                <div className="relative h-52 w-full overflow-hidden rounded-xl border border-emerald-500/20 bg-[#050c12]">
                  <svg
                    viewBox="0 0 480 220"
                    className="h-full w-full"
                    aria-hidden="true"
                  >
                    <defs>
                      <radialGradient id="gisGlow" cx="55%" cy="45%" r="60%">
                        <stop offset="0%" stopColor="#10b981" stopOpacity="0.24" />
                        <stop offset="60%" stopColor="#0ea5e9" stopOpacity="0.08" />
                        <stop offset="100%" stopColor="#050c12" stopOpacity="0" />
                      </radialGradient>
                    </defs>
                    <rect width="480" height="220" fill="url(#gisGlow)" />
                    {/* Concentric contour rings & administrative nodes */}
                    <g stroke="#34d399" strokeOpacity="0.22" fill="none" strokeWidth="1">
                      <path d="M85,175 C115,110 155,80 225,70 C285,62 340,95 395,55" />
                      <path d="M60,145 C120,90 190,120 250,95 C310,70 365,125 425,95" />
                      <path d="M95,195 C165,155 210,165 280,140 C340,120 385,155 430,135" />
                      <polygon points="180,55 245,42 295,78 270,135 205,148 160,108" strokeOpacity="0.45" fill="#10b981" fillOpacity="0.08" />
                      <polygon points="245,42 320,48 345,105 295,78" strokeOpacity="0.35" fill="#38bdf8" fillOpacity="0.06" />
                      <polygon points="205,148 270,135 315,175 230,190" strokeOpacity="0.35" fill="#10b981" fillOpacity="0.05" />
                    </g>
                    {/* Telemetry pins */}
                    <g>
                      <circle cx="232" cy="96" r="4" fill="#34d399" />
                      <circle cx="232" cy="96" r="10" stroke="#34d399" strokeOpacity="0.45" fill="none" />
                      <circle cx="298" cy="78" r="3" fill="#38bdf8" />
                      <circle cx="255" cy="145" r="3" fill="#fbbf24" />
                      <circle cx="176" cy="105" r="2.5" fill="#34d399" />
                    </g>
                  </svg>
                  <div className="pointer-events-none absolute top-2.5 left-2.5 flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-[#050c12]/85 px-2.5 py-1 text-[10px] font-mono text-emerald-200 backdrop-blur">
                    <Layers className="h-3 w-3 text-emerald-300" />
                    <span>740 SURVEY GIS BOUNDARIES</span>
                  </div>
                  <div className="pointer-events-none absolute right-2.5 bottom-2.5 rounded-full border border-slate-700/70 bg-[#050c12]/85 px-2.5 py-1 text-[10px] font-mono text-slate-300 backdrop-blur">
                    CPCB • ISFR • CGWB • NFHS-5
                  </div>
                </div>

                <h3 className="mt-5 text-2xl font-bold tracking-tight text-white">IndiaData.viz</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-300">
                  Open-source Indian civic GIS &amp; verified dataset explorer connecting District,
                  Lok Sabha, State Assembly, and Municipal Ward boundaries with real-time ambient
                  air quality, forest cover, groundwater, and civic telemetry.
                </p>

                <div className="mt-4 flex flex-wrap gap-2 text-[11px] font-mono text-slate-300">
                  <span className="rounded-md border border-slate-800 bg-slate-900/90 px-2.5 py-1">
                    PostGIS + Supabase
                  </span>
                  <span className="rounded-md border border-slate-800 bg-slate-900/90 px-2.5 py-1">
                    Cloudflare Worker Proxy
                  </span>
                  <span className="rounded-md border border-slate-800 bg-slate-900/90 px-2.5 py-1">
                    Zero Mock Data
                  </span>
                </div>
              </div>

              <div className="mt-6 flex items-center justify-between border-t border-slate-800/80 pt-4">
                <span className="text-xs font-mono text-slate-400">
                  vidulkumar/indiadata-viz
                </span>
                <a
                  href="https://indiadata.orosant.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-400/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-200 ring-1 ring-emerald-400/35 transition hover:bg-emerald-400/25"
                >
                  <span>Visit indiadata.orosant.com</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </article>
          </div>

          {/* Upcoming Sandbox Bench */}
          <div className="mt-6 rounded-2xl border border-dashed border-slate-800 bg-slate-950/45 p-6">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div className="flex items-start gap-4">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-900/90">
                  <FlaskConical className="h-5 w-5 text-violet-300" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold text-white">
                      Modular Rust &amp; WebAssembly Workbench
                    </h3>
                    <span className="rounded border border-violet-500/30 bg-violet-500/10 px-2 py-0.5 text-[10px] font-mono text-violet-200">
                      NEXT EXPERIMENTS
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-400">
                    Each future experiment compiles as its own standalone{' '}
                    <code className="text-xs text-slate-300">crates/*</code> binary — ready for
                    SIMD particle solvers, procedural geometry, and real-time audio DSP.
                  </p>
                </div>
              </div>

              <a
                href="https://github.com/vidulkumar/webasm"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900/80 px-4 py-2 text-xs font-mono text-slate-200 transition hover:border-violet-400/50 hover:text-violet-200"
              >
                <Terminal className="h-3.5 w-3.5 text-violet-300" />
                <span>Inspect Source on GitHub</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="relative z-10 border-t border-slate-900 bg-[#05070d]/90 py-6">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-3 px-5 text-xs font-mono text-slate-500 sm:flex-row sm:items-center sm:px-8">
          <span>VIDUL.OROSANT.COM // INDEPENDENT CLOUDFLARE WORKER (vidul-webasm)</span>
          <div className="flex items-center gap-4">
            <a
              href="https://indiadata.orosant.com"
              target="_blank"
              rel="noopener noreferrer"
              className="transition hover:text-emerald-300"
            >
              indiadata.orosant.com
            </a>
            <a
              href="https://github.com/vidulkumar/webasm"
              target="_blank"
              rel="noopener noreferrer"
              className="transition hover:text-cyan-300"
            >
              github.com/vidulkumar/webasm
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
