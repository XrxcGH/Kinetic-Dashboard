// The laptop link wiring (DIAGNOSTICS plan T8): the robot store feeds robot/linkStats.ts from its own ping interval,
// pong, socket open and close, and values handlers; each round trip goes into robot/history.ts under $link/latencyMs
// without moving latestTime(); the recorder writes one {"lt", "app": {"latencyMs"}} line per pong; and the health watcher
// (robot/diagWatch.ts) marks the recording with `diag` marks for a latched fault and for the link lost and back.  The
// recording then reads back with the latency series and the marks.  The store, recorder, and watcher are bundled with
// esbuild into a fresh OS temp folder and run against a fake WebSocket and a hand-driven clock and interval; nothing is
// written inside the repository.  Generic fixtures, no team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { parseRecording, extractSeries, summarize } from '../../src/pages/logs/recording.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// ---- a hand-driven clock and interval timers (the store's ping, the recorder's flush, the watcher's look)
let clock = 10_000;
const intervals = new Map();
let nextInterval = 1;
function runIntervals(ms) {
  for (const it of Array.from(intervals.values())) if (it.ms === ms) it.fn();
}

function installStandIns() {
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
  globalThis.localStorage ??= {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.requestAnimationFrame ??= (fn) => setTimeout(() => fn(clock), 0);
  globalThis.cancelAnimationFrame ??= (h) => clearTimeout(h);
  globalThis.setInterval = (fn, ms) => {
    const id = nextInterval++;
    intervals.set(id, { fn, ms });
    return id;
  };
  globalThis.clearInterval = (id) => intervals.delete(id);
  const realTimeout = setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => {
    const t = realTimeout(fn, ms, ...a);
    t.unref?.();
    return t;
  };
  Object.defineProperty(performance, 'now', { value: () => clock, configurable: true, writable: true });
}

/** A WebSocket stand-in: records what the app sends; the test opens it and delivers robot messages. */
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
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
  of(t) {
    return this.sent.filter((m) => m.t === t);
  }
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-link-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `import ${src('src/robot/diagWatch.ts')};`,
        `export { useRobot, linkStats } from ${src('src/robot/store.ts')};`,
        `export { startRecording, stopRecording, useRecorder } from ${src('src/robot/recorder.ts')};`,
        `export { useDiagFaults } from ${src('src/robot/diagFaults.ts')};`,
        `export { getSeries, latestTime } from ${src('src/robot/history.ts')};`,
        `export { faultMark, linkMark } from ${src('src/robot/diagWatch.ts')};`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'link.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        // The toast store is React UI: a recorder stands in for it.
        name: 'toast-recorder',
        setup(b) {
          b.onResolve({ filter: /components[\\/]toast(\.tsx)?$/ }, () => ({ path: 'toast', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: 'export const toasts = []; export function notify(text, kind) { toasts.push({ text, kind }); return toasts.length; } export function notifyError() {}',
            loader: 'js',
          }));
        },
      },
    ],
  });
  installStandIns();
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

const HELLO = {
  t: 'hello',
  protocol: 1,
  server: 'kinetic-robot/test',
  ts: 500_000,
  robot: { name: 'Link robot', sim: true },
  build: null,
  cameras: [],
  features: { opmodeControl: true, gamepad: true, hwMonitor: true, source: false, tunables: true },
};

function connect() {
  const st = M.useRobot.getState();
  st.setCompetitionLocal(false);
  st.connect('127.0.0.1', 8099);
  const sock = FakeSocket.all[FakeSocket.all.length - 1];
  sock.open();
  sock.deliver({ ...HELLO, protocol: M.useRobot.getState().hello?.protocol ?? HELLO.protocol, ts: 500_000 + (clock - 10_000) });
  return sock;
}

/** One ping from the store's own 1 s interval, answered after `ms` (or not, with ms = null). */
function pingPong(sock, ms) {
  runIntervals(1000);
  const ping = sock.of('ping').at(-1);
  assert.ok(ping, 'the store pinged');
  if (ms == null) return ping;
  clock += ms;
  sock.deliver({ t: 'pong', id: ping.id });
  return ping;
}

test('a recording that starts in a hidden window, which draws no frames, has the newest values', async () => {
  const raf = globalThis.requestAnimationFrame;
  let frames = 0;
  globalThis.requestAnimationFrame = () => ++frames;
  try {
    const sock = connect();
    sock.deliver({ t: 'values', ts: 500_010, v: { 'Lift/height': 1 } });
    await M.startRecording('hidden');
    assert.equal(M.useRobot.getState().values['Lift/height'], 1);
    sock.deliver({ t: 'values', ts: 500_020, v: { 'Lift/height': 2 } });
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(M.useRobot.getState().values['Lift/height'], 2, 'the values also arrive without a frame');
    assert.equal(frames, 1, 'the frames do not pile up');
    await M.stopRecording();
    const text = M.useRecorder.getState().memory[0].text;
    assert.match(text.split('\n').find((l) => l.includes('"t":"values"')), /"Lift\/height":1/);
  } finally {
    globalThis.requestAnimationFrame = raf;
    M.useRecorder.setState({ memory: [] });
    M.useRobot.getState().disconnect();
  }
});

test('a recording that starts long after the connection has the robot wall clock of its own start', async () => {
  const wallAtStart = async () => {
    await M.startRecording('clock');
    await M.stopRecording();
    const { memory } = M.useRecorder.getState();
    return JSON.parse(memory[memory.length - 1].text.split('\n')[0]).m.robot.wallMs;
  };
  try {
    const sock = connect();
    const ts = 500_000 + (clock - 10_000);
    sock.deliver({ ...HELLO, ts, robot: { ...HELLO.robot, wallMs: 1_000_000 } });
    clock += 60_000;
    assert.equal(await wallAtStart(), 1_060_000);
    M.useRecorder.setState({ memory: [] });
    // the Driver Station sets the robot clock: no new hello
    sock.deliver({ t: 'clock', ts: ts + 60_000, wallMs: 1_091_000 });
    clock += 5000;
    assert.equal(await wallAtStart(), 1_096_000);
  } finally {
    M.useRecorder.setState({ memory: [] });
    M.useRobot.getState().disconnect();
  }
});

test('diag mark helpers: words and data', () => {
  const f = { id: 'brownout:Control Hub:1', kind: 'brownout', at: 1, what: 'Control Hub', value: 8.7, message: 'Check the battery, then press Clear.' };
  assert.deepEqual(M.faultMark(f).label, 'Possible brownout: Control Hub');
  assert.equal(M.faultMark(f).kind, 'diag');
  assert.equal(M.faultMark({ ...f, kind: 'testFault', what: '' }).label, 'Test stopped');
  assert.equal(M.linkMark({ type: 'lost', at: { mono: 0, wall: 5, robot: 1 } }).label, 'Link lost');
  assert.equal(M.linkMark({ type: 'back', at: { mono: 0, wall: 5, robot: 1 }, downMs: 3240 }).label, 'Link back after 3.2 s');
  assert.equal(M.linkMark({ type: 'back', at: { mono: 0, wall: 5, robot: 1 }, downMs: 42_400 }).label, 'Link back after 42 s');
});

test('a recording with a missed pong, a fault, and a lost link keeps the latency series and the marks', async () => {
  const sock = connect();
  assert.equal(M.linkStats.isUp(), true, 'the socket opening counts as connected');
  sock.deliver({ t: 'values', ts: 500_000 + (clock - 10_000), v: { 'Robot/Battery': 12.6 } });
  const edge = M.latestTime();
  assert.ok(edge > 0);

  await M.startRecording('link-test');
  pingPong(sock, 7);
  assert.equal(M.linkStats.latest().ms, 7);
  const hist = M.getSeries('$link/latencyMs');
  assert.deepEqual(hist.v, [7]);
  assert.equal(M.latestTime(), edge, 'the laptop series never moves the graphs’ right edge');

  // values messages are counted; replayed ones are not (below)
  for (let i = 0; i < 10; i++) sock.deliver({ t: 'values', ts: 500_000 + (clock - 10_000), v: { 'Robot/Battery': 12.5 } });

  // a ping that is never answered: the next ping, 2.5 s later, counts it missed
  clock += 1000;
  pingPong(sock, null);
  clock += 2500;
  pingPong(sock, 5);
  assert.equal(M.linkStats.missedPongs().length, 1);

  // a fault latched while recording
  M.useDiagFaults.getState().latch({ kind: 'brownout', what: 'Control Hub', value: 8.7, message: 'Check the battery, then press Clear.' });

  // the link drops on its own, then the app reconnects
  clock += 400;
  sock.drop();
  assert.equal(M.useRobot.getState().status, 'reconnecting');
  assert.equal(M.linkStats.outages().length, 1);
  clock += 3000;
  const sock2 = connect();
  assert.equal(M.linkStats.outages()[0].back.mono - M.linkStats.outages()[0].lost.mono, 3000);
  clock += 100;
  pingPong(sock2, 9);

  await M.stopRecording();
  const text = M.useRecorder.getState().memory[0].text;
  const rec = parseRecording('link-test.jsonl', text);
  assert.equal(rec.badLines, 0);
  assert.deepEqual(rec.appSeries.map((a) => a.name), ['$link/latencyMs']);
  assert.deepEqual(rec.appSeries[0].v, [7, 5, 9], 'one app line per answered ping');
  assert.deepEqual(
    rec.marks.map((m) => m.label),
    ['Possible brownout: Control Hub', 'Link lost', 'Link back after 3.0 s'],
  );
  assert.ok(rec.marks.every((m) => m.kind === 'diag'));
  assert.equal(rec.marks[1].data.event, 'linkLost');
  assert.equal(rec.marks[2].data.downMs, 3000);
  // the viewer can list and plot the series
  const sum = summarize(rec);
  assert.equal(sum.topics.at(-1).label, 'Laptop link (ms)');
  assert.deepEqual(extractSeries(rec, ['$link/latencyMs']).columns[0], [7, 5, 9]);
  // the app lines are not messages: every message line still has m.t
  for (const l of text.trim().split('\n')) {
    const o = JSON.parse(l);
    assert.ok('m' in o || 'app' in o || 'mark' in o);
  }
});

test('a robot that restarts its clock: the link record and the latency series move onto the new clock', () => {
  const sock = connect();
  sock.deliver({ t: 'values', ts: 500_000 + (clock - 10_000), v: { 'Robot/Battery': 12.6 } });
  pingPong(sock, 6);
  const before = M.getSeries('$link/latencyMs').t.at(-1);
  clock += 500;
  sock.drop();
  const lostBefore = M.linkStats.outages().at(-1).lost.robot;
  clock += 4000;
  // the robot app restarted: its clock starts near zero
  const st = M.useRobot.getState();
  st.connect('127.0.0.1', 8099);
  const sock2 = FakeSocket.all[FakeSocket.all.length - 1];
  sock2.open();
  sock2.deliver({ ...HELLO, ts: 3000 });
  const out = M.linkStats.outages().at(-1);
  const dt = out.lost.robot - lostBefore;
  assert.ok(dt < -400, `moved back by about the old uptime (${dt})`);
  assert.ok(out.back.robot > out.lost.robot && out.back.robot <= 3.001, 'the restored link sits just before the new clock’s now');
  assert.ok(Math.abs(M.getSeries('$link/latencyMs').t.at(-1) - (before + dt)) < 1e-6, 'the latency series moved by the same amount');
  sock2.deliver({ t: 'values', ts: 3100, v: { 'Robot/Battery': 12.5 } });
  assert.ok(Math.abs(M.latestTime() - 3.1) < 1e-9, 'the graphs’ right edge follows the new clock');
});

test('the app closing the link is not a lost link; replay feeds nothing into the link record', () => {
  connect();
  const before = M.linkStats.outages().length;
  M.useRobot.getState().disconnect();
  assert.equal(M.linkStats.outages().length, before);
  assert.equal(M.linkStats.isUp(), false);
  const v = M.linkStats.version();
  M.useRobot.getState().startReplay('r', [
    { lt: 0, m: { ...HELLO } },
    { lt: 10, m: { t: 'values', ts: 1, v: { 'Robot/Battery': 12 } } },
    { lt: 20, m: { t: 'pong', id: 1 } },
  ]);
  assert.equal(M.linkStats.version(), v);
  assert.equal(M.linkStats.summary(clock).valuesPerSec, null);
  M.useRobot.getState().exitReplay();
});
