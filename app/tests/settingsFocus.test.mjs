// The keyboard focus in Settings after a control goes away: Connect to the simulator, and Rename of a layout.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
globalThis.devicePixelRatio = 1; // uPlot reads it at load
const saved = new Map([['Default', 1], ['Third', 2]]);
const layout = { version: 1, tabs: [{ id: 't1', name: 'Drive', widgets: [] }] };
const invoked = [];
const calls = {
  'layouts.list': () => [...saved].map(([name, modified]) => ({ name, modified })),
  'layouts.load': () => layout,
  'layouts.save': (name) => void saved.set(name, 3),
  'layouts.rename': (a, b) => void (saved.delete(a), saved.set(b, 3)),
  'layouts.remove': (name) => void saved.delete(name),
};
before(async () => {
  D = await setupDom(
    'settings-focus',
    [
      `export { NetworkTab } from './src/pages/settings/NetworkTab.tsx';`,
      `export { LayoutsTab } from './src/pages/settings/LayoutsTab.tsx';`,
      `export { useSimulator } from './src/robot/simulator.ts';`,
      `export { FirstRunCard } from './src/dashboard/FirstRunCard.tsx';`,
      `export { setFirstRun } from './src/lib/firstRun.ts';`,
      `export { DialogHost } from './src/components/Modal.tsx';`,
    ],
    { beforeLoad: (win) => (win.kineticNative = { invoke: async (channel, ...args) => (invoked.push(channel), calls[channel]?.(...args) ?? null), on: () => () => {} }) },
  );
  globalThis.MutationObserver = D.win.MutationObserver;
});
after(() => D?.cleanup());

const button = (re) => [...D.win.document.querySelectorAll('button')].find((b) => re.test(b.getAttribute('aria-label') ?? b.textContent.trim()));
const focused = () => D.win.document.activeElement.getAttribute('aria-label') ?? D.win.document.activeElement.textContent.trim();
const settle = () => D.M.act(async () => new Promise((r) => setTimeout(r, 60)));

/** Enter as a browser does it: a focused button is clicked, anything else is not. */
const enter = () => D.M.act(async () => {
  const el = D.win.document.activeElement;
  if (el.tagName === 'BUTTON') el.click();
});

for (const [name, place] of [['Settings', 'Simulator'], ['the setup card', /^dash-setup-title$/]]) {
  test(`${name}: Enter twice on Connect to the simulator leaves the simulator running`, async () => {
    const { M } = D;
    invoked.length = 0;
    await M.act(async () => {
      M.setFirstRun('simulator');
      M.useRobot.setState({ competitionLocal: false, competitionRobot: false });
      M.useSimulator.setState({ state: 'running', port: 5810, error: null });
    });
    const page = await D.mount(M.createElement(name === 'Settings' ? M.NetworkTab : M.FirstRunCard));
    button(/^Connect to the simulator$/).focus();
    await enter();
    assert.equal(!button(/^Connect to the simulator$/), true, 'the button goes away');
    await enter();
    assert.equal(invoked.includes('simulator.stop'), false, 'nothing is stopped');
    assert.equal(M.useSimulator.getState().state, 'running');
    const el = D.win.document.activeElement;
    assert.equal(el.getAttribute('tabindex'), '-1');
    const label = el.getAttribute('aria-labelledby');
    if (typeof place === 'string') assert.equal(D.win.document.getElementById(label)?.textContent, place);
    else assert.match(label, place);
    await M.act(async () => M.useRobot.getState().disconnect());
    await page.unmount();
  });
}

test('after a rename the focus is on Rename of the renamed layout', async () => {
  const { M, win } = D;
  const page = await D.mount([M.createElement(M.LayoutsTab, { key: 'l', goDeveloper() {} }), M.createElement(M.DialogHost, { key: 'd' })]);
  await settle();
  await M.act(async () => {
    button(/^Rename Third$/).focus();
    button(/^Rename Third$/).click();
  });
  await settle();
  await M.act(async () => {
    const box = win.document.querySelector('.modal input');
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(box, 'Renamed');
    box.dispatchEvent(new win.Event('input', { bubbles: true }));
  });
  await M.act(async () => button(/^Rename$/).click());
  await settle();
  assert.equal(saved.has('Renamed'), true);
  assert.equal(focused(), 'Rename Renamed');
  await page.unmount();
});
