// Unit tests for src/pages/logs/preferredSeries.ts: which topics a recording opens with on the plot (item 5 R4).
// Fixtures are generic; no team's names except the legacy simulator names the fallback exists for.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEGACY_PREFERRED, preferredSeries } from '../src/pages/logs/preferredSeries.ts';
import { shooterGroup } from '../src/robot/roles.ts';

const stat = (name, role, group) => ({ name, ...(role ? { role } : {}), ...(group ? { group } : {}) });

test('roles: the shooter group measured and setpoint, then the battery, under any names', () => {
  const stats = [
    stat('Arm/Angle', 'measured', 'Arm'),
    stat('Arm/Target', 'setpoint', 'Arm'),
    stat('Launcher/Rpm', 'measured', 'Launcher'),
    stat('Launcher/RpmGoal', 'setpoint', 'Launcher'),
    stat('Power/Volts', 'batteryVolts'),
    stat('Drive/HeadingDeg', 'heading', 'Drive'),
  ];
  assert.deepEqual(preferredSeries(stats), ['Launcher/Rpm', 'Launcher/RpmGoal', 'Power/Volts']);
});

test('roles: a lone arm group is not a shooter, so only the battery is picked', () => {
  const stats = [stat('Arm/Angle', 'measured', 'Arm'), stat('Arm/Target', 'setpoint', 'Arm'), stat('Hub/Voltage', 'batteryVolts')];
  assert.deepEqual(preferredSeries(stats), ['Hub/Voltage']);
});

test('roles: the group match is case-insensitive and the shortest name wins', () => {
  const stats = [
    stat('Flywheel/VelocityFiltered', 'measured', 'flywheel'),
    stat('Flywheel/Velocity', 'measured', 'Flywheel'),
    stat('Flywheel/Goal', 'setpoint', 'Flywheel'),
  ];
  assert.deepEqual(preferredSeries(stats), ['Flywheel/Velocity', 'Flywheel/Goal']);
});

test('legacy names: a recording made before roles existed', () => {
  const stats = [stat('Robot/Battery'), stat('Shooter/TargetTps'), stat('Shooter/VelocityTps'), stat('HW/fl/power')];
  assert.deepEqual(preferredSeries(stats), [...LEGACY_PREFERRED]);
});

test('legacy names fill a slot the roles leave empty', () => {
  const stats = [stat('Launcher/Rpm', 'measured', 'Launcher'), stat('Shooter/TargetTps'), stat('Robot/Battery')];
  assert.deepEqual(preferredSeries(stats), ['Launcher/Rpm', 'Shooter/TargetTps', 'Robot/Battery']);
});

test('a role topic wins over the legacy name for the same slot', () => {
  const stats = [stat('Robot/Battery'), stat('Robot/BatteryFiltered', 'batteryVolts')];
  assert.deepEqual(preferredSeries(stats), ['Robot/BatteryFiltered']);
});

test('none: nothing preferred in the recording', () => {
  assert.deepEqual(preferredSeries([]), []);
  assert.deepEqual(preferredSeries([stat('HW/fl/power'), stat('Arm/Angle', 'measured', 'Arm')]), []);
});

test('the shooter group matches the live rule (roles.ts shooterGroup), groups differing only in case count once', () => {
  const stats = [
    stat('launcher/Speed', 'measured', 'launcher'),
    stat('Shooter/Speed', 'measured', 'Shooter'),
    stat('Shooter/Goal', 'setpoint', 'Shooter'),
    stat('SHOOTER/Extra', 'measured', 'SHOOTER'),
  ];
  const topics = Object.fromEntries(
    stats.map((s) => [s.name, { name: s.name, type: 'double', writable: false, meta: { role: s.role, group: s.group } }]),
  );
  assert.equal(shooterGroup(topics), 'Shooter');
  assert.deepEqual(preferredSeries(stats), ['SHOOTER/Extra', 'Shooter/Goal']);
});
