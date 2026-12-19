// Solo Phase B, solo-wake (SOLO-TESTING-SPEC §2.8): the run view (app/src/tuning/RunOverlay.tsx) holds the desktop
// app's powerSaveBlocker while the run has not ended and the robot is connected, in a real DOM (jsdom) with a fake
// preload bridge.  One start per open view (state changes inside the run do not restart it), released when the run
// ends, the view closes, or the robot disconnects; never started without a robot.  No team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './dom.mjs';

/** The fake window.kineticNative: answers powerSaveBlocker.start with 1, 2, ... and records those channels. */
const calls = [];
let nextId = 1;
const bridge = {
  invoke(channel, ...args) {
    if (channel.startsWith('powerSaveBlocker.')) {
      calls.push([channel, ...args]);
      return Promise.resolve(channel === 'powerSaveBlocker.start' ? nextId++ : undefined);
    }
    return Promise.reject(new Error('Not available in this test'));
  },
  on: () => () => {},
};

// setupDom installs its own jsdom window; hand that window the bridge before the bundle (src/lib/ipc.ts) reads it.
let current;
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  get: () => current,
  set(v) {
    current = v;
    if (v && typeof v === 'object') v.kineticNative = bridge;
  },
});

let D;
let M;
before(async () => {
  D = await setupDom('wake', [`export * from './src/tuning/RunOverlay.tsx';`, `export { isElectron } from './src/lib/ipc.ts';`]);
  M = D.M;
});
after(() => D?.cleanup());

const base = (p = {}) => ({ mode: 'full', state: 'running', title: 'Forward ramp', legend: 'powered', onStop() {}, onDismiss() {}, ...p });
const starts = () => calls.filter((c) => c[0] === 'powerSaveBlocker.start').length;
const stops = () => calls.filter((c) => c[0] === 'powerSaveBlocker.stop').map((c) => c[1]);
const settle = async () => {
  await M.act(async () => {
    await D.flush();
  });
};
function reset() {
  calls.length = 0;
}

test('the bundle sees the desktop bridge', () => {
  assert.equal(M.isElectron, true);
});

test('no robot connected: the open view never starts a blocker', async () => {
  reset();
  M.useRobot.getState().disconnect();
  const ui = await D.mount(M.createElement(M.RunOverlay, base()));
  await settle();
  assert.equal(starts(), 0);
  await ui.unmount();
  assert.equal(stops().length, 0);
});

test('one start while the run goes on; released when the run ends, and not again when the view closes', async () => {
  D.connect();
  reset();
  const ui = await D.mount(M.createElement(M.RunOverlay, base({ state: 'counting', secondsLeft: 3 })));
  await settle();
  assert.equal(starts(), 1);
  for (const state of ['running', 'push', 'still']) {
    await ui.render(M.createElement(M.RunOverlay, base({ state })));
    await settle();
  }
  assert.equal(starts(), 1, 'state changes inside the run keep the same blocker');
  assert.equal(stops().length, 0);
  await ui.render(M.createElement(M.RunOverlay, base({ state: 'done' })));
  await settle();
  assert.deepEqual(stops(), [1], 'released when the run ends, while the view still shows Done');
  await ui.unmount();
  await settle();
  assert.deepEqual(stops(), [1]);
});

test('released when the view closes mid-run', async () => {
  D.connect();
  reset();
  const ui = await D.mount(M.createElement(M.RunOverlay, base({ mode: 'band' })));
  await settle();
  assert.equal(starts(), 1);
  const id = nextId - 1;
  await ui.unmount();
  await settle();
  assert.deepEqual(stops(), [id]);
});

test('released when the robot disconnects, and held again when it reconnects during the run', async () => {
  D.connect();
  reset();
  const ui = await D.mount(M.createElement(M.RunOverlay, base()));
  await settle();
  assert.equal(starts(), 1);
  const id = nextId - 1;
  await M.act(async () => M.useRobot.getState().disconnect());
  await settle();
  assert.deepEqual(stops(), [id]);
  await M.act(async () => {
    D.connect();
  });
  await settle();
  assert.equal(starts(), 2);
  await ui.unmount();
  await settle();
  assert.equal(stops().length, 2);
});
