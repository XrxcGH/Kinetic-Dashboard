// The New project dialog's model (app/src/pages/code/newProjectModel.ts): the defaults from Settings (a
// 6-digit team number is kept and shows the template's 1-to-5-digit problem), the folder name that follows the robot
// name and team number until it is typed, the request template.create takes, the inline problems in the main
// process's own sentences (checkTemplateRequest), the "What Kinetic will do" list, and the success view's actions and
// git wording.  Generic names only.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildRequest,
  chosenKit,
  defaults,
  driveMotorGroups,
  driveMotorLabel,
  editDrive,
  driveMotorHint,
  localizerHint,
  localizerOptions,
  pickKit,
  DEFAULT_ROBOT_NAME,
  editForm,
  firstProblem,
  folderNameFrom,
  gitResultText,
  hasProblems,
  NEW_PROJECT_FIELDS,
  PARENT_EMPTY,
  planLines,
  problems,
  resultActions,
  targetPath,
  TEMPLATE_MISSING_TEXT,
  visibleProblems,
} from '../../src/pages/code/newProjectModel.ts';
import {
  checkTemplateRequest,
  FOLDER_BAD,
  FOLDER_RESERVED,
  PACKAGE_BAD,
  PACKAGE_KEYWORD,
  PACKAGE_RESERVED,
  TEAM_NUMBER_PROBLEM,
  TEMPLATE_PACKAGE,
} from '../../electron/lib/templateCreate.ts';

const APP = fileURLToPath(new URL('../../', import.meta.url));
const read = (rel) => fs.readFileSync(APP + rel, 'utf8');
const TEAM = { number: '12345', name: 'Example Robotics' };
const DIR = 'C:\\Users\\Student\\Robotics\\FtcRobotController';

/** A form every check accepts. */
const good = () => defaults(TEAM, DIR);

test('defaults: the team from Settings, robot name Robot, the open project’s parent folder, and Git on', () => {
  const f = good();
  assert.equal(f.parentDir, 'C:\\Users\\Student\\Robotics');
  assert.equal(f.teamNumber, '12345');
  assert.equal(f.teamName, 'Example Robotics');
  assert.equal(f.robotName, DEFAULT_ROBOT_NAME);
  assert.equal(DEFAULT_ROBOT_NAME, 'Robot', 'the template’s ROBOT_NAME');
  assert.equal(f.folderName, 'Robot-12345');
  assert.equal(f.javaPackage, '');
  assert.equal(f.gitInit, true);
  assert.equal(f.folderTouched, false);
  assert.deepEqual(problems(f), {});
  assert.equal(hasProblems(problems(f)), false);
  assert.equal(targetPath(f), 'C:\\Users\\Student\\Robotics\\Robot-12345');
});

test('defaults with no project and no team: blank fields block Create but show no problem until they are left', () => {
  const f = defaults({ number: '', name: '' }, '');
  assert.equal(f.parentDir, '');
  assert.equal(f.folderName, 'Robot');
  const p = problems(f);
  assert.deepEqual(p.parentDir, [PARENT_EMPTY]);
  assert.deepEqual(p.teamNumber, [TEAM_NUMBER_PROBLEM]);
  assert.deepEqual(p.teamName, ['Enter your team name.']);
  assert.equal(hasProblems(p), true);
  assert.equal(firstProblem(p), PARENT_EMPTY);
  assert.deepEqual(visibleProblems(p, f, {}), {}, 'a fresh form is not covered in red');
  assert.deepEqual(visibleProblems(p, f, { teamName: true }), { teamName: ['Enter your team name.'] });
});

test('a 6-digit team number from Settings is kept and shows the template’s problem (never cut)', () => {
  const f = defaults({ number: '123456', name: 'Example Robotics' }, DIR);
  assert.equal(f.teamNumber, '123456');
  assert.equal(f.folderName, 'Robot-123456');
  const p = problems(f);
  assert.deepEqual(p.teamNumber, [TEAM_NUMBER_PROBLEM]);
  assert.deepEqual(visibleProblems(p, f, {}).teamNumber, [TEAM_NUMBER_PROBLEM], 'shown at once: the field has a value');
  assert.equal(hasProblems(p), true);
  assert.equal(firstProblem(p), TEAM_NUMBER_PROBLEM);
  assert.deepEqual(problems(editForm(f, { teamNumber: '12345' })), {});
});

test('the folder name follows the robot name and team number until the student types one', () => {
  assert.equal(folderNameFrom('Robot', '12345'), 'Robot-12345');
  assert.equal(folderNameFrom('Big Arm Bot', '7'), 'Big-Arm-Bot-7');
  assert.equal(folderNameFrom('  Robot  ', ''), 'Robot');
  assert.equal(folderNameFrom('', '42'), '42');
  assert.equal(folderNameFrom('R2: D2?', '1'), 'R2-D2-1');
  assert.equal(folderNameFrom('', ''), '');
  let f = editForm(good(), { robotName: 'Sprocket' });
  assert.equal(f.folderName, 'Sprocket-12345');
  f = editForm(f, { teamNumber: '99' });
  assert.equal(f.folderName, 'Sprocket-99');
  f = editForm(f, { folderName: 'My project' });
  assert.equal(f.folderTouched, true);
  f = editForm(f, { robotName: 'Other' });
  assert.equal(f.folderName, 'My project', 'a typed folder name stays');
});

test('buildRequest matches TemplateCreateRequest: javaPackage only when set, gitInit a boolean, values trimmed', () => {
  const ipc = read('shared/ipc/template.ts');
  const body = ipc.slice(ipc.indexOf('export interface TemplateCreateRequest {'));
  const keys = [...body.slice(0, body.indexOf('\n}')).matchAll(/^  (\w+)\??:/gm)].map((m) => m[1]).sort();
  assert.deepEqual(keys, ['chassisPreset', 'driveMotor', 'drivetrain', 'folderName', 'gitInit', 'javaPackage', 'localizer', 'parentDir', 'robotName', 'teamName', 'teamNumber']);

  const plain = buildRequest(editForm(good(), { teamName: '  Example Robotics ', robotName: ' Robot ' }));
  assert.deepEqual(Object.keys(plain).sort(), ['folderName', 'gitInit', 'parentDir', 'robotName', 'teamName', 'teamNumber']);
  assert.equal(plain.teamName, 'Example Robotics');
  assert.equal(plain.robotName, 'Robot');
  assert.equal(plain.gitInit, true);
  assert.deepEqual(checkTemplateRequest(plain), []);

  assert.equal('javaPackage' in buildRequest(editForm(good(), { javaPackage: '   ' })), false, 'blank: unchanged (C14)');
  const moved = buildRequest(editForm(good(), { javaPackage: ' org.example.robot ', gitInit: false }));
  assert.equal(moved.javaPackage, 'org.example.robot');
  assert.equal(moved.gitInit, false);
  assert.deepEqual(checkTemplateRequest(moved), []);
});

test('problems: the main process’s own sentences, each under its field', () => {
  const pkg = (v) => problems(editForm(good(), { javaPackage: v })).javaPackage;
  assert.equal(pkg(''), undefined);
  assert.equal(pkg('  '), undefined);
  assert.deepEqual(pkg('Org.Example'), [PACKAGE_BAD]);
  assert.deepEqual(pkg('org..robot'), [PACKAGE_BAD]);
  assert.deepEqual(pkg('org.example.class'), [PACKAGE_KEYWORD]);
  assert.deepEqual(pkg('com.kinetic.robot'), [PACKAGE_RESERVED]);
  assert.deepEqual(pkg('org.example.robot'), undefined);

  const folder = (v) => problems(editForm(good(), { folderName: v })).folderName;
  assert.deepEqual(folder('con'), [FOLDER_RESERVED]);
  assert.deepEqual(folder('COM1.txt'), [FOLDER_RESERVED]);
  assert.deepEqual(folder('a/b'), [FOLDER_BAD]);
  assert.deepEqual(folder('robot.'), [FOLDER_BAD]);

  // Every sentence of the main process's check is shown, and nothing else (the parent folder aside).
  const bad = editForm(good(), { folderName: 'con', teamNumber: '123456', teamName: '', robotName: 'a/b', javaPackage: 'Org.Example' });
  const p = problems(bad);
  const shown = NEW_PROJECT_FIELDS.filter((f) => f !== 'parentDir').flatMap((f) => p[f] ?? []);
  assert.deepEqual(shown.slice().sort(), checkTemplateRequest(buildRequest(bad)).slice().sort());
  assert.deepEqual(Object.keys(p).sort(), ['folderName', 'javaPackage', 'robotName', 'teamName', 'teamNumber']);
});

test('What Kinetic will do: the target, the template version, placeholders, the package, the library, and Git', () => {
  const lines = planLines(good(), { version: '1.0.0' });
  assert.deepEqual(lines.map((l) => l.id), ['target', 'template', 'placeholders', 'package', 'library', 'git']);
  assert.equal(lines[0].code, 'C:\\Users\\Student\\Robotics\\Robot-12345');
  assert.match(lines[1].text, /1\.0\.0/);
  assert.equal(lines[3].code, TEMPLATE_PACKAGE);
  assert.match(lines[3].text, /unchanged/);
  assert.match(lines[4].text, /Kinetic robot library from this app/);
  assert.match(lines[5].text, /first commit/);
  const other = planLines(editForm(defaults({ number: '', name: '' }, ''), { javaPackage: 'org.example.robot', gitInit: false }), null);
  assert.equal(other[0].code, undefined, 'no target until a folder is chosen');
  assert.equal(other[3].code, 'org.example.robot');
  assert.equal(other[5].text, 'No Git repository');
});

test('the success view warns about the first START with a lift or an arm, and does not run the title into the text', () => {
  assert.match(
    read('src/pages/code/NewProjectDialog.tsx'),
    /<strong>Before the first START with a lift or an arm turned on, pass Check on the Mechanisms page, press Write the values on its Save step, then build and deploy\.<\/strong>\{' '\}\s*<span>With a wrong direction constant, it drives up instead of down\. Passing Check alone does not change the robot code\.<\/span>/,
  );
});

test('the success view: START_HERE.md before README.md, Android Studio only when found, and each git state in words', () => {
  const result = (git) => ({ ok: true, projectDir: 'C:\\Robotics\\Robot-12345', git, log: [] });
  const a = resultActions(result('committed'), { startHere: true, readme: true }, { androidStudio: true });
  assert.deepEqual(a.doc, { label: 'Open START_HERE.md', path: 'C:\\Robotics\\Robot-12345\\docs\\START_HERE.md' });
  assert.equal(a.androidStudio, true);
  assert.equal(a.projectDir, 'C:\\Robotics\\Robot-12345');
  const b = resultActions(result('initOnly'), { startHere: false, readme: true }, { androidStudio: false });
  assert.deepEqual(b.doc, { label: 'Open README.md', path: 'C:\\Robotics\\Robot-12345\\README.md' });
  assert.equal(b.androidStudio, false);
  assert.equal(resultActions(result('off'), { startHere: false, readme: false }, { androidStudio: false }).doc, null);

  const words = ['committed', 'initOnly', 'off', 'missing'].map(gitResultText);
  assert.equal(new Set(words).size, 4);
  for (const w of words) assert.match(w, /^[A-Z][^]*\.$/, 'a sentence');
  assert.match(gitResultText('committed'), /first commit/);
  assert.match(gitResultText('initOnly'), /without a first commit/);
  assert.match(gitResultText('initOnly'), /log/, 'the log has the git config commands');
  assert.match(gitResultText('missing'), /not installed/);
  assert.equal(a.gitText, gitResultText('committed'));
});

test('the renderer’s template-missing and target-not-empty sentences are the main process’s (electron/ipc/template.ts)', () => {
  const ipc = read('electron/ipc/template.ts');
  const constant = (name) => new RegExp(`export const ${name} = '([^']*)';`).exec(ipc)?.[1];
  assert.equal(TEMPLATE_MISSING_TEXT, constant('TEMPLATE_MISSING'));
  const seed = read('src/pages/code/newProjectAuditSeed.dev.ts');
  assert.ok(seed.includes(`error: '${constant('TARGET_NOT_EMPTY')}'`), 'the seed’s error state uses TARGET_NOT_EMPTY');
  assert.match(read('src/pages/code/NewProjectDialog.tsx'), /<Callout kind="info">\{TEMPLATE_MISSING_TEXT\}<\/Callout>/);
});

// ------------------------------------------------------------------------------------------------ the drive

/** Drive choices as template.info reads them (generic kit names). */
const DRIVE = {
  drivetrain: 'mecanum',
  drivetrains: ['mecanum', 'tank'],
  driveMotor: { value: 'gobilda-5203-312', choices: ['gobilda-5203-435', 'gobilda-5203-312', 'rev-hd-hex-up-20', 'sdk', 'custom'] },
  chassisPresets: [{ name: 'kit-a', label: 'Kit A', description: 'A tank kit.', drivetrain: 'tank', values: { 'Setup.DRIVE_MOTOR': 'gobilda-5203-312' } }],
};

test('the drive: defaults as shipped and no kit; a kit fills in its drivetrain and motor; a change away from it clears it', () => {
  const f = defaults({ number: '12345', name: 'Example Robotics' }, '', DRIVE);
  assert.deepEqual([f.drivetrain, f.driveMotor, f.chassisPreset], ['mecanum', 'gobilda-5203-312', '']);
  const kit = pickKit(editDrive(f, { driveMotor: 'gobilda-5203-435' }, DRIVE), DRIVE, 'kit-a');
  assert.deepEqual([kit.drivetrain, kit.driveMotor, kit.chassisPreset], ['tank', 'gobilda-5203-312', 'kit-a']);
  assert.equal(chosenKit(kit, DRIVE).label, 'Kit A');
  assert.equal(editDrive(kit, { drivetrain: 'tank' }, DRIVE).chassisPreset, 'kit-a', 'the same value keeps the kit');
  assert.equal(editDrive(kit, { drivetrain: 'mecanum' }, DRIVE).chassisPreset, '');
  assert.equal(editDrive(kit, { driveMotor: 'sdk' }, DRIVE).chassisPreset, '');
  const none = pickKit(kit, DRIVE, '');
  assert.deepEqual([none.drivetrain, none.driveMotor, none.chassisPreset], ['tank', 'gobilda-5203-312', ''], 'No kit leaves the fields as they are');
  // No drive questions (a template without them): nothing in the request, and no plan line.
  const plain = defaults({ number: '12345', name: 'Example Robotics' }, 'C:\\Robotics\\Robot', null);
  assert.deepEqual([plain.drivetrain, plain.driveMotor], ['', '']);
  const req = buildRequest(plain);
  assert.equal('drivetrain' in req || 'driveMotor' in req || 'chassisPreset' in req, false);
  assert.ok(!planLines(plain, null).some((l) => l.id === 'drive'));
});

test('where the position comes from: the template\'s own value, then a kit\'s, then what the student picks', () => {
  const choices = {
    ...DRIVE,
    localizer: { value: 'pinpoint', choices: ['pinpoint', 'otos', 'deadWheels3', 'deadWheels2', 'driveEncoders'] },
    chassisPresets: [{ ...DRIVE.chassisPresets[0], values: { 'Setup.DRIVE_MOTOR': 'gobilda-5203-312', 'Localizer.TYPE': 'driveEncoders' } }],
  };
  const f = defaults({ number: '12345', name: 'Example Robotics' }, 'C:\\Robotics\\Robot', choices);
  assert.equal(f.localizer, 'pinpoint');
  assert.equal(buildRequest(f).localizer, 'pinpoint');
  const kit = pickKit(f, choices, 'kit-a');
  assert.equal(kit.localizer, 'driveEncoders');
  for (const patch of [{ driveMotor: 'gobilda-5203-435' }, { drivetrain: 'mecanum' }]) {
    const next = editDrive(kit, patch, choices);
    assert.deepEqual([next.chassisPreset, buildRequest(next).localizer], ['', 'driveEncoders'], 'the kit goes, its answer stays');
  }
  assert.equal(pickKit(kit, choices, '').localizer, 'driveEncoders', 'No kit leaves the field as it is');
  // A sensor added to the kit's robot: still that kit.
  assert.deepEqual([editForm(kit, { localizer: 'otos' }).chassisPreset, buildRequest(editForm(kit, { localizer: 'otos' })).localizer], ['kit-a', 'otos']);
  // The choices in words, in the map's order, and what follows from each.
  assert.deepEqual(localizerOptions(choices), [
    { value: 'pinpoint', label: 'goBILDA Pinpoint' },
    { value: 'otos', label: 'SparkFun OTOS' },
    { value: 'deadWheels3', label: 'Three dead wheels' },
    { value: 'deadWheels2', label: 'Two dead wheels (with the IMU)' },
    { value: 'driveEncoders', label: 'Drive motor encoders (no sensor)' },
  ]);
  assert.match(localizerHint('driveEncoders', choices), /drifts when wheels slip/);
  assert.match(driveMotorHint('custom'), /INIT stops until you type .*Drive\.TICKS_PER_REV/);
  assert.match(driveMotorHint('sdk'), /goBILDA or UltraPlanetary motor INIT stops/);
  assert.equal(driveMotorHint('gobilda-5203-312'), '');
  assert.match(localizerHint('auto', choices), /a Pinpoint, a SparkFun OTOS, three dead wheels, two dead wheels.*then the drive encoders/);
  for (const id of ['pinpoint', 'otos', 'deadWheels3', 'deadWheels2']) assert.match(localizerHint(id, choices), /INIT stops.*Drive motor encoders/, id);
  assert.doesNotMatch(localizerHint('pinpoint', { ...choices, localizer: { value: 'pinpoint', choices: ['pinpoint', 'otos'] } }), /Drive motor encoders/, 'never points at a choice that is not there');
  assert.equal(planLines(kit, null).find((l) => l.id === 'localizer').code, 'Localizer.TYPE = "driveEncoders"');
  // An older template: no question, nothing in the request, and no plan line.
  const old = defaults({ number: '12345', name: 'Example Robotics' }, '', DRIVE);
  assert.equal(old.localizer, '');
  assert.deepEqual(localizerOptions(DRIVE), []);
  assert.equal('localizer' in buildRequest(old), false);
  assert.ok(!planLines(old, null).some((l) => l.id === 'localizer'));
});

test('the drive in the request and the plan, and the motor list by vendor in the catalog’s words', () => {
  const f = pickKit(defaults({ number: '12345', name: 'Example Robotics' }, 'C:\\Robotics\\Robot', DRIVE), DRIVE, 'kit-a');
  const req = buildRequest(f);
  assert.deepEqual([req.chassisPreset, req.drivetrain, req.driveMotor], ['kit-a', 'tank', 'gobilda-5203-312']);
  assert.deepEqual(checkTemplateRequest(req), []);
  const lines = planLines(f, { version: '1.0.0' });
  assert.deepEqual(lines.map((l) => l.id), ['target', 'template', 'placeholders', 'drive', 'package', 'library', 'git']);
  assert.equal(lines[3].text, 'Set the drivetrain to tank and the drive motor to goBILDA 5203 Series Yellow Jacket, 19.2:1, 312 RPM');
  assert.equal(planLines(editDrive(f, { driveMotor: 'sdk' }, DRIVE), null)[3].text, 'Set the drivetrain to tank and the drive motor to the motor type in the robot configuration');
  assert.deepEqual(
    driveMotorGroups(DRIVE).map((g) => [g.label, g.options.map((o) => o.value)]),
    [
      ['goBILDA', ['gobilda-5203-435', 'gobilda-5203-312']],
      ['REV Robotics', ['rev-hd-hex-up-20']],
      ['Other', ['sdk', 'custom']],
    ],
  );
  assert.equal(driveMotorGroups(DRIVE)[0].options[1].label, 'goBILDA 5203 Series Yellow Jacket, 19.2:1, 312 RPM');
  assert.equal(driveMotorLabel('custom'), 'Another motor (type its ticks per revolution)');
});
