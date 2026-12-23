// Settings > Layouts listed the first layout as "default" while the title bar said "Default" (1.9.13, L53): on a disk
// that ignores case, a save keeps an old default.json's own name.  dashboard/layoutStore.ts writes it again under the
// right case when the app starts, and leaves two separate layouts alone.  The store runs on a fake disk.
// Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let tmp;
let out;

before(async () => {
  // The real path: require.cache keys are real paths, and macOS's temp folder is a symlink.
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-layout-case-')));
  out = path.join(tmp, 'bundle.cjs');
  await build({
    entryPoints: [path.join(APP, 'src/dashboard/layoutStore.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
  });
});
after(() => tmp && fs.rmSync(tmp, { recursive: true, force: true }));

const layout = (tab) => ({ version: 1, tabs: [{ id: 't1', name: tab, widgets: [] }] });

/** Starts a fresh copy of the store on a disk with these files (name to layout) and this remembered layout name. */
async function start(files, current, { ignoresCase = true } = {}) {
  const disk = new Map(Object.entries(files));
  const find = (n) => (disk.has(n) ? n : ignoresCase ? [...disk.keys()].find((k) => k.toLowerCase() === n.toLowerCase()) : undefined);
  const ls = new Map(current ? [['kinetic.layoutName', current]] : []);
  const g = globalThis;
  g.window = g;
  g.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => void ls.set(k, String(v)), removeItem: (k) => void ls.delete(k) };
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.addEventListener = () => {};
  g.removeEventListener = () => {};
  g.document ??= { addEventListener() {}, removeEventListener() {}, documentElement: { style: { setProperty() {} }, dataset: {} } };
  const layouts = {
    list: async () => [...disk.keys()].map((name) => ({ name, file: name, modified: 1 })),
    load: async (n) => (find(n) ? structuredClone(disk.get(find(n))) : null),
    save: async (n, d) => void disk.set(find(n) ?? n, d),
    remove: async (n) => void disk.delete(find(n)),
  };
  g.kineticNative = {
    invoke: async (channel, ...args) => (channel.startsWith('layouts.') ? layouts[channel.slice(8)](...args) : null),
    on: () => () => {},
  };
  delete createRequire(import.meta.url).cache[out];
  const M = createRequire(import.meta.url)(out);
  await M.ensureLayoutLoaded(() => layout('Generated'));
  const s = M.useLayout.getState();
  return { names: [...disk.keys()].sort(), disk, name: s.name, tab: s.layout.tabs[0].name };
}

test('default.json under the name "Default" is written again as Default, with its tabs', async () => {
  const r = await start({ default: layout('Mine') }, 'Default');
  assert.deepEqual(r.names, ['Default']);
  assert.equal(r.name, 'Default');
  assert.equal(r.tab, 'Mine');
  assert.equal(r.disk.get('Default').tabs[0].name, 'Mine');
});

test('the old name still becomes Default once', async () => {
  const r = await start({ default: layout('Mine') }, 'default');
  assert.deepEqual([r.names, r.name, r.tab], [['Default'], 'Default', 'Mine']);
});

test('two separate layouts, or another current layout, are left alone', async () => {
  const two = await start({ default: layout('Old'), Default: layout('New') }, 'Default', { ignoresCase: false });
  assert.deepEqual([two.names, two.tab], [['Default', 'default'], 'New']);
  const other = await start({ default: layout('Old'), Pit: layout('Pit tab') }, 'Pit');
  assert.deepEqual([other.names, other.tab], [['Pit', 'default'], 'Pit tab']);
});
