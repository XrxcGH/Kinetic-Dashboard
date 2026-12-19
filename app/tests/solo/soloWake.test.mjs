// Solo Phase B, solo-wake (SOLO-TESTING-SPEC §2.8, PS3-AMENDMENT R08): the powerSaveBlocker.* channels keep the display
// awake while a run view is open.  The main-process bookkeeping (electron/lib/powerSave.ts): start, stop, a double
// start, a double stop, ids it never started, bad ids, the cap, and the release when the page reloads, its renderer is
// gone, or the window closes.  The handlers (electron/ipc/powerSave.ts) with a stub 'electron' and a fake window, wired
// into electron/ipc/index.ts and no longer pending.  The renderer side (holdPowerSaveBlocker in src/lib/ipc.ts) through
// a fake preload bridge, and a graceful no-op in a plain browser.  No team's names.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../practice/seasonHooks.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(path.join(APP, rel), 'utf8');

/** A fake of Electron's powerSaveBlocker: ids count up, and it records every call. */
function fakeBlocker() {
  const live = new Set();
  const calls = [];
  let next = 0;
  return {
    live,
    calls,
    start(type) {
      calls.push(['start', type]);
      const id = next++;
      live.add(id);
      return id;
    },
    stop(id) {
      calls.push(['stop', id]);
      return live.delete(id);
    },
    isStarted(id) {
      return live.has(id);
    },
  };
}

// The handlers module imports { powerSaveBlocker } from 'electron': this hook (registered after seasonHooks, so it runs
// first) hands it the fake in globalThis.__kineticPowerSave.
globalThis.__kineticPowerSave = fakeBlocker();
const STUB = `data:text/javascript,${encodeURIComponent('export const powerSaveBlocker = globalThis.__kineticPowerSave; export default { powerSaveBlocker };')}`;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'electron') return { url: STUB, shortCircuit: true };
    return next(specifier, context);
  },
});

const L = await import('../../electron/lib/powerSave.ts');

test('start holds one display-sleep blocker and stop releases it', () => {
  const api = fakeBlocker();
  const b = L.createPowerSaveBlocks(api);
  const id = b.start();
  assert.deepEqual(api.calls, [['start', 'prevent-display-sleep']]);
  assert.equal(L.POWER_SAVE_TYPE, 'prevent-display-sleep');
  assert.equal(b.isStarted(id), true);
  assert.equal(b.count(), 1);
  b.stop(id);
  assert.equal(api.live.size, 0);
  assert.equal(b.isStarted(id), false);
  assert.equal(b.count(), 0);
});

test('a double start holds two blockers; stopping one keeps the other, and a second stop does nothing', () => {
  const api = fakeBlocker();
  const b = L.createPowerSaveBlocks(api);
  const a = b.start();
  const c = b.start();
  assert.notEqual(a, c);
  assert.equal(api.live.size, 2);
  b.stop(a);
  assert.equal(b.isStarted(a), false);
  assert.equal(b.isStarted(c), true);
  const before = api.calls.length;
  b.stop(a);
  assert.equal(api.calls.length, before, 'stopping a stopped id does not reach Electron');
  b.stop(c);
  assert.equal(api.live.size, 0);
});

test('only blockers it started can be stopped or asked about; ids are checked', () => {
  const api = fakeBlocker();
  const other = api.start('prevent-app-suspension'); // started elsewhere in the main process
  const b = L.createPowerSaveBlocks(api);
  assert.equal(b.isStarted(other), false);
  b.stop(other);
  assert.equal(api.live.has(other), true, 'a blocker it did not start is left alone');
  b.stop(12345); // unknown: nothing
  for (const bad of ['1', -1, 1.5, NaN, Infinity, null, undefined, {}, [0]]) {
    assert.throws(() => b.stop(bad), /id must be a wake request id/, String(bad));
    assert.throws(() => b.isStarted(bad), /id must be a wake request id/, String(bad));
  }
});

test('the cap refuses a fifth blocker until one is released; stopAll releases every one', () => {
  const api = fakeBlocker();
  const b = L.createPowerSaveBlocks(api);
  const ids = Array.from({ length: L.POWER_SAVE_MAX }, () => b.start());
  assert.equal(L.POWER_SAVE_MAX, 4);
  assert.throws(() => b.start(), /Too many wake requests are open/);
  assert.equal(api.live.size, 4);
  b.stop(ids[0]);
  b.start();
  b.stopAll();
  assert.equal(api.live.size, 0);
  assert.equal(b.count(), 0);
});

test('released when the page reloads, its renderer is gone, or the webContents is destroyed; not on in-page routes', () => {
  const page = new EventEmitter();
  let n = 0;
  L.releaseOnPageEnd(page, () => n++);
  page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true }); // a hash route change
  page.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false }); // a frame inside the page
  assert.equal(n, 0);
  page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }); // reload
  assert.equal(n, 1);
  page.emit('render-process-gone', {}, { reason: 'crashed' });
  assert.equal(n, 2);
  page.emit('destroyed');
  assert.equal(n, 3);
  page.emit('destroyed');
  assert.equal(n, 3, 'destroyed is heard once');
});

test('the handlers: start needs the app window, and closing the window releases every blocker', async () => {
  const { setMainWindow } = await import('../../electron/windowRef.ts');
  const { powerSaveHandlers: h } = await import('../../electron/ipc/powerSave.ts');
  const api = globalThis.__kineticPowerSave;
  setMainWindow(null);
  assert.throws(() => h['powerSaveBlocker.start'](), /No app window is open/);

  const webContents = new EventEmitter();
  setMainWindow({ webContents, isDestroyed: () => false });
  const a = h['powerSaveBlocker.start']();
  const b = h['powerSaveBlocker.start']('prevent-app-suspension'); // extra arguments are ignored: never another type
  assert.equal(api.calls.filter((c) => c[0] === 'start').every((c) => c[1] === 'prevent-display-sleep'), true);
  assert.equal(h['powerSaveBlocker.isStarted'](a), true);
  assert.equal(webContents.listenerCount('destroyed'), 1, 'the window is watched once, however many starts');
  h['powerSaveBlocker.stop'](a);
  assert.equal(h['powerSaveBlocker.isStarted'](a), false);
  assert.equal(h['powerSaveBlocker.isStarted'](b), true);
  assert.throws(() => h['powerSaveBlocker.stop']('0'), /id must be a wake request id/);

  // A reload releases what the old page held.
  webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.equal(h['powerSaveBlocker.isStarted'](b), false);
  assert.equal(api.live.size, 0);

  // The window closes with a blocker held.
  const c = h['powerSaveBlocker.start']();
  assert.equal(api.live.has(c), true);
  webContents.emit('destroyed');
  assert.equal(api.live.size, 0);
  setMainWindow(null);
});

test('the channels are real handlers spread into index.ts, and none is pending', async () => {
  const { PENDING_HANDLERS } = await import('../../electron/ipc/pending.ts');
  const { powerSaveHandlers } = await import('../../electron/ipc/powerSave.ts');
  const channels = ['powerSaveBlocker.start', 'powerSaveBlocker.stop', 'powerSaveBlocker.isStarted'];
  assert.deepEqual(Object.keys(powerSaveHandlers).sort(), [...channels].sort());
  for (const ch of channels) assert.ok(!(ch in PENDING_HANDLERS), `${ch} is still pending`);
  const index = read('electron/ipc/index.ts');
  assert.match(index, /^\s*\.\.\.powerSaveHandlers,/m);
  assert.match(index, /import \{ powerSaveHandlers \} from '\.\/powerSave';/);
  assert.ok(!/powerSaveBlocker/.test(read('electron/ipc/pending.ts')), 'pending.ts still names powerSaveBlocker');
});

// ------------------------------------------------------------------------------------------------ renderer

/** A fake preload bridge (window.kineticNative) that answers powerSaveBlocker.start when `resolveStart` is called. */
function fakeBridge() {
  const calls = [];
  const pendingStarts = [];
  let next = 7;
  return {
    calls,
    pendingStarts,
    invoke(channel, ...args) {
      calls.push([channel, ...args]);
      if (channel === 'powerSaveBlocker.start') return new Promise((resolve) => pendingStarts.push(() => resolve(next++)));
      return Promise.resolve(undefined);
    },
    on: () => () => {},
    resolveStart() {
      pendingStarts.shift()();
    },
  };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

/** src/lib/ipc.ts loaded fresh with this window (it reads window.kineticNative at load). */
async function loadIpc(win, tag) {
  const prev = globalThis.window;
  globalThis.window = win;
  try {
    return await import(`../../src/lib/ipc.ts?${tag}`);
  } finally {
    globalThis.window = prev;
  }
}

test('holdPowerSaveBlocker: start, release, a release before the start answered, and a double release', async () => {
  const bridge = fakeBridge();
  const ipc = await loadIpc({ kineticNative: bridge }, 'desktop');
  assert.equal(ipc.isElectron, true);

  const release = ipc.holdPowerSaveBlocker();
  assert.deepEqual(bridge.calls, [['powerSaveBlocker.start']]);
  bridge.resolveStart();
  await flush();
  release();
  release();
  assert.deepEqual(bridge.calls, [['powerSaveBlocker.start'], ['powerSaveBlocker.stop', 7]], 'stopped once with its id');

  // Released before main answered: it stops as soon as the id arrives.
  bridge.calls.length = 0;
  const early = ipc.holdPowerSaveBlocker();
  early();
  assert.deepEqual(bridge.calls, [['powerSaveBlocker.start']]);
  bridge.resolveStart();
  await flush();
  assert.deepEqual(bridge.calls, [['powerSaveBlocker.start'], ['powerSaveBlocker.stop', 8]]);

  // A refused start (the cap) and a failing stop are ignored.
  let rejected = 0;
  const failing = {
    start: () => Promise.reject(new Error('Too many wake requests are open')),
    stop: () => {
      rejected++;
      return Promise.reject(new Error('gone'));
    },
  };
  const r1 = ipc.holdPowerSaveBlocker(failing);
  await flush();
  r1();
  assert.equal(rejected, 0, 'nothing to stop when the start was refused');
  const r2 = ipc.holdPowerSaveBlocker({ start: () => Promise.resolve(3), stop: failing.stop });
  await flush();
  r2();
  await flush();
  assert.equal(rejected, 1);
});

test('holdPowerSaveBlocker does nothing in a plain browser', async () => {
  const ipc = await loadIpc({}, 'browser');
  assert.equal(ipc.isElectron, false);
  const release = ipc.holdPowerSaveBlocker();
  assert.equal(typeof release, 'function');
  release();
  release();
});
