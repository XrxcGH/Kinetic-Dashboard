// Shape checks for the mechanism OpMode examples (MECHANISM-TOOLS-SPEC §6.1): robot/examples/Kinetic{Lift,Arm,Flywheel}
// Example.java each stay under 120 lines, drive one golden robot/examples/mechanisms/*Mechanism.java class with one
// update() per loop, label every gamepad button they read with Kinetic.controls(...), and (flywheel) feed only at
// speed.  Whether they compile is robot/examples/check-examples's job.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLES_DIR = path.resolve(HERE, '..', '..', 'robot', 'examples');

/** Control names Kinetic.controls accepts, keyed by the SDK Gamepad field the example reads. */
const FIELD_TO_CONTROL = {
  a: 'a', b: 'b', x: 'x', y: 'y', back: 'back', start: 'start',
  left_bumper: 'left_bumper', right_bumper: 'right_bumper',
  dpad_up: 'dpad_up', dpad_down: 'dpad_down', dpad_left: 'dpad_left', dpad_right: 'dpad_right',
};

const CASES = [
  { file: 'KineticLiftExample.java', mech: 'LiftMechanism', variable: 'lift' },
  { file: 'KineticArmExample.java', mech: 'ArmMechanism', variable: 'arm' },
  { file: 'KineticFlywheelExample.java', mech: 'FlywheelMechanism', variable: 'flywheel' },
];

const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
/** Code without // comments (string literals in these files hold no "//"). */
const code = (text) => text.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');

for (const c of CASES) {
  const text = read(path.join(EXAMPLES_DIR, c.file));
  const body = code(text);
  const golden = read(path.join(EXAMPLES_DIR, 'mechanisms', `${c.mech}.java`));

  test(`${c.file} is under 120 lines of plain ASCII`, () => {
    assert.ok(text.split('\n').length < 120, `${text.split('\n').length} lines`);
    assert.match(text, /^[\x09\x0a\x20-\x7e]*$/);
  });

  test(`${c.file} drives ${c.mech} with one update() per loop`, () => {
    assert.match(body, new RegExp(`import org\\.firstinspires\\.ftc\\.teamcode\\.mechanisms\\.${c.mech};`));
    assert.match(body, new RegExp(`${c.mech} ${c.variable} = new ${c.mech}\\(\\);`));
    assert.match(body, new RegExp(`${c.variable}\\.init\\(hardwareMap\\);`));
    const updates = body.match(new RegExp(`\\b${c.variable}\\.update\\(\\)`, 'g')) ?? [];
    assert.equal(updates.length, 1, 'exactly one update() call');
    const loop = body.slice(body.indexOf('while (opModeIsActive())'));
    assert.ok(loop.includes(`${c.variable}.update()`), 'update() runs inside the OpMode loop');
    assert.ok(body.indexOf('waitForStart()') < body.indexOf(`${c.variable}.update()`), 'nothing moves during INIT');
  });

  test(`${c.file} calls only public members of the golden ${c.mech}`, () => {
    const called = new Set([...body.matchAll(new RegExp(`\\b${c.variable}\\.(\\w+)\\(`, 'g'))].map((m) => m[1]));
    assert.ok(called.size > 0);
    for (const m of called) {
      assert.match(golden, new RegExp(`public [\\w<>]+ ${m}\\(`), `${c.mech} has no public ${m}()`);
    }
    for (const m of body.matchAll(new RegExp(`${c.mech}\\.Setpoint\\.(\\w+)`, 'g'))) {
      assert.match(golden, new RegExp(`\\b${m[1]}\\(`), `${c.mech}.Setpoint has no ${m[1]}`);
    }
  });

  test(`${c.file} labels every gamepad button it reads with Kinetic.controls`, () => {
    const name = body.match(/static final String NAME = "([^"]+)";/);
    assert.ok(name, 'a NAME constant');
    assert.match(body, /@TeleOp\(name = \w+\.NAME, group = "Kinetic"\)/);
    assert.match(body, /Kinetic\.controls\(NAME\)/);
    const labeled = new Set([...body.matchAll(/\.driver\("(\w+)", "[^"]+"\)/g)].map((m) => m[1]));
    const read1 = new Set([...body.matchAll(/gamepad1\.(\w+)/g)].map((m) => m[1]));
    assert.ok(read1.size > 0);
    for (const field of read1) {
      const control = FIELD_TO_CONTROL[field];
      assert.ok(control, `unexpected gamepad field ${field}`);
      assert.ok(labeled.has(control), `gamepad1.${field} has no label`);
    }
    for (const control of labeled) {
      assert.ok(read1.has(control), `label for ${control} but the OpMode never reads it`);
    }
    assert.doesNotMatch(body, /gamepad2\./, 'gamepad 2 reads need operator(...) labels');
  });

  if (c.variable !== 'flywheel') {
    test(`${c.file} rehomes once per Back press, so a held button cannot skip the homing timeout`, () => {
      assert.match(body, new RegExp(`if \\(gamepad1\\.back && !backWasDown\\) ${c.variable}\\.rehome\\(\\);`));
      assert.match(body, /backWasDown = gamepad1\.back;/);
      assert.equal((body.match(/\.rehome\(\)/g) ?? []).length, 1);
    });
  }

  test(`${c.file} names no team`, () => {
    assert.doesNotMatch(text, /\b\d{4,5}\b/, 'no team numbers');
  });
}

test('KineticFlywheelExample.java starts a feed only at speed', () => {
  const body = code(read(path.join(EXAMPLES_DIR, 'KineticFlywheelExample.java')));
  assert.match(body, /feeding = gamepad1\.right_bumper && \(feeding \|\| flywheel\.atTarget\(\)\);/);
  assert.match(body, /feeder\.setPower\(feeding \? FEED_POWER : 0\);/);
  const loop = body.slice(body.indexOf('while (opModeIsActive())'));
  assert.ok(loop.indexOf('flywheel.update()') < loop.indexOf('flywheel.atTarget()'), 'the gate reads this loop\'s update');
});

test('KineticFlywheelExample.java stops feeding when the flywheel is stopped', () => {
  const body = code(read(path.join(EXAMPLES_DIR, 'KineticFlywheelExample.java')));
  assert.match(body, /if \(gamepad1\.x\) \{\s*flywheel\.stop\(\);\s*feeding = false;\s*\}/);
});

// ---- Sample-to-mechanism path (robot/examples/samples, KineticFlywheelHubPidfExample, docs/sample-to-mechanism.md) ----

const SAMPLES_DIR = path.join(EXAMPLES_DIR, 'samples');
const SAMPLE_CASES = [
  { name: 'Lift', variable: 'lift', type: 'LIFT' },
  { name: 'Arm', variable: 'arm', type: 'ARM' },
  { name: 'Flywheel', variable: 'flywheel', type: 'FLYWHEEL' },
  { name: 'Roller', variable: 'roller', type: 'ROLLER' },
  { name: 'Turret', variable: 'turret', type: 'TURRET' },
];

for (const c of SAMPLE_CASES) {
  const mechFile = `Sample${c.name}Mechanism.java`;
  const opFile = `Sample${c.name}OpMode.java`;
  const mech = read(path.join(SAMPLES_DIR, mechFile));
  const op = read(path.join(SAMPLES_DIR, opFile));
  const opBody = code(op);

  test(`samples/${c.name}: plain ASCII, short, generic, and credited as independently written`, () => {
    for (const [file, text] of [[mechFile, mech], [opFile, op]]) {
      assert.match(text, /^[\x09\x0a\x20-\x7e]*$/, `${file} is plain ASCII`);
      assert.ok(text.split('\n').length < 120, `${file} is under 120 lines`);
      assert.match(text, /independently written/, `${file} says it is an independent rewrite`);
      assert.doesNotMatch(text, /\bteam\b/i, `${file} names no team`);
    }
    assert.doesNotMatch(op, /\b\d{4,5}\b/, 'no team numbers');
  });

  test(`samples/${c.name}: the mechanism uses a ${c.type} controller and Java 8 only`, () => {
    assert.match(mech, new RegExp(`KineticMechanismControl\\.Type\\.${c.type}\\b`));
    assert.match(mech, /public void update\(\)/);
    assert.match(mech, /RUN_WITHOUT_ENCODER/);
    assert.doesNotMatch(mech, /\bvar\b|->|List\.of\(|Map\.of\(/);
  });

  test(`samples/${c.name}: the OpMode inits before START and calls update() once per loop`, () => {
    assert.match(opBody, new RegExp(`import org\\.firstinspires\\.ftc\\.teamcode\\.mechanisms\\.Sample${c.name}Mechanism;`));
    assert.match(opBody, new RegExp(`${c.variable}\\.init\\(hardwareMap\\);`));
    assert.equal((opBody.match(new RegExp(`\\b${c.variable}\\.update\\(\\)`, 'g')) ?? []).length, 1);
    assert.ok(opBody.indexOf(`${c.variable}.init(`) < opBody.indexOf('waitForStart()'));
    assert.ok(opBody.indexOf('waitForStart()') < opBody.indexOf(`${c.variable}.update()`), 'nothing moves during INIT');
    assert.ok(opBody.slice(opBody.indexOf('while (opModeIsActive())')).includes(`${c.variable}.update()`));
  });

  test(`samples/${c.name}: the OpMode calls only public members of the mechanism`, () => {
    const called = new Set([...opBody.matchAll(new RegExp(`\\b${c.variable}\\.(\\w+)\\(`, 'g'))].map((m) => m[1]));
    assert.ok(called.size > 0);
    for (const m of called) assert.match(mech, new RegExp(`public [\\w<>]+ ${m}\\(`), `no public ${m}()`);
    for (const m of opBody.matchAll(new RegExp(`Sample${c.name}Mechanism\\.Setpoint\\.(\\w+)`, 'g'))) {
      assert.match(mech, new RegExp(`\\b${m[1]}\\(`), `Setpoint has no ${m[1]}`);
    }
  });

  test(`samples/${c.name}: the OpMode labels every gamepad button it reads`, () => {
    assert.match(opBody, /@TeleOp\(name = \w+\.NAME, group = "Kinetic"\)/);
    assert.match(opBody, /Kinetic\.controls\(NAME\)/);
    const labeled = new Set([...opBody.matchAll(/\.driver\("(\w+)", "[^"]+"\)/g)].map((m) => m[1]));
    const read1 = new Set([...opBody.matchAll(/gamepad1\.(\w+)/g)].map((m) => m[1]));
    assert.ok(read1.size > 0);
    for (const field of read1) {
      assert.ok(FIELD_TO_CONTROL[field], `unexpected gamepad field ${field}`);
      assert.ok(labeled.has(FIELD_TO_CONTROL[field]), `gamepad1.${field} has no label`);
    }
    for (const control of labeled) assert.ok(read1.has(control), `label for ${control} is never read`);
    assert.doesNotMatch(opBody, /gamepad2\./);
  });
}

test('samples: the Phase 2 controller options appear where the pattern needs them', () => {
  const t = (n) => read(path.join(SAMPLES_DIR, `Sample${n}Mechanism.java`));
  assert.match(t('Arm'), /Gravity\.COSINE\)\.cosineZero\(/);
  assert.match(t('Lift'), /Gravity\.STATIC/);
  assert.match(t('Turret'), /\.continuous\(360\)/);
  assert.match(t('Roller'), /control\.power\(/);
  const fly = t('Flywheel');
  assert.match(fly, /\.velocityRamp\(/);
  assert.match(fly, /\.atSpeedBand\(/);
  assert.match(fly, /\.bangBang\(/);
  assert.match(fly, /ZeroPowerBehavior\.FLOAT/, 'bang-bang needs FLOAT');
});

test('samples: the flywheel sample feeds only at speed', () => {
  const body = code(read(path.join(SAMPLES_DIR, 'SampleFlywheelOpMode.java')));
  assert.match(body, /feeder\.setPower\(gamepad1\.right_bumper && flywheel\.atSpeed\(\) \? 1\.0 : 0\);/);
  const loop = body.slice(body.indexOf('while (opModeIsActive())'));
  assert.ok(loop.indexOf('flywheel.update()') < loop.indexOf('flywheel.atSpeed()'));
});

test('KineticFlywheelHubPidfExample.java runs the hub loop in RUN_USING_ENCODER and publishes the speed', () => {
  const text = read(path.join(EXAMPLES_DIR, 'KineticFlywheelHubPidfExample.java'));
  const body = code(text);
  assert.match(text, /^[\x09\x0a\x20-\x7e]*$/);
  assert.ok(text.split('\n').length < 120, `${text.split('\n').length} lines`);
  assert.doesNotMatch(text, /\bteam\b/i, 'names no team');
  assert.match(body, /setMode\(DcMotor\.RunMode\.RUN_USING_ENCODER\)/);
  assert.match(body, /setPIDFCoefficients\(DcMotor\.RunMode\.RUN_USING_ENCODER,/);
  assert.match(body, /flywheel\.setVelocity\(target\);/);
  assert.match(body, /Kinetic\.mechanism\(/);
  assert.ok(body.indexOf('waitForStart()') < body.indexOf('flywheel.setVelocity('), 'nothing moves during INIT');
  assert.match(body, /Kinetic\.controls\(NAME\)/);
  const labeled = new Set([...body.matchAll(/\.driver\("(\w+)", "[^"]+"\)/g)].map((m) => m[1]));
  const read1 = new Set([...body.matchAll(/gamepad1\.(\w+)/g)].map((m) => m[1]));
  for (const f of read1) assert.ok(labeled.has(FIELD_TO_CONTROL[f]), `gamepad1.${f} has no label`);
});

test('docs/sample-to-mechanism.md names every sample file, and each exists', () => {
  const doc = read(path.resolve(HERE, '..', '..', 'docs', 'sample-to-mechanism.md'));
  for (const c of SAMPLE_CASES) {
    for (const f of [`Sample${c.name}Mechanism`, `Sample${c.name}OpMode`]) {
      assert.ok(doc.includes(f), `the doc mentions ${f}`);
      assert.ok(fs.existsSync(path.join(SAMPLES_DIR, `${f}.java`)), `${f}.java exists`);
    }
  }
  assert.ok(doc.includes('KineticFlywheelHubPidfExample'));
  for (const m of doc.matchAll(/\]\((\.\.\/[^)#]+)\)/g)) {
    assert.ok(fs.existsSync(path.resolve(HERE, '..', '..', 'docs', m[1])), `link target ${m[1]} exists`);
  }
  assert.doesNotMatch(doc, /—|–/, 'no em or en dashes');
});
