// Mechanism code generation: the values Kinetic owns, path C rows, homing variants, the
// stall-homing contract, units, and refusals.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_FOLDER, DEFAULT_PACKAGE, generateMechanism } from '../../src/mechanisms/codegen.ts';
import { HOMING } from '../../src/mechanisms/java/homeTimeout.ts';
import { constantValues, tunableChanges } from '../../src/mechanisms/java/ownedValues.ts';
import { javaNumber, packageForPath } from '../../src/mechanisms/java/javaText.ts';
import { setpointField } from '../../src/mechanisms/java/mechanismShape.ts';
import { newMechanism } from '../../src/mechanisms/types.ts';
import { exampleArm, exampleFlywheel, exampleLift } from './codegenExamples.mjs';

const gen = (name, m, opts = {}) => {
  const r = generateMechanism(name, m, { date: '2026-12-05', ...opts });
  assert.ok(r.ok, r.ok ? '' : r.errors.join('\n'));
  return r;
};

/** Every `NAME = number` the file declares in a field. */
function declared(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const m = /public static (?:final )?double (.+);$/.exec(line.trim().replace(/^@KineticTunable\([^)]*\) /, ''));
    if (!m) continue;
    for (const part of m[1].split(', ')) {
      const [k, v] = part.split(' = ');
      out[k] = Number(v);
    }
  }
  return out;
}

test('numbers: at most six significant digits, no negative zero', () => {
  assert.equal(javaNumber(112.4), '112.4');
  assert.equal(javaNumber(27.998220640569395), '27.9982');
  assert.equal(javaNumber(0.000123456789), '0.000123457');
  assert.equal(javaNumber(-0), '0');
  assert.equal(javaNumber(30), '30');
});

test('the values Kinetic owns are exactly the tunable fields in the file (lastWritten)', () => {
  for (const [name, make] of [['Lift', exampleLift], ['Arm', exampleArm], ['Flywheel', exampleFlywheel]]) {
    const r = gen(name, make());
    const fields = declared(r.text);
    for (const k of Object.keys(fields)) if (k.startsWith('HOME_')) delete fields[k];
    assert.deepEqual(r.values, fields, name);
    assert.deepEqual(r.values, constantValues(make()), name);
  }
  const lift = constantValues(exampleLift());
  assert.deepEqual(lift, {
    TICKS_PER_IN: 112.4, MIN_IN: 0.8, MAX_IN: 27.2, MAX_POWER: 0.8, TOLERANCE_IN: 0.5, MAX_VELOCITY: 25,
    MAX_ACCELERATION: 80, KS: 0.14, KG: 0.62, KV: 0.31, KA: 0, KP: 0.9, KI: 0, KD: 0.02,
  });
});

test('the arm gets its horizontal mark in degrees and cosine gravity', () => {
  const r = gen('Arm', exampleArm());
  assert.equal(r.values.HORIZONTAL_DEG, 90); // (693 − 0) / 7.7
  assert.match(r.text, /control\.gains\(\)\.gravity\(KineticGains\.Gravity\.COSINE\)\.cosineZero\(HORIZONTAL_DEG, 180 \/ Math\.PI\);/);
  assert.match(r.text, /KG is kCos in FTCLib and SolversLib/);
  const rev = gen('Arm', { ...exampleArm(), units: 'rev', ticksPerUnit: 2772, limits: { min: 0.02, max: 0.48, maxPower: 0.7 },
    profile: null, setpoints: [{ name: 'UP', value: 0.25 }] });
  assert.equal(rev.values.HORIZONTAL_REV, 0.25);
  assert.match(rev.text, /cosineZero\(HORIZONTAL_REV, 1 \/ \(2 \* Math\.PI\)\)/);
});

test('gravity NONE leaves KG out and passes 0 for it', () => {
  const r = gen('Flywheel', exampleFlywheel());
  assert.equal(r.values.KG, undefined);
  assert.match(r.text, /control\.gains\(\)\.set\(KP, KI, KD, KS, KV, KA, 0\);/);
  assert.doesNotMatch(r.text, /KineticGains/);
  const lift = gen('Lift', exampleLift());
  assert.match(lift.text, /control\.gains\(\)\.set\(KP, KI, KD, KS, KV, KA, KG\);/);
  assert.match(lift.text, /gravity\(KineticGains\.Gravity\.STATIC\)/);
});

test('gain units are volts per mechanism unit, for position and for speed', () => {
  const lift = gen('Lift', exampleLift()).text;
  assert.match(lift, /units = "V"\) public static double KS = 0\.14, KG = 0\.62;/);
  assert.match(lift, /units = "V\/\(in\/s\)"\) public static double KV = 0\.31, KD = 0\.02;/);
  assert.match(lift, /units = "V\/in"\) public static double KP = 0\.9;/);
  const fly = gen('Flywheel', exampleFlywheel()).text;
  assert.match(fly, /units = "V\/\(ticks\/s\)"\) public static double KV = 0\.0042, KP = 0\.004;/);
  assert.match(fly, /units = "V\/\(ticks\/s\^2\)"\) public static double KA = 0\.0006, KD = 0;/);
});

test('init: directions from Check, RUN_WITHOUT_ENCODER, BRAKE for positions and FLOAT for spinners, no encoder reset', () => {
  const lift = gen('Lift', exampleLift()).text;
  assert.match(lift, /motor\.setDirection\(DcMotorSimple\.Direction\.FORWARD\);/);
  assert.match(lift, /follower\.setDirection\(DcMotorSimple\.Direction\.REVERSE\);/);
  assert.equal(lift.match(/setMode\(DcMotor\.RunMode\.RUN_WITHOUT_ENCODER\)/g).length, 2);
  assert.equal(lift.match(/ZeroPowerBehavior\.BRAKE/g).length, 2);
  for (const t of [lift, gen('Flywheel', exampleFlywheel()).text, gen('Arm', exampleArm()).text]) {
    assert.doesNotMatch(t, /STOP_AND_RESET_ENCODER|RUN_USING_ENCODER\)/);
  }
  assert.match(gen('Flywheel', exampleFlywheel()).text, /ZeroPowerBehavior\.FLOAT/);
});

test('stall homing uses the shared contract constants', () => {
  assert.deepEqual({ ...HOMING }, { volts: 1.5, stallTps: 20, stallS: 0.3, timeoutS: 3.0, maxTimeoutS: 10.0, travelMargin: 1.5 });
  const t = gen('Arm', exampleArm()).text;
  // 1386 ticks of travel at (1.5 - 0.18) V / 0.021 V/(deg/s) * 7.7 ticks/deg = 484 ticks/s: 0.3 + 1.5 * 1386 / 484 = 4.6 s
  assert.match(t, /public static final double HOME_VOLTS = 1\.5, HOME_STALL_TPS = 20\.0, HOME_STALL_S = 0\.3, HOME_TIMEOUT_S = 4\.6;/);
  assert.match(t, /\/\/ HOME_TIMEOUT_S = 0\.3 s \+ 1\.5 x the travel \(1386 ticks\) \/ 484 ticks\/s \(from KS and KV\), kept within 3 to 10 s/);
  assert.match(t, /if \(Math\.abs\(motor\.getVelocity\(\)\) > HOME_STALL_TPS\) stillSinceS = now;/);
  assert.match(t, /if \(now - stillSinceS >= HOME_STALL_S\) \{/);
  assert.match(t, /setPower\(-HOME_VOLTS \/ battery\(\)\);/);
  assert.match(t, /if \(now - homeStartS > HOME_TIMEOUT_S\) \{\n\s+setPower\(0\);\n\s+homeFailed = true;/);
});

test('limit-switch homing: bottom by default, top with the switch at max, and the pressed reading', () => {
  const bottom = gen('Lift', exampleLift()).text;
  assert.match(bottom, /LIMIT_SWITCH = "liftDown"/);
  assert.match(bottom, /public static final boolean LIMIT_PRESSED = true;/);
  assert.match(bottom, /setPower\(-HOME_VOLTS \/ battery\(\)\);/);
  assert.doesNotMatch(bottom, /SWITCH_AT_IN|HOME_STALL/);

  const top = gen('Lift', { ...exampleLift(), limitSwitchEnd: 'max', limitSwitchPressed: false });
  assert.match(top.text, /public static final boolean LIMIT_PRESSED = false;/);
  // a lift climbing to a top switch adds KG, so gravity alone cannot stall the homing move
  assert.match(top.text, /setPower\(\(HOME_VOLTS \+ KG\) \/ battery\(\)\);/);
  assert.match(top.text, /drive up at HOME_VOLTS plus KG until the switch reads LIMIT_PRESSED/);
  assert.equal(top.values.SWITCH_AT_IN, 27.9982); // 3147 / 112.4
  assert.match(top.text, /zeroTicks -= \(int\) Math\.round\(SWITCH_AT_IN \* TICKS_PER_IN\);/);
  // the option wins over the setup's reading
  assert.match(gen('Lift', exampleLift(), { limitPressed: false }).text, /LIMIT_PRESSED = false;/);
});

test('a top switch in encoder ticks needs no ticks-per-unit constant (TICKS_PER_TICKS does not exist)', () => {
  const m = { ...exampleLift(), units: 'ticks', ticksPerUnit: 1, limitSwitchEnd: 'max', profile: null,
    limits: { min: 50, max: 3000, maxPower: 0.8 }, setpoints: [{ name: 'LOW', value: 100 }] };
  const t = gen('Slide', m).text;
  assert.doesNotMatch(t, /TICKS_PER_TICKS/);
  assert.match(t, /zeroTicks -= \(int\) Math\.round\(SWITCH_AT_TICKS\);/);
  assert.match(t, /\.ticksPerUnit\(1\)/);
});

test('a turret is homed toward zero, never "down" to a "bottom" stop', () => {
  const turret = { ...newMechanism('turret'), motors: [{ name: 'turret', direction: 'FORWARD', encoder: true }], units: 'deg',
    ticksPerUnit: 4, calibration: { zeroTicks: 0, topTicks: 1440, encoderSign: 1, horizontalTicks: null, measuredAt: '' },
    limits: { min: 10, max: 350, maxPower: 0.5 }, homing: 'stall', setpoints: [] };
  for (const v of [turret, { ...turret, homing: 'zeroHere' },
    { ...turret, homing: 'limitSwitch', limitSwitch: 'turretEnd', limitSwitchEnd: 'max' }]) {
    const t = gen('Turret', v).text;
    assert.doesNotMatch(t, /\bbottom\b|\bdrives? (down|up)\b/, v.homing);
    assert.match(t, /zero end stop/, v.homing);
    assert.doesNotMatch(t, /HOME_VOLTS \+ KG/, v.homing); // no gravity to add
  }
});

test('zero-here homing trusts the start position and keeps a carried-over zero', () => {
  const t = gen('Lift', { ...exampleLift(), homing: 'zeroHere' }).text;
  assert.match(t, /public boolean home\(\) \{\n\s+if \(!homed\) zeroHere\(\);\n\s+return true;/);
  assert.doesNotMatch(t, /HOME_VOLTS|homeFailed/);
  assert.match(t, /private static int zeroTicks;/);
  assert.match(t, /private static boolean homed;/);
});

test('the encoder motor is read even when it is a follower', () => {
  const m = exampleLift();
  m.motors = [{ name: 'a', direction: 'FORWARD' }, { name: 'b', direction: 'REVERSE', follower: true, encoder: true }];
  const t = gen('Lift', m).text;
  assert.match(t, /control\.update\(follower\.getCurrentPosition\(\) - zeroTicks, follower\.getVelocity\(\), battery\(\)\)/);
  assert.match(t, /zeroTicks = follower\.getCurrentPosition\(\);/);
  assert.match(t, /private void setPower\(double p\) \{\n\s+motor\.setPower\(p\);\n\s+follower\.setPower\(p\);/);
});

test('auto command: goTo on initialize, finished at the target', () => {
  const t = gen('Lift', exampleLift()).text;
  assert.match(t, /public KineticCommand command\(final Setpoint s\) \{/);
  assert.match(t, /public void initialize\(\) \{ goTo\(s\); \}/);
  assert.match(t, /public boolean isFinished\(\) \{ return atTarget\(\); \}/);
});

test('battery is read at most every 100 ms through the library clock', () => {
  const t = gen('Flywheel', exampleFlywheel()).text;
  assert.match(t, /double now = KineticCommands\.nowS\(\);\n\s+if \(batterySensor != null && now - batteryReadS >= 0\.1\) \{/);
  assert.match(t, /if \(v > 0\) batteryVolts = v;/);
});

test('setpoint enums use the unit as the field, per second for spinners', () => {
  assert.equal(setpointField({ type: 'lift', units: 'in' }), 'in');
  assert.equal(setpointField({ type: 'arm', units: 'deg' }), 'deg');
  assert.equal(setpointField({ type: 'flywheel', units: 'ticks' }), 'ticksPerSec');
  assert.equal(setpointField({ type: 'servo', units: 'ticks' }), 'position');
  assert.match(gen('Lift', exampleLift()).text, /INTAKE\(0\.8\), LOW\(10\), HIGH\(26\);/);
  const none = gen('Lift', { ...exampleLift(), setpoints: [] }).text;
  assert.match(none, /public enum Setpoint \{\n\s+; \/\/ add named positions on the Mechanisms page/);
});

test('servo positions: clamped to the range finder values', () => {
  const m = { ...newMechanism('servo'), servo: 'claw', servoRange: { min: 0.12, max: 0.88 },
    setpoints: [{ name: 'OPEN', value: 0.2 }, { name: 'CLOSED', value: 0.8 }] };
  const r = gen('Claw', m);
  assert.deepEqual(r.values, { MIN_POSITION: 0.12, MAX_POSITION: 0.88, MOVE_S: 0.5 });
  assert.match(r.text, /public static final String SERVO = "claw";/);
  assert.match(r.text, /servo\.setPosition\(Math\.max\(MIN_POSITION, Math\.min\(MAX_POSITION, position\)\)\);/);
  assert.doesNotMatch(r.text, /KineticMechanismControl|DcMotor/);
});

test('turret and roller map to the library types', () => {
  const turret = { ...newMechanism('turret'), motors: [{ name: 'turret', direction: 'FORWARD', encoder: true }], units: 'deg',
    ticksPerUnit: 4, calibration: { zeroTicks: 0, topTicks: 1440, encoderSign: 1, horizontalTicks: null, measuredAt: '' },
    limits: { min: 10, max: 350, maxPower: 0.5 }, homing: 'stall', setpoints: [{ name: 'FRONT', value: 180 }] };
  assert.match(gen('Turret', turret).text, /KineticMechanismControl\.Type\.TURRET/);
  const roller = { ...newMechanism('roller'), motors: [{ name: 'intake', direction: 'REVERSE' }], units: 'rev',
    ticksPerUnit: 537.7, setpoints: [{ name: 'IN', value: 5 }] };
  const r = gen('Intake', roller);
  assert.match(r.text, /KineticMechanismControl\.Type\.ROLLER/);
  assert.match(r.text, /control\.velocity\(s\.revPerSec\);/);
  assert.equal(r.values.TICKS_PER_REV, 537.7);
  assert.equal(r.values.TOLERANCE_REV_PER_S, 0.5);
});

test('an incomplete setup is refused with the validation reasons', () => {
  const m = exampleLift();
  m.calibration = null;
  m.homing = null;
  const r = generateMechanism('Lift', m, { date: '2026-12-05' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /Calibrate first/.test(e)));
  assert.ok(r.errors.some((e) => /how it finds zero/.test(e)));
  const roller = { ...newMechanism('roller'), motors: [{ name: 'intake', direction: 'FORWARD' }], units: 'rev', ticksPerUnit: null };
  const rr = generateMechanism('Intake', roller, { date: '2026-12-05' });
  assert.equal(rr.ok, false);
  assert.ok(rr.errors.some((e) => /ticks per rev/.test(e)));
});

test('package: default folder and package, or derived from a picked path', () => {
  assert.equal(packageForPath(DEFAULT_FOLDER + 'LiftMechanism.java'), DEFAULT_PACKAGE);
  assert.equal(packageForPath('C:\\Robot\\TeamCode\\src\\main\\java\\org\\example\\bot\\Lift.java'), 'org.example.bot');
  assert.equal(packageForPath('TeamCode/src/main/java/org/example/sub'), 'org.example.sub');
  assert.equal(packageForPath('Desktop/Lift.java'), null);
  assert.equal(packageForPath('src/main/java/Lift.java'), null); // the default package is not used
  assert.equal(packageForPath('src/main/java/org/my-team/Lift.java'), null);
  const r = gen('Lift', exampleLift(), { packageName: 'org.example.bot' });
  assert.match(r.text, /^package org\.example\.bot;\n/);
});

test('path C core form: TunableChange rows for the generated fields or the team bindings', () => {
  const values = { KP: 0.9, KG: 0.62, MAX_IN: 27.2 };
  assert.deepEqual(tunableChanges('org.example.Lift', values), [
    { className: 'org.example.Lift', field: 'KP', type: 'double', value: 0.9 },
    { className: 'org.example.Lift', field: 'KG', type: 'double', value: 0.62 },
    { className: 'org.example.Lift', field: 'MAX_IN', type: 'double', value: 27.2 },
  ]);
  // bound to the team's own fields; unbound values are left out
  assert.deepEqual(tunableChanges('org.example.RobotConstants$Lift', values, { KP: 'liftKp', KG: 'liftKg' }), [
    { className: 'org.example.RobotConstants$Lift', field: 'liftKp', type: 'double', value: 0.9 },
    { className: 'org.example.RobotConstants$Lift', field: 'liftKg', type: 'double', value: 0.62 },
  ]);
  assert.deepEqual(tunableChanges('X', { KP: NaN }), []);
});
