// Shared helper for the 1.9.0 fix tests (S3W14 m-fix19; not a test file itself): bundles app modules that use the Vite
// aliases, JSX, or CSS imports with esbuild into a fresh OS temp folder and loads the bundle, with the few browser
// stand-ins their modules read at load.  Nothing is written inside the repository.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const REPO = path.resolve(APP, '..');
export const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
export const readRepo = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');

function installBrowserStandIns() {
  const anything = () =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : anything()),
      apply: () => anything(),
      construct: () => anything(),
      set: () => true,
    });
  const store = new Map();
  globalThis.window ??= globalThis;
  globalThis.devicePixelRatio ??= 1;
  globalThis.document ??= anything();
  globalThis.localStorage ??= {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.dispatchEvent ??= () => true;
  globalThis.requestAnimationFrame ??= (fn) => setTimeout(() => fn(Date.now()), 0);
  globalThis.cancelAnimationFrame ??= (h) => clearTimeout(h);
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

/**
 * Bundles `lines` (an entry module's source lines, relative to app/) and returns its exports; `cleanup()` removes the
 * temp folder.
 */
export async function bundle(name, lines) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `kinetic-fix19-${name}-`));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: { contents: lines.join('\n'), resolveDir: APP, loader: 'ts', sourcefile: `${name}.entry.ts` },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.svg': 'text' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
    nodePaths: [path.join(APP, 'node_modules')],
  });
  installBrowserStandIns();
  const mod = createRequire(import.meta.url)(out);
  return { mod, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}
