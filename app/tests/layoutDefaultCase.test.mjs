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
async function start(files, current, { ignoresCase = true, unreadable = [], stored = {}, close = false } = {}) {
  const disk = new Map(Object.entries(files));
  const find = (n) => (disk.has(n) ? n : ignoresCase ? [...disk.keys()].find((k) => k.toLowerCase() === n.toLowerCase()) : undefined);
  const ls = new Map([...(current ? [['kinetic.layoutName', current]] : []), ...Object.entries(stored)]);
  const saves = [];
  const listeners = {};
  const g = globalThis;
  g.window = g;
  g.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => void ls.set(k, String(v)), removeItem: (k) => void ls.delete(k) };
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.addEventListener = (type, fn) => void (listeners[type] = fn);
  g.removeEventListener = () => {};
  g.document ??= { addEventListener() {}, removeEventListener() {}, documentElement: { style: { setProperty() {} }, dataset: {} } };
  const layouts = {
    list: async () => [...disk.keys()].map((name) => ({ name, file: name, modified: 1 })),
    load: async (n) => {
      if (unreadable.includes(find(n))) throw new Error(`Error invoking remote method 'layouts.load': Error: ${n}.json could not be read (EBUSY).`);
      return find(n) ? structuredClone(disk.get(find(n))) : null;
    },
    save: async (n, d) => {
      saves.push(n);
      disk.set(find(n) ?? n, d);
    },
    remove: async (n) => void disk.delete(find(n)),
  };
  g.kineticNative = {
    invoke: async (channel, ...args) => (channel.startsWith('layouts.') ? layouts[channel.slice(8)](...args) : null),
    on: () => () => {},
  };
  delete createRequire(import.meta.url).cache[out];
  const M = createRequire(import.meta.url)(out);
  await M.ensureLayoutLoaded(() => layout('Generated'));
  await new Promise((r) => setTimeout(r, 20));
  const s = M.useLayout.getState();
  if (close) {
    M.commit((l) => ({ ...l, tabs: [{ ...l.tabs[0], name: 'Edited' }] }));
    listeners.beforeunload();
  }
  return { saves, ls, M, names: [...disk.keys()].sort(), disk, name: s.name, tab: s.layout.tabs[0].name };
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

// 1.9.14 (K12): a file that is there but cannot be read is not "no layout yet".
test('an unreadable layout shows the defaults and saves nothing over the file', async () => {
  for (const [files, current] of [[{ Default: layout('Mine') }, 'Default'], [{ default: layout('Mine') }, 'Default'], [{ default: layout('Mine') }, 'default'], [{ Pit: layout('Mine') }, 'Pit']]) {
    const name = Object.keys(files)[0];
    const r = await start(files, current, { unreadable: [name] });
    assert.equal(r.tab, 'Generated');
    assert.deepEqual(r.saves, []);
    assert.equal(r.disk.get(name).tabs[0].name, 'Mine');
    // No signature: no card is added, and saved, by itself when a robot connects.
    assert.equal(JSON.parse(r.ls.get(`kinetic.layoutAuto.${r.name}`)).sig, null);
  }
});

test('an unreadable layout shows the copy in the app storage when there is one', async () => {
  const r = await start({ Pit: layout('Mine') }, 'Pit', { unreadable: ['Pit'], stored: { 'kinetic.layout.Pit': JSON.stringify(layout('Copy')) } });
  assert.deepEqual([r.tab, r.saves], ['Copy', []]);
});

test('closing after a change to an unreadable layout leaves no pending copy for the next start to save over it', async () => {
  const bad = await start({ Pit: layout('Mine') }, 'Pit', { unreadable: ['Pit'], close: true });
  assert.equal(bad.ls.has('kinetic.layoutPending.Pit'), false);
  const good = await start({ Pit: layout('Mine') }, 'Pit', { close: true });
  assert.equal(good.ls.has('kinetic.layoutPending.Pit'), true);
});

test('a first start still saves the default tabs, and opening an unreadable layout changes nothing', async () => {
  const r = await start({}, 'Default');
  assert.deepEqual([r.tab, r.names], ['Generated', ['Default']]);
  const two = await start({ Pit: layout('Pit tab'), Bad: layout('Bad tab') }, 'Pit', { unreadable: ['Bad'] });
  assert.equal(await two.M.switchLayout('Bad'), false);
  assert.equal(two.M.useLayout.getState().name, 'Pit');
  assert.deepEqual(two.saves, []);
});
