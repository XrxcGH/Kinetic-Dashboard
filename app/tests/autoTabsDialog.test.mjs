// Auto tabs while a dialog is open: STOP changes the wanted tab, and the dialog of a card would close with its tab
// ("Show me how").  The tab changes once the dialog is closed.
// Never pass a DOM node to assert.equal (tests/solo/dom.mjs).
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  globalThis.devicePixelRatio = 1;
  D = await setupDom('auto-tabs-dialog', [
    `export { Modal } from './src/components/Modal.tsx';`,
    `export { useLayout, selectTab } from './src/dashboard/layoutStore.ts';`,
    `export { startRobotEvents } from './src/dashboard/robotEvents.ts';`,
  ]);
  M = D.M;
  M.startRobotEvents();
});
after(() => D?.cleanup());

const active = () => M.useLayout.getState().activeTabId;
const wait = () => M.act(async () => new Promise((ok) => setTimeout(ok, 20)));

test('STOP with a dialog open keeps the tab until the dialog closes; a tab that the dialog chose stays', async () => {
  const sock = D.connect();
  const state = (name, s) => M.act(async () => sock.deliver({ t: 'opmodeState', name, state: s, ts: 1000 }));
  await M.act(async () => sock.deliver({ t: 'opmodes', list: [{ name: 'Drive', group: 'Main', flavor: 'TELEOP' }] }));
  const tabs = [['setup', 'disabled'], ['teleop', 'teleop'], ['mine', undefined]].map(([id, mode]) => ({ id, name: id, mode, widgets: [] }));
  M.useLayout.setState({ loaded: true, autoSwitch: true, autoSwitchPausedKey: null, activeTabId: 'setup', layout: { version: 1, tabs } });
  const open = () => D.mount(M.createElement(M.Modal, { title: 'Show me how', onClose() {} }, 'text'));
  await state('Drive', 'RUNNING');
  assert.equal(active(), 'teleop');
  let dialog = await open();
  await state('Drive', 'STOPPED');
  assert.equal(active(), 'teleop', 'the card of the dialog stays');
  const second = await open();
  await dialog.unmount();
  await wait();
  assert.equal(active(), 'teleop', 'another dialog is open');
  await second.unmount();
  await wait();
  assert.equal(active(), 'setup');

  await state('Drive', 'RUNNING');
  dialog = await open();
  await state('Drive', 'STOPPED');
  M.selectTab('mine', false);
  await dialog.unmount();
  await wait();
  assert.equal(active(), 'mine');
});
