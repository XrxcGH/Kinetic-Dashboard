// Path A of the Mechanisms Save step (MECH T20): the starter template writer, mechanisms/templateWriter.ts,
// and the rule 2 class generator, java/templateClass.ts generateTemplateClass.  Runs on a trimmed generic copy of the template's
// RobotConstants.java (the Mechanisms section) and the mechanism entries of its kinetic.template.json.
// To refresh the created-class goldens after a deliberate change: set KINETIC_UPDATE_GOLDEN=1, then run this file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { applyTargetEdits } from '../../electron/lib/javaPatterns.ts';
import { generateTemplateClass } from '../../src/mechanisms/java/templateClass.ts';
import {
  SECTION_FOR_TYPE,
  TEMPLATE_MAP_FILE,
  classPasteLines,
  codeDirectionsOf,
  directionProbes,
  directionStatus,
  directionWarning,
  enabledProbe,
  formatPathAValue,
  matchSection,
  pasteText,
  pathAEdits,
  pathAOutcome,
  pathAOutput,
  pathAPreviewRows,
  pathASavedOf,
  pathASetpointsWritten,
  planTemplateClass,
  planValues,
  readTemplateMap,
  templateCall,
  templateClassFile,
  templateDevices,
  templateMapNotice,
  templateMapReadOf,
} from '../../src/mechanisms/templateWriter.ts';
import { TEMPLATE_MAP_PATH, parseTemplateProject } from '../../src/lib/templateProject.ts';
import { newMechanism } from '../../src/mechanisms/types.ts';
import { validArm, validLift } from './helpers.mjs';

const FIX = new URL('../fixtures/mechanisms/template/', import.meta.url);
const MAP_TEXT = readFileSync(new URL('kinetic.template.json', FIX), 'utf8');
const RC = readFileSync(new URL('RobotConstants.java', FIX), 'utf8');
const TEMPLATE_LIFT = readFileSync(new URL('Lift.java', FIX), 'utf8');
const UPDATE = process.env.KINETIC_UPDATE_GOLDEN === '1';
const READ = readTemplateMap(MAP_TEXT);
const RC_FILE = 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/RobotConstants.java';
const NONE = { enable: false, lastWritten: {}, useKinetic: {} };

const matchOf = (name, m) => {
  const r = matchSection(name, m, READ);
  assert.equal(r.ok, true, r.ok ? '' : r.reason);
  return r.match;
};
const rowsOf = (plan) => Object.fromEntries(plan.rows.map((r) => [r.entry.member, r]));
const valuesOf = (plan) => Object.fromEntries(plan.rows.filter((r) => r.status === 'write').map((r) => [r.entry.member, r.value]));
/** The lines of `after` that differ from `before` (same line count: the writer never adds or removes a line). */
function changedLines(before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  assert.equal(b.length, a.length, 'the writer adds or removes no line');
  return a.map((l, i) => [l, b[i]]).filter(([x, y]) => x !== y);
}

function flywheel(units) {
  return {
    ...newMechanism('flywheel'),
    units,
    ticksPerUnit: units === 'ticks' ? 1 : 28,
    motors: [{ name: 'flywheel', direction: 'REVERSE', encoder: true }, { name: 'flywheel2', direction: 'FORWARD', follower: true }],
    limits: { min: 0, max: 100, maxPower: 1 },
    gains: { kP: 0.12, kI: 0, kD: 0, kS: 0.3, kV: 0.18, kA: 0.02, kG: 0, gravity: 'NONE', source: 'fit' },
    setpoints: [{ name: 'SHOT', value: 50 }],
  };
}

// ------------------------------------------------------------------------------------------------ the map

test('the map reader loads the template map and its devices', () => {
  assert.equal(TEMPLATE_MAP_FILE, 'TeamCode/src/main/assets/kinetic/kinetic.template.json');
  assert.equal(READ.ok, true);
  assert.equal(READ.templateVersion, '1.0.0');
  assert.equal(READ.entries.length, 105);
  assert.deepEqual(READ.bad, []);
  assert.equal(templateMapNotice(READ), null);
  assert.equal(READ.hardware['Lift.left'], 'liftLeft');
  assert.equal(READ.entries.every((e) => e.shape === 'staticField' && e.file === RC_FILE), true);
});

test('a map with a bad entry keeps the valid ones and names the bad one in one line', () => {
  const data = JSON.parse(MAP_TEXT);
  data.targets[0] = { ...data.targets[0], valid: { min: 5, max: 1 } };
  delete data.targets[1].file;
  const read = readTemplateMap(JSON.stringify(data));
  assert.equal(read.ok, true);
  assert.equal(read.entries.length, 103);
  assert.equal(read.entries.some((e) => e.id === data.targets[0].id), false, 'an invalid entry is never written');
  assert.equal(read.bad.length, 2);
  const line = templateMapNotice(read);
  assert.match(line, /^Kinetic skips 2 entries of the starter template's map that are not valid: /);
  assert.equal(line.includes(data.targets[0].id), true);
  assert.equal(line.split('\n').length, 1);
});

test('no map, or a map Kinetic cannot read, leaves path A off', () => {
  for (const text of ['', 'not json', '{"format":"kinetic.template/1"}']) {
    const read = readTemplateMap(text);
    assert.equal(read.ok, false, text);
    assert.deepEqual(read.entries, []);
    assert.match(templateMapNotice(read), /^Kinetic cannot use the starter template's map: /);
  }
  // an empty target list reads, and matches nothing
  assert.equal(matchSection('Lift', validLift(), readTemplateMap('[]')).ok, false);
  // a map with no mechanism entries: every mechanism keeps path B and path C with one line
  const data = JSON.parse(MAP_TEXT);
  data.targets = data.targets.filter((t) => t.mechanism !== 'Lift');
  const r = matchSection('Lift', validLift(), readTemplateMap(JSON.stringify(data)));
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'The starter template has no section for Lift, so Kinetic saves it as its own class.');
});

test('the map reader is the project loader (lib/templateProject.ts): one path, one parse, the same read', () => {
  assert.equal(TEMPLATE_MAP_FILE, TEMPLATE_MAP_PATH);
  const p = parseTemplateProject(MAP_TEXT);
  assert.deepEqual(templateMapReadOf(p), READ);
  assert.equal(templateMapReadOf(null).ok, false);
  // a byte order mark is the loader's to drop
  assert.equal(readTemplateMap(`\uFEFF${MAP_TEXT}`).entries.length, READ.entries.length);
  assert.match(readTemplateMap('not json').errors[0], /not valid JSON/);
  assert.match(readTemplateMap('{"format":"kinetic.template/1"}').errors[0], /no target list/);
  const src = readFileSync(new URL('../../src/mechanisms/templateWriter.ts', import.meta.url), 'utf8');
  assert.match(src, /from '\.\.\/lib\/templateProject\.ts';/);
  assert.doesNotMatch(src, /JSON\.parse|'TeamCode\/src\/main\/assets/, 'no second reader or path');
});

// ------------------------------------------------------------------------------------------------ device names

const PROJECT = parseTemplateProject(MAP_TEXT);

test('device names: a fresh mechanism of a template section gets the map\'s devices in one edit', () => {
  const lift = templateDevices('Lift', newMechanism('lift'), PROJECT);
  assert.equal(lift.section, 'Lift');
  assert.deepEqual(lift.names, ['liftLeft', 'liftRight', 'liftDown']);
  assert.deepEqual(lift.patch.motors, [
    { name: 'liftLeft', direction: 'FORWARD', encoder: true },
    { name: 'liftRight', direction: 'FORWARD', follower: true },
  ]);
  assert.equal(lift.patch.physics.motorCount, 2);
  assert.equal(lift.patch.limitSwitch, 'liftDown');
  // any case; an arm has a limit switch, a turret none
  const arm = templateDevices('arm', newMechanism('arm'), PROJECT);
  assert.deepEqual([arm.patch.motors, arm.patch.limitSwitch], [[{ name: 'arm', direction: 'FORWARD', encoder: true }], 'armDown']);
  assert.equal('limitSwitch' in templateDevices('TURRET', newMechanism('turret'), PROJECT).patch, false);
  // a flywheel's second motor follows; an intake's motor has no encoder; a claw gets its servo
  assert.deepEqual(templateDevices('Flywheel', newMechanism('flywheel'), PROJECT).patch.motors.map((m) => [m.name, !!m.encoder, !!m.follower]), [
    ['flywheel', true, false],
    ['flywheel2', false, true],
  ]);
  assert.deepEqual(templateDevices('Intake', newMechanism('roller'), PROJECT).patch.motors, [{ name: 'intake', direction: 'FORWARD' }]);
  const claw = templateDevices('Claw', newMechanism('servo'), PROJECT);
  assert.deepEqual([claw.names, claw.patch], [['claw'], { servo: 'claw' }]);
});

test('device names: only empty fields are filled, and nothing is offered once they are set', () => {
  const k = { ...newMechanism('lift'), motors: [{ name: 'myLift', direction: 'REVERSE', encoder: true }, { name: '', direction: 'FORWARD', follower: true }] };
  const r = templateDevices('Lift', k, PROJECT);
  assert.deepEqual(r.patch.motors, [k.motors[0], { name: 'liftLeft', direction: 'FORWARD', follower: true }], 'a typed name and its direction stay');
  assert.equal(r.patch.limitSwitch, 'liftDown');
  const done = { ...k, motors: [{ name: 'liftLeft', direction: 'FORWARD', encoder: true }, { name: 'liftRight', direction: 'FORWARD', follower: true }], limitSwitch: 'mySwitch' };
  assert.equal(templateDevices('Lift', done, PROJECT).patch, null, 'a switch of your own stays');
  assert.equal(templateDevices('Claw', { ...newMechanism('servo'), servo: 'gripper' }, PROJECT).patch, null);
});

test('device names: no map, another name or type, a wrist, or no hardware for the section offers nothing', () => {
  assert.equal(templateDevices('Lift', newMechanism('lift'), null), null);
  assert.equal(templateDevices('Elevator', newMechanism('lift'), PROJECT), null);
  assert.equal(templateDevices('Lift', newMechanism('arm'), PROJECT), null, 'an arm named Lift is not the Lift section');
  assert.equal(templateDevices('Arm', { ...newMechanism('arm'), mountedOn: 'Shoulder' }, PROJECT), null, 'a wrist');
  const data = JSON.parse(MAP_TEXT);
  data.hardware = Object.fromEntries(Object.entries(data.hardware).filter(([role]) => !role.startsWith('Lift.')));
  assert.equal(templateDevices('Lift', newMechanism('lift'), parseTemplateProject(data)), null);
});

test('the Devices step offers the map\'s names through the one project loader, as one undoable edit', () => {
  const src = readFileSync(new URL('../../src/pages/mechanisms/DevicesStep.tsx', import.meta.url), 'utf8');
  assert.match(src, /import \{ useTemplateProject \} from '\.\.\/\.\.\/lib\/useTemplateProject';/);
  assert.match(src, /const fromTemplate = templateDevices\(name, k, template, directions\.code \?\? undefined\);/);
  assert.match(src, /\{fromTemplate\?\.patch && \(/, 'shown only while something is left to fill');
  assert.match(src, /onEdit\(fromTemplate\.patch\)/);
  assert.doesNotMatch(src, /useEffect\([^)]*fromTemplate/, 'never filled without a click');
});

// ------------------------------------------------------------------------------------------------ the section

test('the section match: name (any case) and type', () => {
  assert.deepEqual(SECTION_FOR_TYPE, { lift: 'Lift', arm: 'Arm', turret: 'Turret', flywheel: 'Flywheel', roller: 'Intake', servo: 'Claw' });
  for (const [type, section] of Object.entries(SECTION_FOR_TYPE)) {
    const r = matchSection(section.toLowerCase(), { type }, READ);
    assert.equal(r.ok, true, type);
    assert.equal(r.match.section, section);
    assert.equal(r.match.constantsFile, RC_FILE);
    assert.deepEqual(r.match.files, [RC_FILE]);
    assert.equal(r.match.entries.every((e) => e.mechanism === section), true);
  }
  assert.equal(matchSection('Lift', { type: 'lift' }, READ).match.entries.length, 27);
  // the name must be the section's, and the type must fit it
  const slide = matchSection('Slide', { type: 'lift' }, READ);
  assert.equal(slide.reason, 'The starter template has no section for Slide (its lift section is Lift), so Kinetic saves it as its own class.');
  assert.equal(matchSection('Arm', { type: 'lift' }, READ).ok, false);
  assert.equal(matchSection('Claw', { type: 'roller' }, READ).ok, false);
  const wrist = matchSection('Claw', { type: 'servo', mountedOn: 'Arm' }, READ);
  assert.equal(wrist.ok, false);
  assert.equal(wrist.reason, 'The starter template has no section for a wrist, so Kinetic saves Claw as its own class.');
});

// ------------------------------------------------------------------------------------------------ the value plan

test('lift: every member by the convention table, in inches', () => {
  const plan = planValues('Lift', validLift(), matchOf('Lift', validLift()), READ);
  assert.deepEqual(valuesOf(plan), {
    LEFT_DIRECTION: 'FORWARD',
    HAS_RIGHT_MOTOR: true,
    RIGHT_DIRECTION: 'REVERSE',
    TICKS_PER_IN: 112.4,
    MIN_IN: 0.8,
    MAX_IN: 27.2,
    HAS_LIMIT_SWITCH: true,
    HOME_VOLTS: 1.5,
    HOME_STALL_TPS: 20,
    HOME_STALL_S: 0.3,
    HOME_TIMEOUT_S: 9.9,
    MAX_VELOCITY: 25,
    MAX_ACCELERATION: 80,
    MAX_POWER: 0.8,
    KS: 0.14,
    KG: 0.62,
    KV: 0.31,
    KA: 0,
    KP: 0.9,
    KI: 0,
    KD: 0.02,
    TOLERANCE_IN: 0.5,
    INTAKE_IN: 0.8,
  });
  assert.equal(plan.enabled.member, 'ENABLED');
  assert.equal(plan.rows.some((r) => r.entry.member === 'ENABLED'), false, 'ENABLED is its own opt-in row');
});

test('arm: degrees, the horizontal mark, and STOW by name', () => {
  const arm = validArm();
  const v = valuesOf(planValues('Arm', arm, matchOf('Arm', arm), READ));
  assert.equal(v.TICKS_PER_DEG, 10);
  assert.equal(v.MIN_DEG, 10);
  assert.equal(v.MAX_DEG, 170);
  assert.equal(v.HORIZONTAL_DEG, 90);
  assert.equal(v.STOW_DEG, 15);
  assert.equal(v.SCORE_DEG, 120);
  assert.equal(v.HAS_LIMIT_SWITCH, false);
  assert.equal(v.KG, 1.1);
  assert.equal(v.DIRECTION, 'FORWARD');
});

test('exact unit conversions: revolutions to degrees, revolutions per second to RPM', () => {
  const arm = { ...validArm(), units: 'rev', ticksPerUnit: 3600, limits: { min: 0.05, max: 0.5, maxPower: 1 }, setpoints: [{ name: 'SCORE', value: 0.25 }] };
  arm.gains = { ...arm.gains, kV: 3.6, kP: 36 };
  const v = valuesOf(planValues('Arm', arm, matchOf('Arm', arm), READ));
  assert.equal(v.TICKS_PER_DEG, 10);
  assert.equal(v.MIN_DEG, 18);
  assert.equal(v.MAX_DEG, 180);
  assert.equal(v.SCORE_DEG, 90);
  assert.equal(v.KV, 0.01, 'a per-unit gain divides by the factor');
  assert.equal(v.KP, 0.1);
  assert.equal(v.KG, 1.1, 'kG and kS do not depend on the unit');

  const fw = flywheel('rev');
  const plan = planValues('Flywheel', fw, matchOf('Flywheel', fw), READ);
  const f = valuesOf(plan);
  assert.equal(f.SHOT_RPM, 3000);
  assert.equal(f.KV, 0.003);
  assert.equal(f.KP, 0.002);
  assert.equal(f.KS, 0.3);
  assert.equal(f.DIRECTION, 'REVERSE');
  assert.equal(f.HAS_FOLLOWER, true);
  assert.equal(f.FOLLOWER_DIRECTION, 'FORWARD');
  assert.equal(f.MAX_POWER, 1);
  assert.equal(plan.rows.every((r) => r.status === 'write'), true);
});

test('no exact relation: a "needs a manual edit" row with the exact text, or none', () => {
  const plan = planValues('Flywheel', flywheel('ticks'), matchOf('Flywheel', { type: 'flywheel' }), READ);
  const rows = rowsOf(plan);
  assert.equal(rows.SHOT_RPM.status, 'manual');
  assert.equal(rows.SHOT_RPM.value, null);
  assert.equal(rows.SHOT_RPM.manualText, 'SHOT_RPM = 50 ÷ (TICKS_PER_REV × GEAR_RATIO ÷ 60)');
  assert.equal(rows.KV.manualText, 'KV = 0.18 × (TICKS_PER_REV × GEAR_RATIO ÷ 60)');
  assert.equal(rows.KS.status, 'write', 'volts need no conversion');
  assert.equal(plan.notes.some((n) => n.includes('encoder ticks')), true);
  assert.equal(pathAEdits(plan, NONE).some((e) => e.member === 'SHOT_RPM' || e.member === 'KV'), false, 'a manual row is never written');

  // inches on an arm: no relation at all
  const arm = { ...validArm(), units: 'in' };
  const p2 = planValues('Arm', arm, matchOf('Arm', arm), READ);
  const r2 = rowsOf(p2);
  assert.equal(r2.MIN_DEG.status, 'manual');
  assert.equal(r2.MIN_DEG.manualText, null);
  assert.equal(r2.TICKS_PER_DEG, undefined);
  assert.equal(p2.notes.some((n) => n.includes('change the units in Devices')), true);
});

test('turret: measured from the end stop, so angles and direction are manual', () => {
  const t = {
    ...newMechanism('turret'),
    motors: [{ name: 'turret', direction: 'FORWARD', encoder: true }],
    ticksPerUnit: 5,
    limits: { min: 0, max: 270, maxPower: 0.6 },
    gains: { kP: 0.02, kI: 0, kD: 0, kS: 0.1, kV: 0.01, kA: 0, kG: 0, gravity: 'NONE', source: 'fit' },
    profile: { maxVelocity: 180, maxAcceleration: 600 },
    setpoints: [{ name: 'FORWARD', value: 135 }],
  };
  const plan = planValues('Turret', t, matchOf('Turret', t), READ);
  const rows = rowsOf(plan);
  for (const m of ['DIRECTION', 'MIN_DEG', 'MAX_DEG', 'FORWARD_DEG']) assert.equal(rows[m].status, 'manual', m);
  assert.equal(rows.TICKS_PER_DEG.value, 5);
  assert.equal(rows.KP.value, 0.02);
  assert.equal(rows.MAX_VELOCITY.value, 180);
  assert.equal(plan.paste.length, 0);
  assert.equal(plan.notes.some((n) => n.includes('from forward')), true);
});

test('roller and servo positions: Intake and Claw', () => {
  const roller = {
    ...newMechanism('roller'),
    motors: [{ name: 'intake', direction: 'REVERSE', encoder: false }],
    limits: { min: 0, max: 0, maxPower: 0.9 },
    setpoints: [{ name: 'IN', value: 5 }],
  };
  const ip = planValues('Intake', roller, matchOf('Intake', roller), READ);
  assert.deepEqual(valuesOf(ip), { DIRECTION: 'REVERSE', USE_SERVOS: false, MAX_POWER: 0.9 });
  assert.equal(ip.notes.some((n) => n.includes('powers')), true);

  const claw = { ...newMechanism('servo'), servo: 'claw', servoRange: { min: 0.1, max: 0.9 }, setpoints: [{ name: 'OPEN', value: 0.7 }, { name: 'WIDE', value: 0.85 }] };
  const cp = planValues('Claw', claw, matchOf('Claw', claw), READ);
  assert.deepEqual(valuesOf(cp), { MIN_POSITION: 0.1, MAX_POSITION: 0.9, OPEN_POSITION: 0.7 });
  assert.deepEqual(cp.paste, [
    { where: 'RobotConstants.Mechanisms.Claw', text: 'public static double WIDE_POSITION = 0.85;', or: 'then add WIDE to Claw.Setpoint' },
  ]);
});

test('valid min and max: an out-of-range value is never written', () => {
  const lift = validLift();
  lift.limits = { min: 0.8, max: 140, maxPower: 0.8 };
  const plan = planValues('Lift', lift, matchOf('Lift', lift), READ);
  const max = rowsOf(plan).MAX_IN;
  assert.equal(max.status, 'invalid');
  assert.equal(max.value, 140);
  assert.match(max.problem, /100/);
  assert.equal(pathAEdits(plan, NONE).some((e) => e.member === 'MAX_IN'), false);
  const rows = pathAPreviewRows(plan, [], []);
  assert.equal(rows.find((r) => r.id === 'Mechanisms.Lift.MAX_IN').status, 'invalid');
});

test('untuned gains keep the template gains', () => {
  const lift = { ...validLift(), gains: { ...validLift().gains, source: 'default' } };
  const plan = planValues('Lift', lift, matchOf('Lift', lift), READ);
  assert.equal(plan.rows.some((r) => /^K[SGVAPID]$/.test(r.entry.member)), false);
  assert.equal(plan.notes.includes('The gains are not tuned yet, so the starter template\'s gains stay.'), true);
});

// ------------------------------------------------------------------------------------------------ paste lines and ENABLED

test('paste lines: named targets with no member, and device names that differ', () => {
  const lift = validLift();
  lift.motors[1].name = 'slideRight';
  const plan = planValues('Lift', lift, matchOf('Lift', lift), READ);
  assert.deepEqual(plan.paste, [
    { where: 'RobotConstants.Mechanisms.Lift', text: 'public static double LOW_IN = 10;', or: 'then add LOW to Lift.Setpoint' },
    { where: 'RobotConstants.Mechanisms.Lift', text: 'public static double HIGH_IN = 26;', or: 'then add HIGH to Lift.Setpoint' },
    {
      where: 'RobotConstants.Hardware',
      text: 'public static final String LIFT_RIGHT = "slideRight";',
      or: 'or rename slideRight to liftRight in the Robot Controller configuration',
    },
  ]);
  assert.equal(plan.notes.includes("The starter template's lift has no LOW and HIGH, so Kinetic lists them to paste and adds no field."), true);
  assert.equal(
    pasteText(plan.paste),
    [
      '// RobotConstants.Mechanisms.Lift: then add LOW to Lift.Setpoint',
      'public static double LOW_IN = 10;',
      '// RobotConstants.Mechanisms.Lift: then add HIGH to Lift.Setpoint',
      'public static double HIGH_IN = 26;',
      '// RobotConstants.Hardware: or rename slideRight to liftRight in the Robot Controller configuration',
      'public static final String LIFT_RIGHT = "slideRight";',
      '',
    ].join('\n'),
  );
  // the same names as the map: nothing to paste for the devices
  assert.equal(planValues('Lift', validLift(), matchOf('Lift', validLift()), READ).paste.some((p) => p.where === 'RobotConstants.Hardware'), false);
});

test('a named target whose member the template uses for another value is a note, never a line to paste', () => {
  const lift = validLift();
  lift.setpoints = [...lift.setpoints, { name: 'MAX', value: 20 }];
  const plan = planValues('Lift', lift, matchOf('Lift', lift), READ);
  assert.equal(plan.paste.some((p) => p.text.includes('MAX_IN')), false);
  assert.equal(plan.rows.filter((r) => r.entry.member === 'MAX_IN').length <= 1, true, 'the limit row only');
  assert.equal(plan.notes.some((n) => n.includes('already uses the name MAX')), true);
  // the Try it card lists written named targets only, never limits or homing values
  const saved = { section: 'Lift', templateVersion: null, file: RC_FILE, lastWritten: { 'Mechanisms.Lift.SCORE_IN': 20, 'Mechanisms.Lift.MAX_IN': 30, 'Mechanisms.Lift.HOME_VOLTS': 2, 'Mechanisms.Arm.STOW_DEG': 0 } };
  assert.deepEqual(pathASetpointsWritten(saved), ['SCORE']);
});

test('ENABLED is an opt-in row that starts off', () => {
  const plan = planValues('Lift', validLift(), matchOf('Lift', validLift()), READ);
  assert.equal(pathAEdits(plan, NONE).some((e) => e.member === 'ENABLED'), false);
  const on = pathAEdits(plan, { ...NONE, enable: true }).find((e) => e.member === 'ENABLED');
  assert.equal(on.value, true);
  const probe = enabledProbe(plan);
  assert.equal(probe.member, 'ENABLED');
  const res = applyTargetEdits(RC, RC_FILE, [probe]);
  assert.equal(res.results[0].current.trim(), 'false', 'the template ships every mechanism off');
});

// ------------------------------------------------------------------------------------------------ edits and the writer

test('edits are scoped by file, class chain, and member, with no Kinetic comment', () => {
  const plan = planValues('Lift', validLift(), matchOf('Lift', validLift()), READ);
  const edits = pathAEdits(plan, NONE);
  assert.equal(edits.length, plan.rows.filter((r) => r.status === 'write').length);
  for (const e of edits) {
    const entry = READ.entries.find((x) => x.id === e.id);
    assert.equal(e.file, entry.file);
    assert.deepEqual(e.classChain, ['RobotConstants', 'Mechanisms', 'Lift']);
    assert.equal(e.member, entry.member);
    assert.deepEqual(e.shape, { kind: 'staticField' });
    assert.equal('comment' in e, false);
  }
  // Arm has a TOLERANCE_DEG and a KP too: the Lift edits touch only Lift's
  const out = applyTargetEdits(RC, RC_FILE, edits).text;
  const armBlock = (s) => s.slice(s.indexOf('public static final class Arm'), s.indexOf('public static final class Flywheel'));
  assert.equal(armBlock(out), armBlock(RC));
});

test('the writer changes only value tokens, keeps comments and CRLF, and a second run changes nothing', () => {
  const plan = planValues('Lift', validLift(), matchOf('Lift', validLift()), READ);
  const edits = pathAEdits(plan, { ...NONE, enable: true });
  for (const [eol, src] of [
    ['LF', RC],
    ['CRLF', RC.replace(/\n/g, '\r\n')],
  ]) {
    const first = applyTargetEdits(src, RC_FILE, edits);
    assert.equal(first.results.every((r) => r.status === 'ok' || r.status === 'unchanged'), true, eol);
    const nl = eol === 'CRLF' ? '\r\n' : '\n';
    assert.equal(first.text.split(nl).length, src.split(nl).length, `${eol}: same lines`);
    if (eol === 'CRLF') assert.equal(/[^\r]\n/.test(first.text), false, 'CRLF kept');
    const changed = changedLines(src.replace(/\r\n/g, '\n'), first.text.replace(/\r\n/g, '\n'));
    assert.equal(changed.length, first.results.filter((r) => r.status === 'ok').length);
    for (const [a, b] of changed) {
      // the same declaration up to `=`, and nothing after the value but `;`
      const head = (l) => l.slice(0, l.indexOf('=') + 1);
      assert.equal(head(b), head(a), b);
      assert.match(b, /= [^;]+;$/);
      assert.equal(/\/\/|\/\*/.test(b), false, 'no comment added');
    }
    assert.match(first.text, /public static boolean ENABLED = true;/);
    assert.match(first.text, /public static double MAX_IN = 27\.2;/);
    assert.match(first.text, /\{@link Hardware\}/, 'Javadoc kept');
    const second = applyTargetEdits(first.text, RC_FILE, edits);
    assert.equal(second.text, first.text, `${eol}: idempotent`);
    assert.equal(second.results.every((r) => r.status === 'unchanged'), true);
  }
});

test('keep yours: a value changed in code since the last write is kept unless the student picks Kinetic\'s', () => {
  const plan = planValues('Lift', validLift(), matchOf('Lift', validLift()), READ);
  const id = 'Mechanisms.Lift.MAX_IN';
  const code = RC.replace('public static double MAX_IN = 25.0;', 'public static double MAX_IN = 24.0;');
  assert.notEqual(code, RC);
  const lastWritten = { [id]: 26 };
  const keep = pathAEdits(plan, { ...NONE, lastWritten });
  const r1 = applyTargetEdits(code, RC_FILE, keep);
  const res1 = r1.results.find((r) => r.id === id);
  assert.equal(res1.status, 'yoursChanged');
  assert.match(r1.text, /MAX_IN = 24\.0;/);
  const rows = pathAPreviewRows(plan, keep, r1.results);
  const row = rows.find((r) => r.id === id);
  assert.equal(row.status, 'yoursChanged');
  assert.equal(row.code, '24.0');
  assert.equal(row.kinetic, '27.2');
  assert.match(row.message, /^You changed this in code\. Kinetic keeps yours \(24\.0\) unless you pick its 27\.2\.$/);

  const mine = pathAEdits(plan, { ...NONE, lastWritten, useKinetic: { [id]: true } });
  const r2 = applyTargetEdits(code, RC_FILE, mine);
  assert.equal(r2.results.find((r) => r.id === id).status, 'ok');
  assert.match(r2.text, /MAX_IN = 27\.2;/);

  // what Kinetic keeps: a kept value keeps the old record, a written one the new value
  const out = pathAOutcome(keep, r1.results, lastWritten);
  assert.equal(out.kept.includes(id), true);
  assert.equal(out.lastWritten[id], 26);
  assert.equal(out.lastWritten['Mechanisms.Lift.LEFT_DIRECTION'], 'FORWARD');
  assert.equal(out.lastWritten['Mechanisms.Lift.HAS_RIGHT_MOTOR'], true);
  assert.equal(out.stale, false);
  const stale = pathAOutcome(keep, keep.map((e) => ({ id: e.id, status: 'stale' })), lastWritten);
  assert.equal(stale.stale, true);
  assert.deepEqual(stale.lastWritten, lastWritten);
});

test('output.pathA: saved state round trip, with the hub PIDF file kept', () => {
  const saved = { section: 'Lift', templateVersion: '1.0.0', file: RC_FILE, lastWritten: { 'Mechanisms.Lift.KP': 0.9, 'Mechanisms.Lift.ENABLED': true, 'Mechanisms.Lift.LEFT_DIRECTION': 'FORWARD' } };
  const prev = { path: 'B', file: null, lastWritten: {}, hubPidf: { file: 'x.java' } };
  const out = pathAOutput(prev, saved);
  assert.equal(out.path, 'A');
  assert.equal(out.file, null);
  assert.deepEqual(out.lastWritten, {});
  assert.deepEqual(out.hubPidf, { file: 'x.java' });
  assert.deepEqual(pathASavedOf(JSON.parse(JSON.stringify(out))), saved);
  assert.equal(pathASavedOf({ path: 'C', file: null, lastWritten: {}, pathA: saved }), null);
  assert.equal(pathASavedOf({ path: 'A', file: null, lastWritten: {}, pathA: { ...saved, section: 'Wrist' } }), null);
  assert.deepEqual(pathASavedOf({ path: 'A', file: null, lastWritten: {}, pathA: { ...saved, lastWritten: { a: NaN, b: {}, c: 1 } } }).lastWritten, { c: 1 });
  assert.equal(formatPathAValue(0.5), '0.5');
  assert.equal(formatPathAValue(true), 'true');
  assert.equal(formatPathAValue(null), '—');
});

// ------------------------------------------------------------------------------------------------ a missing class (rule 2)

test('a missing class: the template class from the map, against the goldens', () => {
  for (const [type, section] of [
    ['lift', 'Lift'],
    ['turret', 'Turret'],
    ['servo', 'Claw'],
  ]) {
    const match = matchOf(section, { type });
    const r = planTemplateClass(match, READ, '2026-12-19');
    assert.equal(r.ok, true, r.error);
    assert.equal(r.file, templateClassFile(match));
    assert.equal(r.file, `TeamCode/src/main/java/org/firstinspires/ftc/teamcode/subsystems/mechanisms/${section}.java`);
    assert.equal(r.packageName, 'org.firstinspires.ftc.teamcode.subsystems.mechanisms');
    const golden = new URL(`created/${section}.java`, FIX);
    if (UPDATE || !existsSync(golden)) writeFileSync(golden, r.text);
    assert.equal(r.text, readFileSync(golden, 'utf8'), `${section}.java matches its golden`);
  }
  // the created Lift is the template's own Lift with a dated header
  const lift = planTemplateClass(matchOf('Lift', { type: 'lift' }), READ, '2026-12-19');
  const header = /^\/\/ Created by Kinetic Mechanism Setup on 2026-12-19 .*\n\/\/ .*\n/m;
  assert.match(lift.text, header);
  assert.equal(lift.text.replace(header, ''), TEMPLATE_LIFT);
  assert.deepEqual(
    lift.needs.map((f) => f.split('/').pop()),
    ['MechanismBattery.java', 'Homing.java'],
  );
});

test('a missing class is created only for the template version its text comes from', () => {
  const match = matchOf('Lift', { type: 'lift' });
  for (const templateVersion of ['1.0.0', '0.9.0']) assert.equal(planTemplateClass(match, { ...READ, templateVersion }).ok, true, templateVersion);
  // Newer, missing, or unreadable: refused, for every class.
  for (const templateVersion of ['1.0.1', '1.1.0', '2.0.0', null, 'next']) {
    for (const section of ['Lift', 'Arm', 'Flywheel', 'Turret', 'Intake', 'Claw']) {
      const r = planTemplateClass({ ...match, section }, { ...READ, templateVersion });
      assert.equal(r.ok, false, `${templateVersion} ${section}`);
      assert.match(r.error, new RegExp(`^${section}\\.java is missing.*https://github\\.com/XrxcGH/Kinetic-FTC-Template \\(folder TeamCode/.*/subsystems/mechanisms\\) into TeamCode/.*/teamcode/subsystems/mechanisms\\.$`));
      const moved = planTemplateClass({ ...match, section, constantsFile: 'TeamCode/src/main/java/org/example/robot/RobotConstants.java' }, { ...READ, templateVersion });
      assert.match(moved.error, /into TeamCode\/src\/main\/java\/org\/example\/robot\/subsystems\/mechanisms\. Then change org\.firstinspires\.ftc\.teamcode in its package and import lines to org\.example\.robot\.$/);
    }
  }
});

test('a missing class reads only members the map lists, or refuses with one sentence', () => {
  const match = matchOf('Lift', { type: 'lift' });
  const members = match.entries.map((e) => e.member).filter((m) => m !== 'KD');
  const r = generateTemplateClass({ section: 'Lift', constantsFile: RC_FILE, members, hardwareRoles: Object.keys(READ.hardware) });
  assert.equal(r.ok, false);
  assert.match(r.error, /KD/);
  assert.equal(r.error.split(/\.\s/).length, 1, 'one sentence');
  const noRole = generateTemplateClass({ section: 'Lift', constantsFile: RC_FILE, members: match.entries.map((e) => e.member), hardwareRoles: ['Lift.left'] });
  assert.equal(noRole.ok, false);
  const notRc = generateTemplateClass({ section: 'Lift', constantsFile: 'TeamCode/src/main/java/x/Other.java', members: [], hardwareRoles: [] });
  assert.equal(notRc.ok, false);
});

test('the lines for Robot and Superstructure, and the template calls', () => {
  assert.equal(templateCall('Lift', 'SCORE'), 'lift.goTo(Lift.Setpoint.SCORE)');
  assert.equal(templateCall('Turret', 'FORWARD'), 'turret.aim(Turret.Setpoint.FORWARD)');
  assert.equal(templateCall('Flywheel', 'SHOT'), 'flywheel.spin(Flywheel.Setpoint.SHOT)');
  assert.equal(templateCall('Intake', 'IN'), 'intake.run(Intake.Setpoint.IN)');
  assert.equal(templateCall('Claw', 'OPEN'), 'claw.set(Claw.Setpoint.OPEN)');
  const lines = classPasteLines('Lift', 'org.firstinspires.ftc.teamcode.subsystems.mechanisms', 'STOW');
  assert.deepEqual(
    lines.map((l) => l.text),
    [
      'import org.firstinspires.ftc.teamcode.subsystems.mechanisms.Lift;',
      'lift = RobotConstants.Mechanisms.Lift.ENABLED ? new Lift(hardwareMap) : null;',
      'if (lift != null) lift.update();',
      'if (lift != null) lift.goTo(Lift.Setpoint.STOW);',
    ],
  );
});

// ------------------------------------------------------------------------------------------------ the Save step

test('the Save step: path A only with a map and a matching section; paths B and C stay', () => {
  const src = readFileSync(new URL('../../src/pages/mechanisms/SaveStep.tsx', import.meta.url), 'utf8');
  assert.match(src, /projectPath\(projectDir, TEMPLATE_MAP_FILE\)/);
  assert.match(src, /readTemplateMap\(text\)/);
  assert.match(src, /const offerA = !!tplMatch\?\.ok;/);
  assert.equal((src.match(/<PathACard\s/g) ?? []).length, 1, 'one mount');
  assert.match(src, /\{pathA && tplRead && tplMatch\?\.ok && projectDir && \(/);
  assert.match(src, /<PathCCard\s/);
  assert.match(src, /\{tplMatch && !tplMatch\.ok && \(/);
  const card = readFileSync(new URL('../../src/pages/mechanisms/PathACard.tsx', import.meta.url), 'utf8');
  assert.match(card, /native\.source\.writeTargets\(projectDir, edits, false, \{ baseHashes: baseHashesOf\(preview\.results\) \}\)/);
  assert.match(card, /native\.source\.createFile\(/);
  assert.match(card, /native\.git\.status\(/);
  assert.match(card, /useState\(false\)/, 'ENABLED starts off');
  assert.doesNotMatch(card, /JSON\.parse|native\.fs\.writeText/);
});

// The code's directions as the app reads them: the writer's dry run over the project's RobotConstants.java.
const codeOf = (match, text) => {
  const probes = directionProbes(match);
  return codeDirectionsOf(probes, applyTargetEdits(text, RC_FILE, probes).results);
};
const PROJECT_READ = parseTemplateProject(MAP_TEXT);
const fresh = (name, type, text) => {
  const k = newMechanism(type);
  return { ...k, ...templateDevices(name, k, PROJECT_READ, codeOf(matchOf(name, k), text)).patch };
};

test('a new Devices list starts from the directions in the code, and keeps forward when one cannot be read', () => {
  const lift = fresh('Lift', 'lift', RC);
  assert.deepEqual(lift.motors.map((m) => m.direction), ['FORWARD', 'REVERSE'], 'the template lift: the right motor is reversed');
  const odd = RC.replace('RIGHT_DIRECTION = DcMotorSimple.Direction.REVERSE', 'RIGHT_DIRECTION = flip(LEFT_DIRECTION)');
  assert.notEqual(odd, RC);
  assert.equal(codeOf(matchOf('Lift', lift), odd).RIGHT_DIRECTION, undefined);
  assert.equal(fresh('Lift', 'lift', odd).motors[1].direction, 'FORWARD');
});

test('one warning while the list and the code differ, gone when they are equal', () => {
  const k = fresh('Lift', 'lift', RC);
  const match = matchOf('Lift', k);
  assert.equal(directionWarning(k, match, codeOf(match, RC)), null);
  // a list made by an older version: every motor forward
  const old = { ...k, motors: k.motors.map((m) => ({ ...m, direction: 'FORWARD' })) };
  const text = directionWarning(old, match, codeOf(match, RC));
  assert.match(text, /liftRight is FORWARD in Kinetic and REVERSE in the code \(RobotConstants\.Mechanisms\.Lift\.RIGHT_DIRECTION\)/);
  assert.match(text, /drives up instead of down/);
  assert.match(text, /press Write the values on the Save step \(Starter template\), then build and deploy/);
  assert.doesNotMatch(text, /You changed it/);
  assert.equal(directionStatus(text), 'Directions not in your code yet');
  // Kinetic wrote REVERSE before and the code was changed since: the writer keeps the code's unless told
  const output = { path: 'A', file: null, lastWritten: {}, pathA: { section: 'Lift', templateVersion: null, file: RC_FILE, lastWritten: { 'Mechanisms.Lift.RIGHT_DIRECTION': 'REVERSE' } } };
  const changed = RC.replace('RIGHT_DIRECTION = DcMotorSimple.Direction.REVERSE', 'RIGHT_DIRECTION = DcMotorSimple.Direction.FORWARD');
  assert.match(directionWarning({ ...k, output }, match, codeOf(match, changed)), /check Use Kinetic.s first/);
});

test('a reversed arm over forward code warns, and an unreadable constant says it could not be compared', () => {
  const arm = fresh('Arm', 'arm', RC);
  const match = matchOf('Arm', arm);
  const reversed = { ...arm, motors: [{ ...arm.motors[0], direction: 'REVERSE' }] };
  assert.match(directionWarning(reversed, match, codeOf(match, RC)), /arm is REVERSE in Kinetic and FORWARD in the code \(RobotConstants\.Mechanisms\.Arm\.DIRECTION\)/);
  const text = directionWarning(arm, match, {});
  assert.equal(directionStatus(text), 'Directions not compared with your code');
  assert.match(text, /could not compare the direction with RobotConstants\.Mechanisms\.Arm\.DIRECTION/);
  assert.match(text, /set RobotConstants\.Mechanisms\.Arm\.DIRECTION to FORWARD in RobotConstants\.java, then build and deploy/);
});

test('one unreadable and one wrong direction: the instruction names both', () => {
  const k = fresh('Lift', 'lift', RC);
  const text = directionWarning(k, matchOf('Lift', k), { RIGHT_DIRECTION: 'FORWARD' });
  assert.match(text, /set RobotConstants\.Mechanisms\.Lift\.LEFT_DIRECTION to FORWARD and RobotConstants\.Mechanisms\.Lift\.RIGHT_DIRECTION to REVERSE in RobotConstants\.java/);
});

test('a mechanism saved as its own class is not compared with the constants', () => {
  const arm = fresh('Arm', 'arm', RC);
  const match = matchOf('Arm', arm);
  const output = { path: 'B', file: 'ArmMechanism.java', lastWritten: {} };
  assert.equal(directionWarning({ ...arm, output }, match, {}), null);
  // no file yet: nothing is saved as a class, so the warning stays
  assert.notEqual(directionWarning({ ...arm, output: { ...output, file: null } }, match, {}), null);
});

test('Check and Save show the direction warning, and Devices starts from the code', () => {
  const src = (f) => readFileSync(new URL(`../../src/pages/mechanisms/${f}`, import.meta.url), 'utf8');
  assert.match(src('CheckStep.tsx'), /k\.checkedAt && directions\.warning \?/);
  assert.match(src('CheckStep.tsx'), /done=\{!!k\.checkedAt && !directions\.warning\}/);
  assert.match(src('SaveStep.tsx'), /\{directions\.warning && \(/);
  assert.match(src('DevicesStep.tsx'), /templateDevices\(name, k, template, directions\.code \?\? undefined\)/);
});