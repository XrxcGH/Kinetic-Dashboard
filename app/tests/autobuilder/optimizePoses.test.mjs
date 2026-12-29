// The path optimizer and the poses that paths share: which ends move together, how far, how the robot turns, and what
// else changes with them.  The budget is a number of timed routes, never a time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, newAuto, newPath } from '../../src/autobuilder/model.ts';
import { checkTrajectory } from '../../src/autobuilder/math/collision.ts';
import { convertPoint, convertRotation } from '../../src/autobuilder/math/frames.ts';
import { buildTimeline } from '../../src/autobuilder/math/timeline.ts';
import { generateTrajectory, shortestDeltaDeg } from '../../src/autobuilder/math/trajectory.ts';
import { optimize } from '../../src/autobuilder/optimize/optimize.ts';
import { poseGroups } from '../../src/autobuilder/optimize/poses.ts';

const project = { ...defaultProject(), linkedWaypoints: { Shoot: { x: 60, y: 60 } } };
const ALL = { curves: true, waypoints: true, turnTiming: true, heldStretches: false, extraRoomIn: 0 };

/** A path from a to b ([x, y, rotation, linked name]) with handles along the way. */
function leg(name, a, b, over = {}) {
  const dx = (b[0] - a[0]) / 3;
  const dy = (b[1] - a[1]) / 3;
  const link = (n) => (n ? { linkedName: n } : {});
  return {
    ...newPath(name, project),
    waypoints: [
      { anchor: { x: a[0], y: a[1] }, prevControl: null, nextControl: { x: a[0] + dx, y: a[1] + dy }, ...link(a[3]) },
      { anchor: { x: b[0], y: b[1] }, prevControl: { x: b[0] - dx, y: b[1] - dy }, nextControl: null, ...link(b[3]) },
    ],
    idealStartingState: { velocityIn: 0, rotationDeg: a[2] },
    goalEndState: { velocityIn: 0, rotationDeg: b[2] },
    ...over,
  };
}
const drives = (name, ...names) => ({ ...newAuto(name), command: { type: 'sequential', children: names.map((n) => (typeof n === 'string' ? { type: 'path', path: n } : n)) } });
const files = (paths, autos, p = project) => ({
  project: p,
  paths: Object.fromEntries(paths.map((x) => [x.name, x])),
  autos: Object.fromEntries(autos.map((x) => [x.name, x])),
});
const request = (f, target, poses, over = {}) => ({ ...f, target, options: ALL, poses, budgetMs: 1e9, ...over });
const allow = (poseId, radiusIn, heading = { kind: 'keep' }) => ({ poseId, radiusIn, heading });

const A = leg('A', [20, 20, 0], [60, 60, 45, 'Shoot']);
const B = leg('B', [60, 60, 45, 'Shoot'], [20, 110, 90]);
const C = leg('C', [20, 110, 90], [60, 60, 45, 'Shoot']);
const TWO = files([A, B, C], [drives('Left', 'A', 'B', 'C'), drives('Short', 'A')]);

test('ends with one linked name, and ends that meet in an auto, are one pose', () => {
  const groups = poseGroups(TWO);
  const shoot = groups.find((g) => g.id === 'linked:Shoot');
  assert.equal(shoot.label, 'Shoot');
  assert.deepEqual(shoot.at, { x: 60, y: 60, rotationDeg: 45 });
  assert.deepEqual(shoot.members.map((m) => `${m.path} ${m.end}`).sort(), ['A end', 'B start', 'C end']);
  assert.deepEqual([shoot.paths.toSorted(), shoot.autos, shoot.fixedReason], [['A', 'B', 'C'], ['Left', 'Short'], null]);
  const pickup = groups.find((g) => g.label === 'End of B, start of C');
  assert.deepEqual(pickup.members.length, 2);
  assert.ok(groups.some((g) => g.label === 'Start of A' && g.members.length === 1));
  assert.deepEqual(poseGroups(TWO), groups, 'stable');
  // any auto joins two ends, not only the target
  const plain = files([leg('P', [20, 20, 0], [60, 60, 45]), leg('Q', [60.3, 60, 45.5], [20, 110, 90])], [drives('Other', 'P', 'Q')]);
  assert.equal(poseGroups(plain).length, 3);
});

test('the starting pose joins its first path’s start, and a gap between two drives keeps both ends', () => {
  const start = { ...drives('Left', 'A'), startingPose: { x: 20, y: 20.2, rotationDeg: 0.5 } };
  const g = poseGroups(files([A], [start])).find((x) => x.label === 'Start of A');
  assert.equal(g.fixedReason, null);
  const off = poseGroups(files([A], [{ ...start, startingPose: { x: 24, y: 20, rotationDeg: 0 } }])).find((x) => x.label === 'Start of A');
  assert.match(off.fixedReason, /starting pose/);
  const far = files([leg('P', [20, 20, 0], [60, 60, 45]), leg('Q', [63, 60, 45], [20, 110, 90])], [drives('Gap', 'P', 'Q')]);
  assert.match(poseGroups(far).find((x) => x.label === 'End of P').fixedReason, /does not start exactly/);
});

test('a pose on a locked waypoint, a held stretch, or an imported path cannot move, with the reason', () => {
  const why = (paths, options) => poseGroups({ ...files(paths, []), options }).find((g) => g.id === 'linked:Shoot').fixedReason;
  const locked = { ...B, waypoints: B.waypoints.map((w, i) => (i ? w : { ...w, locked: true })) };
  assert.match(why([A, locked]), /Waypoint 1 of “B” is locked/);
  assert.match(why([A, { ...B, source: { tool: 'choreo', file: 'b.traj', sampled: true } }]), /imported/);
  const intake = { ...B, eventMarkers: [{ name: 'intake', t: 0, endT: 0.6, command: null }] };
  assert.match(why([A, intake]), /running command “intake”/);
  assert.equal(why([A, intake], { heldStretches: true }), null);
  assert.match(why([A, { ...B, constraintZones: [{ name: 'Slow', minT: 0, maxT: 0.5, constraints: project.defaultConstraints }] }], { heldStretches: true }), /constraint zone “Slow”/);
});

test('poses stay unless the person lets them move (R4, R8)', () => {
  const r = optimize(request(TWO, { kind: 'auto', name: 'Left' }, []), { maxEvals: 600 });
  assert.equal(r.poses.length, 0);
  assert.equal(r.project, null);
  for (const c of r.paths) for (const i of [0, 1]) assert.deepEqual(c.path.waypoints[i].anchor, TWO.paths[c.name].waypoints[i].anchor);
  const fixed = files([A, { ...B, waypoints: B.waypoints.map((w, i) => (i ? w : { ...w, locked: true })) }], [drives('Left', 'A', 'B')]);
  const kept = optimize(request(fixed, { kind: 'auto', name: 'Left' }, [allow('linked:Shoot', 12)]), { maxEvals: 300 });
  assert.equal(kept.poses.length, 0);
  assert.ok(kept.notes.some((n) => /stayed in place.*locked/.test(n)));
});

/** Every member of the moved pose is at one place, and the timeline is the faster one that was promised. */
function checkMoved(r, f, name, radius) {
  assert.equal(r.status, 'faster', r.message);
  const pose = r.poses.find((p) => p.id === 'linked:Shoot');
  assert.ok(pose, 'the pose moved');
  assert.ok(Math.hypot(pose.to.x - pose.from.x, pose.to.y - pose.from.y) <= radius + 1e-9);
  const now = { ...f.paths };
  for (const c of r.paths) now[c.name] = c.path;
  const p = r.project ?? f.project;
  assert.deepEqual(p.linkedWaypoints.Shoot, { x: pose.to.x, y: pose.to.y });
  for (const [n, path] of Object.entries(now)) {
    path.waypoints.forEach((w, i) => {
      if (w.linkedName !== 'Shoot') return;
      const at = convertPoint(path.frame, p.frame, p.fieldSizeIn, w.anchor.x, w.anchor.y);
      assert.ok(Math.hypot(at.x - pose.to.x, at.y - pose.to.y) < 0.002, `${n} is left behind`);
      const state = i ? path.goalEndState : path.idealStartingState;
      assert.ok(Math.abs(shortestDeltaDeg(convertRotation(path.frame, p.frame, state.rotationDeg), pose.to.rotationDeg)) < 0.002, `${n} faces another way`);
    });
  }
  for (const t of r.autoTimes) {
    const total = (paths, pr, auto) => buildTimeline(auto, (n) => generateTrajectory(paths[n], pr), pr).totalS;
    assert.ok(Math.abs(t.before - total(f.paths, f.project, f.autos[t.name])) < 1e-9);
    assert.ok(Math.abs(t.after - total(now, p, r.autos[t.name] ?? f.autos[t.name])) < 1e-9);
  }
  assert.ok(r.autoTimes[0].name === name && r.autoTimes[0].after <= r.autoTimes[0].before - 0.02);
  return { pose, now };
}

test('a pose moves with all its paths, its linked waypoint, and the other autos (R8)', () => {
  const r = optimize(request(TWO, { kind: 'auto', name: 'Left' }, [allow('linked:Shoot', 6)]), { maxEvals: 2500 });
  const { pose } = checkMoved(r, TWO, 'Left', 6);
  assert.equal(pose.to.rotationDeg, 45);
  assert.deepEqual(r.autoTimes.map((t) => t.name), ['Left', 'Short']);
  assert.ok(!r.notes.some((n) => n.includes('before the match')), 'no start moved');
});

test('an auto without a starting pose of its own still says where its first path now starts', () => {
  const start = poseGroups(TWO).find((g) => g.label === 'Start of A');
  const r = optimize(request(TWO, { kind: 'path', name: 'A' }, [allow(start.id, 5)]), { maxEvals: 1500 });
  assert.ok(r.notes.some((n) => /^“Left” and “Short” now start at \(/.test(n)), r.notes.join('\n'));
});

test('the robot keeps aiming at a point, or turns no more than allowed (R8)', () => {
  const goal = { x: 130, y: 130 };
  const aim = optimize(request(TWO, { kind: 'auto', name: 'Left' }, [allow('linked:Shoot', 10, { kind: 'aim', ...goal })]), { maxEvals: 2000 });
  const { pose } = checkMoved(aim, TWO, 'Left', 10);
  const off = (p) => shortestDeltaDeg(p.rotationDeg, (Math.atan2(goal.y - p.y, goal.x - p.x) * 180) / Math.PI);
  assert.ok(Math.abs(off(pose.from) - off(pose.to)) < 0.01, `${off(pose.from)} -> ${off(pose.to)}`);
  const turn = optimize(request(TWO, { kind: 'auto', name: 'Left' }, [allow('linked:Shoot', 0, { kind: 'turn', maxDeg: 20 })]), { maxEvals: 2000 });
  if (turn.poses.length) {
    const { from, to } = turn.poses[0];
    assert.deepEqual([from.x, from.y], [to.x, to.y]);
    assert.ok(Math.abs(shortestDeltaDeg(from.rotationDeg, to.rotationDeg)) <= 20);
  }
});

test('one path moves its end, and the others at that pose only move along (R8, R9)', () => {
  const r = optimize(request(TWO, { kind: 'path', name: 'A' }, [allow('linked:Shoot', 5)]), { maxEvals: 1500 });
  checkMoved(r, TWO, 'Left', 5);
  assert.equal(r.paths[0].name, 'A');
  for (const n of ['B', 'C']) {
    const q = r.paths.find((c) => c.name === n).path;
    const j = n === 'B' ? 0 : 1;
    assert.deepEqual(q.waypoints[1 - j], TWO.paths[n].waypoints[1 - j], 'the far end stays');
  }
  const gain = r.paths.reduce((s, c) => s + c.before - c.after, 0);
  assert.ok(gain > 0.02, 'A does not win what B and C lose');
});

test('another path that a moved pose would push into an area holds it back (R9)', () => {
  // A comes from the right, so the pose would like to go right; B then drives up past an area 3 in beside it
  const near = { ...project, allianceFlip: 'none', keepOut: [{ id: 'k', name: 'Box', shape: { type: 'rect', cx: 82.5, cy: 95, w: 20, h: 20, rotationDeg: 0 }, marginIn: 0.5, alliance: 'both', autoOnly: false, enabled: true }] };
  const paths = [leg('A', [120, 60, 0], [60, 60, 0, 'Shoot']), leg('B', [60, 60, 0, 'Shoot'], [60, 120, 0])];
  const move = (p) => {
    const f = files(paths, [drives('Left', 'A', 'B')], p);
    const r = optimize(request(f, { kind: 'path', name: 'A' }, [allow('linked:Shoot', 20)]), { maxEvals: 1500 });
    return { r, x: checkMoved(r, f, 'Left', 20).pose.to.x };
  };
  const held = move(near);
  assert.ok(move({ ...near, keepOut: [] }).x > held.x + 2);
  for (const c of held.r.paths) assert.deepEqual(checkTrajectory(generateTrajectory(c.path, near), c.name, near, 'red'), []);
});

test('the starting pose and a pathfind step’s goal and heading move along (R8)', () => {
  const back = { type: 'pathfind', waypoint: 'Shoot', rotationDeg: 45 };
  const auto = { ...drives('Left', 'A', 'B', back, 'D'), startingPose: { x: 20, y: 20, rotationDeg: 0 } };
  const D = leg('D', [60, 60, 45], [20, 60, 0]);
  const f = files([A, B, D], [auto]);
  const groups = poseGroups(f);
  assert.ok(groups.find((g) => g.id === 'linked:Shoot').members.some((m) => m.path === 'D' && m.end === 'start'), 'D starts where the step ends');
  const start = groups.find((g) => g.label === 'Start of A');
  const r = optimize(request(f, { kind: 'auto', name: 'Left' }, [allow(start.id, 4), allow('linked:Shoot', 4, { kind: 'aim', x: 130, y: 130 })]), { maxEvals: 2500 });
  assert.equal(r.status, 'faster', r.message);
  const now = r.autos.Left;
  const shoot = r.poses.find((p) => p.id === 'linked:Shoot').to;
  const at = r.poses.find((p) => p.id === start.id).to;
  assert.deepEqual([now.startingPose.x, now.startingPose.y], [at.x, at.y]);
  assert.deepEqual(r.poses.map((p) => p.id), [start.id, 'linked:Shoot'], 'in driving order');
  const said = r.notes.filter((n) => n.includes('Put the robot there before the match'));
  assert.equal(said.length, 1);
  assert.ok(said[0].startsWith(`“Left” now starts at (${at.x.toFixed(1)}, ${at.y.toFixed(1)}) facing 0.0° on the red alliance`), said[0]);
  const a = r.paths.find((c) => c.name === 'A').path;
  assert.deepEqual(a.waypoints[0].anchor, { x: at.x, y: at.y });
  assert.ok(Math.abs(now.command.children[2].rotationDeg - shoot.rotationDeg) < 0.002);
  const d = r.paths.find((c) => c.name === 'D').path;
  assert.deepEqual(d.waypoints[0].anchor, { x: shoot.x, y: shoot.y });
});

test('files in the FTC frame move the same way', () => {
  const p = { ...project, frame: 'ftc', linkedWaypoints: { Shoot: { x: 10, y: -10 } } };
  const paths = [leg('A', [50, -50, 0], [10, -10, 45, 'Shoot']), leg('B', [10, -10, 45, 'Shoot'], [-40, -50, 90])].map((x) => ({ ...x, frame: 'ftc' }));
  const f = files(paths, [drives('Left', 'A', 'B')], p);
  checkMoved(optimize(request(f, { kind: 'auto', name: 'Left' }, [allow('linked:Shoot', 6)]), { maxEvals: 1500 }), f, 'Left', 6);
});