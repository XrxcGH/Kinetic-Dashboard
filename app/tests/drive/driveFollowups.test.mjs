// Drive Tuning follow-ups (S2W7 drive lane): the lengths the robot turns wheel or pod
// travel into a heading with when the IMU cannot be read (setupModel.headingLengths, baseParams, FtcDriveIO odometry),
// the validation run's turn geometry for profiles whose track width means something else (confirmModel), RAMP_FORWARD
// leaving out the points before the robot moved (Kinetic follower, Pedro, Measure only; Road Runner keeps them as its
// page does), SPIN_OFFSETS solved for the measured turn on every profile, and the three-dead-wheel pod separation from
// RAMP_ANGULAR. Checked against the simulator's known-truth fixtures (tests/fixtures/drive) where they exist.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { column } from '../../src/pages/drivetuning/analysisHelpers.ts';
import { standstillLimit, standstillMask } from '../../src/pages/drivetuning/analyzeRamp.ts';
import { analyzeRun } from '../../src/pages/drivetuning/analyze.ts';
import { validationTurnGeometry, KINETIC_DEFAULT_WHEELBASE_IN } from '../../src/pages/drivetuning/confirmModel.ts';
import { baseParams, blankSetup, headingLengths, localizerKnowns } from '../../src/pages/drivetuning/setupModel.ts';
import { driveIndex, loadDriveFixture, relErr } from './driveFixtures.mjs';

const runOf = (f) => ({ test: f.test, ok: f.result?.ok ?? true, message: f.result?.message ?? null, values: f.result?.values ?? {}, columns: f.columns, rows: f.rows });
const ofTest = (kind) => driveIndex().fixtures.filter((e) => e.test === kind).map((e) => loadDriveFixture(e.file));
const ctxOf = (f, profile, known = {}) => ({ profile, drive: f.truth.drive, localizer: f.truth.localizer, params: f.params, known });

/** fixtures.test.mjs TOL: kV 2.5%, track width 1.75%, spin offsets 0.01 in. */
const TOL_KV = 0.025;
const TOL_TRACK = 0.0175;
const TOL_SPIN_IN = 0.01;

// ------------------------------------------------------------------------------------------------ heading lengths

test('headingLengths: the turn diameter 2r from each profile\'s track width meaning, or the measured turn radius', () => {
  // Kinetic (also Pedro and Measure): mecanum wheels turn at ω (T + W) / 2, tank sides at ω T / 2.
  assert.deepEqual(headingLengths('kinetic', 'mecanum', 'driveEncoders', { trackWidthIn: 14.5, wheelbaseIn: 13 }), { turnDiameterIn: 27.5 });
  assert.deepEqual(headingLengths('measure', 'tank', 'driveEncoders', { trackWidthIn: 15 }), { turnDiameterIn: 15 });
  assert.deepEqual(headingLengths('pedro3', 'mecanum', 'driveEncoders', { trackWidthIn: 14.5 }), {}, 'no wheelbase: unknown');
  // Road Runner: mecanum wheels turn at ω trackWidth (trackWidth = r), tank at ω trackWidth / 2 (trackWidth = 2r).
  assert.deepEqual(headingLengths('rr1', 'mecanum', 'driveEncoders', { trackWidthIn: 13.75 }), { turnDiameterIn: 27.5 });
  assert.deepEqual(headingLengths('rr1', 'tank', 'driveEncoders', { trackWidthIn: 15 }), { turnDiameterIn: 15 });
  // The measured turn radius (any profile's RAMP_ANGULAR this session) wins over a track width.
  assert.deepEqual(headingLengths('rr1', 'mecanum', 'driveEncoders', { turnRadiusIn: 13, trackWidthIn: 99 }), { turnDiameterIn: 26 });
  assert.deepEqual(headingLengths('kinetic', 'mecanum', 'driveEncoders', { turnRadiusIn: 13, trackWidthIn: 14, wheelbaseIn: 13 }), { turnDiameterIn: 26 });
  assert.deepEqual(headingLengths(null, 'mecanum', 'driveEncoders', {}), {});
  // Three dead wheels: the pods' separation, only on that localizer.
  assert.deepEqual(headingLengths('kinetic', 'mecanum', 'deadWheels3', { parSeparationIn: 7.5 }), { parSeparationIn: 7.5 });
  assert.deepEqual(headingLengths('kinetic', 'mecanum', 'deadWheels2', { parSeparationIn: 7.5 }), {});
  assert.deepEqual(headingLengths('kinetic', 'mecanum', 'deadWheels3', { parSeparationIn: -1 }), {});
});

test('headingLengths: X-drive turns about its half diagonal and Road Runner 0.5.x keeps its own track width meaning', () => {
  const tw = 12;
  const wb = 16;
  // Kinetic mecanum and tank, unchanged: 2r = T + W, and 2r = T.
  assert.deepEqual(headingLengths('kinetic', 'mecanum', 'driveEncoders', { trackWidthIn: tw, wheelbaseIn: wb }), { turnDiameterIn: 28 });
  assert.deepEqual(headingLengths('kinetic', 'tank', 'driveEncoders', { trackWidthIn: tw, wheelbaseIn: wb }), { turnDiameterIn: 12 });
  // X-drive (Kinetic, Pedro, Measure only): the half diagonal is the turn radius (KineticProject.effectiveRadiusIn),
  // so 2r = √(T² + W²), never T + W; no wheelbase, unknown.
  for (const profile of ['kinetic', 'template', 'pedro3', 'measure']) {
    assert.deepEqual(headingLengths(profile, 'xdrive', 'driveEncoders', { trackWidthIn: tw, wheelbaseIn: wb }), { turnDiameterIn: 20 }, profile);
  }
  assert.deepEqual(headingLengths('kinetic', 'xdrive', 'driveEncoders', { trackWidthIn: tw }), {});
  // Road Runner 1.0 on an X-drive uses its mecanum kinematics: trackWidth = r, whatever the wheelbase.
  assert.deepEqual(headingLengths('rr1', 'xdrive', 'driveEncoders', { trackWidthIn: 13.75, wheelbaseIn: wb }), { turnDiameterIn: 27.5 });
  // Road Runner 0.5.x: TRACK_WIDTH is the turn radius on mecanum and twice it on tank (rr05.ts rr05Values), never
  // track width plus wheelbase.
  assert.deepEqual(headingLengths('rr05', 'mecanum', 'driveEncoders', { trackWidthIn: 13.75, wheelbaseIn: wb }), { turnDiameterIn: 27.5 });
  assert.deepEqual(headingLengths('rr05', 'mecanum', 'driveEncoders', { trackWidthIn: 13.75 }), { turnDiameterIn: 27.5 });
  assert.deepEqual(headingLengths('rr05', 'tank', 'driveEncoders', { trackWidthIn: 15, wheelbaseIn: wb }), { turnDiameterIn: 15 });
  // A measured turn radius wins on every drive and profile: 2r.
  for (const [profile, drive] of [
    ['kinetic', 'mecanum'],
    ['kinetic', 'xdrive'],
    ['kinetic', 'tank'],
    ['rr05', 'mecanum'],
    ['rr05', 'tank'],
  ]) {
    assert.deepEqual(headingLengths(profile, drive, 'driveEncoders', { turnRadiusIn: 10, trackWidthIn: 99, wheelbaseIn: wb }), { turnDiameterIn: 20 }, `${profile} ${drive}`);
  }
});

test("headingLengths agrees with RAMP_ANGULAR's turn radius on an X-drive (analyze.ts)", () => {
  // analyze.ts gives an X-drive's track width as √((2r)² − W²); headingLengths from that track width gives back 2r.
  const r = 11;
  const wb = 13;
  const tw = Math.sqrt(4 * r * r - wb * wb);
  const out = headingLengths('kinetic', 'xdrive', 'driveEncoders', { trackWidthIn: tw, wheelbaseIn: wb });
  assert.ok(Math.abs(out.turnDiameterIn - 2 * r) < 1e-9, String(out.turnDiameterIn));
});

test('baseParams sends turnDiameterIn and parSeparationIn, and the length this localizer divides by as trackWidthIn for older libraries', () => {
  const enc = blankSetup('mecanum', 'driveEncoders');
  const known = { inPerTick: 0.02, lateralInPerTick: 0.025, trackWidthIn: 14.5, wheelbaseIn: 13, parSeparationIn: 7.5 };
  const p = baseParams(enc, localizerKnowns('kinetic', enc, known)).localizer;
  assert.equal(p.turnDiameterIn, 27.5);
  assert.equal(p.trackWidthIn, 27.5, 'older libraries divide the wheel travel by trackWidthIn');
  assert.equal(p.parSeparationIn, undefined);
  assert.equal(p.inPerTick, 0.02);
  assert.equal(p.lateralInPerTick, 0.025);
  const dw3 = blankSetup('mecanum', 'deadWheels3');
  const q = baseParams(dw3, localizerKnowns('kinetic', dw3, known)).localizer;
  assert.equal(q.parSeparationIn, 7.5);
  assert.equal(q.trackWidthIn, 7.5, 'older libraries divide the pod travel by trackWidthIn');
  const dw3Unknown = baseParams(dw3, localizerKnowns('kinetic', dw3, { inPerTick: 0.002, trackWidthIn: 14.5, wheelbaseIn: 13 })).localizer;
  assert.equal(dw3Unknown.parSeparationIn, undefined);
  assert.equal(dw3Unknown.trackWidthIn, undefined, 'never the robot track width as a pod separation');
  const pin = blankSetup('mecanum', 'pinpoint');
  assert.equal(baseParams(pin, localizerKnowns('kinetic', pin, known)).localizer.trackWidthIn, undefined);
  assert.deepEqual(Object.keys(baseParams(enc, {}).localizer).sort(), ['kind', 'names']);
});

/** kS and kV (volts, in/s) from the forward ramp recorded with the same robot and loop, as the page fits it. */
function forwardKnown(file) {
  const F = loadDriveFixture(file.replace('ramp-angular', 'ramp-forward'));
  const a = analyzeRun(runOf(F), ctxOf(F, 'kinetic'));
  assert.ok(a.ok, `${F.file}: ${a.reason ?? ''}`);
  return { 'kS.V': a.canon['kS.V'], 'kV.Vin': a.canon['kV.Vin'] };
}

test('the turn diameter sent to the robot is twice the plant\'s turn radius, from Kinetic\'s and Road Runner\'s RAMP_ANGULAR', () => {
  for (const f of ofTest('RAMP_ANGULAR')) {
    const T = f.truth;
    const ff = forwardKnown(f.file);
    const want = 2 * T.turnRadiusIn;
    // Kinetic: from the session's turn radius, and from the written track width with the project's wheelbase.
    const k = analyzeRun(runOf(f), ctxOf(f, 'kinetic', { ...ff, wheelbaseIn: T.wheelbaseIn }));
    assert.ok(k.ok, `${f.file}: ${k.reason ?? ''}`);
    const fromRadius = headingLengths('kinetic', T.drive, 'driveEncoders', k.canon).turnDiameterIn;
    const fromTrack = headingLengths('kinetic', T.drive, 'driveEncoders', { trackWidthIn: k.canon.trackWidthIn, wheelbaseIn: T.wheelbaseIn }).turnDiameterIn;
    assert.ok(relErr(fromRadius, want) <= TOL_TRACK, `${f.file}: ${fromRadius} vs ${want}`);
    assert.ok(Math.abs(fromTrack - fromRadius) < 1e-9, `${f.file}: the written track width gives the same diameter`);
    // Road Runner: its own track width meaning (r on mecanum, 2r on tank).
    const ipt = f.truth.localizer === 'driveEncoders' ? T.wheelInPerTick : T.podInPerTick;
    const r = analyzeRun(runOf(f), ctxOf(f, 'rr1', { ...ff, inPerTick: ipt }));
    assert.ok(r.ok, `${f.file} rr1: ${r.reason ?? ''}`);
    const rr = headingLengths('rr1', T.drive, 'driveEncoders', { trackWidthIn: r.canon.trackWidthIn }).turnDiameterIn;
    assert.ok(relErr(rr, want) <= TOL_TRACK, `${f.file} rr1: ${rr} vs ${want}`);
  }
});

test('validationTurnGeometry keeps the wheelbase and makes track + wheelbase the turn diameter', () => {
  assert.deepEqual(validationTurnGeometry(27.5, 13), { trackWidthIn: 14.5, wheelbaseIn: 13 });
  assert.deepEqual(validationTurnGeometry(27.5, undefined), { trackWidthIn: 27.5 - KINETIC_DEFAULT_WHEELBASE_IN, wheelbaseIn: KINETIC_DEFAULT_WHEELBASE_IN });
  assert.deepEqual(validationTurnGeometry(10, 13), { trackWidthIn: 5, wheelbaseIn: 5 }, 'split evenly when the wheelbase is too long');
  assert.equal(validationTurnGeometry(undefined, 13), null);
  assert.equal(validationTurnGeometry(0, 13), null);
});

// ------------------------------------------------------------------------------------------------ RAMP_FORWARD

test('standstillMask: at or below max(0.5 in/s, 2% of the top speed), and not-a-number, counts as not moving', () => {
  assert.equal(standstillLimit([0, 10, 20]), 0.5);
  assert.equal(standstillLimit([0, 50]), 1);
  assert.deepEqual(standstillMask([0, 0.5, 0.51, -1, NaN, 50]), [true, true, true, true, true, false]);
  assert.deepEqual(standstillMask([0, 0.4, 0.6, 0.61, 30]), [true, true, true, false, false]);
});

test('RAMP_FORWARD leaves out the points before the robot moved for Kinetic, Pedro, and Measure, so kV matches the plant', () => {
  const fixtures = ofTest('RAMP_FORWARD');
  assert.ok(fixtures.length >= 6);
  for (const f of fixtures) {
    const run = runOf(f);
    const still = standstillMask(column(run, 'vx'));
    const n = still.filter(Boolean).length;
    assert.ok(n > 5, `${f.file}: the ramp starts at a standstill`);
    for (const profile of ['kinetic', 'pedro3', 'measure']) {
      const a = analyzeRun(run, ctxOf(f, profile));
      assert.ok(a.ok, `${f.file} ${profile}: ${a.reason ?? ''}`);
      const kV = a.canon['kV.Vin'];
      assert.ok(relErr(kV, f.truth.kVVoltsPerInPerS) <= TOL_KV, `${f.file} ${profile}: kV ${kV} vs ${f.truth.kVVoltsPerInPerS}`);
      assert.ok(a.notes.some((x) => /^Left out \d+ points? from before the robot started moving/.test(x)), `${f.file} ${profile}: the note`);
      // The student's own box exclusion of the same points changes nothing.
      const b = analyzeRun(run, ctxOf(f, profile), still);
      assert.equal(b.canon['kV.Vin'], kV);
    }
  }
});

test('RAMP_FORWARD for Road Runner keeps every point, as its tuning page does, and says how to leave the standstill out', () => {
  for (const f of ofTest('RAMP_FORWARD')) {
    const run = runOf(f);
    const ctx = ctxOf(f, 'rr1', { inPerTick: f.truth.wheelInPerTick });
    const a = analyzeRun(run, ctx);
    assert.ok(a.ok, `${f.file}: ${a.reason ?? ''}`);
    const k = analyzeRun(run, ctxOf(f, 'kinetic'));
    assert.ok(a.canon['kV.Vin'] > k.canon['kV.Vin'] * 1.02, `${f.file}: the standstill points pull Road Runner's kV up`);
    assert.ok(a.notes.some((x) => /Road Runner's tuning page keeps them/.test(x) && /press E/.test(x)), `${f.file}: the note`);
    // Excluding them by hand gives the same line as the other profiles.
    const boxed = analyzeRun(run, ctx, standstillMask(column(run, 'vx')));
    assert.ok(Math.abs(boxed.canon['kV.Vin'] - k.canon['kV.Vin']) < 1e-12, `${f.file}: boxed`);
    assert.ok(!boxed.notes.some((x) => /Road Runner's tuning page keeps them/.test(x)), `${f.file}: no note once excluded`);
  }
});

// ------------------------------------------------------------------------------------------------ SPIN_OFFSETS

test('SPIN_OFFSETS writes the offsets solved for the measured turn on every profile; Pedro also sees its half-turn value', () => {
  const fixtures = ofTest('SPIN_OFFSETS');
  assert.ok(fixtures.some((f) => !f.params.hand));
  for (const f of fixtures) {
    for (const profile of ['pedro3', 'kinetic', 'measure']) {
      const a = analyzeRun(runOf(f), ctxOf(f, profile));
      assert.ok(a.ok, `${f.file} ${profile}: ${a.reason ?? ''}`);
      const x = a.values.find((v) => v.key === 'xPodOffset');
      const y = a.values.find((v) => v.key === 'yPodOffset');
      assert.ok(Math.abs(x.value - f.truth.forwardPodY) <= TOL_SPIN_IN, `${f.file} ${profile}: xPodOffset ${x.value} vs ${f.truth.forwardPodY}`);
      assert.ok(Math.abs(y.value - f.truth.strafePodX) <= TOL_SPIN_IN, `${f.file} ${profile}: yPodOffset ${y.value} vs ${f.truth.strafePodX}`);
      assert.ok(a.notes.some((n) => n.startsWith('Solved for the measured ')));
      assert.equal(a.notes.some((n) => n.startsWith("Pedro's tuner")), profile === 'pedro3');
    }
  }
});

// ------------------------------------------------------------------------------------------------ pod separation

/** A synthetic three-dead-wheel angular ramp: turn radius r, left pod at y0, right pod at y1 (raw-reversed when asked). */
function deadWheels3Ramp({ r = 9, y0 = 3.5, y1 = -4, ipt = 0.002, kS = 1, kV = 0.2, flipRight = false } = {}) {
  const columns = ['t', 'p0', 'p1', 'p2', 'p3', 'vbatt', 'gz', 'podv0', 'podv1', 'podv2'];
  const rows = [];
  for (let i = 0; i < 120; i++) {
    const p = 0.05 + 0.005 * i;
    const wheel = Math.max(0, (12 * p - kS) / kV);
    const w = wheel / r;
    const v1 = (-y1 * w) / ipt;
    rows.push([i * 0.02, -p, p, -p, p, 12, w, (-y0 * w) / ipt, flipRight ? -v1 : v1, 0]);
  }
  return { test: 'RAMP_ANGULAR', ok: true, message: null, values: {}, columns, rows };
}

test('RAMP_ANGULAR on three dead wheels gives the parallel pods\' separation for the heading without the IMU, any profile', () => {
  const known = { 'kS.V': 1, 'kV.Vin': 0.2, inPerTick: 0.002, wheelbaseIn: 13 };
  for (const profile of ['kinetic', 'pedro3', 'measure', 'rr1']) {
    for (const flipRight of [false, true]) {
      const a = analyzeRun(deadWheels3Ramp({ flipRight }), { profile, drive: 'mecanum', localizer: 'deadWheels3', known });
      assert.ok(a.ok, `${profile}: ${a.reason ?? ''}`);
      assert.ok(Math.abs(a.canon.parSeparationIn - 7.5) < 1e-6, `${profile} flip ${flipRight}: ${a.canon.parSeparationIn}`);
      assert.deepEqual(headingLengths(profile, 'mecanum', 'deadWheels3', a.canon).parSeparationIn, a.canon.parSeparationIn);
    }
  }
  const noIpt = analyzeRun(deadWheels3Ramp(), { profile: 'kinetic', drive: 'mecanum', localizer: 'deadWheels3', known: { ...known, inPerTick: undefined } });
  assert.equal(noIpt.canon.parSeparationIn, undefined);
  const pinpoint = analyzeRun(deadWheels3Ramp(), { profile: 'kinetic', drive: 'mecanum', localizer: 'pinpoint', known });
  assert.equal(pinpoint.canon.parSeparationIn, undefined);
});

test('RAMP_FORWARD that never drove forward says to check the directions (Kinetic, Pedro, and Measure)', () => {
  const f = ofTest('RAMP_FORWARD')[0];
  const run = runOf(f);
  const vi = run.columns.indexOf('vx');
  const back = { ...run, rows: run.rows.map((r) => r.map((x, j) => (j === vi ? -x : x))) };
  for (const profile of ['kinetic', 'pedro3', 'measure']) {
    const a = analyzeRun(back, ctxOf(f, profile));
    assert.equal(a.ok, false, profile);
    assert.match(a.reason, /did not drive forward/, profile);
  }
});

test('SPIN_OFFSETS refuses a spin close to a whole turn instead of magnifying the error', () => {
  const f = ofTest('SPIN_OFFSETS')[0];
  const run = { ...runOf(f), values: { ...runOf(f).values, dh: (350 * Math.PI) / 180 } };
  for (const localizer of [f.truth.localizer, 'otos']) {
    const a = analyzeRun(run, { ...ctxOf(f, 'pedro3'), localizer });
    assert.equal(a.ok, false, localizer);
    assert.match(a.reason, /whole turn/, localizer);
  }
});
