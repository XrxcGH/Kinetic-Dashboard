// The default Tuning tab's At speed card, in a real DOM (dashboard/atTargetCard.ts): it is about the shooter when the
// robot has one, its title names the mechanism, and an arm or a lift reads At target. Saved layouts keep their card.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
before(async () => {
  globalThis.devicePixelRatio ??= 1; // uPlot reads it at load
  D = await setupDom('at-target', [
    `export { WidgetFrame } from './src/dashboard/WidgetFrame.tsx';`,
    `export { effectiveConfig } from './src/dashboard/roleBind.ts';`,
    `export { widgetDef } from './src/dashboard/registry.ts';`,
    `export { makeDefaultLayout } from './src/dashboard/defaultLayout.ts';`,
  ]);
  globalThis.MutationObserver = D.win.MutationObserver;
  D.win.HTMLCanvasElement.prototype.getContext = () => null;
});
after(() => D?.cleanup());

const mechanism = (group, type) => [
  [`${group}/Setpoint`, 'double', { role: 'setpoint', group, ...(type ? { mech: { type, units: '', min: 0, max: 1 } } : {}) }],
  [`${group}/Measured`, 'double', { role: 'measured', group }],
  [`${group}/AtTarget`, 'boolean', { role: 'atTarget', group }],
];
const topics = (...rows) => Object.fromEntries(rows.flat().map(([name, type, meta]) => [name, { name, type, writable: false, meta }]));

/** The card exactly as saved layouts have it. */
const SAVED = {
  id: 'w1', type: 'boolean-box', title: 'At speed', x: 0, y: 0, w: 14, h: 2,
  config: { topic: '', trueText: 'AT SPEED', falseText: 'NOT READY', roles: [{ key: 'topic', bind: 'mechanism', role: 'atTarget', group: '$first' }] },
};
const seed = (tp, on = true) =>
  D.M.act(async () =>
    D.M.useRobot.setState({ status: 'connected', source: 'live', topicsListed: true, topics: tp, values: Object.fromEntries(Object.keys(tp).map((n) => [n, n.endsWith('AtTarget') ? on : 5])) }),
  );

/** [the topic it found, its title, its text] on a robot with these topics. */
async function show(tp, inst = SAVED, on = true) {
  const { M } = D;
  await seed(tp, on);
  const { config } = M.effectiveConfig(inst.config, { topics: tp });
  const h = await D.mount(
    M.createElement('div', null,
      M.createElement(M.WidgetFrame, { tabId: 't', inst, editing: false, selected: false, fresh: false, drop: null, onSettings() {}, onContextMenu() {} }),
      M.createElement('div', { id: 'card' }, M.createElement(M.widgetDef('boolean-box').component, { config, width: 600, height: 80, setConfig() {}, id: 'w1' })),
    ),
  );
  const title = h.host.querySelector('[aria-label*=" widget"]')?.getAttribute('aria-label').split(' widget')[0];
  const text = h.host.querySelector('#card .bw-bool-label')?.textContent;
  await h.unmount();
  return [config.topic, title, text];
}

test('the card is about the shooter when there is one, and names its mechanism', async () => {
  const both = topics(mechanism('Arm', 'arm'), mechanism('Shooter', 'flywheel'));
  assert.deepEqual(await show(both), ['Shooter/AtTarget', 'Shooter: at speed', 'AT SPEED']);
  assert.deepEqual(await show(both, SAVED, false), ['Shooter/AtTarget', 'Shooter: at speed', 'NOT READY']);
  assert.deepEqual(await show(topics(mechanism('Lanzador', 'flywheel'))), ['Lanzador/AtTarget', 'Lanzador: at speed', 'AT SPEED']);
  assert.deepEqual(await show(topics(mechanism('Intake', 'roller'))), ['Intake/AtTarget', 'Intake: at speed', 'AT SPEED']);
});

test('an arm or a lift reads At target', async () => {
  assert.deepEqual(await show(topics(mechanism('Arm', 'arm'))), ['Arm/AtTarget', 'Arm: at target', 'AT TARGET']);
  assert.deepEqual(await show(topics(mechanism('Lift', 'lift'), mechanism('Turret', 'turret'))), ['Lift/AtTarget', 'Lift: at target', 'AT TARGET']);
});

test('a title, a text, or a topic the user chose stays', async () => {
  const arm = topics(mechanism('Arm', 'arm'));
  assert.equal((await show(arm, { ...SAVED, title: 'Ready?' }))[1], 'Ready?');
  assert.equal((await show(arm, { ...SAVED, config: { ...SAVED.config, trueText: 'GO' } }))[2], 'GO');
  assert.deepEqual(await show(arm, { ...SAVED, config: { ...SAVED.config, topic: 'Arm/AtTarget', roles: undefined } }), ['Arm/AtTarget', 'At speed', 'AT SPEED']);
});

test('the default layout still saves the same card, so an untouched layout still follows the robot', async () => {
  await seed(topics(mechanism('Arm', 'arm'), mechanism('Shooter', 'flywheel')));
  const card = D.M.makeDefaultLayout(undefined, { name: 'at' }).tabs.find((t) => t.name === 'Tuning').widgets.find((w) => w.type === 'boolean-box');
  assert.equal(card.title, SAVED.title);
  assert.deepEqual(card.config, SAVED.config);
});
