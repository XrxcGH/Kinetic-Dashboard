// Drive Tuning and the other tuning pages: the red STOP of the test controls also stops an OpMode that the page did not
// start (audit 1.9.38 SG-0).  Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('page-stop', [`export { TestControls } from './src/tuning/TestControls.tsx';`, `export { ToastHost } from './src/components/toast.tsx';`]);
  M = D.M;
});
after(() => D?.cleanup());

const press = (page) => M.act(async () => page.host.querySelector('.tc-stop').click());

test('with no test running, STOP sends the OpMode STOP too; during a test it sends only the test STOP', async () => {
  const sock = D.connect();
  const page = await D.mount(M.createElement(M.TestControls));
  const stops = () => sock.of('opmode').filter((m) => m.action === 'stop').length;

  await M.act(async () => sock.deliver({ t: 'opmodeState', name: 'Tele Plain', state: 'RUNNING', ts: 1000 }));
  await press(page);
  assert.equal(stops(), 1);
  assert.equal(sock.of('testStop').length, 1);

  await M.act(async () => void M.testSession.start({ test: 'RAMP_FORWARD', target: { kind: 'drive', group: 'kinetic' }, params: {} }).catch(() => {}));
  await press(page);
  assert.equal(stops(), 1);
  assert.equal(sock.of('testStop').length, 2);
  await page.unmount();
});

test('with the link lost while an OpMode runs, STOP says that it cannot send, as Esc does, on every press', async () => {
  const sock = D.connect();
  const page = await D.mount(M.createElement('div', null, M.createElement(M.TestControls), M.createElement(M.ToastHost)));
  await M.act(async () => sock.deliver({ t: 'opmodeState', name: 'Tele Plain', state: 'RUNNING', ts: 2000 }));
  await M.act(async () => {
    sock.close();
    sock.onclose?.({ code: 1006 });
  });
  const said = () => /Not connected to the robot\. Use the Driver Station to stop the robot\./.test(D.win.document.body.textContent);
  const closeAll = () => M.act(async () => D.win.document.querySelectorAll('.toast button[aria-label^="Dismiss"], .toast-close').forEach((b) => b.click()));
  assert.equal(said(), false);
  for (let i = 0; i < 2; i++) {
    await press(page);
    await M.act(() => new Promise((r) => setTimeout(r, 30)));
    assert.equal(said(), true);
    await closeAll();
    // A closed message takes 200 ms to leave: it must not answer for the next press.
    await M.act(() => new Promise((r) => setTimeout(r, 250)));
    assert.equal(said(), false);
  }
  assert.equal(sock.of('opmode').length, 0);
  await page.unmount();
});

test('in a replay, STOP says that it cannot send', async () => {
  const page = await D.mount(M.createElement('div', null, M.createElement(M.TestControls), M.createElement(M.ToastHost)));
  const said = () => /Not connected to the robot\. Use the Driver Station to stop the robot\./.test(D.win.document.body.textContent);
  await M.act(async () => M.useRobot.getState().startReplay('run', [{ lt: 0, m: { t: 'opmodeState', name: 'Tele Plain', state: 'RUNNING', ts: 1 } }]));
  assert.equal(said(), false);
  await press(page);
  await M.act(() => new Promise((r) => setTimeout(r, 30)));
  assert.equal(said(), true);
  await M.act(async () => M.useRobot.getState().disconnect());
  await page.unmount();
});
