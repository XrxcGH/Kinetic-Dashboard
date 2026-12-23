// One copy of Kinetic per user data folder (electron/lib/singleInstance.ts), and when main.ts skips the lock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { claimSingleInstance } from '../electron/lib/singleInstance.ts';

function setup({ lock = true, skip = false, minimized = false, open = true } = {}) {
  const calls = [];
  const app = Object.assign(new EventEmitter(), {
    requestSingleInstanceLock: () => (calls.push('lock'), lock),
    exit: (c) => calls.push(`exit ${c}`),
  });
  const win = { isMinimized: () => minimized, restore: () => calls.push('restore'), focus: () => calls.push('focus') };
  const runs = claimSingleInstance(app, { skip, window: () => (open ? win : null), log: () => calls.push('log') });
  return { app, calls, runs };
}

test('the second copy ends at once, without the quit cleanup', () => {
  const s = setup({ lock: false });
  assert.equal(s.runs, false);
  assert.deepEqual(s.calls, ['lock', 'log', 'exit 0']);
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
  const s = setup({ skip: true, lock: false });
  assert.equal(s.runs, true);
  assert.deepEqual(s.calls, []);
});

test('main.ts claims before it starts, and skips the smoke check and development builds', () => {
  const main = readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8');
  assert.match(main, /skip: isSmokeRun\(\) \|\| !app\.isPackaged,/);
  assert.ok(main.indexOf('claimSingleInstance(app, {') < main.indexOf('app.whenReady()'));
  assert.match(main, /if \(!mayRun\) return;\s*registerLocalFileProtocol\(\);/);
});
