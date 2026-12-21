// New project end to end on the real bundled template (item 9 S13 with S14; TEMPLATE-SPEC C2, C5, and C14):
// template.info() is available in a development build with app/resources/template, and template.create() builds a
// project from kinetic-ftc-template.zip itself: the placeholders in RobotConstants.java are set exactly, the project has
// no library until installLib runs, kinetic.template.json still loads as a target map, a package move rewrites the
// package and import lines and every file and runtime.path while the Android namespace stays, and a second create into
// the same folder is refused.  installLib and git are fakes (as in templateIpc.test.mjs), so no real git runs.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './templateHooks.mjs';
import { loadTemplateTargetMap } from '../../src/tuning/drive/targetMap.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TPL_DIR = path.join(APP, 'resources', 'template');
const TA = 'TeamCode/src/main/assets/kinetic/';
const MANIFEST = `${TA}kinetic.template.json`;
const PKG = 'org/firstinspires/ftc/teamcode';
const RC = `TeamCode/src/main/java/${PKG}/RobotConstants.java`;
const RC_FIXTURE = fs.readFileSync(path.join(APP, 'tests', 'fixtures', 'template', 'RobotConstants.java'), 'utf8');
const MANIFEST_FIXTURE = fs.readFileSync(path.join(APP, '..', 'robot', 'sim', 'assets', 'template', 'kinetic', 'kinetic.template.json'), 'utf8');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-template-e2e-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
globalThis.__templateAppDir = APP;
delete process.env.KINETIC_TEMPLATE_DIR;

const T = await import('../../electron/ipc/template.ts');

let parentN = 0;
const freshParent = () => {
  const p = path.join(root, `parent${parentN++}`);
  fs.mkdirSync(p);
  return p;
};
const req = (over = {}) => ({
  parentDir: freshParent(),
  folderName: 'Robot 2027',
  teamNumber: '12345',
  teamName: 'Gear Grinders',
  robotName: 'Sprocket',
  gitInit: true,
  ...over,
});
const read = (dir, rel) => fs.readFileSync(path.join(dir, ...rel.split('/')), 'utf8');
const has = (dir, rel) => fs.existsSync(path.join(dir, ...rel.split('/')));

/** Fake installLib (records what the project held when it ran) and git. */
function fakes() {
  const calls = [];
  const seen = {};
  return {
    calls,
    seen,
    deps: {
      hasGit: () => true,
      installLib: async (dir) => {
        calls.push(['installLib', dir]);
        seen.libraryBefore = has(dir, 'TeamCode/src/main/java/com/kinetic');
        seen.gradleBefore = has(dir, 'TeamCode/kinetic.gradle');
        seen.teamCode = has(dir, 'TeamCode/build.gradle');
        return { ok: true, code: 0, stdout: 'Copied 125 files to the library folder', stderr: '' };
      },
      git: async (_dir, args) => {
        calls.push(['git', ...args]);
        if (args[0] === 'config') return { ok: true, code: 0, stdout: args[1] === 'user.name' ? 'Student' : 'student@example.com', stderr: '' };
        return { ok: true, code: 0, stdout: '', stderr: '' };
      },
    },
  };
}

/** Every file under a folder, '/'-separated from it. */
function listFiles(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, ...rel.split('/').filter(Boolean)), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFiles(dir, r));
    else out.push(r);
  }
  return out;
}

test('info() in a development build: available, with app/shared/templateInfo.json', async () => {
  const { newProject, ...info } = await T.templateInfo();
  const shared = JSON.parse(fs.readFileSync(path.join(APP, 'shared', T.TEMPLATE_INFO_FILE), 'utf8'));
  assert.deepEqual(info, { available: true, ...shared });
  // The drive questions come from the zip itself (FB-L7; tests/template/templatePresets.test.mjs pins them).
  assert.equal(newProject.drivetrain, 'mecanum');
  // The copy next to the zip says the same (packaged builds and KINETIC_TEMPLATE_DIR read that one).
  process.env.KINETIC_TEMPLATE_DIR = TPL_DIR;
  try {
    assert.deepEqual(await T.templateInfo(), { available: true, ...shared, newProject });
  } finally {
    delete process.env.KINETIC_TEMPLATE_DIR;
  }
});

test('create() from the real template: placeholders exact, no library before installLib, target map intact', async () => {
  const f = fakes();
  const r0 = req();
  const r = await T.createFromTemplate(r0, f.deps);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.projectDir, path.join(r0.parentDir, 'Robot 2027'));
  assert.equal(r.git, 'committed');

  // The three placeholders, each its quoted token only (tokens from the manifest, so a re-pin keeps this test valid).
  const value = { teamNumber: '"12345"', teamName: '"Gear Grinders"', robotName: '"Sprocket"' };
  const placeholders = JSON.parse(MANIFEST_FIXTURE).placeholders;
  assert.deepEqual(new Set(placeholders.map((p) => p.file)), new Set([RC]));
  const expected = placeholders.reduce((text, p) => text.split(p.token).join(value[p.meaning]), RC_FIXTURE);
  assert.notEqual(expected, RC_FIXTURE);
  assert.equal(read(r.projectDir, RC), expected);
  assert.match(read(r.projectDir, RC), /NUMBER = "12345";/);
  assert.match(read(r.projectDir, RC), /NAME = "Gear Grinders";/);
  assert.match(read(r.projectDir, RC), /ROBOT_NAME = "Sprocket";/);
  for (const { token } of placeholders) assert.ok(!read(r.projectDir, RC).includes(token), `${token} is gone`);

  // C5: the library comes only from installLib.
  assert.deepEqual(f.calls[0], ['installLib', r.projectDir]);
  assert.deepEqual(f.seen, { libraryBefore: false, gradleBefore: false, teamCode: true });

  // The manifest is untouched by the placeholders, and still loads.
  assert.equal(read(r.projectDir, MANIFEST), MANIFEST_FIXTURE);
  const map = loadTemplateTargetMap(read(r.projectDir, MANIFEST));
  assert.deepEqual(map.errors, []);
  assert.ok(map.map.targets.length > 0);

  // The whole zip was written: the TA/ fixtures, Gradle files, and the first commit names the template version.
  for (const rel of ['build.gradle', 'settings.gradle', 'gradlew', 'TeamCode/build.gradle', `${TA}kinetic.project.json`, `${TA}layout.json`]) {
    assert.ok(has(r.projectDir, rel), rel);
  }
  const version = JSON.parse(MANIFEST_FIXTURE).template.version;
  assert.ok(f.calls.some((c) => c.join(' ') === `git commit -q -m Start from the Kinetic FTC template ${version}`));
});

test('create() with a package move: package, import, file, and runtime.path move; the namespace stays', async () => {
  const to = 'org.example.robot';
  const toDir = to.replace(/\./g, '/');
  const r = await T.createFromTemplate(req({ javaPackage: to }), fakes().deps);
  assert.equal(r.ok, true, r.error);
  const all = listFiles(r.projectDir);
  // Nothing is left in the old package folders; the sources and tests moved.
  assert.ok(!all.some((f) => f.startsWith(`TeamCode/src/main/java/${PKG}/`) || f.startsWith(`TeamCode/src/test/java/${PKG}/`)));
  const rc = read(r.projectDir, `TeamCode/src/main/java/${toDir}/RobotConstants.java`);
  assert.match(rc, /^package org\.example\.robot;/m);
  assert.match(rc, /NUMBER = "12345";/);
  // package and import lines in every Java file under TeamCode/ moved (R and BuildConfig would stay in the namespace).
  let imports = 0;
  for (const f of all.filter((x) => x.startsWith('TeamCode/') && x.endsWith('.java'))) {
    const text = read(r.projectDir, f);
    for (const line of text.split('\n')) {
      if (/^\s*package\s/.test(line)) assert.match(line, /package org\.example\.robot(\.|;)/, f);
      if (/^\s*import\s+(static\s+)?org\.firstinspires\.ftc\.teamcode\./.test(line)) {
        assert.match(line, /teamcode\.(R|BuildConfig)\b/, `${f}: ${line}`);
      }
      if (/^\s*import\s+(static\s+)?org\.example\.robot\./.test(line)) imports++;
    }
  }
  assert.ok(imports > 0, 'imports of the template package were rewritten');
  // kinetic.template.json: placeholder files, target files, and staticField runtime paths follow.
  const m = JSON.parse(read(r.projectDir, MANIFEST));
  for (const ph of m.placeholders) assert.equal(ph.file, `TeamCode/src/main/java/${toDir}/RobotConstants.java`);
  for (const t of m.targets) {
    assert.ok(!String(t.file).includes(PKG), t.id);
    if (t.runtime?.kind === 'staticField') assert.ok(t.runtime.path.startsWith(`${to}.`), t.id);
  }
  assert.ok(m.targets.some((t) => t.runtime?.kind === 'staticField'), 'the template has staticField targets');
  assert.deepEqual(loadTemplateTargetMap(m).errors, []);
  // C14: the Android namespace stays.
  assert.match(read(r.projectDir, 'TeamCode/build.gradle'), /namespace = 'org\.firstinspires\.ftc\.teamcode'/);
});

test('create() into the same folder again is refused, and the first project stays as it was', async () => {
  const r0 = req();
  const first = await T.createFromTemplate(r0, fakes().deps);
  assert.equal(first.ok, true, first.error);
  const before = read(first.projectDir, RC);
  const f = fakes();
  const again = await T.createFromTemplate({ ...r0, teamNumber: '54321' }, f.deps);
  assert.equal(again.ok, false);
  assert.equal(again.error, T.TARGET_NOT_EMPTY);
  assert.deepEqual(f.calls, []);
  assert.equal(read(first.projectDir, RC), before);
});
