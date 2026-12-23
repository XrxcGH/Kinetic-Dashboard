// Lower-bound path time (R22): never longer than the planner's own time, over a range of made-up paths, robots, and
// limits; only speed is raised (the path's acceleration limits stay).
// Run: npm test   (node --test; the .ts modules run with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, newPath } from '../../src/autobuilder/model.ts';
import { lowerBoundTimeS } from '../../src/autobuilder/math/lowerBound.ts';
import { generateTrajectory } from '../../src/autobuilder/math/trajectory.ts';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const plannerS = (path, project) => generateTrajectory(path, project).totalTimeS;

/** A straight path of `length` in that starts and ends stopped and does not turn. */
function straight(length, limits, patch = {}) {
  const p = newPath('Line', defaultProject());
  return {
    ...p,
    waypoints: [
      { anchor: { x: 0, y: 0 }, prevControl: null, nextControl: { x: length / 3, y: 0 } },
      { anchor: { x: length, y: 0 }, prevControl: { x: (2 * length) / 3, y: 0 }, nextControl: null },
    ],
    idealStartingState: { velocityIn: 0, rotationDeg: 0 },
    goalEndState: { velocityIn: 0, rotationDeg: 0 },
    useDefaultConstraints: false,
    globalConstraints: { ...defaultProject().defaultConstraints, ...limits },
    ...patch,
  };
}
function withRobot(robot, patch = {}) {
  const d = defaultProject();
  return { ...d, ...patch, robot: { ...d.robot, ...robot } };
}

test('straight line: the trapezoid at the top wheel speed with the path\'s own acceleration and braking', () => {
  const project = withRobot({ maxWheelSpeedIn: 60 });
  // 60 in/s at 40 in/s²: 45 in to speed up, 45 in to brake, 30 in at 60 in/s
  near(lowerBoundTimeS(straight(120, { maxVelIn: 20, maxAccIn: 40, maxDecIn: null }), project), 1.5 + 0.5 + 1.5);
  // braking at 20 in/s²: 45 in up, 90 in down, 65 in at 60 in/s
  near(lowerBoundTimeS(straight(200, { maxVelIn: 20, maxAccIn: 40, maxDecIn: 20 }), project), 1.5 + 65 / 60 + 3);
  // never reaches the top speed: 2·sqrt(d/a)
  near(lowerBoundTimeS(straight(40, { maxVelIn: 20, maxAccIn: 40, maxDecIn: null }), project), 2);
});

test('the full wheel speed counts: batteryScale and a path speed above the robot change nothing', () => {
  const p = straight(120, { maxVelIn: 20, maxAccIn: 40 });
  const full = lowerBoundTimeS(p, withRobot({ maxWheelSpeedIn: 60 }));
  assert.equal(lowerBoundTimeS(p, withRobot({ maxWheelSpeedIn: 60 }, { batteryScale: 0.6 })), full);
  assert.equal(lowerBoundTimeS(straight(120, { maxVelIn: 500, maxAccIn: 40 }), withRobot({ maxWheelSpeedIn: 60 })), full);
});

test('acceleration, sideways, and turn-acceleration limits still count; the turn-speed limit does not', () => {
  const project = withRobot({ maxWheelSpeedIn: 60 });
  const turn = (limits) => straight(60, { maxVelIn: 30, maxAccIn: 40, maxAngVelDeg: 90, maxAngAccDeg: 200, ...limits }, { holonomic: true, goalEndState: { velocityIn: 0, rotationDeg: 170 } });
  const base = lowerBoundTimeS(turn({}), project);
  assert.equal(lowerBoundTimeS(turn({ maxAngVelDeg: 45 }), project), base);
  assert.ok(lowerBoundTimeS(turn({ maxAngAccDeg: 50 }), project) > base);
  assert.ok(lowerBoundTimeS(straight(60, { maxAccIn: 10 }), project) > lowerBoundTimeS(straight(60, { maxAccIn: 40 }), project));
  const curve = (cent) => {
    const p = straight(60, { maxAccIn: 80, maxCentripetalIn: cent });
    p.waypoints = [
      { anchor: { x: 0, y: 0 }, prevControl: null, nextControl: { x: 30, y: 0 } },
      { anchor: { x: 40, y: 40 }, prevControl: { x: 40, y: 10 }, nextControl: null },
    ];
    return p;
  };
  assert.ok(lowerBoundTimeS(curve(10), project) > lowerBoundTimeS(curve(80), project));
});

test('the bound is never longer than the planner\'s time, over a range of paths, robots, and limits', () => {
  let seed = 11;
  const rnd = (lo, hi) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return lo + ((hi - lo) * seed) / 2147483648;
  };
  const chance = (p) => rnd(0, 1) < p;
  const limits = () => ({
    maxVelIn: rnd(5, 120),
    maxAccIn: rnd(10, 150),
    maxDecIn: chance(0.5) ? rnd(10, 150) : null,
    maxAngVelDeg: rnd(30, 720),
    maxAngAccDeg: rnd(60, 1500),
    maxCentripetalIn: chance(0.5) ? rnd(5, 150) : null,
    unlimited: chance(0.1),
  });
  let faster = 0;
  const RUNS = 600;
  for (let r = 0; r < RUNS; r++) {
    const drivetrain = ['mecanum', 'swerve', 'tank'][Math.floor(rnd(0, 3))];
    const holonomic = drivetrain !== 'tank';
    const project = withRobot(
      { drivetrain, maxWheelSpeedIn: rnd(20, 120), trackWidthIn: rnd(8, 18), wheelbaseIn: rnd(8, 18) },
      { holonomic, batteryScale: chance(0.5) ? 1 : rnd(0.5, 1), defaultConstraints: limits() },
    );
    const n = 2 + Math.floor(rnd(0, 4));
    const waypoints = Array.from({ length: n }, (_, i) => {
      const anchor = { x: rnd(5, 136), y: rnd(5, 136) };
      const h = rnd(0, 2 * Math.PI);
      const at = (a, d) => ({ x: anchor.x + Math.cos(a) * d, y: anchor.y + Math.sin(a) * d });
      const out = chance(0.2) ? h + rnd(0.1, 3) : h; // some corners
      return {
        anchor,
        prevControl: i === 0 || chance(0.1) ? null : at(h, -rnd(1, 40)),
        nextControl: i === n - 1 || chance(0.1) ? null : at(out, rnd(1, 40)),
      };
    });
    const minT = rnd(0, n - 1);
    const path = {
      ...newPath('Random', project),
      waypoints,
      holonomic,
      reversed: chance(0.3),
      useDefaultConstraints: chance(0.5),
      globalConstraints: limits(),
      idealStartingState: { velocityIn: chance(0.3) ? rnd(0, 80) : 0, rotationDeg: rnd(-180, 180) },
      goalEndState: { velocityIn: chance(0.3) ? rnd(0, 80) : 0, rotationDeg: rnd(-180, 180) },
      rotationTargets: chance(0.4) ? [{ t: rnd(0, n - 1), rotationDeg: rnd(-180, 180) }] : [],
      constraintZones: chance(0.5) ? [{ name: 'Zone', minT, maxT: rnd(minT, n - 1), constraints: limits() }] : [],
    };
    const before = structuredClone({ path, project });
    const planner = plannerS(path, project);
    const bound = lowerBoundTimeS(path, project);
    assert.ok(Number.isFinite(bound) && bound > 0, `run ${r}: ${bound}`);
    assert.ok(bound <= planner, `run ${r}: bound ${bound} s is longer than the planner's ${planner} s`);
    if (bound < planner) faster++;
    assert.deepEqual({ path, project }, before, 'the inputs are not mutated');
  }
  assert.ok(faster > RUNS / 2, `the bound was shorter in only ${faster} runs`);
});

test('an invalid path or limit gives the planner\'s own message', () => {
  const project = defaultProject();
  for (const p of [
    straight(60, { maxVelIn: 0 }),
    straight(60, { maxAngVelDeg: Infinity }),
    straight(60, { maxAccIn: -1 }),
    straight(0.01, {}),
  ]) {
    let message = '';
    try {
      plannerS(p, project);
    } catch (e) {
      message = e.message;
    }
    assert.ok(message);
    assert.throws(() => lowerBoundTimeS(p, project), { message });
  }
});
