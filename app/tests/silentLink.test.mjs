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
  open(ts = clock, more = {}) {
    this.readyState = 1;
    this.onopen?.();
    this.say({ ...HELLO, ts, ...more });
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
    /** true: STOP is answered with an error. */
    refuses: false,
    /** The OpMode that goes on because an automatic STOP was for another run. */
    otherRun: null,
    stops: 0,
    /** The INITs and STARTs that reached it. */
    starts: [],
    /** Every INIT, START, and STOP that reached it, in order. */
    order: [],
    got(sock, m) {
      if (m.t === 'opmode') this.order.push(m.action);
      if (m.t === 'ping') sock.say({ t: 'pong', id: m.id, ts: 1 });
      else if (m.t === 'opmode' && m.action === 'stop') {
        this.stops++;
        const data = m.run && this.otherRun ? { data: { otherRun: this.otherRun } } : {};
        if (this.answers) sock.say({ t: 'result', re: m.req, ok: !this.refuses, ...(this.refuses ? { error: 'busy' } : data) });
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
        export { endAfter, getSeries, latestTime } from ${src('src/robot/history.ts')};
        export { LINK_LATENCY_KEY } from ${src('src/robot/linkStats.ts')};
        export { useLastOpMode } from ${src('src/robot/lastOpMode.ts')};
        export { sendStop } from ${src('src/robot/stopOpMode.ts')};
        export * as auto from ${src('src/robot/autoStop.ts')};
        export { startPracticeMatch, abortPracticeMatch, resetPracticeClock, onPracticeClockEvent } from ${src('src/practice/clockStore.ts')};
        import ${src('src/practice/matchRuntime.ts')};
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
                const up = o.once && toasts.find((x) => x.open && x.kind === kind && x.title === o.title && x.text === text);
                if (up) {
                  o.closeWhen?.then(() => (up.open = false));
                  return toasts.indexOf(up) + 1;
                }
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
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 });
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

test('graphs know when the link was lost and when a topic went away, live and in a replay', async () => {
  connect();
  last().say({ t: 'values', ts: 2000, v: { B: 1 } });
  robot.freeze();
  await run(10_000);
  robot = newRobot();
  last().open();
  last().say({ t: 'values', ts: 12_000, v: { A: 1, B: 1 } });
  assert.deepEqual(M.getSeries('B').t, [2, 12]);
  assert.equal(M.endAfter(M.getSeries('A'), 0), 2, 'A stood until the last message before the loss');
  assert.equal(M.endAfter(M.getSeries('A'), 1), null);
  last().say({ t: 'unannounce', names: ['B'] });
  assert.equal(M.endAfter(M.getSeries('B'), 1), 12);

  const hello = (ts) => ({ ...HELLO, ts });
  st().startReplay('Test', [
    { lt: 0, m: hello(1000) },
    { lt: 1, m: { t: 'values', ts: 1000, v: { A: 5 } } },
    { lt: 1000, m: { t: 'values', ts: 2000, v: { B: 5 } } },
    { lt: 5000, m: hello(6000) },
    { lt: 5001, m: { t: 'values', ts: 6000, v: { A: 5, B: 5 } } },
    { lt: 9000, m: { t: 'values', ts: 10_000, v: { B: 6 } } },
  ]);
  await run(8000);
  assert.equal(M.endAfter(M.getSeries('A'), 0), 2);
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
  assert.deepEqual([sentOn(sockets[0], 'init'), sentOn(sockets[0], 'start'), sentOn(sockets[0], 'stop')], [1, 0, 2], 'one STOP behind that INIT, and the one by hand');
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
  // Kinetic cannot tell this run from one that the Driver Station started meanwhile, so it does not say "still running".
  assert.ok(M.toasts.some((t) => t.text === `${AUTO} was running after the reconnect: STOP sent.`), M.toasts.map((t) => t.text).join(' | '));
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
    { t: 'set', name: 'Shooter/TargetTps', value: 0 }, { t: 'set', name: 'Roller/Set', value: 0 }, { t: 'tune', id: 'Shooter.IDLE_RPM', value: 0 },
    { t: 'gamepad', slot: 1, enabled: false }, { t: 'competition', enabled: true },
  ];
  connect();
  last().say({ t: 'announce', topics: [{ name: 'Roller/Set', type: 'double', writable: true, meta: { role: 'setpoint', units: 'ticks/s' } }] });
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
    const live = ['set', 'tune', 'tuneRevert', 'testApply'].includes(m.t);
    assert.match(r.error, live ? /^The robot is not responding, so the value was not sent\. To stop the robot, press STOP on the Driver Station\.$/ : /^The robot is not responding, so .+ was not sent$/, what);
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

// ------------------------------------------------------------------------------------------------ whose data it is

const TELEMETRY = { t: 'telemetry', ts: 900, opMode: 'Drive', items: [] };
/** The link drops (its socket closes), and the reconnect loop opens the next one at robot time `ts`. */
async function dropAndReturn(ts) {
  last().onclose();
  await run(1600);
  last().open(ts ?? clock);
}
/** What the store still holds from before. */
const held = () => ({ a: st().values.A, telemetry: st().telemetry?.opMode, topics: Object.keys(st().topics).length, samples: M.getSeries('A')?.t.length ?? 0 });
const ALL = { a: 1, telemetry: 'Drive', topics: 1, samples: 1 };
const NOTHING = { a: undefined, telemetry: undefined, topics: 0, samples: 0 };
function connectWithData() {
  connect();
  last().say({ t: 'topics', topics: [{ name: 'A', type: 'number' }] });
  last().say(TELEMETRY);
  last().say(op('RUNNING', clock, 'Drive'));
  assert.deepEqual(held(), ALL);
}

test('the same robot after a lost link keeps its values, old until it sends them again', async () => {
  connectWithData();
  await run(20_000);
  await dropAndReturn();
  assert.deepEqual(held(), ALL);
  assert.equal(typeof M.contact.oldSince(['A']), 'number');
  await run(8000);
  // Its hello was held up by a bad link, and a value overtook a later one: still the same robot.
  await dropAndReturn(clock - 5000);
  assert.deepEqual(held(), ALL);
  last().say({ t: 'values', ts: clock, v: { B: 1 } });
  last().say({ ...HELLO, ts: clock - 500 });
  assert.deepEqual(held(), ALL);
});

test('a robot that restarted (its clock went back) starts with nothing from before; the latency record stays', async () => {
  connectWithData();
  await run(20_000);
  const pings = M.getSeries(M.LINK_LATENCY_KEY).t.length;
  assert.ok(pings > 10);
  await dropAndReturn(3000);
  assert.deepEqual(held(), NOTHING);
  assert.equal(st().opModeState, null);
  assert.equal(st().hello.ts, 3000);
  assert.equal(st().status, 'connected');
  assert.ok(M.getSeries(M.LINK_LATENCY_KEY).t.length >= pings);
  last().say({ t: 'values', ts: 3100, v: { A: 7 } });
  assert.equal(M.latestTime(), 3.1);
  assert.equal(M.contact.oldSince(['A']), null);
  last().onclose();
  assert.equal(typeof M.contact.oldSince(['A']), 'number', 'and it grows old like any other');
});

test('a restart is seen although the new clock is already past the last time the robot sent', async () => {
  connectWithData();
  last().onclose();
  await run(1600);
  clock += 600_000;
  last().open(60_000);
  assert.deepEqual(held(), NOTHING);
});

test('another robot at the same address starts with nothing from the first, also when it has been on for longer', async () => {
  connectWithData();
  last().onclose();
  await run(1600);
  last().open(clock + 1_000_000, { robot: { ...HELLO.robot, name: 'Robot B' } });
  assert.deepEqual(held(), NOTHING);
  assert.equal(st().hello.robot.name, 'Robot B');
});

test('another address clears everything in one step, also the last error; another port does with its hello', async () => {
  connectWithData();
  M.useRobot.setState({ lastError: 'Cannot reach the first one' });
  const steps = [];
  const off = M.useRobot.subscribe((s) => s.host === 'other.test' && steps.push([s.status, s.opModeState, s.lastError, s.values.A]));
  st().connect('other.test', 5810);
  off();
  assert.deepEqual(steps[0], ['connecting', null, null, undefined]);
  assert.deepEqual(held(), NOTHING);
  assert.equal(M.useLastOpMode.getState().last, null, 'not "last seen" on the other robot');

  last().open();
  last().say({ t: 'values', ts: clock, v: { A: 2 } });
  M.useRobot.setState({ lastError: 'x' });
  st().connect('other.test', 5810);
  assert.equal(st().values.A, 2, 'the same address keeps them');
  assert.equal(st().lastError, 'x');
  st().connect('other.test', 41020);
  assert.equal(st().values.A, 2);
  last().open();
  assert.equal(st().values.A, undefined, 'another server answered');
});

test('another address in competition mode clears the old robot too', () => {
  connectWithData();
  st().setCompetitionLocal(true);
  assert.equal(st().values.A, 1);
  st().connect('other.test', 5810);
  assert.deepEqual(held(), NOTHING);
});

test('Disconnect: the OpMode is unknown and last seen running, the values stay', () => {
  connectWithData();
  st().disconnect();
  assert.equal(st().opModeState, null);
  assert.equal(M.useLastOpMode.getState().last.name, 'Drive');
  assert.deepEqual(held(), ALL);
});

test('Disconnect in an Autonomous: Esc still speaks up, and its STOP goes out on time after connecting again', async () => {
  connect();
  last().say(LIST);
  const began = clock;
  last().say(op('RUNNING', began));
  await run(10_000);
  st().disconnect();
  esc();
  assert.match(M.toasts.at(-1).text, /^Not connected to the robot\./);
  await run(5000);
  assert.equal(stopsSent(), 0);
  st().connect(HOST, 5810);
  last().open();
  last().say(LIST);
  last().say(op('RUNNING', began));
  await run(14_000);
  assert.equal(stopsSent(), 0, 'not before its 30 s are over');
  await run(1500);
  assert.equal(stopsSent(), 1);
});

test('an owed STOP goes out after a Disconnect and a new connection', async () => {
  connect();
  last().say(LIST);
  const began = clock;
  last().say(op('RUNNING', began));
  await run(1000);
  st().disconnect();
  M.auto.oweStop(AUTO, began, false);
  st().connect(HOST, 5810);
  last().open();
  assert.equal(stopsSent(), 0);
  last().say(LIST);
  last().say(op('RUNNING', began));
  await run(100);
  assert.equal(stopsSent(), 1);
});

// ------------------------------------------------------------------------------------------------ the lost-link message

const lostToasts = () => M.toasts.filter((t) => /^Lost the robot/.test(t.text));

test('a link lost while an OpMode runs says so once, until Kinetic connects again', async () => {
  connect();
  last().say(op('RUNNING', clock, 'Drive'));
  await run(1000);
  last().onclose();
  await run(1600);
  last().onclose(); // a try that fails
  await run(1600);
  assert.equal(M.toasts.length, 1);
  const [t] = M.toasts;
  assert.equal(t.text, 'Lost the robot while Drive was running. It may still be running. Press STOP on the Driver Station.');
  assert.deepEqual([t.kind, t.timeoutMs, t.open], ['err', 0, true]);
  last().open();
  await settle();
  assert.equal(t.open, false);
  last().say(op('INIT', clock, 'Drive'));
  last().onclose();
  await run(100);
  assert.match(M.toasts[1].text, /^Lost the robot while Drive was in INIT\./);
  st().disconnect();
  await settle();
  assert.equal(M.toasts[1].open, false, 'Disconnect closes it');
});

test('no lost-link message: nothing ran, Disconnect, competition mode, or a replay', async () => {
  connect();
  last().say(op('STOPPED', clock));
  last().onclose();
  await run(1600);
  for (const end of [
    () => st().disconnect(),
    () => {
      last().say({ t: 'competition', enabled: true, message: '' });
      last().onclose();
    },
    () => st().setCompetitionLocal(true),
    () => {
      st().setCompetitionLocal(false);
      st().startReplay('Test', [{ lt: 0, m: op('RUNNING', 1, 'Drive') }, { lt: 1000, m: { t: 'values', ts: 2, v: {} } }]);
      st().exitReplay();
    },
  ]) {
    if (!st().competitionLocal) {
      st().connect(HOST, 5810);
      last().open();
      last().say(op('RUNNING', clock, 'Drive'));
    }
    end();
    await run(200);
  }
  assert.deepEqual(lostToasts(), []);
});

test('a STOP the lost link took with it says so alone', async () => {
  connect();
  last().say(op('RUNNING', clock, 'Drive'));
  await run(3000);
  robot.freeze();
  await run(3000);
  void M.sendStop();
  await run(6000);
  assert.notEqual(st().status, 'connected');
  assert.deepEqual(lostToasts(), []);
  assert.deepEqual(M.toasts.filter((t) => t.open).map((t) => t.title), ['STOP not confirmed']);
});

// ------------------------------------------------------------------------------------------------ a STOP that changes nothing

const said = () => M.toasts.filter((t) => t.kind === 'err');

test('a STOP the robot accepted while the OpMode goes on says so once, until that run ends', async () => {
  for (const [state, words] of [['RUNNING', 'Drive is still running after STOP.'], ['INIT', 'Drive is still in INIT after STOP.']]) {
    M.toasts.length = 0;
    connect();
    last().say(LIST);
    const ts = clock;
    last().say(op(state, ts, 'Drive'));
    for (let i = 0; i < 3; i++) {
      void M.sendStop();
      await run(4000);
      assert.equal(said().length, 1, `STOP ${i + 1}`);
      assert.deepEqual([said()[0].title, said()[0].timeoutMs, said()[0].open], ['STOP did not work', 0, true]);
      assert.equal(said()[0].text, `${words} Press STOP on the Driver Station now.`);
    }
    // Idle, or another run: what it says is over.
    last().say(state === 'INIT' ? op('RUNNING', clock, 'Drive') : op('STOPPED', clock));
    await settle();
    assert.equal(said()[0].open, false);
    st().disconnect();
    await run(100);
  }
});

test('a STOP that works a moment later, and a new run after it, say nothing', async () => {
  connect();
  last().say(LIST);
  last().say(op('RUNNING', clock, 'Drive'));
  void M.sendStop();
  await run(1200);
  last().say(op('STOPPED', clock));
  await run(300);
  last().say(op('RUNNING', clock, 'Drive'));
  await run(5000);
  assert.deepEqual(said(), []);
});

test('STOPs the robot refuses again and again show one message, and one that is accepted closes it', async () => {
  connect();
  last().say(LIST);
  last().say(op('RUNNING', clock, 'Drive'));
  robot.refuses = true;
  for (let i = 0; i < 4; i++) {
    void M.sendStop();
    await run(500);
  }
  assert.equal(said().length, 1);
  assert.deepEqual([said()[0].title, said()[0].open], ['STOP failed', true]);
  assert.equal(said()[0].text, 'Kinetic could not stop the OpMode (busy). Press STOP on the Driver Station now.');
  robot.refuses = false;
  void M.sendStop();
  await run(100);
  assert.equal(said()[0].open, false);
});

// ------------------------------------------------------------------------------------------------ Esc with no link

const notConnected = () => M.toasts.filter((t) => /^Not connected to the robot\./.test(t.text));

test('Esc again and again after a lost link shows one message; it can show again after that one closed', async () => {
  connect();
  last().say(op('RUNNING', clock, 'Drive'));
  await run(500);
  last().onclose();
  for (let i = 0; i < 5; i++) {
    esc();
    await run(100);
  }
  assert.equal(notConnected().length, 1);
  notConnected()[0].open = false;
  esc();
  assert.equal(notConnected().length, 2, 'Kinetic still tries to connect, and the OpMode may still run');
});

test('after Disconnect mid-run, Esc says it once, not at every dialog it closes', async () => {
  connect();
  last().say(op('RUNNING', clock, 'Drive'));
  await run(500);
  st().disconnect();
  for (let i = 0; i < 3; i++) {
    esc();
    for (const t of notConnected()) t.open = false;
    await run(100);
  }
  assert.equal(notConnected().length, 1);
});

// ------------------------------------------------------------------------------------------------ a practice match's STOPs

test('a practice match sends its STOP again while that run goes on, at the end of AUTO and at 0:00, never to a newer run', async () => {
  connect();
  last().say(LIST);
  robot.refuses = true;
  last().say(op('RUNNING', clock));
  assert.equal(M.startPracticeMatch(), true);
  await run(29_000);
  assert.equal(robot.stops, 0);
  await run(6000);
  between(robot.stops, 2, 4, 'STOPs after AUTO');
  last().say(op('STOPPED', clock));
  await run(2000);
  const afterAuto = robot.stops;
  last().say(op('RUNNING', clock, 'Drive'));
  await run(20_000);
  assert.equal(robot.stops, afterAuto, 'a newer run is left alone');
  await run(110_000);
  between(robot.stops - afterAuto, 2, 6, 'STOPs after 0:00');
  last().say(op('STOPPED', clock));
  last().say(op('RUNNING', clock + 1, 'Drive'));
  const end = robot.stops;
  await run(5000);
  assert.equal(robot.stops, end);
});

/** A match with a run and no connection from `cutMs` to `backMs` after its start.  Returns the run and the match's notes. */
async function matchWithGap(name, cutMs, backMs, { startMs = 0, during = async () => {}, state } = {}) {
  connect();
  last().say(LIST);
  const notes = [];
  M.onPracticeClockEvent((e) => e.type === 'note' && !e.code.startsWith('transition') && notes.push(e.label));
  if (!startMs) last().say(op('RUNNING', clock, name));
  let ts = clock;
  assert.equal(M.startPracticeMatch(), true);
  const start = clock;
  if (startMs) {
    await run(startMs);
    ts = clock;
    last().say(op('RUNNING', ts, name));
  }
  await run(start + cutMs - clock);
  last().readyState = 3;
  last().onclose?.({});
  assert.notEqual(st().status, 'connected');
  await during();
  await run(start + backMs - clock);
  assert.notEqual(st().status, 'connected');
  last().open();
  last().say(LIST);
  await run(200); // the robot reports its OpMode a moment after the connection is up
  last().say(state ? state(clock) : op('RUNNING', ts, name));
  return { ts, notes, start };
}
const AUTO_LOST = `No connection when AUTO ended: Left auto may still be running. Kinetic sends STOP once it is connected again`;

test('a practice match with no connection when AUTO ends: that run gets its STOP after the reconnect, and the page says so', async () => {
  for (const back of [31_500, 37_500]) {
    sockets.length = 0;
    robot = newRobot();
    const r = await matchWithGap('Left auto', 28_500, back);
    await run(500);
    assert.deepEqual(stopRuns(), [{ name: 'Left auto', ts: r.ts }], `back at ${back}`);
    assert.deepEqual(r.notes, [AUTO_LOST, 'Kinetic sent STOP: Left auto was still running when the connection came back']);
    last().say(op('STOPPED', clock));
    await run(5000);
    assert.equal(stopRuns().length, 1);
    M.resetPracticeClock();
    st().disconnect();
  }
});

test('a practice match with no connection at 0:00: the TeleOp seen last gets its STOP within a minute, not later', async () => {
  const r = await matchWithGap('Drive', 156_500, 165_500, { startMs: 38_000 });
  await run(500);
  assert.deepEqual(stopRuns(), [{ name: 'Drive', ts: r.ts }]);
  assert.deepEqual(r.notes, [
    'No connection at 0:00: Drive may still be running. Kinetic sends STOP if it connects again within 60 s',
    'Kinetic sent STOP: Drive was still running when the connection came back',
  ]);
  M.resetPracticeClock();
  st().disconnect();
  sockets.length = 0;
  const late = await matchWithGap('Drive', 156_500, 219_000, { startMs: 38_000 });
  await run(5000);
  assert.deepEqual(stopRuns(), []);
  assert.equal(late.notes[1], 'No STOP sent: the connection came back more than 60 s after 0:00, and Drive is still running');
});

test('an owed STOP never reaches a run started later, a run that ended, or a robot after the match was aborted or cleared', async () => {
  const ended = 'No STOP sent: that run of Drive had ended when the connection came back';
  const cases = {
    'a new run of the same OpMode': [{ state: (t) => op('RUNNING', t - 1000, 'Drive') }, ended],
    'the run ended': [{ state: (t) => op('STOPPED', t - 1000) }, ended],
    cleared: [{ during: async () => (await run(3000), M.resetPracticeClock()) }],
    'a new match': [{ during: async () => (await run(3000), assert.equal(M.startPracticeMatch(), true)) }],
  };
  for (const [what, [opts, note]] of Object.entries(cases)) {
    sockets.length = 0;
    const r = await matchWithGap('Drive', 156_500, 165_500, { startMs: 38_000, ...opts });
    await run(10_000);
    assert.deepEqual(stopRuns(), [], what);
    assert.equal(r.notes[1], note, what);
    M.abortPracticeMatch();
    M.resetPracticeClock();
    st().disconnect();
  }
  // Aborted with the STOP of AUTO still owed.  The Autonomous reaches its own 30 s later, as without a match.
  sockets.length = 0;
  const aborted = await matchWithGap('Left auto', 28_500, 37_500, { startMs: 20_000, during: async () => (await run(3000), M.abortPracticeMatch()) });
  await run(5000);
  assert.deepEqual(stopRuns(), []);
  assert.deepEqual(aborted.notes, [AUTO_LOST, 'No STOP sent: the match was aborted without a connection, and Left auto may still be running']);
  M.resetPracticeClock();
  st().disconnect();
  // Aborted before 0:00.
  sockets.length = 0;
  await matchWithGap('Drive', 100_000, 165_500, { startMs: 38_000, during: async () => (await run(3000), M.abortPracticeMatch()) });
  await run(5000);
  assert.deepEqual(stopRuns(), []);
});

/** A match whose link goes silent (still "connected") at `cutMs`, so the STOP goes into the dead link; it is back at `backMs`. */
async function matchIntoDeadLink(name, cutMs, backMs, { startMs, during = async () => {}, state } = {}) {
  sockets.length = 0;
  robot = newRobot();
  connect();
  last().say(LIST);
  const notes = [];
  M.onPracticeClockEvent((e) => e.type === 'note' && !e.code.startsWith('transition') && e.code !== 'afterEnd' && notes.push(e.label));
  assert.equal(M.startPracticeMatch(), true);
  const start = clock;
  await run(startMs);
  const ts = clock;
  last().say(op('RUNNING', ts, name));
  await run(start + cutMs - clock);
  robot.freeze();
  await run(12_000);
  assert.ok(stopRuns().length >= 1, 'sent into the dead link');
  assert.notEqual(st().status, 'connected');
  await during();
  await run(start + backMs - clock);
  robot.frozen = false;
  for (const s of sockets) s.held.length = 0; // the laptop gave up on what was in the old link
  last().open();
  last().say(LIST);
  await run(200);
  last().say(state ? state(clock) : op('RUNNING', ts, name));
  await run(5000);
  const stops = robot.stops;
  M.abortPracticeMatch();
  M.resetPracticeClock();
  st().disconnect();
  return { stops, notes };
}

test('a STOP sent into a link that just died has the same limits: a minute after 0:00, and no longer than its match', async () => {
  const sent = 'Kinetic sent STOP: Drive was running at 0:00';
  const lost = 'The robot did not confirm STOP: Drive may still be running. Kinetic sends it again while that run goes on, until 60 s after 0:00';
  const drive = (backMs, more) => matchIntoDeadLink('Drive', 155_000, backMs, { startMs: 38_000, ...more });
  const soon = await drive(190_000);
  assert.ok(soon.stops >= 1, 'back in time');
  assert.deepEqual(soon.notes, [sent, lost, 'Kinetic sent STOP: Drive was still running when the connection came back']);
  assert.deepEqual(await drive(240_000), { stops: 0, notes: [sent, lost, 'No other STOP sent: it is more than 60 s after 0:00, and Drive is still running'] });
  assert.deepEqual(await drive(190_000, { state: (t) => op('STOPPED', t - 1000) }), { stops: 0, notes: [sent, lost, 'No other STOP sent: that run of Drive has ended'] });
  assert.deepEqual(await drive(190_000, { during: async () => assert.equal(M.startPracticeMatch(), true) }), { stops: 0, notes: [sent, lost] }, 'a new match');
  const aborted = await matchIntoDeadLink('Left auto', 28_500, 45_000, { startMs: 24_000, during: async () => M.abortPracticeMatch() });
  assert.equal(aborted.stops, 0, 'aborted');
  assert.deepEqual(aborted.notes.slice(1), [
    'The robot did not confirm STOP: Left auto may still be running. Kinetic sends it again while that run goes on',
    'No other STOP sent: the match was aborted, and Left auto may still be running',
  ]);
});

test('no connection for the first time at 0:00, back within 5 s: a run that began after 0:00 is left alone', async () => {
  const seenBefore = (t) => op('RUNNING', t - 500, 'Drive');
  connect();
  last().say(LIST);
  assert.equal(M.startPracticeMatch(), true);
  await run(156_500);
  last().readyState = 3;
  last().onclose?.({});
  await run(4000);
  last().open();
  last().say(LIST);
  last().say(seenBefore(clock));
  await run(5000);
  assert.deepEqual(stopRuns(), []);
});

test('a laptop that slept across the end of a match sends the running TeleOp nothing', async () => {
  connect();
  last().say(LIST);
  assert.equal(M.startPracticeMatch(), true);
  await run(100_000);
  last().say(op('RUNNING', clock, 'Drive'));
  await run(1000);
  clock += 600_000;
  await run(5000);
  assert.deepEqual(stopRuns(), []);
  // The same with the connection gone on waking, and back later.
  M.resetPracticeClock();
  assert.equal(M.startPracticeMatch(), true);
  await run(1000);
  const ts = st().opModeState.ts;
  last().readyState = 3;
  last().onclose?.({});
  clock += 600_000;
  await run(5000);
  last().open();
  last().say(LIST);
  last().say(op('RUNNING', ts, 'Drive'));
  await run(5000);
  assert.deepEqual(stopRuns(), []);
});

test('an Autonomous started just after AUTO ended gets the ordinary STOP at the end of its own 30 s, one from before AUTO does not get it early', async () => {
  connect();
  last().say(LIST);
  last().say(op('RUNNING', clock));
  await run(5000);
  assert.equal(M.startPracticeMatch(), true);
  await run(29_500);
  assert.deepEqual(stopRuns(), [], 'its own 30 s passed during AUTO: the match decides');
  await run(600);
  assert.equal(stopRuns().length, 1);
  last().say(op('STOPPED', clock));
  await run(200);
  const ts = clock;
  last().say(op('RUNNING', ts));
  await run(29_800);
  assert.equal(stopRuns().length, 1);
  await run(500);
  assert.deepEqual(stopRuns()[1], { name: AUTO, ts });
});

// ------------------------------------------------------------------------------------------------ whose STOP it is

const stopRuns = () => sockets.flatMap((s) => s.sent).filter((x) => x.m.t === 'opmode' && x.m.action === 'stop').map((x) => x.m.run ?? null);

test('a STOP nobody pressed names its run; one from Esc or a STOP button never does', async () => {
  connect();
  last().say(LIST);
  const ts = clock;
  last().say(op('RUNNING', ts));
  await run(1000);
  esc();
  void M.sendStop();
  assert.deepEqual(stopRuns(), [null, null]);
  await run(32_000);
  assert.deepEqual(stopRuns()[2], { name: AUTO, ts }, 'the end of Autonomous');
  last().say(op('STOPPED', clock));

  sockets.length = 0;
  st().connect(HOST, 5810);
  last().open();
  last().say(LIST);
  const ts2 = clock;
  last().say(op('RUNNING', ts2));
  assert.equal(M.startPracticeMatch(), true);
  await run(31_000);
  assert.deepEqual(stopRuns()[0], { name: AUTO, ts: ts2 }, 'a practice match');
});

test('an automatic STOP the robot ignored says which OpMode goes on, and raises no alarm', async () => {
  connect();
  last().say(LIST);
  robot.otherRun = 'Drive';
  last().say(op('RUNNING', clock));
  await run(30_500);
  last().say(op('RUNNING', clock, 'Drive'));
  await run(5000);
  const about = M.toasts.filter((t) => /automatic STOP/.test(t.text));
  assert.deepEqual(about.map((t) => t.text), [`Drive is active now, so the automatic STOP for ${AUTO} did not stop it.`]);
  assert.equal(about[0].timeoutMs >= 10_000, true, 'long enough to read');
  assert.deepEqual(said(), []);
  assert.equal(robot.stops, 1);
  esc();
  await run(100);
  assert.equal(stopRuns().at(-1), null, 'a person can still stop it');
});

// ------------------------------------------------------------------------------------------------ a minimized window

test('minimized, with a robot that sends nothing: the STOPs at the end of AUTO and of a practice match are on time', async () => {
  // The desktop app: the page's own intervals run once a minute, and the main process answers window.wait on time.
  globalThis.kineticNative = {
    invoke: (channel, ms) => (channel === 'window.wait' ? new Promise((r) => setTimeout(r, ms)) : Promise.reject(new Error(channel))),
    on: () => () => {},
  };
  try {
    const req = createRequire(import.meta.url);
    delete req.cache[req.resolve(bundle)];
    M = req(bundle);
    const every = globalThis.setInterval;
    globalThis.setInterval = (f, ms, ...rest) => every(f, Math.max(ms, 60_000), ...rest);
    for (const practice of [false, true]) {
      robot = newRobot();
      st().connect(HOST, 5810);
      await settle(); // it asks the main process for a USB cable first
      last().open();
      last().say(LIST);
      last().say(op('RUNNING', clock));
      if (practice) assert.equal(M.startPracticeMatch(), true);
      await run(29_500);
      assert.equal(robot.stops, 0);
      await run(3000);
      assert.equal(robot.stops >= 1, true, practice ? 'practice match' : 'auto-stop');
      M.abortPracticeMatch();
      st().disconnect();
      await run(3000);
    }
    globalThis.setInterval = every;
  } finally {
    delete globalThis.kineticNative;
  }
});

// ------------------------------------------------------------------------------------------------ when an INIT or START was sent

test('INIT, START, and STOP say when they were sent on the robot clock, also after a slow hello', async () => {
  const AHEAD = 500_000;
  st().connect(HOST, 5810);
  last().open(clock + AHEAD - 900); // the hello took 0.9 s
  const got = robot.got.bind(robot);
  robot.got = (sock, m) => (m.t === 'ping' ? sock.say({ t: 'pong', id: m.id, ts: clock + AHEAD }) : got(sock, m));
  await run(1500);
  for (const action of ['init', 'start', 'stop']) void st().opMode(action, 'Drive').catch(() => {});
  const [init, start, stop] = sent('opmode');
  between(init.sentTs, clock + AHEAD - 100, clock + AHEAD, 'INIT');
  assert.equal(start.sentTs, init.sentTs);
  assert.equal(stop.sentTs, init.sentTs);
});

test('an INIT before the robot clock is known carries no time', () => {
  st().connect(HOST, 5810);
  last().readyState = 1;
  last().onopen();
  void st().opMode('init', 'Drive').catch(() => {});
  assert.equal('sentTs' in sent('opmode')[0], false);
});

test('Device Tester commands, a test start, and values say when they were sent on the robot clock', async () => {
  const AHEAD = 500_000;
  st().connect(HOST, 5810);
  last().open(clock + AHEAD);
  st().send({ t: 'hwSet', name: 'lift', prop: 'power', value: 0.3 });
  void st().request({ t: 'testStart', test: 'VMAX', target: { kind: 'drive', group: 'g' }, params: {} }).catch(() => {});
  between(sent('hwSet')[0].sentTs, clock + AHEAD - 100, clock + AHEAD, 'hwSet');
  between(sent('testStart')[0].sentTs, clock + AHEAD - 100, clock + AHEAD, 'testStart');
  for (const m of [{ t: 'set', name: 'Arm/setpoint', value: 1 }, { t: 'tune', id: 'Arm.target', value: 90 }, { t: 'tuneRevert' }, { t: 'testApply', target: { id: 'kP' }, value: 1 }, { t: 'testRebuild', factory: 'f' }, { t: 'testStop' }]) {
    st().send(m);
    between(sent(m.t)[0].sentTs, clock + AHEAD - 100, clock + AHEAD, m.t);
  }
});

test('a value without an answer says so after 2.5 s, with what to do', async () => {
  connect();
  robot.got = () => {};
  const said = st().setTopic('Shooter/TargetTps', 0).catch((e) => e.message);
  await run(2400);
  assert.equal(await Promise.race([said, Promise.resolve('waiting')]), 'waiting');
  await run(200);
  assert.equal(await said, 'The robot did not confirm this value, so it may or may not have arrived. To stop the robot, press STOP on the Driver Station.');
});

test('a Device Tester command before the robot clock is known carries no time', () => {
  st().connect(HOST, 5810);
  last().readyState = 1;
  last().onopen();
  st().send({ t: 'hwSet', name: 'lift', prop: 'power', value: 0.3 });
  assert.equal('sentTs' in sent('hwSet')[0], false);
});

// ------------------------------------------------------------------------------------------------ an INIT or START in the dead link

const sent = (t) => last().sent.map((x) => x.m).filter((m) => m.t === t);

/** Presses `action` half a second after the robot froze: Kinetic does not know yet, so it is sent, and waits in the link. */
async function pressInDeadLink(action = 'start') {
  connect();
  await run(3000);
  robot.freeze();
  await run(500);
  void st().opMode(action, 'Drive').catch(() => {});
}

for (const [what, ms] of [['a link that comes back', 4000], ['a link that Kinetic gave up and closed', 9000]]) {
  for (const action of ['init', 'start']) {
    test(`${what}: a STOP follows an unanswered ${action.toUpperCase()} that arrives late`, async () => {
      await pressInDeadLink(action);
      await run(ms);
      assert.deepEqual(robot.order, []);
      assert.deepEqual(stopRuns(), [{ name: 'Drive' }], 'it ends only that OpMode');
      robot.thaw();
      assert.deepEqual(robot.order, [action, 'stop']);
      assert.equal(M.toasts.filter((t) => t.title === 'STOP not confirmed').length, 1, 'and Kinetic says so');
    });
  }
}

const paused = () => M.toasts.filter((t) => /paused/.test(t.text));

test('the page says why an INIT or START ended at once after a pause, on the same link and after a reconnect', async () => {
  for (const action of ['init', 'start']) {
    await pressInDeadLink(action);
    await run(4000);
    assert.deepEqual(paused(), [], 'not before the STOP worked');
    robot.thaw();
    await settle();
    assert.deepEqual(paused().map((t) => t.text), [`The connection paused after ${action.toUpperCase()}, so Kinetic sent STOP too. Press INIT again.`]);
    assert.equal(paused()[0].timeoutMs >= 10_000, true, 'long enough to read');
    st().disconnect();
    M.toasts.length = 0;
    robot = newRobot();
  }

  await pressInDeadLink();
  await run(9000);
  await back(op('RUNNING', clock, 'Drive'));
  assert.deepEqual(paused(), [], 'the STOP is on its way');
  await run(500);
  last().say(op('STOPPED', clock));
  await settle();
  assert.equal(paused().length, 1);
  last().say(op('RUNNING', clock, 'Drive'));
  last().say(op('STOPPED', clock));
  assert.equal(paused().length, 1, 'once');
});

test('no pause message when the robot refused the late START itself, ignored the STOP, or after Disconnect', async () => {
  const got = robot.got.bind(robot);
  robot.got = (sock, m) => {
    if (m.action === 'start') sock.say({ t: 'result', re: m.req, ok: false, error: 'START arrived 4.0 s late, so the robot ignored it. Press INIT again.' });
    else got(sock, m);
  };
  await pressInDeadLink();
  await run(4000);
  robot.thaw();
  await run(200);
  assert.deepEqual(paused(), []);
  st().disconnect();

  robot = newRobot();
  robot.otherRun = 'Left auto';
  await pressInDeadLink();
  await run(4000);
  robot.thaw();
  await run(200);
  assert.deepEqual(paused(), []);
  st().disconnect();

  robot = newRobot();
  await pressInDeadLink();
  await run(4000);
  st().disconnect();
  robot.thaw();
  st().connect(HOST, 5810);
  last().open();
  last().say(op('STOPPED', clock));
  await run(200);
  assert.deepEqual(paused(), []);
});

test('Disconnect, another address, or competition mode right after a START that got no answer: the STOP goes out before the link closes', async () => {
  for (const leave of [() => st().disconnect(), () => st().connect('other.test', 5810), () => st().setCompetitionLocal(true)]) {
    robot = newRobot();
    await pressInDeadLink();
    await run(500);
    leave();
    robot.thaw();
    assert.deepEqual(robot.order, ['start', 'stop']);
    st().setCompetitionLocal(false);
    st().disconnect();
  }
});

test('an answered START is left alone when the link goes silent later, and after a STOP by hand there is no second one', async () => {
  connect();
  await run(1000);
  void st().opMode('start', 'Drive');
  await run(100);
  last().say({ t: 'result', re: sent('opmode').at(-1).req, ok: true });
  await run(100);
  robot.freeze();
  await run(9000);
  robot.thaw();
  assert.deepEqual(robot.order, ['start']);

  robot = newRobot();
  await pressInDeadLink();
  await run(200);
  void st().opMode('stop').catch(() => {});
  await run(4000);
  robot.thaw();
  assert.deepEqual(robot.order, ['start', 'stop']);
});
