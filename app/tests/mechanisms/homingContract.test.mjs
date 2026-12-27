// The stall-homing contract: the robot's MechanismTests constants and the generated home() constants
// (java/homeTimeout.ts HOMING) are the same numbers, and the robot's HOLD PROBE result has the fields HoldProbeResult reads.
// Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HOMING, homeTimeout, homingSpeedTps } from '../../src/mechanisms/java/homeTimeout.ts';
import { generateMechanism } from '../../src/mechanisms/codegen.ts';
import { parseMotorCatalog } from '../../shared/motorCatalog.ts';
import { exampleArm, exampleLift } from './codegenExamples.mjs';
import { validArm, validLift } from './helpers.mjs';

const CATALOG = parseMotorCatalog(JSON.parse(readFileSync(new URL('../../shared/motorCatalog.json', import.meta.url), 'utf8'))).motors;

const java = readFileSync(new URL('../../../robot/src/com/kinetic/tuning/MechanismTests.java', import.meta.url), 'utf8');

/** The value of `public static final double NAME = <number>;` in MechanismTests.java. */
function constant(name) {
  const m = new RegExp(`public static final double ${name} = ([0-9.]+);`).exec(java);
  assert.ok(m, `MechanismTests.${name} is declared`);
  return Number(m[1]);
}

test('robot homing constants match the generated home()', () => {
  assert.equal(constant('HOME_VOLTS'), HOMING.volts);
  assert.equal(constant('HOME_STALL_TPS'), HOMING.stallTps);
  assert.equal(constant('HOME_STALL_S'), HOMING.stallS);
  assert.equal(constant('HOME_TIMEOUT_S'), HOMING.timeoutS);
  assert.equal(constant('HOME_TIMEOUT_MAX_S'), HOMING.maxTimeoutS);
  assert.equal(constant('HOME_TRAVEL_MARGIN'), HOMING.travelMargin);
});

/** The robot's MechanismTests.homeTimeoutS rule, before the app rounds up to 0.1 s. */
const robotRule = (travelTicks, peakTps) =>
  Math.min(HOMING.maxTimeoutS, Math.max(HOMING.timeoutS, HOMING.stallS + (HOMING.travelMargin * travelTicks) / peakTps));

/** A lift with this much travel in ticks (kV and kS from the spec example: (1.5 - 0.14) / 0.31 * 112.4 = 493 ticks/s). */
const liftWithTravel = (ticks) => {
  const m = validLift();
  m.calibration = { ...m.calibration, topTicks: ticks };
  return m;
};

test('the homing timeout grows with the travel and stays between 3 and 10 s', () => {
  let last = 0;
  for (const ticks of [200, 1000, 1500, 2000, 3000, 4000, 6000, 20000, 1e6]) {
    const t = homeTimeout(liftWithTravel(ticks));
    assert.equal(t.source, 'gains');
    assert.ok(t.seconds >= last, `${ticks} ticks: ${t.seconds} s is not shorter than ${last} s`);
    assert.ok(t.seconds >= HOMING.timeoutS && t.seconds <= HOMING.maxTimeoutS, `${ticks} ticks: ${t.seconds} s`);
    const rule = robotRule(ticks, t.peakTps);
    assert.ok(t.seconds >= rule && t.seconds - rule < 0.1 + 1e-9, `${ticks} ticks: ${t.seconds} s vs the robot's ${rule} s`);
    last = t.seconds;
  }
  assert.equal(homeTimeout(liftWithTravel(200)).seconds, HOMING.timeoutS, 'a short lift keeps the 3 s minimum');
  assert.equal(homeTimeout(liftWithTravel(1e6)).seconds, HOMING.maxTimeoutS, 'never above 10 s');
  // a 40 in lift at 112.4 ticks/in (4496 ticks) needs more than 3 s at 1.5 V: 0.3 + 1.5 * 4496 / 493 = 14 s, capped
  assert.equal(homeTimeout(liftWithTravel(4496)).seconds, 10);
  assert.ok(homeTimeout(liftWithTravel(2000)).seconds > HOMING.timeoutS, 'a 18 in lift waits longer than 3 s');
});

test('the homing speed: from KS and KV, else the motor, else unknown (3 s)', () => {
  const lift = validLift();
  const s = homingSpeedTps(lift);
  assert.equal(s.source, 'gains');
  assert.ok(Math.abs(s.tps - ((1.5 - 0.14) / 0.31) * 112.4) < 1e-9);
  // no kV yet: the catalog motor's free speed at 1.5 V less kS (goBILDA 312 RPM: 537.7 counts per output turn)
  const untuned = { ...lift, gains: { ...lift.gains, kV: 0 } };
  const motor = CATALOG.find((x) => x.id === lift.physics.motor);
  const fromMotor = homingSpeedTps(untuned, CATALOG);
  assert.equal(fromMotor.source, 'motor');
  assert.ok(Math.abs(fromMotor.tps - (motor.freeRpm / 60) * motor.encoderCountsPerRev * ((1.5 - 0.14) / motor.nominalVolts)) < 1e-9);
  // a typed motor needs no catalog
  const typed = { ...untuned, physics: { ...untuned.physics, motor: null, motorOther: { freeRpm: 300, encoderCountsPerRev: 500, source: 'typed' } } };
  assert.ok(Math.abs(homingSpeedTps(typed).tps - 5 * 500 * (1.36 / 12)) < 1e-9);
  // nothing known: the shortest wait
  assert.equal(homingSpeedTps(untuned), null, 'a catalog motor without the catalog');
  const unknown = homeTimeout(untuned);
  assert.equal(unknown.seconds, HOMING.timeoutS);
  assert.equal(unknown.source, null);
  // kS at or above HOME_VOLTS: it may not move on its own, so no speed
  assert.equal(homingSpeedTps({ ...lift, gains: { ...lift.gains, kS: 1.6 } }), null);
  // no calibration: no travel
  assert.equal(homeTimeout({ ...lift, calibration: null }).seconds, HOMING.timeoutS);
  // a speed at or under HOME_STALL_TPS is not a homing speed (the robot rule)
  const crawl = { ...lift, gains: { ...lift.gains, kV: ((1.5 - 0.14) * 112.4) / HOMING.stallTps } };
  assert.equal(homeTimeout(crawl).seconds, HOMING.timeoutS);
});

test('generated home() waits the sized timeout, with the comment that explains it', () => {
  for (const [name, make] of [['Lift', exampleLift], ['Arm', exampleArm], ['Lift', validLift], ['Arm', validArm]]) {
    const m = make();
    const r = generateMechanism(name, m, { date: '2026-12-05', motors: CATALOG });
    assert.ok(r.ok, r.ok ? '' : r.errors.join('\n'));
    const t = homeTimeout(m, CATALOG);
    const decl = /HOME_TIMEOUT_S = ([0-9.]+);/.exec(r.text);
    assert.ok(decl, `${name}: HOME_TIMEOUT_S is declared`);
    assert.equal(Number(decl[1]), t.seconds, name);
    assert.ok(t.seconds > HOMING.timeoutS, `${name}: the example travel needs longer than 3 s at 1.5 V`);
    assert.match(r.text, /\n {4}\/\/ HOME_TIMEOUT_S = 0\.3 s \+ 1\.5 x the travel \(\d+ ticks\) \/ \d+ ticks\/s \(from KS and KV\), kept within 3 to 10 s\n/);
    assert.match(r.text, /if \(now - homeStartS > HOME_TIMEOUT_S\) \{/);
  }
  // unknown speed: the 3 s minimum and a comment that says why
  const lift = validLift();
  const r = generateMechanism('Lift', { ...lift, physics: { ...lift.physics, motor: null }, gains: { ...lift.gains, kV: 0 } }, { date: '2026-12-05' });
  assert.ok(r.ok, r.ok ? '' : r.errors.join('\n'));
  assert.match(r.text, /HOME_TIMEOUT_S = 3\.0;/);
  assert.match(r.text, /\/\/ HOME_TIMEOUT_S: the shortest wait \(3 s\); the travel or the homing speed was not known when this was written/);
  // the catalog estimate when kV is not known yet
  const est = generateMechanism('Lift', { ...lift, gains: { ...lift.gains, kV: 0 } }, { date: '2026-12-05', motors: CATALOG });
  assert.ok(est.ok, est.ok ? '' : est.errors.join('\n'));
  assert.match(est.text, /ticks\/s \(from the motor\), kept within 3 to 10 s/);
});

test('the robot HOLD PROBE result carries every HoldProbeResult field', () => {
  const probe = readFileSync(new URL('../../../robot/src/com/kinetic/tuning/MechanismHoldProbe.java', import.meta.url), 'utf8');
  for (const key of ['kG', 'kS', 'upVolts', 'downVolts', 'neverFalls', 'springOrTubing', 'checks', 'atFraction']) {
    assert.ok(probe.includes(`"${key}"`), `MechanismHoldProbe writes ${key}`);
  }
});
