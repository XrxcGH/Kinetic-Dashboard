// The path optimizer on random routes and on the example autos: whatever it offers is faster and has no new problem, by
// the planner and the Issues list's own functions, and by a planner that looks ten times as often.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { examplePathsAndAutos } from '../../src/autobuilder/examples.ts';
import { defaultProject, newPath } from '../../src/autobuilder/model.ts';
import { checkTrajectory } from '../../src/autobuilder/math/collision.ts';
import { flipPath } from '../../src/autobuilder/math/frames.ts';
import { lintJoins } from '../../src/autobuilder/math/joinLint.ts';
import { generateTrajectory } from '../../src/autobuilder/math/trajectory.ts';
import { wheelOverload } from '../../src/autobuilder/math/wheelLoad.ts';
import { joinTurnDeg } from '../../src/autobuilder/optimize/held.ts';
import { optimize } from '../../src/autobuilder/optimize/optimize.ts';

const base = defaultProject();
const ALL = { curves: true, waypoints: true, turnTiming: true, heldStretches: false, extraRoomIn: 0 };

function numbers(seed) {
  let s = seed;
  const next = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return (a, b) => a + (b - a) * next();
}

function randomCase(seed) {
  const R = numbers(seed * 7919 + 1);
  const n = 2 + Math.floor(R(0, 2.5));
  const waypoints = Array.from({ length: n }, (_, j) => {
    const x = R(12, 128);
    const y = R(12, 128);
    const a = R(0, 2 * Math.PI);
    const kink = R(0, 1) < 0.7 ? 0 : R(-2.5, 2.5);
    const handle = (angle, l) => ({ x: x + l * Math.cos(angle), y: y + l * Math.sin(angle) });
    return {
      anchor: { x, y },
      prevControl: j ? handle(a + Math.PI + kink, R(0, 30)) : null,
      nextControl: j < n - 1 ? handle(a, R(0, 30)) : null,
      ...(R(0, 1) < 0.1 ? { locked: true } : {}),
    };
  });
  const tank = R(0, 1) < 0.25;
  const T = n - 1;
  const project = {
    ...base,
    holonomic: !tank,
    allianceFlip: ['none', 'mirrorX', 'rotate180'][Math.floor(R(0, 3))],
    robot: { ...base.robot, drivetrain: tank ? 'tank' : R(0, 1) < 0.5 ? 'mecanum' : 'swerve', trackingOffset: { xIn: R(-3, 3), yIn: R(-3, 3) } },
    defaultConstraints: { ...base.defaultConstraints, maxVelIn: R(25, 65), maxAccIn: R(20, 120), maxAngVelDeg: R(120, 400), maxAngAccDeg: R(200, 1000) },
    keepOut: R(0, 1) < 0.6 ? [{ id: 'k', name: 'Area', shape: { type: 'rect', cx: R(40, 100), cy: R(40, 100), w: R(1, 25), h: R(1, 25), rotationDeg: R(0, 90) }, marginIn: R(0, 2), alliance: ['both', 'red', 'blue'][Math.floor(R(0, 3))], autoOnly: false, enabled: true }] : [],
  };
  const path = {
    ...newPath('Route', project),
    waypoints,
    rotationTargets: R(0, 1) < 0.5 ? [{ t: R(0.1, T - 0.1), rotationDeg: R(-180, 180) }] : [],
    eventMarkers: R(0, 1) < 0.3 ? [{ name: 'shoot', t: R(0, T), command: null }] : [],
    constraintZones: R(0, 1) < 0.2 ? [{ name: 'Slow', minT: 0.2, maxT: 0.7, constraints: { ...project.defaultConstraints, maxVelIn: 10 } }] : [],
    idealStartingState: { velocityIn: 0, rotationDeg: R(-180, 180) },
    goalEndState: { velocityIn: 0, rotationDeg: R(-180, 180) },
  };
  return { path, project };
}

/** The path's time with everything ten times as large, so that the planner's 0.5 in is 0.05 in on the real path. */
function fineTime(path, project) {
  const K = 10;
  const at = (p) => p && { x: p.x * K, y: p.y * K };
  const limits = (c) => ({ ...c, maxVelIn: c.maxVelIn * K, maxAccIn: c.maxAccIn * K });
  const r = project.robot;
  return generateTrajectory(
    { ...path, waypoints: path.waypoints.map((w) => ({ ...w, anchor: at(w.anchor), prevControl: at(w.prevControl), nextControl: at(w.nextControl) })), constraintZones: path.constraintZones.map((z) => ({ ...z, constraints: limits(z.constraints) })) },
    { ...project, defaultConstraints: limits(project.defaultConstraints), robot: { ...r, maxWheelSpeedIn: r.maxWheelSpeedIn * K, trackWidthIn: r.trackWidthIn * K, wheelbaseIn: r.wheelbaseIn * K } },
  ).totalTimeS;
}

function assertSound(was, now, project, what) {
  const a = generateTrajectory(was, project);
  const b = generateTrajectory(now, project);
  assert.ok(b.totalTimeS < a.totalTimeS, `${what}: ${a.totalTimeS} -> ${b.totalTimeS}`);
  for (const alliance of project.allianceFlip === 'none' ? ['red'] : ['red', 'blue']) {
    const time = (path) => {
      const t = {};
      for (const i of checkTrajectory(generateTrajectory(alliance === 'red' ? path : flipPath(path, project), project), what, project, alliance)) t[i.obstacleId] = (t[i.obstacleId] ?? 0) + i.durationS;
      return t;
    };
    const before = time(was);
    for (const [id, s] of Object.entries(time(now))) assert.ok(s <= (before[id] ?? 0) + 1e-9, `${what}, ${alliance}, ${id}: ${before[id]} -> ${s} s`);
  }
  const load = wheelOverload(b, project);
  if (load) assert.ok(load.share <= (wheelOverload(a, project)?.share ?? 0) + 1e-9, `${what}: wheels`);
  const joins = new Map(lintJoins(a, project).map((j) => [j.waypoint, j.jumpIn]));
  for (const j of lintJoins(b, project)) assert.ok(j.jumpIn <= (joins.get(j.waypoint) ?? 0) + 1e-6, `${what}: join ${j.waypoint}`);
  now.waypoints.forEach((w, i) => {
    if (was.waypoints[i].locked) assert.deepEqual(w, was.waypoints[i], `${what}: locked`);
  });
  return b.totalTimeS;
}

test('40 random routes: every offer is faster, has no new problem, and holds at ten times the resolution', () => {
  let offers = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const { path, project } = randomCase(seed);
    const r = optimize({ project, paths: { Route: path }, autos: {}, target: { kind: 'path', name: 'Route' }, options: { ...ALL, extraRoomIn: seed % 2 ? 0 : 2 }, poses: [], budgetMs: 1e9 }, { maxEvals: 500 });
    assert.notEqual(r.status, 'error', r.message);
    if (r.status !== 'faster') continue;
    offers++;
    const now = r.paths[0].path;
    const time = assertSound(path, now, project, `route ${seed}`);
    const fine = fineTime(now, project);
    // a tank turns on the spot at a corner, which the planner times by its samples for a drawn path as well
    const spins = project.holonomic ? 0 : now.waypoints.filter((_, j) => j > 0 && j < now.waypoints.length - 1 && joinTurnDeg(now, j) > 2).length;
    assert.ok(fine < time * 1.02 + 0.03 + 0.15 * spins, `route ${seed}: ${time} s, but ${fine} s when looked at closely`);
  }
  assert.ok(offers > 20, `${offers} offers`);
});

test('the example autos, in both frames', () => {
  for (const frame of ['pedro', 'ftc']) {
    const project = { ...base, frame };
    const ex = examplePathsAndAutos(project);
    const paths = Object.fromEntries(ex.paths.map((p) => [p.name, p]));
    const autos = Object.fromEntries(ex.autos.map((a) => [a.name, a]));
    const r = optimize({ project, paths, autos, target: { kind: 'auto', name: 'Two cycle' }, options: ALL, poses: [], budgetMs: 1e9 }, { maxEvals: 1500 });
    assert.equal(r.status, 'faster', r.message);
    for (const c of r.paths) assertSound(paths[c.name], c.path, project, c.name);
    const own = r.autoTimes[0];
    assert.ok(own.name === 'Two cycle' && own.after <= own.before - 0.02);
  }
});