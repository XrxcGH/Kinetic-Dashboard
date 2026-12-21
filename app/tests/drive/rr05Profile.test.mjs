// Tests for the Road Runner 0.5.x (legacy quickstart) profile (item 11 S41, D15a; DRIVE-TUNING-SPEC §3.9): detection on
// a synthetic quickstart-shaped project (tests/fixtures/drive/rr05), every target read and written through the shared
// writer (text only; no fixture file is written), the manual-edit fields (the final fields and MOTOR_VELO_PID) refused
// with their reason, the LATERAL_MULTIPLIER mapping and the other conversions, and the existing profiles unchanged.
// Synthetic sources only (no team's code).  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyTargetEdits } from '../../electron/lib/javaPatterns.ts';
import { analyzeRun } from '../../src/pages/drivetuning/analyze.ts';
import { parseCurrent, previewValue, targetEdit, targetsForKey, targetKey, writerShape } from '../../src/pages/drivetuning/applyModel.ts';
import { detectProfile, GRADLE_FILES } from '../../src/tuning/drive/detect.ts';
import { PROFILES, TARGET_MAPS } from '../../src/tuning/drive/profiles/index.ts';
import {
  RR05_FINAL_NOTE,
  RR05_VELO_PID_NOTE,
  rr05LateralFromCanon,
  rr05Map,
  rr05ResultKey,
  rr05Targets,
  rr05Values,
} from '../../src/tuning/drive/profiles/rr05.ts';
import { checkValue, resolveTargets, targetProblems, targetsFor, toTestValueTarget, USABLE_PROFILES } from '../../src/tuning/drive/targetMap.ts';
import { NOMINAL_VOLTS, rr05LateralMultiplier } from '../../src/tuning/drive/units.ts';
import { loadDriveFixture } from './driveFixtures.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DRIVE = join(HERE, '..', 'fixtures', 'drive');
const ROOT = join(DRIVE, 'rr05');
const PKG = 'org.firstinspires.ftc.teamcode.drive';
const DIR = 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/drive';

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** A project folder as the Drive Tuning page hands it to detectProfile. */
function readProject(root) {
  const rel = (p) => relative(root, p).split(/[\\/]/).join('/');
  const gradle = GRADLE_FILES.filter((f) => existsSync(join(root, f))).map((f) => ({ path: f, text: readFileSync(join(root, f), 'utf8') }));
  const sources = walk(join(root, 'TeamCode')).filter((p) => p.endsWith('.java')).map((p) => ({ path: rel(p), text: readFileSync(p, 'utf8') }));
  const pj = join(root, 'kinetic.project.json');
  return { gradle, sources, projectJson: existsSync(pj) ? readFileSync(pj, 'utf8') : null };
}

const input = readProject(ROOT);
const detected = detectProfile(input);
const text = (file) => readFileSync(join(ROOT, file), 'utf8');
const resolved = resolveTargets(rr05Targets, detected.anchors);
const byId = (id) => {
  const t = resolved.targets.find((x) => x.id === id);
  assert.ok(t, `missing target ${id}`);
  return t;
};
const writable = resolved.targets.filter((t) => !t.readOnly);
const manual = resolved.targets.filter((t) => t.readOnly);

/** Runs the writer over the resolved targets, one file at a time; returns each target's result. */
function run(targets, valueOf) {
  const byFile = new Map();
  for (const t of targets) {
    const e = targetEdit(t, valueOf(t));
    assert.ok(e, `${t.id} has a writer edit`);
    if (!byFile.has(e.file)) byFile.set(e.file, []);
    byFile.get(e.file).push(e);
  }
  const results = {};
  const texts = {};
  for (const [file, edits] of byFile) {
    const r = applyTargetEdits(text(file), file, edits);
    texts[file] = r.text;
    for (const x of r.results) results[x.id] = x;
  }
  return { results, texts };
}

// ------------------------------------------------------------------------------------------------ detection

test('detection: the quickstart-shaped fixture is Road Runner 0.5.x, with the evidence in words and every anchor', () => {
  assert.equal(detected.detected, 'rr05');
  // rr05 is one of the profiles this version can tune (targetMap.ts USABLE_PROFILES), so the page starts in it.
  assert.ok(USABLE_PROFILES.includes('rr05'));
  assert.equal(detected.profile, 'rr05');
  const rr05 = detected.candidates.find((c) => c.profile === 'rr05');
  assert.equal(rr05.phase, 1, 'detect.ts PHASE: built in this version');
  assert.deepEqual(rr05.evidence, [
    'Found com.acmerobotics.roadrunner:core:0.5.6 in build.dependencies.gradle.',
    `Found ${DIR}/DriveConstants.java.`,
  ]);
  assert.ok(!detected.candidates.some((c) => c.profile === 'rr1'), 'a 0.5.x project is never Road Runner 1.0');
  assert.deepEqual(detected.ambiguous, []);
  for (const cls of ['DriveConstants', 'SampleMecanumDrive', 'StandardTrackingWheelLocalizer']) {
    assert.deepEqual(detected.anchors[cls], { file: `${DIR}/${cls}.java`, classChain: [cls], runtime: `${PKG}.${cls}` });
  }
});

// ------------------------------------------------------------------------------------------------ the map

test('the map: every entry is valid, ids and result keys are unique, and every anchor resolves on the fixture', () => {
  assert.equal(rr05Map.profile, 'rr05');
  assert.equal(rr05Map.targets, rr05Targets);
  for (const t of rr05Targets) assert.deepEqual(targetProblems(t), [], t.id);
  const ids = rr05Targets.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length, 'unique ids');
  const keys = rr05Targets.map(targetKey);
  assert.equal(new Set(keys).size, keys.length, 'unique result keys');
  assert.deepEqual(resolved.unresolved, []);
  assert.equal(resolved.targets.length, rr05Targets.length);
  assert.ok(rr05Targets.every((t) => t.phase === undefined), 'offered whenever the profile is');
  assert.ok(resolved.targets.every((t) => writerShape(t) !== null), 'every target has a writer shape');
  // The §3.9 targets, by class.
  const members = (cls) => [...new Set(rr05Targets.filter((t) => t.id.startsWith(`${cls}.`)).map((t) => t.member))].sort();
  assert.deepEqual(members('DriveConstants'), [
    'GEAR_RATIO', 'LOGO_FACING_DIR', 'MAX_ACCEL', 'MAX_ANG_ACCEL', 'MAX_ANG_VEL', 'MAX_RPM', 'MAX_VEL', 'MOTOR_VELO_PID',
    'RUN_USING_ENCODER', 'TICKS_PER_REV', 'TRACK_WIDTH', 'USB_FACING_DIR', 'WHEEL_RADIUS', 'kA', 'kStatic', 'kV',
  ]);
  assert.deepEqual(members('SampleMecanumDrive'), ['HEADING_PID', 'LATERAL_MULTIPLIER', 'OMEGA_WEIGHT', 'TRANSLATIONAL_PID', 'VX_WEIGHT', 'VY_WEIGHT']);
  assert.deepEqual(members('StandardTrackingWheelLocalizer'), ['FORWARD_OFFSET', 'GEAR_RATIO', 'LATERAL_DISTANCE', 'TICKS_PER_REV', 'WHEEL_RADIUS']);
  assert.ok(!rr05Targets.some((t) => /X_MULTIPLIER|Y_MULTIPLIER/.test(t.member)), 'not in the quickstart (§3.9)');
});

test('the drive and localizer filters: SampleMecanumDrive is mecanum only, the dead wheels need three of them', () => {
  const tank = targetsFor(rr05Targets, { drive: 'tank' }).map((t) => t.id);
  assert.ok(!tank.some((id) => id.startsWith('SampleMecanumDrive.')));
  assert.ok(tank.includes('DriveConstants.TRACK_WIDTH'));
  const pinpoint = targetsFor(rr05Targets, { drive: 'mecanum', localizer: 'pinpoint' }).map((t) => t.id);
  assert.ok(!pinpoint.some((id) => id.startsWith('StandardTrackingWheelLocalizer.')));
  const three = targetsFor(rr05Targets, { drive: 'mecanum', localizer: 'deadWheels3' });
  assert.equal(three.length, rr05Targets.length);
});

test('live paths: static fields (and the PID fields inside them) by their fully qualified class; path limits are source only', () => {
  assert.deepEqual(toTestValueTarget(byId('DriveConstants.kV')), { id: 'DriveConstants.kV', path: `${PKG}.DriveConstants.kV`, kind: 'staticField', applies: 'nextInit' });
  assert.deepEqual(toTestValueTarget(byId('SampleMecanumDrive.HEADING_PID.kP')), {
    id: 'SampleMecanumDrive.HEADING_PID.kP',
    path: `${PKG}.SampleMecanumDrive.HEADING_PID.kP`,
    kind: 'nestedField',
    applies: 'immediate',
    valid: { min: 0 },
  });
  // The follower keeps the PIDCoefficients object and reads its fields on every update: a live change applies at once.
  assert.equal(byId('SampleMecanumDrive.TRANSLATIONAL_PID.kD').applies, 'immediate');
  assert.equal(byId('SampleMecanumDrive.TRANSLATIONAL_PID.kP').units, '(in/s) per in');
  assert.equal(byId('SampleMecanumDrive.HEADING_PID.kP').units, '(rad/s) per rad', 'heading gains are per radian');
  assert.equal(toTestValueTarget(byId('SampleMecanumDrive.VX_WEIGHT')).applies, 'immediate');
  assert.equal(toTestValueTarget(byId('StandardTrackingWheelLocalizer.LATERAL_DISTANCE')).path, `${PKG}.StandardTrackingWheelLocalizer.LATERAL_DISTANCE`);
  for (const id of ['DriveConstants.MAX_VEL', 'DriveConstants.MAX_ACCEL', 'DriveConstants.MAX_ANG_VEL', 'DriveConstants.MAX_ANG_ACCEL']) {
    const t = byId(id);
    assert.equal(t.applies, 'deploy', id);
    assert.equal(toTestValueTarget(t), null, id);
    assert.equal(t.suggestion, true, id);
    assert.match(t.note, /build and deploy/);
  }
  for (const t of manual) assert.equal(toTestValueTarget(t), null, `${t.id} is never applied live`);
});

// ------------------------------------------------------------------------------------------------ read and write

/** The fixture's values, as the Setup step reads them through the writer. */
const FIXTURE_VALUES = {
  'DriveConstants.WHEEL_RADIUS': 2,
  'DriveConstants.GEAR_RATIO': 1,
  'DriveConstants.TRACK_WIDTH': 14,
  'DriveConstants.kA': 0,
  'DriveConstants.kStatic': 0,
  'DriveConstants.MAX_VEL': 30,
  'DriveConstants.MAX_ACCEL': 30,
  'DriveConstants.LOGO_FACING_DIR': 'UP',
  'DriveConstants.USB_FACING_DIR': 'FORWARD',
  'SampleMecanumDrive.TRANSLATIONAL_PID.kP': 8,
  'SampleMecanumDrive.TRANSLATIONAL_PID.kI': 0,
  'SampleMecanumDrive.TRANSLATIONAL_PID.kD': 0.5,
  'SampleMecanumDrive.HEADING_PID.kP': 6,
  'SampleMecanumDrive.HEADING_PID.kI': 0,
  'SampleMecanumDrive.HEADING_PID.kD': 0,
  'SampleMecanumDrive.LATERAL_MULTIPLIER': 1,
  'SampleMecanumDrive.VX_WEIGHT': 1,
  'SampleMecanumDrive.VY_WEIGHT': 1,
  'SampleMecanumDrive.OMEGA_WEIGHT': 1,
  'StandardTrackingWheelLocalizer.TICKS_PER_REV': 2000,
  'StandardTrackingWheelLocalizer.WHEEL_RADIUS': 1,
  'StandardTrackingWheelLocalizer.GEAR_RATIO': 1,
  'StandardTrackingWheelLocalizer.LATERAL_DISTANCE': 12,
  'StandardTrackingWheelLocalizer.FORWARD_OFFSET': -6,
};
/** The quickstart's default expressions, replaceable by a number. */
const DEFAULT_EXPRESSIONS = {
  'DriveConstants.kV': '1.0 / rpmToVelocity(MAX_RPM)',
  'DriveConstants.MAX_ANG_VEL': 'Math.toRadians(60)',
  'DriveConstants.MAX_ANG_ACCEL': 'Math.toRadians(60)',
};

test('every writable target reads its value from the fixture (a default expression reads as itself)', () => {
  // The Setup step's dry run writes the library default; a default that is an expression is not a number, so that dry
  // run hands it back for a manual edit (as Road Runner 1.0's Math.PI does), and a number reads the expression.
  const dry = run(writable, previewValue).results;
  for (const id of Object.keys(DEFAULT_EXPRESSIONS)) assert.equal(dry[id].status, 'manual', id);
  const { results } = run(writable, (t) => (DEFAULT_EXPRESSIONS[t.id] ? 1 : previewValue(t)));
  assert.deepEqual(Object.keys(results).sort(), writable.map((t) => t.id).sort());
  for (const t of writable) {
    const r = results[t.id];
    if (DEFAULT_EXPRESSIONS[t.id]) {
      assert.equal(r.current.replace(/\s+/g, ' ').trim(), DEFAULT_EXPRESSIONS[t.id], t.id);
      continue;
    }
    assert.ok(t.id in FIXTURE_VALUES, `${t.id} has an expected fixture value`);
    assert.equal(parseCurrent(r.current, t), FIXTURE_VALUES[t.id], t.id);
  }
  assert.equal(Object.keys(FIXTURE_VALUES).length + Object.keys(DEFAULT_EXPRESSIONS).length, writable.length);
});

/** A new value for each writable target (enums flip to another face; numbers move off the fixture's value). */
function newValue(t) {
  if (t.valueKind === 'enum') return t.id.endsWith('LOGO_FACING_DIR') ? 'LEFT' : 'UP';
  if (t.id === 'StandardTrackingWheelLocalizer.FORWARD_OFFSET') return -5.25;
  return Number(((FIXTURE_VALUES[t.id] ?? 0) + 0.125).toFixed(3)) || 0.125;
}

test('every writable target is written: only its value changes, and a second run changes nothing', () => {
  const first = run(writable, newValue);
  for (const t of writable) {
    const r = first.results[t.id];
    assert.equal(r.status, 'ok', `${t.id}: ${r.error ?? ''}`);
  }
  // Default expressions are replaced (the target lists them), with a number.
  const dc = first.texts[`${DIR}/DriveConstants.java`];
  assert.match(dc, /public static double kV = 0\.125;/);
  assert.match(dc, /public static double MAX_ANG_VEL = 0\.125;/);
  assert.match(dc, /RevHubOrientationOnRobot\.LogoFacingDirection\.LEFT;/);
  assert.match(dc, /public static final double TICKS_PER_REV = 500;/, 'a manual-edit field is left alone');
  assert.match(dc, /getMotorVelocityF\(MAX_RPM \/ 60 \* TICKS_PER_REV\)\);/);
  assert.match(first.texts[`${DIR}/SampleMecanumDrive.java`], /TRANSLATIONAL_PID = new PIDCoefficients\(8\.125, 0\.125, 0\.625\);/);
  assert.match(first.texts[`${DIR}/StandardTrackingWheelLocalizer.java`], /FORWARD_OFFSET = -5\.25; \/\/ in; of the perpendicular wheel/);
  // Every line that changed holds a written value; comments and the rest stay.
  for (const [file, after] of Object.entries(first.texts)) {
    const before = text(file).split('\n');
    const changed = after.split('\n').filter((l, i) => l !== before[i]);
    assert.ok(changed.every((l) => /=|PIDCoefficients|Direction\./.test(l)), `${file}: ${changed.join(' | ')}`);
    assert.equal(after.split('\n').length, before.length, `${file}: no line added or removed`);
  }
  // Read back, then write again: nothing changes.
  for (const [file, after] of Object.entries(first.texts)) {
    const edits = writable.filter((t) => t.file === file).map((t) => targetEdit(t, newValue(t)));
    const again = applyTargetEdits(after, file, edits);
    assert.equal(again.text, after, file);
    for (const r of again.results) {
      assert.equal(r.status, 'unchanged', r.id);
      assert.equal(parseCurrent(r.current, writable.find((t) => t.id === r.id)), newValue(writable.find((t) => t.id === r.id)), r.id);
    }
  }
  assert.equal(readFileSync(join(ROOT, DIR, 'DriveConstants.java'), 'utf8'), text(`${DIR}/DriveConstants.java`), 'the fixture is not written');
});

// ------------------------------------------------------------------------------------------------ manual edits

test('the final fields and MOTOR_VELO_PID are manual edits: shown with the reason, never offered for a write or a live apply', () => {
  assert.deepEqual(manual.map((t) => t.id).sort(), [
    'DriveConstants.MAX_RPM',
    'DriveConstants.MOTOR_VELO_PID.D',
    'DriveConstants.MOTOR_VELO_PID.F',
    'DriveConstants.MOTOR_VELO_PID.I',
    'DriveConstants.MOTOR_VELO_PID.P',
    'DriveConstants.RUN_USING_ENCODER',
    'DriveConstants.TICKS_PER_REV',
  ]);
  for (const t of manual) {
    assert.equal(t.applies, 'deploy', t.id);
    assert.equal(t.runtime, undefined, t.id);
    assert.equal(t.measuredBy, undefined, `${t.id}: no test measures it`);
    assert.equal(t.note, t.member === 'MOTOR_VELO_PID' ? RR05_VELO_PID_NOTE : RR05_FINAL_NOTE, t.id);
    assert.match(t.note, /never writes it/);
    assert.match(t.note, /by hand/);
    // The Apply step and the bridge match accepted values with targetsForKey, which leaves read-only targets out.
    assert.deepEqual(targetsForKey(resolved.targets, targetKey(t)), [], t.id);
  }
  assert.match(RR05_VELO_PID_NOTE, /F is computed in your code/);
  assert.match(RR05_FINAL_NOTE, /final field/);
  // The reads still show what the code holds (Setup shows them with the reason).
  const { results } = run(manual, previewValue);
  assert.equal(parseCurrent(results['DriveConstants.TICKS_PER_REV'].current, byId('DriveConstants.TICKS_PER_REV')), 500);
  assert.equal(parseCurrent(results['DriveConstants.MAX_RPM'].current, byId('DriveConstants.MAX_RPM')), 300);
  assert.equal(parseCurrent(results['DriveConstants.RUN_USING_ENCODER'].current, byId('DriveConstants.RUN_USING_ENCODER')), false);
  assert.equal(parseCurrent(results['DriveConstants.MOTOR_VELO_PID.P'].current, byId('DriveConstants.MOTOR_VELO_PID.P')), 0);
  // F is an expression: even the shared writer would only hand it back as a manual edit.
  assert.equal(results['DriveConstants.MOTOR_VELO_PID.F'].status, 'manual');
  assert.match(results['DriveConstants.MOTOR_VELO_PID.F'].error, /manual edit/);
});

// ------------------------------------------------------------------------------------------------ conversions

test('LATERAL_MULTIPLIER: inPerTick / lateralInPerTick in 1.0 terms, else the strafe multiplier', () => {
  const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-12, `${msg ?? ''} expected ${b}, got ${a}`);
  close(rr05LateralFromCanon({ inPerTick: 0.002, lateralInPerTick: 0.0016 }), 1.25);
  close(rr05LateralFromCanon({ inPerTick: 0.002, lateralInPerTick: 0.0016, strafeMultiplier: 9 }), rr05LateralMultiplier(0.002, 0.0016), 'the 1.0 ratio wins');
  close(rr05LateralFromCanon({ strafeMultiplier: 1.12 }), 1.12);
  close(rr05LateralFromCanon({ inPerTick: 0.002, strafeMultiplier: 1.12 }), 1.12, 'no lateral inches per tick yet');
  assert.ok(Number.isNaN(rr05LateralFromCanon({})));
  assert.ok(Number.isNaN(rr05LateralFromCanon({ inPerTick: 0.002, lateralInPerTick: 0 })));
  const key = rr05ResultKey('SampleMecanumDrive.LATERAL_MULTIPLIER');
  assert.equal(targetKey(byId('SampleMecanumDrive.LATERAL_MULTIPLIER')), key);
  close(rr05Values({ inPerTick: 0.002, lateralInPerTick: 0.0016 })[key], 1.25);
  assert.equal(rr05Values({ inPerTick: 0.002, lateralInPerTick: 0.0016 }, { drive: 'tank' })[key], undefined, 'a tank drive does not strafe');
  assert.equal(checkValue(byId('SampleMecanumDrive.LATERAL_MULTIPLIER'), 1.25), null);
  assert.equal(checkValue(byId('SampleMecanumDrive.LATERAL_MULTIPLIER'), 0), 'Lateral multiplier must be positive.');
});

test('rr05Values: power-unit feedforward, the track width Road Runner turns with, and the dead-wheel geometry', () => {
  const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ''} expected ${b}, got ${a}`);
  const canon = { 'kS.V': 0.96, 'kV.Vin': 0.18, 'kA.Vin2': 0.024, turnRadiusIn: 13.5, trackWidthIn: 15, vmaxForward: 60, parSeparationIn: 12.25, yPodOffset: -5.5 };
  const v = rr05Values(canon);
  const k = (id) => rr05ResultKey(id);
  close(v[k('DriveConstants.kStatic')], 0.08);
  close(v[k('DriveConstants.kV')], 0.015);
  close(v[k('DriveConstants.kA')], 0.002);
  close(v[k('DriveConstants.TRACK_WIDTH')], 13.5, 'mecanum: the turn radius (TRACK_WIDTH is also the wheelbase)');
  close(rr05Values(canon, { drive: 'tank' })[k('DriveConstants.TRACK_WIDTH')], 27, 'tank: twice the turn radius');
  close(v[k('DriveConstants.MAX_VEL')], 51);
  close(v[k('StandardTrackingWheelLocalizer.LATERAL_DISTANCE')], 12.25);
  close(v[k('StandardTrackingWheelLocalizer.FORWARD_OFFSET')], -5.5);
  close(rr05Values(canon, { volts: 13 })[k('DriveConstants.kV')], 0.18 / 13, 'at a measured battery voltage');
  assert.deepEqual(rr05Values({}), {});
  assert.deepEqual(Object.keys(rr05Values({ 'kV.Vin': -1, turnRadiusIn: 0 })), [], 'no value from a bad input');
  // Every key it returns is a target's result key.
  const keys = new Set(rr05Targets.map(targetKey));
  for (const key of Object.keys(v)) assert.ok(keys.has(key), key);
  for (const key of Object.keys(v)) assert.ok(targetsForKey(resolved.targets, key).length === 1, `${key} matches one writable target`);
});

// ------------------------------------------------------------------------------------------------ the other profiles

test('the existing profiles are unchanged: the picker list, the built maps, and the synthetic projects detect as before', () => {
  assert.deepEqual(
    PROFILES.filter((p) => p.id !== 'rr05').map((p) => [p.id, p.label, p.phase]),
    [
      ['pedro3', 'Pedro Pathing 3 (Foresight)', 1],
      ['pedro2', 'Pedro Pathing 2.x', 1],
      ['rr1', 'Road Runner 1.0', 1],
      ['kinetic', 'Kinetic follower', 1],
      ['template', 'Kinetic starter template', 1],
      ['measure', 'Measure only', 1],
      ['nextftc', 'NextFTC drive config', 3],
    ],
  );
  assert.deepEqual(PROFILES.find((p) => p.id === 'rr05'), { id: 'rr05', label: 'Road Runner 0.5.x (legacy)', phase: 1 });
  // The picker lists it with the other followers, ahead of the Kinetic follower, the starter template (item 9 S16, shown
  // for a project with its map), and Measure only.
  assert.deepEqual(PROFILES.filter((p) => p.phase === 1).map((p) => p.id), ['pedro3', 'pedro2', 'rr1', 'rr05', 'kinetic', 'template', 'measure']);
  // Every profile this version can tune has a map, rr05 included.
  assert.deepEqual(Object.keys(TARGET_MAPS).sort(), [...USABLE_PROFILES].sort());
  const ids = new Set(rr05Targets.map((t) => t.id));
  for (const [profile, map] of Object.entries(TARGET_MAPS)) {
    if (profile === 'rr05') continue;
    assert.ok(!map.targets.some((t) => ids.has(t.id) || /^rr05\./.test(t.result ?? '')), `${profile} shares no target with rr05`);
  }
  for (const name of ['pedro3', 'pedro2', 'rr1', 'kinetic']) {
    const d = detectProfile(readProject(join(DRIVE, 'projects', name)));
    assert.equal(d.profile, name, name);
    assert.ok(!d.candidates.some((c) => c.profile === 'rr05'), `${name} is not taken for Road Runner 0.5.x`);
  }
});

// ------------------------------------------------------------------------------------------------ analysis

test('analysis: a run on a Road Runner 0.5.x project fills the rr05 targets it measures, in power units', () => {
  const runOf = (f) => ({ test: f.test, ok: f.result?.ok ?? true, message: f.result?.message ?? null, values: f.result?.values ?? {}, columns: f.columns, rows: f.rows });
  const ctxOf = (f, profile, known = {}) => ({ profile, drive: f.truth.drive, localizer: f.truth.localizer, params: f.params, known });
  const fwd = loadDriveFixture('drive-ramp-forward-dt20.json');
  const a = analyzeRun(runOf(fwd), ctxOf(fwd, 'rr05'));
  assert.ok(a.ok, a.reason ?? '');
  const byKey = Object.fromEntries(a.values.map((v) => [v.key, v]));
  assert.ok(Math.abs(byKey['rr05.DriveConstants.kV'].value - a.canon['kV.Vin'] / NOMINAL_VOLTS) < 1e-12);
  assert.ok(Math.abs(byKey['rr05.DriveConstants.kStatic'].value - a.canon['kS.V'] / NOMINAL_VOLTS) < 1e-12);
  assert.equal(byKey['rr05.DriveConstants.kV'].units, 'power per in/s');
  // Only the targets this test measures: no track width or kA from a forward ramp.
  assert.equal(byKey['rr05.DriveConstants.TRACK_WIDTH'], undefined);
  assert.equal(byKey['rr05.DriveConstants.kA'], undefined);
  // Every rr05 key is a target's result key.
  const results = new Set(rr05Targets.map((t) => t.result));
  for (const v of a.values.filter((x) => x.key.startsWith('rr05.'))) assert.ok(results.has(v.key), v.key);
  // Another profile gets no rr05 keys from the same run.
  assert.ok(!analyzeRun(runOf(fwd), ctxOf(fwd, 'rr1', { inPerTick: 0.01 })).values.some((v) => v.key.startsWith('rr05.')));

  const ang = loadDriveFixture('drive-ramp-angular-dt20.json');
  const b = analyzeRun(runOf(ang), ctxOf(ang, 'rr05', { 'kS.V': a.canon['kS.V'], 'kV.Vin': a.canon['kV.Vin'] }));
  assert.ok(b.ok, b.reason ?? '');
  const tw = b.values.find((v) => v.key === 'rr05.DriveConstants.TRACK_WIDTH');
  assert.ok(tw && tw.value > 0, 'RAMP_ANGULAR gives the rr05 track width');
  assert.ok(Math.abs(tw.value - b.canon.turnRadiusIn * (ang.truth.drive === 'tank' ? 2 : 1)) < 1e-9);
});

test('analysis: one value per Road Runner 0.5.x setting, in its own units (no volts duplicate, no Kinetic track width)', () => {
  const runOf = (f) => ({ test: f.test, ok: f.result?.ok ?? true, message: f.result?.message ?? null, values: f.result?.values ?? {}, columns: f.columns, rows: f.rows });
  const ctxOf = (f, known = {}) => ({ profile: 'rr05', drive: f.truth.drive, localizer: f.truth.localizer, params: f.params, known });
  const labels = (a) => a.values.map((v) => v.label);
  const fwd = loadDriveFixture('drive-ramp-forward-dt20.json');
  const a = analyzeRun(runOf(fwd), ctxOf(fwd));
  assert.ok(a.ok, a.reason ?? '');
  assert.deepEqual(a.values.map((v) => v.key).sort(), ['rr05.DriveConstants.kStatic', 'rr05.DriveConstants.kV']);
  assert.equal(labels(a).filter((l) => /^kV/.test(l)).length, 1, 'one kV');
  const kV = a.values.find((v) => v.key === 'rr05.DriveConstants.kV');
  assert.equal(kV.units, 'power per in/s');
  assert.match(kV.inches, /V per in\/s at 12 V$/, 'the volts beside the power value');
  const ff = { 'kS.V': a.canon['kS.V'], 'kV.Vin': a.canon['kV.Vin'] };

  // RAMP_ANGULAR: the rr05 track width only, whatever wheelbase the project states (none, plausible, or too long for
  // the Kinetic track width), and no kV or kStatic (only the forward ramp fits them on rr05).
  for (const name of ['drive-ramp-angular-dt20.json', 'drive-ramp-angular-tank-dt20.json']) {
    const ang = loadDriveFixture(name);
    for (const wheelbaseIn of [undefined, 13, 40]) {
      const b = analyzeRun(runOf(ang), ctxOf(ang, { ...ff, ...(wheelbaseIn ? { wheelbaseIn } : {}) }));
      assert.ok(b.ok, `${name} ${wheelbaseIn}: ${b.reason}`);
      assert.deepEqual(b.values.map((v) => v.key), ['rr05.DriveConstants.TRACK_WIDTH'], `${name} ${wheelbaseIn}`);
      assert.equal(b.values[0].value, b.canon.turnRadiusIn * (ang.truth.drive === 'tank' ? 2 : 1));
    }
  }
  for (const t of rr05Targets.filter((x) => x.member === 'kV' || x.member === 'kStatic')) assert.deepEqual(t.measuredBy, ['RAMP_FORWARD'], t.id);

  // FF_CHECK: one kA, in power units.
  const chk = loadDriveFixture('drive-ff-check-dt20.json');
  const c = analyzeRun(runOf(chk), ctxOf(chk, ff));
  assert.ok(c.ok, c.reason ?? '');
  assert.deepEqual(c.values.map((v) => v.key), ['rr05.DriveConstants.kA']);
  assert.ok(Math.abs(c.values[0].value - c.canon['kA.Vin2'] / NOMINAL_VOLTS) < 1e-12);
  assert.equal(c.values[0].units, 'power per in/s²');
});

test("analysis: a test fills only the rr05 targets this robot has (the targets' drive and localizer filter)", () => {
  const spin = loadDriveFixture('drive-spin-offsets-dt20.json');
  const run = { test: spin.test, ok: true, message: null, values: spin.result.values, columns: spin.columns, rows: spin.rows };
  const keys = (localizer, drive = 'mecanum') => analyzeRun(run, { profile: 'rr05', drive, localizer, params: spin.params, known: {} }).values.map((v) => v.key).filter((k) => k.startsWith('rr05.'));
  for (const localizer of ['pinpoint', 'deadWheels2', 'driveEncoders', 'otos']) assert.deepEqual(keys(localizer), [], localizer);
  assert.deepEqual(keys('deadWheels3'), ['rr05.StandardTrackingWheelLocalizer.FORWARD_OFFSET']);
  // LATERAL_MULTIPLIER is SampleMecanumDrive's: never on a tank robot.
  const push = loadDriveFixture('drive-push-lateral-dt20.json');
  const pushRun = { test: push.test, ok: true, message: null, values: push.result.values, columns: push.columns, rows: push.rows };
  const at = (drive) => analyzeRun(pushRun, { profile: 'rr05', drive, localizer: push.truth.localizer, params: push.params, known: { inPerTick: push.truth.wheelInPerTick } }).values.map((v) => v.key);
  assert.ok(at('mecanum').includes('rr05.SampleMecanumDrive.LATERAL_MULTIPLIER'));
  assert.ok(!at('tank').includes('rr05.SampleMecanumDrive.LATERAL_MULTIPLIER'));
});
