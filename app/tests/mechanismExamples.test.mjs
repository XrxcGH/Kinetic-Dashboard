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
