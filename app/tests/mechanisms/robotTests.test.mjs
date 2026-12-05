// The Calibrate, Check, and Tune steps' robot tests (item 7a plan A3c; MECHANISM-TOOLS-SPEC §3.6, §4.1, §4.3, §8.3):
// the testStart params, reading each test's result, the calibration from the marks, the direction verdict, the kS and kV
// estimates, the setType carry-over of the motor details, physics.motorOther, and text checks of the step files (STOP by
// button, Esc, or releasing the hold, never Space; per-keystroke edits end their gesture on blur).  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  JOG_POWER_CAP, NUDGE_POWER_CAP, STEP_PAIR_VOLTS, TEST_POWER_CAP, calibrationFromMarks, defaultStepPair, directionVerdict, emptyMechanisms,
  findEntry, ksFromNudge, kvFromStep, latestTicks, mechanismStatus, rampKa, rampPoints, readChecks, readHoldProbe, readNudge,
  readSetpointSteps, reduceMechanisms, reverseMotors, reversedAlone, statusSummary, sweepValue, testParams,
} from '../../src/mechanisms/mechanismStore.ts';
import { newMechanism, parseKinetic } from '../../src/mechanisms/types.ts';
import { SPEC_EXAMPLE, validArm } from './helpers.mjs';
import { fitLine } from '../../src/tuning/characterize/fit.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, 'src', rel), 'utf8');
const T1 = '2026-12-05T10:05:00.000Z';
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

// ------------------------------------------------------------------------------------------------ params

test('testParams: the kinetic object, name, gravity, and limits with the power cap', () => {
  const p = testParams('Lift', structuredClone(SPEC_EXAMPLE), { voltsPerS: 1 });
  assert.equal(p.name, 'Lift');
  assert.equal(p.type, 'lift');
  assert.equal(p.gravity, 'STATIC');
  assert.equal(p.voltsPerS, 1);
  assert.equal(p.ticksPerUnit, 112.4);
  assert.deepEqual(p.limits, { powerCap: TEST_POWER_CAP, min: 0.8, max: 27.2 });
  assert.deepEqual(p.motors, SPEC_EXAMPLE.motors);
});

test('testParams: the cap never goes above the mechanism max power or the kind cap', () => {
  const m = structuredClone(SPEC_EXAMPLE);
  m.limits.maxPower = 0.25;
  assert.equal(testParams('Lift', m).limits.powerCap, 0.25);
  assert.equal(testParams('Lift', structuredClone(SPEC_EXAMPLE), {}, NUDGE_POWER_CAP).limits.powerCap, NUDGE_POWER_CAP);
  assert.equal(testParams('Lift', structuredClone(SPEC_EXAMPLE), {}, JOG_POWER_CAP).limits.powerCap, JOG_POWER_CAP);
  const extra = testParams('Lift', structuredClone(SPEC_EXAMPLE), { limits: { timeoutS: 90 } });
  assert.equal(extra.limits.timeoutS, 90);
  assert.equal(extra.limits.min, 0.8, 'extra limits merge with the soft limits');
});

test('testParams: no soft limits or ticks per unit before a calibration; ticks units are 1 tick per unit', () => {
  const fresh = { ...newMechanism('lift'), motors: [{ name: 'lift', direction: 'FORWARD', encoder: true }] };
  const p = testParams('Lift', fresh);
  assert.equal('ticksPerUnit' in p, false);
  assert.deepEqual(p.limits, { powerCap: TEST_POWER_CAP });
  const ticks = testParams('Spin', { ...newMechanism('flywheel'), units: 'ticks' });
  assert.equal(ticks.ticksPerUnit, 1);
  assert.equal(ticks.limits.min, undefined, 'spinning types have no position limits');
});

test('testParams: a spinning type sends its typed ticks per wheel turn without a calibration', () => {
  const wheel = { ...newMechanism('flywheel'), units: 'rev', ticksPerUnit: 28, motors: [{ name: 'launcher', direction: 'FORWARD', encoder: true }] };
  assert.equal(wheel.calibration ?? null, null);
  assert.equal(testParams('Launcher', wheel).ticksPerUnit, 28, 'SETPOINT_RUN refuses speeds in rev/s without it');
  assert.equal('ticksPerUnit' in testParams('Launcher', { ...wheel, ticksPerUnit: null }), false);
});

// ------------------------------------------------------------------------------------------------ calibrate

test('calibrationFromMarks: needs Zero, Top far enough apart, and the travel', () => {
  const none = { zero: null, top: null, horizontal: null };
  assert.match(calibrationFromMarks(none, 'in', 20, T1).why, /Mark zero/);
  assert.match(calibrationFromMarks({ ...none, zero: 0 }, 'in', 20, T1).why, /Mark top/);
  assert.match(calibrationFromMarks({ ...none, zero: 0, top: 10 }, 'in', 20, T1).why, /20 ticks/);
  assert.match(calibrationFromMarks({ ...none, zero: 0, top: 3000 }, 'in', null, T1).why, /how far/);
  const ok = calibrationFromMarks({ zero: 100, top: 3100, horizontal: null }, 'in', 25, T1);
  assert.equal(ok.ok, true);
  assert.equal(ok.ticksPerUnit, 120);
  assert.equal(ok.travelTicks, 3000);
  assert.deepEqual(ok.calibration, { zeroTicks: 100, topTicks: 3100, encoderSign: 1, horizontalTicks: null, measuredAt: T1 });
});

test('calibrationFromMarks: ticks going down toward Top give encoder sign -1; ticks units need no travel', () => {
  const r = calibrationFromMarks({ zero: 0, top: -1800, horizontal: -900 }, 'ticks', null, T1);
  assert.equal(r.ok, true);
  assert.equal(r.calibration.encoderSign, -1);
  assert.equal(r.calibration.horizontalTicks, -900);
  assert.equal(r.ticksPerUnit, 1);
  assert.equal(sweepValue('ticks', r.ticksPerUnit, r.travelTicks), 1800);
  assert.equal(sweepValue('deg', 10, 1800), 10);
});

test('latestTicks: the live position, else the last sample row', () => {
  assert.equal(latestTicks({ positionTicks: 42 }, null, []), 42);
  assert.equal(latestTicks({}, ['tNanos', 'position'], [[0, 1], [1, 7]]), 7);
  assert.equal(latestTicks(null, ['tNanos'], [[0]]), null);
});

// ------------------------------------------------------------------------------------------------ check

const NUDGE = {
  runs: [
    { motors: ['liftLeft'], breakawayPower: 0.06, moved: true, upTicks: 40, direction: 'up' },
    { motors: ['liftRight'], breakawayPower: 0.07, moved: true, upTicks: -35, direction: 'reversed' },
    { motors: ['liftLeft', 'liftRight'], breakawayPower: 0.04, moved: true, upTicks: 80, direction: 'up' },
  ],
  encoderAlive: true, direction: 'up', diverged: false, divergencePct: 4, driftTicks: 1, thresholdTicks: 8,
};

test('readNudge and reversedAlone: the follower that pushes the other way', () => {
  const r = readNudge(NUDGE);
  assert.equal(r.runs.length, 3);
  assert.equal(r.encoderAlive, true);
  assert.equal(r.direction, 'up');
  assert.deepEqual(reversedAlone(r), ['liftRight']);
  assert.equal(readNudge({}), null);
  assert.deepEqual(reversedAlone({ ...r, direction: 'none' }), []);
});

test('directionVerdict: confirmed, reverse, disagree, and no move; never a silent flip', () => {
  assert.equal(directionVerdict('up', 'right'), 'confirmed');
  assert.equal(directionVerdict('reversed', 'wrong'), 'reverse');
  assert.equal(directionVerdict('up', 'wrong'), 'disagree');
  assert.equal(directionVerdict('reversed', 'right'), 'disagree');
  assert.equal(directionVerdict('up', 'still'), 'disagree');
  assert.equal(directionVerdict('none', 'right'), 'disagree');
  assert.equal(directionVerdict('none', 'still'), 'noMove');
});

test('reverseMotors: all, or only the named ones', () => {
  const all = reverseMotors(SPEC_EXAMPLE.motors);
  assert.deepEqual(all.map((m) => m.direction), ['REVERSE', 'FORWARD']);
  const one = reverseMotors(SPEC_EXAMPLE.motors, ['liftRight']);
  assert.deepEqual(one.map((m) => m.direction), ['FORWARD', 'FORWARD']);
  assert.equal(one[1].follower, true, 'the rest of the motor is kept');
});

test('readChecks: lines in order with counts; unknown results are skipped', () => {
  const r = readChecks({
    checks: [
      { id: 'runMode', result: 'pass', message: 'RUN_WITHOUT_ENCODER', modes: { liftLeft: 'RUN_WITHOUT_ENCODER', liftRight: 7 } },
      { id: 'direction', result: 'warn', message: 'Nudge read after settling' },
      { id: 'stall', result: 'fail', message: 'Stalled' },
      { id: 'servo', result: 'odd', message: '' },
    ],
  });
  assert.deepEqual(r.lines.map((l) => l.result), ['pass', 'warn', 'fail', 'skip']);
  assert.deepEqual(r.lines[0].modes, { liftLeft: 'RUN_WITHOUT_ENCODER', liftRight: null });
  assert.deepEqual([r.passed, r.warnings, r.failed], [1, 1, 1]);
  assert.deepEqual(readChecks(null).lines, []);
});

// ------------------------------------------------------------------------------------------------ tune

test('readHoldProbe: kG and kS never below zero; nothing measured is null', () => {
  const r = readHoldProbe({
    kG: 0.62, kS: -0.01, upVolts: 0.63, downVolts: 0.61, neverFalls: false, springOrTubing: true,
    checks: [{ atFraction: 0.25, kG: 0.6 }, { atFraction: 'x', kG: 1 }],
  });
  assert.equal(r.kG, 0.62);
  assert.equal(r.kS, 0);
  assert.equal(r.springOrTubing, true);
  assert.deepEqual(r.checks, [{ atFraction: 0.25, kG: 0.6 }]);
  assert.equal(readHoldProbe({ kG: 1 }), null);
});

test('kvFromStep: (volts − kS − gravity) / speed in units per second', () => {
  const lift = structuredClone(SPEC_EXAMPLE); // kS 0.14, kG 0.62 STATIC, 112.4 ticks per inch
  close(kvFromStep({ volts: 3, peakTps: 1124, direction: 1 }, lift), (3 - 0.14 - 0.62) / 10);
  close(kvFromStep({ volts: 3, peakTps: 1124, direction: -1 }, lift), (3 - 0.14 + 0.62) / 10);
  const arm = validArm(); // cosine gravity is left out
  close(kvFromStep({ volts: 2, peakTps: 400 }, arm), (2 - 0.2) / 40);
  assert.equal(kvFromStep({ volts: 0.5, peakTps: 1124 }, lift), null, 'not positive');
  assert.equal(kvFromStep({ volts: 3, peakTps: 0 }, lift), null, 'did not move');
});

test('ksFromNudge: smallest breakaway of the runs that moved, in volts', () => {
  close(ksFromNudge(NUDGE), 0.04 * 12);
  close(ksFromNudge({ ...NUDGE, batteryStartV: 13 }), 0.04 * 13);
  assert.equal(ksFromNudge({ runs: [{ motors: ['a'], breakawayPower: 0.3, moved: false }] }), null);
  assert.equal(ksFromNudge({}), null);
});

test('rampPoints: speed from position against |volts|, ramp phases only, reverse mirrored', () => {
  const columns = ['tNanos', 'power', 'batteryVolts', 'appliedVolts', 'position', 'velocity', 'aux1', 'aux2'];
  const rows = [];
  let pos = 0;
  const dt = 0.02;
  // forward ramp at 1000 ticks/s (100 rev/s at 10 ticks/rev), a coast, then reverse at -1000 ticks/s
  const phases = [
    [1, 3, 1000, 40],
    [2, 0, 0, 20],
    [3, -3, -1000, 40],
  ];
  let t = 0;
  for (const [phase, volts, speed, n] of phases) {
    for (let i = 0; i < n; i++) {
      rows.push([Math.round(t * 1e9), volts / 12, 12, volts, pos, speed, phase, 0]);
      t += dt;
      pos += speed * dt;
    }
  }
  const pts = rampPoints(columns, rows, 10);
  assert.ok(pts.x.length > 40, `${pts.x.length} points`);
  assert.equal(pts.x.length, pts.y.length);
  assert.ok(pts.y.every((y) => y === 3));
  assert.ok(pts.x.every((x) => x > 0), 'reverse points are mirrored');
  const mid = pts.x.filter((x) => Math.abs(x - 100) < 1);
  assert.ok(mid.length > pts.x.length / 2, 'steady points read 100 units/s');
  assert.deepEqual(rampPoints(null, rows, 10), { x: [], y: [] });
  assert.deepEqual(rampPoints(columns, rows, 0), { x: [], y: [] });
});

test('rampKa: a flywheel ramp line starts at kS once the volts that accelerated the wheel are left out', () => {
  // synthetic flywheel fixtures (KvKaPlant, kS 0.15, kV 0.12, kA 0.02 per rev; the motor one from the catalog): at 1.5 V/s
  // the wheel keeps accelerating by about rate / kV, so the plain line reads kS + kA·rate/kV, more than twice kS
  const dir = path.join(APP, 'tests', 'fixtures', 'characterize');
  for (const file of ['flywheel-ramp-dt20.json', 'flywheel-ramp-dt5.json', 'flywheel-ramp-dt50.json', 'flywheel-ramp-motor-dt20.json', 'flywheel-ramp-wrap-dt20.json']) {
    const f = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const tpu = f.params.ticksPerUnit;
    const plain = fitLine(...Object.values(rampPoints(f.columns, f.rows, tpu)));
    assert.ok(plain.intercept > 1.4 * f.truth.kS, `${file}: the plain line's kS ${plain.intercept} is biased high`);
    const kA = rampKa(f.columns, f.rows, tpu);
    assert.ok(kA != null && Math.abs(kA - f.truth.kA) <= 0.05 * f.truth.kA, `${file}: kA ${kA} vs ${f.truth.kA}`);
    const fit = fitLine(...Object.values(rampPoints(f.columns, f.rows, tpu, 1, 0, kA)));
    assert.ok(Math.abs(fit.intercept - f.truth.kS) <= 0.05 * f.truth.kS, `${file}: kS ${fit.intercept} vs ${f.truth.kS}`);
    assert.ok(Math.abs(fit.slope - f.truth.kV) <= 0.05 * f.truth.kV, `${file}: kV ${fit.slope} vs ${f.truth.kV}`);
  }
  assert.equal(rampKa(null, [], 28), null);
});

/**
 * A KvKa wheel on MechanismTests' RAMP (ramp to the 0.4 cap, 0.5 s braked coast, reverse, coast) logged one row per
 * jittered loop, with floor-quantized encoder counts and a seeded jitter so the run is the same every time.
 */
function syntheticRamp({ kS = 0.15, kV = 0.12, kA, tpu, rate, battery = 12.5, cap = 0.4, dt = 0.02, seed = 1 }) {
  let s = seed;
  const rand = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const rows = [];
  let t = 0, pos = 0, vel = 0, phase = 1, volts = 0, inPhase = 0;
  const step = (V, span) => {
    for (let k = 0, n = Math.ceil(span / 0.001), h = span / n; k < n; k++) {
      if (vel === 0 && Math.abs(V) <= kS) continue;
      const nv = vel + ((V - kS * Math.sign(vel || V) - kV * vel) / kA) * h;
      vel = vel !== 0 && Math.sign(nv) !== Math.sign(vel) && Math.abs(V) <= kS ? 0 : nv;
      pos += vel * h;
    }
  };
  while (phase <= 4) {
    const span = dt * (0.8 + 0.4 * rand());
    let V = 0;
    if (phase === 1 || phase === 3) {
      volts += rate * span;
      if (volts >= cap * battery) { phase++; inPhase = 0; volts = 0; } else V = (phase === 1 ? 1 : -1) * volts;
    } else if (inPhase >= 0.5) { phase++; inPhase = 0; }
    if (phase > 4) break;
    step(V, span);
    t += span;
    inPhase += span;
    rows.push([Math.round(t * 1e9), V / battery, battery, V, Math.floor(pos * tpu), 0, phase, V]);
  }
  return { columns: ['tNanos', 'power', 'batteryVolts', 'appliedVolts', 'position', 'velocity', 'aux1', 'aux2'], rows };
}

test('rampKa: a heavy wheel on the slowest ramp keeps its kA though count steps pull R² down', () => {
  // τ = kA/kV = 2.5 s at 0.25 V/s (the page's minimum), 28 counts per rev: the plain line reads kS about 4x too high
  const tpu = 28;
  const r = syntheticRamp({ kA: 0.3, tpu, rate: 0.25 });
  const plain = fitLine(...Object.values(rampPoints(r.columns, r.rows, tpu)));
  assert.ok(plain.intercept > 0.5, `the plain line's kS ${plain.intercept} is biased high`);
  const kA = rampKa(r.columns, r.rows, tpu);
  assert.ok(kA != null && Math.abs(kA - 0.3) <= 0.05 * 0.3, `kA ${kA} vs 0.3`);
  const fit = fitLine(...Object.values(rampPoints(r.columns, r.rows, tpu, 1, 0, kA)));
  assert.ok(Math.abs(fit.intercept - 0.15) <= 0.03, `kS ${fit.intercept} vs 0.15`);
  assert.ok(Math.abs(fit.slope - 0.12) <= 0.05 * 0.12, `kV ${fit.slope} vs 0.12`);
});

test('rampKa: a run stopped after the forward ramp and coast still gives kA', () => {
  const f = JSON.parse(fs.readFileSync(path.join(APP, 'tests', 'fixtures', 'characterize', 'flywheel-ramp-dt20.json'), 'utf8'));
  const tpu = f.params.ticksPerUnit;
  const phase = f.columns.indexOf('aux1');
  const rows = f.rows.slice(0, f.rows.findIndex((x) => x[phase] === 3));
  const kA = rampKa(f.columns, rows, tpu);
  assert.ok(kA != null && Math.abs(kA - f.truth.kA) <= 0.05 * f.truth.kA, `kA ${kA} vs ${f.truth.kA}`);
});

test('readSetpointSteps and defaultStepPair', () => {
  const steps = readSetpointSteps({
    steps: [{ setpoint: 7.4, start: 0.8, timeToTargetS: 0.6, overshoot: 0.2, finalError: 0.01, reached: true }, { setpoint: 20 }],
  });
  assert.deepEqual(steps[0], { setpoint: 7.4, timeToTarget: 0.6, overshoot: 0.2, finalError: 0.01, reached: true });
  assert.equal(steps[1].reached, false);
  assert.equal(steps[1].timeToTarget, null);
  assert.deepEqual(defaultStepPair(structuredClone(SPEC_EXAMPLE)), [7.4, 20.6]);
  assert.deepEqual(defaultStepPair(newMechanism('flywheel')), [750, 1500]);
  // with a fitted kV the faster speed needs STEP_PAIR_VOLTS, inside the tests' 40% power cap at 12 V
  const fly = newMechanism('flywheel');
  const [, top] = defaultStepPair({ ...fly, gains: { ...fly.gains, kS: 0.3, kV: 0.004 } });
  assert.ok(Math.abs(0.3 + 0.004 * top - STEP_PAIR_VOLTS) < 0.01, `top ${top}`);
  assert.ok(0.3 + 0.004 * top < TEST_POWER_CAP * 12, 'reachable under the power cap');
  // a stiff roller whose NUDGE kS is past STEP_PAIR_VOLTS gets the fixed pair, never negative or near-zero speeds
  const roller = newMechanism('roller');
  assert.deepEqual(defaultStepPair({ ...roller, units: 'ticks', gains: { ...roller.gains, kS: 4.0, kV: 0.002 } }), [750, 1500]);
  assert.equal(defaultStepPair(newMechanism('servo')), null);
  assert.equal(defaultStepPair(newMechanism('lift')), null, 'no soft limits yet');
});

// ------------------------------------------------------------------------------------------------ store fixes

const loadLift = (kinetic) => reduceMechanisms(emptyMechanisms(), { type: 'load', mechanisms: [{ name: 'Lift', kinetic }] });

test('setType keeps the motor model, gearing, and spool between motor types', () => {
  const k = structuredClone(SPEC_EXAMPLE);
  k.physics.motor = null;
  k.physics.motorOther = { freeRpm: 6000, encoderCountsPerRev: 28, source: 'typed' };
  k.physics.gearing = 3.7;
  const s = reduceMechanisms(loadLift(k), { type: 'setType', name: 'Lift', mechType: 'flywheel', at: T1 });
  const m = findEntry(s, 'Lift').kinetic;
  assert.equal(m.type, 'flywheel');
  assert.equal(m.physics.gearing, 3.7);
  assert.deepEqual(m.physics.motorOther, { freeRpm: 6000, encoderCountsPerRev: 28, source: 'typed' });
  assert.equal(m.physics.spoolDiameterIn, 1.5);
  assert.equal(m.physics.motorCount, 2);
  const arm = findEntry(reduceMechanisms(loadLift(structuredClone(SPEC_EXAMPLE)), { type: 'setType', name: 'Lift', mechType: 'arm', at: T1 }), 'Lift').kinetic;
  assert.equal(arm.physics.motor, 'gobilda-5203-312');
  const servo = findEntry(reduceMechanisms(loadLift(structuredClone(SPEC_EXAMPLE)), { type: 'setType', name: 'Lift', mechType: 'servo', at: T1 }), 'Lift').kinetic;
  assert.equal(servo.physics.motor, null, 'a servo has no motor');
});

test('physics.motorOther: a typed motor round-trips; a bad one is warned and dropped', () => {
  const k = structuredClone(SPEC_EXAMPLE);
  k.physics.motor = null;
  k.physics.motorOther = { freeRpm: 435, encoderCountsPerRev: null, source: 'typed' };
  const ok = parseKinetic(k);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value.physics.motorOther, { freeRpm: 435, encoderCountsPerRev: null, source: 'typed' });
  assert.deepEqual(ok.warnings, []);
  const bad = structuredClone(SPEC_EXAMPLE);
  bad.physics.motorOther = { freeRpm: -5, encoderCountsPerRev: 28, source: 'typed' };
  const r = parseKinetic(bad);
  assert.equal(r.ok, true);
  assert.equal(r.value.physics.motorOther, undefined);
  assert.ok(r.warnings.some((w) => /physics\.motorOther/.test(w)), r.warnings.join('; '));
});

test('status: a mechanism without its devices is not Calibrated, Checked, or Tuned yet ("Next: Devices")', () => {
  const k = { ...newMechanism('lift') };
  const st = mechanismStatus(findEntry(loadLift(k), 'Lift'));
  assert.equal(st.devices, 'todo');
  assert.match(statusSummary(st), /Next: Devices/);
});

// ------------------------------------------------------------------------------------------------ step files

const STEPS = ['CalibrateStep', 'CheckStep', 'TuneStep'];

test('the page shows the Calibrate, Check, Tune, and Save steps with no placeholder left', () => {
  const page = read('pages/MechanismsPage.tsx');
  for (const s of STEPS) assert.match(page, new RegExp(`import \\{ ${s} \\} from './mechanisms/${s}'`));
  assert.match(page, /shown === 'calibrate' \|\| shown === 'check' \|\| shown === 'tune'/);
  assert.match(page, /<SaveStep\s/);
  assert.doesNotMatch(page, /LaterStep|not in this version of Kinetic yet/);
  assert.match(page, /onEndGesture=\{endEditGesture\}/);
  assert.match(page, /endGesture\('project'\)/);
});

test('the tests run through the shared test session and controls; STOP is the button, Esc, or releasing the hold', () => {
  const card = read('pages/mechanisms/TestCard.tsx');
  assert.match(card, /<TestControls[\s\S]*?holdToRun=\{p\.powered\}/);
  assert.match(card, /useTestSession/);
  assert.match(card, /MECHANISM_TUNING_OPMODE/, 'gated on Kinetic Mechanism Tuning');
  assert.match(card, /TEST_BATTERY_BLOCK_V/, 'gated on the battery');
  assert.match(card, /competition/i);
  for (const f of ['TestCard', ...STEPS]) {
    const src = read(`pages/mechanisms/${f}.tsx`);
    assert.doesNotMatch(src, /key === ' '|'Space'|"Space"|code === 'Space'/, `${f} never stops on Space`);
    assert.doesNotMatch(src, /#[0-9a-fA-F]{3,8}\b|rgba?\(/, `${f} has no hard-coded colors`);
  }
  // The page column's controls own the page-level Esc (a card's own controls do not add a second handler)
  assert.match(card, /escToStop=\{false\}/);
  // and its fault card, so a fault shows and is announced (role=alert) once.
  assert.match(card, /showFault=\{false\}/);
  assert.match(read('pages/MechanismsPage.tsx'), /<TestControls \/>/);
});

test('every per-keystroke edit ends its gesture when the field loses focus', () => {
  const files = ['pages/mechanisms/DevicesStep.tsx', 'pages/mechanisms/TuneStep.tsx'];
  for (const f of files) {
    const src = read(f);
    const gestures = [...src.matchAll(/onChange=\{[^\n]*`?(motor-\$\{i\}-name|'servo'|'limitSwitch'|'feed'|setpoint-\$\{i\}-name)/g)];
    assert.ok(gestures.length > 0, `${f} has gesture edits`);
    for (const g of gestures) {
      const after = src.slice(g.index, g.index + 400);
      assert.match(after, /onBlur=\{onEndGesture\}/, `${f}: ${g[1]} ends its gesture on blur`);
    }
  }
});

test('Tune names each type\'s procedure; Calibrate and Check name theirs', () => {
  const tune = read('pages/mechanisms/TuneStep.tsx');
  for (const t of ['HOLD_PROBE', 'STEP', 'SETPOINT_RUN', 'RAMP', 'NUDGE', 'CHECKS']) assert.match(tune, new RegExp(`test="${t}"`));
  assert.match(tune, /ScatterFit/);
  // 7a A2b: the live graph is the mechanismResponse or flywheelResponse graph preset (lines found by role).
  assert.doesNotMatch(tune, /TODO\(7a A2b\)/);
  assert.match(tune, /mechanismResponse\(topics, name\)/);
  assert.match(tune, /flywheelResponse\(topics, name\)/);
  assert.doesNotMatch(tune, /`\$\{name\}\/(Setpoint|Measured|Output)`/, 'no topic name built from the mechanism name');
  assert.doesNotMatch(read('pages/mechanisms/TestCard.tsx'), /TODO\(7a A2b\)/);
  const cal = read('pages/mechanisms/CalibrateStep.tsx');
  for (const t of ['SWEEP', 'JOG']) assert.match(cal, new RegExp(`test="${t}"`));
  const check = read('pages/mechanisms/CheckStep.tsx');
  for (const t of ['NUDGE', 'CHECKS']) assert.match(check, new RegExp(`test="${t}"`));
});

test('mechanisms.css uses theme tokens only and never clips text', () => {
  const css = read('pages/mechanisms/mechanisms.css');
  for (const c of ['.mx-test', '.mx-test-head', '.mx-test-badge', '.mx-verdict', '.mx-table-wrap', '.mx-setpoint', '.mx-graph']) {
    assert.ok(css.includes(`${c} {`) || css.includes(`${c},`), `${c} is styled`);
  }
  assert.match(css, /\.mx-table-wrap \{[^}]*overflow-x: auto/);
});
