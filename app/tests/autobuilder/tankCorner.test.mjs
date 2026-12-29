// A tank drive stops at a corner of its path, turns on the spot, and drives on.  The planner's time is compared with a
// drive that is moved forward in small time steps, which knows nothing about the planner's samples.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, newPath } from '../../src/autobuilder/model.ts';
import { checkTrajectory } from '../../src/autobuilder/math/collision.ts';
import { generateTrajectory, physicalCaps, sampleAt, shortestDeltaDeg, timeAtT } from '../../src/autobuilder/math/trajectory.ts';

const base = defaultProject();
const LIMITS = { maxVelIn: 40, maxAccIn: 40, maxDecIn: null, maxAngVelDeg: 270, maxAngAccDeg: 540, maxCentripetalIn: null, unlimited: false };
const tank = (limits = {}, over = {}) => ({ ...base, holonomic: false, robot: { ...base.robot, drivetrain: 'tank' }, defaultConstraints: { ...LIMITS, ...limits }, ...over });

/** 40 in, a corner of `deg`, and 30 in; `handles` gives every leg straight control handles. */
function bent(deg, { handles = true, ...over } = {}) {
  const a = (deg * Math.PI) / 180;
  const at = (l) => ({ x: 60 + l * Math.cos(a), y: 60 + l * Math.sin(a) });
  const h = (p) => (handles ? p : null);
  return {
    ...newPath('Bent', base),
    waypoints: [
      { anchor: { x: 20, y: 60 }, prevControl: null, nextControl: h({ x: 33, y: 60 }) },
      { anchor: { x: 60, y: 60 }, prevControl: h({ x: 47, y: 60 }), nextControl: h(at(10)) },
      { anchor: at(30), prevControl: h(at(20)), nextControl: null },
    ],
    ...over,
  };
}

/** Seconds to move `way` from rest to rest, in steps: speed up while there is room to stop, else slow down. */
function stepped(way, maxVel, acc, dec) {
  const dt = 1e-5;
  let s = 0;
  let v = 0;
  let t = 0;
  while (s < way) {
    const next = Math.min(maxVel, v + acc * dt);
    v = s + next * dt + (next * next) / (2 * dec) <= way ? next : Math.max(v - dec * dt, dec * dt);
    s += v * dt;
    t += dt;
  }
  return t;
}
const LEGS = stepped(40, 40, 40, 40) + stepped(30, 40, 40, 40);

test('a tank takes as long at a corner as a drive that stops, turns on the spot, and drives on', () => {
  for (const handles of [true, false]) {
    for (const deg of [30, 90, 150, -90]) {
      const drive = LEGS + stepped(Math.abs(deg), 270, 540, 540);
      const plan = generateTrajectory(bent(deg, { handles }), tank()).totalTimeS;
      assert.ok(Math.abs(plan - drive) < 0.01, `${deg} deg, handles ${handles}: planned ${plan} s, driven ${drive} s`);
    }
  }
});

test('the turn keeps to the limits of the corner and to what the wheels can do', () => {
  const turn = (project, path = bent(90)) => {
    const tr = generateTrajectory(path, project);
    const k = tr.sampling.waypointSample[1];
    return tr.states[k].timeS - tr.states[k - 1].timeS;
  };
  const slow = tank({}, { robot: { ...tank().robot, maxWheelSpeedIn: 45, trackWidthIn: 60 } });
  const { wPhys } = physicalCaps(slow);
  assert.ok(wPhys < 100);
  assert.ok(Math.abs(turn(slow) - stepped(90, wPhys, 540, 540)) < 0.01, 'wheels');
  const zone = { name: 'Slow turn', minT: 0.9, maxT: 1.1, constraints: { ...LIMITS, maxAngVelDeg: 45 } };
  assert.ok(Math.abs(turn(tank(), bent(90, { constraintZones: [zone] })) - stepped(90, 45, 540, 540)) < 0.01, 'zone');
});

test('the robot stands at the corner while it turns, for both ways to face', () => {
  for (const reversed of [false, true]) {
    const tr = generateTrajectory(bent(90, { reversed }), tank());
    const add = reversed ? 180 : 0;
    const end = timeAtT(tr, 1);
    const turn = stepped(90, 270, 540, 540);
    for (const [t, rot] of [[end - turn + 0.005, 0], [end - turn / 2, 45], [end - 0.005, 90]]) {
      const s = sampleAt(tr, t);
      assert.ok(Math.hypot(s.x - 60, s.y - 60) < 1e-6, `at ${s.x}, ${s.y}`);
      assert.ok(Math.abs(shortestDeltaDeg(s.rotationDeg, rot + add)) < 3, `${s.rotationDeg} deg`);
    }
    for (let k = 1; k < tr.states.length; k++) assert.ok(tr.states[k].timeS >= tr.states[k - 1].timeS && tr.states[k].distIn >= tr.states[k - 1].distIn);
  }
});

test('the turn speeds up, stays below the limits, and slows down, and its speed is the one of its headings', () => {
  for (const [deg, project] of [[90, tank()], [-150, tank({ maxAngVelDeg: 120 })]]) {
    const tr = generateTrajectory(bent(deg), project);
    const k = tr.sampling.waypointSample[1];
    const [from, to] = [tr.states[k - 1].timeS, tr.states[k].timeS];
    const { maxAngVelDeg, maxAngAccDeg } = project.defaultConstraints;
    const dt = (to - from) / 1000;
    let last = sampleAt(tr, from);
    for (let i = 1; i < 1000; i++) {
      const s = sampleAt(tr, from + i * dt);
      assert.ok(Math.abs(s.angVelDeg) <= maxAngVelDeg + 1e-6 && Math.abs(s.angVelDeg - last.angVelDeg) <= maxAngAccDeg * dt * 1.001 + 1e-6);
      const mean = (s.angVelDeg + last.angVelDeg) / 2;
      assert.ok(Math.abs(shortestDeltaDeg(last.rotationDeg, s.rotationDeg) / dt - mean) < 1, `${i}`);
      last = s;
    }
    assert.equal(Math.sign(sampleAt(tr, (from + to) / 2).angVelDeg), Math.sign(deg));
  }
});

test('at a hook inside half an inch the robot turns on its way through it, and is nowhere the curve is not', () => {
  // the first handle points forward, and the curve turns back within the first samples
  const path = {
    ...newPath('Hook', base),
    waypoints: [
      { anchor: { x: 83.1, y: 46.7 }, prevControl: null, nextControl: { x: 87.9, y: 47 } },
      { anchor: { x: 44.7, y: 75.9 }, prevControl: { x: 33.1, y: 85.6 }, nextControl: null },
    ],
  };
  const tr = generateTrajectory(path, tank());
  const k = tr.sampling.samples.findIndex((s) => s.cusp);
  const [a, b] = [tr.states[k - 1], tr.states[k]];
  const turned = Math.abs(shortestDeltaDeg(a.rotationDeg, b.rotationDeg));
  assert.ok(turned > 90 && a.velIn === 0 && b.velIn === 0);
  assert.ok(Math.abs(b.timeS - a.timeS - stepped(turned, 270, 540, 540)) < 0.01);
  // halfway through the turn, it is halfway there: driven first and turned later, it would reach 0.3 in too far
  const s = sampleAt(tr, (a.timeS + b.timeS) / 2);
  assert.ok(Math.hypot(s.x - (a.x + b.x) / 2, s.y - (a.y + b.y) / 2) < 1e-6);
  assert.ok(Math.abs(shortestDeltaDeg(s.rotationDeg, a.rotationDeg + shortestDeltaDeg(a.rotationDeg, b.rotationDeg) / 2)) < 1e-6);
});

test('a mecanum and a swerve drive keep their times at a corner', () => {
  for (const drivetrain of ['mecanum', 'swerve']) {
    const project = tank({}, { holonomic: true, robot: { ...base.robot, drivetrain } });
    const tr = generateTrajectory(bent(90), project);
    assert.ok(Math.abs(tr.totalTimeS - LEGS) < 0.01, `${drivetrain}: ${tr.totalTimeS} s`);
    assert.equal(new Set(tr.states.map((s) => s.distIn)).size, tr.states.length);
  }
});

test('a turn on the spot beside an obstacle is reported for as long as it lasts', () => {
  // only the corners of the robot reach the box, in the middle of the turn
  const r = base.robot;
  const half = Math.max(r.lengthIn, r.widthIn) / 2 + r.bumperIn;
  const box = { id: 'k', name: 'Box', shape: { type: 'rect', cx: 60, cy: 60 - half - 6, w: 6, h: 10, rotationDeg: 0 }, marginIn: 0, alliance: 'both', autoOnly: false, enabled: true };
  const project = tank({}, { keepOut: [box] });
  const issues = checkTrajectory(generateTrajectory(bent(90), project), 'Bent', project, 'red').filter((i) => i.obstacleId === 'k');
  assert.equal(issues.length, 1);
  assert.ok(issues[0].durationS > 0.05, `${issues[0].durationS} s`);
});
