// One copy of Kinetic per user data folder (electron/lib/singleInstance.ts), and when main.ts skips the lock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { claimSingleInstance } from '../electron/lib/singleInstance.ts';

function setup({ lock = true, skip = false, minimized = false, open = true, waited = 5, silent = false } = {}) {
  const calls = [];
  let clock = 0;
  const app = Object.assign(new EventEmitter(), {
    requestSingleInstanceLock: () => ((clock += waited), calls.push('lock'), lock),
    exit: (c) => calls.push(`exit ${c}`),
  });
  const win = { isMinimized: () => minimized, restore: () => calls.push('restore'), focus: () => calls.push('focus') };
  const runs = claimSingleInstance(app, { skip, window: () => (open ? win : null), log: () => calls.push('log'), silent: () => silent, frozen: () => calls.push('frozen'), now: () => clock });
  return { app, calls, runs };
}

test('the second copy ends at once, without the quit cleanup', () => {
  const s = setup({ lock: false });
  assert.equal(s.runs, false);
  assert.deepEqual(s.calls, ['lock', 'log', 'exit 0']);
});

test('a first copy that does not answer is reported before the second one ends', () => {
  const s = setup({ lock: false, waited: 20_000 });
  assert.equal(s.runs, false);
  assert.deepEqual(s.calls, ['lock', 'log', 'frozen', 'exit 0']);
});

test('a first copy that is silent is reported without asking for the lock', () => {
  const s = setup({ silent: true });
  assert.equal(s.runs, false);
  assert.deepEqual(s.calls, ['log', 'frozen', 'exit 0']);
});

test('the first copy comes to the front when a second one starts', () => {
  const s = setup({ minimized: true });
  assert.equal(s.runs, true);
  s.app.emit('second-instance');
  assert.deepEqual(s.calls, ['lock', 'restore', 'focus']);
  const early = setup({ open: false });
  early.app.emit('second-instance');
  assert.deepEqual(early.calls, ['lock']);
});

test('a skipped run never asks for the lock', () => {
  const s = setup({ skip: true, lock: false, silent: true });
  assert.equal(s.runs, true);
  assert.deepEqual(s.calls, []);
});

test('main.ts claims before it starts, and skips the smoke check and development builds', () => {
  const main = readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8');
  assert.match(main, /const manyCopies = isSmokeRun\(\) \|\| !app\.isPackaged;/);
  assert.match(main, /skip: manyCopies,/);
  assert.ok(main.indexOf('claimSingleInstance(app, {') < main.indexOf('app.whenReady()'));
  assert.match(main, /if \(!mayRun\) return;\s*registerLocalFileProtocol\(\);/);
});
