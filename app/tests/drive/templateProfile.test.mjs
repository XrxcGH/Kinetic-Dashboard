// The starter template's project loader and Drive Tuning profile.
// Reads the committed fixtures item 9 S13 writes from the pinned template commit (robot/sim/assets/template/kinetic and
// tests/fixtures/template/RobotConstants.java): the map loads with no errors, every Drive Tuning target resolves with no
// anchors, a writer dry run finds every RobotConstants target, and the project targets are in the fixture project.
// Nothing here names one template id as required: the template may add, rename, or drop entries.
// Run: npm test   (node --test; Node runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyTargetEdits } from '../../electron/lib/javaPatterns.ts';
import {
  hardwareName, libraryNote, loadTemplateProject, mechanismHardware, parseTemplateProject, sourceFieldValue, templateTitle, TEMPLATE_MAP_PATH,
} from '../../src/lib/templateProject.ts';
import { parseCurrent, previewValue, targetEdit } from '../../src/pages/drivetuning/applyModel.ts';
import {
  autoLocalizer, blankSetup, fillNames, hardwareCheck, LOCALIZER_KINDS, profileTargets, setupProblem, TEMPLATE_LOCALIZER_IDS, templateLocalizerKind, withoutUnusedBackMotors, withTemplateNames,
} from '../../src/pages/drivetuning/setupModel.ts';
import { detectProfile } from '../../src/tuning/drive/detect.ts';
import { testOrder } from '../../src/tuning/drive/order.ts';
import { kineticMap, localizerTypeTarget, templateDriveTargets, templateUsesImu, TEMPLATE_LOCALIZER_ROLES } from '../../src/tuning/drive/profiles/index.ts';
import { kineticFollower, resolveTargets, targetTokens, targetsFor, TUNABLE_PROFILES } from '../../src/tuning/drive/targetMap.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURE_DIR = path.join(APP, '..', 'robot', 'sim', 'assets', 'template', 'kinetic');
const MAP_TEXT = readFileSync(path.join(FIXTURE_DIR, 'kinetic.template.json'), 'utf8');
const PROJECT = JSON.parse(readFileSync(path.join(FIXTURE_DIR, 'kinetic.project.json'), 'utf8'));
const RC_TEXT = readFileSync(path.join(APP, 'tests', 'fixtures', 'template', 'RobotConstants.java'), 'utf8');

const tpl = parseTemplateProject(MAP_TEXT);
const rcTargets = tpl.targets.filter((t) => t.shape !== 'projectJson');
const RC_FILE = rcTargets[0]?.file;
const drive = templateDriveTargets(tpl.targets);
const LOCALIZERS = ['pinpoint', 'otos', 'deadWheels3', 'deadWheels2', 'driveEncoders'];

// ------------------------------------------------------------------------------------------------ the loader

test('the fixture map loads with no errors: name and versions, hardware roles, and targets by group, mechanism, and POI', () => {
  assert.ok(tpl, 'kinetic.template.json is a template map');
  assert.deepEqual(tpl.errors, []);
  assert.equal(tpl.format, 'kinetic.template/1');
  assert.ok(tpl.template.name && tpl.template.version && tpl.template.kineticVersion);
  assert.equal(templateTitle(tpl.template), `${tpl.template.name} ${tpl.template.version}`);
  assert.equal(tpl.targets.length, JSON.parse(MAP_TEXT).targets.length);
  // Every target is in exactly one group; the mechanism and POI lists hold the entries that name them, in file order.
  assert.equal(Object.values(tpl.byGroup).flat().length, tpl.targets.length);
  for (const [k, list] of Object.entries(tpl.byMechanism)) for (const t of list) assert.equal(t.mechanism, k);
  for (const [k, list] of Object.entries(tpl.byPoi)) for (const t of list) assert.equal(t.poi, k);
  assert.ok(Object.keys(tpl.byMechanism).length > 0 && Object.keys(tpl.byPoi).length > 0);
  // Hardware: drive motors by role, and a mechanism's devices without its prefix.
  for (const role of ['frontLeft', 'frontRight', 'backLeft', 'backRight']) assert.ok(hardwareName(tpl, role), role);
  assert.equal(hardwareName(tpl, 'noSuchRole'), null);
  const mech = Object.keys(tpl.byMechanism)[0];
  const devices = mechanismHardware(tpl, mech);
  for (const [device, name] of Object.entries(devices)) assert.equal(tpl.hardware[`${mech}.${device}`], name);
  assert.ok(Object.keys(devices).length > 0, `${mech} has devices in hardware`);
});

test('the loader reads through the reader it is given, and a file that is not a map is null', async () => {
  const seen = [];
  const p = await loadTemplateProject(async (rel) => (seen.push(rel), MAP_TEXT));
  assert.deepEqual(seen, [TEMPLATE_MAP_PATH]);
  assert.equal(p.targets.length, tpl.targets.length);
  assert.equal(await loadTemplateProject(async () => null), null);
  assert.equal(await loadTemplateProject(async () => { throw new Error('denied'); }), null);
  assert.equal(parseTemplateProject('not json'), null);
  assert.equal(parseTemplateProject('{"targets": 3}'), null);
  // A byte order mark is ignored; a bad entry is left out with a message, the rest load.
  const bad = parseTemplateProject(`\uFEFF{"targets": [${JSON.stringify(rcTargets[0])}, {"id": "x"}]}`);
  assert.equal(bad.targets.length, 1);
  assert.ok(bad.errors.length > 0 && bad.errors.every((e) => /^Entry 2 \(x\): /.test(e)));
  assert.equal(bad.template.name, 'Kinetic starter template');
  assert.equal(bad.template.version, null);
});

test('no target is required by id: dropping any one entry (the alliance chooser included) still loads cleanly', () => {
  const data = JSON.parse(MAP_TEXT);
  for (const drop of [data.targets.find((t) => /CHOOSER/.test(t.id)), data.targets[0], data.targets.at(-1)].filter(Boolean)) {
    const p = parseTemplateProject({ ...data, targets: data.targets.filter((t) => t !== drop) });
    assert.deepEqual(p.errors, [], drop.id);
    assert.equal(p.targets.length, data.targets.length - 1);
  }
});

test('the library note: only when the project has an older Kinetic than the app ships', () => {
  assert.equal(libraryNote({ bundled: '1.9.9', project: '1.9.9' }), null);
  assert.equal(libraryNote({ bundled: '1.9.9', project: '2.0.0' }), null);
  assert.equal(libraryNote({ bundled: '1.9.9', project: null }), null);
  assert.equal(libraryNote(null), null);
  assert.equal(
    libraryNote({ bundled: '1.9.9', project: '1.8.3' }),
    "This project has Kinetic 1.8.3; this app ships 1.9.9. Update Kinetic in this project so the template's values match the app.",
  );
});

test('sourceFieldValue reads a field inside its class chain, with comments ignored', () => {
  const src = 'class A { // TYPE = "no"\n static class B { /* X = 1; */ public static String TYPE = "otos"; static double X = 2.5; static D DIR = D.Dir.REVERSE; } }';
  assert.equal(sourceFieldValue(src, ['A', 'B'], 'TYPE'), 'otos');
  assert.equal(sourceFieldValue(src, ['A', 'B'], 'X'), '2.5');
  assert.equal(sourceFieldValue(src, ['A', 'B'], 'DIR'), 'REVERSE');
  assert.equal(sourceFieldValue(src, ['A', 'C'], 'TYPE'), null);
  assert.equal(sourceFieldValue(src, ['A', 'B'], 'MISSING'), null);
});

// ------------------------------------------------------------------------------------------------ the profile

test('the template is a tunable profile that runs the Kinetic follower, detected from the fixture map with its version', () => {
  assert.ok(TUNABLE_PROFILES.includes('template'));
  assert.ok(kineticFollower('template') && kineticFollower('kinetic') && !kineticFollower('rr1') && !kineticFollower(null));
  const r = detectProfile({ gradle: [], sources: [{ path: RC_FILE, text: RC_TEXT }], projectJson: JSON.stringify(PROJECT), templateJson: MAP_TEXT });
  assert.equal(r.profile, 'template');
  assert.deepEqual(r.evidence, [`Found kinetic.template.json (${tpl.template.name} ${tpl.template.version}).`]);
  for (const drv of ['mecanum', 'tank']) {
    for (const localizer of LOCALIZERS) {
      for (const usesImu of [false, true]) {
        assert.deepEqual(testOrder({ profile: 'template', drive: drv, localizer, usesImu }), testOrder({ profile: 'kinetic', drive: drv, localizer, usesImu }));
      }
    }
  }
});

test('every Drive Tuning target resolves with no anchors, and every measured one has its test in the order (as on the Kinetic profile)', () => {
  assert.ok(drive.length > 0);
  for (const t of tpl.targets) assert.deepEqual(targetTokens(t), [], `${t.id} uses no anchor`);
  for (const localizer of LOCALIZERS) {
    const list = targetsFor(drive, { drive: 'mecanum', localizer });
    const r = resolveTargets(list, {});
    assert.deepEqual(r.unresolved, [], localizer);
    assert.equal(r.targets.length, list.length);
    const tests = new Set(testOrder({ profile: 'template', drive: 'mecanum', localizer, usesImu: templateUsesImu(drive, localizer) }).map((s) => s.test));
    // A value no test in the order measures is one the Kinetic profile cannot reach either (its OTOS order has no push,
    // so the strafe multiplier is typed there), never one only the template misses.
    const unreachable = (targets) => targets.filter((t) => t.measuredBy?.length && (t.phase ?? 1) === 1 && !t.measuredBy.some((k) => tests.has(k))).map((t) => t.id);
    const kineticMisses = new Set(unreachable(targetsFor(kineticMap.targets, { drive: 'mecanum', localizer })));
    for (const id of unreachable(list)) assert.ok(kineticMisses.has(id), `${localizer}: ${id} is measured by no test in the order`);
  }
  // Only the map's drive values: no mechanism, and profileTargets gives them only with the project's map.
  assert.ok(drive.every((t) => !t.mechanism));
  assert.deepEqual(profileTargets('template', null), []);
  assert.deepEqual(profileTargets('template', null, tpl).map((t) => t.id), drive.map((t) => t.id));
});

test('an entry without result or measuredBy inherits them from the Kinetic entry with the same id', () => {
  const k = kineticMap.targets.find((t) => t.measuredBy?.length && t.result && t.result !== t.member);
  const bare = { ...k };
  delete bare.result;
  delete bare.measuredBy;
  const [got] = templateDriveTargets([bare]);
  assert.equal(got.result, k.result);
  assert.deepEqual(got.measuredBy, k.measuredBy);
  // The template's own values win.
  const [own] = templateDriveTargets([{ ...k, result: 'mine', measuredBy: ['VMAX'] }]);
  assert.equal(own.result, 'mine');
  assert.deepEqual(own.measuredBy, ['VMAX']);
  // An entry the drive tests do not measure, without a Kinetic twin and not Advanced, is not a drive target.
  assert.deepEqual(templateDriveTargets([{ ...rcTargets[0], id: 'Other.VALUE', measuredBy: undefined, advanced: undefined }]), []);
});

test('the project targets are in the fixture project', () => {
  const projectTargets = tpl.targets.filter((t) => t.shape === 'projectJson');
  assert.ok(projectTargets.length > 0);
  for (const t of projectTargets) {
    let cur = PROJECT;
    for (const k of t.classChain) cur = cur?.[k];
    assert.ok(cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, t.member), `${t.id} is in kinetic.project.json`);
  }
});

test('a writer dry run on the fixture RobotConstants.java finds every RobotConstants target of the map', () => {
  assert.ok(rcTargets.length > 0);
  assert.ok(rcTargets.every((t) => t.file === RC_FILE), 'one constants file');
  // One target at a time: two entries may name the same field for different localizers (three and two dead wheels).
  for (const t of rcTargets) {
    const e = targetEdit(t, previewValue(t));
    assert.ok(e, `${t.id} has a writer edit`);
    const r = applyTargetEdits(RC_TEXT, RC_FILE, [e]).results.find((x) => x.id === t.id);
    assert.ok(r, `${t.id} has a result`);
    assert.ok(r.status === 'ok' || r.status === 'unchanged', `${t.id}: ${r.status}`);
    assert.notEqual(parseCurrent(r.current, t), undefined, `${t.id} reads its current value (${r.current})`);
  }
});

// ------------------------------------------------------------------------------------------------ Setup prefill

test('Setup starts from the localizer the template code picks and the names its map gives', () => {
  const sources = [{ path: RC_FILE, text: RC_TEXT }];
  const typeTarget = localizerTypeTarget(tpl.targets, TEMPLATE_LOCALIZER_IDS);
  assert.ok(typeTarget, 'the map has a localizer type entry');
  const kind = templateLocalizerKind(tpl, sources);
  assert.equal(kind, sourceFieldValue(RC_TEXT, typeTarget.classChain, typeTarget.member));
  assert.ok(LOCALIZER_KINDS.includes(kind));
  assert.equal(templateLocalizerKind(tpl, []), null, 'no source, no guess');
  for (const localizer of LOCALIZERS) {
    const s = withTemplateNames(blankSetup('mecanum', localizer, false), tpl);
    assert.equal(s.motors.fl.name, tpl.hardware.frontLeft);
    assert.equal(s.motors.br.name, tpl.hardware.backRight);
    assert.equal(s.imu.name, tpl.hardware.imu);
    for (const [job, role] of Object.entries(TEMPLATE_LOCALIZER_ROLES[localizer] ?? {})) assert.equal(s.locNames[job], tpl.hardware[role], `${localizer} ${job}`);
  }
  // A starter kit's project: the drive encoders with the hub IMU, and only the motors its robot has.
  const kitKind = templateLocalizerKind(tpl, [{ path: RC_FILE, text: RC_TEXT.replace('TYPE = "pinpoint"', 'TYPE = "driveEncoders"') }]);
  assert.equal(kitKind, 'driveEncoders');
  assert.equal(templateUsesImu(tpl.targets, kitKind), true);
  // As driveData.ts initialSetup makes it.
  const kitSetup = (devices) => withoutUnusedBackMotors(fillNames(withTemplateNames(blankSetup('tank', kitKind, true), tpl), devices), devices);
  const motor = (name) => ({ name, type: 'DcMotor', className: '' });
  const two = [motor(tpl.hardware.frontLeft), motor(tpl.hardware.frontRight), { name: tpl.hardware.imu, type: 'IMU', className: '' }];
  const s = kitSetup(two);
  assert.deepEqual(s.locNames, {});
  assert.deepEqual([s.motors.fl.name, s.motors.fr.name, s.motors.bl.name, s.motors.br.name], [tpl.hardware.frontLeft, tpl.hardware.frontRight, '', '']);
  assert.equal(setupProblem(hardwareCheck(s, two)), null, 'nothing to fix, so the tests can start');
  const four = kitSetup([...two, motor(tpl.hardware.backLeft), motor(tpl.hardware.backRight)]);
  assert.equal(four.motors.bl.name, tpl.hardware.backLeft, 'a second motor on each side stays');
  const one = kitSetup([...two, motor(tpl.hardware.backLeft)]);
  assert.equal(one.motors.br.name, tpl.hardware.backRight, 'one back motor alone: the missing one is named');
  assert.equal(kitSetup(null).motors.bl.name, tpl.hardware.backLeft, 'not connected: nothing is known about the motors yet');
  // Names already set are kept, and without a template nothing changes.
  const set = blankSetup('mecanum', 'pinpoint', false);
  set.motors.fl.name = 'lf';
  assert.equal(withTemplateNames(set, tpl).motors.fl.name, 'lf');
  assert.equal(withTemplateNames(set, null), set);
});

test('a configuration that decides: the sensor guess follows the robot, in the template order', () => {
  const hw = tpl.hardware;
  const dev = (type, name, className = '') => ({ type, name, className });
  const imu = dev('IMU', hw.imu);
  const wheels = [hw.parLeft, hw.perp].map((n) => dev('DcMotor', n));
  const guess = (...devices) => autoLocalizer(devices, hw);
  assert.equal(guess(imu), 'driveEncoders', 'no sensor, whatever the source of the project names');
  assert.equal(guess(imu, ...wheels), 'deadWheels2');
  assert.equal(guess(imu, ...wheels, dev('DcMotor', hw.parRight)), 'deadWheels3');
  assert.equal(guess(imu, ...wheels, dev('I2cDevice', 'otos', 'SparkFunOTOS')), 'otos');
  assert.equal(guess(dev('I2cDevice', 'otos', 'SparkFunOTOS'), dev('Pinpoint', hw.pinpoint)), 'pinpoint');
});