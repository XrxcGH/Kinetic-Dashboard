// The CAD import worker (Robot 3D, item 8 C1). It runs in an Electron utilityProcess, so a heavy STEP read never takes
// the window down and cancel means killing the process. For now it only loads occt-import-js (LGPL-2.1, kept as a
// separate, replaceable module: external in scripts/build-main.mjs, its wasm unpacked from app.asar) and answers a
// `selftest` message; item 8 S9 grows it into the import engine.
//
// Ways to run it:
//   - utilityProcess.fork('dist-electron/cadWorker.js'): post { type: 'selftest' }, get { type: 'selftest', ...result }.
//   - As Node (ELECTRON_RUN_AS_NODE=1 Kinetic.exe resources/app.asar/dist-electron/cadWorker.js --selftest): prints the
//     result as JSON and exits 0 when the wasm loaded, 1 when it did not.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

/** The occt-import-js functions this worker relies on (S9 calls them). */
export const OCCT_FUNCTIONS = ['ReadStepFile', 'ReadIgesFile', 'ReadBrepFile'] as const;

export interface SelfTestResult {
  ok: boolean;
  /** The wasm file that was read (inside app.asar.unpacked in an installed Kinetic). */
  wasmPath: string;
  wasmBytes: number;
  /** True when the wasm came from the unpacked folder, not from inside app.asar. */
  unpacked: boolean;
  functions: string[];
  loadMs: number;
  node: string;
  error?: string;
}

type OcctModule = Record<string, unknown>;
type OcctFactory = (overrides: { wasmBinary?: Uint8Array; locateFile?: (p: string) => string }) => Promise<OcctModule>;

// The bundled worker is CommonJS (scripts/build-main.mjs), so `require` exists there; tests import this file as ESM.
const req: NodeRequire = typeof require === 'function' ? require : createRequire(import.meta.url);

/**
 * Maps a path inside app.asar to the same path in app.asar.unpacked (electron-builder's build.asarUnpack puts the occt
 * wasm there). Paths outside an asar come back unchanged.
 */
export function unpackedPath(p: string): string {
  return p.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
}

/** Where occt-import-js's wasm is on disk: the unpacked copy when there is one, else the resolved path. */
export function occtWasmPath(resolve: (id: string) => string = req.resolve): string {
  const resolved = resolve('occt-import-js/dist/occt-import-js.wasm');
  const unpacked = unpackedPath(resolved);
  return unpacked !== resolved && fs.existsSync(unpacked) ? unpacked : resolved;
}

/** Loads occt-import-js with its wasm read straight from disk and reports what loaded. Never throws. */
export async function runSelfTest(): Promise<SelfTestResult> {
  const started = Date.now();
  let wasmPath = '';
  let wasmBytes = 0;
  try {
    wasmPath = occtWasmPath();
    const wasmBinary = fs.readFileSync(wasmPath);
    wasmBytes = wasmBinary.length;
    const factory = req('occt-import-js') as OcctFactory;
    const occt = await factory({ wasmBinary, locateFile: (p) => (p.endsWith('.wasm') ? wasmPath : p) });
    const functions = OCCT_FUNCTIONS.filter((f) => typeof occt[f] === 'function');
    const missing = OCCT_FUNCTIONS.filter((f) => !functions.includes(f));
    return {
      ok: missing.length === 0,
      wasmPath,
      wasmBytes,
      unpacked: wasmPath.includes(`app.asar.unpacked${path.sep}`),
      functions,
      loadMs: Date.now() - started,
      node: process.versions.node,
      ...(missing.length ? { error: `occt-import-js is missing ${missing.join(', ')}` } : {}),
    };
  } catch (e) {
    return {
      ok: false,
      wasmPath,
      wasmBytes,
      unpacked: wasmPath.includes(`app.asar.unpacked${path.sep}`),
      functions: [],
      loadMs: Date.now() - started,
      node: process.versions.node,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/** The part of Electron's utilityProcess parentPort this worker uses (no electron import: it runs as plain Node too). */
interface ParentPortLike {
  on(event: 'message', listener: (e: { data: unknown }) => void): void;
  postMessage(message: unknown): void;
}

const parentPort = (process as NodeJS.Process & { parentPort?: ParentPortLike }).parentPort;

if (parentPort) {
  parentPort.on('message', (e) => {
    const msg = e.data as { type?: unknown } | null;
    if (msg && msg.type === 'selftest') {
      void runSelfTest().then((result) => parentPort.postMessage({ type: 'selftest', ...result }));
    }
  });
} else if (process.argv.includes('--selftest')) {
  void runSelfTest().then((result) => {
    process.stdout.write(`${JSON.stringify(result)}\n`);
    process.exitCode = result.ok ? 0 : 1;
  });
}
