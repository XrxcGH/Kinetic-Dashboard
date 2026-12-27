// The gain editor keeps to the minimum, maximum, and step that the robot declares for a tunable: its buttons send no
// value the robot would refuse (jsdom, tests/solo/dom.mjs).
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('gain-limits', [`export { GainEditor } from './src/tuning/GainEditor.tsx';`]);
  M = D.M;
});
after(() => D?.cleanup());

const ID = 'Shooter.KI';
const field = (value, more) => ({ id: ID, group: 'Shooter', name: 'KI', type: 'double', value, default: 0, modified: false, readOnly: false, ...more });
async function editor(f) {
  await M.act(async () => M.useRobot.setState({ tunableById: { [ID]: f } }));
  const ui = await D.mount(M.createElement(M.GainEditor, { id: ID, quick: 'pid' }));
  const [minus, plus] = ui.host.querySelectorAll('.sp-stepper button');
  return { ui, minus, plus };
}

test('the step is the one the robot declares, and minus is off at the minimum, plus at the maximum', async () => {
  let e = await editor(field(0, { min: 0, max: 10, step: 0.5 }));
  assert.equal(e.minus.getAttribute('aria-label'), 'KI: Minus 0.5');
  assert.deepEqual([e.minus.disabled, e.plus.disabled], [true, false]);
  await e.ui.unmount();
  e = await editor(field(10, { min: 0, max: 10, step: 0.5 }));
  assert.deepEqual([e.minus.disabled, e.plus.disabled], [false, true]);
  await e.ui.unmount();
});

test('a step past the minimum sends the minimum', async () => {
  const sent = [];
  M.useRobot.setState({ tune: async (id, v) => (sent.push([id, v]), { ok: true }) });
  const e = await editor(field(0.2, { min: 0, max: 10, step: 0.5 }));
  await M.act(async () => e.minus.click());
  assert.deepEqual(sent, [[ID, 0]]);
  await e.ui.unmount();
});

test('without limits and a step, both buttons work and the step follows the value', async () => {
  const e = await editor(field(40, {}));
  assert.equal(e.plus.getAttribute('aria-label'), 'KI: Plus 1');
  assert.deepEqual([e.minus.disabled, e.plus.disabled], [false, false]);
  await e.ui.unmount();
});
