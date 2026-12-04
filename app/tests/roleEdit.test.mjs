// Unit tests for the role-bind edit lifecycle in src/dashboard/roleBind.ts (DEFAULT-TABS-SPEC §2.3, test U7):
// pruneRoles (the user took a key over), settleRoles (Save never bakes a found topic into the layout), and carryRoles
// (Show as keeps a card automatic).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carryRoles, effectiveConfig, pruneRoles, settleRoles } from '../src/dashboard/roleBind.ts';
import { slotDef } from '../src/dashboard/defaultTabDefs.ts';

function topics(rows) {
  const out = {};
  for (const [name, type, meta, extra] of rows) out[name] = { name, type, writable: false, ...(meta ? { meta } : {}), ...(extra ?? {}) };
  return out;
}

function slotConfig(id) {
  const s = slotDef(id);
  assert.ok(s, `slot ${id} exists`);
  return { ...structuredClone(s.config ?? {}), roles: structuredClone(s.roles ?? []) };
}

// Stand-ins for the parts of widget definitions carryRoles reads (the real ones are .tsx and need React).
const TOPIC_DEF = { defaultConfig: () => ({ topic: '', min: 0, max: 1 }) };
const INPUT_DEF = { defaultConfig: () => ({ binding: { kind: 'topic', name: '' } }) };
const GRAPH_DEF = { defaultConfig: () => ({ series: [], windowSec: 10 }) };
const STORE_DEF = { defaultConfig: () => ({ lines: 20 }) };

// ---------------------------------------------------------------------------------------------- pruneRoles

test('pruneRoles drops only the binds whose key changed, and removes an empty roles', () => {
  const prev = slotConfig('setup.readouts');
  const next = structuredClone(prev);
  next.items[1].topic = 'My/Heading';
  const out = pruneRoles(prev, next);
  assert.notEqual(out, next);
  assert.deepEqual(out.roles.map((b) => b.key), ['items.0.topic', 'items.2.topic', 'items.3.topic', 'items.4.topic', 'items.5.topic']);
  assert.equal(next.roles.length, 6, 'the input is not changed');

  const battery = slotConfig('setup.battery');
  const chosen = pruneRoles(battery, { ...battery, topic: 'Hub/Volts' });
  assert.equal(chosen.topic, 'Hub/Volts');
  assert.ok(!('roles' in chosen), 'the last bind gone removes roles');
});

test('pruneRoles: a change back to empty drops the bind too; no change returns the same object', () => {
  const prev = { topic: 'Hub/Volts', roles: [{ key: 'topic', bind: 'battery' }] };
  const cleared = pruneRoles(prev, { ...prev, topic: '' });
  assert.ok(!('roles' in cleared));
  assert.equal(cleared.topic, '');

  const same = slotConfig('setup.battery');
  const next = { ...same, units: 'V', precision: 1 };
  assert.equal(pruneRoles(same, next), next, 'settings other than the bound keys keep every bind');
  const plain = { topic: 'A' };
  assert.equal(pruneRoles({ topic: 'B' }, plain), plain, 'no roles: unchanged');

  // Absent and '' are the same empty key; a binding with the same name in another property order is no change.
  const absent = { roles: [{ key: 'topic', bind: 'battery' }] };
  const blank = { ...absent, topic: '' };
  assert.equal(pruneRoles(absent, blank), blank);
  const bound = { binding: { kind: 'topic', name: 'Arm/Goal' }, roles: [{ key: 'binding', bind: 'mechanism', role: 'setpoint' }] };
  const reordered = { ...bound, binding: { name: 'Arm/Goal', kind: 'topic' } };
  assert.equal(pruneRoles(bound, reordered), reordered);
  assert.ok(!('roles' in pruneRoles(bound, { ...bound, binding: { kind: 'tunable', id: 'Consts.Arm.TARGET' } })));
});

test('pruneRoles: a graph line removed (indexes shift) drops the binds that moved; unknown entries stay', () => {
  const prev = slotConfig('testing.graph');
  const next = { ...structuredClone(prev), series: [{ topic: '' }] };
  const out = pruneRoles(prev, next);
  assert.deepEqual(out.roles.map((b) => b.key), ['series.0.topic']);

  const future = { topic: '', roles: [{ key: 'topic', bind: 'battery' }, { key: 'somethingNew', bind: 'battery' }] };
  const kept = pruneRoles(future, { ...future, topic: 'X' });
  assert.deepEqual(kept.roles, [{ key: 'somethingNew', bind: 'battery' }]);
});

// ---------------------------------------------------------------------------------------------- settleRoles

test('settleRoles empties keys still equal to what they resolved to, and keeps edited ones', () => {
  const s = {
    topics: topics([
      ['Bot/Volts', 'double', { role: 'batteryVolts' }],
      ['Arm/Pos', 'double', { role: 'measured', group: 'Arm' }],
      ['Arm/Goal', 'double', { role: 'setpoint', group: 'Arm' }],
    ]),
  };
  const saved = slotConfig('testing.graph');
  const open = effectiveConfig(saved, s);
  // Save with no change: both lines go back to automatic.
  const untouched = settleRoles(structuredClone(open.config), open.resolved);
  assert.deepEqual(untouched.series, [{ topic: '', dashed: true, stepped: true }, { topic: '' }]);
  assert.deepEqual(untouched.roles, saved.roles);
  assert.equal(untouched.windowSec, 10);

  // The user picked another measured line: it keeps its value, and pruneRoles then drops its bind.
  const draft = structuredClone(open.config);
  draft.series[1].topic = 'Lift/Height';
  draft.windowSec = 20;
  const settled = settleRoles(draft, open.resolved);
  assert.deepEqual(settled.series, [{ topic: '', dashed: true, stepped: true }, { topic: 'Lift/Height' }]);
  assert.equal(settled.windowSec, 20);
  const pruned = pruneRoles(saved, settled);
  assert.deepEqual(pruned.roles.map((b) => b.key), ['series.0.topic']);

  // A key that was the user's at open is not in the map, so it is left alone.
  const mine = { topic: 'Bot/Volts', roles: [{ key: 'topic', bind: 'battery' }] };
  const openMine = effectiveConfig(mine, s);
  assert.equal(settleRoles({ ...openMine.config }, openMine.resolved).topic, 'Bot/Volts');
});

test('settleRoles also takes back a patch, so a pose heading saves no baked settings', () => {
  const s = { topics: topics([['Field/Robot', 'double[]', undefined, { kind: 'pose' }]]) };
  const saved = slotConfig('auto.heading');
  const open = effectiveConfig(saved, s);
  assert.equal(open.config.fromPose, true);
  const settled = settleRoles(structuredClone(open.config), open.resolved);
  assert.equal(settled.topic, '');
  assert.equal(settled.units, 'deg', 'the saved units come back');
  assert.ok(!('fromPose' in settled), 'a setting the card did not have is removed');
  assert.deepEqual(settled, saved);

  // A patch setting the user changed in the dialog keeps the user's value.
  const draft = structuredClone(open.config);
  draft.units = 'deg';
  draft.fromPose = false;
  const kept = settleRoles(draft, open.resolved);
  assert.equal(kept.units, 'deg');
  assert.equal(kept.fromPose, false);
});

test('settleRoles works on binding keys and list rows, and returns the draft when nothing matched', () => {
  const s = {
    topics: topics([['Arm/Goal', 'double', { role: 'setpoint', group: 'Arm' }, { writable: true }]]),
  };
  const saved = { binding: { kind: 'topic', name: '' }, roles: [{ key: 'binding', bind: 'mechanism', role: 'setpoint', writable: true }] };
  const open = effectiveConfig(saved, s);
  assert.deepEqual(open.config.binding, { kind: 'topic', name: 'Arm/Goal' });
  assert.deepEqual(settleRoles(structuredClone(open.config), open.resolved).binding, { kind: 'topic', name: '' });

  // The dialog's picker may build the same binding in another property order: still the found value.
  const reordered = { ...structuredClone(open.config), binding: { name: 'Arm/Goal', kind: 'topic' } };
  assert.deepEqual(settleRoles(reordered, open.resolved).binding, { kind: 'topic', name: '' });

  const draft = { binding: { kind: 'topic', name: 'Other' } };
  assert.equal(settleRoles(draft, open.resolved), draft);
  assert.equal(settleRoles(draft, new Map()), draft);
});

// ---------------------------------------------------------------------------------------------- carryRoles

test('carryRoles maps a topic bind to binding for an input type, and keeps it for a topic type', () => {
  const prev = { topic: '', roles: [{ key: 'topic', bind: 'mechanism', role: 'setpoint', group: '$first' }], slot: 'x.y' };
  // makeInstance() builds the fresh config from the resolved topic: carryRoles empties the key again.
  const asInput = carryRoles(prev, { binding: { kind: 'topic', name: 'Arm/Goal' }, min: 0, max: 90 }, INPUT_DEF);
  assert.deepEqual(asInput.binding, { kind: 'topic', name: '' });
  assert.deepEqual(asInput.roles, [{ key: 'binding', bind: 'mechanism', role: 'setpoint', group: '$first' }]);
  assert.equal(asInput.max, 90);
  assert.ok(!('slot' in asInput), 'the slot belongs to the old card');

  const asTopic = carryRoles(prev, { topic: 'Arm/Goal', min: 0, max: 1 }, TOPIC_DEF);
  assert.equal(asTopic.topic, '');
  assert.deepEqual(asTopic.roles, [{ key: 'topic', bind: 'mechanism', role: 'setpoint', group: '$first' }]);

  // A Battery voltage bar shown as a gauge stays bound to the battery.
  const battery = slotConfig('setup.battery');
  const gauge = carryRoles(battery, { topic: 'Robot/Battery', min: 0, max: 15 }, TOPIC_DEF);
  assert.equal(gauge.topic, '');
  assert.deepEqual(gauge.roles, [{ key: 'topic', bind: 'battery' }]);
});

test('carryRoles drops binds the new type cannot hold', () => {
  const battery = slotConfig('setup.battery');
  const log = carryRoles(battery, { lines: 20 }, STORE_DEF);
  assert.ok(!('roles' in log));
  assert.deepEqual(log, { lines: 20 });

  // Readouts rows have nowhere to go on a single-topic card; the topic of the fresh config stays as made.
  const readouts = slotConfig('setup.readouts');
  const box = carryRoles(readouts, { topic: 'Bot/Says' }, TOPIC_DEF);
  assert.ok(!('roles' in box));
  assert.equal(box.topic, 'Bot/Says');

  // A tunable bind needs a binding key.
  const tunable = { binding: { kind: 'topic', name: '' }, roles: [{ key: 'binding', bind: 'mechanism', role: 'setpoint', from: 'tunable' }] };
  assert.ok(!('roles' in carryRoles(tunable, { topic: 'A' }, TOPIC_DEF)));
  assert.deepEqual(carryRoles(tunable, { binding: { kind: 'topic', name: 'A' } }, INPUT_DEF).roles, tunable.roles);

  // No binds at all: the fresh config as given (a copy).
  const fresh = { topic: 'A' };
  const plain = carryRoles({ topic: 'A' }, fresh, TOPIC_DEF);
  assert.deepEqual(plain, fresh);
  assert.notEqual(plain, fresh);
});

test('carryRoles: a single-topic card shown as a graph binds its first line; graph lines carry between graphs', () => {
  const battery = slotConfig('setup.battery');
  const graph = carryRoles(battery, { series: [{ topic: 'Robot/Battery', color: '#123456' }], windowSec: 10 }, GRAPH_DEF);
  assert.deepEqual(graph.series, [{ topic: '', color: '#123456' }]);
  assert.deepEqual(graph.roles, [{ key: 'series.0.topic', bind: 'battery' }]);

  const target = slotConfig('testing.graph');
  const again = carryRoles(target, { series: [{ topic: 'Aim/Measured' }], windowSec: 30 }, GRAPH_DEF);
  assert.deepEqual(again.series, [{ topic: '' }, { topic: '' }]);
  assert.deepEqual(again.roles, target.roles);

  // A dependent bind whose key was dropped goes too.
  const onlyFollower = {
    series: [{ topic: '' }],
    roles: [{ key: 'series.0.topic', bind: 'mechanism', role: 'setpoint', sameGroupAs: 'topic' }],
  };
  assert.ok(!('roles' in carryRoles(onlyFollower, { series: [{ topic: 'A' }] }, GRAPH_DEF)));
});

test('carryRoles reads the definition defaults when the fresh config lacks the key, and survives a throwing one', () => {
  const battery = slotConfig('setup.battery');
  const out = carryRoles(battery, { min: 0 }, TOPIC_DEF);
  assert.equal(out.topic, '');
  assert.deepEqual(out.roles, [{ key: 'topic', bind: 'battery' }]);
  const throwing = { defaultConfig: () => { throw new Error('needs a topic'); } };
  assert.equal(carryRoles(battery, { topic: 'X' }, throwing).topic, '');
  assert.equal(carryRoles(battery, { topic: 'X' }).topic, '');
});
