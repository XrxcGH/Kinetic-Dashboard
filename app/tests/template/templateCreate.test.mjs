// New robot project from the Kinetic template, the pure part (item 9 S14; TEMPLATE-SPEC revision 2, C2 and C14):
// electron/lib/templateCreate.ts checks the request with one plain sentence per problem, applies kinetic.template.json's
// placeholders per file and token (never a global search), and moves the Java packages (package and import lines, and
// every file and runtime.path in kinetic.template.json) while the Android namespace stays.  Runs on the synthetic
// in-memory template in ./fixture.mjs.
// Run: npm test   (node --test; Node runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFromTemplate,
  checkTemplateRequest,
  FOLDER_BAD,
  FOLDER_EMPTY,
  FOLDER_LONG,
  FOLDER_RESERVED,
  MANIFEST_BAD,
  MANIFEST_MISSING,
  movedName,
  movedPath,
  PACKAGE_BAD,
  PACKAGE_KEYWORD,
  PACKAGE_LONG,
  PACKAGE_RESERVED,
  placeholderMeaning,
  TEAM_NUMBER_PROBLEM,
  TEMPLATE_PACKAGE,
} from '../../electron/lib/templateCreate.ts';
import { BINARY, BINARY_BYTES, BLINK, MANIFEST, MANIFEST_OBJECT, PKG_DIR, RC, RC_ACTIVITY, RC_TEST, ROBOT, TELEOP, templateFiles, text } from './fixture.mjs';

const REQ = { folderName: 'Robot 2027', teamNumber: '12345', teamName: 'Gear Grinders', robotName: 'Sprocket' };
const build = (over = {}, files = templateFiles()) => buildFromTemplate(files, { ...REQ, ...over });

test('a good request has no problems', () => {
  assert.deepEqual(checkTemplateRequest(REQ), []);
  assert.deepEqual(checkTemplateRequest({ ...REQ, teamNumber: '7' }), []);
  assert.deepEqual(checkTemplateRequest({ ...REQ, javaPackage: 'org.example.robot' }), []);
  assert.deepEqual(checkTemplateRequest({ ...REQ, javaPackage: '  ' }), [], 'a blank package means unchanged');
});

test('every refusal has its own plain sentence', () => {
  const one = (over) => checkTemplateRequest({ ...REQ, ...over });
  for (const n of ['', '123456', '12a', '-1', '1 2']) assert.deepEqual(one({ teamNumber: n }), [TEAM_NUMBER_PROBLEM], n);
  assert.equal(TEAM_NUMBER_PROBLEM, 'Enter your team number: 1 to 5 digits.');
  assert.deepEqual(one({ teamName: '  ' }), ['Enter your team name.']);
  assert.deepEqual(one({ robotName: '' }), ['Enter your robot name.']);
  assert.deepEqual(one({ teamName: 'Gears/Bolts' }), ['Use a team name without slashes, colons, quotation marks, or the characters * ? < > | ` $.']);
  assert.deepEqual(one({ robotName: 'The "Bot"' }), ['Use a robot name without slashes, colons, quotation marks, or the characters * ? < > | ` $.']);
  assert.deepEqual(one({ teamName: 'x'.repeat(61) }), ['Use a team name of at most 60 characters.']);
  assert.deepEqual(one({ folderName: ' ' }), [FOLDER_EMPTY]);
  assert.equal(FOLDER_EMPTY, 'Enter a name for the new project folder.');
  for (const f of ['a/b', 'a\\b', 'c:x', '..', '.', 'name.', 'name ', ' name', 'a*b']) assert.deepEqual(one({ folderName: f }), [FOLDER_BAD], f);
  assert.match(FOLDER_BAD, /^Use a folder name without slashes, colons, quotation marks, or the characters/);
  for (const f of ['con', 'NUL', 'com1', 'lpt9.txt']) assert.deepEqual(one({ folderName: f }), [FOLDER_RESERVED], f);
  assert.equal(FOLDER_RESERVED, 'Windows reserves that folder name. Choose another name.');
  assert.deepEqual(one({ folderName: 'x'.repeat(101) }), [FOLDER_LONG]);
  for (const p of ['Org.example', 'org..robot', '1team.robot', 'org.example.', 'org-example', 'org.ex ample']) {
    assert.deepEqual(one({ javaPackage: p }), [PACKAGE_BAD], p);
  }
  assert.match(PACKAGE_BAD, /such as org\.example\.robot\.$/);
  for (const p of ['org.class.robot', 'org.example.int']) assert.deepEqual(one({ javaPackage: p }), [PACKAGE_KEYWORD], p);
  for (const p of ['java.robot', 'android', 'com.qualcomm.robot', 'com.kinetic', 'com.kinetic.team', 'org.firstinspires.ftc.robotcore.x']) {
    assert.deepEqual(one({ javaPackage: p }), [PACKAGE_RESERVED], p);
  }
  assert.deepEqual(checkTemplateRequest({ ...REQ, javaPackage: 'com.kineticrobots' }), [], 'only com.kinetic itself is the library');
  assert.deepEqual(one({ javaPackage: `org.${'a'.repeat(200)}` }), [PACKAGE_LONG]);
  // Several problems at once: one sentence each, in field order.
  assert.deepEqual(checkTemplateRequest({ folderName: '', teamNumber: 'x', teamName: '', robotName: '' }), [
    FOLDER_EMPTY,
    TEAM_NUMBER_PROBLEM,
    'Enter your team name.',
    'Enter your robot name.',
  ]);
  // Wrong types read as missing.
  assert.equal(checkTemplateRequest({}).length, 4);
});

test('a refused request builds nothing', () => {
  const r = build({ teamNumber: '123456' });
  assert.equal(r.ok, false);
  assert.deepEqual(r.problems, [TEAM_NUMBER_PROBLEM]);
  assert.deepEqual(r.files, {});
});

test('placeholder meanings', () => {
  assert.equal(placeholderMeaning('teamNumber'), 'teamNumber');
  assert.equal(placeholderMeaning('team number'), 'teamNumber');
  assert.equal(placeholderMeaning('Team-Name'), 'teamName');
  assert.equal(placeholderMeaning('robot_name'), 'robotName');
  assert.equal(placeholderMeaning('season'), null);
  assert.equal(placeholderMeaning(3), null);
});

test('placeholders are applied per file and token, exactly as listed', () => {
  const r = build();
  assert.equal(r.ok, true, r.problems.join(' '));
  assert.equal(r.version, '0.1.0');
  const rc = text(r.files, RC);
  assert.match(rc, /NUMBER = "12345";/);
  assert.match(rc, /NAME = "Gear Grinders";/);
  // The quoted token "Robot" keeps its quotes and leaves RobotConstants and the comment alone.
  assert.match(rc, /ROBOT_NAME = "Sprocket";/);
  assert.match(rc, /public final class RobotConstants \{/);
  assert.match(rc, /RobotConstants holds every value/);
  assert.ok(!rc.includes('"00000"') && !rc.includes('"XXXX"'));
  // Only whole tokens: 00000 inside 100000, and XXXX inside XXXXX, stay.
  assert.match(rc, /MAX_RPM = 100000; \/\/ a large max, not the team number/);
  assert.ok(!rc.includes('112345'));
  assert.match(rc, /MOTOR_PREFIX = "XXXXX";/);
  assert.ok(rc.includes('\r\n'), 'line endings are kept');
  assert.equal(text(r.files, 'README.md'), '# Team 12345 Gear Grinders robot\n\nChange 12345 and Gear Grinders in RobotConstants.Team.\n');
  // A file no placeholder names keeps its tokens: never a global search for XXXX.
  assert.equal(text(r.files, 'docs/NOTES.md'), 'This file is not a placeholder file: XXXX and 00000 stay.\n');
  assert.deepEqual(r.files[BINARY], BINARY_BYTES);
  assert.deepEqual(Object.keys(r.files).sort(), Object.keys(templateFiles()).sort(), 'no file added or lost');
  assert.deepEqual(r.notes, []);
  assert.ok(r.log.includes(`Set the team number in ${RC} (1 place).`));
  assert.ok(r.log.includes('Set the team name in README.md (2 places).'));
  assert.ok(r.log.includes(`Set the robot name in ${RC} (1 place).`));
  // Untouched by placeholders, and the manifest is not rewritten without a package move.
  assert.equal(text(r.files, MANIFEST), text(templateFiles(), MANIFEST));
  // Names are trimmed.
  assert.match(text(build({ teamName: '  Gear Grinders  ' }).files, RC), /NAME = "Gear Grinders";/);
});

test('an unknown placeholder file, a missing token, and an unknown meaning are reported, and the rest still apply', () => {
  const manifest = structuredClone(MANIFEST_OBJECT);
  manifest.placeholders.push(
    { file: 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/Missing.java', token: 'XXXX', meaning: 'teamName' },
    { file: ROBOT, token: 'XXXX', meaning: 'teamName' },
    { file: RC, token: '00000', meaning: 'season' },
    { token: 'XXXX', meaning: 'teamName' },
  );
  const r = build({}, templateFiles(manifest));
  assert.equal(r.ok, true);
  assert.deepEqual(r.notes, [
    'The placeholder XXXX names TeamCode/src/main/java/org/firstinspires/ftc/teamcode/Missing.java, which is not in the template, so it was skipped.',
    `The placeholder XXXX is not in ${ROBOT}, so it was skipped.`,
    `The placeholder 00000 in ${RC} stands for "season", which Kinetic does not know, so it was left as it is.`,
    'A placeholder in kinetic.template.json has no file or token, so it was skipped.',
  ]);
  for (const n of r.notes) assert.ok(r.log.includes(`Note: ${n}`));
  assert.match(text(r.files, RC), /NUMBER = "12345";/);
});

test('without a javaPackage, or with the template package, nothing moves', () => {
  for (const javaPackage of [undefined, '', TEMPLATE_PACKAGE]) {
    const r = build({ javaPackage });
    assert.equal(r.ok, true);
    assert.ok(r.files[RC] && r.files[TELEOP] && r.files[BLINK], String(javaPackage));
    assert.ok(!r.log.some((l) => l.startsWith('Moved')));
  }
});

test('the package move rewrites package, import, file, and runtime.path, and leaves the namespace', () => {
  const to = 'org.example.robot';
  const r = build({ javaPackage: to });
  assert.equal(r.ok, true, r.problems.join(' '));
  const NEW = 'org/example/robot';
  const at = (p) => p.replace(PKG_DIR, NEW);
  // Folders move in every source set and in kotlin/; nothing stays behind.
  for (const p of [RC, ROBOT, TELEOP, BLINK, RC_TEST]) {
    assert.ok(r.files[at(p)], `${at(p)} missing`);
    assert.equal(r.files[p], undefined, `${p} left behind`);
  }
  assert.equal(Object.keys(r.files).length, Object.keys(templateFiles()).length);
  assert.ok(!Object.keys(r.files).some((p) => p.includes(PKG_DIR)));
  // FtcRobotController is FIRST's module and keeps its package.
  assert.ok(r.files[RC_ACTIVITY]);
  assert.match(text(r.files, RC_ACTIVITY), /^package org\.firstinspires\.ftc\.robotcontroller\.internal;/);
  // Package lines, with the placeholders still applied.
  const rc = text(r.files, at(RC));
  assert.match(rc, /^package org\.example\.robot;\r\n/);
  assert.match(rc, /NUMBER = "12345";/);
  assert.match(text(r.files, at(RC_TEST)), /^package org\.example\.robot;/);
  const teleop = text(r.files, at(TELEOP));
  assert.match(teleop, /^package org\.example\.robot\.opmodes;$/m);
  assert.match(teleop, /^import org\.example\.robot\.Robot;$/m);
  assert.match(teleop, /^import org\.example\.robot\.util\.\*;$/m);
  assert.match(teleop, /^import static org\.example\.robot\.RobotConstants\.Team\.NUMBER;$/m);
  assert.match(teleop, /^import com\.qualcomm\.robotcore\.eventloop\.opmode\.TeleOp;$/m);
  // R stays in the Android namespace.
  assert.match(teleop, /^import org\.firstinspires\.ftc\.teamcode\.R;$/m);
  // Kotlin: no semicolons.
  const blink = text(r.files, at(BLINK));
  assert.match(blink, /^package org\.example\.robot\.util$/m);
  assert.match(blink, /^import org\.example\.robot\.Robot$/m);
  // The Android namespace stays.
  assert.equal(text(r.files, 'TeamCode/build.gradle'), "android {\n    namespace = 'org.firstinspires.ftc.teamcode'\n}\n");
  // A qualified name in code is not rewritten (package and import lines only), and the student is told.
  assert.match(teleop, /= org\.firstinspires\.ftc\.teamcode\.RobotConstants\.Team\.NAME;/);
  assert.deepEqual(r.notes, [`${at(TELEOP)} still names ${TEMPLATE_PACKAGE} outside its package and import lines; change it to ${to} by hand.`]);
  // kinetic.template.json: every placeholder file, target file, and runtime.path follow; other values stay.
  const m = JSON.parse(text(r.files, MANIFEST));
  assert.deepEqual(
    m.placeholders.map((p) => p.file),
    [at(RC), at(RC), at(RC), 'README.md', 'README.md'],
  );
  assert.equal(m.targets[0].file, at(RC));
  assert.equal(m.targets[0].runtime.path, 'org.example.robot.RobotConstants.Drive');
  assert.equal(m.targets[1].file, 'kinetic.project.json');
  assert.equal(m.targets[1].runtime.path, 'Auto/Controller/Feedforward/kV');
  assert.deepEqual(m.hardware, MANIFEST_OBJECT.hardware);
  assert.deepEqual(m.template, MANIFEST_OBJECT.template);
  // Binary files are carried as they are.
  assert.deepEqual(r.files[BINARY], BINARY_BYTES);
  assert.ok(r.log.includes('Moved 5 files to the package org.example.robot and rewrote the package and import lines in 5 files.'), r.log.join('\n'));
});

test('movedPath and movedName', () => {
  const to = 'com.example';
  assert.equal(movedPath(`TeamCode/src/main/java/${PKG_DIR}/A.java`, TEMPLATE_PACKAGE, to), 'TeamCode/src/main/java/com/example/A.java');
  assert.equal(movedPath(`TeamCode/src/androidTest/java/${PKG_DIR}/x/B.java`, TEMPLATE_PACKAGE, to), 'TeamCode/src/androidTest/java/com/example/x/B.java');
  assert.equal(movedPath(`TeamCode/src/main/java/${PKG_DIR}extra/A.java`, TEMPLATE_PACKAGE, to), `TeamCode/src/main/java/${PKG_DIR}extra/A.java`);
  assert.equal(movedPath(`Other/src/main/java/${PKG_DIR}/A.java`, TEMPLATE_PACKAGE, to), `Other/src/main/java/${PKG_DIR}/A.java`);
  assert.equal(movedName(TEMPLATE_PACKAGE, TEMPLATE_PACKAGE, to), to);
  assert.equal(movedName(`${TEMPLATE_PACKAGE}.Robot`, TEMPLATE_PACKAGE, to), 'com.example.Robot');
  assert.equal(movedName(`${TEMPLATE_PACKAGE}.BuildConfig`, TEMPLATE_PACKAGE, to), `${TEMPLATE_PACKAGE}.BuildConfig`);
  assert.equal(movedName(`${TEMPLATE_PACKAGE}extra.A`, TEMPLATE_PACKAGE, to), `${TEMPLATE_PACKAGE}extra.A`);
  assert.equal(movedName('Auto/Controller/kP', TEMPLATE_PACKAGE, to), 'Auto/Controller/kP');
});

test('a zip with one folder in front of the project is read from that folder', () => {
  const files = {};
  for (const [p, b] of Object.entries(templateFiles())) files[`Kinetic-FTC-Template/${p}`] = b;
  files['other.txt'] = new TextEncoder().encode('outside');
  const r = buildFromTemplate(files, REQ);
  assert.equal(r.ok, true);
  assert.ok(r.files[RC] && !r.files['other.txt']);
  assert.match(text(r.files, RC), /NUMBER = "12345";/);
});

test('a template without kinetic.template.json, or with a bad one, is refused', () => {
  const files = templateFiles();
  delete files[MANIFEST];
  assert.deepEqual(buildFromTemplate(files, REQ).problems, [MANIFEST_MISSING]);
  const bad = templateFiles();
  bad[MANIFEST] = new TextEncoder().encode('{ not json');
  assert.deepEqual(buildFromTemplate(bad, REQ).problems, [MANIFEST_BAD]);
  const wrong = templateFiles({ ...MANIFEST_OBJECT, format: 'kinetic.template/9' });
  assert.deepEqual(buildFromTemplate(wrong, REQ).problems, [MANIFEST_BAD]);
  // A byte order mark is fine.
  const bom = templateFiles();
  bom[MANIFEST] = new Uint8Array([0xef, 0xbb, 0xbf, ...bom[MANIFEST]]);
  assert.equal(buildFromTemplate(bom, REQ).ok, true);
});
