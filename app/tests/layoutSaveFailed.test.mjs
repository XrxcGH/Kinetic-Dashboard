// A dashboard layout that could not be written to disk: it stays "Not saved", Kinetic tries again (soon at first, then
// less often) and on the next change, and the changes come back at the next start, also after another layout was opened
// or a rename failed.  dashboard/layoutStore.ts runs on a fake disk that can refuse to write, with a fake clock.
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
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-layout-save-')));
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
    // the messages, as text
    plugins: [{ name: 'said', setup: (b) => b.onLoad({ filter: /components[\\/]toast\.tsx$/ }, (a) => ({ loader: 'tsx', contents: `${fs.readFileSync(a.path, 'utf8').replace('export function notify(', 'export const notify: typeof show = (...a) => (globalThis.__said?.push(a[0]), show(...a));\nfunction show(')}` })) }],
  });
});
after(() => tmp && fs.rmSync(tmp, { recursive: true, force: true }));

const layout = (tab) => ({ version: 1, tabs: [{ id: 't1', name: tab, widgets: [] }] });

/** This laptop: its layout files, what the app keeps in its own storage, and whether the disk refuses to write. */
const laptop = (files) => ({ disk: new Map(Object.entries(files)), ls: new Map([['kinetic.layoutName', Object.keys(files)[0]]]), full: false, saves: 0, unreadable: [], flushed: [] });

/** Lets everything that waits for an answer from the disk finish. */
const settle = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

/** Starts Kinetic on this laptop.  Every earlier copy counts as closed or crashed. */
async function start(t, pc) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const listeners = {};
  const g = globalThis;
  g.window = g;
  g.localStorage = new Proxy(
    { getItem: (k) => pc.ls.get(k) ?? null, setItem: (k, v) => void pc.ls.set(k, String(v)), removeItem: (k) => void pc.ls.delete(k) },
    { ownKeys: () => [...pc.ls.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) },
  );
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.addEventListener = (type, fn) => void (listeners[type] = fn);
  g.removeEventListener = () => {};
  g.document ??= { addEventListener() {}, removeEventListener() {}, documentElement: { style: { setProperty() {} }, dataset: {} } };
  const layouts = {
    list: async () => [...pc.disk.keys()].map((name) => ({ name, file: name, modified: 1 })),
    load: async (n) => {
      if (pc.unreadable.includes(n)) throw new Error(`${n}.json could not be read (EBUSY).`);
      return pc.disk.has(n) ? structuredClone(pc.disk.get(n)) : null;
    },
    save: async (n, d) => {
      pc.saves++;
      if (pc.full) throw new Error("Error invoking remote method 'layouts.save': Error: ENOSPC: no space left on device");
      pc.disk.set(n, structuredClone(d));
    },
    remove: async (n) => {
      if (pc.locked === n) throw new Error(`Error invoking remote method 'layouts.remove': Error: ${n}.json could not be deleted: another program is using it, or access is denied.`);
      pc.disk.delete(n);
    },
    // What a crash right after this leaves of the waiting copy.
    flushKept: async () => {
      pc.flushed.push(JSON.parse(pc.ls.get('kinetic.layoutPending.Pit') ?? 'null')?.layout.tabs[0].name ?? null);
      throw new Error('flush failed');
    },
  };
  g.kineticNative = { invoke: async (channel, ...args) => (channel.startsWith('layouts.') ? layouts[channel.slice(8)](...args) : null), on: () => () => {} };
  const req = createRequire(import.meta.url);
  delete req.cache[out];
  const M = req(out);
  await M.ensureLayoutLoaded(() => layout('Generated'));
  await settle();
  const st = () => M.useLayout.getState();
  return {
    M,
    st,
    tab: () => st().layout.tabs[0].name,
    edit: (name) => M.commit((l) => ({ ...l, tabs: [{ ...l.tabs[0], name }] })),
    after: async (ms) => {
      t.mock.timers.tick(ms);
      await settle();
    },
    close: () => listeners.beforeunload(),
  };
}

const onDisk = (pc, name = 'Pit') => pc.disk.get(name)?.tabs[0].name;

test('a failed save stays unsaved, and is tried again, less and less often, until it works', async (t) => {
  const pc = laptop({ Pit: layout('Old') });
  const k = await start(t, pc);
  pc.full = true;
  k.edit('New');
  await k.after(800);
  assert.deepEqual([k.st().dirty, k.st().saveFailed, k.st().lastSavedAt], [true, true, null]);
  assert.equal(pc.saves, 1);
  await k.after(4999);
  assert.equal(pc.saves, 1, 'not at once');
  await k.after(1);
  assert.equal(pc.saves, 2);
  await k.after(9999);
  assert.equal(pc.saves, 2, 'later each time');
  await k.after(1);
  assert.equal(pc.saves, 3);
  for (let i = 0; i < 8; i++) await k.after(60_000);
  const before = pc.saves;
  await k.after(60_000);
  assert.equal(pc.saves, before + 1, 'at least once a minute');
  assert.equal(k.st().dirty, true);
  pc.full = false;
  await k.after(60_000);
  assert.deepEqual([k.st().dirty, k.st().saveFailed, onDisk(pc)], [false, false, 'New']);
  assert.equal(pc.ls.has('kinetic.layoutPending.Pit'), false);
  const saved = pc.saves;
  await k.after(600_000);
  assert.equal(pc.saves, saved, 'and then it stops');
});

test('the waiting copy goes to disk each time it changes, and only then', async (t) => {
  const pc = laptop({ Pit: layout('Old') });
  const k = await start(t, pc);
  k.edit('Saved');
  await k.after(800);
  assert.deepEqual(pc.flushed, [], 'no copy, nothing to write');
  pc.full = true;
  for (const name of ['N', 'Ne', 'New']) k.edit(name);
  await k.after(800);
  assert.deepEqual(pc.flushed, ['New']);
  await k.after(5000);
  await k.after(10_000);
  assert.deepEqual([pc.saves, pc.flushed], [4, ['New']], 'new tries leave the same copy');
  k.edit('Newer');
  await k.after(800);
  assert.deepEqual(pc.flushed, ['New', 'Newer']);
  pc.full = false;
  await k.after(60_000);
  assert.deepEqual([onDisk(pc), pc.flushed], ['Newer', ['New', 'Newer', null]], 'a crash after the save does not bring the old copy back');
});

test('the next change saves right away, also while Kinetic waits to try again', async (t) => {
  const pc = laptop({ Pit: layout('Old') });
  const k = await start(t, pc);
  pc.full = true;
  k.edit('New');
  await k.after(800);
  pc.full = false;
  k.edit('Newer');
  await k.after(800);
  assert.deepEqual([k.st().dirty, k.st().saveFailed, onDisk(pc)], [false, false, 'Newer']);
});

test('the changes come back at the next start, after a close and after a crash, and are saved then', async (t) => {
  for (const close of [true, false]) {
    const pc = laptop({ Pit: layout('Old') });
    const k = await start(t, pc);
    pc.full = true;
    k.edit('New');
    await k.after(800);
    if (close) k.close();
    await settle();
    // The disk is still full at the next start: it is shown, and still not called saved.
    const again = await start(t, pc);
    assert.equal(again.tab(), 'New');
    await again.after(800);
    assert.deepEqual([again.st().dirty, again.st().saveFailed, onDisk(pc)], [true, true, 'Old']);
    pc.full = false;
    const last = await start(t, pc);
    await last.after(800);
    assert.deepEqual([last.tab(), last.st().dirty, onDisk(pc)], ['New', false, 'New']);
  }
});

test('opening another layout after a failed save keeps the changes for when the first one opens again', async (t) => {
  const pc = laptop({ Pit: layout('Old'), Drive: layout('Drive tab') });
  const k = await start(t, pc);
  pc.full = true;
  k.edit('New');
  await k.after(800);
  assert.equal(await k.M.switchLayout('Drive'), true);
  assert.deepEqual([k.tab(), k.st().dirty, k.st().saveFailed], ['Drive tab', false, false]);
  pc.full = false;
  assert.equal(await k.M.switchLayout('Pit'), true);
  await k.after(800);
  assert.deepEqual([k.tab(), k.st().dirty, onDisk(pc)], ['New', false, 'New']);
});

test('a layout saved as a copy has cards of its own with the same OpMode pick, also after Undo (P-16)', async (t) => {
  const card = (id, children) => ({ id, type: children ? 'list-layout' : 'opmode-control', title: '', x: 0, y: 0, w: 4, h: 3, config: {}, ...(children ? { children } : {}) });
  const pc = laptop({ Pit: { version: 1, tabs: [{ id: 't1', name: 'Old', widgets: [card('w1'), card('w2', [card('w3')])] }] } });
  const pick = (id) => pc.ls.get(`kinetic.opmode.selected.${id}`);
  pc.ls.set('kinetic.opmode.selected.w1', '"Auto Blue"');
  pc.ls.set('kinetic.opmode.selected.w3', '"Drive"');
  const k = await start(t, pc);
  k.edit('New');
  const ids = () => k.st().layout.tabs.flatMap((tab) => [tab.id, ...tab.widgets.flatMap((w) => [w.id, ...(w.children ?? []).map((c) => c.id)])]);
  const old = ids();
  await k.M.saveLayoutAs('Copy');
  const now = ids();
  assert.equal(now.length, 4);
  assert.deepEqual(now.filter((id) => old.includes(id)), []);
  assert.equal(k.st().activeTabId, now[0]);
  assert.deepEqual([pick(now[1]), pick(now[3])], ['"Auto Blue"', '"Drive"']);
  pc.ls.set(`kinetic.opmode.selected.${now[1]}`, '"Auto Red"');
  assert.equal(pick('w1'), '"Auto Blue"');
  k.M.undo();
  assert.deepEqual([k.tab(), ids()], ['Old', now]);
  await k.M.saveLayoutAs('Copy');
  assert.deepEqual(ids(), now, 'saved under its own name');
});

test('a layout from a file gets card ids and OpMode picks of its own, and Undo brings the old cards back', async (t) => {
  const card = (id) => ({ id, type: 'opmode-control', title: '', x: 0, y: 0, w: 4, h: 3, config: {} });
  const file = { version: 1, tabs: [{ id: 't0', name: 'First', widgets: [] }, { id: 't1', name: 'Old', widgets: [card('w1')] }] };
  const pc = laptop({ Pit: file });
  pc.ls.set('kinetic.opmode.selected.w1', '"Auto Blue"');
  const k = await start(t, pc);
  k.M.selectTab('t1');
  k.M.replaceLayout(structuredClone(file));
  const [, tab] = k.st().layout.tabs;
  assert.notEqual(tab.widgets[0].id, 'w1');
  assert.equal(k.st().activeTabId, tab.id, 'the open tab stays open');
  assert.equal(pc.ls.get(`kinetic.opmode.selected.${tab.widgets[0].id}`), '"Auto Blue"');
  k.M.undo();
  assert.equal(k.st().layout.tabs[1].widgets[0].id, 'w1');
});

test('a layout that was never written to disk is still listed', async (t) => {
  const pc = laptop({ Pit: layout('Old') });
  const k = await start(t, pc);
  pc.full = true;
  await k.M.saveLayoutAs('Copy');
  assert.equal(k.st().saveFailed, true);
  assert.equal(await k.M.switchLayout('Pit'), true);
  assert.deepEqual((await k.M.listLayouts()).map((l) => l.name).sort(), ['Copy', 'Pit']);
  await k.M.deleteLayout('Copy');
  assert.deepEqual((await k.M.listLayouts()).map((l) => l.name), ['Pit']);
});

test('a layout stored over one with waiting changes wins', async (t) => {
  const pc = laptop({ Pit: layout('Old'), Drive: layout('Drive tab') });
  const k = await start(t, pc);
  pc.full = true;
  k.edit('New');
  await k.M.switchLayout('Drive');
  pc.full = false;
  await k.M.storeLayout('Pit', layout('Imported'));
  await k.M.switchLayout('Pit');
  assert.equal(k.tab(), 'Imported');
});

test('changes to a layout file that could not be read are not left behind by opening another layout', async (t) => {
  const pc = laptop({ Pit: layout('Old'), Drive: layout('Drive tab') });
  pc.unreadable = ['Pit'];
  const k = await start(t, pc);
  pc.full = true;
  k.edit('New');
  assert.equal(await k.M.switchLayout('Drive'), false);
  assert.deepEqual([k.st().name, k.tab(), k.st().dirty], ['Pit', 'New', true]);
  assert.equal(pc.ls.has('kinetic.layoutPending.Pit'), false);
  // The header says that closing loses them, and saving under another name, which the warning suggests, keeps them.
  assert.deepEqual([k.st().saveFailed, k.st().notKept], [true, true]);
  pc.full = false;
  await k.M.saveLayoutAs('Pit 2');
  assert.deepEqual([k.st().dirty, onDisk(pc), onDisk(pc, 'Pit 2')], [false, 'Old', 'New']);
});

test('a layout whose changes are kept does not say that closing loses them', async (t) => {
  const pc = laptop({ Pit: layout('Old') });
  const k = await start(t, pc);
  pc.full = true;
  k.edit('New');
  await k.after(800);
  assert.deepEqual([k.st().saveFailed, k.st().notKept], [true, false]);
});

test('a rename never replaces another layout, also one whose name has other capitals', async (t) => {
  for (const to of ['Drive', 'DRIVE', ' drive']) {
    const pc = laptop({ Pit: layout('Pit tab'), Drive: layout('Drive tab'), Shop: layout('Shop tab') });
    const k = await start(t, pc);
    for (const from of ['Pit', 'Shop']) await assert.rejects(k.M.renameLayout(from, to), /has this name already/);
    assert.deepEqual([[...pc.disk.keys()], onDisk(pc), onDisk(pc, 'Drive'), onDisk(pc, 'Shop'), k.st().name], [['Pit', 'Drive', 'Shop'], 'Pit tab', 'Drive tab', 'Shop tab', 'Pit']);
  }
});

test('the taken names have the open layout once, and leave out the layout that is renamed', async (t) => {
  const pc = laptop({ Pit: layout('Pit tab'), Drive: layout('Drive tab') });
  const k = await start(t, pc);
  assert.deepEqual(await k.M.takenLayoutNames(), ['Pit', 'Drive']);
  assert.deepEqual(await k.M.takenLayoutNames('Pit'), ['Drive']);
});

test('a layout whose file cannot be deleted is not called deleted, and a rename of it changes nothing', async (t) => {
  const pc = laptop({ Pit: layout('Pit tab'), Drive: layout('Drive tab') });
  const k = await start(t, pc);
  pc.locked = 'Drive';
  await assert.rejects(k.M.deleteLayout('Drive'), /could not be deleted/);
  await assert.rejects(k.M.renameLayout('Drive', 'Shop'), /could not be deleted/);
  await assert.rejects(k.M.renameLayout('Drive', 'DRIVE'), /could not be deleted/);
  assert.deepEqual([[...pc.disk.keys()], onDisk(pc, 'Drive')], [['Pit', 'Drive'], 'Drive tab']);
});

test('Settings > Layouts asks before it saves or adds a layout over another one', () => {
  const tab = fs.readFileSync(path.join(APP, 'src/pages/settings/LayoutsTab.tsx'), 'utf8');
  assert.equal(tab.match(/const name = typed && \(await nameToSave\(typed\)\);\s*if \(!name\) return;/g).length, 2, 'Save as, and Add from a file');
  assert.match(tab, /const taken = await takenLayoutNames\(old\);[^;]*validate: \(v\) => layoutNameProblem\(v, taken\)/, 'Rename');
});

test('a rename that fails loses nothing, and one that works leaves no copy under the old name', async (t) => {
  for (const [to, tab] of [['Shop', 'New'], ['PIT', 'New']]) {
    const pc = laptop({ Pit: layout('Old') });
    const k = await start(t, pc);
    pc.full = true;
    k.edit('New');
    await k.after(800);
    await assert.rejects(k.M.renameLayout('Pit', to));
    assert.deepEqual([k.st().name, k.st().dirty], ['Pit', true]);
    const again = await start(t, pc);
    assert.equal(again.tab(), tab);
    pc.full = false;
    await again.M.renameLayout('Pit', to);
    await again.after(60_000);
    assert.deepEqual([[...pc.disk.keys()], onDisk(pc, to), again.st().name, again.st().dirty], [[to], 'New', to, false]);
    assert.equal([...pc.ls.keys()].some((key) => key.startsWith('kinetic.layoutPending.')), false);
  }
});

test('a change of case only, on a saved layout, is not lost when the disk refuses the new file', async (t) => {
  const pc = laptop({ Pit: layout('Old') });
  const k = await start(t, pc);
  pc.full = true;
  await assert.rejects(k.M.renameLayout('Pit', 'PIT'));
  assert.equal(k.st().dirty, true);
  assert.equal((await start(t, pc)).tab(), 'Old');
});

test('a browser whose storage is full never says Saved, and keeps the layout open', async (t) => {
  const bridge = globalThis.kineticNative;
  const req = createRequire(import.meta.url);
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ls = new Map([['kinetic.layoutName', 'Pit']]);
  let full = false;
  delete globalThis.kineticNative;
  globalThis.localStorage = {
    getItem: (k) => ls.get(k) ?? null,
    setItem: (k, v) => {
      if (full) throw new DOMException('full', 'QuotaExceededError');
      ls.set(k, String(v));
    },
    removeItem: (k) => void ls.delete(k),
  };
  delete req.cache[out];
  try {
    const M = req(out);
    const st = () => M.useLayout.getState();
    await M.ensureLayoutLoaded(() => layout('Generated'));
    await M.storeLayout('Drive', layout('Drive tab'));
    full = true;
    M.commit((l) => ({ ...l, tabs: [{ ...l.tabs[0], name: 'New' }] }));
    t.mock.timers.tick(800);
    await settle();
    assert.deepEqual([st().dirty, st().saveFailed], [true, true]);
    assert.equal(await M.switchLayout('Drive'), false, 'leaving would lose the changes');
    assert.equal(st().layout.tabs[0].name, 'New');
    full = false;
    t.mock.timers.tick(60_000);
    await settle();
    assert.deepEqual([st().dirty, st().saveFailed], [false, false]);
    assert.equal(await M.switchLayout('Drive'), true);
    // Another window renames the open layout: the advice is what works, not an export or free space.
    const said = (globalThis.__said = []);
    M.commit((l) => ({ ...l, tabs: [{ ...l.tabs[0], name: 'Mine' }] }));
    for (const key of [...ls.keys()]) if (key.endsWith('.Drive')) ls.delete(key);
    assert.equal(await M.switchLayout('Pit'), false);
    const text = said.at(-1);
    assert.match(text, /Another window renamed or deleted "Drive"\. Press Save this layout as… to keep your changes, then try again\./);
    assert.doesNotMatch(text, /Export|free some space/);
    assert.equal(st().layout.tabs[0].name, 'Mine');
  } finally {
    globalThis.kineticNative = bridge;
  }
});

test('the header and the File menu say Not saved', () => {
  const page = fs.readFileSync(path.join(APP, 'src/pages/DashboardPage.tsx'), 'utf8');
  const menus = fs.readFileSync(path.join(APP, 'src/dashboard/dashMenus.tsx'), 'utf8');
  assert.match(menus, /!dirty \? 'Saved' : failed \? 'Not saved' : 'Saving…'/);
  assert.match(menus, /\$\{saveStateText\(dirty, failed\)\}/);
  assert.equal(page.match(/saveStateText\(/g).length, 2, 'the strip and the screen reader line');
  assert.match(page, /const saveIconOnly = level >= 2 && !notSaved;/, 'its words stay in a narrow window');
});

test('a rename that a program with the file open stops says so, and nothing about a restart', async (t) => {
  const k = await start(t, laptop({ Pit: layout('Pit tab') }));
  const inUse = 'another program is using it, or access is denied';
  for (const why of [`Pit.json could not be read (${inUse}). Close any program that has it open, then restart Kinetic. If you change the dashboard first, Kinetic keeps the file under another name.`, `Pit.json could not be deleted: ${inUse}.`]) {
    const text = k.M.renameFailedText('Pit', new Error(`Error invoking remote method 'layouts.load': Error: ${why}`));
    assert.match(text, /^"Pit" keeps its name, because another program is using its file/);
    assert.match(text, /then rename the layout again\.$/);
    assert.doesNotMatch(text, /restart|another name|deleted/);
  }
  assert.equal(k.M.renameFailedText('Pit', new Error('Layout "Pit" could not be read.')), 'Layout "Pit" could not be read.');
});

/** Two windows of one browser on the same stored layout; a write in one tells the other, as a browser does. */
async function twoWindows(t, run) {
  const bridge = globalThis.kineticNative;
  const req = createRequire(import.meta.url);
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ls = new Map([['kinetic.layoutName', 'Pit'], ['kinetic.layout.Pit', JSON.stringify(layout('Old'))]]);
  const heard = [];
  let told = true;
  delete globalThis.kineticNative;
  const open = async () => {
    const mine = [];
    const leaving = [];
    heard.push(mine);
    const write = (key, newValue) => {
      if (newValue == null) ls.delete(key);
      else ls.set(key, newValue);
      if (told) for (const other of heard) if (other !== mine) for (const fn of other) fn({ key, newValue });
    };
    globalThis.addEventListener = (type, fn) => (type === 'storage' ? mine.push(fn) : type === 'beforeunload' && leaving.push(fn));
    globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => write(k, String(v)), removeItem: (k) => write(k, null) };
    const storage = globalThis.localStorage;
    delete req.cache[out];
    const M = req(out);
    await M.ensureLayoutLoaded(() => layout('Generated'));
    const st = () => M.useLayout.getState();
    const here = () => { globalThis.localStorage = storage; };
    return {
      M,
      st,
      here,
      tabs: () => st().layout.tabs.map((x) => x.name),
      add: (name) => { here(); M.commit((l) => ({ ...l, tabs: [...l.tabs, { id: name, name, widgets: [] }] })); },
      /** Closing the window: whether the browser asks first. */
      close: () => { here(); let asked = false; for (const fn of leaving) fn({ preventDefault: () => { asked = true; } }); return asked; },
      save: async () => { here(); const ok = await M.saveNow(true); await settle(); return ok; },
    };
  };
  try {
    await run(await open(), await open(), { stored: (n = 'Pit') => JSON.parse(ls.get(`kinetic.layout.${n}`)).tabs.map((x) => x.name), has: (n) => ls.has(`kinetic.layout.${n}`), tell: (on) => { told = on; } });
  } finally {
    globalThis.kineticNative = bridge;
  }
}

test('two browser windows: a window without changes of its own follows the other one', async (t) => {
  await twoWindows(t, async (a, b, disk) => {
    a.add('FROM A');
    await a.save();
    assert.deepEqual(b.tabs(), ['Old', 'FROM A']);
    assert.deepEqual([b.st().dirty, b.st().undoStack.length], [false, 1], 'Undo goes back to what was on screen');
    b.add('FROM B');
    await b.save();
    assert.deepEqual(disk.stored(), ['Old', 'FROM A', 'FROM B']);
    assert.deepEqual(a.tabs(), ['Old', 'FROM A', 'FROM B']);
  });
});

test('two browser windows: changes in both are never written over each other, and the later one says Not saved', async (t) => {
  await twoWindows(t, async (a, b, disk) => {
    a.add('FROM A');
    b.add('FROM B');
    assert.equal(await a.save(), true);
    assert.deepEqual(b.tabs(), ['Old', 'FROM B'], 'its own changes stay on screen');
    assert.equal(await b.save(), false);
    assert.deepEqual(disk.stored(), ['Old', 'FROM A']);
    assert.deepEqual([b.st().dirty, b.st().saveFailed, b.st().notKept, b.st().changedElsewhere], [true, true, true, true]);
    a.add('MORE');
    assert.deepEqual([a.close(), b.close()], [false, true], 'closing asks only where changes would be lost');
    assert.deepEqual(disk.stored(), ['Old', 'FROM A', 'MORE']);
    // Another name keeps both.
    b.here();
    await b.M.saveLayoutAs('Pit 2');
    assert.deepEqual([disk.stored(), disk.stored('Pit 2'), b.st().dirty], [['Old', 'FROM A', 'MORE'], ['Old', 'FROM B'], false]);
    assert.equal(b.close(), false);
  });
});

test('two browser windows: a layout that the other window renamed is not written again under its old name', async (t) => {
  await twoWindows(t, async (a, b, disk) => {
    a.here();
    await a.M.renameLayout('Pit', 'Match');
    assert.deepEqual([b.tabs(), b.close()], [['Old'], false], 'nothing of its own to lose yet');
    b.add('FROM B');
    assert.equal(await b.save(), false);
    assert.equal(disk.has('Pit'), false);
    assert.deepEqual([b.st().saveFailed, b.st().changedElsewhere, b.close()], [true, true, true]);
    b.here();
    await b.M.saveLayoutAs('Mine');
    assert.deepEqual([disk.stored('Match'), disk.stored('Mine'), b.st().dirty], [['Old'], ['Old', 'FROM B'], false]);
  });
});

test('two browser windows: loading the other version ends the conflict, and Undo has the own one', async (t) => {
  await twoWindows(t, async (a, b, disk) => {
    disk.tell(false); // the news can come late
    a.add('FROM A');
    b.add('FROM B');
    await a.save();
    assert.equal(await b.save(), false);
    b.here();
    b.M.loadOtherVersion();
    assert.deepEqual([b.tabs(), b.st().dirty, b.st().saveFailed], [['Old', 'FROM A'], false, false]);
    b.M.undo();
    assert.deepEqual(b.tabs(), ['Old', 'FROM B']);
    assert.equal(await b.save(), true, 'a choice of the person, so it is saved');
    assert.deepEqual(disk.stored(), ['Old', 'FROM B']);
  });
});
