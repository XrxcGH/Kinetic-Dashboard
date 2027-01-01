// New project's drive questions and kit presets (FTC backends design FB-L7, 2.8, and 4.3; TEMPLATE-SPEC "Amendment
// FB-L6"): electron/lib/templateCreate.ts reads the drive choices of the bundled template (newProjectChoices) and writes
// the request's drive once, as literals (applyDriveSetup through buildFromTemplate): robot.drivetrain into
// kinetic.project.json and each preset target's id into RobotConstants through javaPatterns.  A preset writes only
// values its target's enumValues list, and a motor only when Kinetic's motor catalog has it.  Tiers are read by the
// app's map reader but never offered here until lane fb-auto.
// Pinned on the bundled zip (app/resources/template/kinetic-ftc-template.zip; templateInfo.json says which), plus a
// synthetic template (./fixture.mjs) for the refusals.
// Run: npm test   (node --test; Node runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readZip } from '../../electron/lib/zip.ts';
import { parseMotorCatalog } from '../../shared/motorCatalog.ts';
import {
  buildFromTemplate,
  checkTemplateRequest,
  DRIVETRAINS,
  DRIVE_CHOICE_BAD,
  DRIVE_MOTOR_TARGET,
  DRIVETRAIN_BAD,
  newProjectChoices,
  PROJECT_FILE_MISSING,
  PROJECT_FILE_PATH,
  TEMPLATE_MANIFEST_PATH,
} from '../../electron/lib/templateCreate.ts';
import { offeredPresets, parseTemplateProject } from '../../src/lib/templateProject.ts';
import { MANIFEST_OBJECT, RC, templateFiles, text } from './fixture.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MOTORS = parseMotorCatalog(JSON.parse(readFileSync(path.join(APP, 'shared', 'motorCatalog.json'), 'utf8'))).motors;
const CAT_IDS = MOTORS.map((m) => m.id);
const dec = new TextDecoder();
const enc = new TextEncoder();

/** The bundled zip's files (a fresh copy each call). */
function shipped() {
  const out = {};
  for (const e of readZip(readFileSync(path.join(APP, 'resources', 'template', 'kinetic-ftc-template.zip')))) if (!e.dir) out[e.name] = e.read();
  return out;
}
const SHIPPED = shipped();
const SHIPPED_MAP = JSON.parse(dec.decode(SHIPPED[TEMPLATE_MANIFEST_PATH]));
const RC_PATH = SHIPPED_MAP.targets.find((t) => t.id === DRIVE_MOTOR_TARGET).file;
const REQ = { folderName: 'Robot', teamNumber: '12345', teamName: 'Team', robotName: 'Robot' };
const json = (files, p) => JSON.parse(dec.decode(files[p]));
const driveMotorLine = (files, p = RC_PATH) => dec.decode(files[p]).split('\n').find((l) => /\bDRIVE_MOTOR\s*=/.test(l)).trim();

// ------------------------------------------------------------------------------------------------ the bundled template

test('the bundled template asks for the drivetrain, the drive motor, and the localizer, and offers its chassis presets (no tiers)', () => {
  const c = newProjectChoices(shipped(), MOTORS);
  assert.deepEqual(c, {
    drivetrain: 'mecanum',
    drivetrains: ['mecanum', 'tank'],
    driveMotor: { value: 'gobilda-5203-312', choices: [...CAT_IDS, 'sdk', 'custom'] },
    localizer: { value: 'pinpoint', choices: ['pinpoint', 'otos', 'deadWheels3', 'deadWheels2', 'driveEncoders', 'auto'] },
    chassisPresets: [
      {
        name: 'gobilda-starter',
        label: 'goBILDA FTC Starter Kit',
        description: SHIPPED_MAP.chassisPresets['gobilda-starter'].description,
        drivetrain: 'tank',
        values: { 'Setup.DRIVE_MOTOR': 'gobilda-5203-312', 'Localizer.TYPE': 'driveEncoders' },
      },
      {
        name: 'rev-starter',
        label: 'REV FTC Starter Kit',
        description: SHIPPED_MAP.chassisPresets['rev-starter'].description,
        drivetrain: 'tank',
        values: { 'Setup.DRIVE_MOTOR': 'rev-hd-hex-up-20', 'Localizer.TYPE': 'driveEncoders' },
      },
    ],
  });
  // The app's map reader agrees on what may be offered.
  const tpl = parseTemplateProject(SHIPPED_MAP);
  assert.deepEqual(tpl.errors, []);
  assert.deepEqual(c.chassisPresets.map((p) => p.name), offeredPresets(tpl.chassisPresets).map((p) => p.name));
  // Tiers stay out of New project until fb-auto (design 4.3), even the ones the map fully lists.
  assert.ok(Object.keys(SHIPPED_MAP.tiers).length > 0);
  assert.equal('tiers' in c, false);
});

test('every offered preset writes only values its target allows: in enumValues, and a motor in the catalog', () => {
  const targets = new Map(SHIPPED_MAP.targets.map((t) => [t.id, t]));
  for (const p of newProjectChoices(shipped(), MOTORS).chassisPresets) {
    assert.ok(['mecanum', 'xdrive', 'tank'].includes(p.drivetrain), p.name);
    for (const [id, v] of Object.entries(p.values)) {
      const t = targets.get(id);
      assert.equal(t.valueKind, 'enum', `${p.name} ${id} is a choice`);
      assert.ok(t.enumValues.includes(v), `${p.name} ${id}=${v} is in enumValues`);
      if (id === DRIVE_MOTOR_TARGET) assert.ok(CAT_IDS.includes(v) || ['sdk', 'custom'].includes(v), `${v} is in the catalog`);
    }
  }
});

test('the starter kit, applied once: tank in kinetic.project.json, the drive encoders, the drive motor literal kept, nothing else changed', () => {
  const before = shipped();
  const r = buildFromTemplate(shipped(), { ...REQ, chassisPreset: 'gobilda-starter' }, MOTORS);
  assert.equal(r.ok, true, r.problems.join(' '));
  assert.equal(json(r.files, PROJECT_FILE_PATH).robot.drivetrain, 'tank');
  assert.equal(driveMotorLine(r.files), 'public static String DRIVE_MOTOR = "gobilda-5203-312";');
  // Only the drivetrain line differs in the project file (same formatting, same motor values: the motor did not change).
  const a = dec.decode(before[PROJECT_FILE_PATH]).split('\n');
  const b = dec.decode(r.files[PROJECT_FILE_PATH]).split('\n');
  assert.equal(a.length, b.length);
  assert.deepEqual(b.filter((l, i) => l !== a[i]), ['    "drivetrain": "tank",']);
  // The kit has no odometry sensor, so its robot takes the position from the drive motors.
  const rcA = dec.decode(before[RC_PATH]).split('\n');
  const rcB = dec.decode(r.files[RC_PATH]).split('\n');
  assert.deepEqual(rcB.filter((l, i) => l !== rcA[i] && !/NUMBER|NAME/.test(l)).map((l) => l.trim()), ['public static String TYPE = "driveEncoders";']);
  assert.ok(r.log.includes('Started from the kit goBILDA FTC Starter Kit.'));
  assert.ok(r.log.includes(`Set the drivetrain to tank in ${PROJECT_FILE_PATH}.`));
});

test('a new drive motor is written as a literal, and the project file follows it as Tunables does', () => {
  const r = buildFromTemplate(shipped(), { ...REQ, drivetrain: 'mecanum', driveMotor: 'gobilda-5203-435' }, MOTORS);
  assert.equal(r.ok, true, r.problems.join(' '));
  assert.equal(driveMotorLine(r.files), 'public static String DRIVE_MOTOR = "gobilda-5203-435";');
  const robot = json(r.files, PROJECT_FILE_PATH).robot;
  assert.equal(robot.drivetrain, 'mecanum');
  assert.equal(robot.motor.rpm, 435);
  assert.equal(robot.provenance.maxWheelSpeedIn, 'datasheet');
  assert.ok(Math.abs(robot.maxWheelSpeedIn - (435 / 60) * Math.PI * robot.wheelDiameterIn) < 1e-9);
  assert.ok(r.log.includes(`Set ${DRIVE_MOTOR_TARGET} to gobilda-5203-435 in ${RC_PATH}.`));
  // The request wins over the kit, and the package move follows the drive.
  const moved = buildFromTemplate(shipped(), { ...REQ, chassisPreset: 'gobilda-starter', driveMotor: 'sdk', javaPackage: 'org.example.robot' }, MOTORS);
  assert.equal(moved.ok, true, moved.problems.join(' '));
  assert.equal(driveMotorLine(moved.files, RC_PATH.replace('org/firstinspires/ftc/teamcode', 'org/example/robot')), 'public static String DRIVE_MOTOR = "sdk";');
  assert.equal(json(moved.files, PROJECT_FILE_PATH).robot.drivetrain, 'tank');
  assert.equal(json(moved.files, PROJECT_FILE_PATH).robot.motor.rpm, 312, 'sdk changes no motor value');
});

// The Java tests themselves need Gradle, so this reads them: what New project may change, they must not expect as shipped.
test("the template's own unit tests fit a tank project and a project with its own package", () => {
  const r = buildFromTemplate(shipped(), { ...REQ, drivetrain: 'tank', javaPackage: 'org.example.robot' }, MOTORS);
  assert.equal(r.ok, true, r.problems.join(' '));
  const tests = Object.keys(r.files).filter((f) => f.startsWith('TeamCode/src/test/java/') && f.endsWith('.java'));
  assert.ok(tests.length > 10, `${tests.length} test files`);
  const typedIn = tests.filter((f) => dec.decode(r.files[f]).includes('org/firstinspires/ftc/teamcode'));
  assert.deepEqual(typedIn, [], 'no test has the original package folder typed in');
  const mapTest = dec.decode(r.files[tests.find((f) => f.endsWith('/TemplateMapTest.java'))]);
  const allowed = /DRIVETRAINS = new HashSet<String>\(Arrays\.asList\(([^)]*)\)\)/.exec(mapTest)?.[1] ?? '';
  assert.deepEqual([...allowed.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort(), [...DRIVETRAINS].sort());
  assert.doesNotMatch(mapTest, /assertEquals\("[^"]*", robot\.get\("drivetrain"\)\)/, 'no single drivetrain is expected');
});

// Template 1.0.0 failed this: a project with the motor "custom" or "sdk" failed its own unit tests, and one with an OTOS
// or dead wheels failed too.
test("the template's own unit tests build a robot with every drive motor and localizer New project offers", () => {
  const tests = Object.keys(SHIPPED).filter((f) => f.startsWith('TeamCode/src/test/java/') && f.endsWith('.java')).map((f) => [f, dec.decode(SHIPPED[f])]);
  // The fake robot has fixed parts, so a test that builds one sets its own constants first, not the ones the team chose.
  const example = tests.find(([f]) => f.endsWith('/ExampleConstants.java'))?.[1] ?? '';
  for (const id of [DRIVE_MOTOR_TARGET, 'Drive.TICKS_PER_REV', 'Localizer.TYPE']) assert.ok(example.includes(`RobotConstants.${id} = `), `ExampleConstants sets ${id}`);
  const builders = tests.filter(([f, code]) => f.endsWith('/PresetsTest.java') || (f.endsWith('Test.java') && /new (FakeRobotParts|OpModeRig)\(/.test(code)));
  assert.ok(builders.length >= 3, `${builders.length} tests build a robot`);
  assert.deepEqual(builders.filter(([, code]) => !code.includes('constants.install()')).map(([f]) => f), []);
});

// Fails on a template older than 1.1.0: every kit, and no kit, must give the protection against a hub that lost power.
test('every kit, and no kit, makes a project with the encoder power-loss protection and the new constants', () => {
  const kits = [undefined, ...newProjectChoices(shipped(), MOTORS).chassisPresets.map((p) => p.name)];
  assert.ok(kits.length > 1);
  const src = 'TeamCode/src/main/java/org/example/robot';
  for (const chassisPreset of kits) {
    const r = buildFromTemplate(shipped(), { ...REQ, teamName: 'Gear Grinders', chassisPreset, javaPackage: 'org.example.robot' }, MOTORS);
    assert.equal(r.ok, true, r.problems.join(' '));
    assert.deepEqual(r.notes, [], `${chassisPreset}`);
    for (const f of ['SavedZero', 'EncoderWatch']) assert.ok(r.files[`${src}/subsystems/mechanisms/${f}.java`], `${chassisPreset}: ${f}`);
    const rc = dec.decode(r.files[`${src}/RobotConstants.java`]);
    for (const c of ['OPERATOR_REHOME', 'OPERATOR_TURRET_ZERO', 'COMMAND_TIMEOUT_S']) assert.match(rc, new RegExp(`public static \\w+ ${c} = `), `${chassisPreset}: ${c}`);
    assert.ok(rc.includes('12345') && rc.includes('Gear Grinders'), `${chassisPreset}: placeholders`);
    for (const t of json(r.files, TEMPLATE_MANIFEST_PATH).targets.filter((x) => x.file.endsWith('.java'))) assert.ok(r.files[t.file], `${chassisPreset}: ${t.file}`);
  }
});

test('no drive in the request changes nothing', () => {
  const before = shipped();
  const r = buildFromTemplate(shipped(), REQ, MOTORS);
  assert.equal(r.ok, true);
  assert.deepEqual(r.files[PROJECT_FILE_PATH], before[PROJECT_FILE_PATH]);
  assert.ok(!r.log.some((l) => /drivetrain|DRIVE_MOTOR|kit/.test(l)));
});

// ------------------------------------------------------------------------------------------------ refusals

test('the writer refuses a value the map does not list, a motor not in the catalog, an unknown kit, and a bad drivetrain', () => {
  const refused = (over, motors = MOTORS) => {
    const r = buildFromTemplate(shipped(), { ...REQ, ...over }, motors);
    assert.equal(r.ok, false, JSON.stringify(over));
    assert.deepEqual(r.files, {}, 'nothing is written');
    return r.problems;
  };
  assert.deepEqual(refused({ driveMotor: 'acme-9000' }), [`This template's ${DRIVE_MOTOR_TARGET} does not offer acme-9000.`]);
  assert.deepEqual(refused({ chassisPreset: 'no-such-kit' }), ['This template has no kit called no-such-kit. Choose a kit from the list.']);
  assert.deepEqual(refused({ drivetrain: 'swerve' }), [DRIVETRAIN_BAD]);
  // A catalog the map lists but Kinetic does not have (an older app): the motor is refused, sdk and custom are not.
  const fewer = MOTORS.filter((m) => m.id !== 'gobilda-5203-435');
  assert.deepEqual(refused({ driveMotor: 'gobilda-5203-435' }, fewer), ["gobilda-5203-435 is not in Kinetic's motor catalog, so Kinetic cannot set Setup.DRIVE_MOTOR to it."]);
  assert.equal(buildFromTemplate(shipped(), { ...REQ, driveMotor: 'custom' }, fewer).ok, true);
  assert.equal(newProjectChoices(shipped(), fewer).driveMotor.choices.includes('gobilda-5203-435'), false);
});

/** The synthetic template with a drive motor selector, a project file, and these chassis presets. */
function synthetic(chassisPresets, { project = true } = {}) {
  const manifest = structuredClone(MANIFEST_OBJECT);
  manifest.targets.push(
    { id: 'Setup.DRIVE_MOTOR', file: RC, classChain: ['RobotConstants', 'Setup'], member: 'DRIVE_MOTOR', shape: 'staticField', units: '', applies: 'nextInit', valueKind: 'enum', enumValues: ['gobilda-5203-312', 'acme-1', 'sdk', 'custom'] },
    { id: 'Setup.LEDS', file: RC, classChain: ['RobotConstants', 'Setup'], member: 'LEDS', shape: 'staticField', units: '', applies: 'nextInit', valueKind: 'enum', enumValues: ['none', 'blinkin'] },
  );
  manifest.chassisPresets = chassisPresets;
  const files = templateFiles(manifest);
  files[RC] = enc.encode(
    text(files, RC).replace(
      '    public static final class Drive {',
      '    public static final class Setup {\r\n        public static String DRIVE_MOTOR = "gobilda-5203-312";\r\n        public static String LEDS = "none";\r\n    }\r\n    public static final class Drive {',
    ),
  );
  if (project) files[PROJECT_FILE_PATH] = enc.encode('{\n  "version": 1,\n  "robot": {\n    "drivetrain": "mecanum"\n  }\n}\n');
  return files;
}

test('a synthetic template: presets that cannot be written whole are not offered, and are refused when asked for', () => {
  const presets = {
    kit: { label: 'Kit', 'robot.drivetrain': 'tank', 'Setup.DRIVE_MOTOR': 'gobilda-5203-312', 'Setup.LEDS': 'blinkin' },
    unlisted: { 'Setup.DRIVE_MOTOR': 'gobilda-5203-435' },
    uncataloged: { 'Setup.DRIVE_MOTOR': 'acme-1' },
    dimension: { 'Drive.WHEEL_DIAMETER': 3.78 },
    nowhere: { 'Setup.NOPE': 'x' },
    swerve: { 'robot.drivetrain': 'swerve' },
    // Valid, but X-drive is not a drivetrain the dialog offers yet, so picking it would hide the choice.
    xdrive: { 'robot.drivetrain': 'xdrive', 'Setup.DRIVE_MOTOR': 'gobilda-5203-312' },
    // The app's map reader refuses a label that is not text, so New project does not offer it either.
    badLabel: { label: 5, 'Setup.DRIVE_MOTOR': 'gobilda-5203-312' },
  };
  const files = synthetic(presets);
  const c = newProjectChoices(files, MOTORS);
  assert.deepEqual(c.chassisPresets.map((p) => p.name), ['kit']);
  assert.deepEqual(c.driveMotor, { value: 'gobilda-5203-312', choices: ['gobilda-5203-312', 'sdk', 'custom'] });
  assert.equal(c.localizer, null, 'a map without the localizer type asks no question about it');
  assert.deepEqual(buildFromTemplate(synthetic(presets), { ...REQ, localizer: 'pinpoint' }, MOTORS).problems, ['This template has no Localizer.TYPE setting, so Kinetic cannot set it.']);
  const ask = (name) => buildFromTemplate(synthetic(presets), { ...REQ, chassisPreset: name }, MOTORS);
  assert.deepEqual(ask('unlisted').problems, ["This template's Setup.DRIVE_MOTOR does not offer gobilda-5203-435."]);
  assert.deepEqual(ask('uncataloged').problems, ["acme-1 is not in Kinetic's motor catalog, so Kinetic cannot set Setup.DRIVE_MOTOR to it."]);
  assert.deepEqual(ask('dimension').problems, ['Drive.WHEEL_DIAMETER is not a choice Kinetic can set in a new project.']);
  assert.deepEqual(ask('nowhere').problems, ['This template has no Setup.NOPE setting, so Kinetic cannot set it.']);
  assert.deepEqual(ask('swerve').problems, [DRIVETRAIN_BAD]);
  // The whole kit, in one javaPatterns pass over the CRLF file: both literals, line endings kept.
  const r = ask('kit');
  assert.equal(r.ok, true, r.problems.join(' '));
  const rc = text(r.files, RC);
  assert.match(rc, /public static String DRIVE_MOTOR = "gobilda-5203-312";\r\n {8}public static String LEDS = "blinkin";\r\n/);
  assert.equal(JSON.parse(text(r.files, PROJECT_FILE_PATH)).robot.drivetrain, 'tank');
  assert.deepEqual(r.log.filter((l) => /kit|Set (Setup|the drivetrain)/.test(l)), [
    'Started from the kit Kit.',
    `Set Setup.LEDS to blinkin in ${RC}.`,
    `Set the drivetrain to tank in ${PROJECT_FILE_PATH}.`,
  ]);
  // Without kinetic.project.json there is no drive question, and a drivetrain is refused.
  assert.equal(newProjectChoices(synthetic(presets, { project: false }), MOTORS), null);
  assert.deepEqual(buildFromTemplate(synthetic(presets, { project: false }), { ...REQ, drivetrain: 'tank' }, MOTORS).problems, [PROJECT_FILE_MISSING]);
});

test('checkTemplateRequest: the drivetrain is mecanum, xdrive, or tank; the motor and kit are plain ids', () => {
  const ok = { ...REQ };
  assert.deepEqual(checkTemplateRequest({ ...ok, drivetrain: 'tank', driveMotor: 'gobilda-5203-312', chassisPreset: 'gobilda-starter' }), []);
  assert.deepEqual(checkTemplateRequest({ ...ok, drivetrain: 'swerve' }), [DRIVETRAIN_BAD]);
  assert.deepEqual(checkTemplateRequest({ ...ok, driveMotor: 5 }), [DRIVE_CHOICE_BAD]);
  assert.deepEqual(checkTemplateRequest({ ...ok, chassisPreset: '../x' }), [DRIVE_CHOICE_BAD]);
  assert.deepEqual(checkTemplateRequest({ ...ok, localizer: 'a b' }), [DRIVE_CHOICE_BAD]);
});
