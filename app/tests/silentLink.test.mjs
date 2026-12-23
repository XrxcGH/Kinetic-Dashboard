// A robot that goes silent without closing its socket: no power, or out of Wi-Fi range (src/robot/silence.ts, fed by
// src/robot/store.ts), and what a STOP says when the robot does not confirm it (src/robot/stopNotice.ts,
// src/robot/stopOpMode.ts).  The store is bundled with esbuild into a fresh OS temp folder and run against a fake robot
// on a fake clock (timers and performance.now together).
// Run: npm test
import { test, before, after, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createSilence, LOOK_MS, LOST_MS, MAX_LOOK_MS, QUIET_MS } from '../src/robot/silence.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST = 'robot.test';
const STEP = 50;

let tmp;
let bundle;
const storage = new Map();
const realNow = performance.now.bind(performance);
let clock = 0;

/** The robot at the other end: it answers after RTT_MS unless frozen, and then holds everything back, like TCP does. */
const RTT_MS = 10;
let robot;
const sockets = [];

class FakeWebSocket {
  static OPEN = 1;
  constructor() {
    this.readyState = 0;
    this.sent = [];
    this.held = [];
    sockets.push(this);
  }
  send(d) {
    const m = JSON.parse(d);
    this.sent.push({ at: clock, m });
    this.toRobot(() => robot.got(this, m));
  }
  close() {
    this.readyState = 3;
  }
  toRobot(f) {
    if (robot.frozen) this.held.push(f);
    else setTimeout(() => this.readyState === 1 && f(), RTT_MS);
  }
  /** The robot sends `m`. */
  say(m) {
    const deliver = () => this.onmessage?.({ data: JSON.stringify(m) });
    if (robot.frozen) this.held.push(deliver);
    else deliver();
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
    this.say({ ...HELLO, ts: clock });
  }
}

const HELLO = {
  t: 'hello',
  protocol: 1,
  server: 'kinetic-robot/test',
  ts: 1000,
  robot: { name: 'Test robot', sim: true },
  build: null,
  cameras: [],
  features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true },
};

function newRobot() {
  return {
    frozen: false,
    /** false: STOP reaches the robot and is not answered. */
    answers: true,
    stops: 0,
    /** The INITs and STARTs that reached it. */
    starts: [],
    got(sock, m) {
      if (m.t === 'ping') sock.say({ t: 'pong', id: m.id, ts: 1 });
      else if (m.t === 'opmode' && m.action === 'stop') {
        this.stops++;
        if (this.answers) sock.say({ t: 'result', re: m.req, ok: true });
      } else if (m.t === 'opmode') this.starts.push(m.action);
    },
    freeze() {
      this.frozen = true;
    },
    thaw() {
      this.frozen = false;
      for (const s of sockets) for (const f of s.held.splice(0)) f();
    },
  };
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-silent-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  bundle = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: `
        export { useRobot, contact, linkStats } from ${src('src/robot/store.ts')};
        export { sendStop } from ${src('src/robot/stopOpMode.ts')};
        export * as auto from ${src('src/robot/autoStop.ts')};
        export { toasts } from ${src('src/components/toast')};`,
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'silent.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: bundle,
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        // The toast store is React UI: a stand-in that records what is said, when, and when it closes.
        name: 'toast-stub',
        setup(b) {
          b.onResolve({ filter: /components[\\/]toast(\.tsx)?$/ }, () => ({ path: 'toast', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `export const toasts = [];
              export function notify(text, kind, o = {}) {
                const t = { text, kind, title: o.title, timeoutMs: o.timeoutMs, at: performance.now(), open: true };
                toasts.push(t);
                o.closeWhen?.then(() => (t.open = false));
                return toasts.length;
              }
              export function notifyError() {}`,
            loader: 'js',
          }));
        },
      },
    ],
  });
  globalThis.window ??= globalThis;
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
    key: (i) => [...storage.keys()][i] ?? null,
    get length() {
      return storage.size;
    },
  };
  globalThis.dispatchEvent ??= () => true;
  globalThis.requestAnimationFrame = (cb) => (cb(0), 1);
  globalThis.cancelAnimationFrame = () => {};
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

let M;
let st;
/** Every change of the link the person sees: [ms since mark(), 'ok' | 'quiet' | status]. */
let seen;
let zero;

beforeEach(() => {
  clock = 1000;
  performance.now = () => clock;
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  storage.clear();
  sockets.length = 0;
  robot = newRobot();
  const req = createRequire(import.meta.url);
  delete req.cache[req.resolve(bundle)];
  M = req(bundle);
  st = () => M.useRobot.getState();
  seen = [];
  M.useRobot.subscribe((s, p) => {
    if (s.status !== p.status) seen.push([clock - zero, s.status]);
    else if (s.notResponding !== p.notResponding) seen.push([clock - zero, s.notResponding ? 'quiet' : 'ok']);
  });
});

afterEach(() => {
  st().disconnect();
  mock.timers.reset();
  performance.now = realNow;
});

const last = () => sockets[sockets.length - 1];
/** Lets promises settle (they do not wait for the fake clock). */
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
async function run(ms) {
  for (let t = 0; t < ms; t += STEP) {
    clock += STEP;
    mock.timers.tick(STEP);
    await settle();
  }
}
function connect() {
  st().connect(HOST, 5810);
  last().open();
  last().say({ t: 'values', ts: 1, v: { A: 1 } });
}
const mark = () => {
  zero = clock;
  seen.length = 0;
};
const between = (x, lo, hi, what) => assert.ok(x >= lo && x <= hi, `${what}: ${x}, expected ${lo} to ${hi}`);

// ------------------------------------------------------------------------------------------------ the rule

test('silence: a late look counts for a second at most, however long the app was not running', () => {
  const s = createSilence();
  s.heard(0);
  assert.equal(s.look(LOOK_MS), 'ok');
  assert.equal(s.look(8 * 3600_000), 'ok', 'the laptop slept all night');
  s.heard(8 * 3600_000 + 10);
  let t = 8 * 3600_000 + 10;
  let quietAt = null;
  let lostAt = null;
  while (lostAt == null) {
    t += LOOK_MS;
    const h = s.look(t);
    if (h !== 'ok') quietAt ??= t;
    if (h === 'lost') lostAt = t;
  }
  assert.equal(quietAt - 8 * 3600_000 - 10, QUIET_MS);
  assert.equal(lostAt - 8 * 3600_000 - 10, LOST_MS);
  s.heard(t);
  assert.equal(s.look(t + 1), 'ok', 'one message ends it');
  assert.ok(MAX_LOOK_MS >= 1000, 'a hidden window looks once a second and still notices');
});

// ------------------------------------------------------------------------------------------------ the store

test('an idle robot that only answers pings, and one that sends only values, are never quiet', async () => {
  connect();
  mark();
  await run(30_000);
  assert.deepEqual(seen, []);
  // Pongs stop (a busy robot); everything else still counts as life.
  robot.got = () => {};
  for (let i = 0; i < 40; i++) {
    last().say(i % 2 ? { t: 'values', ts: i, v: { A: i } } : { t: 'log', ts: i, level: 'info', src: 'x', msg: 'line' });
    await run(500);
  }
  assert.deepEqual(seen, []);
});

test('a freeze of 1.5 s shows nothing, whenever it starts between two pings', async () => {
  connect();
  await run(3000);
  mark();
  for (let phase = 0; phase < 1000; phase += STEP) {
    robot.freeze();
    await run(1500);
    robot.thaw();
    await run(2000 + STEP);
  }
  assert.deepEqual(seen, []);
  assert.equal(sockets.length, 1);
});

test('a freeze of 4 s: not responding and old values, cleared by the first message, on the same socket', async () => {
  connect();
  await run(3000);
  for (let phase = 0; phase < 1000; phase += 250) {
    mark();
    robot.freeze();
    await run(2800);
    assert.equal(st().notResponding, true);
    assert.equal(st().status, 'connected');
    assert.equal(typeof M.contact.oldSince(['A']), 'number', 'the value is old');
    await run(1200);
    robot.thaw();
    assert.equal(st().notResponding, false, 'at once');
    assert.equal(M.contact.oldSince(['A']), null);
    assert.deepEqual(seen.map((x) => x[1]), ['quiet', 'ok']);
    between(seen[0][0], 1500, QUIET_MS + LOOK_MS, 'not responding after');
    await run(2000 + 250);
  }
  assert.equal(sockets.length, 1);
});

test('a robot that is gone: not responding, then a lost link, then the normal reconnect', async () => {
  connect();
  await run(3000);
  mark();
  robot.freeze();
  await run(10_000);
  assert.deepEqual(seen.map((x) => x[1]), ['quiet', 'reconnecting']);
  between(seen[1][0], 5000, LOST_MS + LOOK_MS, 'lost after');
  assert.equal(st().notResponding, false);
  assert.equal(st().opModeState, null);
  assert.equal(typeof M.contact.oldSince(['A']), 'number');
  assert.equal(M.linkStats.outages().length, 1);
  assert.equal(sockets[0].readyState, 3, 'the old socket is closed');
  assert.equal(sockets.length, 2, 'the reconnect loop tried');
  robot = newRobot();
  last().open();
  assert.equal(st().status, 'connected');
  mark();
  await run(8000);
  assert.deepEqual(seen, [], 'the new link starts fresh');
});

test('no reconnect when it is turned off: a silent robot ends as disconnected', async () => {
  connect();
  st().setAutoReconnect(false);
  mark();
  robot.freeze();
  await run(10_000);
  assert.deepEqual(seen.map((x) => x[1]), ['quiet', 'disconnected']);
  assert.equal(sockets.length, 1);
});

test('sleep, a paused debugger, and a throttled hidden window lose nothing', async () => {
  connect();
  await run(2950);
  mark();
  // Asleep or paused: the clock jumps, the timers run late, and what arrived is read after them.
  for (const gap of [5000, 60_000, 3_600_000]) {
    robot.freeze();
    clock += gap;
    mock.timers.tick(1000);
    robot.thaw();
    await run(3000);
  }
  // Hidden: every timer once a second, then once a minute.
  for (const gap of [1000, 60_000]) {
    for (let i = 0; i < 12; i++) {
      clock += gap;
      mock.timers.tick(1000);
      await settle();
    }
  }
  assert.deepEqual(seen, []);
  assert.equal(sockets.length, 1);
});

test('a hidden window still notices a robot that is gone', async () => {
  connect();
  mark();
  robot.freeze();
  for (let i = 0; i < 8; i++) {
    clock += 1000;
    mock.timers.tick(1000);
    await settle();
  }
  assert.deepEqual(seen.map((x) => x[1]).slice(0, 2), ['quiet', 'reconnecting']);
});

test('a replay and Disconnect end the watch', async () => {
  connect();
  await run(1000);
  robot.freeze();
  await run(3000);
  assert.equal(st().notResponding, true);
  st().startReplay('Test', [{ lt: 0, m: { t: 'values', ts: 1, v: { A: 5 } } }, { lt: 60_000, m: { t: 'values', ts: 2, v: { A: 6 } } }]);
  assert.equal(st().notResponding, false);
  await run(20_000);
  assert.equal(st().status, 'connected', 'a replay is never silent');
  assert.equal(st().notResponding, false);
  assert.equal(M.contact.oldSince(['A']), null);
});

// ------------------------------------------------------------------------------------------------ STOP

const stopsSent = () => sockets.flatMap((s) => s.sent).filter((x) => x.m.t === 'opmode').length;

test('STOP that the robot confirms says nothing', async () => {
  connect();
  void M.sendStop();
  await run(12_000);
  assert.equal(robot.stops, 1);
  assert.deepEqual(M.toasts, []);
});

test('STOP during a 1.5 s and a 4 s freeze goes out at once, says within 2 s that it is not confirmed, and takes that back', async () => {
  connect();
  await run(3000);
  for (const [freeze, pressAt] of [[1900, 100], [4000, 500], [4000, 3000]]) {
    M.toasts.length = 0;
    robot.stops = 0;
    robot.freeze();
    await run(pressAt);
    const sent = stopsSent();
    const pressed = clock;
    void M.sendStop();
    assert.equal(stopsSent(), sent + 1, 'sent in the same call');
    await run(freeze - pressAt);
    assert.equal(M.toasts.length, 1);
    between(M.toasts[0].at - pressed, 0, 2000, 'said after');
    assert.equal(M.toasts[0].title, 'STOP not confirmed');
    assert.match(M.toasts[0].text, /Press STOP on the Driver Station now\.$/);
    assert.doesNotMatch(M.toasts[0].text, /stopped/i);
    assert.equal(M.toasts[0].timeoutMs, 0, 'it stays');
    assert.equal(M.toasts[0].open, true);
    robot.thaw();
    await settle();
    assert.equal(robot.stops, 1);
    assert.equal(M.toasts[0].open, false, 'confirmed now');
    assert.equal(M.toasts.length, 1);
    await run(3000);
  }
});

test('STOP to a robot that is gone: not confirmed, then the lost connection in its place when the link is given up', async () => {
  connect();
  await run(3000);
  robot.freeze();
  await run(3000);
  assert.equal(st().notResponding, true);
  const pressed = clock;
  void M.sendStop();
  await run(100);
  assert.equal(M.toasts.length, 1);
  between(M.toasts[0].at - pressed, 0, 100, 'said after');
  assert.match(M.toasts[0].text, /was not responding/);
  await run(5000);
  assert.equal(M.toasts.length, 2);
  assert.equal(M.toasts[0].open, false);
  assert.equal(M.toasts[1].title, 'STOP not confirmed');
  assert.match(M.toasts[1].text, /Disconnected from the robot/);
  assert.match(M.toasts[1].text, /Press STOP on the Driver Station now\./);
  // Pressed again while Kinetic reconnects: the message for a robot that is not connected, as before.
  void M.sendStop();
  await run(3000);
  assert.equal(M.toasts.length, 3);
  assert.match(M.toasts[2].text, /^Not connected to the robot\./);
});

test('STOP from any other button is watched too, and one the robot never answers says so on a live link', async () => {
  connect();
  robot.answers = false;
  const pressed = clock;
  st().opMode('stop').catch(() => undefined);
  await run(12_000);
  assert.equal(M.toasts.length, 1);
  between(M.toasts[0].at - pressed, 1000, 2000, 'said after');
  assert.equal(M.toasts[0].open, true, 'no answer ever came: it stays');
  assert.deepEqual(st().status, 'connected');
});

// ------------------------------------------------------------------------------------------------ STOP and a silent link

const AUTO = 'Left auto';
const op = (state, ts, name = AUTO) => ({ t: 'opmodeState', name: state === 'STOPPED' ? null : name, state, ts });
const LIST = { t: 'opmodes', list: [{ name: AUTO, group: '', flavor: 'AUTONOMOUS' }, { name: 'Drive', group: '', flavor: 'TELEOP' }] };
const esc = () => M.auto.onEscStop({ key: 'Escape', repeat: false });
const sentOn = (sock, action) => sock.sent.filter((x) => x.m.t === 'opmode' && x.m.action === action).length;
/** The answer that is there at once, or null: a command that went out waits for the robot. */
const atOnce = async (answer) => {
  let r = null;
  answer.then((x) => (r = x), () => undefined);
  await settle();
  return r;
};
/** The link comes back: what was held on the old socket arrives first, then the reconnect loop's socket opens. */
async function back(first) {
  robot.thaw();
  await run(1600);
  last().open();
  last().say(LIST);
  last().say(first);
}

test('INIT and START are not sent while the robot is not responding, and say why; STOP is', async () => {
  connect();
  last().say(op('INIT', clock));
  await run(3000);
  robot.freeze();
  void st().opMode('init', AUTO).catch(() => undefined); // before the silence is known: it went out
  await run(3000);
  assert.equal(st().notResponding, true);
  for (const action of ['init', 'start']) {
    const r = await atOnce(st().opMode(action, AUTO));
    assert.equal(r?.ok, false);
    assert.match(r.error, /not responding.*not sent/);
  }
  void M.sendStop();
  assert.deepEqual([sentOn(sockets[0], 'init'), sentOn(sockets[0], 'start'), sentOn(sockets[0], 'stop')], [1, 0, 1]);
  robot.thaw();
  await run(200);
  assert.deepEqual(robot.starts, ['init'], 'nothing pressed in the silence arrives later');
  void st().opMode('start').catch(() => undefined);
  await run(200);
  assert.deepEqual(robot.starts, ['init', 'start'], 'on again once the robot answers');
});

test('Esc while the robot is not responding sends STOP, also when the last state it sent was STOPPED', async () => {
  connect();
  last().say(op('STOPPED', clock));
  await run(3000);
  esc();
  assert.equal(stopsSent(), 0, 'known idle');
  robot.freeze();
  await run(3000);
  esc();
  assert.equal(stopsSent(), 1, 'the Driver Station may have started one since');
  robot.thaw();
  await run(1000);
  assert.equal(robot.stops, 1);
  esc();
  assert.equal(stopsSent(), 1, 'known idle again');
});

test('an INIT that was not sent does not count as one on its way', async () => {
  connect();
  last().say(op('STOPPED', clock));
  await run(3000);
  robot.freeze();
  await run(3000);
  await atOnce(st().opMode('init', AUTO));
  robot.thaw();
  await run(2500);
  esc();
  assert.equal(stopsSent(), 0);
});

test('AUTO ends while the robot is silent: one STOP at once, again after the reconnect while that run runs, none for a newer run', async () => {
  for (const newer of [false, true]) {
    sockets.length = 0;
    robot = newRobot();
    connect();
    last().say(LIST);
    const ts = clock - 27_000;
    last().say(op('RUNNING', ts));
    const first = last();
    robot.freeze();
    await run(5000);
    assert.equal(sentOn(first, 'stop'), 1, 'sent while silent');
    first.held.length = 0; // it never arrives
    await run(5000);
    assert.equal(st().status, 'reconnecting');
    await back(op('RUNNING', newer ? clock - 1000 : ts));
    await run(1000);
    assert.equal(sentOn(last(), 'stop'), newer ? 0 : 1);
    st().disconnect();
    await run(100);
  }
});

test('a START that left just before the silence and lands after the reconnect: the timed run it began still gets its STOP', async () => {
  connect();
  last().say(LIST);
  last().say(op('INIT', clock));
  await run(3000);
  robot.freeze();
  void st().opMode('start').catch(() => undefined);
  await run(7000);
  assert.equal(st().status, 'reconnecting');
  M.auto.oweStop(AUTO, null, false); // what the run's page does when the link is lost before RUNNING was reported
  await run(8000);
  await back(op('RUNNING', clock - 100));
  await run(500);
  assert.equal(sentOn(last(), 'stop'), 1);
  last().say(op('STOPPED', clock));
  await run(500);

  // The person starts the same OpMode again: that run is not the lost one.
  M.auto.oweStop(AUTO, null, false);
  last().say(op('INIT', clock));
  void st().opMode('start').catch(() => undefined);
  await run(1500);
  last().say(op('RUNNING', clock));
  await run(3000);
  assert.equal(sentOn(last(), 'stop'), 1, 'started from Kinetic after the loss');
});

test('a START whose STOP went out just before the loss: a late run gets a STOP, one begun late in a long loss does not', async () => {
  for (const [away, began, want] of [[8000, 100, 1], [120_000, 10_000, 0]]) {
    connect();
    last().say(LIST);
    last().say(op('INIT', clock));
    await run(3000);
    M.auto.oweStop(AUTO, null, true); // START got no answer in time: its page sent STOP
    await run(500);
    robot.freeze();
    await run(7000);
    assert.equal(st().status, 'reconnecting');
    await run(away);
    await back(op('RUNNING', clock - began));
    await run(1000);
    assert.equal(sentOn(last(), 'stop'), want, `away ${away} ms`);
    last().say(op('STOPPED', clock));
    await run(500);
    st().disconnect();
    await run(500);
  }
});

test('a run of the same name that starts long after the link was lost is not the lost one', async () => {
  connect();
  last().say(LIST);
  M.auto.oweStop(AUTO, null, false);
  last().say(op('INIT', clock));
  await run(60_000);
  last().say(op('RUNNING', clock));
  await run(3000);
  assert.equal(sentOn(last(), 'stop'), 0);
});

test('a STOP lost with the link never says it failed, and its message closes once the robot reports that nothing runs', async () => {
  for (const send of [() => M.sendStop(), () => st().opMode('stop').catch(() => undefined)]) {
    sockets.length = 0;
    robot = newRobot();
    connect();
    last().say(op('RUNNING', clock, 'Drive'));
    robot.freeze();
    await run(3000);
    M.toasts.length = 0;
    void send();
    await run(6000);
    const open = M.toasts.filter((t) => t.open);
    assert.equal(open.length, 1);
    assert.equal(open[0].title, 'STOP not confirmed');
    assert.doesNotMatch(open[0].text, /could not stop|failed/i);
    await back(op('RUNNING', clock, 'Drive'));
    await run(200);
    assert.equal(open[0].open, true, 'still running: it stays');
    last().say(op('STOPPED', clock));
    await run(200);
    assert.equal(open[0].open, false);
    st().disconnect();
    await run(100);
  }
});

test('while the robot is quiet, nothing that can start or keep motion is sent, everything that stops is, and nothing is kept for later', async () => {
  const hw = (prop, value) => ({ t: 'hwSet', name: 'lift', prop, value });
  const target = { kind: 'drive' };
  const refused = [
    { t: 'opmode', action: 'init', name: 'Drive' }, { t: 'opmode', action: 'start' },
    hw('power', 0.3), hw('power', -0.3), hw('power'), hw('velocity', 200), hw('position', 0), hw('signCheck', 0.2), hw('pairNudge', 0.1),
    hw('pwmEnable', 1), hw('pwmLow', 600), hw('pwmHigh', 2400), hw('servoMin', 0.1), hw('servoMax', 0.9), hw('clearFault'), hw('aNewerCommand', 0),
    { t: 'testStart', test: 'DIRECTIONS', target, params: {} }, { t: 'testHeartbeat', held: true }, { t: 'testApply', target: { id: 'kP' }, value: 1 },
    { t: 'testRebuild', factory: 'f' }, { t: 'testClearFault' },
    { t: 'set', name: 'Arm/setpoint', value: 0 }, { t: 'set', name: 'Arm/go', value: true }, { t: 'tune', id: 'Arm.target', value: 90 }, { t: 'tuneRevert' },
    { t: 'gamepad', slot: 1, enabled: true, state: {} },
  ];
  const sent = [
    { t: 'opmode', action: 'stop' }, hw('stop'), hw('power', 0), hw('velocity', 0), hw('pwmEnable', 0), hw('watch', 1), hw('currentLimit', 5),
    { t: 'testStop', reason: 'x' }, { t: 'testHeartbeat', held: false }, { t: 'set', name: 'Arm/go', value: false }, { t: 'tune', id: 'Arm.on', value: false },
    { t: 'gamepad', slot: 1, enabled: false }, { t: 'competition', enabled: true },
  ];
  connect();
  robot.freeze();
  await run(3000);
  assert.equal(st().notResponding, true);
  const wire = () => last().sent.filter(({ m }) => m.t !== 'ping').length;
  const n = wire();
  for (const m of refused) {
    const what = JSON.stringify(m);
    assert.equal(st().send(m), false, what);
    const r = await atOnce(st().request(m));
    assert.equal(r?.ok, false, what);
    assert.match(r.error, /^The robot is not responding, so .+ was not sent$/, what);
  }
  assert.equal(wire(), n, 'nothing refused is on the wire');
  for (const m of sent) assert.equal(st().send(m), true, JSON.stringify(m));
  assert.equal(wire(), n + sent.length);
  robot.thaw();
  await run(1500);
  assert.equal(st().notResponding, false);
  assert.deepEqual(last().sent.filter(({ m }) => m.t !== 'ping').slice(n + sent.length), [], 'nothing was kept for later');
  assert.equal(st().send(hw('power', 0.3)), true, 'and it goes out again now');
});
