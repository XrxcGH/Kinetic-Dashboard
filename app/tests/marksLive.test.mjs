// Tuning and robot marks. Part 1: the pure mark makers in
// src/robot/events.ts (gain labels "kP 0.010 → 0.020", test start and end marks from the session's state changes, and
// Kinetic.mark log messages read as live `robot` marks without repeats). Part 2: the wiring, bundled with esbuild into a
// fresh OS temp folder: robot/testSession.ts writes `gain` marks for accepted testApply changes and `test` marks at test
// start and end through recorder.addMark (into the recording file) and into the live tuning source, and
// dashboard/robotEvents.ts adds Kinetic.mark messages to the live robot source only (the recording keeps the log line,
// which the reader turns into a mark). Nothing is written inside the repository; fixtures are generic (no team's names).
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
  ROBOT_LIVE_MARK_SOURCE, TUNING_MARK_SOURCE, addRobotLogMarks, createMarkSource, robotLogMark,
} from '../src/robot/events.ts';
import { gainChangeText, gainMark, gainNameOf, isGainChange } from '../src/robot/gainMarks.ts';
import { testMark, testMarksBetween, testWords } from '../src/robot/testMarks.ts';
import { parseRecording } from '../src/pages/logs/recording.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ------------------------------------------------------------------------------------------------ part 1: pure

test('gain text: both values with the same decimals, enough to tell them apart', () => {
  assert.equal(gainChangeText(0.01, 0.02), '0.010 → 0.020');
  assert.equal(gainChangeText(1.5, 2), '1.5 → 2.0');
  assert.equal(gainChangeText(0.0012, 0.0013), '0.0012 → 0.0013');
  assert.equal(gainChangeText(0.01, 0.0105), '0.0100 → 0.0105');
  assert.equal(gainChangeText(12, 15), '12 → 15');
  assert.equal(gainChangeText(1250, 1300), '1250 → 1300');
  assert.equal(gainChangeText(0, 0.5), '0.00 → 0.50');
  assert.equal(gainChangeText(-0.2, 0.2), '-0.20 → 0.20');
  assert.equal(gainChangeText('0.1', '0.2'), '0.10 → 0.20');
  assert.equal(gainChangeText(undefined, 0.02), '→ 0.020');
  assert.equal(gainChangeText(null, 3), '→ 3.0');
  assert.equal(gainChangeText(0.3, 0.3), '0.30 → 0.30');
});

test('gain mark: kind gain, the spec label, and the values in data', () => {
  const m = gainMark('kP', 0.01, 0.02, { path: 'Lift/kP' });
  assert.equal(m.kind, 'gain');
  assert.equal(m.label, 'kP 0.010 → 0.020');
  assert.deepEqual(m.data, { path: 'Lift/kP', name: 'kP', before: 0.01, after: 0.02 });
  assert.equal(gainMark('kV', undefined, 0.004).label, 'kV → 0.0040');
  assert.equal('before' in gainMark('kV', undefined, 0.004).data, false);
});

test('gain change: a value sent again unchanged is not a change', () => {
  assert.equal(isGainChange(0.01, 0.02), true);
  assert.equal(isGainChange(0.01, 0.01), false);
  assert.equal(isGainChange('0.5', 0.5), false);
  assert.equal(isGainChange(undefined, 0.5), true);
  assert.equal(isGainChange(null, null), false);
  assert.equal(isGainChange(true, false), true);
});

test('live source ids: one for tuning marks, one for robot marks, apart from the practice clock', () => {
  assert.equal(TUNING_MARK_SOURCE, 'mechanism-tuning');
  assert.equal(ROBOT_LIVE_MARK_SOURCE, 'robot-marks');
  assert.notEqual(TUNING_MARK_SOURCE, 'practice-clock');
});

test('gain name: the last part of the target path', () => {
  assert.equal(gainNameOf({ id: 'Lift/kP', path: 'Lift/kP' }), 'kP');
  assert.equal(gainNameOf({ id: 'followerConstants.xVelocity', path: 'followerConstants.xVelocity' }), 'xVelocity');
  assert.equal(gainNameOf({ id: 'kS' }), 'kS');
  assert.equal(gainNameOf({ id: 'Arm/kG (kCos)', path: 'Arm/kG (kCos)' }), 'kG (kCos)');
});

const idle = { phase: 'idle', test: null, target: null, startedAt: null, stopReason: null, error: null, fault: null };
const lift = { kind: 'mechanism', group: 'Lift' };
const starting = { ...idle, phase: 'starting', test: 'step', target: lift, startedAt: 1000 };

test('test marks: a start mark at startedAt when a start command goes out', () => {
  const marks = testMarksBetween(idle, starting, 1003);
  assert.equal(marks.length, 1);
  assert.equal(marks[0].kind, 'test');
  assert.equal(marks[0].label, 'Test start: Lift step');
  assert.equal(marks[0].lt, 1000);
  assert.deepEqual(marks[0].data, { event: 'start', test: 'step', kind: 'mechanism', group: 'Lift' });
  // the same run moving on is not a new start
  assert.deepEqual(testMarksBetween(starting, { ...starting, phase: 'running' }, 1100), []);
  assert.deepEqual(testMarksBetween({ ...starting, phase: 'running' }, { ...starting, phase: 'stopping' }, 1200), []);
});

test('test marks: an end mark with the outcome and reason when the run ends', () => {
  const running = { ...starting, phase: 'running' };
  const done = testMarksBetween(running, { ...running, phase: 'done' }, 2000);
  assert.deepEqual(done.map((m) => [m.label, m.lt]), [['Test done: Lift step', 2000]]);
  assert.equal(done[0].data.event, 'done');

  const stopped = testMarksBetween({ ...running, phase: 'stopping' }, { ...running, phase: 'stopped', stopReason: 'Stopped from Kinetic.' }, 2100);
  assert.equal(stopped[0].label, 'Test stopped: Lift step');
  assert.equal(stopped[0].data.reason, 'Stopped from Kinetic.');

  const fault = testMarksBetween(running, { ...running, phase: 'fault', fault: { message: 'Current limit tripped.' } }, 2200);
  assert.equal(fault[0].label, 'Test fault: Lift step');
  assert.equal(fault[0].data.reason, 'Current limit tripped.');

  const refused = testMarksBetween(starting, { ...idle, phase: 'idle', error: 'INIT the tuning OpMode first.' }, 1050);
  assert.equal(refused[0].label, 'Test refused: Lift step');
  assert.equal(refused[0].data.reason, 'INIT the tuning OpMode first.');

  // finished -> idle (reset) and idle -> idle write nothing
  assert.deepEqual(testMarksBetween({ ...running, phase: 'done' }, idle, 3000), []);
  assert.deepEqual(testMarksBetween(idle, idle, 3000), []);
});

test('test marks: a drive target without a group, and a label with no test name', () => {
  const m = testMarksBetween(idle, { ...idle, phase: 'starting', test: 'forwardPush', target: { kind: 'drive' }, startedAt: 5 }, 6);
  assert.equal(m[0].label, 'Test start: forwardPush');
  assert.equal(testMark('done', { test: null, target: null }).label, 'Test done');
});

test('test marks: test ids read in plain words, and a drive test shows its name, not its profile id', () => {
  assert.equal(testWords('SETPOINT_RUN'), 'setpoint run');
  assert.equal(testWords('step'), 'step');
  const mech = { kind: 'mechanism', group: 'Lift' };
  assert.equal(testMark('start', { test: 'SETPOINT_RUN', target: mech }).label, 'Test start: Lift setpoint run');
  assert.equal(testMark('done', { test: 'MAX_SPEED', target: { kind: 'mechanism', group: 'Flywheel' } }).label, 'Test done: Flywheel max speed');
  const drive = { kind: 'drive', group: 'profileA' };
  const names = (test, target) => (target?.kind === 'drive' && test === 'PUSH_FORWARD' ? 'Forward push' : undefined);
  const m = testMarksBetween(idle, { ...idle, phase: 'starting', test: 'PUSH_FORWARD', target: drive, startedAt: 7 }, 8, names);
  assert.equal(m[0].label, 'Test start: Forward push');
  assert.equal(m[0].data.group, 'profileA');
  // without a name, a drive id still reads in words and the profile id stays out of the label
  assert.equal(testMark('stopped', { test: 'RAMP_FORWARD', target: drive }).label, 'Test stopped: ramp forward');
});

test('robot marks: only log source "mark" counts', () => {
  assert.deepEqual(robotLogMark({ src: 'mark', msg: 'Piece in' }), { kind: 'robot', label: 'Piece in' });
  assert.equal(robotLogMark({ src: 'notify', msg: 'x' }), null);
  assert.equal(robotLogMark({ src: 'robot', msg: 'Piece in' }), null);
  assert.equal(robotLogMark({ src: 'mark', msg: 3 }), null);
});

test('robot marks: placed at their robot time on the local clock, and a repeated backlog is skipped', () => {
  const src = createMarkSource('robot-marks-test');
  const logs = [
    { t: 'log', ts: 9000, level: 'info', src: 'mark', msg: 'Piece in' },
    { t: 'log', ts: 9200, level: 'info', src: 'robot', msg: 'not a mark' },
    { t: 'log', ts: 9500, level: 'info', src: 'mark', msg: 'Shoot' },
  ];
  // robot now 10 000 ms, local now 50 000 ms: a mark sent 1 s ago is at local 49 000
  assert.equal(addRobotLogMarks(logs, 10000, 50000, src), 2);
  assert.deepEqual(src.getMarks().map((m) => [m.kind, m.label, m.lt]), [['robot', 'Piece in', 49000], ['robot', 'Shoot', 49500]]);
  // the connect backlog after a reconnect sends the same lines again
  assert.equal(addRobotLogMarks(logs, 10400, 50400, src), 0);
  assert.equal(src.getMarks().length, 2);
  // the same label at another time is a new mark; no robot clock yet places it now
  assert.equal(addRobotLogMarks([{ t: 'log', ts: 9900, level: 'info', src: 'mark', msg: 'Piece in' }], 0, 60000, src), 1);
  assert.equal(src.getMarks()[2].lt, 60000);
  // a time in the future of the local clock is clamped to now
  assert.equal(addRobotLogMarks([{ t: 'log', ts: 20000, level: 'info', src: 'mark', msg: 'Late' }], 10000, 70000, src), 1);
  assert.equal(src.getMarks()[3].lt, 70000);
});

// ------------------------------------------------------------------------------------------------ part 2: the wiring

let tmp;
let bundle;

const STUBS = {
  toast: 'export const toasts = []; export function notify(text, kind) { toasts.push({ text, kind }); return toasts.length; } export function notifyError() {}',
  layoutStore: [
    "const state = { layout: { tabs: [] }, autoSwitch: false, autoSwitchPausedKey: null, loaded: false, name: '', activeTabId: null };",
    'export const useLayout = { getState: () => state, setState: (p) => Object.assign(state, p), subscribe: () => () => {} };',
    'export function selectTab() {}',
  ].join('\n'),
  widgetFactory: 'export function scheduleLayoutAdaptation() {}',
};

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-marks-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  bundle = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { useRobot } from ${src('src/robot/store.ts')};`,
        `export { testSession, markGainChange } from ${src('src/robot/testSession.ts')};`,
        `export { startRecording, stopRecording, useRecorder } from ${src('src/robot/recorder.ts')};`,
        `export { liveMarks, robotMarkSource, tuningMarkSource } from ${src('src/robot/events.ts')};`,
        `export { startRobotEvents } from ${src('src/dashboard/robotEvents.ts')};`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'marks.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: bundle,
    loader: { '.css': 'empty', '.svg': 'empty', '.png': 'empty' },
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
          // The dashboard layout (tabs, default cards) is UI state this test does not exercise: inert stand-ins.
          b.onResolve({ filter: /[\\/]layoutStore$/ }, () => ({ path: 'layoutStore', namespace: 'stub' }));
          b.onResolve({ filter: /[\\/]widgetFactory$/ }, () => ({ path: 'widgetFactory', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: STUBS[a.path], loader: 'js' }));
        },
      },
    ],
  });
  const storage = new Map();
  globalThis.window ??= globalThis;
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.localStorage ??= {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
    key: (i) => [...storage.keys()][i] ?? null,
    get length() {
      return storage.size;
    },
  };
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

function load() {
  const req = createRequire(import.meta.url);
  delete req.cache[req.resolve(bundle)];
  return req(bundle);
}

/** A connected live robot that accepts mechanism tests; requests are answered ok and recorded. */
function connect(M) {
  const sent = [];
  M.useRobot.setState({
    status: 'connected',
    source: 'live',
    competitionLocal: false,
    hello: { t: 'hello', protocol: 1, server: 'kinetic-robot/test', ts: 0, robot: { name: 'Test robot' }, build: null, cameras: [], features: { tuning: ['mechanism'] } },
    send: (msg) => {
      sent.push(msg);
      return true;
    },
    request: async (msg) => {
      sent.push(msg);
      return { t: 'result', ok: true };
    },
  });
  return sent;
}

const target = { id: 'Lift/kP', path: 'Lift/kP', kind: 'topic', applies: 'immediate' };
const flush = () => new Promise((r) => setTimeout(r, 0));

test('wiring: test start and end and accepted gain changes become marks in the recording and on live graphs', async () => {
  const M = load();
  const sent = connect(M);
  await M.startRecording('marks-fixture');
  assert.equal(M.useRecorder.getState().recording, true);

  await M.testSession.start({ test: 'STEP', target: { kind: 'mechanism', group: 'Lift' }, params: {} });
  assert.ok(sent.some((m) => m.t === 'testStart'));

  const applied = M.testSession.apply(target, 0.02, 'mechanism');
  await flush();
  M.testSession.handleMessage({
    t: 'testResult',
    test: null,
    target: { kind: 'mechanism', group: 'Lift' },
    ok: true,
    apply: { target, before: 0.01, after: 0.02, readBack: 0.02, applies: 'immediate', error: null },
  });
  const r = await applied;
  assert.equal(r.after, 0.02);

  // the same value applied again (saved gains sent once more) writes no mark
  const again = M.testSession.apply(target, 0.02, 'mechanism');
  await flush();
  M.testSession.handleMessage({
    t: 'testResult',
    test: null,
    target: { kind: 'mechanism', group: 'Lift' },
    ok: true,
    apply: { target, before: 0.02, after: 0.02, readBack: 0.02, applies: 'immediate', error: null },
  });
  await again;

  // a refused change writes no mark
  const refused = M.testSession.apply({ ...target, id: 'Lift/kD', path: 'Lift/kD' }, -1, 'mechanism');
  await flush();
  M.testSession.handleMessage({
    t: 'testResult',
    test: null,
    target: { kind: 'mechanism', group: 'Lift' },
    ok: false,
    apply: { target: { ...target, id: 'Lift/kD', path: 'Lift/kD' }, before: 0, after: 0, readBack: 0, applies: 'immediate', error: 'Out of range.' },
  });
  await refused;

  M.testSession.handleMessage({ t: 'testResult', test: 'STEP', target: { kind: 'mechanism', group: 'Lift' }, ok: true });
  assert.equal(M.testSession.getState().phase, 'done');

  // a gain sent outside the test session (a tunable) through the exported helper
  M.markGainChange('FLYWHEEL_P', 0.0004, 0.0006, { source: 'tunable' });

  const live = M.tuningMarkSource().getMarks().map((m) => [m.kind, m.label]);
  assert.deepEqual(live, [
    ['test', 'Test start: Lift step'],
    ['gain', 'kP 0.010 → 0.020'],
    ['test', 'Test done: Lift step'],
    ['gain', 'FLYWHEEL_P 0.00040 → 0.00060'],
  ]);
  assert.deepEqual(M.liveMarks().map((m) => m.label), live.map((m) => m[1]));

  await M.stopRecording();
  const rec = M.useRecorder.getState().memory[0];
  assert.ok(rec, 'the in-memory recording is listed');
  const parsed = parseRecording('marks-fixture', rec.text);
  assert.deepEqual(parsed.marks.map((m) => [m.kind, m.label]), live);
  const gain = parsed.marks.find((m) => m.kind === 'gain');
  assert.deepEqual(gain.data, { path: 'Lift/kP', target: 'mechanism', name: 'kP', before: 0.01, after: 0.02 });
  assert.equal(parsed.badLines, 0);
});

test('wiring: Kinetic.mark log messages become live robot marks and are not written twice into a recording', async () => {
  const M = load();
  connect(M);
  M.startRobotEvents();
  await M.startRecording('robot-marks-fixture');
  const log = (ts, src, msg) => ({ t: 'log', ts, level: 'info', src, msg });
  M.useRobot.setState({ logs: [log(100, 'robot', 'hello'), log(200, 'mark', 'Piece in')] });
  M.useRobot.setState({ logs: [...M.useRobot.getState().logs, log(300, 'mark', 'Shoot')] });
  assert.deepEqual(M.robotMarkSource().getMarks().map((m) => [m.kind, m.label]), [['robot', 'Piece in'], ['robot', 'Shoot']]);
  assert.deepEqual(M.liveMarks().map((m) => m.label), ['Piece in', 'Shoot']);

  // in replay the recording's own marks are shown: no live marks are added
  M.useRobot.setState({ source: 'replay' });
  M.useRobot.setState({ logs: [...M.useRobot.getState().logs, log(400, 'mark', 'From a replay')] });
  assert.equal(M.robotMarkSource().getMarks().length, 2);
  M.useRobot.setState({ source: 'live' });

  await M.stopRecording();
  const text = M.useRecorder.getState().memory[0].text;
  // robotEvents wrote no mark lines: the recording reader takes robot marks from the log lines it captured
  assert.equal(text.split('\n').filter((l) => l.includes('"mark":{')).length, 0);
});

test('wiring: competition mode on blocks the test commands, so no marks are written', async () => {
  const M = load();
  connect(M);
  M.useRobot.setState({ competitionLocal: true });
  await assert.rejects(M.testSession.start({ test: 'step', target: { kind: 'mechanism', group: 'Lift' }, params: {} }));
  await assert.rejects(M.testSession.apply(target, 0.02, 'mechanism'));
  await flush();
  assert.deepEqual(M.tuningMarkSource().getMarks(), []);
});
