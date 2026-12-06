// Bundles electron/main.ts, electron/preload.ts, and electron/cad/cadWorker.ts into dist-electron/ (CommonJS, Node
// target). occt-import-js stays external: it is LGPL-2.1, so it ships as a separate, replaceable module, and its wasm
// is listed in build.asarUnpack in package.json.
import { build } from 'esbuild';
import { noSharp } from './esbuild-no-sharp.mjs';

const common = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: true,
  external: ['electron', 'occt-import-js'],
  logLevel: 'info',
};

await build({ ...common, entryPoints: ['electron/main.ts'], outfile: 'dist-electron/main.js' });
await build({ ...common, entryPoints: ['electron/preload.ts'], outfile: 'dist-electron/preload.js' });
// cadWorker.ts uses createRequire(import.meta.url) only when it is imported as ESM (tests); the CommonJS bundle always
// has `require`, so the empty import.meta there is expected.
await build({
  ...common,
  entryPoints: ['electron/cad/cadWorker.ts'],
  outfile: 'dist-electron/cadWorker.js',
  logOverride: { 'empty-import-meta': 'silent' },
  plugins: [noSharp],
});
