// The keyboard focus in Settings after a control goes away: Connect to the simulator, and Rename of a layout.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
globalThis.devicePixelRatio = 1; // uPlot reads it at load
const saved = new Map([['Default', 1], ['Third', 2]]);
const layout = { version: 1, tabs: [{ id: 't1', name: 'Drive', widgets: [] }] };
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
      `export { DialogHost } from './src/components/Modal.tsx';`,
    ],
    { beforeLoad: (win) => (win.kineticNative = { invoke: async (channel, ...args) => calls[channel]?.(...args) ?? null, on: () => () => {} }) },
  );
  globalThis.MutationObserver = D.win.MutationObserver;
});
after(() => D?.cleanup());

const button = (re) => [...D.win.document.querySelectorAll('button')].find((b) => re.test(b.getAttribute('aria-label') ?? b.textContent.trim()));
const focused = () => D.win.document.activeElement.getAttribute('aria-label') ?? D.win.document.activeElement.textContent.trim();
const settle = () => D.M.act(async () => new Promise((r) => setTimeout(r, 60)));

test('after Connect to the simulator the focus is on the button beside it', async () => {
  const { M } = D;
  const page = await D.mount(M.createElement(M.NetworkTab));
  await M.act(async () => {
    M.useRobot.setState({ competitionLocal: false, competitionRobot: false });
    M.useSimulator.setState({ state: 'running', port: 5810, error: null });
  });
  await M.act(async () => {
    button(/^Connect to the simulator$/).focus();
    button(/^Connect to the simulator$/).click();
  });
  assert.equal(!button(/^Connect to the simulator$/), true, 'the button goes away');
  assert.equal(focused(), 'Stop the simulator');
  await M.act(async () => M.useRobot.getState().disconnect());
  await page.unmount();
});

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
