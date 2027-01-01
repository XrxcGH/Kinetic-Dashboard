// What "Send to robot" would change on the robot (src/autobuilder/sendCheck.ts, pure).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultProject, motorWheelSpeedIn, newAuto, newPath } from '../../src/autobuilder/model.ts';
import { serializeAuto, serializePath, serializeProject } from '../../src/autobuilder/modelSerialize.ts';
import { reviewSend, sameMeaning, sendStoppedText } from '../../src/autobuilder/sendCheck.ts';

const PROJECT = 'kinetic.project.json';
const auto = (name, ...children) => serializeAuto({ ...newAuto(name), command: { type: 'sequential', children } });
const run = (path) => ({ type: 'path', path });
const base = () => ({
  ...defaultProject(),
  allianceFlip: 'mirrorX',
  linkedWaypoints: { Launch: { x: 50, y: 20 }, Park: { x: 10, y: 10 } },
  robot: { ...defaultProject().robot, mechanisms: [{ name: 'shooter', xIn: -6, yIn: 0, headingDeg: 180 }] },
});
const path = (name, patch = {}) => serializePath({ ...newPath(name, base()), ...patch });
/** The robot: Main (sent) and Other use the path Shared, Finder pathfinds to Launch, and Aimer aims the shooter in a path. */
const zone = { name: 'aim', minT: 0, maxT: 1, x: 70, y: 70, offsetDeg: 0, mechanism: 'shooter' };
const robot = () => ({
  [PROJECT]: serializeProject(base()),
  'paths/Shared.kpath': path('Shared'),
  'paths/Aim.kpath': path('Aim', { pointTowardsZones: [zone] }),
  'autos/Main.kauto': auto('Main', run('Shared')),
  'autos/Other.kauto': auto('Other', run('Shared')),
  'autos/Finder.kauto': auto('Finder', { type: 'parallel', children: [{ type: 'pathfind', waypoint: 'Launch', rotationDeg: 0 }] }),
  'autos/Aimer.kauto': auto('Aimer', run('Aim')),
});
const review = (project, { texts = robot(), files = {}, seen = () => true } = {}) =>
  reviewSend({
    name: 'Main',
    sending: Object.entries({ 'paths/Shared.kpath': path('Shared'), 'autos/Main.kauto': auto('Main', run('Shared')), [PROJECT]: serializeProject(project), ...files }).map(
      ([rel, text]) => ({ rel, text }),
    ),
    robotRels: Object.keys(texts),
    robotTexts: texts,
    seen,
  });
const names = (r) => r.affected.map((a) => a.name);
const never = () => false;

test('the same files ask nothing, whoever wrote them', () => {
  assert.equal(review(base(), { seen: never }), null);
});

test('a cosmetic difference asks nothing: formatting, key order, left-out defaults, the folder', () => {
  const texts = robot();
  const { holonomic, wallMarginIn, linkedWaypoints, ...rest } = JSON.parse(texts[PROJECT]);
  texts[PROJECT] = JSON.stringify({ linkedWaypoints: { Park: linkedWaypoints.Park, Launch: linkedWaypoints.Launch }, ...rest });
  texts['autos/Main.kauto'] = JSON.stringify({ folder: 'Left', ...JSON.parse(texts['autos/Main.kauto']) });
  assert.equal(review(base(), { texts, seen: never }), null);
  assert.equal(sameMeaning('paths/a.kpath', '{', '{ '), false, 'files that cannot be read are never called the same');
});

test('a changed alliance flip affects every other auto, and the project file cannot be kept', () => {
  const r = review({ ...base(), allianceFlip: 'rotate180' });
  assert.equal(r.every, true);
  assert.deepEqual(names(r).sort(), ['Aimer', 'Finder', 'Other']);
  assert.deepEqual(r.projectChanges, ['Alliance flip: “Mirror left to right” becomes “Rotate 180°”']);
  assert.equal(r.canKeepProject, false);
  assert.match(r.keepBlocked, /“Main” needs your alliance flip\./);
});

test('robot size and speed limits affect every other auto', () => {
  const p = base();
  p.robot.widthIn = 16;
  p.defaultConstraints.maxVelIn = 60;
  const r = review(p);
  assert.equal(r.every, true);
  assert.deepEqual(r.projectChanges, ['Robot size: 18 x 18 in becomes 16 x 18 in', 'Speed limit: 40 in/s becomes 60 in/s']);
});

test('a removed waypoint stops only the autos that pathfind to it, and the project file can be kept', () => {
  const r = review({ ...base(), linkedWaypoints: { Park: { x: 10, y: 10 } } });
  assert.deepEqual(names(r), ['Finder']);
  assert.match(r.affected[0].stops, /waypoint “Launch”/);
  assert.equal(r.every, false);
  assert.deepEqual(r.projectChanges, ['Waypoints removed: “Launch”']);
  assert.equal(r.canKeepProject, true);
  assert.equal(r.keepBlocked, null);
});

test('a removed waypoint that a path is linked to: the path keeps its own points, so its autos do not change', () => {
  const texts = robot();
  const linked = JSON.parse(texts['paths/Aim.kpath']);
  linked.waypoints[0].linkedName = 'Launch';
  texts['paths/Aim.kpath'] = JSON.stringify(linked);
  assert.deepEqual(names(review({ ...base(), linkedWaypoints: { Park: { x: 10, y: 10 } } }, { texts })), ['Finder']);
});

test('a moved waypoint changes the autos that use it; the project file is not kept when the sent auto uses it too', () => {
  const p = { ...base(), linkedWaypoints: { ...base().linkedWaypoints, Launch: { x: 51, y: 20 } } };
  assert.deepEqual(review(p).affected, [{ name: 'Finder', stops: null }]);
  const r = review(p, { files: { 'autos/Main.kauto': auto('Main', { type: 'pathfind', waypoint: 'Launch', rotationDeg: 0 }) } });
  assert.equal(r.canKeepProject, false);
  assert.match(r.keepBlocked, /needs your waypoint “Launch”/);
});

test('a removed mechanism changes the autos that aim it, through their paths', () => {
  const p = base();
  p.robot.mechanisms = [];
  const r = review(p);
  assert.deepEqual(names(r), ['Aimer']);
  assert.deepEqual(r.projectChanges, ['Mechanisms removed: “shooter”']);
  assert.equal(r.canKeepProject, true);
});

test('a path that another auto shares: that auto is named, also when the project file is the same', () => {
  const files = { 'paths/Shared.kpath': path('Shared', { reversed: true }) };
  const r = review(base(), { files });
  assert.deepEqual(names(r), ['Other']);
  assert.deepEqual(r.projectChanges, []);
  assert.equal(r.canKeepProject, false);
  assert.equal(r.keepBlocked, null);
  assert.deepEqual(review({ ...base(), linkedWaypoints: {} }, { files }).affectedByPaths, ['Other']);
});

test('settings the robot does not drive by: asked only when the robot copy was never open here', () => {
  const p = base();
  p.robot.massLb = 25;
  assert.equal(review(p), null);
  const r = review(p, { seen: never });
  assert.deepEqual(r.affected, []);
  assert.deepEqual(r.projectChanges, ['Other field and robot details change']);
});

test('settings of another Kinetic version count for every auto', () => {
  assert.equal(review({ ...base(), futureSetting: 1 }).every, true);
});

test('a sent file that differs on the robot: asked when that copy was never open here, not for the user’s own edits', () => {
  const files = { 'autos/Main.kauto': auto('Main', run('Shared'), { type: 'wait', seconds: 1 }) };
  assert.equal(review(base(), { files }), null);
  const r = review(base(), { files, seen: never });
  assert.deepEqual(r.unseen, ['auto “Main”']);
  assert.deepEqual(r.affected, []);
});

test('no project file on the robot: its other autos run with the defaults, so what differs from those is asked about', () => {
  const texts = robot();
  delete texts[PROJECT];
  const r = review({ ...base(), allianceFlip: 'rotate180' }, { texts });
  assert.equal(r.newProject, true);
  assert.equal(r.every, true);
  assert.ok(r.projectChanges.includes('Alliance flip: “Mirror left to right” becomes “Rotate 180°”'));
  assert.equal(r.canKeepProject, false);
  assert.equal(r.keepBlocked, null);
  assert.equal(review({ ...defaultProject(), allianceFlip: 'mirrorX' }, { texts }), null, 'a project file with the defaults changes nothing');
});

test('nothing to ask: an empty robot, or no other auto there', () => {
  assert.equal(review(base(), { texts: {}, seen: never }), null);
  assert.equal(review(base(), { texts: { 'autos/Main.kauto': robot()['autos/Main.kauto'] }, seen: never }), null);
});

/** The value of every field that `new <cls>(...)` in the Java class's defaults() sets, by parameter name. */
function javaDefaults(file, cls, env, method = 'defaults') {
  const java = readFileSync(new URL(`../../../robot/src/com/kinetic/auto/${file}.java`, import.meta.url), 'utf8');
  const split = (s) => {
    const out = [''];
    let depth = 0;
    for (const c of s) {
      depth += '(<'.includes(c) ? 1 : ')>'.includes(c) ? -1 : 0;
      if (c === ',' && !depth) out.push('');
      else out[out.length - 1] += c;
    }
    return out.map((x) => x.trim());
  };
  const body = java.match(new RegExp(`public static ${cls} ${method}\\(\\) \\{\\s*return new ${cls}\\(([\\s\\S]*?)\\);\\s*\\}`));
  assert.ok(body, `${file}.java still has ${method}() as one constructor call`);
  const args = split(body[1]);
  const params = [...java.matchAll(new RegExp(`public ${cls}\\(([^)]*)\\)`, 'g'))].map((m) => split(m[1])).find((p) => p.length === args.length);
  assert.ok(params, `${file}.java has a constructor for those values`);
  const value = (code) => new Function(...Object.keys(env), `return (${code});`)(...Object.values(env));
  return Object.fromEntries(params.map((p, i) => [p.split(/\s+/).at(-1), value(args[i])]));
}

test('the defaults that a send compares with are those of the robot library (KineticProject.java)', () => {
  const constant = (name) => {
    const java = readFileSync(new URL('../../../robot/src/com/kinetic/auto/KineticProject.java', import.meta.url), 'utf8');
    return JSON.parse(java.match(new RegExp(`${name} = ([^;]+);`))[1]);
  };
  const env = { Double: { NaN: null }, motorWheelSpeedIn };
  const constraints = javaDefaults('KineticConstraints', 'KineticConstraints', env);
  const robotJava = javaDefaults('KineticRobotConfig', 'KineticRobotConfig', env);
  const g = javaDefaults('KineticProject', 'Gains', env);
  const p = javaDefaults('KineticProject', 'KineticProject', {
    ...env,
    DEFAULT_FIELD_PRESET: constant('DEFAULT_FIELD_PRESET'),
    DEFAULT_FIELD_SIZE_IN: constant('DEFAULT_FIELD_SIZE_IN'),
    KineticRobotConfig: { defaults: () => robotJava },
    KineticConstraints: { defaults: () => constraints },
    Gains: { defaults: () => g },
  });
  const { motorRpm, gearRatio, trackingOffsetXIn, trackingOffsetYIn, ...robotRest } = robotJava;
  const fromJava = {
    ...p,
    version: 1,
    robot: { ...robotRest, motor: { rpm: motorRpm, gearRatio }, trackingOffset: { xIn: trackingOffsetXIn, yIn: trackingOffsetYIn }, mechanisms: robotJava.mechanisms ?? [] },
    controller: {
      translation: { kP: g.translationKP, kI: g.translationKI, kD: g.translationKD },
      rotation: { kP: g.rotationKP, kI: g.rotationKI, kD: g.rotationKD },
      feedforward: { kV: g.kV, kA: g.kA, kStatic: g.kStatic },
    },
    linkedWaypoints: p.linkedWaypoints ?? {},
    keepOut: p.keepOut ?? [],
    namedCommands: p.namedCommands ?? {},
  };
  // a new project starts with rotate180; a robot with no project file, and a file without the key, stay mirrorX
  assert.deepEqual(fromJava, { ...defaultProject(), allianceFlip: 'mirrorX' });
});

test('nothing the user agrees to is left out: every name, and every setting the project file is needed for', () => {
  const linkedWaypoints = Object.fromEntries([...'ABCDEFGH'].map((n) => [n, { x: 1, y: 1 }]));
  const p = { ...base(), linkedWaypoints: { ...base().linkedWaypoints, ...linkedWaypoints }, allianceFlip: 'none', defaultAlliance: 'blue', batteryScale: 0.9, wallMarginIn: 2, holonomic: false };
  const r = review(p);
  assert.ok(r.projectChanges.includes('Waypoints added: “A”, “B”, “C”, “D”, “E”, “F”, “G”, and “H”'));
  assert.match(r.keepBlocked, /alliance flip, drawn alliance, battery scale, drivetrain, and collision settings\.$/);
});

test('files on the robot that cannot be read: every auto for the project file, and an auto that cannot be checked counts', () => {
  const texts = { ...robot(), [PROJECT]: '{ "version": 1, ' };
  const r = review(base(), { texts });
  assert.equal(r.every, true);
  assert.match(r.projectChanges[0], /cannot be read/);
  assert.match(r.keepBlocked, /cannot be read/);
  const moved = { ...base(), linkedWaypoints: {} };
  assert.deepEqual(names(review(moved, { texts: { ...robot(), 'autos/Broken.kauto': '{' } })), ['Finder', 'Broken']);
});

test('a send that stopped partway names the files', () => {
  assert.equal(
    sendStoppedText('Could not reach the robot', ['paths/A.kpath'], ['autos/M.kauto', PROJECT]),
    'Could not reach the robot. Sent: paths/A.kpath. Not confirmed: autos/M.kauto and kinetic.project.json. Send again before you run it.',
  );
  assert.match(sendStoppedText('No.', [], [PROJECT]), /^No\. The robot did not confirm any file\./);
});
