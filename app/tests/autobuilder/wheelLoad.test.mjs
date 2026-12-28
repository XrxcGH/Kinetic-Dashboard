// The Issues list's warning for a mecanum path that needs more than the wheels' top speed (math/wheelLoad.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { defaultProject, newPath } from '../../src/autobuilder/model.ts';
import { parsePathText, parseProjectText } from '../../src/autobuilder/modelParse.ts';
import { wheelOverload, wheelOverloadText } from '../../src/autobuilder/math/wheelLoad.ts';
import { generateTrajectory } from '../../src/autobuilder/math/trajectory.ts';

const FAST = { maxVelIn: 60, maxAccIn: 100, maxDecIn: null };

/** The load of a straight 120 in path that travels at `travelDeg` while the robot faces `faceDeg`, then `endFaceDeg`. */
function load(travelDeg, faceDeg, robot = {}, limits = FAST, endFaceDeg = faceDeg) {
  const d = defaultProject();
  const project = { ...d, robot: { ...d.robot, drivetrain: 'mecanum', maxWheelSpeedIn: 60, ...robot } };
  const a = (travelDeg * Math.PI) / 180;
  const at = (len) => ({ x: 20 + len * Math.cos(a), y: 20 + len * Math.sin(a) });
  const path = {
    ...newPath('Line', project),
    waypoints: [
      { anchor: at(0), prevControl: null, nextControl: at(40) },
      { anchor: at(120), prevControl: at(80), nextControl: null },
    ],
    idealStartingState: { velocityIn: 0, rotationDeg: faceDeg },
    goalEndState: { velocityIn: 0, rotationDeg: endFaceDeg },
    useDefaultConstraints: false,
    globalConstraints: { ...d.defaultConstraints, ...limits },
  };
  return wheelOverload(generateTrajectory(path, project), project);
}

test('forward, backward, and sideways at the top wheel speed are fine; a diagonal needs 141%', () => {
  for (const face of [0, 180, 90, -90]) assert.equal(load(0, face), null, `facing ${face}`);
  for (const face of [45, -45, 135, -135]) assert.ok(Math.abs(load(0, face).share - Math.SQRT2) < 0.001, `facing ${face}`);
  assert.ok(Math.abs(load(45, 0).share - Math.SQRT2) < 0.001);
  assert.equal(wheelOverloadText(load(45, 0)), "This path needs 141% of the wheels' top speed, so the robot will fall behind it");
});

test('a slow diagonal is fine, and a turn on the way counts', () => {
  assert.equal(load(45, 0, {}, { ...FAST, maxVelIn: 42 }), null);
  assert.ok(load(0, 0, {}, FAST, 90).share > 1.02);
});

test('the strafe multiplier raises the sideways share', () => {
  assert.ok(Math.abs(load(90, 0, { strafeMultiplier: 1.2 }).share - 1.2) < 0.001);
});

test('only mecanum robots are checked', () => {
  for (const drivetrain of ['swerve', 'xdrive']) assert.equal(load(45, 0, { drivetrain }), null);
});

test('the simulator’s example paths ask no more than its wheels can do', () => {
  const dir = new URL('../../../robot/sim/assets/kinetic/', import.meta.url);
  const project = parseProjectText(readFileSync(new URL('kinetic.project.json', dir), 'utf8')).value;
  const names = readdirSync(new URL('paths/', dir));
  assert.ok(names.length >= 4);
  for (const n of names) {
    const path = parsePathText(readFileSync(new URL(`paths/${encodeURIComponent(n)}`, dir), 'utf8')).value;
    // Also with the path's own limits, for a team that turns off the project defaults.
    for (const useDefaultConstraints of [true, false])
      assert.equal(wheelOverload(generateTrajectory({ ...path, useDefaultConstraints }, project), project), null, n);
  }
});
