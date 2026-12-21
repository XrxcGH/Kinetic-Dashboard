// Tests for the NextFTC v2 drive config profile (item 11 S42, D15b; DRIVE-TUNING-SPEC §3.1 "with pedro3", §5.6 getter
// then set): detection on a synthetic NextFTC project (tests/fixtures/drive/nextftc), every NextMecanumConfig target
// read and written through the shared writer (text only; no fixture file is written), the motor directions, the manual
// fallback for a missing call, the hub shown and never written, the profile kept in a later phase until its getter
// names are checked against NextFTC's released sources, and the existing profiles unchanged.
// Synthetic sources only (no team's code).  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyTargetEdits } from '../../electron/lib/javaPatterns.ts';
import { parseCurrent, targetEdit, targetKey, writerShape } from '../../src/pages/drivetuning/applyModel.ts';
import { profileTargets } from '../../src/pages/drivetuning/setupModel.ts';
import { detectProfile, GRADLE_FILES } from '../../src/tuning/drive/detect.ts';
import { testOrder } from '../../src/tuning/drive/order.ts';
import { PROFILES, TARGET_MAPS, nextftcMap, pedro3Map } from '../../src/tuning/drive/profiles/index.ts';
import {
  NEXT_MECANUM_ANCHOR,
  NEXTFTC_CORNERS,
  NEXTFTC_GETTER_NOTE,
  NEXTFTC_MODULE_NOTE,
  nextMecanumTargets,
  nextftcTargets,
} from '../../src/tuning/drive/profiles/nextftc.ts';
import { pedro3Targets } from '../../src/tuning/drive/profiles/pedro3.ts';
import { checkValue, resolveTargets, targetProblems, targetsFor, toTestValueTarget, USABLE_PROFILES } from '../../src/tuning/drive/targetMap.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..', 'fixtures', 'drive', 'nextftc');
const FILE = 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/pedro/Constants.java';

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
  return { gradle, sources };
}

const input = readProject(ROOT);
const detected = detectProfile(input);
const SRC = readFileSync(join(ROOT, FILE), 'utf8');
const resolved = resolveTargets(nextftcTargets, detected.anchors);
const byId = (id) => {
  const t = resolved.targets.find((x) => x.id === id);
  assert.ok(t, `missing target ${id}`);
  return t;
};
const config = resolved.targets.filter((t) => t.shape === 'getterSet');

/**
 * The writer edit of a NextMecanumConfig target.  applyModel's writerShape gives getterSet only its getter, so the enum
 * type is added here (the follow-up for when the profile ships: writerShape passes t.enumType for getterSet targets).
 */
function edit(t, value, opts = {}) {
  const e = targetEdit(t, value, opts);
  assert.ok(e, `${t.id} has a writer edit`);
  if (t.valueKind === 'enum' && t.enumType) e.shape = { ...e.shape, enumType: t.enumType };
  return e;
}
const write = (edits, src = SRC) => applyTargetEdits(src, FILE, edits);

// ------------------------------------------------------------------------------------------------ detection

test('detection: the NextFTC fixture is found with its evidence, and the page starts in Pedro Pathing 3 meanwhile', () => {
  assert.equal(detected.detected, 'nextftc');
  assert.equal(detected.nextftc, true);
  const c = detected.candidates.find((x) => x.profile === 'nextftc');
  assert.equal(c.phase, 3, 'detect.ts PHASE: not built in this version');
  assert.deepEqual(c.evidence, ['Found dev.nextftc.v2:pedro:0.4.0 in TeamCode/build.gradle.', `Found a NextMecanumConfig in ${FILE}.`]);
  // The NextFTC Pedro module runs a Pedro Pathing 3 follower: that is the profile this version tunes it with.
  assert.equal(detected.profile, 'pedro3');
  assert.deepEqual(detected.evidence, [`Found a ForesightConfig in ${FILE}.`]);
  assert.ok(detected.notes.includes('Found a NextFTC drive config: its tuning comes in a later version, so Drive Tuning starts in Pedro Pathing 3.'));
  assert.equal(detected.localizer, 'pinpoint');
  assert.deepEqual(detected.anchors['nextftc:NextMecanumConfig'], { file: FILE, classChain: ['Constants'], runtime: '' });
  assert.deepEqual(detected.ambiguous, []);
});

test('detection: a NextMecanumConfig without NextFTC in Gradle, or NextFTC without the config, is not NextFTC', () => {
  const noGradle = detectProfile({ gradle: [], sources: input.sources });
  assert.equal(noGradle.nextftc, false);
  assert.ok(!noGradle.candidates.some((c) => c.profile === 'nextftc'));
  assert.equal(noGradle.anchors['nextftc:NextMecanumConfig'], undefined);
  assert.equal(noGradle.profile, 'pedro3');
  const noConfig = detectProfile({ gradle: input.gradle, sources: [] });
  assert.equal(noConfig.nextftc, false);
  assert.equal(noConfig.profile, 'measure');
  // Any Gradle mention of NextFTC counts (a version catalog alias); the evidence then names only the config.
  const alias = detectProfile({ gradle: [{ path: 'build.dependencies.gradle', text: 'implementation libs.nextftc.pedro' }], sources: input.sources });
  assert.deepEqual(alias.candidates[0], { profile: 'nextftc', evidence: [`Found a NextMecanumConfig in ${FILE}.`], phase: 3 });
});

test('detection: the anchor falls back to the class that builds the config when nothing declares one', () => {
  const src = 'package org.example.robot;\npublic class Robot {\n    void init() { NextMecanum drive = new NextMecanum(new NextMecanumConfig()); }\n}\n';
  const r = detectProfile({ gradle: input.gradle, sources: [{ path: 'TeamCode/src/main/java/org/example/robot/Robot.java', text: src }] });
  assert.deepEqual(r.anchors['nextftc:NextMecanumConfig'], { file: 'TeamCode/src/main/java/org/example/robot/Robot.java', classChain: ['Robot'], runtime: '' });
  // A commented-out config is not one.
  const commented = detectProfile({ gradle: input.gradle, sources: [{ path: 'R.java', text: 'class R { // NextMecanumConfig c = null;\n}' }] });
  assert.equal(commented.nextftc, false);
});

// ------------------------------------------------------------------------------------------------ phase

test('the profile stays in a later phase until its getter names are checked: hidden, Measure-only order, no map in use', () => {
  assert.deepEqual(PROFILES.find((p) => p.id === 'nextftc'), { id: 'nextftc', label: 'NextFTC drive config', phase: 3 });
  assert.ok(!USABLE_PROFILES.includes('nextftc'));
  assert.equal(TARGET_MAPS.nextftc, undefined);
  assert.deepEqual(profileTargets('nextftc', null), []);
  // The map is built and ready (profiles/index.ts exports it).
  assert.equal(nextftcMap.profile, 'nextftc');
  assert.equal(nextftcMap.targets, nextftcTargets);
  // Until it ships the page runs it as Measure only; when it ships it takes Pedro 3's order (order.ts).
  const ctx = { drive: 'mecanum', localizer: 'pinpoint' };
  assert.deepEqual(testOrder({ ...ctx, profile: 'nextftc' }), testOrder({ ...ctx, profile: 'measure' }));
});

// ------------------------------------------------------------------------------------------------ the map

test('the map: Pedro 3 follower and localizer targets reused as is, MecanumConfig replaced by the NextMecanumConfig values', () => {
  for (const t of nextftcTargets) assert.deepEqual(targetProblems(t), [], t.id);
  const ids = nextftcTargets.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length, 'unique ids');
  const keys = nextftcTargets.filter((t) => !t.readOnly).map(targetKey);
  for (const k of new Set(keys)) {
    const n = nextftcTargets.filter((t) => !t.readOnly && targetKey(t) === k && t.shape === 'getterSet').length;
    assert.ok(n <= 1, `${k}: one NextMecanumConfig target per result`);
  }
  // Pedro 3's own objects, not copies, and none of MecanumConfig's.
  const reused = nextftcTargets.filter((t) => t.shape !== 'getterSet');
  assert.deepEqual(reused, pedro3Targets.filter((t) => t.configType !== 'MecanumConfig'));
  assert.ok(reused.every((t) => pedro3Targets.includes(t)));
  assert.ok(!nextftcTargets.some((t) => t.configType === 'MecanumConfig'));
  // Four corners, each with a direction, a port, and a hub.
  assert.equal(nextMecanumTargets.length, 12);
  assert.deepEqual(NEXTFTC_CORNERS.map(([c]) => c), ['frontLeft', 'frontRight', 'backLeft', 'backRight']);
  for (const t of nextMecanumTargets) {
    assert.equal(t.file, NEXT_MECANUM_ANCHOR);
    assert.deepEqual(t.classChain, [NEXT_MECANUM_ANCHOR]);
    assert.equal(t.applies, 'deploy', 'written to the code only');
    assert.equal(t.runtime, undefined);
    assert.equal(toTestValueTarget(t), null);
    assert.ok(t.label && t.note, `${t.id}: label and note`);
    assert.deepEqual(writerShape(t), { kind: 'getterSet', getter: `get${t.member[0].toUpperCase()}${t.member.slice(1)}` });
  }
  assert.ok(nextMecanumTargets.filter((t) => !t.readOnly).every((t) => t.note === NEXTFTC_GETTER_NOTE));
  assert.ok(nextMecanumTargets.filter((t) => t.readOnly).every((t) => t.note === NEXTFTC_MODULE_NOTE && /Module$/.test(t.member)));
  // Every anchor resolves on the fixture except the configs it does not have (MecanumConfig is gone, so it is not one).
  const missing = new Set(resolved.unresolved.flatMap((u) => u.tokens));
  assert.ok(!missing.has('nextftc:NextMecanumConfig') && !missing.has('ForesightConfig') && !missing.has('PinpointConfig'));
  assert.equal(config.length, 12);
  assert.ok(config.every((t) => t.file === FILE && t.classChain.join('.') === 'Constants'));
});

test('directions: one per corner, measured by the direction test into Pedro 3\'s result keys, FORWARD or REVERSE', () => {
  const dirs = nextMecanumTargets.filter((t) => /Direction$/.test(t.member));
  assert.deepEqual(dirs.map((t) => t.result), ['direction.fl', 'direction.fr', 'direction.bl', 'direction.br']);
  const pedroDirs = pedro3Map.targets.filter((t) => t.configType === 'MecanumConfig' && /Direction$/.test(t.member)).map((t) => t.result);
  assert.deepEqual(dirs.map((t) => t.result), pedroDirs, 'the same keys the direction test fills for Pedro 3');
  for (const t of dirs) {
    assert.deepEqual(t.measuredBy, ['DIRECTIONS']);
    assert.equal(t.valueKind, 'enum');
    assert.equal(t.enumType, 'DcMotorSimple.Direction');
    assert.deepEqual(t.enumValues, ['FORWARD', 'REVERSE']);
    assert.equal(checkValue(t, 'REVERSE'), null);
    assert.equal(checkValue(t, 'BACKWARD'), 'BACKWARD is not one of FORWARD or REVERSE.');
  }
  // Ports are typed by hand (no test measures them), 0 to 3.
  const port = byId('NextMecanumConfig.frontLeftPort');
  assert.equal(port.advanced, true);
  assert.equal(port.measuredBy, undefined);
  assert.equal(checkValue(port, 4), 'Front left motor port must be at most 3.');
  // Every drive and localizer keeps all twelve (none is filtered by when).
  assert.equal(targetsFor(nextMecanumTargets, { drive: 'mecanum', localizer: 'otos' }).length, 12);
});

// ------------------------------------------------------------------------------------------------ the writer

test('each value is read from the fixture: the code\'s current value per target', () => {
  const r = write(config.map((t) => edit(t, t.valueKind === 'enum' ? 'FORWARD' : 0)));
  const current = Object.fromEntries(r.results.map((x) => [x.id, x.current]));
  assert.deepEqual(current, {
    'NextMecanumConfig.frontLeftDirection': 'DcMotorSimple.Direction.REVERSE',
    'NextMecanumConfig.frontLeftPort': '0',
    'NextMecanumConfig.frontLeftModule': 'CONTROL_HUB',
    'NextMecanumConfig.frontRightDirection': 'DcMotorSimple.Direction.FORWARD',
    'NextMecanumConfig.frontRightPort': '1',
    'NextMecanumConfig.frontRightModule': 'CONTROL_HUB',
    'NextMecanumConfig.backLeftDirection': 'Direction.REVERSE',
    'NextMecanumConfig.backLeftPort': '2',
    'NextMecanumConfig.backLeftModule': 'EXPANSION_HUB',
    'NextMecanumConfig.backRightDirection': undefined,
    'NextMecanumConfig.backRightPort': '3',
    'NextMecanumConfig.backRightModule': 'EXPANSION_HUB',
  });
  assert.equal(parseCurrent(current['NextMecanumConfig.backLeftDirection'], byId('NextMecanumConfig.backLeftDirection')), 'REVERSE');
  assert.equal(parseCurrent(current['NextMecanumConfig.frontRightPort'], byId('NextMecanumConfig.frontRightPort')), 1);
});

test('each value is written: only the argument changes, the code\'s qualifier is kept, and a second run changes nothing', () => {
  const values = {
    'NextMecanumConfig.frontLeftDirection': 'FORWARD',
    'NextMecanumConfig.frontRightDirection': 'REVERSE',
    'NextMecanumConfig.backLeftDirection': 'FORWARD',
    'NextMecanumConfig.frontLeftPort': 3,
    'NextMecanumConfig.frontRightPort': 2,
    'NextMecanumConfig.backLeftPort': 1,
    'NextMecanumConfig.backRightPort': 0,
  };
  const targets = config.filter((t) => t.id in values);
  const r = write(targets.map((t) => edit(t, values[t.id])));
  for (const x of r.results) assert.equal(x.status, 'ok', `${x.id}: ${x.error ?? ''}`);
  const expected = SRC.replace('config.getFrontLeftPort().set(0);', 'config.getFrontLeftPort().set(3);')
    .replace('config.getFrontLeftDirection().set(DcMotorSimple.Direction.REVERSE);', 'config.getFrontLeftDirection().set(DcMotorSimple.Direction.FORWARD);')
    .replace('config.getFrontRightPort().set(1);', 'config.getFrontRightPort().set(2);')
    .replace('config.getFrontRightDirection().set(DcMotorSimple.Direction.FORWARD);', 'config.getFrontRightDirection().set(DcMotorSimple.Direction.REVERSE);')
    .replace('config.getBackLeftPort().set(2);', 'config.getBackLeftPort().set(1);')
    .replace('        config.getBackLeftDirection().set(Direction.REVERSE);', '        config.getBackLeftDirection().set(Direction.FORWARD);')
    .replace('config.getBackRightPort().set(3);', 'config.getBackRightPort().set(0);');
  assert.equal(r.text, expected);
  assert.ok(r.text.includes('// config.getBackLeftDirection().set(Direction.FORWARD);'), 'the commented example is left as it is');
  assert.ok(r.text.includes('// left side runs backward'), 'the trailing comment stays');
  const again = write(targets.map((t) => edit(t, values[t.id])), r.text);
  assert.ok(again.results.every((x) => x.status === 'unchanged'));
  assert.equal(again.text, r.text);
  // The fixture file itself is never written.
  assert.equal(readFileSync(join(ROOT, FILE), 'utf8'), SRC);
});

test('the manual fallback: a direction the config never sets is the exact statement to add', () => {
  const t = byId('NextMecanumConfig.backRightDirection');
  const r = write([edit(t, 'REVERSE')]);
  assert.equal(r.results[0].status, 'manual');
  assert.equal(r.results[0].manualText, 'config.getBackRightDirection().set(DcMotorSimple.Direction.REVERSE);');
  assert.match(r.results[0].error, /No getBackRightDirection\(\)\.set\(\.\.\.\) in class Constants/);
  assert.equal(r.text, SRC);
});

test('the hub of each motor is shown and never written; "you changed this in code" is kept', () => {
  for (const t of config.filter((x) => x.readOnly)) {
    const r = write([edit(t, 'OTHER_HUB')]);
    assert.equal(r.results[0].status, 'reference', t.id);
    assert.equal(r.text, SRC);
  }
  const port = byId('NextMecanumConfig.frontLeftPort');
  const r = write([edit(port, 2, { lastWritten: 1 })]);
  assert.equal(r.results[0].status, 'yoursChanged');
  assert.equal(write([edit(port, 2, { lastWritten: 1, ownership: 'useKinetic' })]).results[0].status, 'ok');
});

// ------------------------------------------------------------------------------------------------ the other profiles

test('the existing profiles are unchanged: the picker list, the built maps, and Pedro 3 projects without NextFTC', () => {
  assert.deepEqual(
    PROFILES.map((p) => [p.id, p.phase]),
    [['pedro3', 1], ['pedro2', 1], ['rr1', 1], ['rr05', 1], ['kinetic', 1], ['template', 1], ['measure', 1], ['nextftc', 3]],
  );
  assert.deepEqual(Object.keys(TARGET_MAPS).sort(), [...USABLE_PROFILES].sort());
  assert.deepEqual([...USABLE_PROFILES], ['pedro3', 'pedro2', 'rr1', 'rr05', 'kinetic', 'measure']);
  // Pedro 3 keeps its MecanumConfig directions; no built map has a getter-then-set target.
  assert.equal(pedro3Map.targets.filter((t) => t.configType === 'MecanumConfig' && /Direction$/.test(t.member)).length, 4);
  for (const map of Object.values(TARGET_MAPS)) assert.ok(!map.targets.some((t) => t.shape === 'getterSet'), map.profile);
  // A Pedro 3 project without NextFTC: Pedro 3, with no NextFTC note and no NextFTC anchor.
  const pedroOnly = SRC.replace(/\n {4}public static NextMecanumConfig driveConfig\(\) \{[\s\S]*?\n {4}\}\n/, '\n');
  assert.ok(!pedroOnly.includes('NextMecanumConfig'));
  const r = detectProfile({ gradle: [{ path: 'build.dependencies.gradle', text: "implementation 'com.pedropathing:revhub:3.0.1'" }], sources: [{ path: FILE, text: pedroOnly }] });
  assert.equal(r.detected, 'pedro3');
  assert.equal(r.profile, 'pedro3');
  assert.deepEqual(r.notes, []);
  assert.equal(r.anchors['nextftc:NextMecanumConfig'], undefined);
});
