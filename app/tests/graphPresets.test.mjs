// Graph presets (src/widgets/basic/graphPresets.ts; MECHANISM-TOOLS-SPEC §4.6.1, item 7a plan A2b): every line is found
// by role in its mechanism group, never by a name the app guesses; the older built-in names count only in their own
// group; two mechanism groups each get their own lines; applied volts go on the right axis; the setpoint is dashed and
// stepped; the window is 5 s.  Fixtures are generic (Lift, Arm, Launcher); no team's names.  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_AT_SPEED_BAND,
  PRESET_LINES,
  PRESET_WINDOW_SEC,
  atSpeedBands,
  characterization,
  defaultMechanismGroup,
  errorAndOutput,
  flywheelResponse,
  graphPreset,
  mechanismGroups,
  mechanismResponse,
  presetCard,
  presetKeyLine,
  presetSampleLines,
  presetTopic,
  sampleColumnFor,
  velocityAndCurrent,
} from '../src/widgets/basic/graphPresets.ts';
import { effectiveConfig } from '../src/dashboard/roleBind.ts';

/** A topic map from [name, type, meta?] rows. */
function topics(rows) {
  const out = {};
  for (const [name, type, meta] of rows) out[name] = { name, type, writable: false, ...(meta ? { meta } : {}) };
  return out;
}

/** The topics KineticMechanism publishes for one group (its leaf names are the robot's business, not the app's). */
function mechanism(group, { goal = true, volts = true, extra = [] } = {}) {
  const rows = [
    [`${group}/Setpoint`, 'double', { role: 'setpoint', group }],
    [`${group}/Measured`, 'double', { role: 'measured', group }],
    [`${group}/Output`, 'double', { role: 'output', group }],
    [`${group}/Error`, 'double', { role: 'error', group }],
    [`${group}/Velocity`, 'double', { role: 'velocity', group }],
    [`${group}/AtTarget`, 'boolean', { role: 'atTarget', group }],
  ];
  if (goal) rows.push([`${group}/Goal`, 'double', { role: 'goal', group }]);
  if (volts) rows.push([`${group}/AppliedVolts`, 'double', { role: 'appliedVolts', group, units: 'V' }]);
  return [...rows, ...extra];
}

// Two mechanisms whose topic names say nothing an app could guess from: only the roles tell them apart.
const TWO = topics([
  ...mechanism('Lift').map(([n, t, m]) => [n.replace('Lift/', 'Slides/a'), t, m]),
  ...mechanism('Arm', { goal: false }).map(([n, t, m]) => [n.replace('Arm/', 'Wrist/b'), t, m]),
  ['Robot/Battery', 'double', { role: 'batteryVolts' }],
]);

test('mechanismResponse: setpoint (dashed, stepped), goal, measured, and applied volts on the right axis, by role', () => {
  const cfg = mechanismResponse(TWO, 'Lift');
  assert.equal(cfg.windowSec, PRESET_WINDOW_SEC);
  assert.equal(PRESET_WINDOW_SEC, 5);
  assert.deepEqual(cfg.series, [
    { topic: 'Slides/aSetpoint', label: 'Setpoint', dashed: true, stepped: true },
    { topic: 'Slides/aGoal', label: 'Goal' },
    { topic: 'Slides/aMeasured', label: 'Measured' },
    { topic: 'Slides/aAppliedVolts', label: 'Applied volts', axis: 'right' },
  ]);
  assert.equal(cfg.rightLabel, 'Volts');
  assert.equal(cfg.zeroLine, undefined);
});

test('two mechanism groups: each preset reads only its own group, whatever the names', () => {
  assert.deepEqual(mechanismGroups(TWO), ['Arm', 'Lift']);
  const arm = mechanismResponse(TWO, 'Arm');
  // The arm sends no goal: that line is left out (not an empty line), and nothing comes from the lift.
  assert.deepEqual(
    arm.series.map((s) => s.topic),
    ['Wrist/bSetpoint', 'Wrist/bMeasured', 'Wrist/bAppliedVolts'],
  );
  // The group matches case-insensitively, as every role lookup does.
  assert.deepEqual(mechanismResponse(TWO, 'lift').series.map((s) => s.topic), mechanismResponse(TWO, 'Lift').series.map((s) => s.topic));
  // No group: the first mechanism group (sorted).
  assert.equal(defaultMechanismGroup(TWO), 'Arm');
  assert.deepEqual(mechanismResponse(TWO), arm);
});

test('applied volts always go on the right axis; a graph without them has no right axis title', () => {
  for (const id of Object.keys(PRESET_LINES)) {
    for (const line of PRESET_LINES[id]) if (line.role === 'appliedVolts') assert.equal(line.axis, 'right', `${id} ${line.label}`);
    // Every preset has exactly one key line, and the setpoint (when there is one) is dashed and stepped.
    assert.equal(PRESET_LINES[id].filter((l) => l.key).length, 1, id);
    for (const line of PRESET_LINES[id]) if (line.role === 'setpoint') assert.ok(line.dashed && line.stepped, id);
  }
  const noVolts = topics(mechanism('Lift', { volts: false }));
  const cfg = mechanismResponse(noVolts, 'Lift');
  assert.ok(cfg.series.every((s) => s.axis !== 'right'));
  assert.equal(cfg.rightLabel, undefined);
});

test('without roles: the older built-in names count, but only in their own group', () => {
  // A robot from before roles (the original simulator): Shooter/TargetTps and Shooter/VelocityTps.
  const old = topics([
    ['Shooter/TargetTps', 'double'],
    ['Shooter/VelocityTps', 'double'],
    ['Lift/Setpoint', 'double'],
    ['Lift/Measured', 'double'],
  ]);
  assert.equal(defaultMechanismGroup(old), 'Shooter');
  assert.deepEqual(mechanismResponse(old, 'Shooter').series, [
    { topic: 'Shooter/TargetTps', label: 'Setpoint', dashed: true, stepped: true },
    { topic: 'Shooter/VelocityTps', label: 'Measured' },
  ]);
  assert.deepEqual(flywheelResponse(old).series.map((s) => s.label), ['Target', 'Actual']);
  // Never by name: Lift/Setpoint and Lift/Measured have no role and are not built-in names, so the Lift has no graph,
  // and the Shooter's built-in names are never borrowed for it.
  assert.deepEqual(mechanismResponse(old, 'Lift').series, []);
  assert.equal(presetTopic(old, 'setpoint', 'Lift'), '');
  // No roles and no built-in names at all: nothing.
  assert.deepEqual(mechanismResponse(topics([['Lift/Setpoint', 'double'], ['Lift/Measured', 'double']])).series, []);
  // A role topic wins over the built-in name in the same group.
  const both = topics([
    ['Shooter/TargetTps', 'double'],
    ['Shooter/VelocityTps', 'double'],
    ['Shooter/Speed', 'double', { role: 'measured', group: 'Shooter' }],
  ]);
  assert.equal(presetTopic(both, 'measured', 'Shooter'), 'Shooter/Speed');
  assert.equal(presetTopic(both, 'setpoint', 'Shooter'), 'Shooter/TargetTps');
});

test('a group without its key line has no graph (the card says what is missing)', () => {
  const setpointOnly = topics([['Lift/Target', 'double', { role: 'setpoint', group: 'Lift' }]]);
  assert.deepEqual(mechanismResponse(setpointOnly, 'Lift').series, []);
  assert.deepEqual(mechanismGroups(setpointOnly), []);
  assert.deepEqual(graphPreset('mechanismResponse', {}, undefined), { series: [], windowSec: 5 });
});

test('the other presets: error with a zero line and output power; velocity and current; velocity and volts', () => {
  const t = topics(mechanism('Launcher', { extra: [['Launcher/Amps', 'double', { role: 'current', group: 'Launcher' }]] }));
  const eo = errorAndOutput(t, 'Launcher');
  assert.equal(eo.zeroLine, true);
  assert.equal(eo.rightLabel, 'Power');
  assert.deepEqual(eo.series, [
    { topic: 'Launcher/Error', label: 'Error' },
    { topic: 'Launcher/Output', label: 'Output power', axis: 'right' },
  ]);
  const vc = velocityAndCurrent(t, 'Launcher');
  assert.equal(vc.rightLabel, 'Amps');
  assert.deepEqual(vc.series.map((s) => [s.topic, s.axis ?? 'left']), [['Launcher/Velocity', 'left'], ['Launcher/Amps', 'right']]);
  const ch = characterization(t, 'Launcher');
  assert.deepEqual(ch.series.map((s) => [s.topic, s.axis ?? 'left']), [['Launcher/Velocity', 'left'], ['Launcher/AppliedVolts', 'right']]);
});

test('flywheelResponse: the at-speed band follows the target line through TimeChart bands', () => {
  const t = topics(mechanism('Launcher'));
  const fw = flywheelResponse(t, 'Launcher');
  assert.deepEqual(fw.series[0], { topic: 'Launcher/Setpoint', label: 'Target', dashed: true, stepped: true });
  assert.deepEqual(fw.band, { topic: 'Launcher/Setpoint', ...DEFAULT_AT_SPEED_BAND });
  assert.deepEqual(atSpeedBands(1200, fw.band), [{ from: 1140, to: 1260, color: 'var(--go-soft)' }]);
  // A floor wider than the fraction; a negative target; a target at rest or not a number has no band.
  assert.deepEqual(atSpeedBands(-100, { frac: 0.05, floor: 20 }, 'red'), [{ from: -120, to: -80, color: 'red' }]);
  assert.deepEqual(atSpeedBands('300', { frac: 0.1, floor: 0 }), [{ from: 270, to: 330, color: 'var(--go-soft)' }]);
  for (const v of [0, undefined, null, NaN, 'abc', '', true]) assert.deepEqual(atSpeedBands(v, fw.band), [], String(v));
  // No target line: the band has no topic.
  const noTarget = topics([['Launcher/Speed', 'double', { role: 'measured', group: 'Launcher' }]]);
  assert.equal(flywheelResponse(noTarget, 'Launcher').band.topic, '');
});

test('presetCard: the same lines as role binds in one group, the key line required', () => {
  const { config, roles } = presetCard('mechanismResponse', 'Lift');
  assert.deepEqual(config, {
    series: [
      { topic: '', label: 'Setpoint', dashed: true, stepped: true },
      { topic: '', label: 'Goal' },
      { topic: '', label: 'Measured' },
      { topic: '', label: 'Applied volts', axis: 'right' },
    ],
    windowSec: 5,
    rightLabel: 'Volts',
  });
  assert.deepEqual(roles, [
    { key: 'series.0.topic', bind: 'mechanism', role: 'setpoint', group: 'Lift', optional: true },
    { key: 'series.1.topic', bind: 'mechanism', role: 'goal', group: 'Lift', optional: true },
    { key: 'series.2.topic', bind: 'mechanism', role: 'measured', group: 'Lift' },
    { key: 'series.3.topic', bind: 'mechanism', role: 'appliedVolts', group: 'Lift', optional: true },
  ]);
  assert.equal(presetKeyLine('mechanismResponse'), 'series.2.topic');
  // The role-binding host (DEFAULT-TABS-SPEC §2.1) fills the card with the group's lines on any robot.
  const eff = effectiveConfig({ ...config, roles }, { topics: TWO });
  assert.equal(eff.state, 'resolved');
  assert.deepEqual(eff.config.series.map((s) => s.topic), ['Slides/aSetpoint', 'Slides/aGoal', 'Slides/aMeasured', 'Slides/aAppliedVolts']);
  const arm = presetCard('mechanismResponse', 'Arm');
  const effArm = effectiveConfig({ ...arm.config, roles: arm.roles }, { topics: TWO });
  // The arm sends no goal: that line stays empty (the Graph card draws only lines with a topic).
  assert.deepEqual(effArm.config.series.map((s) => s.topic), ['Wrist/bSetpoint', '', 'Wrist/bMeasured', 'Wrist/bAppliedVolts']);
  // A robot without the group: the card is unresolved (it shows what is missing), never another group's lines.
  const other = effectiveConfig({ ...config, roles }, { topics: topics(mechanism('Arm')) });
  assert.equal(other.state, 'unresolved');
  assert.deepEqual(other.config.series.map((s) => s.topic), ['', '', '', '']);
});

test('test samples: a preset line maps to a sample column; the setpoint has none', () => {
  const cols = ['tNanos', 'power', 'batteryVolts', 'appliedVolts', 'position', 'velocity', 'aux1', 'aux2'];
  assert.equal(sampleColumnFor('measured', false), 'position');
  assert.equal(sampleColumnFor('measured', true), 'velocity');
  assert.equal(sampleColumnFor('output', false), 'power');
  assert.equal(sampleColumnFor('setpoint', false), undefined);
  assert.deepEqual(
    presetSampleLines('mechanismResponse', cols, false).map((l) => [l.line.role, cols[l.column], l.line.axis ?? 'left']),
    [['measured', 'position', 'left'], ['appliedVolts', 'appliedVolts', 'right']],
  );
  assert.deepEqual(
    presetSampleLines('characterization', cols, true).map((l) => [l.line.role, cols[l.column]]),
    [['velocity', 'velocity'], ['appliedVolts', 'appliedVolts']],
  );
  assert.deepEqual(presetSampleLines('mechanismResponse', null, false), []);
  assert.deepEqual(presetSampleLines('mechanismResponse', ['tNanos'], false), []);
});
