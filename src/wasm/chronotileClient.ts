export interface TileRecord {
  yTop: number;
  yBottom: number;
  xLeft: number;
  width: number;
  borderRadius: number;
  morphT: number;
  opacity: number;
  labelAlpha: number;
  hue: number;
  sat: number;
  light: number;
  levelId: number;
  label: string;
  sub: string;
  isPrimary: boolean;
  containsNow: boolean;
  isSolo: boolean;
  idKey: string;
}

export interface HudState {
  log10Span: number;
  nowScreenY: number;
  nowScreenX: number;
  primaryLevel: number;
  tileCount: number;
  dotCount: number;
  soloTileActive: boolean;
  nowVisible: boolean;
  autopilotMode: number;
  centerLabel: string;
  scaleLabel: string;
  soloLabel: string;
  spanExp: number;
}

export interface BreadcrumbItem {
  levelId: number;
  label: string;
}

export interface LandmarkItem {
  index: number;
  screenY: number;
  visible: boolean;
  isNow: boolean;
  name: string;
  era: string;
}

interface ChronotileExports {
  memory: WebAssembly.Memory;
  init: (nowMs: number, initialLog10Span: number) => void;
  tick: (dtSec: number, nowMs: number, vw: number, vh: number) => number;
  pan_pixels: (dyPixels: number) => void;
  pan_pixels_2d: (dxPixels: number, dyPixels: number) => void;
  set_fling: (vyPxPerSec: number) => void;
  set_fling_2d: (vxPxPerSec: number, vyPxPerSec: number) => void;
  zoom_at: (deltaLog10: number, anchorY: number) => void;
  zoom_at_2d: (deltaLog10: number, anchorX: number, anchorY: number) => void;
  set_log10_span: (newLog10Span: number) => void;
  zoom_to_tile: (tileIndex: number) => void;
  zoom_to_level: (levelId: number) => void;
  jump_to_now: () => void;
  jump_to_landmark: (index: number) => void;
  set_autopilot: (mode: number) => void;
  get_tiles_ptr: () => number;
  get_tile_stride: () => number;
  get_strings_ptr: () => number;
  get_hud_ptr: () => number;
  get_breadcrumbs_ptr: () => number;
  get_breadcrumb_count: () => number;
  get_landmarks_ptr: () => number;
  get_landmark_count: () => number;
}

declare const __BUILD_ID__: string;

let cachedModulePromise: Promise<WebAssembly.Module> | null = null;

async function loadCompiledModule(): Promise<WebAssembly.Module> {
  if (!cachedModulePromise) {
    cachedModulePromise = (async () => {
      const buildId = typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : 'dev';
      const response = await fetch(`/wasm/chronotile.wasm?v=${buildId}`);
      if (!response.ok) {
        throw new Error(`Failed to fetch /wasm/chronotile.wasm (${response.status})`);
      }
      if (typeof WebAssembly.compileStreaming === 'function') {
        try {
          return await WebAssembly.compileStreaming(response.clone());
        } catch {
          // Fall back if MIME header isn't application/wasm in a local proxy
        }
      }
      const bytes = await response.arrayBuffer();
      return WebAssembly.compile(bytes);
    })();
  }
  return cachedModulePromise;
}

export class ChronotileInstance {
  private readonly api: ChronotileExports;
  private readonly decoder = new TextDecoder('utf-8');
  private readonly tileStride: number;

  private constructor(instance: WebAssembly.Instance) {
    this.api = instance.exports as unknown as ChronotileExports;
    this.tileStride = this.api.get_tile_stride();
  }

  static async create(initialLog10Span = 5.4): Promise<ChronotileInstance> {
    const mod = await loadCompiledModule();
    const inst = await WebAssembly.instantiate(mod, {});
    const client = new ChronotileInstance(inst);
    client.init(Date.now(), initialLog10Span);
    return client;
  }

  init(nowMs: number, initialLog10Span: number): void {
    this.api.init(nowMs, initialLog10Span);
  }

  tick(dtSec: number, nowMs: number, vw: number, vh: number): number {
    return this.api.tick(dtSec, nowMs, vw, vh);
  }

  panPixels(dy: number): void {
    this.api.pan_pixels(dy);
  }

  panPixels2d(dx: number, dy: number): void {
    this.api.pan_pixels_2d(dx, dy);
  }

  setFling(vy: number): void {
    this.api.set_fling(vy);
  }

  setFling2d(vx: number, vy: number): void {
    this.api.set_fling_2d(vx, vy);
  }

  zoomAt(deltaLog10: number, anchorY: number): void {
    this.api.zoom_at(deltaLog10, anchorY);
  }

  zoomAt2d(deltaLog10: number, anchorX: number, anchorY: number): void {
    this.api.zoom_at_2d(deltaLog10, anchorX, anchorY);
  }

  setLog10Span(span: number): void {
    this.api.set_log10_span(span);
  }

  zoomToTile(tileIndex: number): void {
    this.api.zoom_to_tile(tileIndex);
  }

  zoomToLevel(levelId: number): void {
    this.api.zoom_to_level(levelId);
  }

  jumpToNow(): void {
    this.api.jump_to_now();
  }

  jumpToLandmark(index: number): void {
    this.api.jump_to_landmark(index);
  }

  setAutopilot(mode: -1 | 0 | 1): void {
    this.api.set_autopilot(mode);
  }

  private readStr(off: number, len: number): string {
    if (len === 0) return '';
    const base = this.api.get_strings_ptr();
    const view = new Uint8Array(this.api.memory.buffer, base + off, len);
    return this.decoder.decode(view);
  }

  readHud(): HudState {
    const ptr = this.api.get_hud_ptr();
    const dv = new DataView(this.api.memory.buffer, ptr, 72);
    return {
      log10Span: dv.getFloat64(0, true),
      nowScreenY: dv.getFloat32(8, true),
      nowScreenX: dv.getFloat32(64, true),
      primaryLevel: dv.getInt32(12, true),
      tileCount: dv.getUint32(16, true),
      dotCount: dv.getUint32(20, true),
      soloTileActive: dv.getUint32(24, true) !== 0,
      nowVisible: dv.getUint32(28, true) !== 0,
      autopilotMode: dv.getInt32(32, true),
      centerLabel: this.readStr(dv.getUint32(36, true), dv.getUint32(40, true)),
      scaleLabel: this.readStr(dv.getUint32(44, true), dv.getUint32(48, true)),
      soloLabel: this.readStr(dv.getUint32(52, true), dv.getUint32(56, true)),
      spanExp: dv.getInt32(60, true),
    };
  }

  readTiles(count: number): TileRecord[] {
    const ptr = this.api.get_tiles_ptr();
    const stride = this.tileStride;
    const buf = this.api.memory.buffer;
    const out: TileRecord[] = new Array(count);
    for (let i = 0; i < count; i++) {
      const dv = new DataView(buf, ptr + i * stride, stride);
      const flags = dv.getUint32(64, true);
      const idLo = dv.getUint32(68, true);
      const idHi = dv.getUint32(72, true);
      out[i] = {
        yTop: dv.getFloat32(0, true),
        yBottom: dv.getFloat32(4, true),
        xLeft: dv.getFloat32(8, true),
        width: dv.getFloat32(12, true),
        borderRadius: dv.getFloat32(16, true),
        morphT: dv.getFloat32(20, true),
        opacity: dv.getFloat32(24, true),
        labelAlpha: dv.getFloat32(28, true),
        hue: dv.getFloat32(32, true),
        sat: dv.getFloat32(36, true),
        light: dv.getFloat32(40, true),
        levelId: dv.getInt32(44, true),
        label: this.readStr(dv.getUint32(48, true), dv.getUint32(52, true)),
        sub: this.readStr(dv.getUint32(56, true), dv.getUint32(60, true)),
        isPrimary: (flags & 1) !== 0,
        containsNow: (flags & 2) !== 0,
        isSolo: (flags & 4) !== 0,
        idKey: `${idHi}:${idLo}`,
      };
    }
    return out;
  }

  readBreadcrumbs(): BreadcrumbItem[] {
    const count = this.api.get_breadcrumb_count();
    const ptr = this.api.get_breadcrumbs_ptr();
    const buf = this.api.memory.buffer;
    const out: BreadcrumbItem[] = new Array(count);
    for (let i = 0; i < count; i++) {
      const dv = new DataView(buf, ptr + i * 16, 16);
      out[i] = {
        levelId: dv.getInt32(0, true),
        label: this.readStr(dv.getUint32(4, true), dv.getUint32(8, true)),
      };
    }
    return out;
  }

  readLandmarks(): LandmarkItem[] {
    const count = this.api.get_landmark_count();
    const ptr = this.api.get_landmarks_ptr();
    const buf = this.api.memory.buffer;
    const out: LandmarkItem[] = new Array(count);
    for (let i = 0; i < count; i++) {
      const dv = new DataView(buf, ptr + i * 32, 32);
      out[i] = {
        index: i,
        screenY: dv.getFloat32(0, true),
        visible: dv.getUint32(4, true) !== 0,
        isNow: dv.getUint32(8, true) !== 0,
        name: this.readStr(dv.getUint32(12, true), dv.getUint32(16, true)),
        era: this.readStr(dv.getUint32(20, true), dv.getUint32(24, true)),
      };
    }
    return out;
  }
}
