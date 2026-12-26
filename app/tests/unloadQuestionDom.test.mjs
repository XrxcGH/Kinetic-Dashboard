// The question about unsaved work in the page (src/shell/UnloadQuestion.tsx): STOP works while it is open.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
let ask;
const calls = [];
before(async () => {
  const bridge = {
    invoke: async (channel, ...args) => (channel.startsWith('window.unload') && calls.push([channel, ...args]), null),
    on: (channel, cb) => (channel === 'window.unloadAsk' && (ask = cb), () => {}),
  };
  // setupDom makes the window and loads the app at once, so the bridge goes in as the window is installed.
  let win;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    get: () => win,
    set: (w) => {
      win = w;
      w.kineticNative = bridge;
    },
  });
  D = await setupDom('unload-question', [
    `export { UnloadQuestion } from './src/shell/UnloadQuestion.tsx';`,
    `export { onEscStop } from './src/robot/autoStop.ts';`,
  ]);
  M = D.M;
});
after(() => D?.cleanup());

const Q = { message: 'A recording is not saved to a file.', detail: 'It is only in memory.' };
const buttons = () => [...D.win.document.querySelectorAll('.modal .op-stop, .modal-actions button')];
const button = (re) => buttons().find((b) => re.test(b.textContent));
const open = () => D.win.document.querySelectorAll('[role=alertdialog]').length;
const show = () => M.act(async () => ask({ ...Q }));

test('it tells main that it shows, asks once, and sends the answer', async () => {
  const host = await D.mount(M.createElement(M.UnloadQuestion));
  await show();
  await show();
  assert.equal(open(), 1);
  assert.deepEqual(calls.splice(0), [['window.unloadShown'], ['window.unloadShown']]);
  assert.equal(D.win.document.activeElement.textContent, 'Cancel');
  assert.equal(button(/STOP/) === undefined, true, 'no robot runs');
  await M.act(async () => button(/^Leave without saving$/).click());
  assert.deepEqual([open(), calls.splice(0)], [0, [['window.unloadAnswer', true]]]);
  await show();
  await M.act(async () => button(/^Cancel$/).click());
  assert.deepEqual([open(), calls.splice(0)], [0, [['window.unloadShown'], ['window.unloadAnswer', false]]]);
  await host.unmount();
});

test('while an OpMode runs, its STOP button sends STOP and leaves it open, and Esc sends STOP and cancels', async () => {
  D.win.addEventListener('keydown', M.onEscStop, true); // as App.tsx does
  const host = await D.mount(M.createElement(M.UnloadQuestion));
  let sock;
  await M.act(async () => {
    sock = D.connect();
    sock.deliver({ t: 'opmodeState', name: 'Drive', state: 'RUNNING', ts: 1000 });
  });
  const stops = () => sock.of('opmode').filter((m) => m.action === 'stop').length;
  await show();
  await M.act(async () => button(/STOP/).click());
  assert.deepEqual([stops(), open()], [1, 1]);
  assert.equal(D.win.document.activeElement.textContent, 'Cancel');
  calls.length = 0;
  await M.act(async () => D.win.document.activeElement.dispatchEvent(new D.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  assert.deepEqual([stops(), open(), calls], [2, 0, [['window.unloadAnswer', false]]]);
  await host.unmount();
  await M.act(async () => M.useRobot.getState().disconnect());
});
