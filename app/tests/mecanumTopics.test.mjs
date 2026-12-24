// Unit tests for src/widgets/special/mecanumTopics.ts (the Mecanum drive card's wheels by role, DEFAULT-TABS-SPEC §6.9
// and item 5 R3).  Fixtures are generic and simulator-shaped; no team's names.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  WHEELS,
  builtInWheelTopics,
  extraDriveMotors,
  extraMotorsText,
  hwWheelTopics,
  isAutomaticWheels,
  mecanumRoleTopics,
  wheelOfDevice,
  wheelRole,
} from '../src/widgets/special/mecanumTopics.ts';

/** A topic map from [name, type, meta?, writable?] rows. */
function topics(rows) {
  const out = {};
  for (const [name, type, meta, writable] of rows) out[name] = { name, type, writable: !!writable, ...(meta ? { meta } : {}) };
  return out;
}

/** What Kinetic.drive("Drive").wheels(...).wheelVelocities(...) publishes (the simulator's drive). */
function driveRows(group = 'Drive') {
  const leaves = { fl: 'frontLeft', fr: 'frontRight', bl: 'backLeft', br: 'backRight' };
  const rows = [];
  for (const w of ['fl', 'fr', 'bl', 'br']) {
    rows.push([`${group}/${leaves[w]}/power`, 'double', { role: 'wheelPower', group, wheel: w }]);
    rows.push([`${group}/${leaves[w]}/velocity`, 'double', { role: 'wheelVelocity', group, wheel: w, units: 'ticks/s' }]);
  }
  return rows;
}

test('the built-in names are the hardware monitor names for each source', () => {
  assert.deepEqual(builtInWheelTopics('power'), {
    fl: 'HW/frontLeft/power',
    fr: 'HW/frontRight/power',
    bl: 'HW/backLeft/power',
    br: 'HW/backRight/power',
  });
  assert.equal(builtInWheelTopics('velocity').br, 'HW/backRight/velocity');
  assert.deepEqual([...WHEELS], ['fl', 'fr', 'bl', 'br']);
  assert.equal(wheelRole('power'), 'wheelPower');
  assert.equal(wheelRole('velocity'), 'wheelVelocity');
});

test('the wheels are automatic only while all four keys keep their built-in names', () => {
  assert.equal(isAutomaticWheels(builtInWheelTopics('power'), 'power'), true);
  assert.equal(isAutomaticWheels({}, 'power'), true);
  assert.equal(isAutomaticWheels({ ...builtInWheelTopics('power'), fl: '' }, 'power'), true);
  assert.equal(isAutomaticWheels({ ...builtInWheelTopics('power'), fl: 'Base/fl' }, 'power'), false);
  // velocity names under the power source are a user's choice
  assert.equal(isAutomaticWheels(builtInWheelTopics('velocity'), 'power'), false);
});

test('simulator-shaped drive: each wheel by meta.wheel in the drive group', () => {
  const t = topics(driveRows());
  assert.deepEqual(mecanumRoleTopics(t, 'power'), {
    kind: 'mecanum',
    group: 'Drive',
    topics: { fl: 'Drive/frontLeft/power', fr: 'Drive/frontRight/power', bl: 'Drive/backLeft/power', br: 'Drive/backRight/power' },
  });
  const vel = mecanumRoleTopics(t, 'velocity');
  assert.equal(vel?.kind, 'mecanum');
  assert.equal(vel.topics.br, 'Drive/backRight/velocity');
});

test('a team with other names is found by role, never by name', () => {
  const t = topics([
    ['Base/lf', 'double', { role: 'wheelPower', group: 'Base', wheel: 'fl' }],
    ['Base/rf', 'double', { role: 'wheelPower', group: 'Base', wheel: 'fr' }],
    ['Base/lr', 'double', { role: 'wheelPower', group: 'Base', wheel: 'bl' }],
    ['Base/rr', 'double', { role: 'wheelPower', group: 'Base', wheel: 'br' }],
  ]);
  const r = mecanumRoleTopics(t, 'power');
  assert.equal(r?.kind, 'mecanum');
  assert.deepEqual(r.topics, { fl: 'Base/lf', fr: 'Base/rf', bl: 'Base/lr', br: 'Base/rr' });
  // no wheelVelocity topics: nothing by role for the velocity source
  assert.equal(mecanumRoleTopics(t, 'velocity'), null);
});

test('hardware monitor names only: nothing by role (the card falls back to HW/ names)', () => {
  const t = topics([
    ['HW/leftFront/power', 'double'],
    ['HW/rightFront/power', 'double'],
    ['HW/leftRear/power', 'double'],
    ['HW/rightRear/power', 'double'],
  ]);
  assert.equal(mecanumRoleTopics(t, 'power'), null);
  assert.equal(mecanumRoleTopics({}, 'power'), null);
});

test('a tank drive (l and r) is reported as two-sided', () => {
  const t = topics([
    ['Drive/left/power', 'double', { role: 'wheelPower', group: 'Drive', wheel: 'l' }],
    ['Drive/right/power', 'double', { role: 'wheelPower', group: 'Drive', wheel: 'r' }],
  ]);
  assert.deepEqual(mecanumRoleTopics(t, 'power'), { kind: 'twoSided', group: 'Drive', left: 'Drive/left/power', right: 'Drive/right/power' });
});

test('a full mecanum group wins over an earlier two-sided or partial group', () => {
  const t = topics([
    ['Arm/left/power', 'double', { role: 'wheelPower', group: 'Arm', wheel: 'l' }],
    ['Arm/right/power', 'double', { role: 'wheelPower', group: 'Arm', wheel: 'r' }],
    ['Base/fl', 'double', { role: 'wheelPower', group: 'Base', wheel: 'fl' }],
    ...driveRows('Chassis'),
  ]);
  const r = mecanumRoleTopics(t, 'power');
  assert.equal(r?.kind, 'mecanum');
  assert.equal(r.group, 'Chassis');
});

test('a group with only some wheels is not a drive', () => {
  const t = topics([
    ['Drive/fl', 'double', { role: 'wheelPower', group: 'Drive', wheel: 'fl' }],
    ['Drive/fr', 'double', { role: 'wheelPower', group: 'Drive', wheel: 'fr' }],
    ['Drive/bl', 'double', { role: 'wheelPower', group: 'Drive', wheel: 'bl' }],
  ]);
  assert.equal(mecanumRoleTopics(t, 'power'), null);
});

test('wheel topics without a group still count, after the named groups', () => {
  const t = topics([
    ['fl', 'double', { role: 'wheelPower', wheel: 'fl' }],
    ['fr', 'double', { role: 'wheelPower', wheel: 'fr' }],
    ['bl', 'double', { role: 'wheelPower', wheel: 'bl' }],
    ['br', 'double', { role: 'wheelPower', wheel: 'br' }],
  ]);
  const r = mecanumRoleTopics(t, 'power');
  assert.equal(r?.kind, 'mecanum');
  assert.equal(r.group, undefined);
  assert.equal(r.topics.fl, 'fl');
});

test('a blank meta.group counts as no group', () => {
  const t = topics([
    ['a', 'double', { role: 'wheelPower', group: ' ', wheel: 'fl' }],
    ['b', 'double', { role: 'wheelPower', group: '', wheel: 'fr' }],
    ['c', 'double', { role: 'wheelPower', wheel: 'bl' }],
    ['d', 'double', { role: 'wheelPower', wheel: 'br' }],
  ]);
  const r = mecanumRoleTopics(t, 'power');
  assert.equal(r?.kind, 'mecanum');
  assert.equal(r.group, undefined);
  assert.deepEqual(r.topics, { fl: 'a', fr: 'b', bl: 'c', br: 'd' });
});

test('group names match case-insensitively and read-only topics win within a wheel', () => {
  const rows = driveRows('Drive');
  rows.push(['drive/frontLeftCmd/power', 'double', { role: 'wheelPower', group: 'drive', wheel: 'fl' }, true]);
  const r = mecanumRoleTopics(topics(rows), 'power');
  assert.equal(r?.kind, 'mecanum');
  assert.equal(r.topics.fl, 'Drive/frontLeft/power');
});

test('wheelOfDevice reads common motor names', () => {
  assert.equal(wheelOfDevice('frontLeft'), 'fl');
  assert.equal(wheelOfDevice('leftFront'), 'fl');
  assert.equal(wheelOfDevice('front_right'), 'fr');
  assert.equal(wheelOfDevice('rearRight'), 'br');
  assert.equal(wheelOfDevice('back_left_drive'), 'bl');
  assert.equal(wheelOfDevice('motorFL'), 'fl');
  assert.equal(wheelOfDevice('rb'), 'br');
  assert.equal(wheelOfDevice('left_drive'), null);
  assert.equal(wheelOfDevice('flywheel'), null);
});

test('hwWheelTopics replaces an unpublished built-in name with the one matching motor', () => {
  const hw = ['HW/leftFront/power', 'HW/rightFront/power', 'HW/leftRear/power', 'HW/rightRear/power', 'HW/arm/power'];
  const groups = new Map([
    ['leftFront', ['power']],
    ['rightFront', ['power']],
    ['leftRear', ['power']],
    ['rightRear', ['power']],
    ['arm', ['power']],
  ]);
  assert.deepEqual(hwWheelTopics(builtInWheelTopics('power'), 'power', hw, groups), {
    fl: 'HW/leftFront/power',
    fr: 'HW/rightFront/power',
    bl: 'HW/leftRear/power',
    br: 'HW/rightRear/power',
  });
  // a chosen topic is kept
  const chosen = { ...builtInWheelTopics('power'), fl: 'HW/arm/power' };
  assert.equal(hwWheelTopics(chosen, 'power', hw, groups).fl, 'HW/arm/power');
  // two motors for one wheel: ambiguous, the built-in name stays
  const two = new Map([...groups, ['frontLeftAux', ['power']]]);
  assert.equal(hwWheelTopics(builtInWheelTopics('power'), 'power', hw, two).fl, 'HW/frontLeft/power');
  // the source must be published for the motor
  assert.equal(hwWheelTopics(builtInWheelTopics('velocity'), 'velocity', hw, groups).fl, 'HW/frontLeft/velocity');
});

test('drive motors that are not shown are named, and no other motor is', () => {
  const groups = new Map(['leftFront', 'leftMid', 'leftBack', 'rightFront', 'right_middle', 'rightBack', 'leftIntake', 'arm'].map((d) => [d, ['power', 'velocity']]));
  const shown = ['leftFront', 'rightFront', 'leftBack', 'rightBack'].map((d) => `HW/${d}/power`);
  assert.deepEqual(extraDriveMotors(shown, groups), ['leftMid', 'right_middle']);
  assert.deepEqual(extraDriveMotors(shown, new Map([...groups].filter(([d]) => !/mid/i.test(d)))), []);
  // the drive the robot sends by role, or a wheel that is missing, says nothing
  assert.deepEqual(extraDriveMotors(['Drive/fl', 'Drive/fr', 'Drive/bl', 'Drive/br'], groups), []);
  assert.deepEqual(extraDriveMotors([...shown.slice(1), undefined], groups), []);
  assert.equal(
    extraMotorsText(['leftMid', 'right_middle'], true),
    '2 more drive motors are not shown: leftMid and right_middle. To set the drive type, call Kinetic.drive(...).type(...).',
  );
  assert.match(extraMotorsText(['leftMid'], true, true), /Set Drive type in the card's settings, or call Kinetic/);
  assert.equal(extraMotorsText(['leftMid'], false), '1 more drive motor is not shown: leftMid.');
});
