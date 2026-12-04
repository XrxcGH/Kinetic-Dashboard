// Test helper for the 7b S3 tests: lets node import the app's Vite-style modules (src/lib/season.ts and
// electron/ipc/seasons.ts) as they are.  Import this file first, then load the modules with a dynamic import().
//   - '@shared/...' resolves to app/shared/... (the Vite alias).
//   - A relative import without an extension tries .ts, .tsx, and /index.ts (Vite's resolution).
//   - A .json import becomes a module whose default export is the parsed file (Vite's JSON import).
//   - 'electron' resolves to ./electronStub.mjs (a temp userData folder and a trash that deletes).
// A minimal window and localStorage are installed, because lib/ipc.ts and lib/appSettings.ts read them at load
// (no kineticNative bridge, so isElectron is false and the browser fallbacks run).
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APP = new URL('../../', import.meta.url);
const STUB = new URL('./electronStub.mjs', import.meta.url).href;
const NOT_FOUND = new Set(['ERR_MODULE_NOT_FOUND', 'ERR_UNSUPPORTED_DIR_IMPORT']);

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'electron') return { url: STUB, shortCircuit: true };
    let spec = specifier;
    if (spec.startsWith('@shared/')) spec = new URL(`shared/${spec.slice('@shared/'.length)}`, APP).href;
    try {
      return next(spec, context);
    } catch (e) {
      if (!NOT_FOUND.has(e?.code) || !(spec.startsWith('.') || spec.startsWith('file:'))) throw e;
      for (const ext of ['.ts', '.tsx', '/index.ts']) {
        try {
          return next(spec + ext, context);
        } catch {
          /* try the next one */
        }
      }
      throw e;
    }
  },
  load(url, context, next) {
    if (url.startsWith('file:') && url.endsWith('.json')) {
      const text = readFileSync(fileURLToPath(url), 'utf8');
      return { format: 'module', source: `export default ${text};`, shortCircuit: true };
    }
    return next(url, context);
  },
});

/** A Map-backed localStorage. */
class MemoryStorage {
  #m = new Map();
  getItem(k) {
    return this.#m.has(k) ? this.#m.get(k) : null;
  }
  setItem(k, v) {
    this.#m.set(k, String(v));
  }
  removeItem(k) {
    this.#m.delete(k);
  }
  clear() {
    this.#m.clear();
  }
}

if (typeof globalThis.window === 'undefined') {
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
}
if (typeof globalThis.localStorage === 'undefined') globalThis.localStorage = new MemoryStorage();
