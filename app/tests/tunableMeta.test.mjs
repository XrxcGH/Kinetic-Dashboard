// Unit tests for src/components/tunables/tunableMeta.ts: the @KineticTunable range, step, title, whileRunning rule,
// range words, the live-tuning lock, and the live gain topics.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCK_REASON,
  clampToRange,
  declaredStep,
  liveGainTopics,
  liveTuningLocked,
  rangeError,
  rangeIgnored,
  rangeText,
  sliderRange,
  tunableLockReason,
  tunableRange,
  tunableSnapshot,
  tunableTitle,
  unitFromName,
  unitsOf,
  valueWithUnits,
  whileRunningBlocked,
} from '../src/components/tunables/tunableMeta.ts';

const field = (extra = {}) => ({ name: 'ROBOT_LENGTH_IN', type: 'double', ...extra });

test('tunableRange: only a declared field has a range', () => {
  assert.deepEqual(tunableRange(field({ declared: true, min: 0, max: 2, step: 0.05 })), { min: 0, max: 2, step: 0.05 });
  assert.deepEqual(tunableRange(field({ declared: false, min: 0, max: 2, step: 0.05 })), {});
  assert.deepEqual(tunableRange(field({ min: 0, max: 2 })), {});
});

test('tunableRange: infinite and missing bounds are left out; step 0 means the app decides', () => {
  assert.deepEqual(tunableRange(field({ declared: true, min: -Infinity, max: Infinity, step: 0 })), {});
  assert.deepEqual(tunableRange(field({ declared: true, min: 0, max: Infinity })), { min: 0 });
  assert.deepEqual(tunableRange(field({ declared: true, max: 5, step: Number.NaN })), { max: 5 });
});

test('declaredStep: declared step, declared whole number, undeclared', () => {
  assert.equal(declaredStep(field({ declared: true, step: 0.25 })), 0.25);
  assert.equal(declaredStep(field({ declared: true, type: 'int', min: 0, max: 10 })), 1);
  assert.equal(declaredStep(field({ declared: true, type: 'int', step: 5 })), 5);
  assert.equal(declaredStep(field({ declared: true, min: 0, max: 1 })), undefined);
  assert.equal(declaredStep(field({ step: 0.25 })), undefined);
  assert.equal(declaredStep(field({ declared: false, type: 'int', step: 2 })), undefined);
});

test('tunableTitle: the label, else the Java name', () => {
  assert.equal(tunableTitle(field({ label: 'Robot length' })), 'Robot length');
  assert.equal(tunableTitle(field({ label: '  ' })), 'ROBOT_LENGTH_IN');
  assert.equal(tunableTitle(field()), 'ROBOT_LENGTH_IN');
  assert.equal(unitsOf(field({ units: ' in ' })), 'in');
  assert.equal(unitsOf(field()), '');
});

test('whileRunningBlocked: only whileRunning false while an OpMode runs', () => {
  assert.equal(whileRunningBlocked({ whileRunning: false }, 'RUNNING'), true);
  assert.equal(whileRunningBlocked({ whileRunning: false }, 'INIT'), false);
  assert.equal(whileRunningBlocked({ whileRunning: false }, 'STOPPED'), false);
  assert.equal(whileRunningBlocked({ whileRunning: false }, undefined), false);
  assert.equal(whileRunningBlocked({ whileRunning: true }, 'RUNNING'), false);
  assert.equal(whileRunningBlocked({}, 'RUNNING'), false);
});

test('rangeText: bounds with units, step, one-sided bounds, none', () => {
  assert.equal(rangeText(field({ declared: true, min: 0, max: 2, step: 0.05 })), '0 to 2, step 0.05');
  assert.equal(rangeText(field({ declared: true, min: 6, max: 18, step: 0.25, units: 'in' })), '6 to 18 in, step 0.25');
  assert.equal(rangeText(field({ declared: true, min: 6, max: 18, step: 0.25, units: 'in' }), false), '6 to 18, step 0.25');
  assert.equal(rangeText(field({ declared: true, min: 0, units: 'in' })), 'At least 0 in');
  assert.equal(rangeText(field({ declared: true, max: 0.3 + 0.6 })), 'At most 0.9');
  assert.equal(rangeText(field({ declared: true, step: 0.5 })), 'Step 0.5');
  assert.equal(rangeText(field({ declared: false, min: 0, max: 2 })), '');
  assert.equal(rangeText(field()), '');
});

test('rangeIgnored: a min or max on an undeclared field', () => {
  assert.equal(rangeIgnored(field({ declared: false, min: 5, max: 1 })), true);
  assert.equal(rangeIgnored(field({ declared: false, max: 1 })), true);
  assert.equal(rangeIgnored(field({ declared: false })), false);
  assert.equal(rangeIgnored(field({ declared: true, min: 0, max: 1 })), false);
  assert.equal(rangeIgnored(field({ min: 0 })), false);
});

test('rangeError and clampToRange: refused and clamped only for a declared range', () => {
  const f = field({ declared: true, min: 0, max: 2, units: 'in' });
  assert.equal(rangeError(f, 1), null);
  assert.equal(rangeError(f, 0), null);
  assert.equal(rangeError(f, 2), null);
  assert.equal(rangeError(f, 3), 'Must be between 0 and 2 in.');
  assert.equal(rangeError(f, -1), 'Must be between 0 and 2 in.');
  assert.equal(rangeError(field({ declared: true, min: 0 }), -1), 'Must be at least 0.');
  assert.equal(rangeError(field({ declared: true, max: 5, units: 'deg' }), 6), 'Must be at most 5 deg.');
  assert.equal(rangeError(field({ declared: false, min: 0, max: 2 }), 9), null);
  assert.equal(clampToRange(f, 3), 2);
  assert.equal(clampToRange(f, -3), 0);
  assert.equal(clampToRange(f, 1.5), 1.5);
  assert.equal(clampToRange(field({ min: 0, max: 2 }), 9), 9);
});

test('sliderRange: both bounds, max above min', () => {
  assert.deepEqual(sliderRange(field({ declared: true, min: 6, max: 18, step: 0.25 })), { min: 6, max: 18, step: 0.25 });
  assert.deepEqual(sliderRange(field({ declared: true, type: 'int', min: 0, max: 10 })), { min: 0, max: 10, step: 1 });
  assert.equal(sliderRange(field({ declared: true, min: 0 })), null);
  assert.equal(sliderRange(field({ declared: true, min: 3, max: 3 })), null);
  assert.equal(sliderRange(field({ declared: false, min: 0, max: 1 })), null);
  assert.equal(valueWithUnits(0.1 + 0.2, 'in'), '0.3 in');
  assert.equal(valueWithUnits(4, ''), '4');
});

test('liveTuningLocked: the topic wins; the hello flag counts until it arrives', () => {
  assert.equal(liveTuningLocked(false, true), true);
  assert.equal(liveTuningLocked(true, false), false);
  assert.equal(liveTuningLocked(undefined, false), true);
  assert.equal(liveTuningLocked(undefined, true), false);
  assert.equal(liveTuningLocked(undefined, undefined), false);
});

test('tunableLockReason: the live-tuning lock first, then whileRunning', () => {
  assert.equal(tunableLockReason({ whileRunning: false }, 'RUNNING', true), LOCK_REASON.liveTuning);
  assert.equal(tunableLockReason({ whileRunning: false }, 'RUNNING', false), LOCK_REASON.running);
  assert.equal(tunableLockReason({ whileRunning: false }, 'STOPPED', false), null);
  assert.equal(tunableLockReason({}, 'RUNNING', false), null);
});

test('liveGainTopics: writable gain topics by group, then kP, kI, kD, kF', () => {
  const t = (name, meta, writable = true) => ({ name, type: 'number', writable, meta });
  const topics = {
    'Aim/kD': t('Aim/kD', { role: 'gain', group: 'Aim', gain: 'kD' }),
    'Aim/kP': t('Aim/kP', { role: 'gain', group: 'Aim', gain: 'kP' }),
    'Arm/kF': t('Arm/kF', { role: 'gain', group: 'Arm', gain: 'kF' }),
    'Arm/kI': t('Arm/kI', { role: 'gain', gain: 'kI' }),
    'Arm/extra': t('Arm/extra', { role: 'gain', group: 'Arm' }),
    'Aim/readOnly': t('Aim/readOnly', { role: 'gain', group: 'Aim', gain: 'kI' }, false),
    'Aim/Measured': t('Aim/Measured', { role: 'measured', group: 'Aim' }),
    'Plain': t('Plain', undefined),
  };
  assert.deepEqual(
    liveGainTopics(topics).map((x) => x.name),
    ['Aim/kP', 'Aim/kD', 'Arm/kI', 'Arm/kF', 'Arm/extra'],
  );
  assert.deepEqual(liveGainTopics({}), []);
});

test('tunableSnapshot: the robot format, only fields that differ from the code', () => {
  const groups = [
    {
      fields: [
        { id: 'C.Robot.SPEED', value: 61, defaultValue: 55, modified: true, saved: false },
        { id: 'C.Robot.WIDTH', value: 16, defaultValue: 16, modified: false, saved: false },
      ],
    },
    { fields: [{ id: 'C.Vision.EXPOSURE', value: [1000, 800], defaultValue: [1200, 800], modified: true, saved: true }] },
  ];
  assert.equal(
    tunableSnapshot(groups),
    '# Kinetic tuning snapshot: values on the robot that differ from the code.\n' +
      '# Type each one into the named constant and redeploy. Kinetic never edits your Java on its own.\n' +
      'C.Robot.SPEED = 61   (code 55)\n' +
      'C.Vision.EXPOSURE = [1000,800]   (code [1200,800], saved on the robot)\n',
  );
  assert.equal(tunableSnapshot([{ fields: [{ id: 'A.B', value: 1, defaultValue: 1, modified: false, saved: true }] }]), '');
  assert.equal(tunableSnapshot([]), '');
});

test('unitFromName: a unit suffix of an UPPER_SNAKE number field, only when the robot sends no units', () => {
  const f = (name, extra = {}) => ({ name, type: 'double', ...extra });
  assert.equal(unitFromName(f('AIM_SPINUP_SEC')), 's');
  assert.equal(unitFromName(f('GARDEN_FRONT_GAP_IN')), 'in');
  assert.equal(unitFromName(f('CRUISE_SPEED_IN_PER_SEC')), 'in/s');
  assert.equal(unitFromName(f('TURN_RATE_DEG_S')), 'deg/s');
  assert.equal(unitFromName(f('FLYWHEEL_TPS')), 'ticks/s');
  assert.equal(unitFromName(f('SETTLE_MS', { type: 'int' })), 'ms');
  assert.equal(unitFromName(f('ANGLES_DEG', { type: 'double[]' })), 'deg');
  assert.equal(unitFromName(f('AIM_SPINUP_SEC', { units: 's' })), '', 'the robot sent units');
  assert.equal(unitFromName(f('MODE_SEC', { type: 'String' })), '', 'not a number');
  assert.equal(unitFromName(f('MAX_POWER')), '');
  assert.equal(unitFromName(f('PIN')), '', 'IN without an underscore before it');
});

test('microseconds sent as "us" are shown as "µs"; every other unit stays as sent', () => {
  assert.equal(unitsOf({ units: ' us ' }), 'µs');
  assert.equal(unitsOf({ units: 'in/s' }), 'in/s');
  assert.equal(unitsOf({ units: 'usd' }), 'usd');
});
