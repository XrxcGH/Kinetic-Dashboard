// The Robot check card asks the robot to watch its sensors.  When the first request comes before the Device Tester is
// ready, the robot refuses it and accepts the next one: the card then no longer says that the watch was refused.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { HELLO, setupDom } from '../solo/dom.mjs';

const TESTER = 'Kinetic Device Tester';
const DEVICES = [{ name: 'door', type: 'TouchSensor', className: 'x.TouchSensor' }];
let D;
let M;
before(async () => {
  D = await setupDom('robotcheckwatch', [`export { RobotCheckCard } from './src/pages/hardware/RobotCheckCard.tsx';`]);
  M = D.M;
});
after(() => D?.cleanup());

const wait = (ms) => M.act(() => new Promise((r) => setTimeout(r, ms)));

test('a refused watch is asked for again, and the warning goes away once the robot accepts it', async () => {
  let ready = false;
  let sock;
  await M.act(async () => {
    sock = D.connect();
    const send = sock.send.bind(sock);
    sock.send = (text) => {
      send(text);
      const m = sock.sent.at(-1);
      if (m.t !== 'hwSet' || m.req == null) return;
      const answer = ready ? { ok: true } : { ok: false, error: 'the tester is not running' };
      queueMicrotask(() => sock.deliver({ t: 'result', re: m.req, ...answer }));
    };
    sock.deliver({ ...HELLO, features: { ...HELLO.features, opmodeControl: true, hwMonitor: true, diag: true } });
    sock.deliver({ t: 'opmodes', list: [{ name: TESTER, group: 'Kinetic', flavor: 'TELEOP' }] });
    sock.deliver({ t: 'opmodeState', name: TESTER, state: 'RUNNING', ts: 1000 });
    sock.deliver({ t: 'devices', devices: DEVICES, configName: 'Test robot' });
  });
  const page = await D.mount(M.createElement(M.RobotCheckCard, { devices: DEVICES }));
  await wait(50);
  assert.match(page.host.textContent, /The robot refused the watch: the tester is not running/);
  await wait(700);
  assert.match(page.host.textContent, /The robot refused the watch/, 'still refused');
  ready = true;
  await wait(1200);
  assert.doesNotMatch(page.host.textContent, /The robot refused the watch/);
  const asked = sock.of('hwSet').filter((m) => m.req != null).length;
  await wait(1200);
  assert.equal(sock.of('hwSet').filter((m) => m.req != null).length, asked, 'an accepted watch goes on without questions');
  await page.unmount();
});

test('while a watch is refused, the card shows no old reading and its test cannot run or fail', async () => {
  const SENSORS = [{ name: 'front', type: 'DistanceSensor', className: 'x.DistanceSensor' }];
  let ready = true;
  let sock;
  await M.act(async () => {
    sock = D.connect();
    const send = sock.send.bind(sock);
    sock.send = (text) => {
      send(text);
      const m = sock.sent.at(-1);
      if (m.t !== 'hwSet' || m.req == null) return;
      const answer = ready ? { ok: true } : { ok: false, error: 'the tester is busy' };
      queueMicrotask(() => sock.deliver({ t: 'result', re: m.req, ...answer }));
    };
    sock.deliver({ ...HELLO, features: { ...HELLO.features, opmodeControl: true, hwMonitor: true, diag: true } });
    sock.deliver({ t: 'opmodes', list: [{ name: TESTER, group: 'Kinetic', flavor: 'TELEOP' }] });
    sock.deliver({ t: 'opmodeState', name: TESTER, state: 'RUNNING', ts: 1000 });
    sock.deliver({ t: 'devices', devices: SENSORS, configName: 'Test robot' });
    sock.deliver({ t: 'values', ts: 1000, v: { 'Tester/Sensor/front/distance': 300 } });
  });
  const page = await D.mount(M.createElement(M.RobotCheckCard, { devices: SENSORS }));
  const start = () => page.host.querySelector('button[aria-label="Start the Distance test on front"]');
  await wait(300);
  assert.match(page.host.textContent, /Reading: 300 mm/);
  assert.equal(start().disabled, false);

  // the robot starts to refuse in the middle of a test: it ends at once, without a result
  await M.act(async () => start().click());
  assert.equal(start(), null, 'running');
  ready = false;
  await wait(1200);
  assert.match(page.host.textContent, /The robot refused the watch: the tester is busy/);
  assert.doesNotMatch(page.host.textContent, /300 mm/, 'the old reading is gone');
  assert.match(page.host.textContent, /Reading: none/);
  assert.equal(start()?.disabled, true, 'the test ended, and it cannot start');
  assert.match(start().title, /refuse/);
  assert.match(page.host.querySelector('[data-rc-result="distance:front"]').textContent, /Not run yet/);

  ready = true;
  await wait(1200);
  assert.equal(start().disabled, false);
  await page.unmount();
});
