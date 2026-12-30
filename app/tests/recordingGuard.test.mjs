// A recording that is only in memory is not lost without a question (robot/recordingGuard.ts, desktop app): the window's
// unload is blocked, the main process learns what its question is about, and Restart now asks in the app.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
const told = [];
const results = [];
before(async () => {
  const bridge = { invoke: async (channel, ...args) => (channel === 'recorder.setUnsaved' && told.push(args[0]), channel === 'window.setUnsavedResults' && results.push(args[0]), null), on: () => () => {} };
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
  D = await setupDom('recording-guard', [
    `export { guardRecordings } from './src/robot/recordingGuard.ts';`,
    `export { useRecorder, markExported } from './src/robot/recorder.ts';`,
    `export { confirmUnsavedBeforeQuit, keepUnsavedGuard } from './src/pages/editor/unsavedGuard.ts';`,
    `export { DialogHost } from './src/components/Modal.tsx';`,
  ]);
  M = D.M;
});
after(() => D?.cleanup());

const blocked = () => !D.win.dispatchEvent(new D.win.Event('beforeunload', { cancelable: true }));

test('closing asks while a recording is only in memory, and Restart now asks once, in the app', async () => {
  const host = await D.mount(M.createElement(M.DialogHost));
  M.guardRecordings();
  assert.deepEqual(results, [false], 'the page before a reload may have said true');
  assert.deepEqual([told, blocked()], [[false], false]);
  const memory = [{ name: 'run', text: 'x', size: 1, modified: 1, messages: 1 }];
  await M.act(async () => M.useRecorder.setState({ memory }));
  assert.deepEqual([told, blocked()], [[false, true], true]);

  const answer = async (label) => {
    let done;
    await M.act(async () => void (done = M.confirmUnsavedBeforeQuit('restarting')));
    const b = [...D.win.document.querySelectorAll('button')].find((x) => x.textContent.trim() === label);
    await M.act(async () => b.click());
    return done;
  };
  assert.equal(await answer('Cancel'), false);
  assert.equal(blocked(), true);
  assert.equal(await answer('Lose the recording'), true);
  assert.equal(blocked(), false, 'not asked twice');
  M.keepUnsavedGuard();
  assert.equal(blocked(), true, 'the restart did not happen');

  await M.act(async () => M.markExported('run'));
  assert.deepEqual([told, blocked()], [[false, true, false], false]);
  assert.equal(await M.confirmUnsavedBeforeQuit('restarting'), true);
  await host.unmount();
});
