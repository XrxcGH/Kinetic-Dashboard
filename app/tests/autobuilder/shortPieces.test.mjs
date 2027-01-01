// A piece of half an inch or less between two stops is driven, and a tank turns on the spot where a curve turns back on
// itself beside a corner.  The same paths and times as robot/test/com/kinetic/auto/KineticTrajectoryTest.java.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, newPath } from '../../src/autobuilder/model.ts';
import { generateTrajectory, sampleAt, shortestDeltaDeg } from '../../src/autobuilder/math/trajectory.ts';

const base = defaultProject();
const LIMITS = { maxVelIn: 40, maxAccIn: 40, maxDecIn: null, maxAngVelDeg: 270, maxAngAccDeg: 540, maxCentripetalIn: null, unlimited: false };
const drive = (drivetrain) => ({
  ...base,
  holonomic: drivetrain !== 'tank',
  batteryScale: 1,
  robot: { ...base.robot, drivetrain, trackWidthIn: 14, wheelbaseIn: 14, maxWheelSpeedIn: 80 },
  defaultConstraints: LIMITS,
});
const p = (x, y) => ({ x, y });
const points = (...rows) => ({ ...newPath('P', base), waypoints: rows.map(([anchor, prevControl = null, nextControl = null]) => ({ anchor, prevControl, nextControl })) });
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a}, not ${b}`);

test('a short piece between two stops is driven, on every drivetrain', () => {
  const turn = 2 * Math.sqrt(90 / 540);
  const leg = 2 * Math.sqrt(30 / 40);
  for (const drivetrain of ['mecanum', 'swerve', 'tank']) {
    for (const d of [0.2, 0.5]) {
      const way = 2 * Math.sqrt(d / 40);
      const cases = [
        ['before the end', points([p(40, 40)], [p(70, 40)], [p(70, 40 + d)]), leg + way, 1],
        ['after the start', points([p(40, 40)], [p(40, 40 + d)], [p(70, 40 + d)]), leg + way, 1],
        ['between two corners', points([p(40, 40)], [p(70, 40)], [p(70, 40 + d)], [p(40, 40 + d)]), 2 * leg + way, 2],
        ['a whole path', points([p(40, 40)], [p(40 + d, 40)]), way, 0],
      ];
      for (const [what, path, time, corners] of cases) {
        const name = `${drivetrain}, ${d} in ${what}`;
        const tr = generateTrajectory(path, drive(drivetrain));
        const T = tr.totalTimeS;
        near(T, time + (drivetrain === 'tank' ? corners * turn : 0), 1e-6, name);
        let last = sampleAt(tr, 0);
        for (let t = 0.001; t < T + 0.001; t += 0.001) {
          const s = sampleAt(tr, t);
          const step = Math.hypot(s.x - last.x, s.y - last.y);
          assert.ok(step <= 0.041, `${name}: a jump of ${step} in at ${t} s`);
          near(step, ((s.velIn + last.velIn) / 2) * (s.timeS - last.timeS), 1e-4, `${name} at ${t} s`);
          last = s;
        }
        const end = path.waypoints.at(-1).anchor;
        near(Math.hypot(last.x - end.x, last.y - end.y), 0, 1e-9, `${name}: from the last waypoint`);
      }
    }
  }
});

test('a tank turns on the spot where a curve turns back on itself right beside a corner', () => {
  for (const [prev, next, time] of [
    [p(72, 60.01), p(70, 70), 5.440115327],
    [p(60, 60), p(70.01, 58), 5.437516356],
  ]) {
    const tr = generateTrajectory(points([p(40, 60), null, p(50, 60)], [p(70, 60), prev, next], [p(70, 90), p(70, 80)]), drive('tank'));
    near(tr.totalTimeS, time, 1e-6, 'total');
    let turns = 0;
    for (let k = 1; k < tr.states.length; k++) {
      const [a, b] = [tr.states[k - 1], tr.states[k]];
      const deg = Math.abs(shortestDeltaDeg(a.rotationDeg, b.rotationDeg));
      if (deg <= 45) continue;
      turns++;
      near(b.timeS - a.timeS, deg <= 135 ? 2 * Math.sqrt(deg / 540) : deg / 270 + 0.5, 1e-9, `a turn of ${deg} deg`);
      assert.equal(a.velIn + b.velIn, 0);
    }
    assert.equal(turns, 2);
  }
});
test('very short handles do not slow a short piece to a creep, and a tight arc stays slowed', () => {
  const k = 0.5522847498 * 0.25;
  const flat = (h) => points([p(40, 40), null, p(40 + h, 40 + h)], [p(40.4, 40), p(40.4 - h, 40 + h)]);
  for (const [what, path, time] of [
    ['handles of 0.003 in', flat(0.002), 0.200014266],
    ['handles of 0.1 in', flat(0.07), 0.205421323],
    ['a handle just off the line', points([p(40, 40)], [p(70, 40), null, p(70, 40.1)], [p(70, 40.3), p(70.005, 40.295)]), 1.905310008],
    // a quarter circle of 0.25 in: the middle bends as much as the ends
    ['a tight arc', points([p(40, 40), null, p(40 + k, 40)], [p(40.25, 40.25), p(40.25, 40.25 - k)]), 0.245719906],
  ]) near(generateTrajectory(path, drive('mecanum')).totalTimeS, time, 1e-6, what);
});
