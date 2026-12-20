// Vision-driven mechanisms (7c S30, VISION-TOOLS-SPEC V31): docs/vision-mechanisms.md carries the "Aim is not a turret"
// note and the turret target formula, docs/README.md links it, and robot/examples/KineticVisionAimExample.java aims a
// TURRET KineticMechanismControl in degrees from tx with the angle at capture time. No new controller class: the
// example declares only itself and a plain Target holder, and the library has no aim class. Whether the example
// compiles against robot/sdkstubs is robot/examples/check-examples's job (it must not be on its skip list).
// Run: npm test   (node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const read = (rel) => readFileSync(join(REPO, rel), 'utf8').replace(/\r\n/g, '\n');
const EXAMPLE = 'robot/examples/KineticVisionAimExample.java';
const text = read(EXAMPLE);
/** Code without // comments (string literals in this file hold no "//"). */
const body = text.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
const doc = read('docs/vision-mechanisms.md');

test('the guide has the "Aim is not a turret" note and keeps the simulator\'s Aim/* apart', () => {
  assert.match(doc, /^## Aim is not a turret$/m);
  const note = doc.slice(doc.indexOf('## Aim is not a turret'), doc.indexOf('\n## ', doc.indexOf('## Aim is not a turret') + 3));
  assert.match(note, /`Aim\/\*`/);
  assert.match(note, /heading controller/);
  assert.match(note, /stay as they are/);
});

test('the guide gives the turret target from the angle at capture time, in degrees', () => {
  assert.match(doc, /turret target \(deg\) = the turret's angle when the frame was captured \(deg\) \+ sign × `tx` \(deg\)/);
  assert.match(doc, /\.units\("deg"\)/);
  assert.match(doc, /continuous\(360\)/);
  assert.match(doc, /Only the positions you pass to `update\(\)` are in encoder ticks/);
  assert.match(doc, /heading controller/, 'drivetrain aim uses the drive heading controller');
  assert.match(doc, /atan\(\(blob center x − principal point x\) ÷ fx\)/, 'intake alignment uses the pinhole bearing');
  assert.match(doc, /\]\(\.\.\/robot\/examples\/KineticVisionAimExample\.java\)/);
});

test('docs/README.md links the guide', () => {
  assert.match(read('docs/README.md'), /\| \[Vision-driven mechanisms\]\(vision-mechanisms\.md\) \|/);
});

test('the example aims a TURRET KineticMechanismControl in degrees, from the angle at capture time', () => {
  assert.match(text, /^[\x09\x0a\x20-\x7e]*$/, 'plain ASCII');
  assert.match(body, /Kinetic\.mechanismControl\("Turret", KineticMechanismControl\.Type\.TURRET\)/);
  assert.match(body, /\.units\("deg"\)/);
  assert.match(body, /\.continuous\(360\)/);
  assert.match(body, /angleAt\(now - target\.ageMs \* 0\.001\)/);
  assert.match(text, /return Double\.NaN; \/\/ older than the history/, 'a frame older than the history does not aim');
  assert.match(body, /turret\.goTo\(capturedDeg \+ TX_SIGN \* target\.txDeg\)/);
  assert.equal((body.match(/\bturret\.update\(/g) ?? []).length, 1, 'exactly one update() call');
  const loop = body.slice(body.indexOf('while (opModeIsActive())'));
  assert.ok(loop.includes('turret.update('), 'update() runs inside the OpMode loop');
  assert.ok(body.indexOf('waitForStart()') < body.indexOf('turret.update('), 'nothing moves during INIT');
  assert.ok(loop.indexOf('turret.update(') < loop.indexOf('remember(now, turret.position())'), 'history after update');
});

test('the stand-in camera reports no target until a team replaces it', () => {
  const m = /private void readTarget\(Target out\) \{([\s\S]*?)\n {4}\}/.exec(body);
  assert.ok(m, 'readTarget(Target out)');
  assert.match(m[1], /out\.valid = false;/);
  assert.doesNotMatch(m[1], /out\.valid = true/);
});

test('the example labels every gamepad button it reads', () => {
  assert.match(body, /@TeleOp\(name = \w+\.NAME, group = "Kinetic"\)/);
  assert.match(body, /Kinetic\.controls\(NAME\)/);
  const labeled = new Set([...body.matchAll(/\.driver\("(\w+)", "[^"]+"\)/g)].map((m) => m[1]));
  const read1 = new Set([...body.matchAll(/gamepad1\.(\w+)/g)].map((m) => m[1]));
  assert.ok(read1.size > 0);
  assert.deepEqual([...read1].sort(), [...labeled].sort());
  assert.doesNotMatch(body, /gamepad2\./);
});

test('no new controller class: the example declares only itself and a Target holder, and the library has no aim class', () => {
  const classes = [...body.matchAll(/\bclass (\w+)/g)].map((m) => m[1]);
  assert.deepEqual(classes, ['KineticVisionAimExample', 'Target']);
  assert.doesNotMatch(body, /class Target[^{]*(extends|implements)/);
  const lib = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(REPO, dir))) {
      const rel = `${dir}/${name}`;
      if (statSync(join(REPO, rel)).isDirectory()) walk(rel);
      else if (name.endsWith('.java')) lib.push(name);
    }
  };
  walk('robot/src/com/kinetic');
  assert.deepEqual(lib.filter((n) => /aim/i.test(n)), []);
});

test('check-examples compiles the example (it is not on either skip list)', () => {
  for (const script of ['robot/examples/check-examples.ps1', 'robot/examples/check-examples.sh']) {
    assert.doesNotMatch(read(script), /KineticVisionAimExample/, script);
  }
});

test('the example names no team', () => {
  assert.doesNotMatch(text, /\b\d{4,5}\b/, 'no team numbers');
});
