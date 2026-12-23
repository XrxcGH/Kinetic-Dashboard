// Unit tests for src/widgets/special/wheelVectors.ts (the Wheel vectors widget):
// topics by role and the hardware monitor fallback, mecanum and tank vectors, the chassis resultant, the scaling rule,
// the reversed-wheel hint, and missing wheels.  Fixtures are generic and simulator-shaped; no team's names.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMAND_MIN,
  HINT_HOLD_MS,
  MECANUM_FORCE,
  chassisResultant,
  growLargest,
  missingNote,
  POWER_ONLY_ADVICE,
  POWER_ONLY_NOTE,
  resultantText,
  reversedAdvice,
  reversedHint,
  reversedWheels,
  scaleValues,
  sustain,
  vectorMode,
  velocityScale,
  wheelName,
  wheelVector,
  wheelVectorTopics,
  wheelsOf,
} from '../src/widgets/special/wheelVectors.ts';

/** A topic map from [name, type, meta?] rows. */
function topics(rows) {
  const out = {};
  for (const [name, type, meta] of rows) out[name] = { name, type, writable: false, ...(meta ? { meta } : {}) };
  return out;
}

const MEC_LEAVES = { fl: 'frontLeft', fr: 'frontRight', bl: 'backLeft', br: 'backRight' };

/** What Kinetic.drive(group).wheels(...).wheelVelocities(...) publishes for a mecanum drive. */
function mecRows(group = 'Drive', { power = true, velocity = true, units = 'ticks/s', max } = {}) {
  const rows = [];
  for (const w of ['fl', 'fr', 'bl', 'br']) {
    if (power) rows.push([`${group}/${MEC_LEAVES[w]}/power`, 'double', { role: 'wheelPower', group, wheel: w, units: 'power' }]);
    if (velocity)
      rows.push([`${group}/${MEC_LEAVES[w]}/velocity`, 'double', { role: 'wheelVelocity', group, wheel: w, units, ...(max ? { max } : {}) }]);
  }
  return rows;
}

/** The same for a tank drive (wheels(left, right)). */
function tankRows(group = 'Drive') {
  const rows = [];
  for (const [w, leaf] of [
    ['l', 'left'],
    ['r', 'right'],
  ]) {
    rows.push([`${group}/${leaf}/power`, 'double', { role: 'wheelPower', group, wheel: w }]);
    rows.push([`${group}/${leaf}/velocity`, 'double', { role: 'wheelVelocity', group, wheel: w, units: 'in/s' }]);
  }
  return rows;
}

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} is not ${b}`);

// ------------------------------------------------------------------------------------------------ topics

test('mecanum by role: wheelPower is commanded and wheelVelocity measured, from one group', () => {
  const f = wheelVectorTopics(topics(mecRows('Drive')));
  assert.equal(f.kind, 'mecanum');
  assert.equal(f.via, 'role');
  assert.equal(f.group, 'Drive');
  assert.deepEqual(f.commanded, { fl: 'Drive/frontLeft/power', fr: 'Drive/frontRight/power', bl: 'Drive/backLeft/power', br: 'Drive/backRight/power' });
  assert.deepEqual(f.measured, {
    fl: 'Drive/frontLeft/velocity',
    fr: 'Drive/frontRight/velocity',
    bl: 'Drive/backLeft/velocity',
    br: 'Drive/backRight/velocity',
  });
});

test('the measured wheels come from the commanded drive group when another group sorts first', () => {
  // "Aux" sorts first but sends only velocities; the commanded drive is "Drive", so its velocities win.
  const f = wheelVectorTopics(topics([...mecRows('Aux', { power: false }), ...mecRows('Drive')]));
  assert.equal(f.group, 'Drive');
  assert.equal(f.measured.fl, 'Drive/frontLeft/velocity');
});

const declare = (rows, driveType) => rows.map(([n, t, meta]) => [n, t, { ...meta, driveType }]);

test('four wheels take the declared drive type, and stay mecanum without one', () => {
  for (const [type, kind] of [['mecanum', 'mecanum'], ['xDrive', 'xDrive'], ['tank', 'fourTank'], ['swerve', 'swerve'], ['hover', 'mecanum']]) {
    const f = wheelVectorTopics(topics(declare(mecRows('Drive'), type)));
    assert.equal(f.kind, kind, type);
    assert.equal(f.measured.br, 'Drive/backRight/velocity', type);
    assert.deepEqual(wheelsOf(f.kind), ['fl', 'fr', 'bl', 'br']);
  }
  assert.equal(wheelVectorTopics(topics(declare(tankRows(), 'tank'))).kind, 'tank', 'one value per side');
  // another drive's type is not this drive's
  assert.equal(wheelVectorTopics(topics([...mecRows('Drive'), ...declare(tankRows('Other'), 'tank')])).kind, 'mecanum');
});

test('wheels from the hardware monitor take the one type that the drive declares', () => {
  const hwNames = ['fl', 'fr', 'bl', 'br'].map((w) => `HW/${w}/power`);
  const groups = new Map(['fl', 'fr', 'bl', 'br'].map((w) => [w, ['power']]));
  const command = (group, driveType) => [`${group}/Command`, 'double[]', { role: 'chassisCommand', group, driveType }];
  const kind = (...rows) => wheelVectorTopics(topics([...hwNames.map((n) => [n, 'double']), ...rows]), hwNames, groups).kind;
  assert.equal(kind(), 'mecanum');
  assert.equal(kind(command('Drive', 'swerve')), 'swerve');
  assert.equal(kind(command('Drive', 'swerve'), command('Other', 'tank')), 'mecanum', 'never guesses between two');
});

test('a four-wheel tank adds up to forward and turn only, and a swerve drive to nothing', () => {
  const v = { fl: 0.6, fr: 0.2, bl: 0.4, br: 0.2 };
  assert.deepEqual(wheelVector('fourTank', 'fl', 0.6), { x: 0.6, y: 0 });
  assert.deepEqual(wheelVector('swerve', 'br', -0.5), { x: -0.5, y: 0 });
  assert.deepEqual(wheelVector('xDrive', 'fl', 1), MECANUM_FORCE.fl);
  const r = chassisResultant('fourTank', v);
  close(r.vx, 0.35);
  assert.equal(r.vy, 0);
  close(r.omega, -0.15);
  assert.deepEqual(chassisResultant('xDrive', v), chassisResultant('mecanum', v));
  assert.equal(chassisResultant('swerve', v), null);
});

test('tank by role: two sides', () => {
  const f = wheelVectorTopics(topics(tankRows('Base')));
  assert.equal(f.kind, 'tank');
  assert.deepEqual(f.commanded, { l: 'Base/left/power', r: 'Base/right/power' });
  assert.deepEqual(f.measured, { l: 'Base/left/velocity', r: 'Base/right/velocity' });
  assert.deepEqual(wheelsOf('tank'), ['l', 'r']);
});

test('only one role sent: the other side is empty, never guessed', () => {
  const powerOnly = wheelVectorTopics(topics(mecRows('Drive', { velocity: false })));
  assert.equal(powerOnly.kind, 'mecanum');
  assert.deepEqual(powerOnly.measured, {});
  const velOnly = wheelVectorTopics(topics(mecRows('Drive', { power: false })));
  assert.deepEqual(velOnly.commanded, {});
  assert.equal(velOnly.measured.br, 'Drive/backRight/velocity');
});

test('no roles: the hardware monitor topics by motor name, published ones only', () => {
  const hwNames = ['HW/leftFront/power', 'HW/rightFront/power', 'HW/leftBack/power', 'HW/rightBack/power', 'HW/leftFront/velocity', 'HW/arm/power'];
  const groups = new Map([
    ['leftFront', ['power', 'velocity']],
    ['rightFront', ['power']],
    ['leftBack', ['power']],
    ['rightBack', ['power']],
    ['arm', ['power']],
  ]);
  const t = topics(hwNames.map((n) => [n, 'double']));
  const f = wheelVectorTopics(t, hwNames, groups);
  assert.equal(f.via, 'monitor');
  assert.equal(f.kind, 'mecanum');
  assert.deepEqual(f.commanded, { fl: 'HW/leftFront/power', fr: 'HW/rightFront/power', bl: 'HW/leftBack/power', br: 'HW/rightBack/power' });
  assert.deepEqual(f.measured, { fl: 'HW/leftFront/velocity' });
});

test('no roles and no corner motors: a left and right pair is a tank drive', () => {
  const hwNames = ['HW/left_drive/power', 'HW/right_drive/power', 'HW/left_drive/velocity', 'HW/arm/power'];
  const groups = new Map([['left_drive', ['power', 'velocity']], ['right_drive', ['power']], ['arm', ['power']]]);
  const f = wheelVectorTopics(topics(hwNames.map((n) => [n, 'double'])), hwNames, groups);
  assert.equal(f?.kind, 'tank');
  assert.equal(f.via, 'monitor');
  assert.deepEqual(f.commanded, { l: 'HW/left_drive/power', r: 'HW/right_drive/power' });
  assert.deepEqual(f.measured, { l: 'HW/left_drive/velocity' });
});

test('nothing by role or by motor name: null', () => {
  assert.equal(wheelVectorTopics(topics([['Shooter/Velocity', 'double']])), null);
  assert.equal(wheelVectorTopics({}, ['HW/arm/power'], new Map([['arm', ['power']]])), null);
});

// ------------------------------------------------------------------------------------------------ vectors

test('mecanum force directions: 45 degree rollers, X pattern', () => {
  const s = Math.SQRT1_2;
  assert.deepEqual(MECANUM_FORCE.fl, { x: s, y: -s });
  assert.deepEqual(MECANUM_FORCE.fr, { x: s, y: s });
  assert.deepEqual(MECANUM_FORCE.bl, { x: s, y: s });
  assert.deepEqual(MECANUM_FORCE.br, { x: s, y: -s });
  const v = wheelVector('mecanum', 'fr', -0.5);
  close(v.x, -0.5 * s);
  close(v.y, -0.5 * s);
  close(Math.hypot(v.x, v.y), 0.5);
});

test('tank vectors point straight ahead', () => {
  assert.deepEqual(wheelVector('tank', 'l', 0.4), { x: 0.4, y: 0 });
  assert.deepEqual(wheelVector('tank', 'r', -1), { x: -1, y: 0 });
});

test('mecanum resultant: pure forward, strafe, and turn', () => {
  assert.deepEqual(chassisResultant('mecanum', { fl: 1, fr: 1, bl: 1, br: 1 }), { vx: 1, vy: 0, omega: 0 });
  // strafe left: front left and back right back, the other two forward
  assert.deepEqual(chassisResultant('mecanum', { fl: -0.5, fr: 0.5, bl: 0.5, br: -0.5 }), { vx: 0, vy: 0.5, omega: 0 });
  // strafe right
  assert.deepEqual(chassisResultant('mecanum', { fl: 1, fr: -1, bl: -1, br: 1 }), { vx: 0, vy: -1, omega: 0 });
  // turn counterclockwise: left wheels back, right wheels forward
  assert.deepEqual(chassisResultant('mecanum', { fl: -0.8, fr: 0.8, bl: -0.8, br: 0.8 }), { vx: 0, vy: 0, omega: 0.8 });
});

test('the resultant agrees with the sum of the wheel force vectors (translation)', () => {
  const p = { fl: 0.3, fr: -0.7, bl: 0.2, br: 0.9 };
  const r = chassisResultant('mecanum', p);
  let x = 0;
  let y = 0;
  for (const w of ['fl', 'fr', 'bl', 'br']) {
    const v = wheelVector('mecanum', w, p[w]);
    x += v.x;
    y += v.y;
  }
  // each force vector is the wheel's value at 45 degrees: the sum is (4 / sqrt 2) times the resultant
  close(x * Math.SQRT1_2 / 2, r.vx);
  close(y * Math.SQRT1_2 / 2, r.vy);
});

test('tank resultant: forward and turn', () => {
  assert.deepEqual(chassisResultant('tank', { l: 0.6, r: 0.6 }), { vx: 0.6, vy: 0, omega: 0 });
  assert.deepEqual(chassisResultant('tank', { l: -0.5, r: 0.5 }), { vx: 0, vy: 0, omega: 0.5 });
});

test('missing wheels: no resultant, and missing values stay missing when scaled', () => {
  assert.equal(chassisResultant('mecanum', { fl: 1, fr: 1, bl: 1 }), null);
  assert.equal(chassisResultant('mecanum', { fl: 1, fr: 1, bl: 1, br: Number.NaN }), null);
  assert.equal(chassisResultant('tank', { l: 1 }), null);
  assert.deepEqual(scaleValues({ fl: 500, br: undefined }, 1000), { fl: 0.5 });
  assert.equal(resultantText(null), 'not known');
  assert.equal(resultantText({ vx: 1, vy: 0, omega: -0.25 }), 'forward 1.00, left 0.00, turning left -0.25');
});

// ------------------------------------------------------------------------------------------------ scaling

test('velocity scale: the units max when every topic states one, else the largest seen', () => {
  assert.deepEqual(velocityScale([2000, 2400, 2000, 2000], 900), { scale: 2400, rule: 'unitsMax' });
  assert.deepEqual(velocityScale([2000, undefined, 2000, 2000], 900), { scale: 900, rule: 'largestSeen' });
  assert.deepEqual(velocityScale([], 900), { scale: 900, rule: 'largestSeen' });
  assert.deepEqual(velocityScale([0, 0], 0), { scale: 0, rule: 'largestSeen' });
});

test('largest seen only grows, and scaled values clamp to -1..1', () => {
  let big = growLargest(0, { fl: 300, fr: -800 });
  assert.equal(big, 800);
  big = growLargest(big, { fl: 100 });
  assert.equal(big, 800);
  assert.deepEqual(scaleValues({ fl: 400, fr: -1600 }, 800), { fl: 0.5, fr: -1 });
  assert.deepEqual(scaleValues({ fl: 3 }, 0), { fl: 0 });
});

// ------------------------------------------------------------------------------------------------ hint

test('reversed-wheel hint: a measured wheel turning against its command', () => {
  const cmd = { fl: 0.5, fr: 0.5, bl: 0.5, br: 0.5 };
  const meas = { fl: 0.9, fr: -0.8, bl: 0.9, br: 0.9 };
  assert.deepEqual(reversedWheels('mecanum', cmd, meas), ['fr']);
  assert.equal(reversedHint(['fr']), 'Front right turns against its command: risk of a reversed motor.');
  assert.equal(reversedAdvice(1), "Check that motor's and its encoder's direction.");
  assert.match(reversedAdvice(2), /^Check those motors'/);
  assert.match(reversedHint(['fl', 'br']), /^Front left and back right turn against their commands: risk of a reversed motor\./);
  assert.match(reversedHint(['fl', 'fr', 'br']), /^Front left, front right, and back right turn/);
  assert.equal(reversedHint([]), '');
});

test('no hint for small commands, a stopped wheel, or missing values', () => {
  const small = COMMAND_MIN / 2;
  assert.deepEqual(reversedWheels('mecanum', { fl: small, fr: 0.5, bl: 0.5 }, { fl: -0.9, fr: 0.02, bl: undefined }), []);
  assert.deepEqual(reversedWheels('tank', { l: 0.6, r: -0.6 }, { l: 0.7, r: 0.5 }), ['r']);
  assert.equal(wheelName('r'), 'right side');
});

test('the hint is held: only a wheel against its command for the hold time shows', () => {
  let s = sustain(new Map(), ['fr'], 1000);
  assert.deepEqual(s.shown, []);
  s = sustain(s.since, ['fr'], 1000 + HINT_HOLD_MS - 1);
  assert.deepEqual(s.shown, []);
  s = sustain(s.since, ['fr'], 1000 + HINT_HOLD_MS);
  assert.deepEqual(s.shown, ['fr']);
  // agreeing again clears it at once
  s = sustain(s.since, [], 2000);
  assert.deepEqual(s.shown, []);
  assert.equal(s.since.size, 0);
});

test('the hold says when to redraw, so values that stop changing still show the hint', () => {
  let s = sustain(new Map(), ['fr'], 1000);
  assert.equal(s.dueIn, HINT_HOLD_MS);
  s = sustain(s.since, ['fr', 'bl'], 1100);
  assert.equal(s.dueIn, HINT_HOLD_MS - 100);
  s = sustain(s.since, ['fr', 'bl'], 1000 + HINT_HOLD_MS);
  assert.deepEqual(s.shown, ['fr']);
  assert.equal(s.dueIn, 100);
  assert.equal(sustain(new Map(), [], 0).dueIn, null);
});

test('missing wheels note: a whole side, or the wheel topics by name with the Oxford comma', () => {
  assert.equal(missingNote('mecanum', [], []), '');
  assert.equal(missingNote('mecanum', [], ['fl', 'fr', 'bl', 'br']), 'No measured velocity: the robot sends no wheel velocities.');
  assert.equal(missingNote('tank', ['l', 'r'], []), 'No commanded power: the robot sends no wheel powers.');
  assert.equal(missingNote('mecanum', [], ['fl']), 'Some wheels are not sent: front left velocity.');
  assert.equal(missingNote('mecanum', ['br'], ['fl']), 'Some wheels are not sent: back right power and front left velocity.');
  assert.equal(
    missingNote('mecanum', [], ['fr', 'bl', 'br']),
    'Some wheels are not sent: front right velocity, back left velocity, and back right velocity.',
  );
  assert.equal(
    missingNote('mecanum', ['fl'], ['fr', 'bl', 'br']),
    'Some wheels are not sent: front left power, front right velocity, back left velocity, and more.',
  );
});

// ------------------------------------------------------------------------------------------------ power mode

test('power mode: wheel powers by role and no wheel speed draw the commanded power alone', () => {
  const found = wheelVectorTopics(topics(mecRows('Drive', { velocity: false })));
  assert.equal(found.via, 'role');
  assert.deepEqual(found.commanded, { fl: 'Drive/frontLeft/power', fr: 'Drive/frontRight/power', bl: 'Drive/backLeft/power', br: 'Drive/backRight/power' });
  assert.equal(vectorMode(found, false), 'power');
  // a tank drive that sends only its two side powers
  const tank = wheelVectorTopics(topics(tankRows('Drive').filter(([n]) => n.endsWith('/power'))));
  assert.equal(tank.kind, 'tank');
  assert.equal(vectorMode(tank, false), 'power');
});

test('power mode: measured topics that have no value yet still draw the commanded power', () => {
  const found = wheelVectorTopics(topics(mecRows('Drive')));
  assert.equal(found.measured.fl, 'Drive/frontLeft/velocity');
  assert.equal(vectorMode(found, false), 'power');
});

test('speed mode as soon as a measured value arrives', () => {
  const found = wheelVectorTopics(topics(mecRows('Drive')));
  assert.equal(vectorMode(found, true), 'speed');
  const velOnly = wheelVectorTopics(topics(mecRows('Drive', { power: false })));
  assert.equal(vectorMode(velOnly, false), 'speed', 'no commanded topic: the speed card and its states');
  assert.equal(vectorMode(velOnly, true), 'speed');
});

test('power mode from the hardware monitor: wheel powers and no velocity topic', () => {
  const hwNames = ['HW/frontLeft/power', 'HW/frontRight/power', 'HW/backLeft/power', 'HW/backRight/power'];
  const groups = new Map(['frontLeft', 'frontRight', 'backLeft', 'backRight'].map((m) => [m, ['power']]));
  const found = wheelVectorTopics(topics(hwNames.map((n) => [n, 'double'])), hwNames, groups);
  assert.equal(found.via, 'monitor');
  assert.deepEqual(found.measured, {});
  assert.equal(vectorMode(found, false), 'power');
});

test('nothing found: the speed card and its empty states', () => {
  assert.equal(vectorMode(null, false), 'speed');
  assert.equal(vectorMode({ kind: 'mecanum', via: 'role', group: undefined, commanded: {}, measured: {} }, false), 'speed');
});

test('the power mode note says it is commanded power and why, in one sentence each', () => {
  assert.match(POWER_ONLY_NOTE, /^Commanded power only: .*no wheel speed\.$/);
  assert.match(POWER_ONLY_ADVICE, /^[A-Z][^.]*\.$/);
  for (const t of [POWER_ONLY_NOTE, POWER_ONLY_ADVICE]) assert.doesNotMatch(t, /[–—]|\b\d{4,5}\b/);
});
