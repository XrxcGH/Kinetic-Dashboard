// Unit tests for src/dashboard/roleBind.ts: how a default-tab card finds its data by itself (DEFAULT-TABS-SPEC §2.1,
// test U2).  Fixtures are generic: older names the simulator and older libraries publish, a robot that uses roles with
// its own names, and unlabeled topics.  No team's names.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BIND_CATALOG,
  BIND_IDS,
  VISION_ROLES,
  configTopics,
  effectiveConfig,
  emptyValue,
  isBindId,
  isEmptyValue,
  isRoleKey,
  looksLikeGamePiece,
  looksLikeHeading,
  nameWords,
  readKey,
  readRoles,
  resolveBind,
  resolveRoles,
} from '../src/dashboard/roleBind.ts';
import { VISION_ROLES as ROLES_VISION } from '../src/robot/roles.ts';
import { mainPoseTopic } from '../src/robot/poseRank.ts';
import { DEFAULT_TAB_DEFS, slotDef } from '../src/dashboard/defaultTabDefs.ts';

/** A topic map from [name, type, meta?, extra?] rows. */
function topics(rows) {
  const out = {};
  for (const [name, type, meta, extra] of rows) out[name] = { name, type, writable: false, ...(meta ? { meta } : {}), ...(extra ?? {}) };
  return out;
}

const src = (rows, tunables) => ({ topics: topics(rows), ...(tunables ? { tunables } : {}) });
const one = (s, bind) => resolveBind(s, bind, new Map());
const valueOf = (r) => (r ? r.value : null);

/** The slot's saved config and binds, as defaultLayout.ts writes them (keys empty, binds in config.roles). */
function slotConfig(id) {
  const s = slotDef(id);
  assert.ok(s, `slot ${id} exists`);
  return { ...structuredClone(s.config ?? {}), roles: structuredClone(s.roles ?? []) };
}

// Older names only (simulator-shaped, from before roles existed).
const LEGACY = [
  ['Robot/Battery', 'double'],
  ['Robot/Status', 'string'],
  ['Robot/StatusLevel', 'string'],
  ['Limelight/valid', 'boolean'],
  ['Limelight/tagCount', 'double'],
  ['Shooter/VelocityTps', 'double'],
  ['Shooter/TargetTps', 'double'],
  ['Shooter/AtSpeed', 'boolean'],
  ['Drive/HeadingDeg', 'double'],
];

// Roles with names no default knows.
const ROLES_ONLY = [
  ['Bot/Volts', 'double', { role: 'batteryVolts' }],
  ['Claw/Holding', 'boolean', { role: 'gamePiece', group: 'Claw' }],
  ['Arm/Pos', 'double', { role: 'measured', group: 'Arm' }],
  ['Arm/Goal', 'double', { role: 'setpoint', group: 'Arm' }],
  ['Arm/Done', 'boolean', { role: 'atTarget', group: 'Arm' }],
  ['Cam/seen', 'boolean', { role: 'visionValid', group: 'Cam' }],
  ['Cam/tags', 'double', { role: 'tagCount', group: 'Cam' }],
  ['Bot/Loop', 'double', { role: 'loopTime' }],
  ['Bot/Says', 'string', { role: 'status' }],
  ['Bot/SaysLevel', 'string', { role: 'statusLevel' }],
  ['Nav/Yaw', 'double', { role: 'heading', group: 'Nav', units: 'rad' }],
  ['Nav/Speeds', 'double[]', { role: 'chassisSpeeds', group: 'Nav' }],
  ['Nav/Pose', 'double[]', { group: 'Nav' }, { kind: 'pose' }],
];

// ---------------------------------------------------------------------------------------------- the catalog

test('the catalog has one entry per bind id, and VISION_ROLES is the robot/roles.ts copy', () => {
  assert.deepEqual(BIND_IDS, ['battery', 'loopTime', 'status', 'heading', 'speed', 'gamePiece', 'vision', 'tagCount', 'position', 'mechanism']);
  for (const id of BIND_IDS) assert.equal(BIND_CATALOG[id].id, id);
  assert.equal(VISION_ROLES, ROLES_VISION);
  assert.ok(isBindId('battery'));
  assert.ok(!isBindId('toString'));
  assert.ok(!isBindId('nope'));
});

test('every bind of the default tabs names a catalog entry and a valid key', () => {
  for (const tab of DEFAULT_TAB_DEFS)
    for (const c of tab.columns)
      for (const s of c.slots)
        for (const b of s.roles ?? []) {
          assert.ok(isBindId(b.bind), `${s.slot}: ${b.bind}`);
          assert.ok(isRoleKey(b.key), `${s.slot}: ${b.key}`);
          if (b.role) assert.ok(BIND_CATALOG[b.bind].roles.includes(b.role), `${s.slot}: role ${b.role} of ${b.bind}`);
        }
});

test('keys: topic, binding, series.N.topic, and items.N.topic only', () => {
  for (const k of ['topic', 'binding', 'series.0.topic', 'items.12.topic']) assert.ok(isRoleKey(k), k);
  for (const k of ['name', 'series.topic', 'series.-1.topic', 'items.0.name', '', null, 3]) assert.ok(!isRoleKey(k), String(k));
  assert.equal(emptyValue('topic'), '');
  assert.deepEqual(emptyValue('binding'), { kind: 'topic', name: '' });
  assert.ok(isEmptyValue('topic', ''));
  assert.ok(isEmptyValue('topic', undefined));
  assert.ok(isEmptyValue('topic', '  '));
  assert.ok(!isEmptyValue('topic', 'Robot/Battery'));
  assert.ok(isEmptyValue('binding', { kind: 'topic', name: '' }));
  assert.ok(isEmptyValue('binding', { kind: 'tunable', id: '' }));
  assert.ok(!isEmptyValue('binding', { kind: 'tunable', id: 'A.B' }));
  assert.equal(readKey({ series: [{ topic: 'a' }, { topic: 'b' }] }, 'series.1.topic'), 'b');
  assert.equal(readKey({ series: [] }, 'series.1.topic'), undefined);
});

test('readRoles keeps valid binds, first per key, and ignores what this version cannot read', () => {
  const roles = [
    { key: 'topic', bind: 'battery' },
    { key: 'topic', bind: 'vision' },
    { key: 'items.0.topic', bind: 'fromTheFuture' },
    { key: 'whatever', bind: 'battery' },
    null,
    'battery',
  ];
  assert.deepEqual(readRoles({ roles }), [{ key: 'topic', bind: 'battery' }]);
  assert.deepEqual(readRoles({}), []);
  assert.deepEqual(readRoles(undefined), []);
});

// ---------------------------------------------------------------------------------------------- U2 (a)-(l)

test('(a) no topics: every bind finds nothing', () => {
  const s = src([]);
  for (const bind of BIND_IDS) assert.equal(one(s, { key: 'topic', bind }), null, bind);
  for (const id of ['setup.battery', 'auto.gamePiece', 'auto.speed', 'testing.graph']) {
    assert.equal(effectiveConfig(slotConfig(id), s).state, 'unresolved', id);
  }
  // A card whose binds are all optional is never unresolved.
  assert.equal(effectiveConfig(slotConfig('setup.readouts'), s).state, 'resolved');
});

test('(b) older names only: battery, vision, and the Shooter mechanism group', () => {
  const s = src(LEGACY);
  assert.deepEqual(one(s, { key: 'topic', bind: 'battery' }), { value: 'Robot/Battery', via: 'name' });
  assert.deepEqual(one(s, { key: 'topic', bind: 'vision' }), { value: 'Limelight/valid', via: 'name' });
  assert.equal(valueOf(one(s, { key: 'topic', bind: 'tagCount' })), 'Limelight/tagCount');
  assert.equal(valueOf(one(s, { key: 'topic', bind: 'status', role: 'status' })), 'Robot/Status');
  assert.equal(valueOf(one(s, { key: 'topic', bind: 'status', role: 'statusLevel' })), 'Robot/StatusLevel');
  // Drive/HeadingDeg is degrees.
  assert.deepEqual(one(s, { key: 'topic', bind: 'heading' }), { value: 'Drive/HeadingDeg', via: 'name', patch: { units: 'deg' } });

  const eff = effectiveConfig(slotConfig('testing.graph'), s);
  assert.equal(eff.state, 'resolved');
  assert.equal(eff.config.series[1].topic, 'Shooter/VelocityTps');
  assert.equal(eff.config.series[0].topic, 'Shooter/TargetTps', 'the setpoint follows the measured topic into its folder group');
  assert.equal(eff.resolved.get('series.0.topic').via, 'name');

  // The Tuning tab's At speed card (group '$first', role atTarget).
  assert.equal(valueOf(one(s, { key: 'topic', bind: 'mechanism', role: 'atTarget', group: '$first' })), 'Shooter/AtSpeed');
});

test('(c) roles with their own names: every bind found by role, no older name', () => {
  const s = src(ROLES_ONLY);
  const expect = {
    battery: 'Bot/Volts',
    loopTime: 'Bot/Loop',
    status: 'Bot/Says',
    gamePiece: 'Claw/Holding',
    vision: 'Cam/seen',
    tagCount: 'Cam/tags',
    speed: 'Nav/Speeds',
    heading: 'Nav/Yaw',
    mechanism: 'Arm/Pos',
  };
  for (const [bind, name] of Object.entries(expect)) {
    const r = one(s, { key: 'topic', bind });
    assert.equal(valueOf(r), name, bind);
    assert.equal(r.via, 'role', bind);
  }
  assert.equal(one(s, { key: 'topic', bind: 'status', role: 'statusLevel' }).value, 'Bot/SaysLevel');
  // A heading with meta.units rad is read as radians.
  assert.deepEqual(one(s, { key: 'topic', bind: 'heading' }).patch, { units: 'rad' });

  const graph = effectiveConfig(slotConfig('testing.graph'), s);
  assert.deepEqual(graph.config.series.map((x) => x.topic), ['Arm/Goal', 'Arm/Pos']);
  assert.equal(graph.resolved.get('series.0.topic').via, 'role');

  for (const id of ['setup.battery', 'setup.loopTime', 'auto.gamePiece', 'auto.vision', 'auto.heading', 'auto.speed', 'teleop.battery']) {
    const eff = effectiveConfig(slotConfig(id), s);
    assert.equal(eff.state, 'resolved', id);
    for (const [, r] of eff.resolved) assert.equal(r.via, 'role', id);
    for (const name of configTopics(eff.config)) assert.ok(!LEGACY.some(([n]) => n === name), `${id} used ${name}`);
  }
});

test('(d) an unlabeled boolean is found by its name; numbers and colors are not', () => {
  const s = src([
    ['Intake/hasSample', 'boolean'],
    ['Intake/hasSampleCount', 'double'],
    ['Intake/sampleColor', 'string'],
  ]);
  assert.deepEqual(one(s, { key: 'topic', bind: 'gamePiece' }), { value: 'Intake/hasSample', via: 'match' });
  const none = src([
    ['Intake/hasSampleCount', 'double'],
    ['Intake/sampleColor', 'string'],
  ]);
  assert.equal(one(none, { key: 'topic', bind: 'gamePiece' }), null);

  for (const n of ['Intake/hasSample', 'Claw/HoldingCone', 'Robot/has_game_piece', 'Intake/BeamBreak', 'Hopper/loadedRings', 'gotPixel', 'Intake/hasGamepiece'])
    assert.ok(looksLikeGamePiece(n), n);
  for (const n of ['Intake/sampleColor', 'Intake/hasTarget', 'Lift/AtTop', 'Piece/Count', 'Drive/HasPower'])
    assert.ok(!looksLikeGamePiece(n), n);
  assert.equal(nameWords('Intake/hasSample'), 'intake has sample');
  assert.equal(nameWords('LL_TagIDCount'), 'll tag id count');
});

test('(e) a pose only: heading from the main pose; a vision pose is main only when alone', () => {
  const s = src([['Field/Robot', 'double[]', undefined, { kind: 'pose' }]]);
  assert.deepEqual(one(s, { key: 'topic', bind: 'heading' }), { value: 'Field/Robot', via: 'pose', patch: { fromPose: true, units: 'rad' } });
  assert.deepEqual(one(s, { key: 'topic', bind: 'speed' }), { value: 'Field/Robot', via: 'pose' });
  assert.deepEqual(one(s, { key: 'topic', bind: 'position' }), { value: 'Field/Robot', via: 'name' });

  const both = src([
    ['Cam/Pose', 'double[]', { role: 'visionPose', group: 'Cam' }, { kind: 'pose' }],
    ['Odo/Pose', 'double[]', undefined, { kind: 'pose' }],
  ]);
  assert.equal(mainPoseTopic(both.topics), 'Odo/Pose');
  assert.deepEqual(one(both, { key: 'topic', bind: 'position' }), { value: 'Odo/Pose', via: 'pose' });
  const alone = src([['Cam/Pose', 'double[]', { role: 'visionPose', group: 'Cam' }, { kind: 'pose' }]]);
  assert.equal(mainPoseTopic(alone.topics), 'Cam/Pose');
  assert.equal(one(alone, { key: 'topic', bind: 'position' }).value, 'Cam/Pose');

  // The heading pattern comes before the pose, and never takes a radian name or a non-number.
  const named = src([
    ['Field/Robot', 'double[]', undefined, { kind: 'pose' }],
    ['IMU/yaw', 'double'],
  ]);
  assert.deepEqual(one(named, { key: 'topic', bind: 'heading' }), { value: 'IMU/yaw', via: 'match' });
  for (const n of ['Drive/heading', 'imu/HeadingDeg', 'Yaw', 'x/YAWDEG']) assert.ok(looksLikeHeading(n), n);
  for (const n of ['Drive/headingRad', 'imu/yawRadians', 'Drive/headingError', 'heading/x']) assert.ok(!looksLikeHeading(n), n);

  // The effective config of the Autonomous heading dial reads the pose in radians.
  const eff = effectiveConfig(slotConfig('auto.heading'), s);
  assert.equal(eff.config.topic, 'Field/Robot');
  assert.equal(eff.config.fromPose, true);
  assert.equal(eff.config.units, 'rad');
  assert.equal(eff.resolved.get('topic').unpatch.units, 'deg', 'the saved units are remembered for settleRoles');
  assert.equal(eff.resolved.get('topic').unpatch.fromPose, undefined);
});

test('(f) a key the user chose wins', () => {
  const s = src(ROLES_ONLY);
  const config = { topic: 'My/Volts', roles: [{ key: 'topic', bind: 'battery' }] };
  const eff = effectiveConfig(config, s);
  assert.equal(eff.state, 'user');
  assert.equal(eff.config.topic, 'My/Volts');
  assert.equal(eff.resolved.size, 0);

  // A card with some keys chosen and the rest automatic is 'resolved', and only the automatic keys are listed.
  const mixed = slotConfig('setup.readouts');
  mixed.items[1].topic = 'My/Pose';
  const effMixed = effectiveConfig(mixed, s);
  assert.equal(effMixed.state, 'resolved');
  assert.equal(effMixed.config.items[1].topic, 'My/Pose');
  assert.ok(!effMixed.resolved.has('items.1.topic'));
  assert.equal(effMixed.config.items[0].topic, 'Nav/Yaw');

  // A config without binds is the user's, unchanged.
  assert.equal(effectiveConfig({ topic: 'A' }, s).state, 'user');
});

test('(g) a role this app version does not list still matches', () => {
  const s = src([['Hood/Angle', 'double', { role: 'hoodAngle', group: 'Hood' }]]);
  assert.deepEqual(one(s, { key: 'topic', bind: 'mechanism', role: 'hoodAngle' }), { value: 'Hood/Angle', via: 'role', role: 'hoodAngle' });
});

test("(h) groups match in any case, and '$first' is the first sorted group", () => {
  const s = src([
    ...ROLES_ONLY,
    ['Shooter/Vel', 'double', { role: 'measured', group: 'Shooter' }],
    ['Aim/Measured', 'double', { role: 'measured', group: 'Aim' }],
  ]);
  assert.equal(one(s, { key: 'topic', bind: 'mechanism', role: 'measured', group: 'arm' }).value, 'Arm/Pos');
  assert.equal(one(s, { key: 'topic', bind: 'mechanism', role: 'measured', group: 'SHOOTER' }).value, 'Shooter/Vel');
  assert.equal(one(s, { key: 'topic', bind: 'mechanism', role: 'measured', group: '$first' }).value, 'Aim/Measured');
  assert.equal(one(s, { key: 'topic', bind: 'mechanism', role: 'measured', group: 'Lift' }), null);
  // '$first' with no groups and no older names searches every topic with the role.
  const ungrouped = src([['Lift/Height', 'double', { role: 'measured' }]]);
  assert.equal(one(ungrouped, { key: 'topic', bind: 'mechanism', role: 'measured', group: '$first' }).value, 'Lift/Height');
});

test('role topics without meta.group pair by their name folder, like the older names', () => {
  const s = src([
    ['Lift/Height', 'double', { role: 'measured' }],
    ['Lift/Goal', 'double', { role: 'setpoint' }],
    ['Arm/Goal', 'double', { role: 'setpoint' }],
  ]);
  const eff = effectiveConfig(slotConfig('testing.graph'), s);
  assert.equal(eff.state, 'resolved');
  assert.deepEqual(eff.config.series.map((x) => x.topic), ['Lift/Goal', 'Lift/Height']);
  assert.equal(eff.resolved.get('series.0.topic').via, 'role');
  // meta.group wins over the folder: a topic filed under another folder still belongs to its declared group.
  const declared = src([['Robot/ArmGoal', 'double', { role: 'setpoint', group: 'Arm' }], ['Arm/Goal', 'double', { role: 'setpoint', group: 'Wrist' }]]);
  assert.equal(one(declared, { key: 'topic', bind: 'mechanism', role: 'setpoint', group: 'Arm' }).value, 'Robot/ArmGoal');
});

test('(i) the Testing graph: target and measured of one group; no target leaves its line empty', () => {
  const s = src([
    ['Shooter/Target', 'double', { role: 'setpoint', group: 'Shooter' }],
    ['Shooter/Speed', 'double', { role: 'measured', group: 'Shooter' }],
    ['Aim/Goal', 'double', { role: 'setpoint', group: 'Aim' }],
    ['Aim/Angle', 'double', { role: 'measured', group: 'Aim' }],
  ]);
  const saved = slotConfig('testing.graph');
  const eff = effectiveConfig(saved, s);
  assert.equal(eff.state, 'resolved');
  assert.equal(eff.config.series[1].topic, 'Aim/Angle');
  assert.equal(eff.config.series[0].topic, 'Aim/Goal');
  assert.equal(eff.config.windowSec, 10);

  const noTarget = src([['Arm/Angle', 'double', { role: 'measured', group: 'Arm' }]]);
  const eff2 = effectiveConfig(saved, noTarget);
  assert.equal(eff2.state, 'resolved', 'the target line is optional');
  assert.equal(eff2.config.series[0].topic, '');
  assert.equal(eff2.config.series[1].topic, 'Arm/Angle');
  assert.equal(eff2.resolved.get('series.0.topic'), null);
  assert.deepEqual(configTopics(eff2.config), ['Arm/Angle']);

  // With no measured topic the card is unresolved, and the target line follows it (nothing).
  const eff3 = effectiveConfig(saved, src([['Arm/Goal', 'double', { role: 'setpoint', group: 'Arm' }]]));
  assert.equal(eff3.state, 'unresolved');
  assert.equal(eff3.resolved.get('series.0.topic'), null);

  // The order of the binds does not matter: a bind resolves after the key it follows.
  const reversed = { ...saved, roles: [...saved.roles].reverse() };
  assert.deepEqual(effectiveConfig(reversed, s).config.series, eff.config.series);

  // sameGroupAs also follows a key the user chose.
  const chosen = structuredClone(saved);
  chosen.series[1].topic = 'Shooter/Speed';
  const eff4 = effectiveConfig(chosen, s);
  assert.equal(eff4.config.series[0].topic, 'Shooter/Target');

  // A cycle resolves to nothing instead of looping.
  const cycle = {
    series: [{ topic: '' }, { topic: '' }],
    roles: [
      { key: 'series.0.topic', bind: 'mechanism', role: 'setpoint', sameGroupAs: 'series.1.topic' },
      { key: 'series.1.topic', bind: 'mechanism', role: 'measured', sameGroupAs: 'series.0.topic' },
    ],
  };
  const eff5 = effectiveConfig(cycle, s);
  assert.equal(eff5.state, 'unresolved');
  assert.equal(eff5.resolved.get('series.0.topic'), null);
  assert.equal(eff5.resolved.get('series.1.topic'), null);
});

test("(j) from: 'tunable' picks the first declared, finite-range, writable setpoint by id", () => {
  const field = (id, extra) => ({
    id,
    group: id.slice(0, id.lastIndexOf('.')),
    name: id.slice(id.lastIndexOf('.') + 1),
    className: 'x',
    type: 'double',
    value: 0,
    defaultValue: 0,
    saved: false,
    modified: false,
    role: 'setpoint',
    declared: true,
    min: 0,
    max: 90,
    ...extra,
  });
  const tunables = {
    'Consts.Arm.A_READONLY': field('Consts.Arm.A_READONLY', { readOnly: true }),
    'Consts.Arm.B_UNDECLARED': field('Consts.Arm.B_UNDECLARED', { declared: false }),
    'Consts.Arm.C_OPEN': field('Consts.Arm.C_OPEN', { max: Infinity }),
    'Consts.Arm.D_GAIN': field('Consts.Arm.D_GAIN', { role: 'gain' }),
    'Consts.Lift.TARGET': field('Consts.Lift.TARGET'),
    'Consts.Arm.TARGET': field('Consts.Arm.TARGET'),
  };
  const s = { topics: {}, tunables };
  const bind = { key: 'binding', bind: 'mechanism', role: 'setpoint', from: 'tunable' };
  assert.deepEqual(one(s, bind), { value: { kind: 'tunable', id: 'Consts.Arm.TARGET' }, via: 'tunable', role: 'setpoint' });
  assert.equal(one(s, { ...bind, group: 'lift' }).value.id, 'Consts.Lift.TARGET');

  const eff = effectiveConfig({ binding: { kind: 'topic', name: '' }, roles: [bind] }, s);
  assert.equal(eff.state, 'resolved');
  assert.deepEqual(eff.config.binding, { kind: 'tunable', id: 'Consts.Arm.TARGET' });
  // Nothing usable: unresolved.
  assert.equal(one({ topics: {}, tunables: { a: tunables['Consts.Arm.A_READONLY'] } }, bind), null);
  // A topic bind on 'binding' wraps the name.
  const topicBind = effectiveConfig(
    { binding: { kind: 'topic', name: '' }, roles: [{ key: 'binding', bind: 'mechanism', role: 'setpoint', writable: true }] },
    src([['Arm/Goal', 'double', { role: 'setpoint', group: 'Arm' }, { writable: true }]]),
  );
  assert.deepEqual(topicBind.config.binding, { kind: 'topic', name: 'Arm/Goal' });
});

test('(k) writable: true skips read-only topics', () => {
  const s = src([
    ['Arm/Goal', 'double', { role: 'setpoint', group: 'Arm' }],
    ['Arm/GoalIn', 'double', { role: 'setpoint', group: 'Arm' }, { writable: true }],
  ]);
  assert.equal(one(s, { key: 'topic', bind: 'mechanism', role: 'setpoint' }).value, 'Arm/Goal');
  assert.equal(one(s, { key: 'topic', bind: 'mechanism', role: 'setpoint', writable: true }).value, 'Arm/GoalIn');
  const readOnly = src([['Arm/Goal', 'double', { role: 'setpoint', group: 'Arm' }]]);
  assert.equal(one(readOnly, { key: 'topic', bind: 'mechanism', role: 'setpoint', writable: true }), null);
  // Types filter too: a string with role batteryVolts is not a battery reading.
  assert.equal(one(src([['Bot/Volts', 'string', { role: 'batteryVolts' }]]), { key: 'topic', bind: 'battery' }), null);
});

test('(l) signature stability: a new object every time, the input never changes', () => {
  const all = [...LEGACY, ...ROLES_ONLY, ['Field/Robot', 'double[]', undefined, { kind: 'pose' }], ['Intake/hasSample', 'boolean']];
  for (const tab of DEFAULT_TAB_DEFS)
    for (const c of tab.columns)
      for (const s of c.slots) {
        const saved = slotConfig(s.slot);
        const before = structuredClone(saved);
        const rawTopics = configTopics(saved);
        for (const rows of [[], LEGACY, all]) {
          const eff = effectiveConfig(saved, src(rows));
          assert.notEqual(eff.config, saved, s.slot);
          assert.deepEqual(saved, before, `${s.slot} input unchanged`);
          // A list that received a topic is a copy (nothing found: the list is shared, and still never written).
          const wrote = [...eff.resolved.values()].some(Boolean);
          if (Array.isArray(saved.series) && wrote) assert.notEqual(eff.config.series, saved.series);
          if (Array.isArray(saved.items) && wrote) assert.notEqual(eff.config.items, saved.items);
        }
        assert.deepEqual(configTopics(saved), rawTopics, `${s.slot} raw topics unchanged after topics arrive`);
        // A generated card names no topic until the robot sends one.
        if (s.roles?.length) assert.deepEqual(rawTopics, [], s.slot);
      }
});

// ---------------------------------------------------------------------------------------------- more cards

test('Robot status and Readouts fill every row they can, and list the rest as nothing', () => {
  const s = src([...ROLES_ONLY, ['Field/Robot', 'double[]', undefined, { kind: 'pose' }]]);
  const status = effectiveConfig(slotConfig('setup.status'), s);
  assert.equal(status.state, 'resolved');
  assert.deepEqual(status.config.items.map((i) => i.topic), ['Bot/Says', 'Bot/SaysLevel', 'Bot/Loop']);
  assert.deepEqual(status.config.items.map((i) => i.row), ['status', 'statusLevel', 'loopTime']);

  const readouts = effectiveConfig(slotConfig('setup.readouts'), s);
  // Position is the pose the Field draws: the odometry pose (group Nav has a heading) before Field/Robot.
  assert.deepEqual(readouts.config.items.map((i) => i.topic), ['Nav/Yaw', 'Nav/Pose', 'Cam/tags', 'Claw/Holding', 'Cam/seen']);
  assert.equal(readouts.resolved.get('items.1.topic').via, 'pose');
  // The heading row read by role in radians gets the units on its own row, not on the card.
  assert.equal(readouts.config.items[0].units, 'rad');
  assert.equal(readouts.config.units, undefined);
  // No Status row: Robot status shows it.
  assert.equal(readouts.config.items[0].label, 'Heading');

  // The legacy simulator has no loop time, game piece, or position: those rows are null, the card still resolves.
  const legacy = effectiveConfig(slotConfig('setup.readouts'), src(LEGACY));
  assert.equal(legacy.state, 'resolved');
  assert.equal(legacy.resolved.get('items.1.topic'), null);
  assert.equal(legacy.resolved.get('items.3.topic'), null);
  assert.equal(legacy.config.items[3].topic, '');
});

test('the position needs a pose topic, and the speed reads chassisSpeeds before a pose', () => {
  const notPose = src([['Field/Robot', 'double[]']]);
  assert.equal(one(notPose, { key: 'topic', bind: 'position' }), null, 'a double[] that is not a pose');
  const s = src(ROLES_ONLY);
  assert.equal(one(s, { key: 'topic', bind: 'speed' }).value, 'Nav/Speeds');
  assert.equal(one(s, { key: 'topic', bind: 'position' }).value, 'Nav/Pose');
});

test('resolveRoles keys its map by config key and keeps the first bind of a key', () => {
  const s = src(LEGACY);
  const map = resolveRoles(s, [
    { key: 'topic', bind: 'battery' },
    { key: 'topic', bind: 'vision' },
    { key: 'items.0.topic', bind: 'gamePiece', optional: true },
  ]);
  assert.deepEqual([...map.keys()], ['topic', 'items.0.topic']);
  assert.equal(map.get('topic').value, 'Robot/Battery');
  assert.equal(map.get('items.0.topic'), null);
});

test('configTopics reads topic, name, topics, series, items, and a topic binding, without empty names', () => {
  assert.deepEqual(
    configTopics({
      topic: 'A',
      name: 'B',
      topics: ['C', '', { name: 'D' }],
      series: [{ topic: 'E' }, { topic: '' }, 'F'],
      items: [{ topic: 'G', label: 'g' }, { topic: '' }],
      binding: { kind: 'topic', name: 'H' },
    }),
    ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
  );
  assert.deepEqual(configTopics({ topic: '', binding: { kind: 'tunable', id: 'X.Y' }, topics: null }), []);
  assert.deepEqual(configTopics(null), []);
});
