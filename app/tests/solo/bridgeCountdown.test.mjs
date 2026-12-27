// The Continue countdown of Pedro's AutoTune panel (app/src/pages/drivetuning/BridgePanel.tsx) in a real DOM: Continue
// starts the step's OpMode at 0, so losing the robot connection or a freeze before that cancels it.  No team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('bridge-countdown', [`export { BridgePanel } from './src/pages/drivetuning/BridgePanel.tsx';`, `export { bridge } from './src/pages/drivetuning/bridgeStore.ts';`]);
  M = D.M;
  D.win.document.hasFocus = () => true;
  D.win.Element.prototype.scrollIntoView = () => {};
});
after(() => D?.cleanup());

const card = { kind: 'confirm', requestId: 1, title: 'Next', message: '', display: null, cannotStop: false };
/** The panel with a step waiting, and Continue pressed. */
async function counting() {
  const sock = D.connect();
  M.bridge.preview({ session: { state: { phase: 'running' }, card, steps: [], noStopSteps: [] } });
  const ui = await D.mount(M.createElement(M.BridgePanel, { gate: { kind: 'ready' }, testActive: false }));
  await M.act(async () => [...ui.host.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Continue').click());
  assert.match(ui.host.textContent, /Starting in 3/);
  return { sock, ui };
}

test('a lost robot connection cancels it and says so', async () => {
  const { sock, ui } = await counting();
  await M.act(async () => {
    sock.readyState = 3;
    sock.onclose?.();
  });
  assert.doesNotMatch(ui.host.textContent, /Starting in/);
  assert.match(ui.host.textContent, /The robot is not connected\./);
  await ui.unmount();
});

test('a freeze cancels it and says so', async () => {
  const { ui } = await counting();
  const until = performance.now() + 2700;
  while (performance.now() < until); // nothing runs, as in a freeze
  await M.act(async () => new Promise((r) => setTimeout(r, 50)));
  assert.doesNotMatch(ui.host.textContent, /Starting in/);
  assert.match(ui.host.textContent, /stopped because the computer paused/);
  await ui.unmount();
});
