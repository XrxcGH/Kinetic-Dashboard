// Mechanism setup validation (MECHANISM-TOOLS-SPEC §4.2.1).  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMechanism } from '../../src/mechanisms/types.ts';
import {
  JAVA_KEYWORDS, PROFILE_SUPPLY_VOLTS, floorSig, hasErrors, isJavaIdentifier, maxAbsCos, maxAchievableAcceleration,
  maxAchievableVelocity, nameProblem, proposeSoftLimits, setpointNameProblem, suggestProfile, sweepSpread,
  validateMechanism, worstGravityVolts,
} from '../../src/mechanisms/validate.ts';
import { errorsOf, fieldsOf, validArm, validLift, warningsOf } from './helpers.mjs';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const errorFields = (issues) => fieldsOf(errorsOf(issues));

test('a complete lift and a complete arm pass', () => {
  assert.deepEqual(validateMechanism('Lift', validLift()), []);
  assert.deepEqual(validateMechanism('Arm', validArm()), []);
});

test('names: Java identifiers, no keywords, unique ignoring case', () => {
  for (const ok of ['Lift', 'intakeArm', 'Lift2', '_slide', '$x']) assert.equal(nameProblem(ok), null, ok);
  assert.match(nameProblem('class'), /keyword/);
  assert.match(nameProblem('2Lift'), /Start the name with a letter/);
  assert.match(nameProblem('my lift'), /no spaces/);
  assert.match(nameProblem('Lift-A'), /letters, digits, and underscores/);
  assert.match(nameProblem(' '), /Give the mechanism a name/);
  for (const k of ['int', 'true', 'null', 'var', 'record', '_']) assert.ok(JAVA_KEYWORDS.has(k), k);
  assert.equal(isJavaIdentifier('Lift'), true);
  assert.equal(isJavaIdentifier('enum'), false);
  const dup = validateMechanism('lift', validLift(), { others: [{ name: 'Lift', kinetic: null }] });
  assert.deepEqual(errorFields(dup), ['name']);
  assert.match(errorsOf(dup)[0].message, /capital letters/);
});

test('setpoint names: uppercase Java constants, unique', () => {
  assert.equal(setpointNameProblem('HIGH'), null);
  assert.equal(setpointNameProblem('LOW_BASKET2'), null);
  assert.match(setpointNameProblem('high'), /capital letters/);
  assert.match(setpointNameProblem('2HIGH'), /starting with a letter/);
  assert.match(setpointNameProblem(''), /Give the setpoint a name/);
  const m = validLift();
  m.setpoints = [{ name: 'HIGH', value: 10 }, { name: 'HIGH', value: 20 }, { name: 'mid', value: 5 }];
  const issues = validateMechanism('Lift', m);
  assert.deepEqual(errorFields(issues), ['setpoints[1].name', 'setpoints[2].name']);
});

test('setpoints must sit inside the soft limits (or the servo range)', () => {
  const m = validLift();
  m.setpoints.push({ name: 'TOO_HIGH', value: 27.5 }, { name: 'BELOW', value: 0.5 });
  const issues = validateMechanism('Lift', m);
  assert.deepEqual(errorFields(issues), ['setpoints[3].value', 'setpoints[4].value']);
  assert.match(errorsOf(issues)[0].message, /outside the soft limits \(0\.8 to 27\.2\)/);
});

test('motors: one leader, exactly one encoder motor for position types', () => {
  const none = validLift();
  none.motors = [];
  assert.match(errorsOf(validateMechanism('Lift', none))[0].message, /Add the lift's motor/);

  const noEnc = validLift();
  noEnc.motors[0].encoder = false;
  assert.match(errorsOf(validateMechanism('Lift', noEnc))[0].message, /Mark the one motor whose encoder/);

  const twoEnc = validLift();
  twoEnc.motors[1].encoder = true;
  assert.match(errorsOf(validateMechanism('Lift', twoEnc))[0].message, /exactly one encoder motor \(2 are marked\)/);

  const allFollow = validLift();
  allFollow.motors[0].follower = true;
  assert.ok(errorsOf(validateMechanism('Lift', allFollow)).some((i) => /must lead/.test(i.message)));

  const fly = { ...newMechanism('flywheel'), motors: [{ name: 'shooter', direction: 'FORWARD' }] };
  const fi = validateMechanism('Shooter', fly);
  assert.equal(hasErrors(fi), false);
  assert.match(warningsOf(fi)[0].message, /needs an encoder/);

  const roller = { ...newMechanism('roller'), motors: [{ name: 'intake', direction: 'REVERSE' }] };
  assert.deepEqual(validateMechanism('Intake', roller), []);
  // a roller may run on continuous-rotation servos, which the configuration lists as servos
  assert.deepEqual(validateMechanism('Intake', roller, { live: { motors: [], servos: ['intake'], digital: [] } }), []);
  const lift = validLift();
  assert.match(errorsOf(validateMechanism('Lift', lift, { live: { motors: ['liftLeft'], servos: ['liftRight'], digital: ['liftDown'] } }))[0].message, /No motor named "liftRight"/);
});

test('devices: listed once, present when connected, shared ones warned', () => {
  const twice = validLift();
  twice.motors[1].name = 'liftLeft';
  assert.ok(errorsOf(validateMechanism('Lift', twice)).some((i) => /listed twice/.test(i.message)));

  const live = { motors: ['liftLeft'], servos: [], digital: [] };
  const missing = validateMechanism('Lift', validLift(), { live });
  assert.deepEqual(errorFields(missing), ['motors[1]', 'limitSwitch']);
  assert.match(errorsOf(missing)[0].message, /No motor named "liftRight"/);
  assert.match(errorsOf(missing)[1].message, /No digital device named "liftDown"/);

  const other = { name: 'Climb', kinetic: { ...newMechanism('lift'), motors: [{ name: 'liftRight', direction: 'FORWARD', encoder: true }] } };
  const shared = validateMechanism('Lift', validLift(), { others: [other] });
  assert.equal(hasErrors(shared), false);
  assert.match(warningsOf(shared)[0].message, /already used by Climb/);
});

test('calibration: travel positive, two sweeps within 3%', () => {
  const flat = validLift();
  flat.calibration.topTicks = 0;
  assert.ok(errorsOf(validateMechanism('Lift', flat)).some((i) => /did not move/.test(i.message)));

  const none = validLift();
  none.calibration = null;
  none.ticksPerUnit = null;
  assert.ok(errorFields(validateMechanism('Lift', none)).includes('calibration'));
  assert.ok(errorFields(validateMechanism('Lift', none)).includes('ticksPerUnit'));
  assert.match(errorsOf(validateMechanism('Lift', none)).find((i) => i.field === 'ticksPerUnit').message, /in inches,/);

  near(sweepSpread([100, 103]), 3 / 101.5);
  assert.equal(sweepSpread([100]), 0);
  assert.equal(hasErrors(validateMechanism('Lift', validLift(), { sweeps: [112.4, 113.0] })), false);
  const bad = validateMechanism('Lift', validLift(), { sweeps: [112.4, 118] });
  assert.deepEqual(errorFields(bad), ['calibration']);
  assert.match(errorsOf(bad)[0].message, /disagree by 4\.9%/);
  assert.match(warningsOf(validateMechanism('Lift', validLift(), { sweeps: [112.4] }))[0].message, /Sweep once more/);
});

test('soft limits: proposed 3% inside, must sit inside the sweep', () => {
  const p = proposeSoftLimits(validLift());
  const travel = 3147 / 112.4;
  near(p.min, travel * 0.03);
  near(p.max, travel * 0.97);
  const m = validLift();
  m.limits = { ...p, maxPower: 1 };
  m.setpoints = [{ name: 'LOW', value: 10 }];
  assert.deepEqual(validateMechanism('Lift', m), []);

  m.limits = { min: -1, max: 20, maxPower: 1 };
  assert.match(errorsOf(validateMechanism('Lift', m))[0].message, /inside the sweep \(0 to 28/);
  m.limits = { min: 10, max: 5, maxPower: 1 };
  assert.match(errorsOf(validateMechanism('Lift', m))[0].message, /lower soft limit must be below/);
  m.limits = { min: 0.1, max: 20, maxPower: 1 };
  m.setpoints = [];
  const close = validateMechanism('Lift', m);
  assert.equal(hasErrors(close), false);
  assert.match(warningsOf(close)[0].message, /proposes 3% inside/);
  m.limits = { min: 1, max: 20, maxPower: 1.5 };
  assert.deepEqual(errorFields(validateMechanism('Lift', m)), ['limits.maxPower']);
  m.limits = null;
  assert.deepEqual(errorFields(validateMechanism('Lift', m)), ['limits']);
});

test('homing: required for position types; a limit switch needs one; zero here is warned', () => {
  const m = validLift();
  m.homing = null;
  assert.deepEqual(errorFields(validateMechanism('Lift', m)), ['homing']);
  m.homing = 'limitSwitch';
  m.limitSwitch = null;
  assert.deepEqual(errorFields(validateMechanism('Lift', m)), ['homing']);
  m.homing = 'zeroHere';
  const z = validateMechanism('Lift', m);
  assert.equal(hasErrors(z), false);
  assert.match(warningsOf(z)[0].message, /Zero here trusts/);
});

test('gains: nonnegative, gravity model fits the type', () => {
  const m = validLift();
  m.gains.kS = -0.1;
  m.gains.kD = Number.NaN;
  assert.deepEqual(errorFields(validateMechanism('Lift', m)), ['gains.kD', 'gains.kS']);
  const g = validLift();
  g.gains.gravity = 'COSINE';
  assert.deepEqual(errorFields(validateMechanism('Lift', g)), ['gains.gravity']);
  const slide = validLift();
  slide.gains.gravity = 'NONE';
  assert.equal(hasErrors(validateMechanism('Slide', slide)), false);
});

test('arm cosine gravity needs Mark horizontal and angle units', () => {
  const a = validArm();
  a.calibration.horizontalTicks = null;
  assert.match(errorsOf(validateMechanism('Arm', a))[0].message, /Mark horizontal/);
  const b = validArm();
  b.units = 'ticks';
  b.ticksPerUnit = 1;
  b.calibration.horizontalTicks = 900;
  b.limits = { min: 100, max: 1700, maxPower: 1 };
  b.setpoints = [];
  assert.deepEqual(errorFields(validateMechanism('Arm', b)), ['units']);
});

test('worst gravity: STATIC is kG, COSINE uses the largest cosine inside the soft limits', () => {
  near(maxAbsCos(-0.5, 0.5), 1);
  near(maxAbsCos(0.2, 1.0), Math.cos(0.2));
  near(maxAbsCos(2.0, 2.5), Math.abs(Math.cos(2.5)));
  near(maxAbsCos(3.0, 3.3), 1);
  near(worstGravityVolts(validLift()), 0.62);
  const arm = validArm(); // horizontal at 90°, limits 10..170 → θ −80..80 includes level
  near(worstGravityVolts(arm), 1.1);
  arm.limits = { min: 100, max: 170, maxPower: 1 }; // θ 10..80
  near(worstGravityVolts(arm), 1.1 * Math.cos((10 * Math.PI) / 180));
  arm.calibration.horizontalTicks = null;
  near(worstGravityVolts(arm), 1.1);
  const roller = newMechanism('roller');
  roller.gains.kG = 5;
  assert.equal(worstGravityVolts(roller), 0);
});

test('achievable limits use the KineticGains formulas', () => {
  const g = { kS: 0.5, kV: 0.2, kA: 0.05 };
  near(maxAchievableVelocity(g, 10, 20, 1), (10 - 0.5 - 1 - 0.05 * 20) / 0.2);
  near(maxAchievableAcceleration(g, 10, 30, 1), (10 - 0.5 - 1 - 0.2 * 30) / 0.05);
  assert.equal(maxAchievableVelocity({ kS: 0, kV: 0, kA: 0 }, 10, 0, 0), Infinity);
  assert.equal(maxAchievableAcceleration({ kS: 0, kV: 1, kA: 0 }, 10, 0, 0), Infinity);
});

test('profile: refused above 10 V in the worst direction, with the limits to use', () => {
  const m = validLift(); // kS 0.14 + kG 0.62 + kV 0.31 · v
  m.profile = { maxVelocity: 30, maxAcceleration: 80 }; // 10.06 V
  const issues = validateMechanism('Lift', m);
  assert.deepEqual(errorFields(issues), ['profile']);
  assert.match(errorsOf(issues)[0].message, /needs 10\.06 V/);
  assert.match(errorsOf(issues)[0].message, /max velocity at most 29\.8 in\/s/);
  assert.equal(PROFILE_SUPPLY_VOLTS, 10);
  // a 12 V budget accepts it
  assert.equal(hasErrors(validateMechanism('Lift', m, { supplyVolts: 12 })), false);

  m.profile = { maxVelocity: 0, maxAcceleration: 80 };
  assert.match(errorsOf(validateMechanism('Lift', m))[0].message, /both be more than 0/);

  const untuned = validLift();
  untuned.gains = { ...untuned.gains, kV: 0, kA: 0 };
  const w = validateMechanism('Lift', untuned);
  assert.equal(hasErrors(w), false);
  assert.match(warningsOf(w)[0].message, /not checked/);
});

test('the profile suggestion passes its own check', () => {
  assert.equal(floorSig(29.87, 3), 29.8);
  assert.equal(floorSig(0.012345, 2), 0.012);
  assert.equal(String(floorSig(0.12599)), '0.125', 'clean digits, never rounded back up');
  for (const x of [29.87, 1.2345, 0.0731, 4567.8]) assert.ok(floorSig(x) <= x && String(floorSig(x)).replace(/[.0]/g, '').length <= 3, String(floorSig(x)));
  const arm = validArm();
  const s = suggestProfile(arm);
  arm.profile = { maxVelocity: s.maxVelocity, maxAcceleration: s.maxAcceleration };
  assert.deepEqual(validateMechanism('Arm', arm), []);
  const lift = validLift(); // kA 0: velocity only
  const ls = suggestProfile(lift);
  near(ls.maxVelocity, floorSig((10 - 0.14 - 0.62) / 2 / 0.31));
  assert.equal(ls.maxAcceleration, null);
  const weak = validLift();
  weak.gains.kG = 11;
  assert.equal(suggestProfile(weak), null);
  assert.equal(suggestProfile(newMechanism('lift')), null);
});

test('servo positions: servo, range, and positions inside it', () => {
  const s = newMechanism('servo');
  assert.deepEqual(errorFields(validateMechanism('Claw', s)), ['servo', 'servoRange']);
  s.servo = 'claw';
  s.servoRange = { min: 0.2, max: 0.8 };
  s.setpoints = [{ name: 'OPEN', value: 0.3 }, { name: 'CLOSED', value: 0.9 }];
  assert.deepEqual(errorFields(validateMechanism('Claw', s)), ['setpoints[1].value']);
  s.servoRange = { min: 0.8, max: 0.2 };
  assert.ok(errorFields(validateMechanism('Claw', s)).includes('servoRange'));
  s.servoRange = { min: 0.2, max: 0.95 };
  assert.deepEqual(validateMechanism('Claw', s, { live: { motors: [], servos: ['claw'], digital: [] } }), []);
});

test('live checks before Save: directions confirmed this session, setpoints run (warning)', () => {
  const m = validLift();
  const issues = validateMechanism('Lift', m, { session: { directionsConfirmed: false, setpointsRun: ['LOW'] } });
  assert.deepEqual(errorFields(issues), ['motors']);
  assert.match(errorsOf(issues)[0].message, /Confirm motor directions/);
  assert.deepEqual(warningsOf(issues).map((i) => i.message), [
    'INTAKE has not been run on the robot this session.',
    'HIGH has not been run on the robot this session.',
  ]);
  assert.deepEqual(validateMechanism('Lift', m, { session: { directionsConfirmed: true, setpointsRun: ['INTAKE', 'LOW', 'HIGH'] } }), []);
});

test('an unknown type stops validation with one message', () => {
  const issues = validateMechanism('X', { ...newMechanism('lift'), type: 'catapult' });
  assert.deepEqual(fieldsOf(issues), ['type']);
});
