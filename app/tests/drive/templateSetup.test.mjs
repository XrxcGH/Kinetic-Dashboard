// The starter template's hardware selection in the app (FTC backends design FB-L5 and FB-L6, KR 19, 20, and 24;
// TEMPLATE-SPEC "Amendment FB-L6"): the `tiers` presets, the `when.driveMotor` and `when.odometryPod` conditions,
// `xdrive` and `auto`, the robot's `Setup/` resolution, 0 means derive for the 7 ticks fields, the motor selectors'
// catalog copy, the project file that follows the drive motor, the PUSH_FORWARD and VMAX catalog cross-check, and the
// PathPlanner export's drive motor.
//
// The committed template fixtures are at template 1.0.0 (8d32127), which ships Setup.DRIVE_MOTOR, Setup.ODOMETRY_POD,
// check set on Localizer.TYPE and Vision.BACKEND, the drive and pod ticks fields at 0, and the flat `tiers` and
// `chassisPresets` objects (FB-L7), whose starter tier and kits write driveEncoders.
// The entries it does not ship yet (Setup.LEDS, auto on Localizer.TYPE and Vision.BACKEND, and a mechanism MOTOR
// selector) are added to an in-memory copy of the fixture map here, as the template lanes (fb-mech, fb-auto) will add
// them to the real one.
// Run: npm test   (node --test; Node runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMotorCatalog } from '../../shared/motorCatalog.ts';
import { offeredPresets, parseTemplateProject } from '../../src/lib/templateProject.ts';
import {
  AUTO, DERIVED_TICKS, deriveTicks, driveCatalogRef, driveMotorProjectValues, effectiveTicks, MOTOR_CUSTOM, MOTOR_SDK, motorSelectorProblems,
  motorSelectors, parseSetupTopics, POD_TICKS_PER_IN, selectorValue, setupTargetIds, templateCodeValues, TEMPLATE_SELECTORS,
} from '../../src/lib/templateSetup.ts';
import { catalogCheckText } from '../../src/pages/drivetuning/analysisHelpers.ts';
import { analyzeRun } from '../../src/pages/drivetuning/analyze.ts';
import { resolveLocalizer, templateLocalizerKind } from '../../src/pages/drivetuning/setupModel.ts';
import { selectorProjectWrite, tunableSetupValues, withDerivedNotes } from '../../src/pages/tunables/templateMap.ts';
import { pickPathPlannerMotor } from '../../src/autobuilder/interop/pathplannerExport.ts';
import { checkValue, holonomicDrive, targetProblems, targetsFor } from '../../src/tuning/drive/targetMap.ts';
import { TARGET_MAPS } from '../../src/tuning/drive/profiles/index.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURE_DIR = path.join(APP, '..', 'robot', 'sim', 'assets', 'template', 'kinetic');
const MAP = JSON.parse(readFileSync(path.join(FIXTURE_DIR, 'kinetic.template.json'), 'utf8'));
const PROJECT = JSON.parse(readFileSync(path.join(FIXTURE_DIR, 'kinetic.project.json'), 'utf8'));
const RC_TEXT = readFileSync(path.join(APP, 'tests', 'fixtures', 'template', 'RobotConstants.java'), 'utf8');
const MOTORS = parseMotorCatalog(JSON.parse(readFileSync(path.join(APP, 'shared', 'motorCatalog.json'), 'utf8'))).motors;
const CAT_IDS = MOTORS.map((m) => m.id);
const MOTOR_CHOICES = [...CAT_IDS, MOTOR_SDK, MOTOR_CUSTOM];
const RC_FILE = MAP.targets.find((t) => t.id === 'Drive.TICKS_PER_REV').file;

const rel = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${a} vs ${b} (relative ${tol})`);

/** A RobotConstants target in the fixture's style (a static field of RobotConstants.<section>). */
function rcTarget(id, extra) {
  const parts = id.split('.');
  const member = parts.pop();
  return {
    id,
    file: RC_FILE,
    classChain: ['RobotConstants', ...parts],
    member,
    shape: 'staticField',
    units: '',
    applies: 'nextInit',
    runtime: { path: `org.firstinspires.ftc.teamcode.RobotConstants.${parts.join('.')}.${member}`, kind: 'staticField' },
    ...extra,
  };
}

/** The fixture map plus the entries it does not ship yet (test fixture only; the committed map is at 7c97e99). */
function mapWithSelectors({ tiers, localizerAuto = true } = {}) {
  const m = structuredClone(MAP);
  const loc = m.targets.find((t) => t.id === 'Localizer.TYPE');
  if (localizerAuto) loc.enumValues = [AUTO, 'pinpoint', 'otos', 'deadWheels3', 'deadWheels2', 'driveEncoders'];
  const vis = m.targets.find((t) => t.id === 'Vision.BACKEND');
  vis.enumValues = [AUTO, 'webcam', 'limelight'];
  m.targets.push(
    rcTarget('Setup.LEDS', { valueKind: 'enum', enumValues: [AUTO, 'gobildaRgb', 'blinkin', 'none'], check: 'set', group: 'Setup' }),
    rcTarget('Mechanisms.Lift.MOTOR', { valueKind: 'enum', enumValues: MOTOR_CHOICES, mechanism: 'Lift' }),
    rcTarget('Mechanisms.Lift.GEAR_RATIO', { valueKind: 'number', units: 'ratio', mechanism: 'Lift' }),
    rcTarget('Mechanisms.Lift.SPOOL_DIAMETER_IN', { valueKind: 'number', units: 'in', mechanism: 'Lift' }),
  );
  if (tiers) m.tiers = tiers;
  return m;
}

/** RobotConstants source with these static fields set (a field that is not in the text goes into an appended class). */
function rcWith(values) {
  let text = RC_TEXT;
  const setup = [];
  for (const [id, v] of Object.entries(values)) {
    const member = id.split('.').pop();
    const lit = typeof v === 'string' ? `"${v}"` : String(v);
    const re = new RegExp(`(\\b${member}\\s*=\\s*)("(?:[^"\\\\]|\\\\.)*"|[^;]+);`);
    if (re.test(text) && !id.startsWith('Mechanisms.Lift.MOTOR') && !/SPOOL|Lift\.GEAR/.test(id)) text = text.replace(re, `$1${lit};`);
    else setup.push([id, lit]);
  }
  // Fields the fixture does not have yet go into nested classes appended to RobotConstants (only the reader sees them).
  const byClass = new Map();
  for (const [id, lit] of setup) {
    const parts = id.split('.');
    const member = parts.pop();
    const key = parts.join('.');
    if (!byClass.has(key)) byClass.set(key, []);
    byClass.get(key).push(`public static ${lit.startsWith('"') ? 'String' : 'double'} ${member} = ${lit};`);
  }
  let extra = '';
  for (const [key, lines] of byClass) {
    const parts = key.split('.');
    let open = '';
    let close = '';
    for (const p of parts) {
      open += `public static class ${p} { `;
      close += ' }';
    }
    extra += `\nclass RobotConstantsExtra${parts.join('')} { ${open}${lines.join(' ')}${close} }\n`;
  }
  return text + extra;
}

// ------------------------------------------------------------------------------------------------ FB-L6: the map schema

test('the 8d32127 fixture map loads with no errors: its presets as shipped, and one motor selector (Setup.DRIVE_MOTOR)', () => {
  const tpl = parseTemplateProject(MAP);
  assert.deepEqual(tpl.errors, []);
  // The tiers, flat with their text keys.
  assert.deepEqual(Object.keys(tpl.tiers), ['starter', 'standard', 'advanced']);
  assert.equal(tpl.tiers.starter.label, 'Starter');
  assert.match(tpl.tiers.starter.description, /hub IMU/);
  assert.deepEqual(tpl.tiers.starter.values, { 'Localizer.TYPE': 'driveEncoders', 'Vision.BACKEND': 'webcam' });
  assert.deepEqual(tpl.tiers.starter.pending, {});
  assert.deepEqual(tpl.tiers.standard.values, { 'Localizer.TYPE': 'pinpoint', 'Vision.BACKEND': 'webcam' });
  assert.deepEqual(tpl.tiers.advanced.values, { 'Localizer.TYPE': 'pinpoint', 'Vision.BACKEND': 'limelight' });
  assert.deepEqual(offeredPresets(tpl.tiers).map((p) => p.name), ['starter', 'standard', 'advanced']);
  // The chassis presets: the drivetrain (a project-file field), the drive motor id, and the localizer id, nothing else.
  assert.deepEqual(tpl.chassisPresets, {
    'gobilda-starter': {
      label: 'goBILDA FTC Starter Kit',
      description: MAP.chassisPresets['gobilda-starter'].description,
      drivetrain: 'tank',
      values: { 'Setup.DRIVE_MOTOR': 'gobilda-5203-312', 'Localizer.TYPE': 'driveEncoders' },
      pending: {},
      invalid: [],
    },
    'rev-starter': {
      label: 'REV FTC Starter Kit',
      description: MAP.chassisPresets['rev-starter'].description,
      drivetrain: 'tank',
      values: { 'Setup.DRIVE_MOTOR': 'rev-hd-hex-up-20', 'Localizer.TYPE': 'driveEncoders' },
      pending: {},
      invalid: [],
    },
  });
  assert.deepEqual(offeredPresets(tpl.chassisPresets).map((p) => p.name), ['gobilda-starter', 'rev-starter']);
  assert.ok(CAT_IDS.includes(tpl.chassisPresets['rev-starter'].values['Setup.DRIVE_MOTOR']));
  assert.ok(CAT_IDS.includes(tpl.chassisPresets['gobilda-starter'].values['Setup.DRIVE_MOTOR']));
  assert.deepEqual(motorSelectors(tpl, MOTORS).map((t) => t.id), ['Setup.DRIVE_MOTOR']);
  assert.deepEqual(tpl.targets.find((t) => t.id === 'Setup.DRIVE_MOTOR').enumValues, MOTOR_CHOICES);
  assert.deepEqual(motorSelectorProblems(tpl, MOTORS), []);
  const pod = tpl.targets.find((t) => t.id === 'Setup.ODOMETRY_POD');
  assert.deepEqual(pod.enumValues, ['gobilda-4bar', 'gobilda-swingarm', MOTOR_CUSTOM]);
  assert.equal(pod.check, 'set');
});

test('tiers: each preset keeps only values its target allows, and names the rest', () => {
  const tiers = {
    starter: { 'Localizer.TYPE': 'driveEncoders', 'Vision.BACKEND': 'webcam', 'Setup.LEDS': 'none' },
    standard: { 'Localizer.TYPE': 'pinpoint', 'Vision.BACKEND': 'webcam', 'Setup.LEDS': AUTO },
    advanced: { 'Localizer.TYPE': 'pinpoint', 'Vision.BACKEND': 'limelight', 'Setup.LEDS': AUTO, 'Setup.IMU': 'hub', 'Vision.ENABLED': 'yes' },
  };
  const tpl = parseTemplateProject(mapWithSelectors({ tiers }));
  assert.deepEqual(tpl.tiers.starter.values, tiers.starter);
  assert.deepEqual(tpl.tiers.starter.pending, {});
  assert.equal(tpl.tiers.starter.label, 'starter', 'no label: the name');
  assert.equal(tpl.tiers.starter.description, null);
  assert.deepEqual(tpl.tiers.standard.values, tiers.standard);
  assert.deepEqual(tpl.tiers.advanced.values, { 'Localizer.TYPE': 'pinpoint', 'Vision.BACKEND': 'limelight', 'Setup.LEDS': AUTO });
  assert.equal(tpl.errors.length, 2);
  assert.match(tpl.errors[0], /^tiers\.advanced: Setup\.IMU is not a target in this map\.$/);
  assert.match(tpl.errors[1], /^tiers\.advanced: Vision\.ENABLED: /);
  assert.deepEqual(offeredPresets(tpl.tiers).map((p) => p.name), ['starter', 'standard'], 'advanced has refused keys');
  // Every value a preset keeps passes its target's own check (TemplateMapTest's rule, on the app side).
  for (const p of Object.values(tpl.tiers)) for (const [id, v] of Object.entries(p.values)) assert.equal(checkValue(tpl.targets.find((t) => t.id === id), v), null);
  assert.deepEqual(parseTemplateProject({ ...MAP, tiers: [] }).errors, ['tiers must be an object of presets.']);
  // A preset never picks the drivetrain, the drive motor, or the pod (design 2.8): vendor and tier are independent.
  const picked = parseTemplateProject(
    mapWithSelectors({ tiers: { starter: { 'Setup.DRIVE_MOTOR': 'gobilda-5203-312', 'robot.drivetrain': 'tank', 'Localizer.TYPE': 'pinpoint', label: 7 } } }),
  );
  assert.deepEqual(picked.tiers.starter.values, { 'Localizer.TYPE': 'pinpoint' });
  assert.deepEqual(offeredPresets(picked.tiers), []);
  assert.deepEqual(picked.errors, [
    'tiers.starter: Setup.DRIVE_MOTOR is never in a preset (a team picks its drivetrain, drive motor, and pod itself).',
    'tiers.starter: robot.drivetrain is never in a preset (a team picks its drivetrain, drive motor, and pod itself).',
    'tiers.starter: label must be text.',
  ]);
});

test('tiers: a value outside its target\'s enumValues is pending, not an error, and keeps the tier from being offered', () => {
  // A map like template 1.0.0's first one: Localizer.TYPE has no driveEncoders yet.
  const older = mapWithSelectors({ localizerAuto: false, tiers: MAP.tiers });
  const loc = older.targets.find((t) => t.id === 'Localizer.TYPE');
  loc.enumValues = loc.enumValues.filter((v) => v !== 'driveEncoders');
  delete older.chassisPresets;
  const tpl = parseTemplateProject(older);
  assert.deepEqual(tpl.errors, []);
  assert.deepEqual(tpl.tiers.starter.pending, { 'Localizer.TYPE': 'driveEncoders' });
  assert.ok(!('Localizer.TYPE' in tpl.tiers.starter.values));
  assert.deepEqual(offeredPresets(tpl.tiers).map((p) => p.name), ['standard', 'advanced']);
  // A wrong type is still an error (only an unlisted choice is pending).
  const bad = parseTemplateProject({ ...MAP, tiers: { x: { 'Localizer.TYPE': 3 } } });
  assert.deepEqual(bad.tiers.x.pending, {});
  assert.equal(bad.errors.length, 1);
  assert.match(bad.errors[0], /^tiers\.x: Localizer\.TYPE: /);
});

test('chassisPresets: the drivetrain and ids only, never a dimension; an unlisted id is pending', () => {
  const chassisPresets = {
    good: { label: 'Kit', 'robot.drivetrain': 'tank', 'Setup.DRIVE_MOTOR': 'rev-hd-hex-up-20' },
    later: { 'robot.drivetrain': 'tank', 'Setup.DRIVE_MOTOR': 'rev-new-motor' },
    bad: { 'robot.drivetrain': 'swerve', 'Drive.WHEEL_DIAMETER_IN': 3.78, 'Setup.NOPE': 'x', description: '' },
  };
  const tpl = parseTemplateProject({ ...MAP, chassisPresets });
  assert.deepEqual(tpl.chassisPresets.good, { label: 'Kit', description: null, drivetrain: 'tank', values: { 'Setup.DRIVE_MOTOR': 'rev-hd-hex-up-20' }, pending: {}, invalid: [] });
  assert.deepEqual(tpl.chassisPresets.later.pending, { 'Setup.DRIVE_MOTOR': 'rev-new-motor' });
  assert.deepEqual(tpl.chassisPresets.bad, {
    label: 'bad',
    description: null,
    drivetrain: null,
    values: {},
    pending: {},
    invalid: ['robot.drivetrain', 'Drive.WHEEL_DIAMETER_IN', 'Setup.NOPE', 'description'],
  });
  assert.deepEqual(tpl.errors, [
    'chassisPresets.bad: robot.drivetrain must be mecanum, xdrive, or tank.',
    'chassisPresets.bad: Drive.WHEEL_DIAMETER_IN is not a choice; a chassis preset sets ids only, never a dimension.',
    'chassisPresets.bad: Setup.NOPE is not a target in this map.',
    'chassisPresets.bad: description must be text.',
  ]);
  // Applied whole or not at all: a preset with a refused or pending key is not offered.
  assert.deepEqual(offeredPresets(tpl.chassisPresets).map((p) => p.name), ['good']);
  assert.deepEqual(parseTemplateProject({ ...MAP, chassisPresets: 'x' }).errors, ['chassisPresets must be an object of presets.']);
});

test('when: driveMotor and odometryPod are lists of names; check is set or check', () => {
  const base = rcTarget('Drive.TICKS_PER_REV', { valueKind: 'number' });
  assert.deepEqual(targetProblems({ ...base, when: { driveMotor: [MOTOR_CUSTOM], odometryPod: ['gobilda-4bar'], drive: ['xdrive'] } }), []);
  assert.deepEqual(targetProblems({ ...base, when: { driveMotor: MOTOR_CUSTOM } }), ['when must be {drive, localizer, driveMotor, odometryPod} with lists of names.']);
  assert.deepEqual(targetProblems({ ...base, check: 'set' }), []);
  assert.deepEqual(targetProblems({ ...base, check: 'maybe' }), ['check must be set or check.']);
});

test('targetsFor: driveMotor, odometryPod, and xdrive filter; auto or an unknown value shows every field', () => {
  const t = (id, when) => ({ ...rcTarget(id, {}), when });
  const list = [
    t('Drive.TICKS_PER_REV', { driveMotor: [MOTOR_CUSTOM] }),
    t('Localizer.DEAD_WHEEL_TICKS_PER_IN', { odometryPod: [MOTOR_CUSTOM], localizer: ['deadWheels2', 'deadWheels3'] }),
    t('Drive.FRONT_LEFT_DIRECTION', { drive: ['mecanum', 'xdrive', 'tank'] }),
    t('robot.strafeMultiplier', { drive: ['mecanum', 'xdrive'] }),
    t('Localizer.PINPOINT_POD_TICKS_PER_MM', { localizer: ['pinpoint'] }),
  ];
  const ids = (ctx) => targetsFor(list, ctx).map((x) => x.id);
  assert.deepEqual(ids({ drive: 'xdrive', localizer: 'pinpoint', driveMotor: 'gobilda-5203-312' }), ['Drive.FRONT_LEFT_DIRECTION', 'robot.strafeMultiplier', 'Localizer.PINPOINT_POD_TICKS_PER_MM']);
  assert.deepEqual(ids({ drive: 'tank', localizer: 'deadWheels3', driveMotor: MOTOR_CUSTOM, odometryPod: MOTOR_CUSTOM }), ['Drive.TICKS_PER_REV', 'Localizer.DEAD_WHEEL_TICKS_PER_IN', 'Drive.FRONT_LEFT_DIRECTION']);
  // `auto` with no resolution (and a context value left out) shows every field that could apply.
  assert.equal(ids({ localizer: AUTO, driveMotor: AUTO, odometryPod: null }).length, list.length);
  // The built-in Kinetic profile keeps its strafe multiplier on an X-drive (it strafes like a mecanum drive).
  assert.ok(targetsFor(TARGET_MAPS.kinetic.targets, { drive: 'xdrive' }).some((x) => x.member === 'strafeMultiplier'));
  assert.equal(holonomicDrive('xdrive'), true);
  assert.equal(holonomicDrive('tank'), false);
});

// ------------------------------------------------------------------------------------------------ auto and the resolution

test('Localizer.TYPE = auto: found by its values, read from the code, and resolved before a test', () => {
  const tpl = parseTemplateProject(mapWithSelectors());
  const sources = [{ path: RC_FILE, text: rcWith({ 'Localizer.TYPE': AUTO }) }];
  assert.equal(templateLocalizerKind(tpl, sources), AUTO);
  assert.equal(resolveLocalizer(AUTO, 'otos', 'pinpoint'), 'otos', 'the robot reported OTOS');
  assert.equal(resolveLocalizer(AUTO, null, 'pinpoint'), 'pinpoint', 'no resolution: detection decides');
  assert.equal(resolveLocalizer(AUTO, 'nonsense', AUTO), 'driveEncoders', 'never sends auto');
  assert.equal(resolveLocalizer('deadWheels3', 'otos', 'pinpoint'), 'deadWheels3', 'an explicit id always wins');
  // The fixture's explicit id still reads as before.
  assert.equal(templateLocalizerKind(parseTemplateProject(MAP), [{ path: RC_FILE, text: RC_TEXT }]), 'pinpoint');
});

test('the Setup/ topics: resolved ids and numbers by target id; auto and blanks are not a resolution', () => {
  const r = parseSetupTopics({ 'Setup/Localizer.TYPE': 'otos', 'Setup/Drive.TICKS_PER_REV': 384.5, 'Setup/Vision.BACKEND': AUTO, 'Setup/': 1, 'Drive/fl': 0.5, 'Setup/Setup.LEDS': ' ' });
  assert.deepEqual(r, { 'Localizer.TYPE': 'otos', 'Drive.TICKS_PER_REV': 384.5 });
  assert.equal(parseSetupTopics({ 'Drive/fl': 1 }), null);
  const code = { 'Localizer.TYPE': AUTO, 'Vision.BACKEND': 'webcam' };
  assert.equal(selectorValue('Localizer.TYPE', code, r), 'otos');
  assert.equal(selectorValue('Localizer.TYPE', code, null), null);
  assert.equal(selectorValue('Vision.BACKEND', code, { 'Vision.BACKEND': 'limelight' }), 'webcam', 'an explicit id wins over the resolution');
});

// ------------------------------------------------------------------------------------------------ 0 means derive

test('exactly the 7 ticks fields derive at 0; the KV fields keep 0 as no feedforward', () => {
  assert.deepEqual(Object.keys(DERIVED_TICKS).sort(), [
    'Drive.TICKS_PER_REV', 'Localizer.DEAD_WHEEL_TICKS_PER_IN', 'Localizer.PINPOINT_POD_TICKS_PER_MM', 'Mechanisms.Arm.TICKS_PER_DEG', 'Mechanisms.Flywheel.TICKS_PER_REV',
    'Mechanisms.Lift.TICKS_PER_IN', 'Mechanisms.Turret.TICKS_PER_DEG',
  ]);
  // Every derivable field the fixture map has is one of its targets (ids are stable, AUD 3.0 item 2).
  for (const id of Object.keys(DERIVED_TICKS)) assert.ok(MAP.targets.some((t) => t.id === id), id);
  const kv = effectiveTicks('Mechanisms.Lift.KV', { 'Mechanisms.Lift.KV': 0 }, null, MOTORS);
  assert.deepEqual(kv, { value: 0, source: 'typed' });
});

test('derived values reproduce the shipped defaults (design 8.2, relative 1e-3; pods 1e-6)', () => {
  const code = {
    'Setup.DRIVE_MOTOR': 'gobilda-5203-312', 'Setup.ODOMETRY_POD': 'gobilda-4bar',
    'Mechanisms.Lift.MOTOR': 'gobilda-5203-312', 'Mechanisms.Lift.SPOOL_DIAMETER_IN': 1.496,
    'Mechanisms.Arm.MOTOR': 'gobilda-5203-117', 'Mechanisms.Turret.MOTOR': 'gobilda-5203-117', 'Mechanisms.Flywheel.MOTOR': 'gobilda-5203-6000',
  };
  const d = (id) => deriveTicks(id, code, null, MOTORS).value;
  rel(d('Drive.TICKS_PER_REV'), 537.7, 1e-3);
  rel(d('Localizer.PINPOINT_POD_TICKS_PER_MM'), 19.89436789, 1e-6);
  rel(d('Localizer.DEAD_WHEEL_TICKS_PER_IN'), 505.316944406, 1e-6);
  rel(d('Mechanisms.Lift.TICKS_PER_IN'), 114.4086, 1e-3);
  rel(d('Mechanisms.Arm.TICKS_PER_DEG'), 3.9586, 1e-3);
  rel(d('Mechanisms.Turret.TICKS_PER_DEG'), 3.9586, 1e-3);
  assert.equal(d('Mechanisms.Flywheel.TICKS_PER_REV'), 28);
  rel(deriveTicks('Localizer.PINPOINT_POD_TICKS_PER_MM', { 'Setup.ODOMETRY_POD': 'gobilda-swingarm' }, null, MOTORS).value, 13.26291192, 1e-6);
  // sdk, custom, and auto with no resolution give nothing here (the robot reads its SDK type or the typed value).
  for (const id of [MOTOR_SDK, MOTOR_CUSTOM, AUTO]) assert.equal(deriveTicks('Drive.TICKS_PER_REV', { 'Setup.DRIVE_MOTOR': id }, null, MOTORS), null, id);
  assert.equal(deriveTicks('Mechanisms.Lift.TICKS_PER_IN', { 'Mechanisms.Lift.MOTOR': 'gobilda-5203-312' }, null, MOTORS), null, 'no spool typed');
});

test('effectiveTicks: typed wins; at 0 the robot value, else derived, else unknown', () => {
  const code = { 'Drive.TICKS_PER_REV': 0, 'Setup.DRIVE_MOTOR': 'gobilda-5203-435' };
  assert.deepEqual(effectiveTicks('Drive.TICKS_PER_REV', { ...code, 'Drive.TICKS_PER_REV': 560 }, null, MOTORS), { value: 560, source: 'typed' });
  assert.deepEqual(effectiveTicks('Drive.TICKS_PER_REV', code, { 'Drive.TICKS_PER_REV': 384.5 }, MOTORS), { value: 384.5, source: 'robot' });
  const d = effectiveTicks('Drive.TICKS_PER_REV', code, null, MOTORS);
  assert.equal(d.source, 'derived');
  assert.equal(d.basis, 'gobilda-5203-435');
  rel(d.value, 384.5, 1e-3);
  assert.deepEqual(effectiveTicks('Drive.TICKS_PER_REV', { ...code, 'Setup.DRIVE_MOTOR': MOTOR_SDK }, null, MOTORS), { value: null, source: 'unknown' });
});

test('the selection reads from the template source: selectors, ticks, and geometry by target id', () => {
  const tpl = parseTemplateProject(mapWithSelectors());
  const text = rcWith({ 'Drive.TICKS_PER_REV': 0, 'Setup.DRIVE_MOTOR': 'gobilda-5203-435', 'Setup.ODOMETRY_POD': 'gobilda-4bar' });
  const v = templateCodeValues(tpl, [{ path: RC_FILE, text }]);
  assert.equal(v['Drive.TICKS_PER_REV'], 0);
  assert.equal(v['Setup.DRIVE_MOTOR'], 'gobilda-5203-435');
  assert.equal(v['Localizer.TYPE'], 'pinpoint');
  assert.equal(v['Drive.WHEEL_DIAMETER_IN'], 4.094);
  for (const id of Object.keys(v)) assert.ok(setupTargetIds().includes(id), id);
  // The 7c97e99 fixture as shipped: the goBILDA 312 and its 4-bar pod, with the drive ticks at 0 (derive).
  const plain = templateCodeValues(parseTemplateProject(MAP), [{ path: RC_FILE, text: RC_TEXT }]);
  assert.equal(plain['Setup.DRIVE_MOTOR'], 'gobilda-5203-312');
  assert.equal(plain['Setup.ODOMETRY_POD'], 'gobilda-4bar');
  assert.equal(plain['Drive.TICKS_PER_REV'], 0);
});

// ------------------------------------------------------------------------------------------------ KR 24: motor selectors

test('KR 24: motor selectors copy the catalog ids plus sdk and custom', () => {
  const tpl = parseTemplateProject(mapWithSelectors());
  assert.deepEqual(motorSelectors(tpl, MOTORS).map((t) => t.id), ['Setup.DRIVE_MOTOR', 'Mechanisms.Lift.MOTOR']);
  assert.deepEqual(motorSelectorProblems(tpl, MOTORS), []);
  const m = mapWithSelectors();
  const dm = m.targets.find((t) => t.id === 'Setup.DRIVE_MOTOR');
  dm.enumValues = dm.enumValues.filter((v) => v !== 'rev-hd-hex-up-60').concat(['gobilda-5203-30']);
  assert.deepEqual(motorSelectorProblems(parseTemplateProject(m), MOTORS), [
    "Setup.DRIVE_MOTOR does not offer rev-hd-hex-up-60, which Kinetic's motor catalog has.",
    "Setup.DRIVE_MOTOR offers gobilda-5203-30, which Kinetic's motor catalog does not have.",
  ]);
  // Pinned on the committed fixture: its motor selectors agree with the catalog.
  assert.deepEqual(motorSelectorProblems(parseTemplateProject(MAP), MOTORS), []);
});

// ------------------------------------------------------------------------------------------------ the project file follows

test('a new drive motor updates the project rpm and, while estimated or datasheet, its wheel speed', () => {
  const v = driveMotorProjectValues('gobilda-5203-435', PROJECT, MOTORS);
  const get = (key) => v.find((x) => x.key === key && x.path.at(-1) !== 'provenance')?.value;
  assert.equal(get('rpm'), 435);
  rel(get('maxWheelSpeedIn'), 93.25, 1e-3);
  assert.ok(v.some((x) => x.path.join('.') === 'robot.provenance' && x.key === 'maxWheelSpeedIn' && x.value === 'datasheet'));
  const measured = structuredClone(PROJECT);
  measured.robot.provenance.maxWheelSpeedIn = 'measured';
  assert.deepEqual(driveMotorProjectValues('gobilda-5203-435', measured, MOTORS).map((x) => x.key), ['rpm'], 'a measured speed is kept');
  for (const id of [MOTOR_SDK, MOTOR_CUSTOM, AUTO]) assert.deepEqual(driveMotorProjectValues(id, PROJECT, MOTORS), [], id);
  // The shipped project already agrees with the shipped motor: only the provenance tag changes.
  assert.deepEqual(driveMotorProjectValues('gobilda-5203-312', PROJECT, MOTORS).map((x) => `${x.path.join('.')}.${x.key}`), ['robot.provenance.maxWheelSpeedIn']);
});

test('Tunables: a 0 ticks field says what it derives to; writing the drive motor brings the project rows', () => {
  const tpl = parseTemplateProject(mapWithSelectors());
  const field = (cls, name, value, extra = {}) => ({ id: `${cls}.${name}`, group: cls, name, className: `org.firstinspires.ftc.teamcode.${cls.replace(/\./g, '$')}`, type: typeof value === 'string' ? 'String' : 'double', value, defaultValue: value, saved: false, modified: false, ...extra });
  const groups = [
    { name: 'RobotConstants.Drive', className: 'org.firstinspires.ftc.teamcode.RobotConstants$Drive', fields: [field('RobotConstants.Drive', 'TICKS_PER_REV', 0, { description: 'Counts per output turn.' }), field('RobotConstants.Drive', 'WHEEL_DIAMETER_IN', 4.094)] },
    { name: 'RobotConstants.Setup', className: 'org.firstinspires.ftc.teamcode.RobotConstants$Setup', fields: [field('RobotConstants.Setup', 'DRIVE_MOTOR', 'gobilda-5203-312')] },
  ];
  assert.equal(tunableSetupValues(groups, tpl)['Setup.DRIVE_MOTOR'], 'gobilda-5203-312');
  const out = withDerivedNotes(groups, tpl, null, MOTORS);
  assert.match(out[0].fields[0].description, /^0 means derived: 537\.7( \S+)? from gobilda-5203-312\. Counts per output turn\.$/);
  assert.equal(out[0].fields[1], groups[0].fields[1], 'other fields are kept as they are');
  assert.match(withDerivedNotes(groups, tpl, { 'Drive.TICKS_PER_REV': 384.5 }, MOTORS)[0].fields[0].description, /^0 means derived: the robot runs 384\.5( \S+)?\. Counts per output turn\.$/);
  const mapped = [{ change: { className: groups[1].className, field: 'DRIVE_MOTOR', type: 'String', value: 'gobilda-5203-435' }, edit: { id: 'Setup.DRIVE_MOTOR' } }];
  const w = selectorProjectWrite(mapped, PROJECT, MOTORS);
  assert.equal(w.motorId, 'gobilda-5203-435');
  assert.deepEqual(w.rows.find((r) => r.path === 'robot.motor.rpm'), { path: 'robot.motor.rpm', before: 312, after: 435 });
  assert.equal(selectorProjectWrite([], PROJECT, MOTORS), null);
});

// ------------------------------------------------------------------------------------------------ KR 19: the cross-check

test('the catalog reference: drive-encoder ticks per inch and free wheel speed from the drive motor and geometry', () => {
  const code = { 'Setup.DRIVE_MOTOR': 'gobilda-5203-312', 'Setup.ODOMETRY_POD': 'gobilda-4bar', 'Drive.WHEEL_DIAMETER_IN': 4.094, 'Drive.GEAR_RATIO': 1 };
  const ref = driveCatalogRef(code, null, MOTORS);
  rel(ref.ticksPerIn, 41.81, 1e-3);
  rel(ref.freeSpeedInPerS, 66.88, 1e-3);
  assert.equal(ref.podTicksPerIn, POD_TICKS_PER_IN['gobilda-4bar']);
  assert.equal(driveCatalogRef({ 'Setup.DRIVE_MOTOR': MOTOR_CUSTOM }, null, MOTORS), null);
  // auto resolves through the robot's published drive motor.
  assert.equal(driveCatalogRef({ ...code, 'Setup.DRIVE_MOTOR': AUTO, 'Setup.ODOMETRY_POD': MOTOR_CUSTOM }, { 'Setup.DRIVE_MOTOR': 'gobilda-5203-435' }, MOTORS).motorId, 'gobilda-5203-435');
});

test('PUSH_FORWARD: catalog check beside the measured ticks; over 5% is a warning (a 312 typed as 435)', () => {
  const ref = driveCatalogRef({ 'Setup.DRIVE_MOTOR': 'gobilda-5203-312', 'Drive.WHEEL_DIAMETER_IN': 4.094, 'Setup.ODOMETRY_POD': 'gobilda-4bar' }, null, MOTORS);
  const dist = 48;
  const run = (perIn, podPerIn) => ({ test: 'PUSH_FORWARD', ok: true, values: { distanceIn: dist, moved: true, wheels: [1, 1, 1, 1].map(() => perIn * dist), pods: [podPerIn * dist] }, columns: null, rows: [] });
  const ctx = { profile: 'kinetic', drive: 'mecanum', localizer: 'pinpoint', typedDistanceIn: dist, catalog: ref };
  const good = analyzeRun(run(41.9, 505.0), ctx);
  assert.ok(good.ok);
  assert.equal(good.checks.length, 2);
  assert.ok(good.checks.every((c) => !c.flag));
  assert.match(catalogCheckText(good.checks[0]), /^Drive encoder ticks per inch: 41\.9 ticks per in; gobilda-5203-312 gives 41\.8\d* \(catalog, \+0\.2%\)\.$/);
  // The robot really has 435 rpm motors (384.5 counts): 28% under the 312's catalog value.
  const wrong = analyzeRun(run(384.5 / (Math.PI * 4.094), 505.0), ctx);
  assert.ok(wrong.checks[0].flag);
  assert.ok(wrong.warnings.some((w) => /^Drive encoder ticks per inch: measured 29\.\d+, but gobilda-5203-312 gives 41\.8\d* \(-28\.\d%\)\./.test(w)), wrong.warnings.join('\n'));
  // A pod robot with a drive encoder unplugged (0) or one far off: no drive-encoder check, the pod check stays.
  const unplugged = analyzeRun({ ...run(41.9, 505.0), values: { ...run(41.9, 505.0).values, wheels: [41.9 * dist, 0, 41.9 * dist, 41.9 * dist] } }, ctx);
  assert.deepEqual(unplugged.checks.map((c) => c.label), ['Pod ticks per inch']);
  assert.ok(!unplugged.warnings.some((w) => /^Drive encoder ticks per inch/.test(w)));
  // No catalog reference (any other profile, or a custom motor): no check.
  assert.equal(analyzeRun(run(41.9, 505), { ...ctx, catalog: null }).checks, undefined);
});

test('VMAX: the top speed beside the free wheel speed, information only', () => {
  const ref = driveCatalogRef({ 'Setup.DRIVE_MOTOR': 'gobilda-5203-312', 'Drive.WHEEL_DIAMETER_IN': 4.094 }, null, MOTORS);
  const run = { test: 'VMAX', ok: true, values: { forward: { maxVelocity: 58.2, samples: 40, batteryV: 12.6 } }, columns: null, rows: [] };
  const a = analyzeRun(run, { profile: 'template', drive: 'mecanum', localizer: 'pinpoint', catalog: ref });
  assert.equal(a.checks.length, 1);
  assert.equal(a.checks[0].flag, false);
  assert.match(catalogCheckText(a.checks[0]), /^Forward top speed: 58\.2 in\/s, 87\.\d% of the free speed 66\.8\d* in\/s from gobilda-5203-312 \(catalog\)\.$/);
});

test('RAMP_ANGULAR on an X-drive: the track width from the half diagonal (KineticProject.effectiveRadiusIn)', () => {
  // A clean ramp: kS 1 V, kV 0.1 V per in/s, turn radius r = hypot(14 / 2, 13 / 2) = 9.552 in.
  const r = Math.hypot(7, 6.5);
  const rows = [];
  for (let i = 0; i < 60; i++) {
    const w = 0.2 + i * 0.05;
    const v = 1 + 0.1 * r * w;
    rows.push([i * 0.05, w, 12, v / 12, v / 12, v / 12, v / 12]);
  }
  const run = { test: 'RAMP_ANGULAR', ok: true, values: {}, columns: ['t', 'gz', 'vbatt', 'p0', 'p1', 'p2', 'p3'], rows };
  const known = { 'kS.V': 1, 'kV.Vin': 0.1, wheelbaseIn: 13 };
  const tw = (drive) => analyzeRun(run, { profile: 'kinetic', drive, localizer: 'pinpoint', known }).values.find((v) => v.key === 'trackWidthIn').value;
  rel(tw('xdrive'), 14, 1e-6);
  rel(tw('mecanum'), 2 * r - 13, 1e-6);
});

// ------------------------------------------------------------------------------------------------ the PathPlanner export

test('PathPlanner export: the drive motor id picks the catalog motor; sdk and custom fall back to the closest speed', () => {
  const robot = { widthIn: 18, lengthIn: 18, bumperIn: 0, drivetrain: 'mecanum', trackWidthIn: 14, wheelbaseIn: 13, wheelDiameterIn: 4.094, maxWheelSpeedIn: 66.88, motor: { rpm: 312, gearRatio: 1 } };
  // The REV UltraPlanetary 20:1 (317 rpm) is named exactly, where the closest-speed guess for 312 rpm picks the goBILDA 312.
  const exact = pickPathPlannerMotor(robot, MOTORS, 'rev-hd-hex-up-20');
  assert.equal(exact.catalogMotor.id, 'rev-hd-hex-up-20');
  assert.ok(exact.notes.some((n) => /rev-hd-hex-up-20 is \d+ rpm, but kinetic\.project\.json says 312 rpm/.test(n)));
  assert.equal(pickPathPlannerMotor(robot, MOTORS, 'gobilda-5203-312').catalogMotor.id, 'gobilda-5203-312');
  assert.equal(pickPathPlannerMotor(robot, MOTORS, MOTOR_SDK).catalogMotor.id, pickPathPlannerMotor(robot, MOTORS).catalogMotor.id);
  assert.equal(pickPathPlannerMotor(robot, MOTORS, MOTOR_CUSTOM).catalogMotor.id, pickPathPlannerMotor(robot, MOTORS).catalogMotor.id);
});

test('the selector registry names every selector the design keeps (no Setup.IMU, no tier constant)', () => {
  assert.deepEqual(Object.values(TEMPLATE_SELECTORS).sort(), ['Localizer.TYPE', 'Setup.DRIVE_MOTOR', 'Setup.LEDS', 'Setup.ODOMETRY_POD', 'Vision.BACKEND']);
});
