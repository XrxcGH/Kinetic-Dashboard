// A wrist on an arm and the analog-feedback servo in the Mechanisms wizard:
// the optional mountedOn and hasFeedback fields round-trip (absent stays absent), validate checks the parent, codegen adds
// the gravity offset line for a wrist and checks a feedback servo like a turret, and the three golden examples render
// byte for byte as before.  Synthetic setups only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  WRIST_TYPES, canMountOnArm, deviceNames, hasServoFeedback, newMechanism, parentArm, parseKinetic,
} from '../../src/mechanisms/types.ts';
import { validateMechanism, worstGravityVolts } from '../../src/mechanisms/validate.ts';
import { FEEDBACK_SERVO } from '../../src/mechanisms/java/mechanismShape.ts';
import { constantValues } from '../../src/mechanisms/java/ownedValues.ts';
import { generateMechanism } from '../../src/mechanisms/codegen.ts';
import { EXAMPLES, GOLDEN_DATE, exampleArm } from './codegenExamples.mjs';
import { errorsOf, validArm } from './helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIR = path.resolve(HERE, '..', '..', '..', 'robot', 'examples', 'mechanisms');
const json = (v) => JSON.parse(JSON.stringify(v));

/** A wrist arm in degrees mounted on "Arm": 180° of travel, in line with the arm at 90°. */
function wristArm(parent = 'Arm') {
  return { ...exampleArm(), motors: [{ name: 'wristMotor', direction: 'FORWARD', encoder: true }], mountedOn: parent };
}

/** A feedback servo with its range found and an analog input named. */
function feedbackServo(extra = {}) {
  return {
    ...newMechanism('servo'), servo: 'clawServo', servoRange: { min: 0.1, max: 0.9 },
    setpoints: [{ name: 'OPEN', value: 0.2 }, { name: 'CLOSED', value: 0.8 }],
    hasFeedback: true, feedbackInput: 'clawFeedback', ...extra,
  };
}

const others = (...list) => ({ others: list.map(([name, kinetic]) => ({ name, kinetic })) });

// ------------------------------------------------------------------------------------------------ types

test('a setup without the new fields loads and saves without them', () => {
  for (const make of Object.values(EXAMPLES)) {
    const raw = json(make());
    const r = parseKinetic(raw);
    assert.ok(r.ok);
    assert.deepEqual(r.warnings, []);
    assert.deepEqual(json(r.value), raw);
    for (const k of ['mountedOn', 'hasFeedback', 'feedbackInput']) assert.equal(k in r.value, false, k);
  }
});

test('mountedOn, hasFeedback, and feedbackInput round-trip; bad values are reset with a warning', () => {
  for (const raw of [json(wristArm()), json(feedbackServo()), json({ ...wristArm(), mountedOn: null })]) {
    const r = parseKinetic(raw);
    assert.ok(r.ok);
    assert.deepEqual(r.warnings, []);
    assert.deepEqual(json(r.value), raw);
  }
  const bad = parseKinetic({ ...json(feedbackServo()), hasFeedback: 'yes', mountedOn: 7 });
  assert.ok(bad.ok);
  assert.equal(bad.value.hasFeedback, false);
  assert.equal(bad.value.mountedOn, null);
  assert.equal(bad.warnings.length, 2);
});

test('helpers: who can be a wrist, the parent, the feedback servo, and the devices', () => {
  assert.deepEqual([...WRIST_TYPES], ['arm', 'servo']);
  assert.equal(canMountOnArm('lift'), false);
  assert.equal(parentArm(wristArm('Shoulder')), 'Shoulder');
  assert.equal(parentArm({ type: 'lift', mountedOn: 'Shoulder' }), null);
  assert.equal(parentArm(exampleArm()), null);
  assert.equal(hasServoFeedback(feedbackServo()), true);
  assert.equal(hasServoFeedback(feedbackServo({ hasFeedback: false })), false);
  assert.equal(hasServoFeedback({ type: 'arm', hasFeedback: true }), false);
  assert.deepEqual(deviceNames(feedbackServo()), ['clawServo', 'clawFeedback']);
  assert.deepEqual(deviceNames(feedbackServo({ hasFeedback: false })), ['clawServo']);
});

// ------------------------------------------------------------------------------------------------ validate

test('a wrist on an existing arm is valid; the problems use the field type', () => {
  const arm = validArm();
  assert.deepEqual(errorsOf(validateMechanism('Wrist', wristArm(), others(['Arm', arm]))), []);
  assert.deepEqual(errorsOf(validateMechanism('Claw', { ...feedbackServo(), mountedOn: 'Arm' }, others(['Arm', arm]))), []);

  const cases = [
    ['not an arm or servo', 'Lift', { ...json(EXAMPLES.Lift()), mountedOn: 'Arm' }, /Only an arm or a servo/],
    ['itself', 'Wrist', wristArm('Wrist'), /cannot be mounted on itself/],
    ['no such mechanism', 'Wrist', wristArm('Elbow'), /No mechanism is named Elbow/],
    ['not an arm', 'Wrist', wristArm('Lift'), /Lift is not an arm/],
    ['not a name', 'Wrist', wristArm('two words'), /is not a mechanism name/],
  ];
  for (const [what, name, m, re] of cases) {
    const errs = errorsOf(validateMechanism(name, m, others(['Arm', arm], ['Lift', json(EXAMPLES.Lift())])));
    const hit = errs.find((i) => re.test(i.message));
    assert.ok(hit, `${what}: ${errs.map((i) => i.message).join(' | ')}`);
    assert.equal(hit.field, 'type', what);
  }
});

test('a loop of parents is refused, and without the other mechanisms only the local checks run', () => {
  const a = wristArm('B');
  const b = { ...validArm(), mountedOn: 'C' };
  const c = { ...validArm(), mountedOn: 'A' };
  const errs = errorsOf(validateMechanism('A', a, others(['B', b], ['C', c])));
  assert.ok(errs.some((i) => i.field === 'type' && /riding on itself through B/.test(i.message)), errs.map((i) => i.message).join(' | '));
  // a loop that does not come back to this one is not its problem (and the walk stops)
  const d = { ...validArm(), mountedOn: 'E' };
  const e = { ...validArm(), mountedOn: 'D' };
  assert.deepEqual(errorsOf(validateMechanism('A', wristArm('D'), others(['D', d], ['E', e]))).filter((i) => i.field === 'type'), []);
  // no context (codegen's own check): the parent is not looked up
  assert.deepEqual(errorsOf(validateMechanism('Wrist', wristArm('Elbow'))), []);
});

test('a wrist without a horizontal mark is told to mark it in line with its arm; its worst gravity is kG', () => {
  const m = { ...wristArm(), calibration: { ...exampleArm().calibration, horizontalTicks: null } };
  const errs = errorsOf(validateMechanism('Wrist', m));
  assert.ok(errs.some((i) => /in line with its arm/.test(i.message)));
  assert.equal(worstGravityVolts(wristArm()), 0.95);
  assert.ok(worstGravityVolts(exampleArm()) <= 0.95);
});

test('a feedback servo needs its analog input, checked as a device', () => {
  const none = errorsOf(validateMechanism('Claw', feedbackServo({ feedbackInput: null })));
  assert.ok(none.some((i) => i.field === 'servoFeedback' && /analog input/.test(i.message)));
  const twice = errorsOf(validateMechanism('Claw', feedbackServo({ feedbackInput: 'clawServo' })));
  assert.ok(twice.some((i) => i.field === 'servoFeedback' && /listed twice/.test(i.message)));
  const shared = validateMechanism('Claw', feedbackServo(), others(['Gate', feedbackServo({ servo: 'gateServo' })]));
  assert.ok(shared.some((i) => i.level === 'warning' && i.field === 'servoFeedback' && /already used by Gate/.test(i.message)));
  assert.deepEqual(errorsOf(validateMechanism('Claw', feedbackServo())), []);
});

// ------------------------------------------------------------------------------------------------ codegen

test('a wrist on an arm adds the gravity offset from the parent arm every loop', () => {
  const r = generateMechanism('Wrist', wristArm(), { date: GOLDEN_DATE });
  assert.ok(r.ok, r.ok ? '' : r.errors.join('\n'));
  const t = r.text;
  assert.match(t, /\n        control\.gains\(\)\.gravityAngleOffset\(parentRadians\); \/\/ mounted on Arm\n/);
  // after the gains are set and before the controller runs
  const update = t.slice(t.indexOf('public void update()'));
  assert.ok(update.indexOf('control.gains().set(') < update.indexOf('gravityAngleOffset(parentRadians)'));
  assert.ok(update.indexOf('gravityAngleOffset(parentRadians)') < update.indexOf('control.update('));
  assert.match(t, /public void parentAngle\(double radians\) \{\n        parentRadians = radians;\n    \}/);
  assert.match(t, /private double parentRadians;/);
  assert.match(t, /\{@code wrist\.parentAngle\(Math\.toRadians\(arm\.position\(\) - ArmMechanism\.HORIZONTAL_DEG\)\);\}/);
  assert.match(t, /HORIZONTAL_DEG: the reading with the wrist in line with Arm/);
  for (const line of t.split('\n')) assert.ok(line.length <= 120, line);
  assert.ok(/^[\x09\x0a\x20-\x7e]*$/.test(t), 'plain ASCII for OnBot Java');
  // the same arm on the robot has none of it; a wrist without gravity needs no offset
  const plain = generateMechanism('Wrist', { ...wristArm(), mountedOn: null }, { date: GOLDEN_DATE });
  assert.ok(plain.ok && !/parentRadians|parentAngle/.test(plain.text));
  const level = generateMechanism('Wrist', { ...wristArm(), gains: { ...exampleArm().gains, gravity: 'NONE', kG: 0 } }, { date: GOLDEN_DATE });
  assert.ok(level.ok && !/gravityAngleOffset/.test(level.text));
  // the owned values are the arm's: the offset is a per-loop input, not a constant
  assert.deepEqual(constantValues(wristArm()), constantValues(exampleArm()));
});

test('a feedback servo is checked like a turret: measured position, a tolerance, and a stuck timeout', () => {
  const r = generateMechanism('Claw', feedbackServo(), { date: GOLDEN_DATE });
  assert.ok(r.ok, r.ok ? '' : r.errors.join('\n'));
  const t = r.text;
  assert.match(t, /import com\.qualcomm\.robotcore\.hardware\.AnalogInput;/);
  assert.match(t, /public static final String FEEDBACK = "clawFeedback";/);
  assert.match(t, /feedback = hw\.get\(AnalogInput\.class, FEEDBACK\);/);
  assert.match(t, /return \(feedback\.getVoltage\(\) - VOLTS_AT_0\) \/ span;/);
  assert.match(t, /return Math\.abs\(position\(\) - target\) <= TOLERANCE_POSITION;/);
  assert.match(t, /isFinished\(\) \{ return atTarget\(\) \|\| stuck\(\); \}/);
  assert.match(t, /VOLTS_AT_0 = 0\.0, VOLTS_AT_1 = 3\.3/);
  for (const line of t.split('\n')) assert.ok(line.length <= 120, line);
  assert.deepEqual(r.values, { MIN_POSITION: 0.1, MAX_POSITION: 0.9, TOLERANCE_POSITION: FEEDBACK_SERVO.tolerance, MOVE_S: FEEDBACK_SERVO.moveS });
  // without feedback it is the timed servo as before
  const timed = generateMechanism('Claw', feedbackServo({ hasFeedback: false }), { date: GOLDEN_DATE });
  assert.ok(timed.ok && !/AnalogInput|TOLERANCE_POSITION|stuck/.test(timed.text));
  assert.match(timed.text, /return KineticCommands\.nowS\(\) - movedAtS >= MOVE_S;/);
  // a missing input blocks the code (validate's error)
  const missing = generateMechanism('Claw', feedbackServo({ feedbackInput: '' }), { date: GOLDEN_DATE });
  assert.equal(missing.ok, false);
});

test('the three golden examples still render byte for byte (no golden file changes)', () => {
  const mask = (text) => text.replace(/\r\n/g, '\n').replace(/ on \d{4}-\d{2}-\d{2} /g, ' on YYYY-MM-DD ');
  for (const [name, make] of Object.entries(EXAMPLES)) {
    const r = generateMechanism(name, make(), { date: GOLDEN_DATE });
    assert.ok(r.ok);
    const golden = fs.readFileSync(path.join(GOLDEN_DIR, r.fileName), 'utf8');
    assert.equal(mask(r.text), mask(golden), name);
  }
});
