// The SDK-free guard over the library's shared core (FRC plan P23; tools/check-sdk-free.mjs): the real library passes
// with its allowlist, and synthetic violations (an FTC SDK import, a WPILib qualified name, Kinetic's FTC glue, a root
// class off the allowlist, a stale allowlist entry) fail, while names inside comments and strings do not count.  The
// javac --release 25 part is not run here (it needs JDK 25): the merge check runs `node tools/check-sdk-free.mjs
// --compile`.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSdkFree, stripJava, REPO } from '../../tools/check-sdk-free.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(HERE, '..', '..', 'tools', 'check-sdk-free.mjs');

/** A throwaway repo with robot/src/com/kinetic/<rel> files. */
function fakeRepo(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-sdkfree-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [rel, text] of Object.entries(files)) {
    const p = path.join(root, 'robot', 'src', 'com', 'kinetic', rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  }
  return root;
}
const CLEAN = {
  'Kinetic.java': 'package com.kinetic;\npublic final class Kinetic { KineticTopic t; }\n',
  'KineticTopic.java': 'package com.kinetic;\npublic final class KineticTopic {}\n',
  'core/Store.java': 'package com.kinetic.core;\nimport java.util.Map;\nimport com.kinetic.Kinetic;\npublic final class Store { Map<String, Kinetic> m; }\n',
  'ftc/FtcGlue.java': 'package com.kinetic.ftc;\nimport com.qualcomm.robotcore.hardware.DcMotor;\npublic final class FtcGlue {}\n',
};
const ALLOW = ['Kinetic', 'KineticTopic'];

test('the real library is SDK-free with its allowlist', () => {
  const r = checkSdkFree();
  assert.deepEqual(r.violations, []);
  assert.deepEqual(r.stale, []);
  assert.ok(r.files.some((f) => f.startsWith('robot/src/com/kinetic/core/')));
  assert.ok(r.files.some((f) => f.startsWith('robot/src/com/kinetic/tuning/')));
  assert.ok(r.files.some((f) => f.startsWith('robot/src/com/kinetic/auto/')));
  assert.ok(!r.files.some((f) => /\/(?:ftc|adapt)\//.test(f)), 'the FTC glue is not checked (it is allowed to use the SDK)');
  assert.equal(path.resolve(REPO), path.resolve(HERE, '..', '..'));
});

test('a clean synthetic library passes; FTC glue outside the shared packages may use the SDK', (t) => {
  const r = checkSdkFree({ root: fakeRepo(t, CLEAN), allow: ALLOW });
  assert.deepEqual(r.violations, []);
});

test('an FTC SDK import in a shared package fails, with the file and line', (t) => {
  const root = fakeRepo(t, { ...CLEAN, 'tuning/Bad.java': 'package com.kinetic.tuning;\n\nimport com.qualcomm.robotcore.hardware.DcMotorEx;\nclass Bad {}\n' });
  const r = checkSdkFree({ root, allow: ALLOW });
  assert.deepEqual(r.violations.map((v) => [v.file, v.line, v.rule, v.name]), [['robot/src/com/kinetic/tuning/Bad.java', 3, 'sdk', 'com.qualcomm']]);
});

test('qualified SDK and WPILib names in code fail; the same names in comments and strings do not', (t) => {
  const root = fakeRepo(t, {
    ...CLEAN,
    'auto/Mixed.java': [
      'package com.kinetic.auto;',
      '/** Works like {@code edu.wpi.first.math.MathUtil} and org.firstinspires.ftc.teamcode code. */',
      'class Mixed {',
      '  // android.util.Log would be nice',
      '  static final String SKIP = "com.qualcomm.";',
      '  static final char C = \'a\';',
      '  static final String BLOCK = """',
      '      edu.wpi.first.wpilibj.Timer',
      '      """;',
      '  double t = edu.wpi.first.wpilibj.Timer.getFPGATimestamp();',
      '  Object log = android.util.Log.class;',
      '}',
    ].join('\n'),
  });
  const r = checkSdkFree({ root, allow: ALLOW });
  assert.deepEqual(r.violations.map((v) => [v.line, v.name]), [[10, 'edu.wpi'], [11, 'android']]);
});

test("Kinetic's FTC glue packages and root classes off the allowlist fail", (t) => {
  const root = fakeRepo(t, {
    ...CLEAN,
    'FtcOnly.java': 'package com.kinetic;\nimport com.qualcomm.robotcore.hardware.HardwareMap;\npublic final class FtcOnly {}\n',
    'core/UsesGlue.java': 'package com.kinetic.core;\nimport com.kinetic.ftc.FtcGlue;\nimport com.kinetic.FtcOnly;\nclass UsesGlue {}\n',
    // an allowed root class that reaches a root class off the list (same package: no import)
    'KineticTopic.java': 'package com.kinetic;\npublic final class KineticTopic { FtcOnly hidden; }\n',
  });
  const r = checkSdkFree({ root, allow: ALLOW });
  const got = r.violations.map((v) => `${path.basename(v.file)}:${v.rule}:${v.name}`).sort();
  assert.deepEqual(got, ['KineticTopic.java:root-class:com.kinetic.FtcOnly', 'UsesGlue.java:kinetic-package:com.kinetic.ftc', 'UsesGlue.java:root-class:com.kinetic.FtcOnly']);
});

test('an allowlist entry with no file is stale', (t) => {
  const r = checkSdkFree({ root: fakeRepo(t, CLEAN), allow: [...ALLOW, 'KineticGone'] });
  assert.deepEqual(r.stale, ['KineticGone']);
});

test('the CLI exits 0 on the real library and 1 on a synthetic violation', (t) => {
  const ok = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /^SDK-free: \d+ files, 0 violations\.$/m);
  const root = fakeRepo(t, { 'core/Bad.java': 'package com.kinetic.core;\nimport org.firstinspires.ftc.robotcore.external.Telemetry;\nclass Bad {}\n' });
  const bad = spawnSync(process.execPath, [SCRIPT, '--root', root, '--json'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  const out = JSON.parse(bad.stdout);
  assert.equal(out.ok, false);
  assert.equal(out.violations[0].name, 'org.firstinspires');
  assert.ok(out.stale.length > 0, 'the real allowlist is stale in a repo without those classes');
  const usage = spawnSync(process.execPath, [SCRIPT, '--nope'], { encoding: 'utf8' });
  assert.equal(usage.status, 2);
});

test('stripJava keeps line numbers and blanks comments, strings, chars, and text blocks', () => {
  const src = 'a // x.y\n/* p.q\n r.s */ b "c.d\\"e" \'f\' """\ng.h\n""" i';
  const out = stripJava(src);
  assert.equal(out.length, src.length);
  assert.equal(out.split('\n').length, src.split('\n').length);
  assert.doesNotMatch(out, /x\.y|p\.q|r\.s|c\.d|g\.h/);
  assert.match(out, /^a /);
  assert.match(out, / i$/);
});
