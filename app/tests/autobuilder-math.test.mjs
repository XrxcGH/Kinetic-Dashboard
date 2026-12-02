// Auto Builder math: sampling, trajectories, collisions, pathfinding, timelines, route plans, path edits, and the
// editor helpers (AUTO-DESIGN.md section 2).  Own unit tests; the shared Java/TS fixtures are checked separately.
// Run: npm test (node --test; the .ts modules run with type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, newAuto, newPath, physicalLimits } from '../src/autobuilder/model.ts';
import { keepOutsForProject } from '../src/autobuilder/presets.ts';
import { flipPath, fromPedro, rotationFromPedro } from '../src/autobuilder/math/frames.ts';
import {
  ARC_STEPS, distanceAtT, generateTrajectory, pointAtT, sampleAt, samplePath, shortestDeltaDeg, tAtDistance, timeAtDistance, timeAtT,
  trajectoryPolyline, tryGenerateTrajectory, wrapDeg,
} from '../src/autobuilder/math/trajectory.ts';
import {
  activeKeepOuts, checkTrajectory, circlePolyDist, collisionStretches, collisionTimes, footprintCorners, pointInPolygon, polyPolyDist,
  segSegDist,
} from '../src/autobuilder/math/collision.ts';
import { astar, buildGrid, findPath, inflationRadius, isFreeAt, nearestFreeCell, pathFromResult } from '../src/autobuilder/math/pathfind.ts';
import { buildTimeline, namedKind, poseAtTime, routePlanFor, validateCommandTree, validateMarkers } from '../src/autobuilder/math/timeline.ts';
import { deleteWaypoint, insertWaypoint, moveCommand, routeAround, setLinked } from '../src/autobuilder/pathEdit.ts';
import {
  dragShapeHandle, keepOutHandles, nearestOnPolyline, nearestOnSampling, pickHit, pointInShape, snapAngleDeg, snapAroundAnchor, snapPoint,
  tileSeams,
} from '../src/autobuilder/math/editor.ts';

const S = 141.348;
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg} ${a} != ${b}`);
const nearDeg = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(wrapDeg(a - b)) <= tol * Math.max(1, Math.abs(b)), `${msg} ${a} != ${b} (deg)`);

function project(patch = {}) {
  return { ...defaultProject(), ...patch };
}
/** Path through anchors with explicit controls: [[ax, ay, prev|null, next|null], ...]. */
function mkPath(name, wps, patch = {}) {
  const p = newPath(name, defaultProject());
  p.waypoints = wps.map(([x, y, prev, next]) => ({ anchor: { x, y }, prevControl: prev ? { x: prev[0], y: prev[1] } : null, nextControl: next ? { x: next[0], y: next[1] } : null }));
  return { ...p, ...patch };
}
const straight = (patch = {}) => mkPath('straight', [[24, 24, null, [48, 24]], [96, 24, [72, 24], null]], { goalEndState: { velocityIn: 0, rotationDeg: 90 }, ...patch });
const sCurve = () => mkPath('s-curve', [[20, 20, null, [60, 20]], [80, 120, [40, 120], [120, 120]], [120, 60, [100, 20], null]]);
const corner = () => mkPath('corner', [[24, 24, null, null], [72, 24, null, null], [72, 72, null, null]]);

// ------------------------------------------------------------------------------------------------ angles, sampling

test('angles: wrapDeg range (−180, 180] and shortest deltas', () => {
  assert.equal(wrapDeg(180), 180);
  assert.equal(wrapDeg(-180), 180);
  assert.equal(wrapDeg(540), 180);
  assert.equal(wrapDeg(190), -170);
  assert.equal(wrapDeg(-190), 170);
  assert.equal(wrapDeg(0), 0);
  assert.equal(shortestDeltaDeg(170, -170), 20);
  assert.equal(shortestDeltaDeg(-170, 170), -20);
  assert.equal(shortestDeltaDeg(90, -170), 100);
});

test('sampling: straight path length, sample spacing, waypoint t <-> distance', () => {
  const sm = samplePath(straight());
  near(sm.lengthIn, 72, 1e-9);
  assert.equal(sm.samples.length, 145); // K = ceil(72 / 0.5 − 1e-9) = 144, plus the end sample
  assert.equal(sm.tables[0].length, ARC_STEPS + 1);
  assert.deepEqual(sm.waypointSample, [0, 144]);
  for (const s of sm.samples) {
    near(s.headingDeg, 0, 1e-12);
    near(s.curvature, 0, 1e-12);
    near(s.y, 24, 1e-12);
  }
  const last = sm.samples[sm.samples.length - 1];
  assert.equal(last.t, 1);
  assert.equal(last.distIn, sm.lengthIn);
  near(distanceAtT(sm, 0.5), 36, 1e-9);
  near(tAtDistance(sm, 36), 0.5, 1e-9);
  near(distanceAtT(sm, -1), 0);
  near(distanceAtT(sm, 5), 72, 1e-9);
  near(pointAtT(sm, 0.25).x, 42, 1e-9);
  // round trip on a curve
  const c = samplePath(sCurve());
  for (const t of [0, 0.13, 0.5, 1, 1.37, 2]) near(tAtDistance(c, distanceAtT(c, t)), t, 1e-6, `t ${t}`);
  assert.deepEqual(c.waypointSample.length, 3);
  assert.equal(c.samples[c.waypointSample[1]].t, 1);
});

test('sampling: validation messages', () => {
  assert.throws(() => samplePath(mkPath('x', [[1, 1, null, null]])), /at least two waypoints/);
  assert.throws(() => samplePath(mkPath('x', [[1, 1, null, null], [1.05, 1, null, null]])), /too short/);
  assert.throws(() => samplePath(mkPath('x', [[1, 1, null, null], [NaN, 1, null, null]])), /Waypoint 2 has an invalid position/);
  assert.equal(tryGenerateTrajectory(mkPath('x', [[1, 1, null, null], [1, 1, null, null]]), defaultProject()).error, 'Path is too short to drive');
});

test('sampling: corners only where the tangent breaks', () => {
  const sm = samplePath(corner());
  assert.equal(sm.samples[sm.waypointSample[1]].corner, true);
  assert.equal(sm.samples.filter((s) => s.corner).length, 1);
  assert.equal(samplePath(sCurve()).samples.some((s) => s.corner), false);
  // zero-length controls fall back to the chord (straight through: no corner)
  assert.equal(samplePath(mkPath('x', [[0, 0, null, null], [10, 0, null, null], [20, 0, null, null]])).samples.some((s) => s.corner), false);
});

test('sampling: a cusp inside a segment (the curve turns back on itself) is a stop point', () => {
  // collinear controls past the other anchor: the curvature reads 0, the travel heading flips by 180
  const cusp = mkPath('cusp', [[20, 20, null, [100, 20]], [60, 20, [-20, 20], null]]);
  const sm = samplePath(cusp);
  const stops = sm.samples.filter((s) => s.corner);
  assert.equal(stops.length, 2);
  const t = generateTrajectory(cusp, project());
  for (const s of stops) {
    const k = sm.samples.indexOf(s);
    assert.equal(t.states[k].velIn, 0);
    nearDeg(Math.abs(shortestDeltaDeg(sm.samples[k - 1].headingDeg, s.headingDeg)), 180, 1e-9, 'flip');
  }
  // a gentle but tight smooth curve keeps moving
  assert.equal(samplePath(sCurve()).samples.some((s) => s.corner), false);
});

// ------------------------------------------------------------------------------------------------ trajectories

test('trajectory: trapezoid on a straight path (exact times)', () => {
  const p = project();
  const tr = generateTrajectory(straight({ goalEndState: { velocityIn: 0, rotationDeg: 0 } }), p);
  near(tr.totalTimeS, 2.8, 1e-9); // 1 s up to 40 in/s over 20 in, 32 in cruise, 1 s down
  near(tr.lengthIn, 72, 1e-9);
  assert.equal(tr.states[0].velIn, 0);
  assert.equal(tr.states.at(-1).velIn, 0);
  near(Math.max(...tr.states.map((s) => s.velIn)), 40, 1e-9);
  near(sampleAt(tr, 0.5).x, 29, 1e-9);
  near(sampleAt(tr, 0.5).velIn, 20, 1e-9);
  near(sampleAt(tr, 1.4).x, 60, 1e-9);
  near(sampleAt(tr, 99).x, 96, 1e-12);
  near(sampleAt(tr, -1).x, 24, 1e-12);
  near(timeAtDistance(tr, 5), 0.5, 1e-9);
  near(timeAtDistance(tr, 36), 1.4, 1e-9);
  near(timeAtT(tr, 0.5), 1.4, 1e-9);
  near(timeAtDistance(tr, 72), 2.8, 1e-7); // the design's quadratic inversion loses ~sqrt(eps) where v -> 0
  // accelerations
  near(tr.states[1].accIn, 40, 1e-9);
  near(tr.states.at(-2).accIn, -40, 1e-9);
  // start pose and polyline
  assert.deepEqual(tr.startPose, { x: 24, y: 24, rotationDeg: 0 });
  const poly = trajectoryPolyline(tr, 2);
  assert.equal(poly.length, 2 * 37);
  near(poly[2], 26, 1e-9);
  assert.equal(poly.at(-2), 96);
});

test('trajectory: rotation slope caps speed and acceleration', () => {
  const p = project();
  const tr = generateTrajectory(straight({ goalEndState: { velocityIn: 0, rotationDeg: 90 } }), p);
  near(tr.states.at(-1).rotationDeg, 90, 1e-9);
  near(tr.states[72].rotationDeg, 45, 1e-9);
  // slope 1.25 deg/in -> angVel = 1.25 · v
  const mid = tr.states[72];
  near(mid.angVelDeg, 1.25 * mid.velIn, 1e-9);
  // a steep rotation (180° over 72 in at a low angular limit) caps v at angVel / slope
  const slow = { ...p, defaultConstraints: { ...p.defaultConstraints, maxAngVelDeg: 25 } };
  const t2 = generateTrajectory(straight({ goalEndState: { velocityIn: 0, rotationDeg: 90 } }), slow);
  near(Math.max(...t2.states.map((s) => s.velIn)), 25 / 1.25, 1e-9);
  // the shared wheel speed: v <= vPhys / (1 + slope · DEG · rEff)
  const { velIn, radiusIn } = physicalLimits(p);
  const fast = { ...p, defaultConstraints: { ...p.defaultConstraints, maxVelIn: 500, maxAccIn: 5000, maxAngVelDeg: 1e6, maxAngAccDeg: 1e7 } };
  const t3 = generateTrajectory(straight({ goalEndState: { velocityIn: 0, rotationDeg: 90 } }), fast);
  near(Math.max(...t3.states.map((s) => s.velIn)), velIn / (1 + 1.25 * (Math.PI / 180) * radiusIn), 1e-9);
});

test('trajectory: centripetal limit on curves, corner stop, end velocities', () => {
  const p = project();
  const tr = generateTrajectory(sCurve(), p);
  for (const s of tr.states) assert.ok(s.velIn * s.velIn * Math.abs(s.curvature) <= 40 + 1e-6, `centripetal ${s.velIn} ${s.curvature}`);
  assert.ok(tr.states.some((s) => Math.abs(s.curvature) > 0.01));
  const c = generateTrajectory(corner(), p);
  assert.equal(c.states[c.sampling.waypointSample[1]].velIn, 0);
  const e = generateTrajectory(straight({ idealStartingState: { velocityIn: 20, rotationDeg: 0 }, goalEndState: { velocityIn: 15, rotationDeg: 0 } }), p);
  near(e.states[0].velIn, 20, 1e-12);
  near(e.states.at(-1).velIn, 15, 1e-12);
});

test('trajectory: constraint zones (first in list wins) and a separate deceleration', () => {
  const p = project();
  const zc = (maxVelIn) => ({ ...p.defaultConstraints, maxVelIn });
  const path = mkPath('zones', [[20, 20, null, [40, 20]], [80, 20, [60, 20], [100, 20]], [130, 60, [130, 40], null]], {
    constraintZones: [
      { name: 'A', minT: 0.4, maxT: 1.2, constraints: zc(12) },
      { name: 'B', minT: 1.0, maxT: 1.6, constraints: zc(30) },
    ],
    useDefaultConstraints: false,
    globalConstraints: { ...p.defaultConstraints, maxDecIn: 20 },
  });
  const tr = generateTrajectory(path, p);
  for (const s of tr.states) {
    if (s.t >= 0.4 && s.t <= 1.2) assert.ok(s.velIn <= 12 + 1e-9, `zone A at t ${s.t}: ${s.velIn}`);
    else if (s.t > 1.2 && s.t <= 1.6) assert.ok(s.velIn <= 30 + 1e-9, `zone B at t ${s.t}`);
  }
  assert.ok(tr.states.some((s) => s.t > 1.2 && s.t <= 1.6 && s.velIn > 12 + 1e-6), 'zone B is faster than A');
  for (let k = 0; k + 1 < tr.states.length; k++) {
    const a = tr.states[k];
    const b = tr.states[k + 1];
    const ds = b.distIn - a.distIn;
    if (ds > 1e-9 && b.velIn < a.velIn) {
      // zone limits use their own (default) deceleration
      const lim = a.t >= 0.4 && a.t <= 1.6 ? 40 : 20;
      assert.ok((a.velIn * a.velIn - b.velIn * b.velIn) / (2 * ds) <= lim + 1e-6, `decel at ${a.t}`);
    }
  }
  assert.throws(() => generateTrajectory({ ...path, constraintZones: [{ name: 'Bad', minT: 0, maxT: 1, constraints: zc(0) }] }, p), /Constraint “Bad” needs positive limits/);
});

test('trajectory: rotation targets interpolate by shortest angle (through 180)', () => {
  const p = project();
  const path = mkPath('rot', [[20, 20, null, [40, 20]], [70, 20, [50, 20], [90, 20]], [120, 20, [100, 20], null]], {
    rotationTargets: [{ t: 1.5, rotationDeg: -170 }, { t: 0.5, rotationDeg: 90 }], // unsorted on purpose
    goalEndState: { velocityIn: 0, rotationDeg: 170 },
  });
  const tr = generateTrajectory(path, p);
  const at = (t) => sampleAt(tr, timeAtT(tr, t)).rotationDeg;
  nearDeg(at(0.5), 90, 1e-6);
  nearDeg(at(1.5), -170, 1e-6);
  nearDeg(at(1.0), 140, 1e-6); // halfway from 90 to −170 going up: 90 + 50
  nearDeg(tr.states.at(-1).rotationDeg, 170, 1e-9);
  for (let k = 1; k < tr.states.length; k++) assert.ok(Math.abs(shortestDeltaDeg(tr.states[k - 1].rotationDeg, tr.states[k].rotationDeg)) < 5, 'continuous');
  // the path between 1.5 and the end goes −170 -> 170 the short way (through 180)
  const r = at(1.75);
  assert.ok(Math.abs(r) > 170, `through 180: ${r}`);
});

test('trajectory: point-towards zones aim the named mechanism, blend in and out', () => {
  const p = project();
  p.robot = { ...p.robot, mechanisms: [{ name: 'shooter', xIn: -6, yIn: 0, headingDeg: 180 }] };
  const path = mkPath('aim', [[20, 20, null, [40, 20]], [70, 20, [50, 20], [90, 20]], [120, 20, [100, 20], null]], {
    pointTowardsZones: [{ name: 'Aim', minT: 0.5, maxT: 1.5, x: 70.674, y: 70.674, offsetDeg: 0, mechanism: 'shooter' }],
  });
  const tr = generateTrajectory(path, p);
  const sm = tr.sampling;
  const dMin = distanceAtT(sm, 0.5);
  const dMax = distanceAtT(sm, 1.5);
  for (const s of tr.states) {
    const aim = (Math.atan2(70.674 - s.y, 70.674 - s.x) * 180) / Math.PI - 180;
    if (s.distIn >= dMin && s.distIn <= dMax) nearDeg(s.rotationDeg, aim, 1e-9, `inside at ${s.distIn}`);
    if (s.distIn < dMin - 6 || s.distIn > dMax + 6) nearDeg(s.rotationDeg, 0, 1e-9, `outside at ${s.distIn}`);
  }
  // halfway through the blend-in: halfway between the base (0) and the aim
  const k = tr.states.findIndex((s) => Math.abs(s.distIn - (dMin - 3)) < 0.26);
  const s = tr.states[k];
  const f = (s.distIn - (dMin - 6)) / 6;
  const aim = (Math.atan2(70.674 - s.y, 70.674 - s.x) * 180) / Math.PI - 180;
  nearDeg(s.rotationDeg, f * shortestDeltaDeg(0, aim), 1e-9);
});

test('trajectory: non-holonomic reversed paths face backwards; unlimited uses the physical caps', () => {
  const p = project({ holonomic: false });
  const tr = generateTrajectory({ ...sCurve(), reversed: true }, p);
  for (const s of tr.states) nearDeg(s.rotationDeg, s.headingDeg + 180, 1e-9);
  near(tr.startPose.rotationDeg, wrapDeg(tr.states[0].headingDeg + 180), 1e-12);
  const pu = project();
  const tu = generateTrajectory(straight({ goalEndState: { velocityIn: 0, rotationDeg: 0 }, useDefaultConstraints: false, globalConstraints: { ...pu.defaultConstraints, unlimited: true } }), pu);
  near(Math.max(...tu.states.map((s) => s.velIn)), physicalLimits(pu).velIn, 1e-9);
  const half = { ...pu, batteryScale: 0.5 };
  const th = generateTrajectory(straight({ goalEndState: { velocityIn: 0, rotationDeg: 0 }, useDefaultConstraints: false, globalConstraints: { ...pu.defaultConstraints, unlimited: true } }), half);
  near(Math.max(...th.states.map((s) => s.velIn)), physicalLimits(pu).velIn / 2, 1e-9);
});

test('trajectory: invariant under the ftc frame and under alliance flips', () => {
  const p = project();
  const a = generateTrajectory(sCurve(), p);
  const toF = (q) => (q ? fromPedro('ftc', S, q.x, q.y) : null);
  const src = sCurve();
  const ftcPath = {
    ...src,
    frame: 'ftc',
    waypoints: src.waypoints.map((w) => ({ anchor: toF(w.anchor), prevControl: toF(w.prevControl), nextControl: toF(w.nextControl) })),
    idealStartingState: { velocityIn: 0, rotationDeg: rotationFromPedro('ftc', 0) },
    goalEndState: { velocityIn: 0, rotationDeg: rotationFromPedro('ftc', 0) },
  };
  const b = generateTrajectory(ftcPath, { ...p, frame: 'ftc' });
  assert.equal(b.states.length, a.states.length);
  near(b.totalTimeS, a.totalTimeS, 1e-9);
  for (const flip of ['mirrorX', 'mirrorY', 'rotate180']) {
    const pf = { ...p, allianceFlip: flip };
    const f = generateTrajectory(flipPath(sCurve(), pf), pf);
    near(f.totalTimeS, a.totalTimeS, 1e-9, flip);
    const k = 40;
    if (flip !== 'mirrorY') near(f.states[k].x, S - a.states[k].x, 1e-9, flip);
    if (flip !== 'mirrorX') near(f.states[k].y, S - a.states[k].y, 1e-9, flip);
  }
});

// ------------------------------------------------------------------------------------------------ collision

test('collision: primitives', () => {
  const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  assert.equal(pointInPolygon({ x: 5, y: 5 }, sq), true);
  assert.equal(pointInPolygon({ x: 15, y: 5 }, sq), false);
  assert.equal(segSegDist({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 }), 0);
  assert.equal(segSegDist({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 0 }, { x: 15, y: 0 }), 0); // collinear overlap
  near(segSegDist({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 3 }, { x: 10, y: 3 }), 3);
  const sq2 = sq.map((p) => ({ x: p.x + 13, y: p.y }));
  near(polyPolyDist(sq, sq2), 3);
  assert.equal(polyPolyDist(sq, sq.map((p) => ({ x: p.x + 5, y: p.y + 5 }))), 0);
  near(circlePolyDist({ x: 15, y: 5 }, 2, sq), 3);
  assert.equal(circlePolyDist({ x: 5, y: 5 }, 2, sq), 0);
  // footprint with a tracking offset: the pose point is 1 in ahead of the center
  const fp = footprintCorners({ ...defaultProject().robot, trackingOffset: { xIn: 1, yIn: 0 } }, 50, 50, 0);
  assert.deepEqual(fp[0], { x: 58, y: 59 });
  assert.deepEqual(fp[2], { x: 40, y: 41 });
  assert.equal(collisionTimes(0.05).length, 4); // 0, 0.02, 0.04, 0.05
  assert.equal(collisionTimes(0.04).length, 3);
});

function collideProject() {
  const p = project();
  p.keepOut = [
    ...keepOutsForProject('biobuzz-2026', 'pedro', S),
    { id: 'post', name: 'Post', shape: { type: 'circle', cx: 30, cy: 100, r: 3 }, marginIn: 1, alliance: 'both', autoOnly: false, enabled: true },
  ];
  return p;
}

test('collision: a path through the HIVE and off the field reports runs with messages', () => {
  const p = collideProject();
  const path = mkPath('Cross', [[10, 70, null, [50, 70]], [130, 70, [90, 70], null]]);
  const tr = generateTrajectory(path, p);
  const issues = checkTrajectory(tr, 'Cross', p, 'red');
  const hive = issues.filter((i) => i.obstacleId === 'preset-hive');
  assert.equal(hive.length, 1);
  assert.match(hive[0].message, /^Cross enters “HIVE” for \d+\.\d s near \(\d+, 70\)$/);
  assert.ok(hive[0].tStart > 0 && hive[0].tEnd < 1 && hive[0].tStart < hive[0].tEnd);
  near(hive[0].durationS, Math.round(hive[0].durationS / 0.02) * 0.02, 1e-9);
  // the robot starts 1 in from the left wall (half width 9 > 10 − 9 = 1? no: x 10 − 9 = 1 > 0) -> inside; no wall issue
  assert.equal(issues.filter((i) => i.obstacleId === 'wall').length, 0);
  // the blue half (margin 0, scope red, autoOnly) collides once it is enabled
  p.keepOut = p.keepOut.map((k) => (k.id === 'preset-blue-half' ? { ...k, enabled: true } : k));
  const withHalf = checkTrajectory(tr, 'Cross', p, 'red');
  assert.equal(withHalf.filter((i) => i.obstacleId === 'preset-blue-half').length, 1);
  assert.equal(checkTrajectory(tr, 'Cross', p, 'blue').filter((i) => i.obstacleId === 'preset-blue-half').length, 0);
  assert.equal(activeKeepOuts(p, 'blue', false).some((k) => k.id === 'preset-red-half'), false); // disabled
  // sorted by start time
  for (let i = 1; i < withHalf.length; i++) assert.ok(withHalf[i - 1].t0S <= withHalf[i].t0S);
  // the other alliance gets a suffix
  assert.match(checkTrajectory(tr, 'Cross', p, 'blue')[0].message, / on the blue alliance$/);
  // stretches for highlighting
  const st = collisionStretches(withHalf, 'red');
  assert.ok(st.length >= 1 && st[0].obstacleIds.length >= 1);

  const wall = mkPath('Wall', [[20, 5, null, [40, 5]], [80, 5, [60, 5], null]]);
  const wi = checkTrajectory(generateTrajectory(wall, p), 'Wall', p, 'red').filter((i) => i.obstacleId !== 'preset-blue-half');
  assert.equal(wi.length, 1);
  assert.equal(wi[0].obstacleId, 'wall');
  assert.match(wi[0].message, /^Wall leaves the field for \d+\.\d s near \(50, 5\)$/);
  near(wi[0].t0S, 0, 1e-12);
});

test('collision: margins and circles', () => {
  const p = collideProject();
  // drives beside the post (center y 100, r 3; robot half width 9): edge gap = 97 − (y + 9)
  const mk = (y) => mkPath('P', [[20, y, null, [26, y]], [40, y, [34, y], null]]);
  const hits = (y) => checkTrajectory(generateTrajectory(mk(y), p), 'P', p, 'red').filter((i) => i.obstacleId === 'post').length;
  assert.equal(hits(86.5), 0); // gap 1.5 > margin 1
  assert.equal(hits(87.5), 1); // gap 0.5 < margin 1
  assert.equal(hits(100), 1);
  // margin 0: touching or overlapping still collides
  p.keepOut = p.keepOut.map((k) => (k.id === 'post' ? { ...k, marginIn: 0 } : k));
  assert.equal(hits(87.5), 0);
  assert.equal(hits(88.5), 1);
});

// ------------------------------------------------------------------------------------------------ pathfinding

test('pathfind: grid inflation, nearest free cell, and A* on an empty field', () => {
  const p = project();
  near(inflationRadius(p), Math.sqrt(81 + 81) + 1, 1e-12);
  const g = buildGrid(p, 'red', true);
  assert.equal(g.cols, 71);
  assert.equal(isFreeAt(g, 70, 70), true);
  assert.equal(isFreeAt(g, 5, 70), false); // within Rinf of the wall
  assert.equal(isFreeAt(g, -1, 70), false);
  const c = nearestFreeCell(g, 5, 70);
  assert.ok(c >= 0 && !g.blocked[c]);
  assert.equal(c % g.cols, Math.ceil((inflationRadius(p) - 1) / 2)); // first free column
  const route = astar(g, 35 * 71 + 20, 35 * 71 + 50);
  assert.equal(route.length, 31);
  const diag = astar(g, 20 * 71 + 20, 30 * 71 + 30);
  assert.equal(diag.length, 11);
});

test('pathfind: routes around the HIVE and the fitted path stays clear', () => {
  const p = collideProject();
  const input = { start: { x: 20, y: 70, rotationDeg: 0 }, goal: { x: 125, y: 70, rotationDeg: 180 }, project: p, alliance: 'red', autoPeriod: true };
  const r = findPath(input);
  assert.equal(r.error, null);
  assert.ok(r.waypoints.length >= 3);
  assert.deepEqual(r.waypoints[0].anchor, { x: 20, y: 70 });
  assert.deepEqual(r.waypoints.at(-1).anchor, { x: 125, y: 70 });
  assert.equal(r.waypoints[0].prevControl, null);
  assert.equal(r.waypoints.at(-1).nextControl, null);
  const path = pathFromResult('Route', r, input);
  assert.equal(path.idealStartingState.rotationDeg, 0);
  assert.equal(path.goalEndState.rotationDeg, 180);
  const tr = generateTrajectory({ ...path, goalEndState: { velocityIn: 0, rotationDeg: 0 } }, p);
  const issues = checkTrajectory(tr, 'Route', p, 'red');
  assert.equal(issues.filter((i) => i.obstacleId === 'preset-hive').length, 0, JSON.stringify(issues));
  // deterministic
  assert.deepEqual(findPath(input), r);
  // the same in the ftc frame (result converted back)
  const pf = { ...p, frame: 'ftc', keepOut: keepOutsForProject('biobuzz-2026', 'ftc', S) };
  const s = fromPedro('ftc', S, 20, 70);
  const e = fromPedro('ftc', S, 125, 70);
  const rf = findPath({ ...input, project: pf, start: { ...s, rotationDeg: 0 }, goal: { ...e, rotationDeg: 0 } });
  assert.equal(rf.error, null);
  assert.equal(rf.waypoints.length, findPath({ ...input, project: { ...p, keepOut: keepOutsForProject('biobuzz-2026', 'pedro', S) } }).waypoints.length);
});

test('pathfind: blocked start moves to the nearest free cell; errors', () => {
  const p = collideProject();
  const r = findPath({ start: { x: 45, y: 70, rotationDeg: 90 }, goal: { x: 100, y: 120, rotationDeg: 0 }, project: p, alliance: 'red', autoPeriod: true });
  assert.equal(r.error, null);
  assert.deepEqual(r.waypoints[0].anchor, { x: 45, y: 70 });
  assert.equal(findPath({ start: { x: 50, y: 50, rotationDeg: 0 }, goal: { x: 50.05, y: 50, rotationDeg: 0 }, project: p, alliance: 'red', autoPeriod: true }).error, 'The start and goal are too close together');
  // a wall of keep-out across the field: no route
  const walled = { ...p, keepOut: [{ id: 'w', name: 'W', shape: { type: 'rect', cx: 70, cy: 70, w: 4, h: 200, rotationDeg: 0 }, marginIn: 0, alliance: 'both', autoOnly: false, enabled: true }] };
  assert.equal(findPath({ start: { x: 30, y: 70, rotationDeg: 0 }, goal: { x: 110, y: 70, rotationDeg: 0 }, project: walled, alliance: 'red', autoPeriod: true }).error, 'No route around the no-go areas');
  // deep inside a huge keep-out: no free space near the start
  const big = { ...p, keepOut: [{ id: 'b', name: 'B', shape: { type: 'rect', cx: 40, cy: 70, w: 70, h: 120, rotationDeg: 0 }, marginIn: 0, alliance: 'both', autoOnly: false, enabled: true }] };
  assert.equal(findPath({ start: { x: 40, y: 70, rotationDeg: 0 }, goal: { x: 120, y: 70, rotationDeg: 0 }, project: big, alliance: 'red', autoPeriod: true }).error, 'No free space near the start');
  // autoOnly keep-outs are ignored outside AUTO
  const half = { ...p, keepOut: p.keepOut.map((k) => (k.id === 'preset-blue-half' ? { ...k, enabled: true } : k)) };
  assert.equal(findPath({ start: { x: 30, y: 30, rotationDeg: 0 }, goal: { x: 110, y: 30, rotationDeg: 0 }, project: half, alliance: 'red', autoPeriod: true }).error, 'No free space near the goal');
  assert.equal(findPath({ start: { x: 30, y: 30, rotationDeg: 0 }, goal: { x: 110, y: 30, rotationDeg: 0 }, project: half, alliance: 'red', autoPeriod: false }).error, null);
});

// ------------------------------------------------------------------------------------------------ timeline and route plan

function demo() {
  const p = project();
  p.namedCommands = { score: { previewSeconds: 0.5 }, intake: { previewSeconds: 10 }, spinUp: { previewSeconds: 0.25 } };
  const paths = { straight: straight({ eventMarkers: [{ name: 'spinUp', t: 0.5, endT: null, command: null }] }), 's-curve': sCurve(), corner: corner() };
  const auto = newAuto('Demo');
  auto.command = {
    type: 'sequential',
    children: [
      { type: 'path', path: 'straight' },
      { type: 'named', name: 'score' },
      { type: 'parallel', children: [{ type: 'path', path: 's-curve' }, { type: 'named', name: 'intake' }] },
      { type: 'wait', seconds: 0.5 },
      { type: 'deadline', children: [{ type: 'path', path: 'corner' }, { type: 'named', name: 'spinUp' }] },
    ],
  };
  const trajs = Object.fromEntries(Object.entries(paths).map(([k, v]) => [k, generateTrajectory(v, p)]));
  return { p, paths, auto, trajs };
}

test('timeline: durations, items, start pose, and holding between drives', () => {
  const { p, auto, trajs } = demo();
  const tl = buildTimeline(auto, (n) => trajs[n] ?? null, p);
  const T = (n) => trajs[n].totalTimeS;
  near(tl.totalS, T('straight') + 0.5 + Math.max(T('s-curve'), 10) + 0.5 + T('corner'), 1e-9);
  assert.equal(tl.drives.length, 3);
  assert.equal(tl.items.length, 7);
  const intake = tl.items.find((i) => i.label === 'intake');
  near(intake.t0, T('straight') + 0.5, 1e-12);
  const spin = tl.items.find((i) => i.label === 'spinUp');
  near(spin.t1 - spin.t0, Math.min(0.25, T('corner')), 1e-12);
  assert.deepEqual(tl.startPose, { x: 24, y: 24, rotationDeg: 0 });
  assert.deepEqual(tl.issues, []);
  // pose: holds the straight's end while scoring, moves along the s-curve, holds at its end during the long intake
  const hold = poseAtTime(tl, T('straight') + 0.25);
  near(hold.x, 96, 1e-9);
  assert.equal(hold.path, null);
  assert.equal(hold.velIn, 0);
  const moving = poseAtTime(tl, T('straight') + 0.5 + T('s-curve') / 2);
  assert.equal(moving.path, 's-curve');
  const waiting = poseAtTime(tl, T('straight') + 0.5 + 9);
  near(waiting.x, 120, 1e-9);
  near(waiting.y, 60, 1e-9);
  near(poseAtTime(tl, -1).x, 24);
  // a missing path is an issue with 0 s
  const tl2 = buildTimeline(auto, (n) => (n === 'corner' ? null : trajs[n]), p);
  assert.equal(tl2.issues.length, 1);
  assert.match(tl2.issues[0].message, /Path “corner” does not exist or cannot be driven/);
  // a startingPose is flipped for the other alliance
  const a2 = { ...auto, startingPose: { x: 10, y: 20, rotationDeg: 30 } };
  assert.deepEqual(buildTimeline(a2, (n) => trajs[n], p, 'blue').startPose, { x: S - 10, y: 20, rotationDeg: 150 });
  assert.deepEqual(buildTimeline(a2, (n) => trajs[n], p, 'red').startPose, { x: 10, y: 20, rotationDeg: 30 });
});

test('timeline: race cuts the slower children', () => {
  const { p, trajs } = demo();
  const auto = newAuto('Race');
  auto.command = { type: 'sequential', children: [{ type: 'race', children: [{ type: 'path', path: 's-curve' }, { type: 'wait', seconds: 1 }] }, { type: 'named', name: 'score' }] };
  const tl = buildTimeline(auto, (n) => trajs[n], p);
  near(tl.totalS, 1 + 0.5, 1e-12);
  const drive = tl.items.find((i) => i.type === 'path');
  assert.equal(drive.t1, 1);
  assert.equal(drive.interrupted, true);
  assert.equal(tl.drives[0].t1, 1);
  const pose = poseAtTime(tl, 1.2);
  const cut = sampleAt(trajs['s-curve'], 1);
  near(pose.x, cut.x, 1e-12);
});

test('timeline: validation', () => {
  const root = {
    type: 'sequential',
    children: [
      { type: 'path', path: 'missing' },
      { type: 'parallel', children: [{ type: 'path', path: 'a' }, { type: 'sequential', children: [{ type: 'path', path: 'b' }] }] },
      { type: 'wait', seconds: -1 },
      { type: 'named', name: '' },
      { type: 'named', name: 'mystery' },
      { type: 'race', children: [{ type: 'path', path: 'a' }, { type: 'named', name: 'intake' }] },
    ],
  };
  const issues = validateCommandTree(root, new Set(['a', 'b']), new Set(['intake']));
  const msgs = issues.map((i) => `${i.level}:${i.node.join('.')}:${i.message}`);
  assert.deepEqual(msgs, [
    'error:0:Path “missing” does not exist',
    'error:1:Two paths cannot run at the same time',
    'error:2:Wait time must be zero or more seconds',
    'error:3:Choose a command name',
    'warning:4:Unknown command “mystery”',
  ]);
  assert.equal(validateCommandTree(root, new Set(['a', 'b']), null).some((i) => i.level === 'warning'), false);
  const withMarker = { ...straight(), eventMarkers: [{ name: 'bad', t: 0.2, endT: null, command: { type: 'path', path: 'a' } }] };
  assert.equal(validateMarkers(withMarker, null)[0].message, 'Marker “bad” cannot drive a path');
});

test('route plan: steps in DFS order, kinds from names, radians, frames', () => {
  const { p, auto, trajs } = demo();
  const tl = buildTimeline(auto, (n) => trajs[n], p);
  const plan = routePlanFor(tl, auto, p, 'red', 'pedro');
  assert.deepEqual(plan.steps.map((s) => s.kind), ['start', 'drive', 'marker', 'score', 'drive', 'intake', 'wait', 'drive', 'marker', 'end']);
  assert.equal(plan.name, 'Demo');
  assert.equal(plan.id, 'Demo');
  assert.equal(plan.frame, 'pedro');
  assert.deepEqual(plan.robot, { w: 18, l: 18 });
  near(plan.totalSec, tl.totalS, 0);
  const drive = plan.steps[1];
  assert.equal(drive.label, 'straight');
  assert.equal(drive.path.length, 2 * 37);
  const marker = plan.steps[2];
  assert.equal(marker.label, 'spinUp');
  near(marker.pose[0], 60, 1e-9);
  near(marker.t0, timeAtT(trajs.straight, 0.5), 1e-12);
  assert.equal(plan.steps[6].seconds, 0.5);
  near(plan.steps.at(-1).pose[0], 72, 1e-9);
  near(plan.steps.at(-1).pose[1], 72, 1e-9);
  near(plan.steps.at(-1).pose[2], (trajs.corner.states.at(-1).rotationDeg * Math.PI) / 180, 1e-12);
  // published in ftc
  const pf = routePlanFor(tl, auto, p, 'red', 'ftc');
  const q = fromPedro('ftc', S, 24, 24);
  near(pf.steps[0].pose[0], q.x, 1e-12);
  near(pf.steps[0].pose[1], q.y, 1e-12);
  near(pf.steps[0].pose[2], (90 * Math.PI) / 180, 1e-12);
  assert.equal(namedKind('Intake sample'), 'intake');
  assert.equal(namedKind('launchAll'), 'score');
  assert.equal(namedKind('Park'), 'park');
  assert.equal(namedKind('spinUp'), 'marker');
});

// ------------------------------------------------------------------------------------------------ path edits

test('pathEdit: insertWaypoint keeps the shape and remaps t', () => {
  const p = { ...sCurve(), rotationTargets: [{ t: 0.25, rotationDeg: 10 }, { t: 0.75, rotationDeg: 20 }, { t: 1.5, rotationDeg: 30 }] };
  const q = insertWaypoint(p, 0.5);
  assert.equal(q.waypoints.length, 4);
  assert.deepEqual(q.rotationTargets.map((r) => r.t), [0.5, 1.5, 2.5]);
  const a = samplePath(p);
  const b = samplePath(q);
  near(b.lengthIn, a.lengthIn, 1e-4);
  for (const [t0, t1] of [[0.25, 0.5], [0.75, 1.5], [1.5, 2.5]]) {
    const pa = pointAtT(a, t0);
    const pb = pointAtT(b, t1);
    near(pb.x, pa.x, 1e-3);
    near(pb.y, pa.y, 1e-3);
  }
  assert.equal(insertWaypoint(p, 1), p);
  assert.equal(insertWaypoint(p, 2), p);
});

test('pathEdit: deleteWaypoint remaps t; routeAround; setLinked; moveCommand', () => {
  const p = { ...sCurve(), eventMarkers: [{ name: 'm', t: 0.5, endT: 1.5, command: null }, { name: 'n', t: 1.8, endT: null, command: null }] };
  const d = deleteWaypoint(p, 1);
  assert.equal(d.waypoints.length, 2);
  assert.deepEqual(d.eventMarkers.map((m) => [m.t, m.endT]), [[0.25, 0.75], [0.9, null]]);
  const d0 = deleteWaypoint(p, 0);
  assert.deepEqual(d0.eventMarkers.map((m) => m.t), [0, 0.8]);
  assert.equal(deleteWaypoint(straight(), 0).waypoints.length, 2);

  const proj = collideProject();
  const cross = mkPath('Cross', [[20, 70, null, [50, 70]], [125, 70, [95, 70], null]], { rotationTargets: [{ t: 0.5, rotationDeg: 45 }] });
  const r = routeAround(cross, 0, 1, proj, 'red');
  assert.equal(r.error, null);
  assert.ok(r.path.waypoints.length >= 3);
  assert.deepEqual(r.path.waypoints[0].anchor, { x: 20, y: 70 });
  assert.deepEqual(r.path.waypoints.at(-1).anchor, { x: 125, y: 70 });
  const m = r.path.waypoints.length - 1;
  near(r.path.rotationTargets[0].t, 0.5 * m, 1e-12);
  const tr = generateTrajectory(r.path, proj);
  assert.equal(checkTrajectory(tr, 'Cross', proj, 'red').filter((i) => i.obstacleId === 'preset-hive').length, 0);
  assert.equal(routeAround(cross, 0, 0, proj, 'red').error, 'Select two different waypoints');

  const linked = setLinked(straight(), 1, 'Shoot spot', { ...proj, linkedWaypoints: { 'Shoot spot': { x: 100, y: 30 } } });
  assert.deepEqual(linked.waypoints[1].anchor, { x: 100, y: 30 });
  assert.deepEqual(linked.waypoints[1].prevControl, { x: 76, y: 30 });
  assert.equal(linked.waypoints[1].linkedName, 'Shoot spot');
  assert.equal(setLinked(linked, 1, null, proj).waypoints[1].linkedName, undefined);

  const root = { type: 'sequential', children: [{ type: 'named', name: 'a' }, { type: 'named', name: 'b' }, { type: 'parallel', children: [{ type: 'named', name: 'c' }] }] };
  const names = (n) => (n.type === 'named' ? n.name : `${n.type}(${n.children.map(names).join(',')})`);
  assert.equal(names(moveCommand(root, [0], [], 2)), 'sequential(b,a,parallel(c))');
  assert.equal(names(moveCommand(root, [2], [], 0)), 'sequential(parallel(c),a,b)');
  assert.equal(names(moveCommand(root, [0], [2], 1)), 'sequential(b,parallel(c,a))');
  assert.equal(names(moveCommand(root, [2, 0], [], 0)), 'sequential(c,a,b,parallel())');
  assert.equal(moveCommand(root, [0], [], 1), root); // same place
  assert.equal(moveCommand(root, [2], [2], 0), root); // into itself
  assert.equal(moveCommand(root, [0], [1], 0), root); // target is not a group
});

// ------------------------------------------------------------------------------------------------ editor helpers

test('editor: snapping to anchors, tile seams, the grid, and 15° headings', () => {
  const base = { frame: 'pedro', fieldSizeIn: S, tiles: 6, tolIn: 1.5 };
  const a = snapPoint(30.2, 50.26, { ...base, anchors: [{ x: 31, y: 10 }] });
  assert.deepEqual([a.x, a.y], [31, 50.5]);
  assert.deepEqual(a.source, { x: 'anchor', y: 'grid' });
  assert.deepEqual(a.guides, [{ axis: 'x', value: 31, from: { x: 31, y: 10 } }]);
  const s = snapPoint(47.9, 10.1, base);
  assert.equal(s.x, 47.116); // tile seam 2·S/6 rounded to 3 decimals
  assert.equal(s.source.x, 'seam');
  const seams = tileSeams('ftc', S, 6);
  near(seams.xs[3], 0, 1e-12);
  near(seams.ys[0], -S / 2, 1e-12);
  assert.equal(snapAngleDeg(52), 45);
  assert.equal(snapAngleDeg(-172), -165);
  assert.equal(snapAngleDeg(-175), 180);
  const c = snapAroundAnchor({ x: 0, y: 0 }, { x: 10, y: 1 });
  assert.deepEqual(c, { x: 10.05, y: 0 });
});

test('editor: hit-testing helpers', () => {
  const cands = [
    { item: 'anchor', x: 0, y: 0, radius: 7, priority: 1 },
    { item: 'handle', x: 3, y: 0, radius: 5, priority: 0 },
    { item: 'far', x: 100, y: 0, radius: 5, priority: 0 },
  ];
  assert.equal(pickHit(cands, 1, 0), 'handle');
  assert.equal(pickHit(cands, -5, 0), 'anchor');
  assert.equal(pickHit(cands, 50, 0), null);
  const sm = samplePath(straight());
  const n = nearestOnSampling(sm, 60, 30);
  near(n.x, 60, 1e-9);
  near(n.dist, 6, 1e-9);
  near(n.t, 0.5, 1e-6);
  const pl = nearestOnPolyline([0, 0, 10, 0, 10, 10], 12, 5);
  assert.deepEqual([pl.index, pl.x, pl.y, pl.dist], [1, 10, 5, 2]);
  const rect = { type: 'rect', cx: 10, cy: 10, w: 4, h: 2, rotationDeg: 0 };
  assert.equal(pointInShape({ x: 11, y: 10.5 }, rect), true);
  assert.equal(pointInShape({ x: 13, y: 10 }, rect), false);
  const h = keepOutHandles(rect);
  assert.deepEqual(h.map((x) => x.kind), ['vertex', 'vertex', 'vertex', 'vertex', 'center', 'rotate']);
  const rot = dragShapeHandle(rect, h[5], 10, 20);
  near(rot.rotationDeg, 90, 1e-12);
  const grown = dragShapeHandle(rect, h[0], 14, 13);
  assert.deepEqual([grown.w, grown.h], [8, 6]);
});
