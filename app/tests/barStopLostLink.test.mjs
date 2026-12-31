// STOP when the robot link is lost: the connection bar keeps it in its place, off, whatever the last report said, and a
// STOP that is still on as the link drops says that it cannot send.  The person's own Disconnect is not a loss.
// Never pass a DOM node to assert.equal (tests/solo/dom.mjs).
// Run: npm test
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, FakeSocket } from './solo/dom.mjs';

let D;
let M;
let sock;
let page;
let ts = 1000;
before(async () => {
  D = await setupDom('bar-stop-lost', [
    `export { ConnectionBar } from './src/shell/ConnectionBar.tsx';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
    `export { PracticeStop } from './src/tuning/PracticeStop.tsx';`,
    `export { connectionBarCrash, windowCrash } from './src/shell/CrashGuard.tsx';`,
    `export { onEscStop } from './src/robot/autoStop.ts';`,
  ], { beforeLoad: (win) => (globalThis.MutationObserver = win.MutationObserver) });
  M = D.M;
});
after(() => D?.cleanup());
afterEach(async () => {
  await page?.unmount();
  page = null;
  await M.act(async () => {
    M.useRobot.getState().setAutoReconnect(false);
    M.useRobot.getState().disconnect();
  });
});

const wait = (ms) => M.act(() => new Promise((r) => setTimeout(r, ms)));
const say = (state, name = 'Drive') => M.act(async () => sock.deliver({ t: 'opmodeState', name: state === 'STOPPED' ? '$Stop$Robot$' : name, state, ts: ++ts }));
const open = async () => {
  page = await D.mount(M.createElement('div', null, M.createElement(M.ConnectionBar), M.createElement(M.ToastHost)));
};
const connect = () => M.act(async () => void (sock = D.connect()));
const drop = async () => {
  await M.act(async () => {
    sock.close();
    sock.onclose?.({ code: 1006 });
  });
  await wait(30);
};
/** The bar's STOP: null when it is not there, else whether it is off, its tooltip, and whether it is first. */
const bar = () => {
  const first = page.host.querySelector('.connbar').firstElementChild;
  const b = [...page.host.querySelectorAll('.connbar button')].find((x) => /STOP$/.test(x.textContent.trim()));
  return b ? { off: b.disabled, tip: b.title, first: b === first } : null;
};
const LOST = { off: true, tip: 'Not connected: use the Driver Station to stop the robot', first: true };

// First: no test before it may have connected.
test('before there was a connection, the bar has no STOP', async () => {
  await open();
  assert.equal(bar(), null);
  await M.act(async () => M.useRobot.getState().connect('127.0.0.1', 8099));
  assert.equal(bar(), null);
  // A first try that fails lost nothing.
  await M.act(async () => FakeSocket.all.at(-1).onclose?.({ code: 1006 }));
  assert.equal(bar(), null);
});

test('connected and stopped, STOP is off and says that no OpMode runs', async () => {
  // Before the cases: one of them leaves a START on its way, and STOP stays on for that.
  await connect();
  await open();
  await say('STOPPED');
  assert.deepEqual(bar(), { off: true, tip: 'No OpMode is running', first: true });
});

test('the crash screens in place of the bar keep STOP, off, and say what to do while the link is lost', async () => {
  const says = /Not connected: press STOP on the Driver Station\./;
  for (const [name, screen] of Object.entries({ bar: () => M.connectionBarCrash(() => {}), window: () => M.windowCrash() })) {
    await connect();
    page = await D.mount(screen());
    const stop = () => [...page.host.querySelectorAll('button')].find((b) => /STOP$/.test(b.textContent.trim()));
    await say('STOPPED');
    // A live link: no STOP while nothing runs, as before.
    assert.equal(stop() === undefined, true, name);
    assert.equal(says.test(page.host.textContent), false, name);
    await drop();
    assert.deepEqual({ off: stop()?.disabled, tip: stop()?.title }, { off: true, tip: LOST.tip }, name);
    assert.match(page.host.textContent, says, name);
    // Stop trying after the loss keeps it; a new connection ends it; the person's own Disconnect brings none.
    await M.act(async () => M.useRobot.getState().disconnect());
    assert.equal(stop()?.disabled, true, name);
    await connect();
    await say('STOPPED');
    assert.equal(stop() === undefined, true, name);
    await M.act(async () => M.useRobot.getState().disconnect());
    assert.equal(stop() === undefined, true, name);
    assert.equal(says.test(page.host.textContent), false, name);
    await page.unmount();
    page = null;
  }
});

const CASES = {
  'nothing runs': () => say('STOPPED'),
  INIT: () => say('INIT'),
  RUNNING: () => say('RUNNING'),
  'a START without a report': async () => {
    await say('STOPPED');
    await M.act(async () => void M.useRobot.getState().opMode('start', 'Drive').catch(() => {}));
  },
  'the state is unknown': async () => {},
};
for (const [name, go] of Object.entries(CASES)) {
  test(`a lost link keeps STOP in its place, off: ${name}`, async () => {
    await connect();
    await open();
    // A new connection to the same robot keeps the last test's state until the robot reports its own.
    await M.act(async () => M.useRobot.setState({ opModeState: null }));
    await go();
    await drop();
    assert.deepEqual(bar(), LOST);
  });
}

test('Stop trying after a lost link keeps STOP, and so does a lost link with automatic reconnect off', async () => {
  await connect();
  await open();
  await say('STOPPED');
  await drop();
  await M.act(async () => M.useRobot.getState().disconnect());
  assert.deepEqual(bar(), LOST);

  await connect();
  await say('STOPPED');
  await M.act(async () => M.useRobot.getState().setAutoReconnect(false));
  await drop();
  assert.equal(M.useRobot.getState().status, 'disconnected');
  assert.deepEqual(bar(), LOST);
});

test('Disconnect on a stopped robot takes STOP away, and connecting to that robot again brings it back, off', async () => {
  await connect();
  await open();
  await say('STOPPED');
  await M.act(async () => M.useRobot.getState().disconnect());
  assert.equal(bar(), null);
  await M.act(async () => M.useRobot.getState().connect());
  assert.deepEqual(bar(), LOST);
});

test('a press on STOP that the link is lost during says that STOP cannot go out', async () => {
  await connect();
  await open();
  await say('RUNNING');
  const el = page.host.querySelector('.connbar-stop');
  const press = (type) =>
    M.act(async () => {
      const e = new D.win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, detail: 1 });
      Object.defineProperty(e, 'pointerType', { value: 'mouse' });
      el.dispatchEvent(e);
    });
  await press('pointerdown');
  await drop();
  await press('pointerup');
  await press('click');
  await wait(30);
  assert.match(page.host.ownerDocument.body.textContent, /Not connected to the robot\. Use the Driver Station to stop the robot\./);
});

test('STOP in the practice drill, with the link lost while an OpMode runs, says that it cannot send', async () => {
  await connect();
  page = await D.mount(M.createElement('div', null, M.createElement(M.PracticeStop), M.createElement(M.ToastHost)));
  await say('RUNNING');
  await drop();
  const button = (re) => [...D.win.document.querySelectorAll('button')].find((b) => re.test(b.textContent.trim()));
  await M.act(async () => button(/Practice (stopping|again)$/).click());
  // The connection-lost message may be up; the drill's STOP takes the pointer, not the click.
  await M.act(async () => void D.click(D.win.document.querySelector('[data-run-stop]')));
  await wait(30);
  assert.match(D.win.document.body.textContent, /Not connected to the robot\. Use the Driver Station to stop the robot\./);
  // The view covers the messages, so it says it itself.
  assert.match(D.win.document.querySelector('[data-run-overlay] .ro-stop-note')?.textContent ?? '', /Not connected to the robot\./);
  assert.equal(sock.of('opmode').length, 0);
});

// A message that was closed takes 200 ms to leave: looked for sooner, the old one answers.
const LEAVE_MS = 250;
const NOT_CONNECTED = /Not connected to the robot\. Use the Driver Station to stop the robot\./;
const said = () => NOT_CONNECTED.test(D.win.document.body.textContent);

test('Esc says that STOP cannot go out after a lost link, also with nothing running at the last report', async () => {
  await connect();
  await open();
  await say('STOPPED');
  // Long after any START of an earlier test, which alone would make Esc answer.
  const real = performance.now;
  performance.now = () => real.call(performance) + 10_000;
  try {
    await drop();
  } finally {
    performance.now = real;
  }
  await wait(LEAVE_MS);
  assert.equal(said(), false);
  await M.act(async () => M.onEscStop({ key: 'Escape', repeat: false }));
  await wait(30);
  assert.equal(said(), true);
});

test('a press on a STOP of its own that is gone by the end of the press says that STOP cannot go out', async () => {
  await connect();
  await open();
  await say('RUNNING');
  const own = D.win.document.createElement('button');
  own.dataset.ownStop = 'all';
  own.className = 'op-stop';
  page.host.appendChild(own);
  const pointer = (el, type) =>
    M.act(async () => {
      const e = new D.win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, detail: 1 });
      Object.defineProperty(e, 'pointerType', { value: 'mouse' });
      el.dispatchEvent(e);
    });
  await pointer(own, 'pointerdown');
  await drop();
  own.remove();
  await wait(LEAVE_MS);
  assert.equal(said(), false);
  await pointer(D.win.document.body, 'pointerup');
  await wait(30);
  assert.equal(said(), true);
});

test('a replay after a lost link leaves the STOP that says so; another robot address does not', async () => {
  await connect();
  await open();
  await say('STOPPED');
  await drop();
  await M.act(async () => M.useRobot.getState().startReplay('run', [{ lt: 0, m: { t: 'opmodeState', name: '$Stop$Robot$', state: 'STOPPED', ts: 1 } }]));
  assert.equal(bar(), null);
  await M.act(async () => M.useRobot.getState().exitReplay());
  assert.deepEqual(bar(), LOST);
  await M.act(async () => M.useRobot.getState().connect('127.0.0.2', 8099));
  assert.equal(bar(), null);
});
