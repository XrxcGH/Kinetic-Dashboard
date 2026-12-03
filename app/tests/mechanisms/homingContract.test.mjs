// The stall-homing contract (item 7a plan §3 L3): the robot's MechanismTests constants and the generated home() constants
// (codegen.ts HOMING) are the same numbers, and the robot's HOLD PROBE result has the fields HoldProbeResult reads.
// Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HOMING } from '../../src/mechanisms/codegen.ts';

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
});

test('the robot HOLD PROBE result carries every HoldProbeResult field', () => {
  for (const key of ['kG', 'kS', 'upVolts', 'downVolts', 'neverFalls', 'springOrTubing', 'checks', 'atFraction']) {
    assert.ok(java.includes(`"${key}"`), `MechanismTests writes ${key}`);
  }
});
