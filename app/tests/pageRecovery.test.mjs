// The app page comes back when its renderer process ends (electron/lib/pageRecovery.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { MAX_RELOADS, RELOAD_WINDOW_MS, recoverPage } from '../electron/lib/pageRecovery.ts';

function setup(answer = false) {
  const page = Object.assign(new EventEmitter(), { reloads: 0, dead: false, isDestroyed: () => page.dead, reload: () => page.reloads++ });
  const s = { page, lines: [], asked: 0, t: 0 };
  recoverPage(page, { log: (l) => s.lines.push(l), ask: async () => (s.asked++, answer), now: () => s.t });
  s.crash = (reason = 'crashed') => page.emit('render-process-gone', {}, { reason, exitCode: 5 });
  return s;
}

test('a crash is logged with its reason and the page reloads', () => {
  const s = setup();
  s.crash();
  assert.equal(s.page.reloads, 1);
  assert.match(s.lines[0], /crashed, exit code 5/);
});

test('a clean exit or a closed window does not reload', () => {
  const s = setup();
  s.crash('clean-exit');
  s.page.dead = true;
  s.crash();
  assert.equal(s.page.reloads, 0);
});

test('a page that keeps ending asks instead of looping', async () => {
  const s = setup();
  for (let i = 0; i <= MAX_RELOADS; i++) s.crash();
  await Promise.resolve();
  assert.equal(s.page.reloads, MAX_RELOADS);
  assert.equal(s.asked, 1);
});

test('Reload in the question loads the page and counts from zero again', async () => {
  const s = setup(true);
  for (let i = 0; i <= MAX_RELOADS; i++) s.crash();
  await new Promise((r) => setImmediate(r));
  assert.equal(s.page.reloads, MAX_RELOADS + 1);
  s.crash();
  assert.equal(s.page.reloads, MAX_RELOADS + 2);
});

test('crashes far apart always reload', () => {
  const s = setup();
  for (let i = 0; i < 10; i++) {
    s.crash();
    s.t += RELOAD_WINDOW_MS;
  }
  assert.equal(s.page.reloads, 10);
  assert.equal(s.asked, 0);
});
