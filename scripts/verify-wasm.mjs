import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const wasmPath = resolve(__dirname, '..', 'public', 'wasm', 'chronotile.wasm');

const wasmBytes = readFileSync(wasmPath);
const module = await WebAssembly.compile(wasmBytes);

// 1. Verify standalone wasm binary has zero external host imports
const imports = WebAssembly.Module.imports(module);
assert.equal(imports.length, 0, `Expected 0 WASM host imports, got: ${JSON.stringify(imports)}`);

const instance = await WebAssembly.instantiate(module, {});
const api = instance.exports;

const decoder = new TextDecoder('utf-8');

function readString(off, len) {
  if (len === 0) return '';
  const ptr = api.get_strings_ptr();
  const view = new Uint8Array(api.memory.buffer, ptr + off, len);
  return decoder.decode(view);
}

function readHud() {
  const ptr = api.get_hud_ptr();
  const buf = api.memory.buffer;
  const dv = new DataView(buf, ptr, 72);
  const log10Span = dv.getFloat64(0, true);
  const nowScreenY = dv.getFloat32(8, true);
  const nowScreenX = dv.getFloat32(64, true);
  const primaryLevel = dv.getInt32(12, true);
  const tileCount = dv.getUint32(16, true);
  const dotCount = dv.getUint32(20, true);
  const soloTileActive = dv.getUint32(24, true);
  const nowVisible = dv.getUint32(28, true);
  const centerLabel = readString(dv.getUint32(36, true), dv.getUint32(40, true));
  const scaleLabel = readString(dv.getUint32(44, true), dv.getUint32(48, true));
  const soloLabel = readString(dv.getUint32(52, true), dv.getUint32(56, true));
  return {
    log10Span,
    nowScreenY,
    nowScreenX,
    primaryLevel,
    tileCount,
    dotCount,
    soloTileActive,
    nowVisible,
    centerLabel,
    scaleLabel,
    soloLabel,
  };
}

function readTiles(count) {
  const ptr = api.get_tiles_ptr();
  const stride = api.get_tile_stride();
  assert.equal(stride, 80, `Expected TileRecord stride 80, got ${stride}`);
  const buf = api.memory.buffer;
  const tiles = [];
  for (let i = 0; i < count; i++) {
    const dv = new DataView(buf, ptr + i * stride, stride);
    const yTop = dv.getFloat32(0, true);
    const yBottom = dv.getFloat32(4, true);
    const xLeft = dv.getFloat32(8, true);
    const width = dv.getFloat32(12, true);
    const borderRadius = dv.getFloat32(16, true);
    const morphT = dv.getFloat32(20, true);
    const opacity = dv.getFloat32(24, true);
    const labelAlpha = dv.getFloat32(28, true);
    const levelId = dv.getInt32(44, true);
    const label = readString(dv.getUint32(48, true), dv.getUint32(52, true));
    const sub = readString(dv.getUint32(56, true), dv.getUint32(60, true));
    const flags = dv.getUint32(64, true);
    tiles.push({
      yTop,
      yBottom,
      xLeft,
      width,
      borderRadius,
      morphT,
      opacity,
      labelAlpha,
      levelId,
      label,
      sub,
      flags,
    });
  }
  return tiles;
}

function assertValidFrame(count, context) {
  assert(count > 0, `[${context}] Expected tile_count > 0, got ${count}`);
  const hud = readHud();
  assert(Number.isFinite(hud.log10Span), `[${context}] Non-finite log10Span`);
  assert(hud.centerLabel.length > 0, `[${context}] Empty centerLabel`);
  assert(hud.scaleLabel.length > 0, `[${context}] Empty scaleLabel`);
  const tiles = readTiles(count);
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    assert(Number.isFinite(t.yTop) && Number.isFinite(t.yBottom), `[${context}] Non-finite Y at tile ${i}`);
    assert(Number.isFinite(t.xLeft) && Number.isFinite(t.width), `[${context}] Non-finite X/W at tile ${i}`);
    assert(t.width > 0, `[${context}] Width <= 0 at tile ${i}`);
    if (t.morphT >= 1.0) {
      const h = t.yBottom - t.yTop;
      assert(
        Math.abs(t.width - h) < 1.5,
        `[${context}] Expected square tile (width=${t.width}, height=${h}) at tile ${i}`
      );
    }
    assert(t.label.length > 0, `[${context}] Empty label at tile ${i} (level=${t.levelId})`);
  }
  return { hud, tiles };
}

const NOW_MS = Date.UTC(2026, 11, 5, 10, 23, 47, 512); // Realistic mid-second timestamp
const VW = 1280;
const VH = 800;

// 2. Test initial boot at NOW
api.init(NOW_MS, 5.4);
let count = api.tick(0.016, NOW_MS, VW, VH);
let frame = assertValidFrame(count, 'boot');
assert.equal(frame.hud.nowVisible, 1, 'NOW marker should be visible on boot');
assert(frame.tiles.some((t) => t.label.includes('Dec 5') || t.label.includes('Dec 2026')), 'Expected Dec 2026 tiles on boot');

// 2b. Test zoom_to_tile (double-clicking a Day tile expands it until ONLY ONE Day tile fills screen)
const dec5Idx = frame.tiles.findIndex((t) => t.levelId === 5 && t.label.includes('Dec 5'));
assert(dec5Idx >= 0, 'Expected Dec 5 day tile in boot frame');
api.zoom_to_tile(dec5Idx);
for (let step = 0; step < 40; step++) {
  count = api.tick(0.02, NOW_MS, VW, VH);
}
frame = assertValidFrame(count, 'zoom_to_tile_dec5');
const dayTilesOnScreen = frame.tiles.filter((t) => t.levelId === 5 && t.yBottom > 0 && t.yTop < VH);
assert.equal(dayTilesOnScreen.length, 1, `Expected only 1 Day tile filling visible viewport [0..VH], got ${dayTilesOnScreen.length}`);
assert.equal(frame.hud.soloTileActive, 1, 'Expected soloTileActive === 1 after zoom_to_tile');

// 3. Test infinite ZOOM IN across scales down to Planck (10^-44 s) and beyond (10^-180 s)
api.init(NOW_MS, 4.5);
const microSpans = [4.5, 3.2, 2.5, 1.5, 0.5, -0.3, -3.3, -6.3, -9.3, -15.3, -44.3, -80.3, -180.3];
let sawDotPhase = false;
let sawSoloContainer = false;
for (const s of microSpans) {
  api.set_log10_span(s);
  count = api.tick(0.016, NOW_MS, VW, VH);
  frame = assertValidFrame(count, `zoom_in_${s}`);
  if (frame.tiles.some((t) => t.morphT < 0.3)) sawDotPhase = true;
  if (frame.tiles.some((t) => t.morphT > 1.0 && (t.flags & 4) !== 0)) sawSoloContainer = true;
}
assert(sawDotPhase, 'Expected dot-phase child tiles (morphT < 0.3) during zoom-in sweep');
assert(sawSoloContainer, 'Expected solo viewport-filling container tiles during zoom-in sweep');

// 4. Test infinite ZOOM OUT from seconds -> days -> months -> cosmic 1 Ga -> 10^+180 s
api.init(NOW_MS, 0.0);
const macroSpans = [1.5, 4.8, 6.4, 7.6, 10.0, 17.5, 30.0, 75.0, 180.0];
let sawCollapsedDots = false;
for (const s of macroSpans) {
  api.set_log10_span(s);
  count = api.tick(0.016, NOW_MS, VW, VH);
  frame = assertValidFrame(count, `zoom_out_${s}`);
  if (frame.hud.dotCount > 0) sawCollapsedDots = true;
}
assert(sawCollapsedDots, 'Expected tiles collapsing into dots inside parent tiles during zoom-out');

// 5. Test infinite TOP-DOWN SCROLL at multiple scales (1ms, 1day, 1Ga, 10^+160s)
for (const s of [-3.0, 5.0, 17.2, 160.0]) {
  api.init(NOW_MS, s);
  api.tick(0.016, NOW_MS, VW, VH);
  const before = readHud().centerLabel;
  for (let step = 0; step < 30; step++) {
    api.pan_pixels(-1200.0);
    count = api.tick(0.016, NOW_MS, VW, VH);
    assertValidFrame(count, `pan_future_${s}_${step}`);
  }
  const afterFuture = readHud().centerLabel;
  assert.notEqual(afterFuture, before, `Center label should change after huge downward pan at scale ${s}`);

  for (let step = 0; step < 60; step++) {
    api.pan_pixels(1200.0);
    count = api.tick(0.016, NOW_MS, VW, VH);
    assertValidFrame(count, `pan_past_${s}_${step}`);
  }
  const afterPast = readHud().centerLabel;
  assert.notEqual(afterPast, afterFuture, `Center label should change after upward pan at scale ${s}`);
}

// 5b. Test infinite LEFT-RIGHT horizontal scroll across scales
for (const s of [-3.0, 5.0, 17.2, 160.0]) {
  api.init(NOW_MS, s);
  count = api.tick(0.016, NOW_MS, VW, VH);
  const beforeSubs = readTiles(count).map((t) => `${t.xLeft.toFixed(1)}:${t.sub}`).join('|');
  for (let step = 0; step < 20; step++) {
    api.pan_pixels_2d(-1200.0, 0.0);
    count = api.tick(0.016, NOW_MS, VW, VH);
    assertValidFrame(count, `pan_right_${s}_${step}`);
  }
  const afterRightSubs = readTiles(count).map((t) => `${t.xLeft.toFixed(1)}:${t.sub}`).join('|');
  assert.notEqual(afterRightSubs, beforeSubs, `Horizontal tiles should shift after rightward pan at scale ${s}`);

  for (let step = 0; step < 40; step++) {
    api.pan_pixels_2d(1200.0, 0.0);
    count = api.tick(0.016, NOW_MS, VW, VH);
    assertValidFrame(count, `pan_left_${s}_${step}`);
  }
  const afterLeftSubs = readTiles(count).map((t) => `${t.xLeft.toFixed(1)}:${t.sub}`).join('|');
  assert.notEqual(afterLeftSubs, afterRightSubs, `Horizontal tiles should shift after leftward pan at scale ${s}`);
}

// 6. Test exact Gregorian leap year accuracy (Feb 2024 = 29 d vs Feb 2026 = 28 d)
const FEB_2024_MS = Date.UTC(2024, 1, 15, 0, 0, 0);
api.init(FEB_2024_MS, 6.45);
count = api.tick(0.016, FEB_2024_MS, VW, VH);
frame = assertValidFrame(count, 'feb_2024');
const feb2024 = frame.tiles.find((t) => t.levelId === 6 && t.label.includes('Feb 2024') && t.sub === '29 d');
assert(feb2024, `Expected center Feb 2024 square to have 29 d, got ${frame.tiles.find((t) => t.levelId === 6 && t.label.includes('Feb 2024'))?.sub}`);

const FEB_2026_MS = Date.UTC(2026, 1, 15, 0, 0, 0);
api.init(FEB_2026_MS, 6.45);
count = api.tick(0.016, FEB_2026_MS, VW, VH);
frame = assertValidFrame(count, 'feb_2026');
const feb2026 = frame.tiles.find((t) => t.levelId === 6 && t.label.includes('Feb 2026') && t.sub === '28 d');
assert(feb2026, `Expected center Feb 2026 square to have 28 d, got ${frame.tiles.find((t) => t.levelId === 6 && t.label.includes('Feb 2026'))?.sub}`);

console.log('[verify:wasm] All ChronoTile Rust/WASM verification checks passed!');
console.log(`  - Binary size: ${(wasmBytes.byteLength / 1024).toFixed(2)} KB (0 host imports)`);
console.log('  - Boot NOW marker & tile hierarchy: OK');
console.log('  - Infinite zoom in (10^3.5 s -> 10^-180 s) with dot/solo morphing: OK');
console.log('  - Infinite zoom out (10^0 s -> 10^+180 s) with dot collapse: OK');
console.log('  - Infinite top-down scroll across 4 scale regimes: OK');
console.log('  - Infinite left-right 2D square scroll across 4 scale regimes: OK');
console.log('  - Exact 1:1 square tile geometry check: OK');
console.log('  - Proleptic Gregorian leap year check (Feb 2024 = 29 d, Feb 2026 = 28 d): OK');
