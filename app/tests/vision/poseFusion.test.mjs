// Unit and parity tests for tuning/poseFusion.ts, the TypeScript port of KineticPoseEstimator (item 11 S36,
// VISION-TOOLS-SPEC §3.4, §7, and §9 V30; PS3 amendment R40).  Parity: the nine synthetic fixtures in
// robot/test/fixtures/vision (the only copy) replayed in SHADOW, and in APPLY with a team that calls setPose(fused),
// must match parity-expected.json, which robot/test/com/kinetic/KineticPoseEstimatorParityTest.java writes from the
// Java estimator: exact reason codes and counts, the fused pose after every loop, and each frame's innovation and d²,
// within 1e-6; the same distance factor at 60 in.  Then the R40 math by hand (innovation, d², the what-if chi-square
// gate, and JUMP recovery past the gate), the config checks the Java setters make, and the replay's frame order.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACCEPTED,
  APPLY,
  CHI_SQUARE,
  CHI_SQUARE_3DOF,
  DEFAULT_FUSION_CONFIG,
  JUMP,
  LIBRARY_REASON_COUNT,
  PoseFusion,
  REASON_COUNT,
  REASON_NAMES,
  SHADOW,
  TOO_OLD_FOR_BUFFER,
  distanceFactor,
  fusionConfig,
  gain,
  mahalanobis2,
  reasonName,
  replayFusion,
  wrap,
} from '../../src/tuning/poseFusion.ts';

const here = dirname(fileURLToPath(import.meta.url));
/** The one copy of the vision fixtures, shared with the Java tests. */
const DIR = join(here, '..', '..', '..', 'robot', 'test', 'fixtures', 'vision');
const FIXTURES = ['truth', 'drift', 'latency', 'bump', 'spin', 'out-of-order', 'out-of-field', 'pedro-ftc', 'gates'];
const JAVA_REASONS = ['ACCEPTED', 'NO_TAGS', 'STALE', 'TOO_OLD_FOR_BUFFER', 'OUT_OF_ORDER', 'JUMP', 'SPINNING', 'MOVING',
  'LOW_AREA', 'TAG_NOT_ALLOWED', 'HIGH_STDDEV', 'OUT_OF_FIELD', 'RATE_LIMIT', 'DISABLED'];
const TOL = 1e-6;

const read = (name) => JSON.parse(readFileSync(join(DIR, name), 'utf8'));
const fixture = (name) => read(`${name}.json`);
const EXPECTED = read('parity-expected.json');

/** The estimator config a fixture asks for (its README "Replay"). */
const configOf = (f, mode = SHADOW, extra = {}) => ({ frame: f.frame, visionFrame: f.visionFrame, ...f.gates, ...f.weights, mode, ...extra });

function near(a, b, what) {
  assert.ok(Number.isFinite(a) && Math.abs(a - b) <= TOL, `${what}: TS ${a} vs Java ${b}`);
}
function nearHeading(a, b, what) {
  assert.ok(Number.isFinite(a) && Math.abs(wrap(a - b)) <= TOL, `${what}: TS ${a} vs Java ${b} (rad)`);
}
function nearPose(a, b, what) {
  near(a[0], b[0], `${what} x`);
  near(a[1], b[1], `${what} y`);
  nearHeading(a[2], b[2], `${what} heading`);
}

// ------------------------------------------------------------------------------------------------ parity

test('parity: every fixture in SHADOW matches the Java estimator (decisions, counts, fused pose, innovation, d²)', () => {
  assert.equal(EXPECTED.formatVersion, 1);
  for (const name of FIXTURES) {
    const f = fixture(name);
    const want = EXPECTED.fixtures[name].shadow;
    const got = replayFusion(f, configOf(f));
    assert.deepEqual(got.frames.map((r) => r.decision), want.decisions, `${name} decisions`);
    assert.deepEqual(got.counts.slice(0, LIBRARY_REASON_COUNT), want.counts, `${name} counts`);
    assert.equal(got.counts[CHI_SQUARE], 0, `${name}: the what-if gate is off by default`);
    assert.equal(got.fused.length, want.fused.length, `${name} loops`);
    got.fused.forEach((p, i) => nearPose(p, want.fused[i], `${name} loop ${i}`));
    got.frames.forEach((r, i) => {
      const e = want.innovation[i];
      if (e === null) {
        assert.equal(r.innovation, null, `${name} frame ${i} has no innovation`);
        assert.equal(r.d2, null, `${name} frame ${i} has no d²`);
        return;
      }
      nearPose(r.innovation, e, `${name} frame ${i} innovation`);
      near(r.d2, want.d2[i], `${name} frame ${i} d²`);
    });
  }
});

test('parity: every fixture in APPLY, with the team applying each correction, matches the Java estimator', () => {
  for (const name of FIXTURES) {
    const f = fixture(name);
    const want = EXPECTED.fixtures[name].apply;
    const got = replayFusion(f, configOf(f, APPLY), { simulateSetPose: true });
    assert.deepEqual(got.frames.map((r) => r.decision), want.decisions, `${name} decisions`);
    assert.deepEqual(got.counts.slice(0, LIBRARY_REASON_COUNT), want.counts, `${name} counts`);
    got.fused.forEach((p, i) => nearPose(p, want.fused[i], `${name} loop ${i}`));
  }
});

test('parity: the distance factor at 60 in is the Java value, 1 + 3600 / 46500', () => {
  assert.equal(distanceFactor(60), EXPECTED.distanceFactor60);
  assert.equal(distanceFactor(60), 1 + 3600 / 46500);
  assert.equal(distanceFactor(60, DEFAULT_FUSION_CONFIG.distanceScaleIn2), distanceFactor(60));
});

test('every frame with an intent gets it, and all 14 library decisions fire across the fixtures', () => {
  const seen = new Set();
  for (const name of FIXTURES) {
    const f = fixture(name);
    const got = replayFusion(f, configOf(f));
    f.vision.forEach((v, i) => {
      if (v.intent === null) return;
      assert.equal(JAVA_REASONS[got.frames[i].decision], v.intent, `${name} frame ${i}`);
      seen.add(v.intent);
    });
  }
  assert.equal(seen.size, LIBRARY_REASON_COUNT);
});

test('SHADOW and APPLY give the same fused pose on odometry that was never corrected', () => {
  for (const name of ['drift', 'latency', 'pedro-ftc']) {
    const f = fixture(name);
    const s = replayFusion(f, configOf(f, SHADOW));
    const a = replayFusion(f, configOf(f, APPLY));
    assert.deepEqual(a.frames.map((r) => r.decision), s.frames.map((r) => r.decision), name);
    assert.deepEqual(a.fused, s.fused, name);
  }
});

// ------------------------------------------------------------------------------------------------ R40 math

/** Stationary odometry at (10, 20, 0): 51 rows, 20 ms apart, from 1 s. */
const T0 = 1e9;
const STILL = Array.from({ length: 51 }, (_, i) => [T0 + i * 20e6, 10, 20, 0]);

test('innovation and d² by hand: e = vision minus the fused pose at capture, d² = Σ e² / (q + r)', () => {
  const est = new PoseFusion({ visionFrame: 'pedro', multiTagScale: 0.25 });
  est.reset(10, 20, 0);
  for (const r of STILL.slice(0, 26)) est.addOdometry(r[1], r[2], r[3], r[0]);
  // two tags at range 0: std devs (8, 8, 0.5) x 0.25 = (2, 2, 0.125); 0.4 s since the reset: q = (1, 1, 0.05)² x 1.4
  const capture = T0 + 400e6;
  assert.equal(est.addVision(13, 16, 0.1, capture, 2, 0, 50), ACCEPTED);
  const fr = est.lastFrame();
  assert.deepEqual(fr.innovation, [3, -4, 0.1]);
  assert.deepEqual(fr.stdDevs, [2, 2, 0.125]);
  const q = [1.4, 1.4, 0.05 * 0.05 * 1.4];
  const r = [4, 4, 0.015625];
  fr.q.forEach((v, i) => assert.ok(Math.abs(v - q[i]) < 1e-15, `q ${i}`));
  const d2 = 9 / (q[0] + r[0]) + 16 / (q[1] + r[1]) + 0.01 / (q[2] + r[2]);
  assert.ok(Math.abs(fr.d2 - d2) < 1e-12, `d² ${fr.d2} vs ${d2}`);
  assert.equal(fr.recovered, false);
  // the correction is the gain times the innovation, and it moves the fused pose
  const g = [gain(q[0], r[0]), gain(q[1], r[1]), gain(q[2], r[2])];
  fr.correction.forEach((c, i) => assert.ok(Math.abs(c - g[i] * fr.innovation[i]) < 1e-12, `correction ${i}`));
  assert.ok(Math.abs(est.x() - (10 + g[0] * 3)) < 1e-12);
  assert.ok(Math.abs(est.y() - (20 - g[1] * 4)) < 1e-12);
});

test('mahalanobis2: a zero-variance axis adds 0 when it agrees and Infinity when it does not', () => {
  assert.equal(mahalanobis2([0, 0, 0], [0, 0, 0], [0, 0, 0]), 0);
  assert.equal(mahalanobis2([1, 0, 0], [0, 1, 1], [0, 1, 1]), Infinity);
  assert.equal(mahalanobis2([2, 2, 0], [1, 3, 1], [3, 1, 1]), 2);
});

test('what-if gate: off at 0, frames over it are CHI_SQUARE, and accepted frames are under it', () => {
  const f = fixture('drift');
  const base = replayFusion(f, configOf(f));
  const off = replayFusion(f, configOf(f, SHADOW, { chiSquareGate: 0 }));
  const huge = replayFusion(f, configOf(f, SHADOW, { chiSquareGate: 1e9 }));
  assert.deepEqual(off, base);
  assert.deepEqual(huge.fused, base.fused);
  // a gate at the median d² refuses some frames, and the replay goes on without them
  const d2s = base.frames.map((r) => r.d2).filter((v) => v !== null).sort((a, b) => a - b);
  const gate = d2s[Math.floor(d2s.length / 2)];
  const gated = replayFusion(f, configOf(f, SHADOW, { chiSquareGate: gate }));
  let refused = 0;
  for (const r of gated.frames) {
    if (r.decision === CHI_SQUARE) {
      refused++;
      assert.ok(r.d2 > gate, `refused d² ${r.d2} over ${gate}`);
      assert.equal(r.correction, null);
    } else if (r.decision === ACCEPTED) {
      assert.ok(r.d2 <= gate || r.recovered, `accepted d² ${r.d2} under ${gate}`);
    }
  }
  assert.ok(refused > 10, `refused ${refused}`);
  assert.equal(gated.counts[CHI_SQUARE], refused);
  assert.equal(gated.counts.reduce((s, n) => s + n, 0), f.vision.length);
  assert.notDeepEqual(gated.fused, base.fused);
});

test('what-if gate never refuses a JUMP recovery frame, and refuses a small surprise under a tight gate', () => {
  const est = new PoseFusion({ visionFrame: 'pedro', maxJumpIn: 12, recoverFrames: 3, chiSquareGate: 0.01 });
  est.reset(10, 20, 0);
  let row = 0;
  const step = () => {
    const r = STILL[row++];
    est.addOdometry(r[1], r[2], r[3], r[0]);
    return r[0];
  };
  for (let i = 0; i < 5; i++) step();
  // 6 in off: under maxJumpIn, but d² is over the tight gate
  let t = step();
  assert.equal(est.addVision(16, 20, 0, t - 10e6, 2, 30, 50), CHI_SQUARE);
  assert.equal(est.lastFrame().recovered, false);
  assert.equal(reasonName(est.lastDecision()), 'chiSquare');
  // a bump: 20 in off, three JUMP frames, then the fourth agreeing frame is accepted past the gate
  const seen = [];
  for (let k = 0; k < 4; k++) {
    step();
    t = step();
    seen.push(est.addVision(30, 20, 0, t - 10e6, 2, 30, 50));
  }
  assert.deepEqual(seen, [JUMP, JUMP, JUMP, ACCEPTED]);
  assert.equal(est.lastFrame().recovered, true);
  assert.ok(est.lastFrame().d2 > 0.01);
  assert.equal(est.count(CHI_SQUARE), 1);
  assert.equal(est.count(JUMP), 3);
});

test('a wrong heading with a right position is a jump, as in the library (aWrongHeadingWithARightPositionIsAJump)', () => {
  const run = (headingsDeg, config = {}, stdH = 0.1) => {
    const est = new PoseFusion({ visionFrame: 'pedro', ...config });
    est.reset(30, 30, 0);
    return headingsDeg.map((deg, i) => {
      const t = 1e9 + i * 80e6;
      est.addOdometry(30, 30, 0, t);
      return est.addVision(30.2, 30, (deg * Math.PI) / 180, t, 2, 20, 1, [2, 2, stdH]);
    });
  };
  assert.deepEqual(run([0, 45, 1]), [ACCEPTED, JUMP, ACCEPTED]);
  assert.deepEqual(run([0, 179, -179, 179, 180]), [ACCEPTED, JUMP, JUMP, JUMP, ACCEPTED]);
  assert.deepEqual(run([0, 90, -90, 90, -90, 90]), [ACCEPTED, JUMP, JUMP, JUMP, JUMP, JUMP]);
  assert.deepEqual(run([0, 90], { maxHeadingJumpDeg: 0 }), [ACCEPTED, ACCEPTED]);
  assert.deepEqual(run([0, 90], {}, 9999999), [ACCEPTED, ACCEPTED]);
  assert.deepEqual(run([0, 90], { odometryStdDevs: [1, 1, 0] }), [ACCEPTED, ACCEPTED]);
});

test('a good heading recovers while the robot turns with a slow camera, as in the library (aGoodHeadingRecovers...)', () => {
  const run = (offDeg, degPerSec, inPerSec, hz, frames, badDeg) => {
    const est = new PoseFusion({ visionFrame: 'pedro' });
    const off = (offDeg * Math.PI) / 180;
    est.reset(60, 60, off);
    let [x, y, h, ox, oy, next] = [60, 60, 0, 60, 60, 0];
    const dt = 0.01;
    const out = [];
    for (let i = 0; out.length < frames; i++) {
      const t = 1e9 + i * 10e6;
      est.addOdometry(ox, oy, h + off, t);
      if (i * dt >= next - 1e-9) {
        out.push(est.addVision(x, y, h + (badDeg[out.length % badDeg.length] * Math.PI) / 180, t, 2, 40, 1));
        next += 1 / hz;
      }
      x += inPerSec * dt * Math.cos(h);
      y += inPerSec * dt * Math.sin(h);
      ox += inPerSec * dt * Math.cos(h + off);
      oy += inPerSec * dt * Math.sin(h + off);
      h += ((degPerSec * Math.PI) / 180) * dt;
    }
    return out;
  };
  const recovers = [JUMP, JUMP, JUMP, ACCEPTED];
  for (const [w, v, hz] of [[160, 0, 5], [130, 0, 4], [95, 0, 3], [-160, 0, 5], [160, 40, 5], [0, 0, 5]]) {
    assert.deepEqual(run(45, w, v, hz, 4, [0]), recovers, `${w} deg/s, ${v} in/s, ${hz} Hz`);
  }
  assert.deepEqual(run(180, 0, 50, 5, 4, [0]), recovers);
  assert.deepEqual(run(0, 160, 0, 5, 12, [90, -90]), Array(12).fill(JUMP));
});

test('a run of wrong frames does not move a moving robot, as in the library (aRunOfWrongFramesDoesNotMoveAMovingRobot)', () => {
  const run = (degPerSec, inPerSec, hz, wrong, deg, inches) => {
    const est = new PoseFusion({ visionFrame: 'pedro' });
    est.reset(20, 60, 0);
    return Array.from({ length: 10 + wrong }, (_, n) => {
      const s = n / hz;
      const h = ((degPerSec * Math.PI) / 180) * s;
      const x = 20 + inPerSec * s;
      est.addOdometry(x, 60, h, 1e9 + s * 1e9);
      const bad = n >= 10;
      return est.addVision(x + (bad ? inches : 0), 60, h + (bad ? (deg * Math.PI) / 180 : 0), 1e9 + s * 1e9, 2, 40, 1);
    }).slice(10);
  };
  for (const c of [[170, 0, 5, 10, 60, 0], [0, 60, 5, 10, 0, 30], [0, 40, 3, 10, 0, 30], [60, 0, 20, 10, 60, 0]]) {
    assert.deepEqual(run(...c), [...Array(9).fill(JUMP), ACCEPTED], c.join(' '));
  }
  assert.deepEqual(run(0, 0, 10, 4, 0, 30), [JUMP, JUMP, JUMP, ACCEPTED], 'a robot that stands still, as before');
});

test('one wrong frame does not restart the recovery of a moving robot, as in the library (oneWrongFrameDoesNotRestart...)', () => {
  const recoveredAt = (inPerSec, hz, ...stray) => {
    const est = new PoseFusion({ frame: 'pedro', visionFrame: 'pedro' });
    est.reset(20, 60, 0);
    for (let n = 1; n <= 50; n++) {
      const x = 20 + (inPerSec * n) / hz;
      const t = 1e9 + Math.trunc((n / hz) * 1e9);
      est.addOdometry(x, 60, 0, t);
      const bump = n - 10;
      const off = stray.includes(bump) ? -40 - bump * 15 : bump > 0 ? 30 : 0;
      if (est.addVision(x + off, 60, 0, t, 2, 40, 1) === ACCEPTED && bump > 0) return bump;
    }
    return -1;
  };
  for (const hz of [5, 10, 20]) {
    assert.equal(recoveredAt(40, hz), 10);
    for (let k = 3; k <= 10; k++) assert.equal(recoveredAt(40, hz, k), 11, `wrong frame ${k}`);
    assert.equal(recoveredAt(40, hz, 8, 9), 19, 'two in a row');
    assert.equal(recoveredAt(40, hz, 4, 8), 18, 'a second one later in the run');
    assert.equal(recoveredAt(40, hz, 4, 8, 12), 19, 'the new run leaves out one, too');
  }
  assert.equal(recoveredAt(0, 10), 4);
  assert.equal(recoveredAt(0, 10, 3), 7, 'a robot that stands still, as before');
});

test('SHADOW drives where the fused heading points: a wrong start heading does not bend the way after it was fixed', () => {
  const est = new PoseFusion({ visionFrame: 'pedro' });
  est.reset(30, 30, Math.PI / 2);
  for (let i = 0; i <= 400; i++) {
    const t = 1e9 + i * 20e6;
    const d = 0.2 * i; // the robot drives along x; its odometry thinks along y
    est.addOdometry(30, 30 + d, Math.PI / 2, t);
    if (i % 5 === 0 && i <= 200) est.addVision(30 + d, 30, 0, t, 2, 40, 1);
  }
  assert.ok(Math.hypot(est.x() - 110, est.y() - 30) < 2, `${est.x()}, ${est.y()}`);
});

test('chi-square quantiles for 3 degrees of freedom', () => {
  assert.deepEqual(CHI_SQUARE_3DOF, { p90: 6.251, p95: 7.815, p99: 11.345, p999: 16.266 });
});

test('reason names: the library 14 in order, then chiSquare', () => {
  assert.equal(REASON_COUNT, 15);
  assert.equal(REASON_NAMES.length, REASON_COUNT);
  assert.equal(reasonName(ACCEPTED), 'accepted');
  assert.equal(reasonName(13), 'disabled');
  assert.equal(reasonName(CHI_SQUARE), 'chiSquare');
  assert.equal(reasonName(-1), null);
  assert.equal(reasonName(15), null);
  assert.equal(reasonName(1.5), null);
});

// ------------------------------------------------------------------------------------------------ config and replay

test('fusionConfig takes what the Java setters take and ignores the rest', () => {
  assert.deepEqual(fusionConfig(), { ...DEFAULT_FUSION_CONFIG });
  const c = fusionConfig({
    mode: 5,
    frame: 'FTC',
    visionFrame: 'anything',
    bufferSeconds: -1,
    odometryStdDevs: [1, Number.NaN, 1],
    visionStdDevs: [4, 4, 0.2],
    multiTagScale: -0.5,
    distanceScaleIn2: 0,
    maxAgeMs: -3,
    maxJumpIn: 18,
    recoverFrames: 2.7,
    fieldBounds: [0, 72, 6],
    chiSquareGate: -1,
  });
  assert.equal(c.mode, SHADOW);
  assert.equal(c.frame, 'ftc');
  assert.equal(c.visionFrame, 'pedro');
  assert.equal(c.bufferSeconds, 1.5);
  assert.deepEqual(c.odometryStdDevs, [1, 1, 0.05]);
  assert.deepEqual(c.visionStdDevs, [4, 4, 0.2]);
  assert.equal(c.multiTagScale, 0.25);
  assert.equal(c.distanceScaleIn2, 46500);
  assert.equal(c.maxAgeMs, 250);
  assert.equal(c.maxJumpIn, 18);
  assert.equal(c.recoverFrames, 2);
  assert.equal(c.fieldBounds, null);
  assert.equal(c.chiSquareGate, 0);
  assert.deepEqual(fusionConfig({ fieldBounds: [72, 72, 6] }).fieldBounds, [72, 72, 6]);
  assert.deepEqual(fusionConfig({ fieldBounds: [Number.NaN, 72, 6] }).fieldBounds, null);
  assert.equal(fusionConfig({ mode: APPLY }).mode, APPLY);
  // the defaults are not shared between configs
  fusionConfig().visionStdDevs[0] = 99;
  assert.equal(DEFAULT_FUSION_CONFIG.visionStdDevs[0], 8);
});

test('replay order: a frame goes after the newest odometry row at or before its time, early frames first', () => {
  const vision = [
    { t: T0 - 5e6, capture: T0 - 5e6, x: 10, y: 20, heading: 0, tagCount: 2, rangeIn: 30, area: 50 },
    { t: T0 + 210e6, capture: T0 + 150e6, x: 10.5, y: 20, heading: 0, tagCount: 2, rangeIn: 30, area: 50 },
    { t: T0 + 2e9, capture: T0 + 900e6, x: 10.5, y: 20, heading: 0, tagCount: 2, rangeIn: 30, area: 50 },
  ];
  const got = replayFusion({ start: [10, 20, 0], odometry: STILL, vision }, { visionFrame: 'pedro' });
  assert.deepEqual(got.frames.map((r) => r.decision), [TOO_OLD_FOR_BUFFER, ACCEPTED, ACCEPTED]);
  // the second frame arrives between rows 10 and 11, so it goes after row 10: the fused x moves from row 10 on
  assert.equal(got.fused[9][0], 10);
  assert.ok(got.fused[10][0] > 10);
  assert.equal(got.fused.length, STILL.length);
});

test('non-finite odometry and a time that goes back are ignored', () => {
  const est = new PoseFusion();
  est.reset(1, 2, 3);
  est.addOdometry(Number.NaN, 0, 0, T0);
  assert.deepEqual([est.x(), est.y(), est.heading()], [1, 2, 3]);
  est.addOdometry(5, 5, 0, T0);
  est.addOdometry(9, 9, 0, T0 - 1);
  assert.deepEqual([est.x(), est.y(), est.heading()], [1, 2, wrap(3)]);
});
