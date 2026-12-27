// Mechanism view card: the pure parts, widgets/special/mechanismView.ts and the files it names
// (discovery from meta.mech and mechanism2d topics, the shapes of each kind, trees with unset slots, sim drag, error
// statistics and their windows, the cell and strip layout, and Copy as Java), then the card rendered with
// react-dom/server from an esbuild bundle (words, badges, and states as icon plus text), and text checks of the
// registration, the offered default in widgetFactory.ts, the Calibrate step embed, and the UI audit's visit.  Every
// topic here is generic and simulator-shaped; no team's names.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import * as view from '../src/widgets/special/mechanismView.ts';
import * as cells from '../src/widgets/special/mechanismCells.ts';
import * as drawing from '../src/widgets/special/mechanismDrawing.ts';
import * as java from '../src/widgets/special/mechanismJava.ts';
import * as stats from '../src/widgets/special/mechanismStats.ts';
import * as status from '../src/widgets/special/mechanismStatus.ts';
import * as tree from '../src/widgets/special/mechanismTree.ts';

const V = { ...view, ...cells, ...drawing, ...java, ...stats, ...status, ...tree };

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(APP, '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

/** A topic map from [name, type, meta?] rows. */
function topics(rows) {
  const out = {};
  for (const [name, type, meta] of rows) out[name] = { name, type, writable: false, ...(meta ? { meta } : {}) };
  return out;
}

/** What Kinetic.mechanism(group) publishes, with meta.mech on its Setpoint when `mech` is given. */
function mechRows(group, units, mech) {
  return [
    [`${group}/Setpoint`, 'double', { role: 'setpoint', group, units, ...(mech ? { mech } : {}) }],
    [`${group}/Measured`, 'double', { role: 'measured', group, units }],
    [`${group}/AtTarget`, 'boolean', { role: 'atTarget', group }],
    [`${group}/Error`, 'double', { role: 'error', group, units }],
    [`${group}/Output`, 'double', { role: 'output', group, units: 'power' }],
  ];
}

/** The tree of the KineticMechanismView Javadoc example: a lift stage with a wrist, and an intake wheel. */
const LIFT_VIEW = {
  w: 24,
  h: 40,
  units: 'in',
  nodes: [
    { name: 'Base', parent: null, len: 0, ang: 0, type: 'root', x: 12, y: 2 },
    { name: 'Stage', parent: 'Base', len: 6, ang: 90, weight: 6, type: 'ligament' },
    { name: 'Wrist', parent: 'Stage', len: 8, ang: -90, color: '#FF8800', type: 'ligament' },
    { name: 'Intake', parent: 'Wrist', len: 2, ang: 0, type: 'wheel' },
  ],
};

/** The simulator's --profile mechanisms topics (a lift and an arm with meta.mech), an older shooter, and one view. */
const SIM = topics([
  ...mechRows('Lift', 'in', { type: 'lift', units: 'in', min: 0, max: 26 }),
  ...mechRows('Arm', 'deg', { type: 'arm', units: 'deg', min: 0, max: 120 }),
  ['Shooter/TargetTps', 'double', { role: 'setpoint', group: 'Shooter', units: 'ticks/s' }],
  ['Shooter/VelocityTps', 'double', { role: 'measured', group: 'Shooter', units: 'ticks/s' }],
  ['Shooter/AtSpeed', 'boolean', { role: 'atTarget', group: 'Shooter' }],
  ['Arm/kP', 'double', { role: 'gain', group: 'Arm', gain: 'kP' }],
  ['Pinpoint/x', 'double', {}],
  ['Carriage/State', 'double[]', { role: 'mechanismView', group: 'Carriage', kind: 'mechanism2d', mech: LIFT_VIEW }],
]);

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ------------------------------------------------------------------------------------------------ meta

test('meta.mech and mechanism2d meta are read defensively', () => {
  assert.deepEqual(V.parseMechMeta({ type: 'arm', units: 'deg', min: 0, max: 120, len: 14, px: 1, py: 'x' }), { type: 'arm', units: 'deg', min: 0, max: 120, len: 14, px: 1 });
  assert.equal(V.parseMechMeta(null), null);
  assert.equal(V.parseMechMeta({ units: 'in' }), null, 'a type is required');
  assert.ok(Number.isNaN(V.parseMechMeta({ type: 'lift', units: 'in', min: null, max: 'x' }).min), 'missing limits stay NaN');
  const m = V.parseViewMeta({ w: 'a', h: -3, nodes: [...LIFT_VIEW.nodes, { name: '', type: 'ligament' }, { name: 'Bad', type: 'spring' }, 7, { name: 'Odd', parent: 'Base', type: 'ligament', color: 'red', weight: -1 }] });
  assert.equal(m.w, 0);
  assert.equal(m.h, 0);
  assert.equal(m.units, 'in');
  assert.deepEqual(m.nodes.map((n) => n.name), ['Base', 'Stage', 'Wrist', 'Intake', 'Odd'], 'nameless, unknown-type, and non-object nodes are dropped');
  assert.equal(m.nodes[4].color, undefined, 'only #RRGGBB colors');
  assert.equal(m.nodes[4].weight, undefined, 'only positive weights');
  assert.equal(V.parseViewMeta({ w: 1 }), null);
  assert.equal(V.kindOfType('turret'), 'turret');
  assert.equal(V.kindOfType('elevator'), null, 'a type the app does not know');
  assert.ok(V.isSpeedUnits('ticks/s') && V.isSpeedUnits('RPM') && V.isSpeedUnits('rad/s'));
  assert.ok(!V.isSpeedUnits('in') && !V.isSpeedUnits('deg') && !V.isSpeedUnits(''));
});

// ------------------------------------------------------------------------------------------------ discovery

test('the automatic list: mechanisms with meta.mech, then views, then other groups (older names included)', () => {
  const items = V.discoverItems(SIM);
  assert.deepEqual(
    items.map((i) => i.id),
    ['group:arm', 'group:lift', 'view:Carriage/State', 'group:shooter'],
  );
  assert.deepEqual(items[2], { id: 'view:Carriage/State', source: 'view', ref: 'Carriage/State' });
  // a robot with no roles: the older Shooter names alone
  const legacy = topics([
    ['Shooter/TargetTps', 'double'],
    ['Shooter/VelocityTps', 'double'],
  ]);
  assert.deepEqual(V.discoverItems(legacy).map((i) => i.id), ['group:shooter']);
  assert.deepEqual(V.discoverItems({}), []);
  // a saved list wins, hidden entries included
  const cfg = V.viewConfig({ items: [{ id: 'group:lift', source: 'group', ref: 'Lift', hidden: true }, { id: 'x' }, null] });
  assert.equal(cfg.items.length, 1, 'malformed saved entries are dropped');
  assert.equal(V.listedItems(cfg, SIM)[0].hidden, true);
  assert.equal(V.listedItems(V.viewConfig({}), SIM).length, 4);
  assert.equal(V.viewConfig({ window: 'bogus' }).window, 'last30');
  assert.equal(V.viewConfig({ details: false }).details, false);
});

test('app-only bars: numeric topics with a mechanism role first, gains left out', () => {
  const c = V.bindingCandidates(SIM);
  assert.deepEqual(c.slice(0, 4), ['Arm/Measured', 'Lift/Measured', 'Shooter/VelocityTps', 'Arm/Setpoint']);
  assert.ok(!c.includes('Arm/kP'), 'gains are tuning values, not positions');
  assert.ok(!c.includes('Carriage/State') && !c.includes('Lift/AtTarget'), 'only double topics');
  assert.equal(c[c.length - 1], 'Pinpoint/x', 'topics with no role come last');
  assert.equal(V.bindItemId('Pinpoint/x', [{ id: 'bind:Pinpoint/x:1' }]), 'bind:Pinpoint/x:2');
});

test('resolve: a flywheel whose meta.mech units are its position unit shows a speed', () => {
  // KineticMechanismControl FLYWHEEL: meta.mech { type: flywheel, units: ticks }, the Measured topic in ticks/s.
  const t = topics([
    ['Launcher/Setpoint', 'double', { role: 'setpoint', group: 'Launcher', units: 'ticks/s', mech: { type: 'flywheel', units: 'ticks' } }],
    ['Launcher/Measured', 'double', { role: 'measured', group: 'Launcher', units: 'ticks/s' }],
  ]);
  assert.equal(V.resolveItem(t, { id: 'group:launcher', source: 'group', ref: 'Launcher' }).units, 'ticks/s');
  const bare = topics([['Roller/Setpoint', 'double', { role: 'setpoint', group: 'Roller', mech: { type: 'roller', units: 'rev' } }]]);
  assert.equal(V.resolveItem(bare, { id: 'group:roller', source: 'group', ref: 'Roller' }).units, 'rev/s', 'no speed units on the topics: per second added');
  assert.equal(V.resolveItem(SIM, { id: 'group:lift', source: 'group', ref: 'Lift' }).units, 'in', 'a position mechanism keeps its unit');
});

test('resolve: kinds, limits, and topics per source', () => {
  const lift = V.resolveItem(SIM, { id: 'group:lift', source: 'group', ref: 'Lift' });
  assert.equal(lift.kind, 'lift');
  assert.deepEqual(lift.limits, { min: 0, max: 26 });
  assert.equal(lift.value, 'Lift/Measured');
  assert.equal(lift.target, 'Lift/Setpoint');
  assert.equal(lift.atTarget, 'Lift/AtTarget');
  assert.equal(lift.error, 'Lift/Error');
  assert.equal(lift.dragGroup, 'Lift', 'a lift can be dragged on the simulator');
  assert.equal(lift.missing, false);
  const shooter = V.resolveItem(SIM, { id: 'group:shooter', source: 'group', ref: 'Shooter' });
  assert.equal(shooter.kind, 'flywheel', 'no meta.mech, speed units: a flywheel');
  assert.equal(shooter.atTarget, 'Shooter/AtSpeed');
  assert.equal(shooter.dragGroup, undefined);
  assert.equal(shooter.limits, null);
  const servoTopics = topics([['Claw/Setpoint', 'double', { role: 'setpoint', group: 'Claw', mech: { type: 'servo', units: '', min: 0.1, max: 0.9 } }]]);
  const servo = V.resolveItem(servoTopics, { id: 'group:claw', source: 'group', ref: 'Claw' });
  assert.equal(servo.commanded, true);
  assert.equal(servo.value, 'Claw/Setpoint', 'a servo with no feedback shows the commanded position');
  assert.equal(servo.target, undefined, 'and no ghost');
  const fb = V.resolveItem(topics([['Claw/Setpoint', 'double', { role: 'setpoint', group: 'Claw', mech: { type: 'servo', units: '', min: 0, max: 1, feedback: 'analog' } }], ['Claw/Measured', 'double', { role: 'measured', group: 'Claw' }]]), { id: 'g', source: 'group', ref: 'Claw' });
  assert.equal(fb.commanded, false, 'analog feedback is a measured position');
  const unknown = V.resolveItem(topics(mechRows('Hook', 'in', { type: 'telescope', units: 'in', min: 0, max: 10 })), { id: 'g', source: 'group', ref: 'Hook' });
  assert.equal(unknown.kind, 'lift', 'an unknown type is drawn as a bar');
  const bind = V.resolveItem(SIM, { id: 'b', source: 'bind', ref: 'Pinpoint/x', kind: 'arm', scale: 2, offset: -3, min: 0, max: 90, units: 'deg' });
  assert.equal(bind.kind, 'arm');
  assert.equal(bind.label, 'x');
  assert.equal(V.shown(bind, 10), 17, 'raw x scale + offset');
  assert.equal(V.shown(bind, null), null);
  assert.equal(V.resolveItem(SIM, { id: 'b', source: 'bind', ref: 'Pinpoint/x', scale: 0 }).scale, 1, 'a zero scale is ignored');
  const view = V.resolveItem(SIM, { id: 'view:Carriage/State', source: 'view', ref: 'Carriage/State' });
  assert.equal(view.kind, 'tree');
  assert.equal(view.label, 'Carriage');
  assert.equal(view.tree.nodes.length, 4);
  const gone = V.resolveItem(SIM, { id: 'view:Gone/State', source: 'view', ref: 'Gone/State' });
  assert.equal(gone.missing, true);
  assert.equal(gone.tree, null);
});

// ------------------------------------------------------------------------------------------------ trees

test('a tree lays out with chained angles, ghosts for targets, and wheels at their parent end', () => {
  // [len, ang, targetLen, targetAng] per ligament and [speed, NaN, targetSpeed, NaN] per wheel, in node order
  const state = [10, null, 14, null, null, -45, null, null, 1200, null, 1500, null];
  const t = V.layoutTree(LIFT_VIEW, state);
  const [stage, wrist, intake] = t.parts;
  assert.ok(near(stage.x1, 12) && near(stage.y1, 2) && near(stage.x2, 12) && near(stage.y2, 12), 'the stage points up 10 in from the base');
  assert.ok(near(wrist.x2, 12 + 8 * Math.cos(Math.PI / 4)) && near(wrist.y2, 12 + 8 * Math.sin(Math.PI / 4)), 'the wrist is -45 deg relative to the stage (45 deg on the canvas)');
  assert.equal(wrist.ang, -45);
  assert.equal(wrist.color, '#FF8800');
  assert.ok(stage.ghost && near(stage.ghost.y2, 16), 'the stage ghost is at its 14 in target');
  assert.ok(wrist.ghost && near(wrist.ghost.y1, 16), 'the wrist ghost rides on the stage ghost');
  assert.equal(intake.type, 'wheel');
  assert.ok(near(intake.x1, wrist.x2) && near(intake.y1, wrist.y2), 'the wheel sits at the end of its parent');
  assert.equal(intake.speed, 1200);
  assert.equal(intake.targetSpeed, 1500);
  const errs = V.treeErrors(t);
  assert.deepEqual(errs.map((e) => [e.name, e.error, e.units]), [
    ['Stage', 4, 'in'],
    ['Intake', 300, ''],
  ]);
});

test('unset slots (null, NaN, strings, a short or missing array) draw the node as added, never throw', () => {
  for (const state of [undefined, null, [], 'x', [NaN, NaN, NaN, NaN], [null, 'a', {}, []], [1, 2]]) {
    const t = V.layoutTree(LIFT_VIEW, state);
    assert.equal(t.parts.length, 3);
    const [stage, wrist, intake] = t.parts;
    if (!Array.isArray(state) || state.length < 2 || typeof state[0] !== 'number' || Number.isNaN(state[0])) assert.equal(stage.len, 6, `stage drawn at its starting length for ${JSON.stringify(state)}`);
    assert.equal(wrist.targetAng, null);
    assert.equal(intake.speed, null);
    assert.equal(intake.targetSpeed, null);
    assert.equal(stage.ghost, null, 'no target: no ghost');
    assert.deepEqual(V.treeErrors(t), []);
    const d = V.drawTree(t, { w: 200, h: 200 }, { lo: 0, hi: 1 });
    assert.ok(d.shapes.length > 0);
    for (const s of d.shapes) for (const v of Object.values(s)) if (typeof v === 'number') assert.ok(Number.isFinite(v), `finite ${JSON.stringify(s)}`);
  }
  // a node whose parent is unknown is skipped, but it still uses its four slots
  const meta = { w: 10, h: 10, units: 'in', nodes: [{ name: 'R', parent: null, len: 0, ang: 0, type: 'root', x: 1, y: 1 }, { name: 'Lost', parent: 'Nope', len: 3, ang: 0, type: 'ligament' }, { name: 'Arm', parent: 'R', len: 3, ang: 0, type: 'ligament' }] };
  const t = V.layoutTree(meta, [9, 9, 9, 9, 5, 30, null, null]);
  assert.deepEqual(t.parts.map((p) => p.name), ['Arm']);
  assert.equal(t.parts[0].len, 5);
  assert.equal(t.parts[0].ang, 30);
  // no canvas size: the drawing's own extent
  const free = V.layoutTree({ ...LIFT_VIEW, w: 0, h: 0 }, []);
  assert.ok(free.w > 0 && free.h > 0);
});

test('a tree fits its canvas in the box, centered, y up', () => {
  const t = V.layoutTree(LIFT_VIEW, []);
  const d = V.drawTree(t, { w: 300, h: 200 }, { lo: 0, hi: 1 });
  const frame = d.shapes[0];
  assert.equal(frame.t, 'rect');
  assert.ok(near(frame.h, 188), 'the 40 in tall canvas fills the height less the padding');
  assert.ok(near(frame.x + frame.w / 2, 150), 'centered across');
  const stage = d.shapes.find((s) => s.t === 'line' && s.tone === 'main' && near(s.x1, s.x2));
  assert.ok(stage.y2 < stage.y1, 'up on the canvas is up on the screen');
  assert.ok(d.shapes.some((s) => s.tone === '#FF8800'), "a node's own color is kept");
});

// ------------------------------------------------------------------------------------------------ shapes

const R = (kind, limits = null, extra = {}) => ({ item: { id: 'x', source: 'group', ref: 'X' }, label: 'X', kind, units: extra.units ?? (kind === 'arm' || kind === 'turret' ? 'deg' : 'in'), limits, scale: 1, offset: 0, commanded: kind === 'servo', missing: false, ...extra });
const BOX = { w: 200, h: 160 };
const AUTO = { lo: 0, hi: 1 };

test('every kind draws: measured solid, target dashed, soft limits hatched', () => {
  for (const kind of V.VIEW_KINDS) {
    const lim = kind === 'flywheel' || kind === 'roller' ? { min: -2000, max: 2000 } : kind === 'servo' ? { min: 0, max: 1 } : kind === 'lift' ? { min: 0, max: 26 } : { min: 0, max: 120 };
    const value = kind === 'servo' ? 0.4 : kind === 'flywheel' || kind === 'roller' ? 1200 : 10;
    const d = V.drawMechanism(R(kind, lim), value, kind === 'servo' ? null : value * 1.5, BOX, AUTO);
    assert.ok(d.shapes.some((s) => s.tone === 'main'), `${kind}: the measured value`);
    if (kind !== 'servo') assert.ok(d.shapes.some((s) => s.tone === 'ghost' && s.dash), `${kind}: a dashed ghost target`);
    if (kind === 'lift' || kind === 'servo') assert.equal(d.shapes.filter((s) => s.hatch).length, 2, `${kind}: hatched end stops`);
    if (kind === 'arm' || kind === 'turret') assert.ok(d.shapes.some((s) => s.t === 'wedge' && s.tone === 'hatch'), `${kind}: the hatched zone past the limits`);
    const none = V.drawMechanism(R(kind, lim), null, null, BOX, AUTO);
    assert.ok(!none.shapes.some((s) => s.tone === 'main' && s.t !== 'circle'), `${kind}: no value, no bar`);
    assert.ok(!none.shapes.some((s) => s.tone === 'ghost'), `${kind}: no target, no ghost`);
    for (const s of d.shapes) for (const v of Object.values(s)) if (typeof v === 'number') assert.ok(Number.isFinite(v), `${kind}: finite ${JSON.stringify(s)}`);
  }
  // no soft limits: nothing hatched, the automatic range is used
  assert.ok(!V.drawMechanism(R('lift'), 5, null, BOX, { lo: 0, hi: 10 }).shapes.some((s) => s.hatch));
  // a full-turn turret travel has no hatched zone
  assert.ok(!V.drawMechanism(R('turret', { min: -180, max: 180 }), 0, null, BOX, AUTO).shapes.some((s) => s.t === 'wedge'));
});

test('arm and turret angles: arm 0 is horizontal forward, turret 0 points up (forward), radians and revolutions convert', () => {
  const arm = V.drawMechanism(R('arm', { min: 0, max: 120 }), 90, null, BOX, AUTO).shapes.find((s) => s.t === 'line' && s.tone === 'main');
  assert.ok(near(arm.x2, arm.x1, 1e-6) && arm.y2 < arm.y1, 'an arm at 90 deg points straight up');
  const flat = V.drawMechanism(R('arm', { min: 0, max: 120 }), 0, null, BOX, AUTO).shapes.find((s) => s.t === 'line' && s.tone === 'main');
  assert.ok(flat.x2 > flat.x1 && near(flat.y2, flat.y1), 'an arm at 0 points forward (right)');
  const tur = V.drawMechanism(R('turret', { min: -90, max: 90 }), 0, null, BOX, AUTO).shapes.find((s) => s.t === 'line' && s.tone === 'main');
  assert.ok(near(tur.x2, tur.x1) && tur.y2 < tur.y1 && tur.arrow, 'a turret at 0 points up, with an arrowhead');
  const rad = V.drawMechanism(R('arm', null, { units: 'rad' }), Math.PI / 2, null, BOX, AUTO).shapes.find((s) => s.t === 'line' && s.tone === 'main');
  assert.ok(near(rad.x2, rad.x1, 1e-6), 'pi/2 rad is straight up');
  assert.equal(V.toDegrees(0.25, 'rev', AUTO, [0, 90]), 90);
  assert.equal(V.toDegrees(500, 'ticks', { lo: 0, hi: 1000 }, [0, 90]), 45, 'other units map the range onto the span');
  assert.equal(V.fromDegrees(45, 'ticks', { lo: 0, hi: 1000 }, [0, 90]), 500);
});

test('sim drag maps a pointer back to the value, inside the soft limits', () => {
  const lim = { min: 0, max: 26 };
  const d = V.drawMechanism(R('lift', lim), 10, null, BOX, AUTO);
  const line = d.shapes.find((s) => s.t === 'line' && s.tone === 'main');
  assert.ok(near(V.dragValue(d.drag, 100, line.y1), 10, 1e-9), 'the bar line is at 10 in');
  assert.equal(V.dragValue(d.drag, 100, -500), 26, 'clamped to the upper limit');
  assert.equal(V.dragValue(d.drag, 100, 5000), 0, 'clamped to the lower limit');
  for (const kind of ['arm', 'turret']) {
    const a = V.drawMechanism(R(kind, { min: -60, max: 100 }), 40, null, BOX, AUTO);
    const tip = a.shapes.find((s) => s.t === 'line' && s.tone === 'main');
    assert.ok(near(V.dragValue(a.drag, tip.x2, tip.y2), 40, 1e-6), `${kind}: the tip of the bar is its value`);
  }
  assert.equal(V.drawMechanism(R('flywheel'), 100, null, BOX, AUTO).drag, undefined, 'a flywheel cannot be dragged');
});

test('roller direction: forward, reverse, or stopped under 2% of the range', () => {
  assert.equal(V.rollerDirection(0.5, 1), 1);
  assert.equal(V.rollerDirection(-0.5, 1), -1);
  assert.equal(V.rollerDirection(0.01, 1), 0);
  assert.equal(V.rollerDirection(null, 1), 0);
  const fwd = V.drawMechanism(R('roller'), 0.8, null, BOX, AUTO).shapes.find((s) => s.t === 'arc' && s.tone === 'main');
  const rev = V.drawMechanism(R('roller'), -0.8, null, BOX, AUTO).shapes.find((s) => s.t === 'arc' && s.tone === 'main');
  assert.equal(fwd.arrow, 'end');
  assert.equal(rev.arrow, 'start');
  assert.ok(!V.drawMechanism(R('roller'), 0, null, BOX, AUTO).shapes.some((s) => s.tone === 'main'), 'stopped: no arrow');
});

test('ranges only grow, to nice numbers', () => {
  assert.equal(V.niceUp(66), 100);
  assert.equal(V.niceUp(1320), 2000);
  assert.equal(V.niceUp(0.13), 0.2);
  const a = V.growRange(null, [5]);
  assert.deepEqual(a, { lo: 0, hi: 10 });
  assert.equal(V.growRange(a, [3, null, NaN]), a, 'unchanged keeps the same object');
  assert.deepEqual(V.growRange(a, [-7]), { lo: -10, hi: 10 });
});

// ------------------------------------------------------------------------------------------------ statistics

test('error series: target minus measured, both held, at every sample time', () => {
  const target = { t: [1, 3], v: [10, 20] };
  const measured = { t: [0, 2, 3, 4], v: [0, 4, 15, 19] };
  assert.deepEqual(V.errorSeries(target, measured), { t: [1, 2, 3, 4], v: [10, 6, 5, 1] });
  assert.deepEqual(V.errorSeries(undefined, measured), { t: [], v: [] });
});

test('error statistics are time weighted (a held value counts for as long as it holds)', () => {
  // 1 for 9 s, then -1 for 1 s: mean 0.8 by time (0 by sample count)
  const s = { t: [0, 9], v: [1, -1] };
  const st = V.errorStats(s, 0, 10);
  assert.ok(near(st.mean, 0.8, 0.01), `mean ${st.mean}`);
  assert.ok(near(st.rms, 1, 1e-9));
  assert.equal(st.max, 1);
  assert.ok(near(st.seconds, 10, 1e-6));
  assert.equal(st.bins.length, 9);
  assert.equal(st.bins.reduce((a, b) => a + b, 0), st.n);
  assert.ok(st.bins[8] > st.bins[0] * 5, 'most of the time at +1');
  // a window that starts after the last change still holds it
  const late = V.errorStats(s, 20, 30);
  assert.equal(late.mean, -1);
  assert.equal(V.errorStats(s, -10, -5), null, 'before the first sample');
  assert.equal(V.errorStats({ t: [], v: [] }, 0, 1), null);
  assert.equal(V.errorStats(undefined, 0, 1), null);
});

test('windows: Visible, AUTO, TELEOP, and the last 10 or 30 s', () => {
  let phases = [];
  phases = V.trackPhase(phases, 'auto', 100);
  assert.equal(V.trackPhase(phases, 'auto', 105), phases, 'the same run keeps the list');
  phases = V.trackPhase(phases, null, 130);
  phases = V.trackPhase(phases, 'teleop', 140);
  assert.deepEqual(phases, [
    { kind: 'auto', t0: 100, t1: 130 },
    { kind: 'teleop', t0: 140, t1: null },
  ]);
  assert.deepEqual(V.windowRange('auto', 200, 0, phases), [100, 130]);
  assert.deepEqual(V.windowRange('teleop', 200, 0, phases), [140, 200], 'a running TELEOP ends now');
  assert.deepEqual(V.windowRange('last10', 200, 0, phases), [190, 200]);
  assert.deepEqual(V.windowRange('last30', 200, 0, phases), [170, 200]);
  assert.deepEqual(V.windowRange('visible', 200, 150, phases), [150, 200]);
  assert.equal(V.windowRange('auto', 200, 0, []), null, 'no AUTO run seen');
  let many = [];
  for (let i = 0; i < 50; i++) many = V.trackPhase(many, i % 2 ? 'auto' : 'teleop', i);
  assert.equal(many.length, 20, 'at most 20 runs kept');
  assert.deepEqual(V.STATS_WINDOWS.map((w) => w.label), ['Visible', 'AUTO', 'TELEOP', '10 s', '30 s']);
});

// ------------------------------------------------------------------------------------------------ layout

test('cells: as many as fit at about 170 px, closest to square, a pager for the rest', () => {
  assert.deepEqual(V.cellLayout(1, 400, 300), { cols: 1, rows: 1, perPage: 1, pager: false });
  assert.deepEqual(V.cellLayout(2, 400, 200), { cols: 2, rows: 1, perPage: 2, pager: false });
  assert.deepEqual(V.cellLayout(2, 200, 400), { cols: 1, rows: 2, perPage: 2, pager: false });
  assert.deepEqual(V.cellLayout(4, 400, 400), { cols: 2, rows: 2, perPage: 4, pager: false });
  const many = V.cellLayout(9, 400, 300);
  assert.equal(many.pager, true);
  assert.equal(many.perPage, many.cols * many.rows);
  assert.deepEqual(V.cellLayout(0, 400, 300).perPage, 1);
});

test('the details strip: hidden in a small card, header rows and number columns by width', () => {
  assert.equal(V.stripLayout(250, 400).show, false);
  assert.equal(V.stripLayout(500, 280).show, false);
  const narrow = V.stripLayout(320, 400, true);
  assert.equal(narrow.show, true);
  assert.equal(narrow.headerRows, 2);
  assert.equal(narrow.histogram, false);
  const wide = V.stripLayout(1000, 500, true);
  assert.equal(wide.headerRows, 1);
  assert.equal(wide.histogram, true);
  assert.equal(wide.cols, 8);
  assert.equal(wide.h, V.STRIP_HEADER_H + 6 + V.STRIP_ROW_H + 6, 'one row of numbers');
  assert.ok(narrow.h > wide.h);
  // every number gets about 100 px (the audit found '✓ At target' cut off at 88 px a column)
  for (let w = 300; w <= 2400; w += 10) {
    const s = V.stripLayout(w, 500, true);
    if (s.cols > 2) assert.ok((w - (s.histogram ? 132 : 0)) / s.cols >= 100, `${w} px: ${s.cols} columns`);
  }
});

test('the drawing gets its space first: the default 6x6 card keeps the cells at least MIN_CELLS_H_MULTI tall', () => {
  // the walk's 6 x 6 card at 1366 x 768: about 356 x 320 px inside, six mechanisms
  const s = V.stripLayout(356, 320, true);
  assert.equal(s.show, true);
  assert.ok(320 - s.h - 8 >= V.MIN_CELLS_H_MULTI - 8, `cells keep ${320 - s.h - 8} px`);
  assert.ok(s.count >= 1 && s.count < 8, `a short strip shows the first numbers only (${s.count})`);
  assert.equal(s.count, Math.min(8, s.rows * s.cols));
  // the full strip comes back as soon as there is room for it and the cells
  const tall = V.stripLayout(356, 520, true);
  assert.equal(tall.count, 8);
  assert.equal(tall.rows, Math.ceil(8 / tall.cols));
  // not one row fits: the strip hides
  assert.equal(V.stripLayout(356, 300, true).show, false);
  for (let h = 300; h <= 900; h += 10) {
    for (const w of [320, 480, 760, 1200]) {
      const st = V.stripLayout(w, h, true);
      if (st.show) assert.ok(h - st.h >= V.MIN_CELLS_H_MULTI, `${w} x ${h}: the cells keep ${h - st.h} px`);
    }
  }
});

// ------------------------------------------------------------------------------------------------ status

test('status: At target, Moving, Idle (no target), and Off (a stopped wheel with a zero target), whatever AtTarget says', () => {
  const st = (o) => V.mechStatus({ kind: 'lift', at: null, value: null, target: null, hi: 100, ageS: null, ...o });
  assert.deepEqual(st({ at: true, value: 10, target: 10 }), { kind: 'at', icon: '✓', text: 'At target' });
  assert.deepEqual(st({ at: false, value: 5, target: 10 }), { kind: 'moving', icon: '…', text: 'Moving' });
  assert.equal(st({ at: null, value: 5, target: 10 }), null, 'no AtTarget topic: no status');
  assert.equal(st({ value: 5 }), null, 'no AtTarget and no target: nothing to say');
  // the walk: a flywheel sends AtTarget false while idle, with no target
  assert.equal(st({ kind: 'flywheel', at: false, value: 0, target: null }).text, 'Idle');
  assert.equal(st({ kind: 'flywheel', at: false, value: 0, target: 0 }).text, 'Off');
  assert.equal(st({ kind: 'flywheel', at: false, value: 1, target: 0, hi: 1500 }).text, 'Off', 'under 2% of the speed range is stopped');
  assert.equal(st({ kind: 'flywheel', at: false, value: 800, target: 0, hi: 1500 }).text, 'Moving', 'still coasting down to a zero target');
  assert.equal(st({ kind: 'flywheel', at: false, value: 300, target: 1200, hi: 1500 }).text, 'Moving');
  assert.equal(st({ kind: 'lift', at: false, value: 0, target: 0 }).text, 'Moving', 'a position target of 0 is a real target');
});

test('status: values that claimed motion and stopped changing are stale, with their age in words', () => {
  const st = (o) => V.mechStatus({ kind: 'flywheel', at: true, value: 560, target: 550, hi: 1500, ageS: null, ...o });
  // the walk: the test runner's Launcher stayed at "At target 560" after the test ended
  assert.deepEqual(st({ ageS: 12 }), { kind: 'stale', icon: '⏸', text: 'No new values for 12 s' });
  assert.equal(st({ ageS: V.STALE_AFTER_S - 0.5 }).kind, 'at', 'fresh enough');
  assert.equal(st({ ageS: 30, value: 0, target: 0, at: false }).kind, 'idle', 'a stopped wheel sends nothing new: not stale');
  // a position mechanism resting at its target sends nothing new, and that is not stale; moving toward one is
  const lift = (o) => V.mechStatus({ kind: 'lift', at: true, value: 10, target: 10, hi: 30, ageS: 60, ...o });
  assert.equal(lift({}).kind, 'at');
  assert.equal(lift({ at: false, value: 4 }).kind, 'stale');
  assert.equal(V.ageWords(0.2), '1 s');
  assert.equal(V.ageWords(12.4), '12 s');
  assert.equal(V.ageWords(125), '2 min 5 s');
  assert.equal(V.ageWords(12 * 60 + 5), '12 min');
  assert.equal(V.ageWords(3600 + 180), '1 h 3 min');
});

test('ageOf: the newest change of an item\'s topics against now (robot seconds); null without a time', () => {
  const ts = { 'L/Measured': 10_000, 'L/Setpoint': 4_000 };
  assert.equal(V.ageOf(ts, ['L/Measured', 'L/Setpoint', undefined], 22), 12);
  assert.equal(V.ageOf(ts, ['L/Other'], 22), null);
  assert.equal(V.ageOf(ts, ['L/Measured'], 0), null, 'no clock yet');
  assert.equal(V.ageOf(ts, ['L/Measured'], 5), 0, 'never negative');
});

test('groupRange: the measured meta range, else the soft limits in meta.mech with their units (a dial uses it)', () => {
  assert.deepEqual(V.groupRange(SIM, 'Lift'), { min: 0, max: 26, units: 'in' });
  assert.deepEqual(V.groupRange(SIM, 'Arm'), { min: 0, max: 120, units: 'deg' });
  assert.equal(V.groupRange(SIM, 'Shooter'), null, 'no meta range and no meta.mech: it grows from the values');
  const own = topics([
    ['T/Setpoint', 'double', { role: 'setpoint', group: 'T', units: 'deg', mech: { type: 'turret', units: 'deg', min: -90, max: 90 } }],
    ['T/Measured', 'double', { role: 'measured', group: 'T', units: 'deg', min: -180, max: 180 }],
  ]);
  assert.deepEqual(V.groupRange(own, 'T'), { min: -180, max: 180, units: 'deg' }, 'the measured meta wins');
  const wheel = topics(mechRows('W', 'ticks/s', { type: 'flywheel', units: 'ticks', min: 0, max: 1 }));
  assert.equal(V.groupRange(wheel, 'W'), null, "a wheel's position limits are not a speed range");
});

// ------------------------------------------------------------------------------------------------ Copy as Java

const JAVA_SRC = fs.readFileSync(path.join(REPO, 'robot/src/com/kinetic/KineticMechanismView.java'), 'utf8');
const KINETIC_SRC = fs.readFileSync(path.join(REPO, 'robot/src/com/kinetic/Kinetic.java'), 'utf8');

/** Every builder method a snippet calls exists in the library, with the arguments counted. */
function assertApi(code) {
  const lines = code.split('\n').filter((l) => !l.trim().startsWith('//'));
  for (const l of lines) {
    for (const m of l.matchAll(/\.(\w+)\(/g)) {
      const name = m[1];
      if (name === 'mechanismView') {
        assert.match(KINETIC_SRC, /public static KineticMechanismView mechanismView\(String name, double width, double height\)/);
        continue;
      }
      assert.match(JAVA_SRC, new RegExp(`public \\w+ ${name}\\(`), `KineticMechanismView has ${name}()`);
    }
  }
}

test('Copy as Java: a view tree node for node, with color, weight, and units', () => {
  const r = V.resolveItem(SIM, { id: 'view:Carriage/State', source: 'view', ref: 'Carriage/State' });
  const code = V.copyAsJava([{ r, layout: V.layoutTree(r.tree, []) }]);
  assert.match(code, /KineticMechanismView carriageView = Kinetic\.mechanismView\("CarriageView", 24, 40\);/);
  assert.match(code, /KineticMechanismView\.Root base = carriageView\.root\("Base", 12, 2\);/);
  assert.match(code, /KineticMechanismView\.Ligament stage = base\.ligament\("Stage", 6, 90\)\.weight\(6\);/);
  assert.match(code, /KineticMechanismView\.Ligament wrist = stage\.ligament\("Wrist", 8, -90\)\.color\("#FF8800"\);/);
  assert.match(code, /KineticMechanismView\.Wheel intake = wrist\.wheel\("Intake", 2\);/);
  assert.match(code, /\ncarriageView\.send\(\);/);
  assert.doesNotMatch(code, /\.units\(/, 'inches are the default');
  assertApi(code);
  const metric = V.resolveItem(topics([['M/State', 'double[]', { role: 'mechanismView', group: 'M', mech: { ...LIFT_VIEW, units: 'cm' } }]]), { id: 'v', source: 'view', ref: 'M/State' });
  assert.match(V.copyAsJava([{ r: metric, layout: V.layoutTree(metric.tree, []) }]), /mView\.units\("cm"\);/);
});

test('Copy as Java: mechanisms and app-only bars become small trees; names are safe Java', () => {
  const items = ['Lift', 'Arm', 'Shooter'].map((g) => V.resolveItem(SIM, { id: `group:${g}`, source: 'group', ref: g }));
  items.push(V.resolveItem(SIM, { id: 'b', source: 'bind', ref: 'Pinpoint/x', kind: 'turret', label: 'class "x"', scale: 2, offset: 1 }));
  const code = V.copyAsJava(items.map((r) => ({ r, layout: null })));
  assert.match(code, /Kinetic\.mechanismView\("LiftView", 12, 32\);/);
  assert.match(code, /\.root\("Base", 6, 1\)\.ligament\("Frame", 3, 90\)\.weight\(10\);/);
  assert.match(code, /KineticMechanismView\.Ligament lift = liftFrame\.ligament\("Lift", 0, 0\)\.weight\(6\);/);
  assert.match(code, /\/\/ lift\.length\(measured\)\.targetLength\(target\);/);
  assert.match(code, /\/\/ arm\.angle\(measured\)\.targetAngle\(target\); \/\/ 0 = horizontal, forward/);
  assert.match(code, /KineticMechanismView\.Wheel shooter = shooterView\.root\("Hub", 5, 5\)\.wheel\("Shooter", 3\);/);
  assert.match(code, /\.ligament\("class \\"x\\"", 12, 90\)/, 'quotes escaped in the string');
  assert.match(code, /KineticMechanismView\.Ligament classX = /, 'a reserved word is not an identifier');
  assert.match(code, /the app draws it from Pinpoint\/x, times 2 plus 1/);
  assert.equal((code.match(/\.send\(\);/g) || []).length, 4, 'one send per view');
  assertApi(code);
  assert.equal(V.copyAsJava([]), '');
  assert.equal(V.javaIdent('2nd stage', new Set()), 'm2ndStage');
  const used = new Set(['lift']);
  assert.equal(V.javaIdent('Lift', used), 'lift2');
  assert.equal(V.javaNumber(1 / 3), '0.3333');
  assert.equal(V.javaNumber(-0.00001), '0');
  assert.equal(V.javaString('a\\b\n'), '"a\\\\b\\n"');
});

// ------------------------------------------------------------------------------------------------ the card (rendered)

function installBrowserStandIns() {
  const anything = () =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : anything()),
      apply: () => anything(),
      construct: () => anything(),
      set: () => true,
    });
  const store = new Map();
  globalThis.window ??= globalThis;
  globalThis.devicePixelRatio ??= 1;
  globalThis.document ??= anything();
  globalThis.localStorage ??= {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.getComputedStyle ??= () => ({ getPropertyValue: () => '' });
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.dispatchEvent ??= () => true;
  globalThis.requestAnimationFrame ??= (fn) => setTimeout(() => fn(performance.now()), 0);
  globalThis.cancelAnimationFrame ??= (h) => clearTimeout(h);
  globalThis.WebSocket ??= class {
    static OPEN = 1;
    send() {}
    close() {}
  };
  const realInterval = setInterval;
  globalThis.setInterval = (...a) => {
    const t = realInterval(...a);
    t.unref?.();
    return t;
  };
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-mechview-'));
  const out = path.join(tmp, 'bundle.cjs');
  const patch = path.join(tmp, 'ssr-snapshot.js');
  fs.writeFileSync(patch, ["import React from 'react';", 'const use = React.useSyncExternalStore;', 'React.useSyncExternalStore = (subscribe, get) => use(subscribe, get, get);'].join('\n'));
  await build({
    stdin: {
      contents: [
        `import ${JSON.stringify(patch.split(path.sep).join('/'))};`,
        `export * from './src/widgets/special/MechanismViewWidget.tsx';`,
        `export { useRobot } from './src/robot/store';`,
        `export { pushSample } from './src/robot/history';`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'mechview.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.svg': 'text' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
    nodePaths: [path.join(APP, 'node_modules')],
  });
  installBrowserStandIns();
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

function render(config, values, extra = {}) {
  const claw = topics([['Claw/Setpoint', 'double', { role: 'setpoint', group: 'Claw', mech: { type: 'servo', units: '', min: 0, max: 1 } }]]);
  M.useRobot.setState({
    topics: { ...SIM, ...claw },
    values,
    valueTs: {},
    topicsListed: true,
    source: 'live',
    status: 'connected',
    hello: { t: 'hello', features: { simDrag: true } },
    opModeState: { t: 'opmodeState', name: 'Driver TeleOp', state: 'RUNNING' },
    ...extra,
  });
  const def = M.mechanismViewWidget;
  return M.renderToStaticMarkup(M.createElement(def.component, { id: 'w', config, setConfig() {}, width: 760, height: 520, editing: false }));
}

const LIVE = {
  'Lift/Measured': 10,
  'Lift/Setpoint': 12.5,
  'Lift/AtTarget': false,
  'Lift/Error': 2.5,
  'Arm/Measured': 45,
  'Arm/Setpoint': 45,
  'Arm/AtTarget': true,
  'Arm/Error': 0,
  'Shooter/VelocityTps': 1180,
  'Shooter/TargetTps': 1200,
  'Shooter/AtSpeed': false,
  'Carriage/State': [10, null, 14, null, null, null, null, null, null, null, null, null],
  'Claw/Setpoint': 0.35,
};

test('the card draws every mechanism with its words: value, target, error in units, and AtTarget as icon plus text', () => {
  const html = render({ items: null, window: 'last30', details: true }, LIVE);
  for (const id of ['group:arm', 'group:lift', 'view:Carriage/State', 'group:shooter']) assert.match(html, new RegExp(`data-mech-view-cell="${id.replace('/', '\\/')}"`), id);
  assert.match(html, /10\.0 in, target 12\.5/);
  assert.match(html, /Error 2\.50 in/);
  assert.match(html, /<span aria-hidden="true">…<\/span> Moving/);
  assert.match(html, /<span aria-hidden="true">✓<\/span> At target/);
  assert.match(html, /Stage 10\.0 in, target 14\.0/, 'the view part with a target');
  assert.match(html, /Error 4\.00 in/);
  assert.match(html, /aria-label="Lift, 10\.0 in, target 12\.5, Error 2\.50 in, Moving"/, 'the screen-reader name says it all');
  assert.match(html, /data-mech-view-details/);
  assert.match(html, /Copy as Java/);
  assert.match(html, /aria-label="Error statistics over"/);
});

test('the card: a flywheel idle with AtTarget false reads Idle; values that stopped changing read stale with their age', () => {
  const idle = render({ items: [{ id: 'group:shooter', source: 'group', ref: 'Shooter' }], details: false }, { 'Shooter/VelocityTps': 0, 'Shooter/AtSpeed': false });
  assert.match(idle, /<span aria-hidden="true">–<\/span> Idle/);
  assert.doesNotMatch(idle, /Moving/);
  assert.match(idle, /data-mech-view-status="idle"/);
  // the robot clock is at 40 s (history); the shooter's values last changed at 10 s
  const values = { 'Shooter/VelocityTps': 560, 'Shooter/TargetTps': 550, 'Shooter/AtSpeed': true };
  M.pushSample('Clock/Loop', 40, 1);
  const stale = render(
    { items: [{ id: 'group:shooter', source: 'group', ref: 'Shooter' }], details: false },
    values,
    { valueTs: { 'Shooter/VelocityTps': 10_000, 'Shooter/TargetTps': 10_000, 'Shooter/AtSpeed': 10_000 } },
  );
  assert.match(stale, /<span aria-hidden="true">⏸<\/span> No new values for \d+ s/);
  assert.match(stale, /data-mech-view-status="stale"/);
  assert.doesNotMatch(stale, /At target/);
});

test('a servo shows its commanded position with a "Commanded" badge; null view slots render as unset', () => {
  const html = render({ items: [{ id: 'group:claw', source: 'group', ref: 'Claw' }, { id: 'view:Carriage/State', source: 'view', ref: 'Carriage/State' }], details: false }, { 'Claw/Setpoint': 0.35, 'Carriage/State': [null, null, null, null, NaN] });
  assert.match(html, /data-mech-view-commanded[^>]*>Commanded</);
  assert.match(html, /Claw, commanded position, 0\.35/);
  assert.match(html, /3 parts, no targets set/);
  assert.doesNotMatch(html, /data-mech-view-details/, 'details off');
  const missing = render({ items: [{ id: 'view:Carriage/State', source: 'view', ref: 'Carriage/State' }] }, {});
  assert.match(missing, /3 parts, no targets set/, 'no value at all: the tree as added');
});

test('empty states: hidden, offline, and nothing sent', () => {
  assert.match(render({ items: [{ id: 'group:lift', source: 'group', ref: 'Lift', hidden: true }] }, LIVE), /Every mechanism is hidden/);
  assert.match(render({ items: null }, {}, { topics: {}, source: 'live', status: 'disconnected' }), /Connect to the robot, or replay a recording/);
  assert.match(render({ items: null }, {}, { topics: {}, opModeState: null }), /aren(&#x27;|')t sent yet/);
});

test('the definition: a mechanismView topic is its best fit, and a dropped topic starts the card with it', () => {
  const def = M.mechanismViewWidget;
  assert.equal(def.type, 'mechanismView');
  assert.equal(def.fit(SIM['Carriage/State']), 10);
  assert.equal(def.fit(SIM['Lift/Setpoint']), 2, 'offered for a setpoint with meta.mech, below the Mechanisms dial');
  assert.equal(def.fit(SIM['Pinpoint/x']), 0);
  assert.deepEqual(def.defaultConfig(SIM['Carriage/State']).items, [{ id: 'view:Carriage/State', source: 'view', ref: 'Carriage/State' }]);
  assert.deepEqual(def.defaultConfig(SIM['Arm/Measured']).items, [{ id: 'group:arm', source: 'group', ref: 'Arm' }]);
  assert.equal(def.defaultConfig(undefined).items, null);
  assert.deepEqual(def.topicsOf({ items: [{ id: 'b', source: 'bind', ref: 'A/x', target: 'A/t' }, { id: 'g', source: 'group', ref: 'Lift' }] }), ['A/x', 'A/t']);
});

// ------------------------------------------------------------------------------------------------ wiring

test('registered, offered by role in widgetFactory, embedded in the Calibrate step, and visited by the UI audit', () => {
  const index = read('src/widgets/special/index.ts');
  assert.match(index, /import \{ mechanismViewWidget \} from '\.\/MechanismViewWidget';/);
  assert.match(index, /\n  mechanismViewWidget,\n/);
  const factory = read('src/dashboard/widgetFactory.ts');
  assert.match(factory, /mechanismView: \{ type: 'mechanismView', score: 10 \}/);
  assert.match(factory, /ROLE_WIDGET\[role\]/);
  const cal = read('src/pages/mechanisms/CalibrateStep.tsx');
  assert.match(cal, /import \{ MechanismViewPanel \} from '\.\.\/\.\.\/widgets\/special\/MechanismViewWidget';/);
  assert.match(cal, /<MechanismViewPanel group=\{name\} label=\{label\} limits=\{k\.limits \? \{ min: k\.limits\.min, max: k\.limits\.max, units: k\.units \} : null\} \/>/);
  assert.match(cal, /data-mech-live-view/);
  const visits = read('scripts/ui-audit/visit-page.mjs');
  const audit = read('scripts/ui-audit/visits/mechanism-view.mjs');
  assert.match(visits, /if \(p\.id === 'dashboard' \|\| p\.id === 'mechanisms'\) await visitMechanismView\(page, combo, p\);/);
  const start = audit.indexOf('async function visitMechanismView(');
  const fn = audit.slice(start, audit.indexOf('\n}\n', start));
  assert.match(fn, /withOpModeLock\(/, 'it starts an OpMode only under the OpMode lock');
  assert.match(fn, /simOp\('stop', op\.name\)/, 'and stops it');
  assert.match(fn, /kinds\.includes\('lift'\) \|\| !kinds\.includes\('arm'\)|!kinds\.includes\('lift'\) \|\| !kinds\.includes\('arm'\)/, 'the real lift and arm are required');
  assert.match(fn, /data-mech-live-view/);
});
