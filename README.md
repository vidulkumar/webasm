# vidul.orosant.com — WebAssembly & Rust Lab (`vidulkumar/webasm`)

Vidul Kumar's independent experimentation repository for Rust, WebAssembly (`wasm32-unknown-unknown`), and interactive browser compute — deployed on its own Cloudflare Worker (`vidul-webasm`) at **[https://vidul.orosant.com](https://vidul.orosant.com)**.

## Projects Featured

1. **[ChronoTile](https://vidul.orosant.com/chronotile)** — Infinite-time explorer powered by a dependency-free Rust WebAssembly engine (`crates/chronotile-wasm`):
   - **288-order decimal fixed-point clock (`BigTime`)** spanning `10⁻¹⁴⁴ s` to `10⁺¹⁴⁴ s`, plus unbounded floating-exponent extension beyond `±10¹³⁴ s`.
   - **Continuous dot ↔ tile ↔ solo-container morphing**: zoom in until a single tile fills the entire screen, or zoom out until epochs shrink into glowing dots nested inside larger parent tiles.
   - **Infinite top-down scroll** with inertial momentum, cursor-anchored zoom, pinch-to-zoom, exact proleptic Gregorian leap-year calendars, live pulsing `NOW` marker, and cosmic/human landmark jumps (`Big Bang` to `+5.0 Ga`).
2. **[IndiaData.viz](https://indiadata.orosant.com)** — Linked civic GIS & verified dataset explorer (`vidulkumar/indiadata-viz`).

## Local Development & Verification

### Prerequisites
- **Node.js 22+**
- **Rust toolchain** with `wasm32-unknown-unknown` target (`rustup target add wasm32-unknown-unknown`)

### Commands

| Command | Description |
| :--- | :--- |
| `npm run build:wasm` | Compiles `crates/chronotile-wasm` to `public/wasm/chronotile.wasm` (`--release`). |
| `npm run verify:wasm` | Runs Node.js assertions directly against `chronotile.wasm` (0 host imports, zoom `10⁻¹⁸⁰ s .. 10⁺¹⁸⁰ s`, top-down scroll, leap-year calendar). |
| `npm run dev` | Compiles WASM and starts Vite dev server on `http://localhost:4173`. |
| `npm run verify` | Runs `build:wasm`, `tsc -b`, `vite build`, and `verify:wasm`. |
| `npm run deploy` | Runs `npm run verify` and deploys `vidul-webasm` via `wrangler deploy`. |

## Adding Future Experiments

1. Add a new standalone crate under `crates/<experiment>-wasm/` targeting `wasm32-unknown-unknown`.
2. Build its `.wasm` output into `public/wasm/` inside `scripts/build-wasm.mjs`.
3. Add a route in `src/App.tsx` and feature card in `src/pages/HomePage.tsx`.
