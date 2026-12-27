// The Replay what-if (PS3 amendment R40): pages/logs/
// fusionReplayModel.ts reads a recording into the stream tuning/poseFusion.ts replays, and compares two replays.
// Pinned to the Java estimator: the synthetic fixtures in robot/test/fixtures/vision are written out as recordings
// (one values batch per loop, the robot clock in ms, the camera's capture age, the estimator's tunables and odometry std
// devs), read back, and replayed; the decisions, counts, and fused poses must match parity-expected.json.  Then the
// sources a recording offers, the simulator's capture time and field bounds, a robot restart, APPLY, the counts table
// with JUMP recovery and the chi-square gate, the position error, and the sim-only NEES.  The UI audit's recording
// (tests/fixtures/logs/fusion-replay-recording.jsonl) is checked too.  Synthetic data only, no team's names.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRecording } from '../../src/pages/logs/recording.ts';
import {
  ACCEPTED,
  CHI_SQUARE,
  CHI_SQUARE_3DOF,
  JUMP,
  LIBRARY_REASON_COUNT,
  SHADOW,
  replayFusion,
  wrap,
} from '../../src/tuning/poseFusion.ts';
import {
  CHI_SQUARE_CHOICES,
  CHI_SQUARE_PRESET,
  NEES_DOF,
  REASON_LABELS,
  SIM_FIELD_IN,
  SIM_FIELD_MARGIN_IN,
  changeText,
  convertPose,
  countRows,
  fieldBox,
  fieldSizeOfConfig,
  fusionSources,
  nees,
  neesLevel,
  pathDifference,
  positionErrors,
  recordedFusion,
  recordedTopicMap,
  recoveredCount,
  replayRecorded,
  rms,
  sampleIndexes,
} from '../../src/pages/logs/fusionReplayModel.ts';

const here = dirname(fileURLToPath(import.meta.url));
const DIR = join(here, '..', '..', '..', 'robot', 'test', 'fixtures', 'vision');
const AUDIT = join(here, '..', 'fixtures', 'logs', 'fusion-replay-recording.jsonl');
const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const fixture = (name) => read(join(DIR, `${name}.json`));
const EXPECTED = read(join(DIR, 'parity-expected.json'));
const TOL = 1e-6;
const configOf = (f) => ({ frame: f.frame, visionFrame: f.visionFrame, ...f.gates, ...f.weights, mode: SHADOW });
/** Fixtures one values batch per loop can carry: no caller std devs, every frame enabled, no field bounds. */
const RECORDABLE = ['truth', 'drift', 'bump', 'spin', 'out-of-order'];

const near = (a, b, what) => assert.ok(Number.isFinite(a) && Math.abs(a - b) <= TOL, `${what}: ${a} vs ${b}`);
const nearPose = (a, b, what) => {
  near(a[0], b[0], `${what} x`);
  near(a[1], b[1], `${what} y`);
  assert.ok(Math.abs(wrap(a[2] - b[2])) <= TOL, `${what} heading: ${a[2]} vs ${b[2]}`);
};

/**
 * A vision fixture as a recording: a hello, the topics, then one values batch per loop at the robot time t / 1e6 ms
 * (laptop time 10 s later), with Field/Robot, Field/Truth (opts.truth), the camera's pose and readings on the frame's
 * loop, and the estimator's tunables, std devs, counts, and pose.  `opts.ts(i, ms)` changes a batch's robot clock.
 */
function recordingOf(f, opts = {}) {
  const cam = opts.camera ?? 'Cam';
  const est = opts.estimator ?? 'Est';
  const lines = [];
  const push = (lt, m) => lines.push(JSON.stringify({ lt, m }));
  const t0 = f.odometry[0][0] / 1e6;
  push(10000, { t: 'hello', protocol: 1, server: 'kinetic-robot/1.9.9', ts: 0, robot: { name: 'Fusion test', sim: !!opts.sim }, build: null, cameras: [], features: {} });
  const pose = (name, role, group, frame) => ({ name, type: 'double[]', writable: false, kind: 'pose', meta: { frame, ...(role ? { role } : {}), ...(group ? { group } : {}) } });
  const num = (name, role, group, units) => ({ name, type: 'double', writable: false, meta: { ...(role ? { role } : {}), group, ...(units ? { units } : {}) } });
  const topics = [
    pose('Field/Robot', null, 'Robot', f.frame),
    pose(`Field/${cam}`, 'visionPose', cam, f.visionFrame),
    num(`${cam}/tagCount`, 'tagCount', cam),
    num(`${cam}/rangeIn`, 'targetRange', cam, 'in'),
    num(`${cam}/ta`, 'ta', cam, '%'),
    num(`${cam}/captureAgeMs`, 'visionCaptureAge', cam, 'ms'),
    pose(`Field/${est}`, 'fusedPose', est, f.frame),
    { name: `${est}/counts`, type: 'double[]', writable: false, meta: { group: est } },
    { name: `${est}/mode`, type: 'string', writable: false, meta: { group: est } },
    { name: `${est}/stdDevs`, type: 'double[]', writable: false, meta: { group: est } },
    num(`${est}/maxJumpIn`, null, est, 'in'),
    num(`${est}/maxAgeMs`, null, est, 'ms'),
    num(`${est}/maxRangeIn`, null, est, 'in'),
    num(`${est}/recoverFrames`, null, est),
    num(`${est}/maxSpinDegPerSec`, null, est, 'deg/s'),
  ];
  if (opts.truth) topics.push(pose('Field/Truth', null, null, f.frame));
  if (opts.noTags) topics.splice(2, 1);
  push(10001, { t: 'topics', topics });
  const robot = opts.robot ?? replayFusion(f, { ...configOf(f), ...(opts.robotConfig ?? {}) });
  let fi = 0;
  f.odometry.forEach((row, i) => {
    const ms = row[0] / 1e6;
    const ts = opts.ts ? opts.ts(i, ms) : ms;
    const v = { 'Field/Robot': [row[1], row[2], row[3]] };
    if (opts.truth) v['Field/Truth'] = f.truth[i].slice(1);
    if (i === 0) {
      v[`Field/${est}`] = f.start;
      v[`${est}/stdDevs`] = [...(opts.visionStd ?? f.weights.visionStdDevs), ...f.weights.odometryStdDevs];
      v[`${est}/maxJumpIn`] = f.gates.maxJumpIn;
      v[`${est}/maxAgeMs`] = f.gates.maxAgeMs;
      v[`${est}/maxRangeIn`] = f.gates.maxRangeIn;
      v[`${est}/recoverFrames`] = f.gates.recoverFrames;
      v[`${est}/maxSpinDegPerSec`] = f.gates.maxSpinDegPerSec;
    } else {
      v[`Field/${est}`] = robot.fused[i - 1];
    }
    v[`${est}/mode`] = opts.mode ?? 'shadow';
    if (i === 0 || i === f.odometry.length - 1) v[`${est}/counts`] = i === 0 ? (opts.firstCounts ?? new Array(14).fill(0)) : robot.counts.slice(0, 14);
    while (fi < f.vision.length && f.vision[fi].t === row[0]) {
      const fr = f.vision[fi++];
      v[`Field/${cam}`] = [fr.x, fr.y, fr.heading, opts.noTags ? -1 : fr.tagCount];
      if (!opts.noTags) v[`${cam}/tagCount`] = fr.tagCount;
      v[`${cam}/rangeIn`] = fr.rangeIn;
      v[`${cam}/ta`] = fr.area;
      v[`${cam}/captureAgeMs`] = (fr.t - fr.capture) / 1e6;
    }
    if (i === 0) Object.assign(v, opts.first ?? {});
    push(10000 + (ms - t0), { t: 'values', ts, v });
  });
  return parseRecording('fusion-test.jsonl', lines.join('\n') + '\n');
}

// ------------------------------------------------------------------------------------------------ pinned to Java

test('a fixture written as a recording reads back as the same stream (rows, frames, start, settings)', () => {
  for (const name of RECORDABLE) {
    const f = fixture(name);
    const rf = recordedFusion(recordingOf(f));
    assert.ok(rf, `${name}: a what-if is possible`);
    assert.equal(rf.camera, 'Field/Cam');
    assert.equal(rf.cameraName, 'Cam');
    assert.equal(rf.sources.estimator, 'Est');
    assert.equal(rf.sim, false);
    assert.equal(rf.applied, false);
    assert.equal(rf.stream.odometry.length, f.odometry.length, `${name} rows`);
    rf.stream.odometry.forEach((r, i) => {
      near(r[0], f.odometry[i][0], `${name} row ${i} t`);
      nearPose(r.slice(1), f.odometry[i].slice(1), `${name} row ${i}`);
    });
    assert.equal(rf.stream.vision.length, f.vision.length, `${name} frames`);
    rf.stream.vision.forEach((v, i) => {
      const w = f.vision[i];
      near(v.t, w.t, `${name} frame ${i} t`);
      near(v.capture, w.capture, `${name} frame ${i} capture`);
      nearPose([v.x, v.y, v.heading], [w.x, w.y, w.heading], `${name} frame ${i}`);
      assert.equal(v.tagCount, w.tagCount);
      assert.equal(v.rangeIn, w.rangeIn);
      assert.equal(v.area, w.area);
    });
    nearPose(rf.stream.start, f.start, `${name} start`);
    const c = rf.starting;
    assert.equal(c.mode, SHADOW);
    assert.equal(c.frame, f.frame);
    assert.equal(c.visionFrame, f.visionFrame);
    assert.deepEqual(c.odometryStdDevs, f.weights.odometryStdDevs);
    assert.equal(c.maxJumpIn, f.gates.maxJumpIn);
    assert.equal(c.maxAgeMs, f.gates.maxAgeMs);
    assert.equal(c.recoverFrames, f.gates.recoverFrames);
    assert.equal(c.fieldBounds, null);
    assert.equal(c.chiSquareGate, 0, 'the gate starts off, like the robot');
    assert.deepEqual(c.visionStdDevs, f.weights.visionStdDevs);
    assert.deepEqual(rf.has, { range: true, area: true, age: true, visionStd: true });
  }
});

test('the field size the robot converts with is read from the recording', () => {
  const f = fixture('pedro-ftc');
  assert.equal(fieldSizeOfConfig(recordedFusion(recordingOf(f)).starting), 144, 'an older library uses 144');
  const rf = recordedFusion(recordingOf(f, { first: { 'Est/fieldSizeIn': 141.348 } }));
  assert.equal(fieldSizeOfConfig(rf.starting), 141.348);
  assert.equal(rf.starting.maxHeadingJumpDeg, 30);
  assert.equal(recordedFusion(recordingOf(f)).starting.maxHeadingJumpDeg, 0, 'an older library has no heading gate');
  const a = replayRecorded(rf, rf.starting);
  const b = replayRecorded(rf, { ...rf.starting, fieldSizeIn: null });
  assert.notDeepEqual(a.fused.at(-1), b.fused.at(-1), 'the replay uses it');
});

test('pinned: replaying a recorded fixture with its starting settings matches the Java estimator (parity-expected.json)', () => {
  for (const name of RECORDABLE) {
    const f = fixture(name);
    const want = EXPECTED.fixtures[name].shadow;
    const rf = recordedFusion(recordingOf(f));
    // bufferSeconds is not published (no tunable), so a team enters it; out-of-order uses 0.5 s
    const got = replayRecorded(rf, { ...rf.starting, bufferSeconds: f.gates.bufferSeconds });
    assert.deepEqual(got.frames.map((r) => r.decision), want.decisions, `${name} decisions`);
    assert.deepEqual(got.counts.slice(0, LIBRARY_REASON_COUNT), want.counts, `${name} counts`);
    assert.equal(got.fused.length, want.fused.length);
    got.fused.forEach((p, i) => nearPose(p, want.fused[i], `${name} loop ${i}`));
    assert.deepEqual(rf.robotCounts, want.counts, `${name}: the robot's own counts over the recording`);
  }
});

// ------------------------------------------------------------------------------------------------ the recording

test('sources: the camera pose, the odometry pose (the estimate beside Field/Truth), and the estimator', () => {
  const f = fixture('drift');
  const rec = recordingOf(f, { truth: true });
  const s = fusionSources(recordedTopicMap(rec));
  assert.deepEqual(s, { odometry: 'Field/Robot', cameras: ['Field/Cam'], truth: 'Field/Truth', fused: 'Field/Est', estimator: 'Est' });
  // no camera pose: no what-if
  const plain = parseRecording('p.jsonl', [
    JSON.stringify({ lt: 1, m: { t: 'topics', topics: [{ name: 'Field/Robot', type: 'double[]', writable: false, kind: 'pose' }] } }),
    JSON.stringify({ lt: 2, m: { t: 'values', ts: 1, v: { 'Field/Robot': [1, 2, 0] } } }),
  ].join('\n'));
  assert.equal(fusionSources(recordedTopicMap(plain)), null);
  assert.equal(recordedFusion(plain), null);
  // a camera pose alone (no odometry): no what-if
  const visionOnly = parseRecording('v.jsonl', [
    JSON.stringify({ lt: 1, m: { t: 'topics', topics: [{ name: 'Field/Cam', type: 'double[]', writable: false, kind: 'pose', meta: { role: 'visionPose', group: 'Cam' } }] } }),
    JSON.stringify({ lt: 2, m: { t: 'values', ts: 1, v: { 'Field/Cam': [1, 2, 0, 1] } } }),
  ].join('\n'));
  assert.equal(recordedFusion(visionOnly), null);
});

test('starting vision std devs: the robot\u2019s base ones before its first accepted frame, else the defaults', () => {
  const f = fixture('truth');
  const base = recordedFusion(recordingOf(f, { visionStd: [3, 4, 0.2] }));
  assert.deepEqual(base.starting.visionStdDevs, [3, 4, 0.2]);
  assert.equal(base.has.visionStd, true);
  // the recording starts after the robot accepted a frame: stdDevs carries that frame's scaled values, so not used
  const later = recordedFusion(recordingOf(f, { visionStd: [3, 4, 0.2], firstCounts: [2, ...new Array(13).fill(0)] }));
  assert.deepEqual(later.starting.visionStdDevs, [8, 8, 0.5]);
  assert.equal(later.has.visionStd, false);
});

test('min area starts off without a recorded target area (every frame would read area 0)', () => {
  const lines = [
    { lt: 1, m: { t: 'topics', topics: [
      { name: 'Field/Robot', type: 'double[]', writable: false, kind: 'pose', meta: { frame: 'pedro' } },
      { name: 'Field/Cam', type: 'double[]', writable: false, kind: 'pose', meta: { role: 'visionPose', group: 'Cam', frame: 'pedro' } },
      { name: 'Field/Est', type: 'double[]', writable: false, kind: 'pose', meta: { role: 'fusedPose', group: 'Est', frame: 'pedro' } },
      { name: 'Est/minArea', type: 'double', writable: false, meta: { group: 'Est' } },
    ] } },
    { lt: 10, m: { t: 'values', ts: 10, v: { 'Field/Robot': [50, 50, 0], 'Field/Est': [50, 50, 0], 'Est/minArea': 0.5 } } },
    { lt: 30, m: { t: 'values', ts: 30, v: { 'Field/Robot': [50, 50, 0], 'Field/Cam': [51, 50, 0, 1] } } },
  ];
  const rf = recordedFusion(parseRecording('a.jsonl', lines.map((l) => JSON.stringify(l)).join('\n')));
  assert.equal(rf.has.area, false);
  assert.equal(rf.starting.minArea, 0);
  assert.equal(replayRecorded(rf, rf.starting).frames[0].decision, ACCEPTED);
});

test('the tag count comes from the pose when it has one, else from the tagCount topic, else 1', () => {
  const f = fixture('truth');
  const rf = recordedFusion(recordingOf(f, { noTags: true }));
  assert.ok(rf.stream.vision.every((v) => v.tagCount === 1), 'no tag count anywhere: one tag');
});

test('a simulator recording: capture at the frame loop (age 0), and the Kinetic sim estimator’s field bounds', () => {
  const f = fixture('truth');
  const rf = recordedFusion(recordingOf(f, { sim: true, estimator: 'Fused', truth: true }));
  assert.equal(rf.sim, true);
  assert.ok(rf.stream.vision.every((v) => v.capture === v.t), 'the sim publishes the pose of the loop it was made in');
  assert.equal(rf.has.age, false);
  assert.deepEqual(rf.starting.fieldBounds, [SIM_FIELD_IN / 2, SIM_FIELD_IN / 2, SIM_FIELD_MARGIN_IN]);
  // another estimator name in the sim (team code): no field bounds are assumed
  const team = recordedFusion(recordingOf(f, { sim: true, estimator: 'Pose', truth: true }));
  assert.equal(team.starting.fieldBounds, null);
  assert.ok(rf.truth && rf.truth.length === rf.stream.odometry.length);
  nearPose(rf.truth[5], f.truth[5].slice(1), 'actual pose row 5');
});

test('a robot restart (the clock starts over) keeps the replay clock running forward', () => {
  const f = fixture('truth');
  const half = Math.floor(f.odometry.length / 2);
  const rec = recordingOf(f, { ts: (i, ms) => (i < half ? ms : ms - f.odometry[half][0] / 1e6 + 5) });
  const rf = recordedFusion(rec);
  const t = rf.stream.odometry.map((r) => r[0]);
  for (let i = 1; i < t.length; i++) assert.ok(t[i] > t[i - 1], `row ${i} runs forward`);
});

test('APPLY on the robot is reported (its odometry already has the corrections)', () => {
  const rf = recordedFusion(recordingOf(fixture('truth'), { mode: 'apply' }));
  assert.equal(rf.applied, true);
});

test('frames: a repeated camera pose is one frame, a zero pose is skipped, and frames before odometry are left out', () => {
  const lines = [
    { lt: 1, m: { t: 'topics', topics: [
      { name: 'Field/Robot', type: 'double[]', writable: false, kind: 'pose', meta: { frame: 'pedro' } },
      { name: 'Field/Cam', type: 'double[]', writable: false, kind: 'pose', meta: { role: 'visionPose', group: 'Cam', frame: 'pedro' } },
    ] } },
    { lt: 10, m: { t: 'values', ts: 10, v: { 'Field/Cam': [50, 50, 0, 1] } } },
    { lt: 30, m: { t: 'values', ts: 30, v: { 'Field/Robot': [50, 50, 0], 'Field/Cam': [50, 50, 0, 1] } } },
    { lt: 50, m: { t: 'values', ts: 50, v: { 'Field/Cam': [51, 50, 0, 1] } } },
    { lt: 70, m: { t: 'values', ts: 70, v: { 'Field/Cam': [51, 50, 0, 1] } } },
    { lt: 90, m: { t: 'values', ts: 90, v: { 'Field/Cam': [0, 0, 0, 0] } } },
    { lt: 110, m: { t: 'values', ts: 110, v: { 'Field/Cam': [52, 50, 0, 2] } } },
  ];
  const rf = recordedFusion(parseRecording('f.jsonl', lines.map((l) => JSON.stringify(l)).join('\n')));
  assert.equal(rf.stream.odometry.length, 5, 'one row per values batch once odometry is seen (the pose is held)');
  assert.deepEqual(rf.stream.odometry.map((r) => r[1]), [50, 50, 50, 50, 50]);
  assert.deepEqual(rf.stream.vision.map((v) => [v.x, v.tagCount]), [[51, 1], [52, 2]]);
  assert.equal(rf.stream.start, null, 'no fused pose: the replay starts at odometry');
  assert.equal(rf.has.range, false);
  assert.equal(rf.has.area, false);
  assert.equal(rf.robotCounts, null);
  assert.equal(rf.truth, null);
});

test('frames: poses are converted to the estimator frame (FTC and Pedro, like KineticFrames)', () => {
  const p = convertPose([10, -20, 0.3], 'ftc', 'pedro', 144);
  nearPose(p, [-20 + 72, 72 - 10, 0.3 - Math.PI / 2], 'ftc to pedro');
  nearPose(convertPose(p, 'pedro', 'ftc', 144), [10, -20, 0.3], 'and back');
  nearPose(convertPose([1, 2, 4], 'pedro', 'pedro', 144), [1, 2, wrap(4)], 'same frame wraps the heading');
  assert.deepEqual(fieldBox({ frame: 'ftc', fieldBounds: null }), [-72, -72, 144]);
  assert.deepEqual(fieldBox({ frame: 'pedro', fieldBounds: [70, 70, 6] }), [0, 0, 140]);
});

// ------------------------------------------------------------------------------------------------ compare

test('counts: every decision either run had, JUMP recovery under Accepted, and the gate row while it is on', () => {
  const f = fixture('bump');
  const rf = recordedFusion(recordingOf(f));
  const a = replayRecorded(rf, rf.starting);
  assert.equal(recoveredCount(a), 3, 'the bump fixture recovers three times after its JUMP frames');
  const rows = countRows(a, a, false);
  assert.deepEqual(rows.map((r) => r.label), ['Accepted', 'By JUMP recovery', 'Jump']);
  assert.deepEqual(rows.map((r) => [r.starting, r.whatIf]), [[57, 57], [3, 3], [15, 15]]);
  // a gate that refuses frames: its row, and recovery still lets the robot back after the bump
  const gate = { ...rf.starting, chiSquareGate: 0.01 };
  const b = replayRecorded(rf, gate);
  assert.ok(b.counts[CHI_SQUARE] > 0, 'a tight gate refuses frames');
  assert.ok(b.frames.every((r) => !(r.decision === CHI_SQUARE && r.recovered)), 'a recovery frame is never refused by the gate');
  const withGate = countRows(a, b, true);
  const gateRow = withGate.find((r) => r.reason === CHI_SQUARE);
  assert.equal(gateRow.label, 'Chi-square gate');
  assert.equal(gateRow.starting, 0);
  assert.equal(gateRow.whatIf, b.counts[CHI_SQUARE]);
  assert.ok(withGate.some((r) => r.reason === -1), 'the recovery line shows while the gate is on');
  assert.equal(REASON_LABELS.length, 15);
  // a gate that never fires still has its row (0 and 0) while it is on
  const off = countRows(a, a, true);
  assert.deepEqual(off.find((r) => r.reason === CHI_SQUARE), { reason: CHI_SQUARE, label: 'Chi-square gate', starting: 0, whatIf: 0 });
  assert.equal(changeText(3), '+3');
  assert.equal(changeText(-2), '\u22122');
  assert.equal(changeText(0), '0');
});

test('the chi-square gate choices: off, then the 3-degree-of-freedom quantiles, with 99% (11.345) the preset', () => {
  assert.equal(CHI_SQUARE_PRESET, 11.345);
  assert.equal(CHI_SQUARE_PRESET, CHI_SQUARE_3DOF.p99);
  assert.deepEqual(CHI_SQUARE_CHOICES.map((c) => c.value), [0, 6.251, 7.815, 11.345, 16.266]);
  assert.equal(CHI_SQUARE_CHOICES[3].label, '99% (11.345)');
});

test('changing a setting changes the fused path and the counts (V30 acceptance)', () => {
  const f = fixture('bump');
  const rf = recordedFusion(recordingOf(f));
  const a = replayRecorded(rf, rf.starting);
  const b = replayRecorded(rf, { ...rf.starting, maxJumpIn: 0 });
  assert.equal(b.counts[JUMP], 0, 'no jump gate, no JUMP frames');
  assert.ok(b.counts[ACCEPTED] > a.counts[ACCEPTED]);
  const d = pathDifference(a.fused, b.fused);
  assert.ok(d.max > 0.5 && d.rms > 0, `the fused path moved (max ${d.max})`);
  const c = replayRecorded(rf, { ...rf.starting, visionStdDevs: [2, 2, 0.1] });
  assert.ok(pathDifference(a.fused, c.fused).max > 0.1, 'smaller vision std devs pull the path harder');
});

test('position error against the actual pose, and RMS', () => {
  const f = fixture('drift');
  const rf = recordedFusion(recordingOf(f, { truth: true }));
  const a = replayRecorded(rf, rf.starting);
  const odo = rms(positionErrors(rf.stream.odometry.map((r) => r.slice(1)), rf.truth));
  assert.ok(Math.abs(odo - f.stats.odometryRmsErrorIn) < 1e-3, `odometry RMS ${odo} is the fixture's (4 decimals)`);
  const fused = rms(positionErrors(a.fused, rf.truth));
  assert.ok(fused < odo, `fusion beats odometry alone (${fused} < ${odo})`);
  assert.equal(rms([null, null]), null);
  assert.equal(rms([3, null, 4]), Math.sqrt(12.5));
  assert.deepEqual(positionErrors([[0, 0, 0]], null), [null]);
});

test('NEES (sim only): Σ e² / q over x, y, and heading with q from the time since the last accepted capture', () => {
  const f = fixture('truth');
  const rf = recordedFusion(recordingOf(f, { truth: true }));
  const r = replayRecorded(rf, rf.starting);
  const n = nees(rf, r, rf.starting);
  assert.equal(n.values.length, rf.stream.odometry.length);
  assert.equal(n.n, rf.stream.odometry.length);
  // by hand at row 0: no frame yet, q = odometryStd² (1 + 0)
  const o = rf.starting.odometryStdDevs;
  const t = rf.truth[0];
  const p = r.fused[0];
  const want0 = (t[0] - p[0]) ** 2 / o[0] ** 2 + (t[1] - p[1]) ** 2 / o[1] ** 2 + wrap(t[2] - p[2]) ** 2 / o[2] ** 2;
  near(n.values[0], want0, 'row 0 NEES');
  // by hand at the row of the second accepted frame: q grows from that frame's capture
  const rows = rf.stream.odometry;
  const k = rf.stream.vision.findIndex((v, i) => i > 0 && r.frames[i].decision === ACCEPTED);
  const fr = rf.stream.vision[k];
  const i = rows.findIndex((row) => row[0] === fr.t);
  const grow = 1 + Math.max(0, rows[i][0] - fr.capture) / 1e9;
  const ti = rf.truth[i];
  const pi = r.fused[i];
  const want = [0, 1, 2].reduce((s, a) => s + (a === 2 ? wrap(ti[2] - pi[2]) : ti[a] - pi[a]) ** 2 / (o[a] * o[a] * grow), 0);
  near(n.values[i], want, `row ${i} NEES`);
  assert.ok(n.mean > 0 && Number.isFinite(n.mean));
  assert.ok(n.over95 >= 0 && n.over95 <= 1);
  // without an actual pose there is no NEES
  const plain = recordedFusion(recordingOf(f));
  const none = nees(plain, replayRecorded(plain, plain.starting), plain.starting);
  assert.equal(none.mean, null);
  assert.equal(none.n, 0);
  // larger odometry std devs lower NEES (the estimator is less sure)
  const wide = { ...rf.starting, odometryStdDevs: [4, 4, 0.2] };
  assert.ok(nees(rf, replayRecorded(rf, wide), wide).mean < n.mean);
  assert.equal(NEES_DOF, 3);
  assert.equal(neesLevel(3), 'ok');
  assert.equal(neesLevel(7), 'high');
  assert.equal(neesLevel(1), 'low');
});

test('drawing: a long path is sampled evenly, keeping the first and the last row', () => {
  assert.deepEqual(sampleIndexes(5, 10), [0, 1, 2, 3, 4]);
  const s = sampleIndexes(1001, 11);
  assert.equal(s.length, 11);
  assert.equal(s[0], 0);
  assert.equal(s[10], 1000);
  assert.deepEqual(sampleIndexes(0, 10), []);
});

// ------------------------------------------------------------------------------------------------ the audit recording

test('the UI audit recording: a sim run with the actual pose, JUMP frames, recovery, and the robot’s own counts', () => {
  const rec = parseRecording('fusion-replay-recording.jsonl', readFileSync(AUDIT, 'utf8'));
  assert.equal(rec.badLines, 0);
  const rf = recordedFusion(rec);
  assert.ok(rf);
  assert.equal(rf.sim, true);
  assert.equal(rf.sources.estimator, 'Fused');
  assert.equal(rf.sources.truth, 'Field/Truth');
  assert.deepEqual(rf.sources.cameras, ['Field/Limelight']);
  const a = replayRecorded(rf, rf.starting);
  assert.ok(a.counts[ACCEPTED] > 0 && a.counts[JUMP] > 0, 'accepted and JUMP frames');
  assert.ok(recoveredCount(a) > 0, 'JUMP recovery');
  assert.ok(rf.robotCounts && rf.robotCounts[ACCEPTED] > 0);
  const n = nees(rf, a, rf.starting);
  assert.ok(n.mean != null && n.n > 100);
  const gate = { ...rf.starting, chiSquareGate: CHI_SQUARE_PRESET };
  const b = replayRecorded(rf, gate);
  assert.equal(b.counts.length, a.counts.length);
});
