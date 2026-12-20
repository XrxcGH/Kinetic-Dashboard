// Device Tester settings snapshot (MECHANISM-TOOLS-SPEC T25; item 11 S47): app/src/pages/hardware/snapshotJava.ts reads
// the Tester/Snapshot/<device> JSON, lists only what the robot reported, and writes it as Java setter lines for "Copy as
// Java"; the card keeps nothing (no persistent state, no storage, no file); the Hardware page mounts it once after the
// Robot check; and the robot library, the simulator, and protocol.ts agree on the topic and the prop.  Synthetic device
// names only.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TESTER_SNAPSHOT_PREFIX, testerSnapshotTopic } from '../../shared/protocol.ts';
import { javaIdentifier, numberText, parseTesterSnapshot, robotTimeText, snapshotJava, snapshotRows } from '../../src/pages/hardware/snapshotJava.ts';

const read = (rel) => readFileSync(new URL(`../../../${rel}`, import.meta.url), 'utf8');

const MOTOR = {
  device: 'lift',
  type: 'DcMotor',
  mode: 'RUN_USING_ENCODER',
  direction: 'REVERSE',
  zeroPower: 'BRAKE',
  pidf: { RUN_TO_POSITION: { p: 5, i: 0, d: 0, f: 0 }, RUN_USING_ENCODER: { p: 10, i: 3, d: 0, f: 0 } },
  positionTolerance: 5,
  t: 12345,
};

// ------------------------------------------------------------------------------------------------ Java text

test('a motor with every setting: DcMotorEx, one setter each, PIDF in run-mode order', () => {
  assert.equal(
    snapshotJava(MOTOR),
    [
      '// "lift" as the robot reported it (Kinetic Device Tester, robot time 12.3 s)',
      '// Imports: com.qualcomm.robotcore.hardware.*',
      'DcMotorEx lift = hardwareMap.get(DcMotorEx.class, "lift");',
      'lift.setDirection(DcMotorSimple.Direction.REVERSE);',
      'lift.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);',
      'lift.setMode(DcMotor.RunMode.RUN_USING_ENCODER);',
      'lift.setPIDFCoefficients(DcMotor.RunMode.RUN_USING_ENCODER, new PIDFCoefficients(10, 3, 0, 0));',
      'lift.setPositionPIDFCoefficients(5);',
      'lift.setTargetPositionTolerance(5);',
      '',
    ].join('\n'),
  );
});

test('a motor without PIDF or a tolerance is a plain DcMotor; fractional gains keep their digits', () => {
  const java = snapshotJava({ device: 'intake', type: 'DcMotor', mode: 'RUN_WITHOUT_ENCODER', direction: 'FORWARD', zeroPower: 'FLOAT', t: 0 });
  assert.match(java, /^DcMotor intake = hardwareMap\.get\(DcMotor\.class, "intake"\);$/m);
  assert.doesNotMatch(java, /DcMotorEx|PIDF|Tolerance/);
  assert.match(java, /^intake\.setZeroPowerBehavior\(DcMotor\.ZeroPowerBehavior\.FLOAT\);$/m);
  const ex = snapshotJava({ device: 'arm', type: 'DcMotor', pidf: { RUN_USING_ENCODER: { p: 1.25, i: 0.05, d: 0.5, f: 12.5 } }, t: 0 });
  assert.match(ex, /^arm\.setPIDFCoefficients\(DcMotor\.RunMode\.RUN_USING_ENCODER, new PIDFCoefficients\(1\.25, 0\.05, 0\.5, 12\.5\)\);$/m);
  assert.match(ex, /^DcMotorEx arm = /m);
});

test('RUN_TO_POSITION is a comment (the SDK needs a target first) and UNKNOWN zero power writes nothing', () => {
  const java = snapshotJava({ device: 'arm', type: 'DcMotor', mode: 'RUN_TO_POSITION', zeroPower: 'UNKNOWN', t: 0 });
  assert.match(java, /^\/\/ RUN_TO_POSITION: call arm\.setTargetPosition\(\.\.\.\) first, then arm\.setMode\(DcMotor\.RunMode\.RUN_TO_POSITION\);$/m);
  assert.doesNotMatch(java, /^arm\.setMode/m);
  assert.doesNotMatch(java, /ZeroPowerBehavior/);
});

test('a servo with a PWM range is a ServoImplEx; without one a plain Servo', () => {
  assert.equal(
    snapshotJava({ device: 'claw', type: 'Servo', direction: 'REVERSE', pwm: { low: 500, high: 2500 }, t: 2000 }),
    [
      '// "claw" as the robot reported it (Kinetic Device Tester, robot time 2.0 s)',
      '// Imports: com.qualcomm.robotcore.hardware.*',
      'ServoImplEx claw = hardwareMap.get(ServoImplEx.class, "claw");',
      'claw.setDirection(Servo.Direction.REVERSE);',
      'claw.setPwmRange(new PwmControl.PwmRange(500, 2500));',
      '',
    ].join('\n'),
  );
  const plain = snapshotJava({ device: 'claw', type: 'Servo', direction: 'FORWARD', t: 0 });
  assert.match(plain, /^Servo claw = hardwareMap\.get\(Servo\.class, "claw"\);$/m);
  assert.doesNotMatch(plain, /PwmRange|ImplEx/);
});

test('a continuous servo uses DcMotorSimple.Direction and CRServoImplEx for its PWM range', () => {
  const java = snapshotJava({ device: 'spinner', type: 'CRServo', direction: 'REVERSE', pwm: { low: 600, high: 2400 }, t: 0 });
  assert.match(java, /^CRServoImplEx spinner = hardwareMap\.get\(CRServoImplEx\.class, "spinner"\);$/m);
  assert.match(java, /^spinner\.setDirection\(DcMotorSimple\.Direction\.REVERSE\);$/m);
  assert.match(java, /^spinner\.setPwmRange\(new PwmControl\.PwmRange\(600, 2400\)\);$/m);
});

test('missing settings are left out: only the lookup line for a bare snapshot', () => {
  const java = snapshotJava({ device: 'lift', type: 'DcMotor', t: 0 });
  const code = java.split('\n').filter((l) => l && !l.startsWith('//'));
  assert.deepEqual(code, ['DcMotor lift = hardwareMap.get(DcMotor.class, "lift");']);
  assert.deepEqual(snapshotRows({ device: 'lift', type: 'DcMotor', t: 0 }), []);
});

test('the variable is a Java identifier; the key is the configuration name, escaped', () => {
  assert.equal(javaIdentifier('lift'), 'lift');
  assert.equal(javaIdentifier('Left Lift'), 'leftLift');
  assert.equal(javaIdentifier('front_left-drive'), 'frontLeftDrive');
  assert.equal(javaIdentifier('2nd arm'), 'device2ndArm');
  assert.equal(javaIdentifier('new'), 'newDevice');
  assert.equal(javaIdentifier('***'), 'device');
  const java = snapshotJava({ device: 'odd "name" \\ x', type: 'Servo', t: 0 });
  assert.match(java, /^Servo oddNameX = hardwareMap\.get\(Servo\.class, "odd \\"name\\" \\\\ x"\);$/m);
});

test('numbers and robot time in words', () => {
  assert.equal(numberText(10), '10');
  assert.equal(numberText(0.1 + 0.2), '0.3');
  assert.equal(numberText(-0), '0');
  assert.equal(robotTimeText(12345), 'robot time 12.3 s');
  assert.equal(robotTimeText(-5), 'robot time 0.0 s');
});

// ------------------------------------------------------------------------------------------------ reading the topic

test('parseTesterSnapshot reads the JSON string and drops what is malformed', () => {
  assert.deepEqual(parseTesterSnapshot(JSON.stringify(MOTOR)), MOTOR);
  assert.equal(parseTesterSnapshot(undefined), null);
  assert.equal(parseTesterSnapshot(''), null);
  assert.equal(parseTesterSnapshot('{not json'), null);
  assert.equal(parseTesterSnapshot('[1]'), null);
  assert.equal(parseTesterSnapshot('{"type":"DcMotor","t":1}'), null, 'no device');
  const s = parseTesterSnapshot(
    JSON.stringify({
      device: 'lift',
      type: 'DcMotor',
      mode: 'run fast',
      direction: 'SIDEWAYS',
      zeroPower: 'COAST',
      pidf: { RUN_USING_ENCODER: { p: 1, i: 0, d: 0 }, RUN_TO_POSITION: { p: 2, i: 0, d: 0, f: 0 } },
      positionTolerance: -3,
      pwm: { low: 2400, high: 600 },
      t: 'soon',
    }),
  );
  assert.deepEqual(s, { device: 'lift', type: 'DcMotor', t: 0, pidf: { RUN_TO_POSITION: { p: 2, i: 0, d: 0, f: 0 } } });
});

test('snapshotRows lists only what was reported, in the card order', () => {
  assert.deepEqual(snapshotRows(MOTOR), [
    { label: 'Run mode', value: 'RUN_USING_ENCODER' },
    { label: 'Direction', value: 'REVERSE' },
    { label: 'Zero power', value: 'BRAKE' },
    { label: 'PIDF (RUN_USING_ENCODER)', value: 'p 10, i 3, d 0, f 0' },
    { label: 'PIDF (RUN_TO_POSITION)', value: 'p 5, i 0, d 0, f 0' },
    { label: 'Position tolerance', value: '5 ticks' },
  ]);
  assert.deepEqual(snapshotRows({ device: 'claw', type: 'Servo', pwm: { low: 500, high: 2500 }, t: 0 }), [{ label: 'PWM range', value: '500 to 2500 µs' }]);
});

// ------------------------------------------------------------------------------------------------ source wiring

test('the card keeps nothing: no persistent state, storage, or file; copies with a toast', () => {
  const card = read('app/src/pages/hardware/SettingsSnapshot.tsx');
  assert.doesNotMatch(card, /usePersistentState|localStorage|sessionStorage|indexedDB|native\.fs|writeFile|saveFile/);
  assert.match(card, /navigator\.clipboard\.writeText\(snapshotJava\(snap\)\)/);
  assert.match(card, /notify\(`Copied the settings of \$\{snap\.device\} as Java\.`, 'ok'\)/);
  assert.match(card, /Copy as Java/);
  // R704 and the tester gate, as the Robot check's
  assert.match(card, /const canSend = connected && live && !competitionOff;/);
  assert.match(card, /state\.state === 'INIT' \|\| state\.state === 'RUNNING'/);
  assert.match(card, /prop: 'snapshot'/);
  assert.doesNotMatch(card, /prop: '(?:power|position|velocity|signCheck|pairNudge|pwmLow|pwmHigh|pwmEnable|servoMin|servoMax)'/, 'moves nothing');
  const java = read('app/src/pages/hardware/snapshotJava.ts');
  for (const m of java.matchAll(/^import (type )?[^;]+ from '([^']+)';/gm)) assert.ok(m[1] || /^\.\.?\/.*\.ts$/.test(m[2]), m[2]);
  assert.doesNotMatch(java, /\b(window|document|localStorage|sessionStorage|navigator)\./);
});

test('the Hardware page mounts the card once, right after the Robot check', () => {
  const page = read('app/src/pages/HardwarePage.tsx');
  assert.equal((page.match(/import \{ SettingsSnapshot \} from '\.\/hardware\/SettingsSnapshot';/g) ?? []).length, 1);
  assert.equal((page.match(/<SettingsSnapshot /g) ?? []).length, 1);
  assert.match(page, /<RobotCheckCard devices=\{devices\} \/>\n\s+<SettingsSnapshot devices=\{devices\} \/>/);
});

test('the robot, the simulator, and protocol.ts agree on the topic and the prop', () => {
  const lib = read('robot/src/com/kinetic/core/TesterSnapshot.java');
  assert.equal(/static final String PREFIX = "([^"]+)";/.exec(lib)?.[1], TESTER_SNAPSHOT_PREFIX);
  assert.equal(testerSnapshotTopic('lift'), 'Tester/Snapshot/lift');
  assert.equal(/static final String PROP = "([^"]+)";/.exec(lib)?.[1], 'snapshot');
  const tester = read('robot/src/com/kinetic/ftc/KineticDeviceTester.java');
  assert.match(tester, /TesterSnapshot\.PROP\.equals\(prop\)\) return snapshotCommand\(name\);/);
  assert.match(tester, /Kinetic\.put\(TesterSnapshot\.topic\(name\), s\.json\(\)\);/);
  const sim = read('robot/sim/src/com/kinetic/sim/KineticSim.java');
  assert.match(sim, /SimTesterSnapshot\.handles\(prop\)\) return SimTesterSnapshot\.command\(this, name\);/);
});

test('no team data in the snapshot sources', () => {
  for (const rel of [
    'app/src/pages/hardware/SettingsSnapshot.tsx',
    'app/src/pages/hardware/snapshotJava.ts',
    'robot/src/com/kinetic/core/TesterSnapshot.java',
    'robot/sim/src/com/kinetic/sim/SimTesterSnapshot.java',
  ]) {
    const src = read(rel);
    assert.doesNotMatch(src, /\b38063\b|\b\d{4,5}-RC\b/, rel);
  }
});
