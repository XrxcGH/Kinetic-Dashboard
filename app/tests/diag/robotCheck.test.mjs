// The Robot check (DIAGNOSTICS-SPEC §4.11; item 11 S20): robot/robotCheck.ts's sensors (the active configuration, the
// team's expected names first), the 4-sensor cap and the 500 ms watch resend as pure functions, each test's verdict on
// synthetic samples (IMU sign, drift as information, switch, distance, and color), the session report and Test Day's
// robot-check suggestion from it, and the Hardware page card bundled in node (esbuild into a fresh OS temp folder,
// rendered with react-dom/server, a fake WebSocket for the robot).  Generic device names only; no team's data.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = path.join(APP, 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

const RC = await import('../../src/robot/robotCheck.ts');
const { evaluateCheck } = await import('../../src/pages/testday/autoChecks.ts');
const { checkInputFrom } = await import('../../src/pages/testday/suggest.ts');
const { TESTER_WATCH_MAX, TESTER_WATCH_RESEND_MS } = await import('../../shared/protocol.ts');

const dev = (name, type) => ({ name, type, className: `x.${type}` });
const DEVICES = [
  dev('leftDrive', 'DcMotor'),
  dev('chassisImu', 'IMU'),
  dev('liftLimit', 'TouchSensor'),
  dev('frontRange', 'DistanceSensor'),
  dev('intakeColor', 'ColorSensor'),
  dev('beamBreak', 'DigitalChannel'),
  dev('claw', 'Servo'),
];

/** Samples at a fixed step: values [a, b, ...] every `dt` ms from t0. */
const at = (values, dt = 100, t0 = 0) => values.map((v, i) => ({ t: t0 + i * dt, v }));

// ------------------------------------------------------------------------------------------------ sensors and watches

test('sensors come from the active configuration, the expected names first, and no name is assumed', () => {
  const all = RC.robotCheckSensors(DEVICES);
  assert.deepEqual(
    all.map((s) => [s.name, s.kind, s.expected]),
    [
      ['chassisImu', 'imu', false],
      ['liftLimit', 'switch', false],
      ['frontRange', 'distance', false],
      ['intakeColor', 'color', false],
      ['beamBreak', 'switch', false],
    ],
  );
  const named = RC.robotCheckSensors(DEVICES, ['beamBreak', 'leftDrive', 'imu', 'frontRange']);
  assert.deepEqual(named.map((s) => s.name), ['beamBreak', 'frontRange', 'chassisImu', 'liftLimit', 'intakeColor'], 'expected names first, in the list order');
  assert.deepEqual(named.filter((s) => s.expected).map((s) => s.name), ['beamBreak', 'frontRange']);
  assert.ok(!named.some((s) => s.name === 'imu'), 'an expected name the configuration lacks is not added');
  assert.deepEqual(RC.robotCheckSensors(null), []);
  assert.deepEqual(RC.robotCheckSensors([dev('leftDrive', 'DcMotor')]), [], 'no sensors: none offered');
});

test('at most 4 sensors are watched: one of each kind first, and a fifth cannot be added', () => {
  assert.equal(TESTER_WATCH_MAX, 4);
  const sensors = RC.robotCheckSensors(DEVICES);
  const def = RC.defaultWatched(sensors);
  assert.deepEqual(def, ['chassisImu', 'liftLimit', 'frontRange', 'intakeColor']);
  assert.equal(RC.toggleWatched(def, 'beamBreak').length, 4, 'full: not added');
  assert.deepEqual(RC.toggleWatched(def, 'liftLimit'), ['chassisImu', 'frontRange', 'intakeColor']);
  assert.deepEqual(RC.toggleWatched(['chassisImu'], 'beamBreak'), ['chassisImu', 'beamBreak']);
  assert.deepEqual(RC.watchTargets(['a', 'chassisImu', 'chassisImu', 'liftLimit', 'frontRange', 'intakeColor', 'beamBreak'], sensors), ['chassisImu', 'liftLimit', 'frontRange', 'intakeColor'], 'unknown and repeated names dropped, capped');
  const two = RC.robotCheckSensors([dev('a', 'TouchSensor'), dev('b', 'TouchSensor'), dev('c', 'IMU')]);
  assert.deepEqual(RC.defaultWatched(two), ['a', 'c', 'b'], 'one of each kind, then the rest');
});

test('the watch is resent every 500 ms while allowed, ends dropped names, and sends nothing while not allowed', () => {
  assert.equal(TESTER_WATCH_RESEND_MS, 500);
  let st = RC.NO_WATCH;
  const sent = [];
  // 2 s of 100 ms ticks
  for (let t = 0; t <= 2000; t += 100) {
    const r = RC.watchTick(st, ['imu1', 'touch1'], true, t);
    st = r.state;
    if (r.send.length) sent.push([t, r.send]);
  }
  assert.deepEqual(sent.map(([t]) => t), [0, 500, 1000, 1500, 2000]);
  for (const [, msgs] of sent) assert.deepEqual(msgs, [{ name: 'imu1', value: 1 }, { name: 'touch1', value: 1 }]);
  assert.equal(RC.resendDue(null, 0), true);
  assert.equal(RC.resendDue(1000, 1499), false);
  assert.equal(RC.resendDue(1000, 1500), true);
  // a changed list: the dropped name ends at once, the rest are sent right away
  const changed = RC.watchTick(st, ['imu1', 'dist1'], true, 2050);
  assert.deepEqual(changed.send, [{ name: 'touch1', value: 0 }, { name: 'imu1', value: 1 }, { name: 'dist1', value: 1 }]);
  // not allowed (the tester stopped, competition mode, or no live connection): nothing sent, the state cleared
  const off = RC.watchTick(changed.state, ['imu1', 'dist1'], false, 2600);
  assert.deepEqual(off.send, []);
  assert.deepEqual(off.state, RC.NO_WATCH);
  assert.deepEqual(RC.watchTick(off.state, ['imu1'], true, 2700).send, [{ name: 'imu1', value: 1 }], 'allowed again: sent at once');
});

// ------------------------------------------------------------------------------------------------ verdicts

test('IMU sign: a rise of 60° to 120° passes, a fall fails, and the ±180° wrap is crossed the short way', () => {
  const v = (vals, final = true) => RC.imuSignVerdict(at(vals), final);
  assert.equal(v([0, 30, 60, 88]).status, 'pass');
  assert.match(v([0, 30, 60, 88]).text, /rose by 88°: the sign is right/);
  assert.equal(v([0, 60]).status, 'pass', '60° is the low edge');
  assert.equal(v([0, 60, 120]).status, 'pass', '120° is the high edge');
  assert.equal(v([170, -170, -100]).status, 'pass', '170° to -100° is +90° across the wrap');
  assert.equal(Math.round(RC.yawChange(at([170, -170, -100]))), 90);
  const fell = v([0, -40, -90]);
  assert.equal(fell.status, 'fail');
  assert.match(fell.text, /fell by 90°/);
  assert.equal(v([0, -40, -90], false).status, 'fail', 'a fall shows while it runs');
  assert.equal(v([0, 30]).status, 'warn', 'not turned far enough: try again');
  assert.equal(v([0, 30], false).status, 'waiting');
  assert.equal(v([0, 90, 150]).status, 'warn', 'turned too far');
  assert.equal(v([5]).status, 'warn', 'one reading is no turn');
  assert.equal(RC.imuSignVerdict([], false).status, 'waiting');
  assert.deepEqual(Object.keys(v([0, 88]).values).sort(), ['change', 'from', 'to']);
});

test('IMU drift at rest is information: degrees per minute over at least 5 s', () => {
  const r = RC.imuDriftVerdict(at([10, 10.05, 10.1], 5000), true); // +0.1° in 10 s
  assert.equal(r.status, 'info');
  assert.equal(r.text, 'Drifts 0.6° per minute at rest');
  assert.ok(Math.abs(r.values.degPerMin - 0.6) < 1e-9);
  assert.equal(RC.imuDriftVerdict(at([10, 10], 2000), true).status, 'warn', 'too short');
  assert.equal(RC.imuDriftVerdict(at([10, 10], 2000), false).status, 'waiting');
  assert.equal(RC.imuDriftVerdict(at([179.9, -179.9], 10000), true).values.degPerMin.toFixed(1), '1.2', 'the wrap is not a 360° drift');
});

test('switch: passes when it changes both ways; one way or no change fails at the end', () => {
  assert.equal(RC.switchVerdict(at([0, 0, 1, 1, 0]), false).status, 'pass');
  assert.equal(RC.switchVerdict(at([1, 0, 1]), true).status, 'pass', 'pressed at the start counts too');
  const one = RC.switchVerdict(at([0, 1, 1]), true);
  assert.equal(one.status, 'fail');
  assert.match(one.text, /only one way/);
  assert.equal(RC.switchVerdict(at([0, 1]), false).text, 'Now on: let it go');
  const none = RC.switchVerdict(at([0, 0, 0]), true);
  assert.equal(none.status, 'fail');
  assert.match(none.text, /No change in 10 s/);
  const silent = RC.switchVerdict([], true);
  assert.deepEqual([silent.status, silent.text], ['warn', 'No reading: this SDK may not report it, or the robot did not accept the watch'], 'no reading is a retry, not a failed switch');
  // it ends on a pass, or after 10 s
  assert.equal(RC.testEnds('switch', { status: 'pass' }, 1200), true);
  assert.equal(RC.testEnds('switch', { status: 'waiting' }, 9999), false);
  assert.equal(RC.testEnds('switch', { status: 'waiting' }, 10000), true);
});

test('distance: finite readings that change by more than 20% pass', () => {
  const pass = RC.distanceVerdict(at([300, 300, 80, 290]), false);
  assert.equal(pass.status, 'pass');
  assert.equal(pass.text, 'Changed by 73%');
  assert.match(pass.detail, /300 mm at first, 80 mm to 300 mm/);
  assert.equal(RC.distanceVerdict(at([300, 240]), true).status, 'fail', 'exactly 20% is not more than 20%');
  assert.equal(RC.distanceVerdict(at([300, 239]), true).status, 'pass');
  assert.equal(RC.distanceVerdict(at([300, 280]), false).status, 'waiting');
  const nan = RC.distanceVerdict(at([NaN, Infinity]), true);
  assert.equal(nan.status, 'fail');
  assert.match(nan.text, /No finite reading/);
  assert.equal(RC.distanceVerdict([], true).status, 'warn', 'no reading at all: try again');
  assert.equal(RC.distanceVerdict(undefined, false).status, 'waiting');
  assert.equal(RC.testEnds('distance', { status: 'pass' }, 500), true);
});

test('color: the values change (both readings kept), or it fails at the end', () => {
  const samples = (rows) => ({
    red: rows.map(([r], i) => ({ t: i * 100, v: r })),
    green: rows.map(([, g], i) => ({ t: i * 100, v: g })),
    blue: rows.map(([, , b], i) => ({ t: i * 100, v: b })),
  });
  const changed = RC.colorVerdict(samples([[0.12, 0.05, 0.03], [0.12, 0.05, 0.03], [0.02, 0.02, 0.02]]), true);
  assert.equal(changed.status, 'pass');
  assert.equal(changed.detail, 'First red 0.120, green 0.050, blue 0.030; then red 0.020, green 0.020, blue 0.020');
  assert.equal(RC.colorVerdict(samples([[0.12, 0.05, 0.03], [0.02, 0.02, 0.02]]), false).status, 'waiting', 'it ends on Done');
  assert.equal(RC.colorVerdict(samples([[0.12, 0.05, 0.03], [0.121, 0.051, 0.03]]), true).status, 'fail', 'noise is no change');
  assert.equal(RC.colorVerdict({}, true).status, 'warn', 'no reading: try again');
  assert.equal(RC.ROBOT_CHECK_TESTS.color.hasDone, true);
});

test('readings: a value that stays the same still counts for the time it held', () => {
  let s = RC.addReading({}, { yaw: 10 }, 0);
  s = RC.addReading(s, { yaw: 10 }, 10_000); // the end of the drift test: same value, no change sent by the robot
  assert.equal(RC.imuDriftVerdict(s.yaw, true).text, 'Drifts 0.0° per minute at rest');
  assert.deepEqual(RC.addReading({}, { state: true, distance: undefined }, 5), { state: [{ t: 5, v: 1 }] });
  assert.equal(RC.readingValue('12.5'), 12.5);
  assert.equal(RC.readingValue('text'), undefined);
  assert.equal(RC.readingValue(false), 0);
});

// ------------------------------------------------------------------------------------------------ report and Test Day

const result = (test, sensor, status, at = 1_000) => ({ test, sensor, status, text: `${status} text`, detail: '', values: {}, at });

test('the report keeps the latest of each test on each sensor; the suggestion lists the items', () => {
  let r = RC.withResult(null, result('switch', 'liftLimit', 'fail', 1000));
  r = RC.withResult(r, result('imuSign', 'chassisImu', 'pass', 2000));
  r = RC.withResult(r, result('switch', 'liftLimit', 'pass', 3000));
  assert.equal(r.results.length, 2);
  assert.equal(r.at, 3000);
  assert.deepEqual(RC.robotCheckSuggestion(r).verdict, 'pass');
  assert.equal(RC.robotCheckSuggestion(r).text, '2 tests, none failed');
  const failed = RC.withResult(r, result('distance', 'frontRange', 'fail'));
  assert.deepEqual([RC.robotCheckSuggestion(failed).verdict, RC.robotCheckSuggestion(failed).text], ['fail', 'Failed: Distance (frontRange)']);
  const retry = RC.withResult(r, result('imuDrift', 'chassisImu', 'warn'));
  assert.deepEqual([RC.robotCheckSuggestion(retry).verdict, RC.robotCheckSuggestion(retry).text], ['warn', 'Try again: IMU drift at rest (chassisImu)']);
  const drift = RC.robotCheckSuggestion(RC.withResult(null, result('imuDrift', 'chassisImu', 'info')));
  assert.deepEqual([drift.verdict, drift.text], ['pass', 'IMU drift at rest (chassisImu): Information'], 'drift is information: no fail, and not called passed');
  assert.equal(RC.robotCheckSuggestion(RC.withResult(null, result('switch', 'liftLimit', 'pass'))).text, 'Switch (liftLimit) passed');
  assert.equal(RC.robotCheckSuggestion(null), null);
  assert.equal(RC.robotCheckSuggestion({ at: 1, results: [] }), null);
  const text = RC.reportText(r);
  assert.match(text, /^Robot check, \d\d:\d\d\n- /);
  assert.equal(text.split('\n').length, 3);
});

test('Test Day robot-check: pass, warn, or fail from the last report, with its evidence; unknown without one', () => {
  const base = { connected: true, opModeRunning: false };
  assert.deepEqual(evaluateCheck('robot-check', base), { verdict: 'unknown', text: 'Not run this session', evidence: '' });
  assert.deepEqual(evaluateCheck('robot-check', { ...base, robotCheck: null }), { verdict: 'unknown', text: 'Not run this session', evidence: '' });
  const report = RC.withResult(RC.withResult(null, result('imuSign', 'chassisImu', 'pass', 5000)), result('switch', 'liftLimit', 'pass', 6000));
  const pass = evaluateCheck('robot-check', { ...base, robotCheck: report });
  assert.equal(pass.verdict, 'pass');
  assert.match(pass.evidence, /^Robot check at \d\d:\d\d: IMU sign \(chassisImu\): Pass, pass text; Switch \(liftLimit\): Pass, pass text$/);
  const fail = evaluateCheck('robot-check', { ...base, robotCheck: RC.withResult(report, result('color', 'intakeColor', 'fail')) });
  assert.equal(fail.verdict, 'fail');
  assert.equal(fail.text, 'Failed: Color (intakeColor)');
  assert.equal(evaluateCheck('robot-check', { connected: false, opModeRunning: false, robotCheck: report }).verdict, 'unknown', 'not connected');
  // the snapshot carries it (optional: a snapshot without it is unchanged)
  const snap = { status: 'connected', source: 'live', hello: null, opModeState: null, devices: null, values: {} };
  assert.equal(checkInputFrom(snap).robotCheck, null);
  assert.equal(checkInputFrom({ ...snap, robotCheck: report }).robotCheck, report);
});

test('the session store: add, subscribe, and clear', () => {
  RC.clearRobotCheckReport();
  let calls = 0;
  const off = RC.subscribeRobotCheck(() => calls++);
  assert.equal(RC.getRobotCheckReport(), null);
  RC.addRobotCheckResult(result('switch', 'liftLimit', 'pass', 42));
  assert.equal(RC.getRobotCheckReport().results.length, 1);
  assert.equal(RC.getRobotCheckReport().at, 42);
  RC.clearRobotCheckReport();
  assert.equal(RC.getRobotCheckReport(), null);
  off();
  RC.addRobotCheckResult(result('switch', 'liftLimit', 'pass'));
  assert.equal(calls, 2, 'no call after unsubscribe');
  RC.clearRobotCheckReport();
  const r = RC.finishTest('switch', 'liftLimit', { state: at([0, 1, 0]) }, 77);
  assert.deepEqual([r.status, r.test, r.sensor, r.at], ['pass', 'switch', 'liftLimit', 77]);
});

// ------------------------------------------------------------------------------------------------ the card

/** Server rendering needs no real DOM; a permissive stand-in answers the browser calls some modules make at load. */
function installBrowserStandIns() {
  const anything = () =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : anything()),
      apply: () => anything(),
      construct: () => anything(),
      set: () => true,
    });
  const store = new Map();
  globalThis.window ??= globalThis;
  globalThis.document ??= anything();
  const storage = () => ({
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  });
  globalThis.localStorage ??= storage();
  globalThis.sessionStorage ??= storage();
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.requestAnimationFrame ??= (fn) => setTimeout(() => fn(performance.now()), 0);
  globalThis.cancelAnimationFrame ??= (h) => clearTimeout(h);
}

class FakeSocket {
  static OPEN = 1;
  static all = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    FakeSocket.all.push(this);
  }
  send(text) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  deliver(msg) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

/** Runs `fn` with each zustand store's server snapshot showing its current state. */
function withServerState(stores, fn) {
  const saved = stores.map((st) => {
    const init = st.getInitialState();
    const copy = { ...init };
    Object.assign(init, st.getState());
    return [init, copy];
  });
  try {
    return fn();
  } finally {
    for (const [init, copy] of saved) {
      for (const k of Object.keys(init)) if (!(k in copy)) delete init[k];
      Object.assign(init, copy);
    }
  }
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-robot-check-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  const uplotStub = path.join(tmp, 'uplot-stub.js');
  fs.writeFileSync(uplotStub, ['export default function uPlot() {}', 'uPlot.paths = {};', ''].join('\n'));
  await build({
    stdin: {
      contents: [
        `export { RobotCheckCard } from ${src('src/pages/hardware/RobotCheckCard.tsx')};`,
        `export { default as HardwarePage } from ${src('src/pages/HardwarePage.tsx')};`,
        `export { useRobot } from ${src('src/robot/store.ts')};`,
        `export { addRobotCheckResult, clearRobotCheckReport } from ${src('src/robot/robotCheck.ts')};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'robotCheck.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.json': 'json' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src'), uplot: uplotStub },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
  });
  installBrowserStandIns();
  globalThis.WebSocket = FakeSocket;
  M = createRequire(import.meta.url)(out);
});

after(() => {
  try {
    M?.useRobot.getState().disconnect();
  } catch {
    /* ignore */
  }
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const TESTER = 'Kinetic Device Tester';

async function connect({ state = 'RUNNING', devices = DEVICES } = {}) {
  const st = M.useRobot.getState();
  st.setCompetitionLocal(false);
  st.connect('127.0.0.1', 8099);
  const sock = FakeSocket.all[FakeSocket.all.length - 1];
  sock.open();
  sock.deliver({ t: 'hello', protocol: 1, ts: 1000, features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true, diag: true } });
  sock.deliver({ t: 'opmodes', list: [{ name: TESTER, group: 'Kinetic', flavor: 'TELEOP' }] });
  sock.deliver({ t: 'opmodeState', name: state ? TESTER : null, state: state || 'STOPPED', ts: 1000 });
  sock.deliver({ t: 'devices', devices, configName: 'Test robot' });
  sock.deliver({ t: 'values', ts: 1100, v: { 'Tester/Sensor/liftLimit/state': true, 'Tester/Sensor/frontRange/distance': 312.4 } });
  await new Promise((r) => setTimeout(r, 20));
  return sock;
}

const render = (devices = DEVICES) => withServerState([M.useRobot], () => M.renderToStaticMarkup(M.createElement(M.RobotCheckCard, { devices })));
const buttonsWith = (html, text) => [...html.matchAll(/<button[^>]*>(?:(?!<\/button>).)*<\/button>/gs)].map((m) => m[0]).filter((b) => b.includes(text));

test('the card bundles in node: the sensors, the 4-watch cap, live readings, and Start enabled while the tester runs', async () => {
  await connect();
  const html = render();
  assert.match(html, /<section[^>]*aria-label="Robot check"/);
  assert.ok(html.includes('Not yet hub-tested'));
  assert.ok(html.includes('● Reading sensors'));
  for (const name of ['chassisImu', 'liftLimit', 'frontRange', 'intakeColor', 'beamBreak']) assert.ok(html.includes(`data-rc-sensor="${name}"`), name);
  assert.ok(!html.includes('data-rc-sensor="leftDrive"'), 'motors are not sensors');
  const boxes = [...html.matchAll(/<input type="checkbox"[^>]*>/g)].map((m) => m[0]);
  assert.equal(boxes.length, 5);
  assert.equal(boxes.filter((b) => /checked=""/.test(b)).length, 4, 'four watched');
  assert.equal(boxes.filter((b) => /disabled=""/.test(b)).length, 1, 'the fifth waits for a free watch');
  assert.ok(html.includes('Watch this sensor<span class="sr-only">: beamBreak</span>'), 'each checkbox names its sensor');
  assert.ok(html.includes('<span class="mono" data-rc-reading="yes">On</span>'), 'the switch reading');
  assert.ok(html.includes('<span class="mono" data-rc-reading="yes">312 mm</span>'), 'the distance reading');
  const starts = buttonsWith(html, '> Start</button>');
  assert.equal(starts.length, 6, 'IMU sign, IMU drift, switch, distance, color, and the unwatched switch');
  assert.equal(starts.filter((b) => /disabled=""/.test(b)).length, 1, 'only the unwatched sensor waits');
  for (const label of ['Show the Device Tester', 'Open Mechanisms', 'Open Drive Tuning']) assert.equal(buttonsWith(html, label).length, 1, label);
});

test('the tester off or competition mode: every Start waits, with the reason', async () => {
  await connect({ state: null });
  let html = render();
  assert.ok(html.includes('■ Off'));
  assert.ok(html.includes('Start the Device Tester above first'));
  for (const b of buttonsWith(html, '> Start</button>')) assert.match(b, /disabled=""/);
  const sock = await connect();
  M.useRobot.getState().setCompetitionLocal(true);
  html = render();
  assert.ok(html.includes('Competition mode is on: the Robot check sends nothing to the robot'));
  for (const b of buttonsWith(html, '> Start</button>')) assert.match(b, /disabled=""/);
  assert.equal(sock.sent.filter((m) => m.t === 'hwSet').length, 0, 'nothing sent by rendering');
  M.useRobot.getState().setCompetitionLocal(false);
});

test('a report shows its summary with Save to Test Day; no sensors shows the empty state', async () => {
  await connect();
  M.clearRobotCheckReport();
  M.addRobotCheckResult({ test: 'switch', sensor: 'liftLimit', status: 'pass', text: 'Changed both ways', detail: 'off, on, off', values: {}, at: Date.now() });
  const html = render();
  assert.ok(html.includes('data-rc-report'));
  assert.equal(buttonsWith(html, 'Save to Test Day').length, 1);
  assert.match(html, /data-rc-result="switch:liftLimit"[^>]*><span class="badge ok"><span aria-hidden="true">✓<\/span> Pass<\/span><span class="sp-check-text">Changed both ways<\/span>/);
  assert.ok(html.includes('<span class="sr-only" aria-live="polite">Switch on liftLimit: Pass. Changed both ways</span>'), 'the result is announced once, not every reading');
  assert.doesNotMatch(html, /data-rc-result="[^"]*"[^>]*aria-live/, 'the live result text is not a live region');
  M.clearRobotCheckReport();
  await connect({ devices: [dev('leftDrive', 'DcMotor')] });
  assert.ok(render([dev('leftDrive', 'DcMotor')]).includes('No sensors to check'));
});

// ------------------------------------------------------------------------------------------------ source wiring

test('the Hardware page mounts the card once, right after the Device Tester', () => {
  const page = read('pages/HardwarePage.tsx');
  assert.equal((page.match(/import \{ RobotCheckCard \} from '\.\/hardware\/RobotCheckCard';/g) ?? []).length, 1);
  assert.equal((page.match(/<RobotCheckCard /g) ?? []).length, 1);
  assert.match(page, /<DeviceTester devices=\{devices\} \/>\n\s+<RobotCheckCard devices=\{devices\} \/>/);
});

test('the card watches only while allowed (R704), through watchTick, and saves through appendCapture', () => {
  const card = read('pages/hardware/RobotCheckCard.tsx');
  assert.match(card, /const canSend = connected && live && !competitionOff;/);
  assert.match(card, /const allowed = active && canSend;/);
  assert.match(card, /const ok = allowed && s\.status === 'connected' && s\.source === 'live' && !robotRequestsBlocked\(s\);/);
  assert.match(card, /watchTick\(watchRef\.current, names, ok, performance\.now\(\)\)/);
  assert.match(card, /prop: 'watch'/);
  assert.match(card, /appendCapture\(step\.key, step\.itemId, reportText\(report\)/);
  assert.doesNotMatch(card, /prop: '(?:power|position|velocity|signCheck|pairNudge)'/, 'drives no motor or servo');
});

test('Save to Test Day reads Test Day\'s own keys for the open checklist', () => {
  const td = fs.readFileSync(path.join(SRC, 'pages/TestDayPage.tsx'), 'utf8');
  const card = read('pages/hardware/RobotCheckCard.tsx');
  const key = (src, name) => new RegExp(`const ${name} = '([^']+)'`).exec(src)?.[1];
  assert.equal(key(card, 'TESTDAY_FILE_KEY'), key(td, 'LAST_FILE_KEY'));
  assert.equal(key(card, 'TESTDAY_UNSAVED_KEY'), key(td, 'UNSAVED_KEY'));
});

test('robotCheck.ts is pure: relative .ts imports, no window or robot request at load, no RC name', () => {
  const src = read('robot/robotCheck.ts');
  for (const m of src.matchAll(/^import [^;]+ from '([^']+)';/gm)) assert.match(m[1], /^\.\.?\/.*\.ts$/, m[1]);
  assert.doesNotMatch(src, /\b(window|document|localStorage|sessionStorage)\./);
  assert.doesNotMatch(src, /\.(send|request)\(/);
  for (const rel of ['robot/robotCheck.ts', 'pages/hardware/RobotCheckCard.tsx']) assert.doesNotMatch(read(rel), /\b\d{4,5}-RC\b/, rel);
});
