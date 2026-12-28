// The Auto Builder's Pathfind to step (KCommandNode type 'pathfind'): parsing and saving, validation, the timeline's
// preview (a nominal drive to the linked waypoint, flipped for the alliance) and its route step, and the live leg the
// field views draw from the robot's Kinetic/Auto/Pathfind/* topics (field/pathfindLive.ts).  The project and autos
// match robot/test/com/kinetic/auto/KineticPathfindStepTest.java.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalAuto } from '../../src/autobuilder/modelSerialize.ts';
import { parseAutoText, parseCommand, parseProjectText } from '../../src/autobuilder/modelParse.ts';
import { buildTimeline, linkedGoal, poseAtTime, routePlanFor, validateCommandTree, validateMarkers } from '../../src/autobuilder/math/timeline.ts';
import { flipPose } from '../../src/autobuilder/math/frames.ts';
import { wrapDeg } from '../../src/autobuilder/math/trajectory.ts';
import { autoPathNames } from '../../src/autobuilder/ioCore.ts';
import { nodeLabel } from '../../src/autobuilder/panels/logic.ts';
import {
  PATHFIND_TOPICS, pathfindGoalLabel, pathfindText, plannedPath, readPathfindLive, trailSince,
} from '../../src/field/pathfindLive.ts';

const ok = (r) => {
  assert.equal(r.ok, true, r.ok ? '' : r.error);
  return r.value;
};

const box = (id, cx, cy, w, h) => ({
  id, name: id, shape: { type: 'rect', cx, cy, w, h, rotationDeg: 0 }, marginIn: 1, alliance: 'both', autoOnly: false, enabled: true,
});

/** A pedro project flipped by mirrorX, the linked waypoint "Goal", and the given no-go areas. */
function project(keepOut = []) {
  return ok(
    parseProjectText(
      JSON.stringify({
        version: 1, frame: 'pedro', fieldSizeIn: 141.348, allianceFlip: 'mirrorX', defaultAlliance: 'red', collisionMode: 'warn',
        linkedWaypoints: { Goal: { x: 100, y: 70 } }, keepOut,
      }),
    ),
  );
}
const WALL = box('wall', 70, 70, 12, 60);
const START = { x: 40, y: 70, rotationDeg: 0 };
const step = (waypoint, rotationDeg = 90) => ({ type: 'pathfind', waypoint, rotationDeg });
const auto = (children, startingPose = START) => ({ version: 1, name: 'Go', startingPose, resetPose: true, command: { type: 'sequential', children } });
const timeline = (a, p, alliance = 'red') => buildTimeline(a, () => null, p, alliance);
const insideWall = (x, y) => x > 64 && x < 76 && y > 40 && y < 100;

// ---------------------------------------------------------------------------------------------- the node

test('the pathfind node parses, saves in key order, and counts as driving', () => {
  assert.deepEqual(parseCommand(step('Goal', 90), 'command'), { type: 'pathfind', waypoint: 'Goal', rotationDeg: 90 });
  assert.deepEqual(parseCommand({ type: 'pathfind' }, 'command'), { type: 'pathfind', waypoint: '', rotationDeg: 0 });
  const a = ok(parseAutoText(JSON.stringify(auto([step('Goal', 45)]))));
  const saved = canonicalAuto(a).command.children[0];
  assert.deepEqual(Object.keys(saved), ['type', 'waypoint', 'rotationDeg']);
  assert.deepEqual(autoPathNames(a.command), []);
  assert.equal(nodeLabel(step('Goal')), 'Pathfind to “Goal”');
  assert.equal(nodeLabel(step('')), 'Pathfind (no waypoint)');
});

test('validation: a chosen, existing waypoint; never with a path at the same time; never in a marker', () => {
  const known = new Set(['Goal']);
  const issues = (children, wps = known) => validateCommandTree({ type: 'sequential', children }, new Set(['A']), null, wps).map((i) => i.message);
  assert.deepEqual(issues([step('Goal')]), []);
  assert.deepEqual(issues([step('Nope')]), ['Waypoint “Nope” does not exist']);
  assert.deepEqual(issues([step('')]), ['Choose a waypoint for this step']);
  // without the project's names the existence check is skipped
  assert.deepEqual(issues([step('Nope')], null), []);
  assert.deepEqual(issues([{ type: 'parallel', children: [step('Goal'), { type: 'path', path: 'A' }] }]), ['Two paths cannot run at the same time']);
  const path = { eventMarkers: [{ name: 'm', t: 0.5, command: { type: 'sequential', children: [step('Goal')] } }] };
  assert.deepEqual(validateMarkers(path, null).map((i) => i.message), ['Marker “m” cannot drive a path']);
});

// ---------------------------------------------------------------------------------------------- the preview

test('preview: a nominal drive around the wall that ends at the waypoint', () => {
  const p = project([WALL]);
  const a = auto([step('Goal', 90)]);
  const tl = timeline(a, p);
  assert.deepEqual(tl.issues, []);
  assert.equal(tl.items.length, 1);
  const it = tl.items[0];
  assert.equal(it.type, 'pathfind');
  assert.equal(it.label, 'Pathfind to Goal');
  assert.ok(it.t1 > it.t0 + 1, `${it.t0}..${it.t1}`);
  assert.equal(tl.totalS, it.t1);
  assert.equal(tl.drives.length, 1);
  assert.equal(tl.drives[0].pathfind, 'Goal');
  const end = poseAtTime(tl, tl.totalS);
  assert.ok(Math.abs(end.x - 100) < 1e-6 && Math.abs(end.y - 70) < 1e-6, `${end.x}, ${end.y}`);
  assert.ok(Math.abs(wrapDeg(end.rotationDeg - 90)) < 1e-6, String(end.rotationDeg));

  const plan = routePlanFor(tl, a, p, 'red', 'pedro');
  assert.deepEqual(plan.steps.map((s) => s.kind), ['start', 'drive', 'end']);
  const drive = plan.steps[1];
  assert.equal(drive.label, 'Pathfind to Goal');
  assert.equal(drive.nominal, true);
  assert.equal(drive.pose, undefined);
  assert.ok(drive.path.length >= 8);
  let around = false;
  for (let i = 0; i + 1 < drive.path.length; i += 2) {
    assert.equal(insideWall(drive.path[i], drive.path[i + 1]), false, `inside the wall at ${drive.path[i]}, ${drive.path[i + 1]}`);
    if (Math.abs(drive.path[i + 1] - 70) > 20) around = true;
  }
  assert.equal(around, true);
});

test('preview: the goal is flipped for the other alliance, like the paths', () => {
  const p = project();
  const want = flipPose(p.allianceFlip, p.frame, p.fieldSizeIn, { x: 100, y: 70, rotationDeg: 90 });
  assert.deepEqual(linkedGoal(p, 'Goal', 90, 'blue'), want);
  assert.deepEqual(linkedGoal(p, 'Goal', 90, 'red'), { x: 100, y: 70, rotationDeg: 90 });
  assert.equal(linkedGoal(p, 'Nope', 90, 'red'), null);
  const tl = timeline(auto([step('Goal', 90)]), p, 'blue');
  const end = poseAtTime(tl, tl.totalS);
  assert.ok(Math.abs(end.x - want.x) < 1e-6 && Math.abs(end.y - want.y) < 1e-6, `${end.x}, ${end.y}`);
});

test('preview: no start means no preview (a warning, 0 s, the goal as the step pose)', () => {
  const p = project();
  const a = auto([step('Goal', 45)], null);
  const tl = timeline(a, p);
  assert.deepEqual(tl.issues.map((i) => [i.level, i.message]), [['warning', 'Pathfind to Goal has no preview: set a starting pose or drive a path before it']]);
  assert.equal(tl.totalS, 0);
  const plan = routePlanFor(tl, a, p, 'red', 'pedro');
  assert.equal(plan.steps.length, 1);
  assert.equal(plan.steps[0].kind, 'drive');
  assert.equal(plan.steps[0].nominal, true);
  assert.deepEqual(plan.steps[0].pose.slice(0, 2), [100, 70]);
  assert.ok(Math.abs(plan.steps[0].pose[2] - Math.PI / 4) < 1e-9);
});

test('preview: an unreachable goal is a warning; a goal already reached is silent', () => {
  const trapped = timeline(auto([step('Goal', 0)]), project([box('trap', 100, 70, 40, 40)]));
  assert.deepEqual(trapped.issues.map((i) => i.message), ['Pathfind to Goal: No free space near the goal']);
  assert.equal(trapped.totalS, 0);
  const there = timeline(auto([step('Goal', 0)], { x: 100, y: 70, rotationDeg: 0 }), project());
  assert.deepEqual(there.issues, []);
  assert.equal(there.totalS, 0);
});

// ---------------------------------------------------------------------------------------------- the live leg

const S = 144;
const robot = (values, topics = {}) => ({ values, topics });

test('the live leg: shown while running and after a failure, hidden otherwise', () => {
  assert.equal(readPathfindLive(robot({}), S), null);
  for (const status of ['finished', 'interrupted', 'idle']) assert.equal(readPathfindLive(robot({ [PATHFIND_TOPICS.status]: status }), S), null);
  const live = readPathfindLive(
    robot({ [PATHFIND_TOPICS.status]: 'running', [PATHFIND_TOPICS.goal]: [100, 70, Math.PI / 2], [PATHFIND_TOPICS.name]: 'Launch spot', [PATHFIND_TOPICS.error]: '' }),
    S,
  );
  assert.equal(live.status, 'running');
  assert.deepEqual(live.goal, { x: 100, y: 70, h: Math.PI / 2 });
  assert.equal(live.frame, 'pedro');
  assert.equal(pathfindText(live), 'Pathfinding to Launch spot');
  assert.equal(pathfindGoalLabel(live), 'Launch spot');

  const code = readPathfindLive(robot({ [PATHFIND_TOPICS.status]: 'running', [PATHFIND_TOPICS.goal]: [60, 84.25, 0] }), S);
  assert.equal(pathfindText(code), 'Pathfinding to (60.0, 84.3)');
  assert.equal(pathfindGoalLabel(code), 'Goal');

  const failed = readPathfindLive(robot({ [PATHFIND_TOPICS.status]: 'failed', [PATHFIND_TOPICS.goal]: [], [PATHFIND_TOPICS.error]: 'No route around the no-go areas', [PATHFIND_TOPICS.name]: 'Spot' }), S);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.goal, null);
  assert.equal(pathfindText(failed), 'Pathfinding failed: No route around the no-go areas');
  assert.equal(pathfindGoalLabel(failed), 'Spot: no route');
});

test('the live leg in the FTC frame: the goal, the planned path, and the trail come to pedro', () => {
  const ftc = { meta: { frame: 'ftc' } };
  const st = robot(
    { [PATHFIND_TOPICS.status]: 'running', [PATHFIND_TOPICS.goal]: [0, 0, 0], 'Field/AutoTrajectory': [0, 0, 10, 0] },
    { 'Field/AutoTrajectory': { name: 'Field/AutoTrajectory', type: 'double[]', writable: false, kind: 'path', ...ftc } },
  );
  const live = readPathfindLive(st, S);
  assert.equal(live.frame, 'ftc');
  // FTC (0, 0) is the field center, and FTC heading 0 is pedro heading -90°
  assert.deepEqual(live.goal, { x: 72, y: 72, h: -Math.PI / 2 });
  assert.deepEqual(plannedPath(st, S), [72, 72, 72, 62]);
  assert.deepEqual(plannedPath(robot({ 'Field/AutoTrajectory': [1, 2] }), S), []);
  // the trail: only the points since the leg started
  const pts = [
    { t: 10, x: 0, y: 0 },
    { t: 20, x: 10, y: 0 },
    { t: 30, x: 10, y: 10 },
  ];
  assert.deepEqual(trailSince(pts, 20, 'ftc', S), [72, 62, 82, 62]);
  assert.deepEqual(trailSince(pts, null, 'pedro', S), []);
  assert.deepEqual(trailSince(pts, 0, 'pedro', S), [0, 0, 10, 0, 10, 10]);
});
