// Robot Web Apps while Kinetic is connected to a simulator: no answer is normal there, so the page asks nobody to join
// the robot Wi-Fi and shows no red badge (jsdom, tests/solo/dom.mjs).
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('web-apps-sim', [`export { default as IntegrationsPage } from './src/pages/IntegrationsPage.tsx';`], {
    // the desktop app
    beforeLoad: (win) => (win.kineticNative = { invoke: async () => null, on: () => () => {} }),
  });
  M = D.M;
  globalThis.fetch = D.win.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
});
after(() => D?.cleanup());

async function page(sim) {
  D.connect();
  await M.act(async () => M.useRobot.setState({ hello: { ...M.useRobot.getState().hello, robot: { name: 'Robot', sim } } }));
  const ui = await D.mount(M.createElement(M.IntegrationsPage));
  await M.act(async () => new Promise((r) => setTimeout(r, 200)));
  const out = { text: ui.host.textContent, red: ui.host.querySelectorAll('.wa-card .badge.err').length, warn: ui.host.querySelectorAll('.wa-section-head .badge.warn').length };
  await ui.unmount();
  return out;
}

test('a simulator has no robot pages, and the page says so', async () => {
  const p = await page(true);
  assert.match(p.text, /The simulator does not have these pages\./);
  assert.doesNotMatch(p.text, /Join the robot Wi-Fi|No robot page answers/);
  assert.deepEqual([p.red, p.warn], [0, 0]);
});

test('a robot whose pages do not answer keeps the warning', async () => {
  const p = await page(false);
  assert.match(p.text, /No robot page answers at .*Join the robot Wi-Fi/);
  assert.ok(p.red > 0 && p.warn === 1);
});
