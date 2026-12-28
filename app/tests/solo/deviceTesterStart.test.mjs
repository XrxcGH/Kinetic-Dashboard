// Start Device Tester (Hardware page) in a real DOM with a fake robot socket: it sends INIT, waits for the robot to report
// the tester in INIT, and only then sends START, with the tester's name.  A STOP from anywhere, another OpMode, a lost
// link, leaving the page, a pause of the computer, or no report in time ends the wait without START.  Generic names only.
// Run: npm test
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './dom.mjs';

const TESTER = 'Kinetic Device Tester';
const DEVICES = [{ name: 'lift', type: 'DcMotor', className: 'com.qualcomm.hardware.lynx.LynxDcMotorController' }];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let D;
let M;
let ui;
let toasts;
let sock;
before(async () => {
  D = await setupDom('tester-start', [
    `export { DeviceTester } from './src/pages/hardware/DeviceTester.tsx';`,
    `export { OpModeRunner, OpModeQuick } from './src/components/OpModeRunner.tsx';`,
    `export { OpModeButtons, LivePanel } from './src/pages/testday/LivePanel.tsx';`,
    `export * as auto from './src/robot/autoStop.ts';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
  ]);
  M = D.M;
  D.win.document.hasFocus = () => true;
  process.on('unhandledRejection', () => undefined); // a command still waiting at the disconnect
});
after(() => D?.cleanup());
afterEach(async () => {
  await ui?.unmount();
  await toasts?.unmount();
  ui = toasts = null;
  await M.act(async () => M.useRobot.getState().disconnect());
});

const inAct = (fn) => M.act(async () => void (await fn()));
const ops = () => sock.of('opmode').map((m) => (m.name ? `${m.action} ${m.name}` : m.action));
const state = (name, st, ts) => inAct(() => sock.deliver({ t: 'opmodeState', name, state: st, ts }));
const answer = (action) =>
  inAct(() => {
    for (const m of sock.of('opmode')) if (m.action === action && !m.answered) { m.answered = true; sock.deliver({ t: 'result', re: m.req, ok: true }); }
  });

/** The tester card on a connected robot whose last OpMode ended, with Start Device Tester clicked and INIT accepted. */
async function start(first = { name: 'Drive', state: 'STOPPED', ts: 1000 }, beforeAnswer = () => undefined) {
  await inAct(() => {
    sock = D.connect();
    sock.deliver({ t: 'opmodes', list: [{ name: TESTER, group: 'Kinetic', flavor: 'TELEOP' }, { name: 'Drive', group: '', flavor: 'TELEOP' }] });
    sock.deliver({ t: 'opmodeState', ...first });
  });
  toasts = await D.mount(M.createElement(M.ToastHost));
  ui = await D.mount(M.createElement(M.DeviceTester, { devices: DEVICES }));
  await inAct(() => [...ui.host.querySelectorAll('button')].find((b) => /Start Device Tester/.test(b.textContent)).click());
  await beforeAnswer();
  await answer('init');
  assert.deepEqual(ops(), [`init ${TESTER}`]);
}
const noStart = () => assert.deepEqual(ops().filter((x) => x.startsWith('start')), [], 'START was not sent');

test('the tester in INIT gets one START with its name', async () => {
  await start();
  await inAct(() => sleep(300));
  noStart();
  await state(TESTER, 'INIT', 2000);
  await inAct(() => sleep(300));
  assert.deepEqual(ops(), [`init ${TESTER}`, `start ${TESTER}`]);
});

test('Esc, then another OpMode in INIT: no START', async () => {
  await start();
  await inAct(() => M.auto.onEscStop({ key: 'Escape' }));
  assert.deepEqual(ops(), [`init ${TESTER}`, 'stop']);
  await state('Drive', 'INIT', 3000);
  await inAct(() => sleep(5300));
  noStart();
});

test('a STOP, then the Device Tester in INIT all the same (its INIT was slow, or somebody pressed INIT): no START', async () => {
  await start();
  await inAct(() => void M.useRobot.getState().opMode('stop'));
  await state(TESTER, 'INIT', 3000);
  await inAct(() => sleep(400));
  noStart();
});

test('another OpMode in INIT ends the wait, also when the tester comes back in time, and the page says so', async () => {
  await start();
  await state('Drive', 'INIT', 3000);
  await state(TESTER, 'INIT', 3500);
  await inAct(() => sleep(400));
  noStart();
  assert.match(toasts.host.textContent, /START was not sent, because the robot switched to Drive\./);
});

test('the tester ended before START (its INIT failed, or STOP on the Driver Station): the next INIT is not started', async () => {
  await start();
  await inAct(() => {
    sock.deliver({ t: 'opmodeState', name: TESTER, state: 'INIT', ts: 2000 });
    sock.deliver({ t: 'opmodeState', name: TESTER, state: 'STOPPED', ts: 2001 });
  });
  await state(TESTER, 'INIT', 2300);
  await inAct(() => sleep(400));
  noStart();
});

test('the robot never reports the tester in INIT: no START, and the page says so', async () => {
  await start();
  await inAct(() => sleep(5300));
  noStart();
  assert.match(toasts.host.textContent, /START was not sent, because the robot did not report the Device Tester in INIT\. Try again\./);
  assert.equal([...ui.host.querySelectorAll('button')].find((b) => /Start Device Tester/.test(b.textContent)).disabled, false);
});

test('a lost link, then the tester in INIT on the next connection: no START', async () => {
  await start();
  await inAct(() => { sock.readyState = 3; sock.onclose?.(); });
  await inAct(() => {
    sock = D.connect();
    sock.deliver({ t: 'opmodeState', name: TESTER, state: 'INIT', ts: 3000 });
  });
  await inAct(() => sleep(400));
  noStart();
});

/** Nothing runs for this long, as in a freeze. */
const freeze = (ms) => {
  const until = performance.now() + ms;
  while (performance.now() < until);
};
const PAUSED = /START was not sent, because the computer paused\. The Device Tester may be in INIT: stop it, then start it again\./;

test('a freeze while it waits for INIT: no START, no STOP, and the page says so', async () => {
  await start();
  await inAct(() => sleep(150));
  await inAct(() => {
    freeze(2000);
    sock.deliver({ t: 'opmodeState', name: TESTER, state: 'INIT', ts: 2000 });
  });
  await inAct(() => sleep(400));
  assert.deepEqual(ops(), [`init ${TESTER}`]);
  assert.match(toasts.host.textContent, PAUSED);
});

test('a freeze before the robot answers INIT: the answer and the report wake first, and still no START', async () => {
  await start({ name: 'Drive', state: 'STOPPED', ts: 1000 }, () =>
    inAct(() => {
      freeze(2000);
      sock.deliver({ t: 'opmodeState', name: TESTER, state: 'INIT', ts: 2000 });
    }),
  );
  await inAct(() => sleep(400));
  noStart();
  assert.match(toasts.host.textContent, PAUSED);
});

test('a short stall changes nothing: one START', async () => {
  await start();
  await inAct(() => {
    freeze(700);
    sock.deliver({ t: 'opmodeState', name: TESTER, state: 'INIT', ts: 2000 });
  });
  await inAct(() => sleep(400));
  assert.deepEqual(ops(), [`init ${TESTER}`, `start ${TESTER}`]);
});

test('STOP ALL during the wait: no START', async () => {
  await start();
  await inAct(() => [...ui.host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Stop all devices').click());
  await state(TESTER, 'INIT', 3000);
  await inAct(() => sleep(400));
  noStart();
});

test('leaving the page: no START', async () => {
  await start();
  await ui.unmount();
  ui = null;
  await state(TESTER, 'INIT', 3000);
  await inAct(() => sleep(400));
  noStart();
});

test('the button takes no second click while it waits', async () => {
  await start();
  assert.equal([...ui.host.querySelectorAll('button')].find((b) => /Start Device Tester/.test(b.textContent)).disabled, true);
  await state(TESTER, 'INIT', 3000);
  await inAct(() => sleep(300));
});

test('every START names the OpMode the page shows, so the robot refuses it for another one', async () => {
  const op = { name: 'Drive', group: '', flavor: 'TELEOP' };
  const cards = [
    () => {
      D.win.localStorage.setItem('test.start', JSON.stringify('Drive'));
      return M.createElement(M.OpModeRunner, { storageKey: 'test.start' });
    },
    () => M.createElement(M.OpModeQuick, { name: 'Drive' }),
    () => M.createElement(M.OpModeButtons, { op }),
    () => M.createElement(M.LivePanel),
  ];
  for (const card of cards) {
    await inAct(() => {
      sock = D.connect();
      sock.deliver({ t: 'opmodes', list: [op] });
      sock.deliver({ t: 'opmodeState', name: 'Drive', state: 'RUNNING', ts: 900 }); // the Device Tester of the tests above is done
      sock.deliver({ t: 'opmodeState', name: 'Drive', state: 'INIT', ts: 1000 });
    });
    const page = await D.mount(card());
    await inAct(() => [...page.host.querySelectorAll('button')].find((b) => /^\W*START( Drive)?\s*$/.test(b.textContent)).click());
    assert.deepEqual(ops(), ['start Drive']);
    await page.unmount();
    await inAct(() => M.useRobot.getState().disconnect());
  }
});
