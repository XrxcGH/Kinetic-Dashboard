// The built-in tuning OpMode names (7a L4, MECHANISM-TOOLS-SPEC §3.6, T6): protocol.ts and the robot library's
// KineticCore.java name the same OpModes, the mechanism tuning OpMode registers under that constant, and the test
// session's "Init ... first" text uses it.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEVICE_TESTER_OPMODE, DRIVE_TUNING_OPMODE, MECHANISM_TUNING_OPMODE } from '../shared/protocol.ts';
import { MECHANISM_TUNING_OPMODE as SESSION_MECHANISM_OPMODE, initFirstText } from '../src/robot/testSessionCore.ts';

const robot = (rel) => readFileSync(new URL(`../../robot/src/com/kinetic/${rel}`, import.meta.url), 'utf8');

/** The value of `public static final String <name> = "...";` in a Java source. */
function javaString(java, name) {
  const m = new RegExp(`public static final String ${name} = "([^"]*)";`).exec(java);
  return m ? m[1] : undefined;
}

test('MECHANISM_TUNING_OPMODE is "Kinetic Mechanism Tuning" and distinct from the other built-in OpModes', () => {
  assert.equal(MECHANISM_TUNING_OPMODE, 'Kinetic Mechanism Tuning');
  assert.notEqual(MECHANISM_TUNING_OPMODE, DRIVE_TUNING_OPMODE);
  assert.notEqual(MECHANISM_TUNING_OPMODE, DEVICE_TESTER_OPMODE);
});

test('protocol.ts and KineticCore.java name the same built-in OpModes', () => {
  const core = robot('core/KineticCore.java');
  assert.equal(javaString(core, 'MECHANISM_TUNING_OPMODE'), MECHANISM_TUNING_OPMODE);
  assert.equal(javaString(core, 'DRIVE_TUNING_OPMODE'), DRIVE_TUNING_OPMODE);
  assert.equal(javaString(core, 'DEVICE_TESTER_OPMODE'), DEVICE_TESTER_OPMODE);
});

test('the mechanism tuning OpMode registers under the shared constant', () => {
  const op = robot('ftc/KineticMechanismTuning.java');
  assert.match(op, /@TeleOp\(name = KineticCore\.MECHANISM_TUNING_OPMODE, group = "Kinetic"\)/);
  assert.match(op, /KineticTestRunner\.forMechanism\(devices, KineticCore\.MECHANISM_TUNING_OPMODE, hubs\)/);
});

test('the test session asks for the same OpMode by name', () => {
  assert.equal(SESSION_MECHANISM_OPMODE, MECHANISM_TUNING_OPMODE);
  assert.match(initFirstText('mechanism'), new RegExp(`"${MECHANISM_TUNING_OPMODE}"`));
});
