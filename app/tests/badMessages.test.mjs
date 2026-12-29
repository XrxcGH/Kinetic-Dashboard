// A malformed message from the robot costs its own content only (src/robot/messageCheck.ts), and a page or the
// connection bar that fails while it draws leaves STOP and Esc working (src/shell/CrashGuard.tsx).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';
import { read } from './fix19/bundle.mjs';

let D;
let M;
let sock;
before(async () => {
  D = await setupDom(
    'bad-messages',
    [
      `export { ConnectionBar } from './src/shell/ConnectionBar.tsx';`,
      `export { CrashGuard, connectionBarCrash, pageCrash, windowCrash } from './src/shell/CrashGuard.tsx';`,
      `export { default as DriverPage } from './src/pages/DriverPage.tsx';`,
      `export { onEscStop } from './src/robot/autoStop.ts';`,
      `export { startRobotEvents } from './src/dashboard/robotEvents.ts';`,
      `export { checkServerMsg } from './src/robot/messageCheck.ts';`,
    ],
    { beforeLoad: (w) => Object.assign(globalThis, { devicePixelRatio: 1, MutationObserver: w.MutationObserver }) },
  );
  M = D.M;
  D.win.Element.prototype.scrollIntoView ??= () => {};
  D.win.addEventListener('keydown', M.onEscStop, true); // as App.tsx does
  await M.act(async () => {
    sock = D.connect();
  });
});
after(() => D?.cleanup());

const RUNNING = { t: 'opmodeState', name: 'Drive', state: 'RUNNING', ts: 1000 };
const deliver = (...msgs) => M.act(async () => msgs.forEach((m) => sock.deliver(m)));
const stops = () => sock.of('opmode').filter((m) => m.action === 'stop').length;
const warnings = () => M.useRobot.getState().logs.filter((l) => l.src === 'kinetic' && /could not read/.test(l.msg));
const stopButton = (host) => [...host.querySelectorAll('button')].find((b) => /STOP/.test(b.textContent) && !b.disabled);

const BAD = [
  { t: 'opmodes' },
  { t: 'opmodes', list: 7 },
  { t: 'opmodes', list: [null, { name: 'Drive', group: 'g', flavor: 'TELEOP' }] },
  { t: 'telemetry', ts: 1, items: [null, { k: 'a', v: 'b' }] },
  { t: 'telemetry', ts: 1 },
  { t: 'log', ts: 1, level: 'info', src: 'notify' },
  { t: 'log', ts: 1, msg: 5 },
  { t: 'topics' },
  { t: 'topics', topics: [null, { name: 'x', type: 'double' }] },
  { t: 'announce', topics: 'x' },
  { t: 'unannounce' },
  { t: 'values' },
  { t: 'values', ts: 1, v: { x: 1 }, h: { x: 3 } },
  { t: 'values', ts: 1, v: { x: 1 }, h: { x: [null] } },
  { t: 'tunables' },
  { t: 'tunables', groups: [null, { name: 'G' }, { name: 'H', fields: [null] }] },
  { t: 'tunable' },
  { t: 'devices' },
  { t: 'devices', devices: [null] },
  { t: 'gamepadStatus' },
  { t: 'result' },
  { t: 'competition' },
  { t: 'opmodeState' },
  { t: 'testSamples', seq: 0, rows: [null] },
  { t: 'testProgress', fault: 7 },
  { t: 'testResult', values: 7 },
  { t: 'pong' },
  { t: 'clock' },
  [],
  null,
  5,
  {},
];

test('every malformed message leaves the page, STOP, and Esc working, and what is right in it is used', async () => {
  M.startRobotEvents();
  const bar = await D.mount(M.createElement(M.ConnectionBar));
  const page = await D.mount(M.createElement(M.DriverPage));
  await deliver(RUNNING);
  for (const m of BAD) {
    await deliver(m);
    assert.ok(stopButton(bar.host), `the bar's STOP after ${JSON.stringify(m)}`);
    assert.ok(page.host.textContent.length > 0, `the page after ${JSON.stringify(m)}`);
  }
  const s = M.useRobot.getState();
  assert.deepEqual(s.opModes.map((o) => o.name), ['Drive']);
  assert.equal(s.opModeState.state, 'RUNNING');
  const n = stops();
  D.key('Escape');
  await M.act(async () => stopButton(bar.host).click());
  assert.equal(stops(), n + 2);
  await bar.unmount();
  await page.unmount();
});

test('the log says it once per type', async () => {
  await deliver({ t: 'hello', ts: 1000, protocol: 1, robot: {}, features: {}, cameras: [] }, RUNNING);
  await deliver({ t: 'opmodes' }, { t: 'opmodes', list: [null] }, { t: 'telemetry', ts: 1, items: [null] });
  const said = warnings().map((l) => l.msg);
  assert.equal(said.filter((m) => /\(opmodes\)/.test(m)).length, 1);
  assert.equal(said.filter((m) => /\(telemetry\)/.test(m)).length, 1);
});

test('a hello without the robot or with wrong features still connects, with STOP on the bar', async () => {
  const bar = await D.mount(M.createElement(M.ConnectionBar));
  for (const hello of [
    { t: 'hello', ts: 1000 },
    { t: 'hello', ts: 1000, robot: 7, features: 7, cameras: 7, build: 'x' },
    { t: 'hello', ts: 1000, robot: { name: 5 }, features: { tuning: 'x' }, cameras: [null] },
  ]) {
    await deliver(hello, RUNNING);
    assert.equal(M.useRobot.getState().status, 'connected');
    assert.ok(stopButton(bar.host));
  }
  await bar.unmount();
});

test('a right message passes unchanged, also one of a type Kinetic does not know', () => {
  for (const m of [
    { t: 'opmodes', list: [{ name: 'A', group: '', flavor: 'TELEOP', extra: 1 }] },
    { t: 'telemetry', ts: 1, opMode: 'A', items: [{ v: 'x' }] },
    { t: 'opmodeState', name: null, state: 'STOPPED', ts: 0 },
    { t: 'values', ts: 1, v: { a: null }, h: { a: [[1, 2]] } },
    { t: 'testProgress', test: null, target: { kind: 'drive' }, state: 'running', elapsedS: 1 },
    { t: 'fromTheFuture', anything: 1 },
  ]) {
    const r = M.checkServerMsg(m);
    assert.equal(r.bad, null, JSON.stringify(m));
    assert.equal(r.msg === m || JSON.stringify(r.msg) === JSON.stringify(m), true);
  }
});

const quietly = async (fn) => {
  const { error } = console;
  console.error = () => {};
  const swallow = (e) => e.preventDefault();
  D.win.addEventListener('error', swallow);
  try {
    await fn();
  } finally {
    console.error = error;
    D.win.removeEventListener('error', swallow);
  }
};

test('a page, the connection bar, or the whole window that fails while it draws keeps STOP and Esc', async () => {
  let broken = true;
  const Bad = () => {
    if (broken) throw new Error('drawing failed');
    return M.createElement('p', null, 'fine again');
  };
  const guard = (fallback) => M.createElement(M.CrashGuard, { fallback }, M.createElement(Bad));
  await deliver(RUNNING);
  await quietly(async () => {
    const page = await D.mount(guard(M.pageCrash));
    assert.match(page.host.textContent, /This page stopped working/);
    const bar = await D.mount(guard(M.connectionBarCrash));
    const all = await D.mount(guard(M.windowCrash));
    let n = stops();
    for (const h of [bar, all]) {
      await M.act(async () => stopButton(h.host).click());
      assert.equal(stops(), ++n);
    }
    D.key('Escape');
    assert.equal(stops(), n + 1);
    broken = false;
    await M.act(async () => [...page.host.querySelectorAll('button')].find((b) => /Try again/.test(b.textContent)).click());
    assert.match(page.host.textContent, /fine again/);
    for (const h of [page, bar, all]) await h.unmount();
  });
});

test('static: App guards the page and the bar, and adds Esc outside the guard', () => {
  const app = read('src/App.tsx');
  assert.match(app, /<CrashGuard fallback=\{pageCrash\}>\s*<Page \/>/);
  assert.match(app, /<CrashGuard fallback=\{connectionBarCrash\}>\s*<ConnectionBar \/>/);
  assert.ok(app.indexOf('onEscStop, true)') < app.indexOf('<CrashGuard fallback={windowCrash}>'));
  assert.ok(app.indexOf('<CrashGuard fallback={windowCrash}>') < app.indexOf('function Shell()'));
});

test('an OpMode whose name cannot be read still counts as running: STOP shows and Esc sends it', async () => {
  const bar = await D.mount(M.createElement(M.ConnectionBar));
  for (const name of [undefined, 7, ['a'], '']) {
    await deliver({ t: 'opmodeState', name: null, state: 'STOPPED', ts: 1 });
    assert.equal(!!stopButton(bar.host), false);
    await deliver({ t: 'opmodeState', name, state: 'RUNNING', ts: 2 });
    assert.equal(!!stopButton(bar.host), true, JSON.stringify(name));
    const n = stops();
    D.key('Escape');
    assert.equal(stops(), n + 1, JSON.stringify(name));
  }
  for (const m of [{ name: null, state: 'RUNNING' }, { name: '', state: 'STOPPED' }]) {
    const r = M.checkServerMsg({ t: 'opmodeState', ts: 3, ...m });
    assert.equal(r.bad, null);
    assert.equal(r.msg.name, m.name);
  }
  await bar.unmount();
});
