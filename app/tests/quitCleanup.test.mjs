// Quitting Kinetic must end the process (electron/lib/quitCleanup.ts), also with nothing to wait for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { holdQuitFor } from '../electron/lib/quitCleanup.ts';

/** Like Electron: a quit() made while will-quit is being handled, microtasks included, is ignored. */
function fakeApp() {
  let cb;
  let quitting = false;
  return {
    ended: false,
    quits: 0,
    on(_event, f) {
      cb = f;
    },
    quit() {
      this.quits++;
      if (quitting) return;
      quitting = true;
      let held = false;
      cb({ preventDefault: () => (held = true) });
      if (!held) this.ended = true;
      setTimeout(() => (quitting = false), 0); // after the microtasks, before later timers
    },
  };
}
const later = (ms) => new Promise((r) => setTimeout(r, ms));

test('the app ends when there is nothing to wait for', async () => {
  const app = fakeApp();
  let now = 0;
  holdQuitFor(app, () => now++, async () => {});
  app.quit();
  assert.equal(app.ended, false);
  await later(60);
  assert.equal(app.ended, true);
  assert.equal(now, 2);
});

test('the quit waits for the recording, and a failure does not keep the app open', async () => {
  const app = fakeApp();
  let release;
  holdQuitFor(app, () => {}, () => new Promise((_, rej) => (release = rej)));
  app.quit();
  await later(30);
  assert.equal(app.ended, false);
  release(new Error('disk'));
  await later(60);
  assert.equal(app.ended, true);
});
