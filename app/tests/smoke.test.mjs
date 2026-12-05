// Unit tests for the production smoke mode (electron/smoke.ts): KINETIC_SMOKE=1 exits 0 after the main window loads
// and 1 when it fails to load, the renderer dies, or nothing happens in time.  A fake window and app stand in for
// Electron.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { isSmokeRun, resetSmokeWatchForTests, SMOKE_TIMEOUT_MS, startSmokeWatch } from '../electron/smoke.ts';

const SMOKE = { KINETIC_SMOKE: '1' };

function fakes() {
  const webContents = new EventEmitter();
  const exits = [];
  const lines = [];
  return { win: { webContents }, app: { exit: (code) => exits.push(code) }, exits, lines, log: (l) => lines.push(l) };
}

beforeEach(() => resetSmokeWatchForTests());

test('isSmokeRun: only KINETIC_SMOKE=1', () => {
  assert.equal(isSmokeRun({ KINETIC_SMOKE: '1' }), true);
  assert.equal(isSmokeRun({}), false);
  assert.equal(isSmokeRun({ KINETIC_SMOKE: '0' }), false);
  assert.equal(isSmokeRun({ KINETIC_SMOKE: 'true' }), false);
  assert.equal(SMOKE_TIMEOUT_MS, 60_000);
});

test('not a smoke run: nothing is watched and nothing exits', () => {
  const f = fakes();
  assert.equal(startSmokeWatch(f.win, f.app, { env: {}, log: f.log }), false);
  assert.equal(f.win.webContents.listenerCount('did-finish-load'), 0);
  f.win.webContents.emit('did-finish-load');
  assert.deepEqual(f.exits, []);
});

test('the page loads: exit code 0, once', () => {
  const f = fakes();
  assert.equal(startSmokeWatch(f.win, f.app, { env: SMOKE, log: f.log }), true);
  f.win.webContents.emit('did-finish-load');
  f.win.webContents.emit('render-process-gone', {}, { reason: 'killed', exitCode: 9 });
  assert.deepEqual(f.exits, [0]);
  assert.match(f.lines[0], /^\[smoke\] ok/);
});

test('the main frame fails to load: exit code 1; a subframe failure is ignored', () => {
  const f = fakes();
  startSmokeWatch(f.win, f.app, { env: SMOKE, log: f.log });
  f.win.webContents.emit('did-fail-load', {}, -2, 'ERR_FAILED', 'https://example.org/frame', false);
  assert.deepEqual(f.exits, []);
  f.win.webContents.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'file:///dist/index.html', true);
  assert.deepEqual(f.exits, [1]);
  assert.match(f.lines[0], /ERR_FILE_NOT_FOUND/);
});

test('the renderer dies: exit code 1', () => {
  const f = fakes();
  startSmokeWatch(f.win, f.app, { env: SMOKE, log: f.log });
  f.win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
  assert.deepEqual(f.exits, [1]);
  assert.match(f.lines[0], /crashed/);
});

test('nothing happens in time: exit code 1', async () => {
  const f = fakes();
  startSmokeWatch(f.win, f.app, { env: SMOKE, log: f.log, timeoutMs: 20 });
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(f.exits, [1]);
  assert.match(f.lines[0], /did not finish loading/);
});

test('only the first window is watched', () => {
  const a = fakes();
  const b = fakes();
  assert.equal(startSmokeWatch(a.win, a.app, { env: SMOKE, log: a.log }), true);
  assert.equal(startSmokeWatch(b.win, b.app, { env: SMOKE, log: b.log }), false);
  a.win.webContents.emit('did-finish-load');
  assert.deepEqual(a.exits, [0]);
});
