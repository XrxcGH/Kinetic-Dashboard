// Cross-language Auto Builder fixtures (AUTO-DESIGN.md 7): the TypeScript math must reproduce the Java snapshots in
// tests/fixtures/auto/expected/ (written by robot/test/com/kinetic/auto/AutoFixtureGen.java) within the design's rule
// |a − b| <= 1e-6 · max(1, |b|) (angles compared through wrapDeg); discrete outputs (sample counts, issue lists,
// messages, waypoint counts) must be equal.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePathText, parseProjectText } from '../src/autobuilder/model.ts';
import { flipPath } from '../src/autobuilder/math/frames.ts';
import { generateTrajectory, sampleAt, samplePath, timeAtT, tryGenerateTrajectory, wrapDeg } from '../src/autobuilder/math/trajectory.ts';
import { checkTrajectory, collisionStretches, segSegDist } from '../src/autobuilder/math/collision.ts';
import { findPath } from '../src/autobuilder/math/pathfind.ts';

const here = dirname(fileURLToPath(import.meta.url));
const DIR = join(here, 'fixtures', 'auto');
const EXP = join(DIR, 'expected');
const ROBOT_DIR = join(here, '..', '..', 'robot', 'test', 'fixtures', 'auto');

// Same lists as AutoFixtureGen.
const PATHS = ['straight', 's-curve', 'rotation-targets', 'constraint-zones', 'point-towards', 'end-velocity', 'reversed-tank', 'corner', 'unlimited', 'collide'];
const FLIPS = ['mirrorX', 'mirrorY', 'rotate180'];
const ISSUES = ['collide', 'straight'];
const PATHFIND = ['pathfind-1', 'pathfind-2'];

const TOL = 1e-6;
const readText = (f) => readFileSync(join(DIR, f), 'utf8');
const readExpected = (f) => JSON.parse(readFileSync(join(EXP, f), 'utf8'));

function near(a, b, what) {
  assert.ok(Number.isFinite(a) && Math.abs(a - b) <= TOL * Math.max(1, Math.abs(b)), `${what}: TS ${a} vs Java ${b}`);
}
function nearDeg(a, b, what) {
  assert.ok(Number.isFinite(a) && Math.abs(wrapDeg(a - b)) <= TOL * Math.max(1, Math.abs(b)), `${what}: TS ${a} vs Java ${b} (deg)`);
}

function loadProject() {
  const r = parseProjectText(readText('project.json'));
  assert.ok(r.ok, r.ok ? '' : r.error);
  return r.value;
}
function loadPath(name) {
  const r = parsePathText(readText(`${name}.kpath`), name);
  assert.ok(r.ok, r.ok ? '' : r.error);
  return r.value;
}

/** Fixture `at` times: j·0.1 for j = 0..floor(T / 0.1 + 1e-9), plus T when it is more than 1e-9 past the last one. */
function atTimes(T) {
  const out = [];
  const last = Math.floor(T / 0.1 + 1e-9);
  for (let j = 0; j <= last; j++) out.push(j * 0.1);
  if (T - out[out.length - 1] > 1e-9) out.push(T);
  return out;
}

const STATE_KEYS = ['timeS', 'x', 'y', 'headingDeg', 'rotationDeg', 'velIn', 'accIn', 'angVelDeg', 'curvature', 'distIn', 't'];
const ANGLE_KEYS = new Set(['headingDeg', 'rotationDeg']);

function compareTrajectory(label, path, project, exp) {
  const traj = generateTrajectory(path, project);
  near(traj.totalTimeS, exp.totalTimeS, `${label} totalTimeS`);
  near(traj.lengthIn, exp.lengthIn, `${label} lengthIn`);
  assert.equal(traj.states.length, exp.sampleCount, `${label} sample count`);
  assert.equal(exp.states.length, exp.sampleCount, `${label} expected states`);
  traj.states.forEach((s, k) => {
    STATE_KEYS.forEach((key, i) => {
      (ANGLE_KEYS.has(key) ? nearDeg : near)(s[key], exp.states[k][i], `${label} state ${k} ${key}`);
    });
  });
  // sampleAt every 0.1 s (and at T): [timeS, x, y, rotationDeg, velIn]
  const times = atTimes(exp.totalTimeS);
  assert.equal(times.length, exp.at.length, `${label} at count`);
  exp.at.forEach((row, j) => {
    near(times[j], row[0], `${label} at ${j} time`);
    const s = sampleAt(traj, times[j]);
    near(s.timeS, row[0], `${label} at ${j} timeS`);
    near(s.x, row[1], `${label} at ${j} x`);
    near(s.y, row[2], `${label} at ${j} y`);
    nearDeg(s.rotationDeg, row[3], `${label} at ${j} rotationDeg`);
    near(s.velIn, row[4], `${label} at ${j} velIn`);
  });
  // markers: [name, timeAtT(t)]
  assert.equal(path.eventMarkers.length, exp.markers.length, `${label} marker count`);
  path.eventMarkers.forEach((m, i) => {
    assert.equal(m.name, exp.markers[i][0], `${label} marker ${i} name`);
    near(timeAtT(traj, m.t), exp.markers[i][1], `${label} marker ${m.name} time`);
  });
}

/** Both alliances, the drawn one first (Java KineticCollision.checkPath, TS derived.pathIssues). */
function checkPath(path, project) {
  const drawn = project.defaultAlliance;
  const other = drawn === 'red' ? 'blue' : 'red';
  const out = checkTrajectory(generateTrajectory(path, project), path.name, project, drawn);
  if (project.allianceFlip !== 'none') out.push(...checkTrajectory(generateTrajectory(flipPath(path, project), project), path.name, project, other));
  return out;
}

// ------------------------------------------------------------------------------------------------ folders

test('fixtures: the app copy is byte-identical to robot/test/fixtures/auto', (t) => {
  if (!existsSync(ROBOT_DIR)) {
    t.skip('robot fixtures not present');
    return;
  }
  const list = (root) => {
    const out = [];
    const walk = (rel) => {
      for (const n of readdirSync(join(root, rel)).sort()) {
        const r = rel ? `${rel}/${n}` : n;
        if (statSync(join(root, r)).isDirectory()) walk(r);
        else out.push(r);
      }
    };
    walk('');
    return out;
  };
  const a = list(DIR);
  const b = list(ROBOT_DIR);
  assert.deepEqual(a, b, 'file lists differ');
  for (const f of a) assert.ok(readFileSync(join(DIR, f)).equals(readFileSync(join(ROBOT_DIR, f))), `${f} differs`);
});

test('fixtures: the project parses with the fixture keep-outs', () => {
  const p = loadProject();
  assert.equal(p.frame, 'pedro');
  assert.equal(p.fieldSizeIn, 141.348);
  assert.deepEqual(p.keepOut.map((k) => k.id), ['hive', 'post', 'ramp', 'blue-half']);
});

// ------------------------------------------------------------------------------------------------ trajectories

for (const name of PATHS) {
  test(`fixtures: ${name} trajectory matches Java`, () => {
    const project = loadProject();
    const exp = readExpected(`${name}.traj.json`);
    assert.equal(exp.fixture, name);
    assert.equal(exp.alliance, project.defaultAlliance);
    compareTrajectory(name, loadPath(name), project, exp);
  });
}

for (const flip of FLIPS) {
  test(`fixtures: s-curve flipped with ${flip} for blue matches Java`, () => {
    const project = { ...loadProject(), allianceFlip: flip };
    const exp = readExpected(`s-curve.${flip}.traj.json`);
    assert.equal(exp.flip, flip);
    assert.equal(exp.alliance, 'blue');
    compareTrajectory(`s-curve.${flip}`, flipPath(loadPath('s-curve'), project), project, exp);
  });
}

// ------------------------------------------------------------------------------------------------ collisions

for (const name of ISSUES) {
  test(`fixtures: ${name} collision issues and stretches match Java`, () => {
    const project = loadProject();
    const exp = readExpected(`${name}.issues.json`).issues;
    const got = checkPath(loadPath(name), project);
    assert.deepEqual(
      got.map((i) => `${i.alliance}/${i.obstacleId}`),
      exp.map((i) => `${i.alliance}/${i.obstacleId}`),
      `${name} issue list`,
    );
    got.forEach((g, i) => {
      const e = exp[i];
      const l = `${name} issue ${i} (${e.alliance} ${e.obstacleId})`;
      assert.equal(g.pathName, e.pathName, `${l} pathName`);
      assert.equal(g.message, e.message, `${l} message`);
      for (const k of ['t0S', 't1S', 'durationS', 'tStart', 'tEnd']) near(g[k], e[k], `${l} ${k}`);
      near(g.at.x, e.x, `${l} x`);
      near(g.at.y, e.y, `${l} y`);
    });
    // highlighted stretches, per alliance and merged
    for (const alliance of [null, 'red', 'blue']) {
      const a = collisionStretches(got, alliance);
      const b = collisionStretches(exp.map((e) => ({ ...e, obstacleName: '', at: { x: e.x, y: e.y } })), alliance);
      assert.equal(a.length, b.length, `${name} stretches (${alliance ?? 'all'})`);
      a.forEach((s, i) => {
        near(s.tStart, b[i].tStart, `${name} stretch ${i} tStart`);
        near(s.tEnd, b[i].tEnd, `${name} stretch ${i} tEnd`);
        assert.deepEqual(s.obstacleIds, b[i].obstacleIds, `${name} stretch ${i} obstacles`);
      });
    }
  });
}

// Edge vectors that both languages pin in their own tests (KineticCollisionTest, KineticTrajectoryTest,
// KineticPathfinderTest) with the same expected values.
test('fixtures: shared edge cases (touching segments, validation and pathfinding messages)', () => {
  // a lies exactly on cd but the endpoint distance rounds to 8.9e-16: touching is exactly 0 (design 2.14)
  assert.equal(segSegDist({ x: 4.97, y: 6.67 }, { x: 2.97, y: 9.67 }, { x: 1.4, y: 4 }, { x: 13.3, y: 12.9 }), 0);
  const project = loadProject();
  const path = loadPath('straight');
  const err = (p, pr = project) => tryGenerateTrajectory(p, pr).error;
  assert.equal(err({ ...path, waypoints: path.waypoints.slice(0, 1) }), 'A path needs at least two waypoints');
  assert.equal(err({ ...path, waypoints: [path.waypoints[0], { ...path.waypoints[1], anchor: { x: NaN, y: 1 } }] }), 'Waypoint 2 has an invalid position');
  const tiny = [{ anchor: { x: 24, y: 24 }, prevControl: null, nextControl: null }, { anchor: { x: 24.05, y: 24 }, prevControl: null, nextControl: null }];
  assert.equal(err({ ...path, waypoints: tiny }), 'Path is too short to drive');
  assert.equal(err(path, { ...project, robot: { ...project.robot, maxWheelSpeedIn: 0 } }), "The robot's max wheel speed must be a positive number");
  assert.equal(err(path, { ...project, robot: { ...project.robot, trackWidthIn: 0, wheelbaseIn: 0 } }), "The robot's wheel spacing must be a positive number");
  assert.equal(err(path, { ...project, defaultConstraints: { ...project.defaultConstraints, maxAngAccDeg: 0 } }), 'Path constraints need positive limits');
  assert.equal(
    err({ ...path, constraintZones: [{ name: 'Slow', minT: 0, maxT: 1, constraints: { ...project.defaultConstraints, maxVelIn: -1 } }] }),
    'Constraint “Slow” needs positive limits',
  );
  const pf = (start, goal) => findPath({ start, goal, project, alliance: 'red', autoPeriod: true }).error;
  assert.equal(pf({ x: 20, y: 70, rotationDeg: 0 }, { x: 20.05, y: 70, rotationDeg: 0 }), 'The start and goal are too close together');
  assert.equal(pf({ x: NaN, y: 70, rotationDeg: 0 }, { x: 125, y: 70, rotationDeg: 0 }), 'The start or the goal is not a number');
  assert.equal(pf({ x: 20, y: 70, rotationDeg: 0 }, { x: 125, y: 70, rotationDeg: Infinity }), 'The start or the goal is not a number');
});

// ------------------------------------------------------------------------------------------------ pathfinding

for (const name of PATHFIND) {
  test(`fixtures: ${name} route matches Java`, () => {
    const project = loadProject();
    const input = JSON.parse(readText(`${name}.json`));
    const exp = readExpected(`${name}.json`);
    assert.deepEqual(exp.input, input);
    const r = findPath({ start: input.start, goal: input.goal, project, alliance: input.alliance, autoPeriod: !!input.autoPeriod });
    assert.equal(r.error, exp.result.error, `${name} error`);
    assert.equal(r.warning, exp.result.warning, `${name} warning`);
    assert.equal(r.waypoints.length, exp.result.waypoints.length, `${name} waypoint count`);
    const pt = (a, b, what) => {
      if (b === null) return assert.equal(a, null, `${what} is null`);
      assert.ok(a, `${what} missing`);
      near(a.x, b.x, `${what}.x`);
      near(a.y, b.y, `${what}.y`);
    };
    r.waypoints.forEach((w, k) => {
      const e = exp.result.waypoints[k];
      pt(w.anchor, e.anchor, `${name} waypoint ${k} anchor`);
      pt(w.prevControl, e.prevControl, `${name} waypoint ${k} prevControl`);
      pt(w.nextControl, e.nextControl, `${name} waypoint ${k} nextControl`);
    });
    if (!exp.result.error) {
      const len = (wps) => samplePath({ ...loadPath('straight'), waypoints: wps, frame: project.frame }).lengthIn;
      near(len(r.waypoints), len(exp.result.waypoints), `${name} path length`);
    }
  });
}
