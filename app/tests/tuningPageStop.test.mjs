// Drive Tuning and the other tuning pages: the red STOP of the test controls also stops an OpMode that the page did not
// start (audit 1.9.38 SG-0).  Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('page-stop', [`export { TestControls } from './src/tuning/TestControls.tsx';`]);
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