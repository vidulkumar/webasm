import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const manifestPath = join(rootDir, 'crates', 'chronotile-wasm', 'Cargo.toml');
const targetWasm = join(
  rootDir,
  'crates',
  'chronotile-wasm',
  'target',
  'wasm32-unknown-unknown',
  'release',
  'chronotile_wasm.wasm'
);
const outDir = join(rootDir, 'public', 'wasm');
const outWasm = join(outDir, 'chronotile.wasm');

function findCargo() {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const cargoHomeBin = join(homedir(), '.cargo', 'bin', `cargo${ext}`);
  if (existsSync(cargoHomeBin)) {
    return cargoHomeBin;
  }
  return `cargo${ext}`;
}

const cargo = findCargo();
const cargoBinDir = dirname(cargo);
const envPath =
  cargoBinDir && cargoBinDir !== '.'
    ? `${cargoBinDir}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH || ''}`
    : process.env.PATH;

console.log(`[build:wasm] Compiling chronotile-wasm via ${cargo}...`);
execFileSync(
  cargo,
  [
    'build',
    '--manifest-path',
    manifestPath,
    '--target',
    'wasm32-unknown-unknown',
    '--release',
  ],
  {
    stdio: 'inherit',
    env: { ...process.env, PATH: envPath },
  }
);

if (!existsSync(targetWasm)) {
  throw new Error(`Expected compiled wasm binary not found at ${targetWasm}`);
}

mkdirSync(outDir, { recursive: true });
copyFileSync(targetWasm, outWasm);
const sizeKb = (statSync(outWasm).size / 1024).toFixed(2);
console.log(`[build:wasm] Wrote ${outWasm} (${sizeKb} KB)`);
