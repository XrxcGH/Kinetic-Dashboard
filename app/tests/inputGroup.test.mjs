// Unit tests for the Robot inputs card (widgets/special/InputGroupWidget.tsx) and the slider
// ranges of §6.11 (resolveSliderRange, RangeSlider, and RobotButton in widgets/basic/inputs.tsx).  The widgets are .tsx
// (no JSX in node --test), so this bundles InputGroupWidget.tsx, React, and the robot store with esbuild (the app's own
// build tool) into one CommonJS file in a fresh OS temp folder, loads it, and renders the widget with react-dom/server
// against the real store.  Nothing is written inside the repository or node_modules.  Fixtures are generic and
// simulator-shaped; no team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Some app modules touch the browser when they load (the Electron bridge on `window`, the UI scale on
 * `document.documentElement`, saved settings in `localStorage`).  Server rendering never needs a real DOM, so a
 * permissive stand-in answers every such call (this test file runs in its own process).
 */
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
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
}

/** The bundle's exports: the widget module, plus React, react-dom/server, and the store from the same bundle. */
let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-input-group-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export * from ${src('src/widgets/special/InputGroupWidget.tsx')};`,
        `export { resolveSliderRange, RangeSlider, RobotButton, inputWidgets } from ${src('src/widgets/basic/inputs.tsx')};`,
        `export { useRobot } from ${src('src/robot/store.ts')};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'inputGroup.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
  });
  installBrowserStandIns();
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** A topic map from [name, type, kind, writable, meta?] rows. */
function topics(rows) {
  const out = {};
  for (const [name, type, kind, writable, meta] of rows) out[name] = { name, type, writable, ...(kind ? { kind } : {}), ...(meta ? { meta } : {}) };
  return out;
}

/** What the simulator publishes, roughly: one button, a toggle, two numbers (one with a range), and read-only values. */
const SIM = topics([
  ['Shooter/Record row', 'boolean', 'button', true],
  ['Drive/Slow mode', 'boolean', 'toggle', true],
  ['Arm/Target', 'double', 'number', true, { min: 0, max: 90, step: 1, units: 'deg', group: 'Arm' }],
  ['Shooter/Trim', 'double', 'number', true],
  ['Shooter/VelocityTps', 'double', 'value', false],
  ['Robot/Battery', 'double', undefined, false],
  ['Auto/Route', 'string', 'chooser', true, { options: ['Left', 'Right'] }],
]);

/** A tunable field. */
function field(id, extra = {}) {
  const name = id.split('.').pop();
  return { id, group: id.slice(0, id.lastIndexOf('.')), name, className: 'X', type: 'double', value: 0, defaultValue: 0, saved: false, modified: false, ...extra };
}

const TUNABLES = Object.fromEntries(
  [
    field('Arm.TARGET_DEG', { role: 'setpoint', declared: true, min: 0, max: 90, step: 5, label: 'Arm target', units: 'deg' }),
    field('Arm.HOME', { role: 'setpoint', declared: true, min: 0, max: 10 }),
    field('Arm.LOCKED', { role: 'setpoint', declared: true, min: 0, max: 10, readOnly: true }),
    field('Arm.UNDECLARED', { role: 'setpoint', declared: false, min: 0, max: 10 }),
    field('Arm.HALF', { role: 'setpoint', declared: true, min: 0 }),
    field('Drive.KP', { role: 'gain', declared: true, min: 0, max: 1 }),
  ].map((f) => [f.id, f]),
);

const kindsOf = (rows) => rows.map((r) => `${r.kind}:${r.topic ?? r.id}`);

// ------------------------------------------------------------------------------------------------ §6.11 ranges

test('resolveSliderRange: config first, then the declared tunable, then meta; null without both bounds', () => {
  const { resolveSliderRange: R } = M;
  assert.deepEqual(R({ min: 0, max: 10 }, undefined, { min: 5, max: 6 }), { min: 0, max: 10, step: 0.1 });
  assert.deepEqual(R({}, undefined, { min: 0, max: 50, step: 5 }), { min: 0, max: 50, step: 5 });
  // Each bound separately: config min, meta max.
  assert.deepEqual(R({ min: 10 }, undefined, { min: 0, max: 50 }), { min: 10, max: 50, step: 0.4 });
  // A declared tunable wins over meta; its declared step, and 1 for a declared whole number.
  const t = field('A.B', { declared: true, min: 0, max: 4, step: 0.5 });
  assert.deepEqual(R({}, t, { min: -100, max: 100 }), { min: 0, max: 4, step: 0.5 });
  assert.deepEqual(R({}, field('A.I', { type: 'int', declared: true, min: 0, max: 20 })), { min: 0, max: 20, step: 1 });
  // An undeclared tunable's range is ignored (the robot does not enforce it).
  assert.equal(R({}, field('A.U', { declared: false, min: 0, max: 4 })), null);
  // divisions beat the robot's step; a config step beats divisions.
  assert.deepEqual(R({ divisions: 4 }, undefined, { min: 0, max: 8, step: 0.5 }), { min: 0, max: 8, step: 2 });
  assert.deepEqual(R({ step: 3, divisions: 4 }, undefined, { min: 0, max: 8 }), { min: 0, max: 8, step: 3 });
  // No range, half a range, an empty or inverted range, or non-numbers: null.
  assert.equal(R({}, undefined, undefined), null);
  assert.equal(R(undefined, undefined, { min: 0 }), null);
  assert.equal(R({ min: 5, max: 5 }), null);
  assert.equal(R({ min: 6, max: 5 }), null);
  assert.equal(R({}, undefined, { min: '0', max: '1' }), null);
  assert.equal(R({ min: NaN, max: 1 }), null);
  // A saved 0 to 1 still wins (old layouts keep their range).
  assert.deepEqual(R({ min: 0, max: 1 }, undefined, { min: 0, max: 90 }), { min: 0, max: 1, step: 0.01 });
});

test('number-slider defaultConfig leaves min and max empty when the topic has no range', () => {
  const slider = M.inputWidgets.find((d) => d.type === 'number-slider');
  const c = slider.defaultConfig({ name: 'X/Y', type: 'double', writable: true, kind: 'number' });
  assert.equal(c.min, undefined);
  assert.equal(c.max, undefined);
  const r = slider.defaultConfig(SIM['Arm/Target']);
  assert.equal(r.min, 0);
  assert.equal(r.max, 90);
  assert.equal(r.step, 1);
});

// ------------------------------------------------------------------------------------------------ rows

test('inputGroupRows: the automatic list is every writable input of the kinds, buttons first, then names A to Z', () => {
  const rows = M.inputGroupRows({ kinds: ['button', 'toggle', 'number'], topics: null }, SIM);
  assert.deepEqual(kindsOf(rows), ['button:Shooter/Record row', 'toggle:Drive/Slow mode', 'number:Arm/Target', 'number:Shooter/Trim']);
  const arm = rows.find((r) => r.topic === 'Arm/Target');
  assert.deepEqual(arm.range, { min: 0, max: 90, step: 1 });
  assert.equal(arm.units, 'deg');
  assert.equal(arm.label, 'Target');
  // No range: a number input, stepping by 1.
  const trim = rows.find((r) => r.topic === 'Shooter/Trim');
  assert.equal(trim.range, null);
  assert.equal(trim.step, 1);
});

test('inputGroupRows: kinds, group (meta.group or first folder, any case), and meta.label', () => {
  assert.deepEqual(kindsOf(M.inputGroupRows({ kinds: ['button'], topics: null }, SIM)), ['button:Shooter/Record row']);
  assert.deepEqual(kindsOf(M.inputGroupRows({ kinds: ['number'], topics: null, group: 'arm' }, SIM)), ['number:Arm/Target']);
  assert.deepEqual(kindsOf(M.inputGroupRows({ kinds: ['button', 'number'], topics: null, group: 'SHOOTER' }, SIM)), ['button:Shooter/Record row', 'number:Shooter/Trim']);
  const grouped = topics([['Bot/Lift goal', 'double', 'number', true, { group: 'Lift', label: 'Lift height' }]]);
  const rows = M.inputGroupRows({ kinds: ['number'], topics: null, group: 'Lift' }, grouped);
  assert.deepEqual(kindsOf(rows), ['number:Bot/Lift goal']);
  assert.equal(rows[0].label, 'Lift height');
  // Writable topics without a kind still count by type; read-only ones and choosers never do.
  const loose = topics([
    ['A/flag', 'boolean', undefined, true],
    ['A/gain', 'double', undefined, true],
    ['A/ro', 'double', undefined, false],
    ['A/text', 'string', 'text', true],
  ]);
  assert.deepEqual(kindsOf(M.inputGroupRows({ kinds: ['toggle', 'number'], topics: null }, loose)), ['toggle:A/flag', 'number:A/gain']);
});

test('inputGroupRows: the same leaf in two groups gets the group in front', () => {
  const gains = topics([
    ['Shooter/PIDF/kP', 'double', undefined, true, { role: 'gain', group: 'Shooter' }],
    ['Arm/kP', 'double', undefined, true],
    ['Arm/kD', 'double', undefined, true],
    ['Lift/kP', 'double', undefined, true, { label: 'Lift gain' }],
  ]);
  const labels = M.inputGroupRows({ kinds: ['number'], topics: null }, gains).map((r) => r.label);
  assert.deepEqual(labels, ['kD', 'Arm kP', 'Lift gain', 'Shooter kP']);
});

test('inputGroupRows: setpoint tunables join as slider rows (declared, finite range, writable), sorted by id', () => {
  const rows = M.inputGroupRows({ kinds: ['number'], topics: null, tunableRoles: ['setpoint'] }, {}, TUNABLES);
  assert.deepEqual(kindsOf(rows), ['tunable:Arm.HOME', 'tunable:Arm.TARGET_DEG']);
  const t = rows.find((r) => r.id === 'Arm.TARGET_DEG');
  assert.equal(t.label, 'Arm target');
  assert.equal(t.units, 'deg');
  assert.deepEqual(t.range, { min: 0, max: 90, step: 5 });
  // Without tunableRoles there are none; another role picks other fields.
  assert.deepEqual(M.inputGroupRows({ kinds: ['number'], topics: null }, {}, TUNABLES), []);
  assert.deepEqual(kindsOf(M.inputGroupRows({ kinds: ['number'], topics: null, tunableRoles: ['gain'] }, {}, TUNABLES)), ['tunable:Drive.KP']);
});

test('inputGroupRows: a chosen list keeps its order inside each kind and flags what it cannot show', () => {
  const rows = M.inputGroupRows({ kinds: ['button'], topics: ['Shooter/Trim', 'Gone/Topic', 'Shooter/VelocityTps', 'Shooter/Record row', 'Shooter/Trim'] }, SIM);
  assert.deepEqual(kindsOf(rows), ['button:Shooter/Record row', 'number:Shooter/Trim', 'missing:Gone/Topic', 'missing:Shooter/VelocityTps']);
  assert.equal(rows[2].reason, 'unpublished');
  assert.equal(rows[3].reason, 'notInput');
});

test('inputGroupRows: pinned items replace the automatic list, with their labels and ranges; empty topics are skipped', () => {
  const items = [{ topic: 'Shooter/Trim', label: 'Trim', min: -5, max: 5 }, { topic: '' }, { topic: 'Arm/Target' }, { topic: 'Shooter/Trim' }];
  const rows = M.inputGroupRows({ kinds: ['button'], topics: null, items, tunableRoles: ['setpoint'] }, SIM, TUNABLES);
  assert.deepEqual(kindsOf(rows), ['number:Shooter/Trim', 'number:Arm/Target']);
  assert.equal(rows[0].label, 'Trim');
  assert.deepEqual(rows[0].range, { min: -5, max: 5, step: 0.1 });
  assert.deepEqual(rows[1].range, { min: 0, max: 90, step: 1 });
  // All items unresolved: the automatic list is not used either.
  assert.deepEqual(M.inputGroupRows({ kinds: ['button'], topics: null, items: [{ topic: '' }] }, SIM), []);
});

test('emptyCopy: the §5 titles for buttons and sliders, and an OpMode note before one has run', () => {
  assert.equal(M.emptyCopy({ kinds: ['button'] }, true).title, 'No buttons from the robot yet');
  // Setup's Robot buttons card (buttons and toggles) keeps the §5 title, and its hint names both calls.
  const setup = M.emptyCopy({ kinds: ['button', 'toggle'] }, true);
  assert.equal(setup.title, 'No buttons from the robot yet');
  assert.match(setup.hint, /Kinetic\.button.*Kinetic\.toggle/);
  assert.equal(M.emptyCopy({ kinds: ['number'], tunableRoles: ['setpoint'] }, true).title, 'No sliders from the robot yet');
  assert.match(M.emptyCopy({ kinds: ['number'], tunableRoles: ['setpoint'] }, true).hint, /@KineticTunable/);
  assert.equal(M.emptyCopy({ kinds: ['number'] }, true).title, 'No sliders from the robot yet');
  // Without tunableRoles a tunable never shows here, so the hint does not suggest one.
  assert.doesNotMatch(M.emptyCopy({ kinds: ['number'] }, true).hint, /@KineticTunable/);
  assert.equal(M.emptyCopy({ kinds: ['toggle'] }, true).title, 'No toggles from the robot yet');
  assert.equal(M.emptyCopy({ kinds: ['button', 'toggle', 'number'] }, true).title, 'No inputs from the robot yet');
  assert.match(M.emptyCopy({ kinds: ['button'] }, false).hint, /INIT one first/);
  assert.doesNotMatch(M.emptyCopy({ kinds: ['button'] }, true).hint, /INIT/);
  // Only library calls that exist (Kinetic.button, toggle, number; @KineticTunable).
  for (const k of [['button'], ['toggle'], ['number'], ['button', 'toggle'], ['button', 'number']]) {
    const { hint } = M.emptyCopy({ kinds: k }, true);
    for (const call of hint.match(/Kinetic\.\w+/g) ?? []) assert.ok(['Kinetic.button', 'Kinetic.toggle', 'Kinetic.number'].includes(call), call);
    assert.doesNotMatch(hint, /colour|behaviour|centre/);
  }
});

test('definition: Robot inputs, 4x3 default, 3x2 minimum, drop and topicsOf', () => {
  const d = M.inputGroup;
  assert.equal(d.type, 'input-group');
  assert.equal(d.name, 'Robot inputs');
  assert.deepEqual(d.defaultSize, { w: 4, h: 3 });
  assert.deepEqual(d.minSize, { w: 3, h: 2 });
  assert.deepEqual(d.defaultConfig(), { kinds: ['button', 'toggle', 'number'], topics: null });
  assert.deepEqual(d.defaultConfig(SIM['Shooter/Record row']).topics, ['Shooter/Record row']);
  assert.equal(d.defaultConfig(SIM['Robot/Battery']).topics, null);
  assert.equal(d.fit(SIM['Robot/Battery']), 0);
  assert.ok(d.fit(SIM['Arm/Target']) > 0);
  // A drop joins a chosen list once; the automatic list refuses it.
  assert.equal(d.acceptTopic({ kinds: ['button'], topics: null }, SIM['Arm/Target']), null);
  assert.deepEqual(d.acceptTopic({ kinds: ['button'], topics: ['Shooter/Record row'] }, SIM['Arm/Target']).topics, ['Shooter/Record row', 'Arm/Target']);
  assert.equal(d.acceptTopic({ kinds: ['button'], topics: ['Arm/Target'] }, SIM['Arm/Target']), null);
  assert.deepEqual(d.topicsOf({ kinds: [], topics: ['A/b'], items: [{ topic: 'C/d' }, { topic: '' }] }), ['C/d', 'A/b']);
});

// ------------------------------------------------------------------------------------------------ render

/**
 * Runs `fn` with the robot store showing `state`.  Server rendering reads a zustand store's server snapshot, which is
 * its initial-state object, so the fields are patched into that object and restored afterward.
 */
function withRobot(state, fn) {
  const init = M.useRobot.getInitialState();
  const saved = { ...init };
  Object.assign(init, state);
  M.useRobot.setState(init, true);
  try {
    return fn();
  } finally {
    for (const k of Object.keys(init)) if (!(k in saved)) delete init[k];
    Object.assign(init, saved);
    M.useRobot.setState(init, true);
  }
}

/** Renders the widget against a store state. */
function render(config, state, size = { width: 300, height: 200 }) {
  const props = { id: 'w1', config, setConfig() {}, width: size.width, height: size.height, editing: false };
  return withRobot(state, () => M.renderToStaticMarkup(M.createElement(M.inputGroup.component, props)));
}

const connected = (extra = {}) => ({ status: 'connected', source: 'live', topicsListed: true, topics: SIM, values: { 'Drive/Slow mode': true, 'Arm/Target': 45 }, tunableById: {}, ...extra });

test('render: offline, waiting, competition mode, and the empty states', () => {
  const cfg = { kinds: ['button'], topics: null };
  assert.match(render(cfg, { status: 'disconnected', source: 'live' }), /Waiting for the robot/);
  assert.match(render(cfg, { ...connected(), topicsListed: false, topics: {} }), /ws-waiting/);
  assert.match(render(cfg, { ...connected(), competitionLocal: true }), /Competition mode is on/);
  const empty = render(cfg, connected({ topics: {} }));
  assert.match(empty, /No buttons from the robot yet/);
  assert.match(empty, /ws-empty/);
  assert.match(render({ kinds: ['number'], topics: null, tunableRoles: ['setpoint'] }, connected({ topics: {} })), /No sliders from the robot yet/);
  assert.match(render({ kinds: ['button', 'toggle'], topics: null }, connected({ topics: {} })), /No buttons from the robot yet/);
});

test('render: buttons in a grid (40 px targets), a switch with its word, a slider, and a number input', () => {
  const html = render({ kinds: ['button', 'toggle', 'number'], topics: null }, connected());
  assert.match(html, /role="group" aria-label="Robot buttons"/);
  assert.match(html, /<button[^>]*class="btn primary bw-fill "[^>]*style="height:40px[^>]*title="Press Record row \(Shooter\/Record row\)"[^>]*data-audit-allow-truncate="true"/);
  assert.match(html, /role="switch"[^>]*aria-label="Slow mode"|aria-label="Slow mode"[^>]*role="switch"/);
  assert.match(html, />On</);
  assert.match(html, /type="range"[^>]*min="0" max="90" step="1" aria-label="Target" aria-valuetext="45" value="45"/);
  assert.match(html, /class="input small mono[^"]*"[^>]*aria-label="Trim"/);
  // Order: the button grid first, then the toggle, then the numbers.
  assert.ok(html.indexOf('Record row') < html.indexOf('Slow mode') && html.indexOf('Slow mode') < html.indexOf('Trim'));
});

test('render: tunable slider rows carry the Tunable chip; replay shows rows but disables presses', () => {
  const html = render({ kinds: ['number'], topics: null, tunableRoles: ['setpoint'] }, connected({ topics: {}, tunableById: TUNABLES }));
  assert.match(html, /class="chip"[^>]*>Tunable</);
  assert.match(html, /aria-label="Arm target"/);
  const replay = render({ kinds: ['button'], topics: null }, { ...connected(), status: 'disconnected', source: 'replay' });
  assert.match(replay, /<button[^>]*disabled=""[^>]*title="Connect to the robot to press it\."/);
});

test('render: the Button and Number slider widgets keep their output after the extraction', () => {
  const button = M.inputWidgets.find((d) => d.type === 'button');
  const slider = M.inputWidgets.find((d) => d.type === 'number-slider');
  withRobot(connected(), () => {
    const props = (config) => ({ id: 'w', config, setConfig() {}, width: 240, height: 100, editing: false });
    const b = M.renderToStaticMarkup(M.createElement(button.component, props({ topic: 'Shooter/Record row' })));
    assert.equal(
      b,
      '<button type="button" class="btn primary bw-fill " style="font-size:' +
        /font-size:([\d.]+px)/.exec(b)[1] +
        '" title="Press Shooter/Record row"><span class="bw-fill-text">Record row</span></button>',
    );
    const s = M.renderToStaticMarkup(M.createElement(slider.component, props({ binding: { kind: 'topic', name: 'Arm/Target' }, min: 0, max: 90 })));
    assert.match(s, /^<div class="bw-slider "><div class="bw-slider-head"/);
    // The config's range, and the topic's step (config, then tunable, then meta).
    assert.match(s, /type="range" class="bw-range"[^>]*min="0" max="90" step="1" aria-label="Arm\/Target" aria-valuetext="45" value="45"/);
    assert.match(s, /<svg class="bw-ticks"/);
    const coarse = M.renderToStaticMarkup(M.createElement(slider.component, props({ binding: { kind: 'topic', name: 'Arm/Target' }, min: 0, max: 90, step: 10 })));
    assert.match(coarse, /step="10"/);
    // No range anywhere: the missing state with Open settings (here outside a card: no button).
    const none = M.renderToStaticMarkup(M.createElement(slider.component, props({ binding: { kind: 'topic', name: 'Shooter/Trim' } })));
    assert.match(none, /No range for this setpoint/);
    assert.match(none, /ws-missing/);
    // The topic's own range when the config has none.
    const meta = M.renderToStaticMarkup(M.createElement(slider.component, props({ binding: { kind: 'topic', name: 'Arm/Target' } })));
    assert.match(meta, /min="0" max="90" step="1"/);
  });
});

test('offlineHint: built from the kinds the card holds, with the Oxford comma (L5)', () => {
  // Testing's Commands card
  assert.equal(M.offlineHint({ kinds: ['button'] }), 'Connect to the robot to use its buttons.');
  // Testing's Setpoints card
  assert.equal(M.offlineHint({ kinds: ['number'], tunableRoles: ['setpoint'] }), 'Connect to the robot to use its sliders.');
  // Setup's Robot buttons card
  assert.equal(M.offlineHint({ kinds: ['button', 'toggle'] }), 'Connect to the robot to use its buttons and toggles.');
  assert.equal(M.offlineHint({ kinds: ['toggle'] }), 'Connect to the robot to use its toggles.');
  assert.equal(M.offlineHint({ kinds: ['button', 'toggle', 'number'] }), 'Connect to the robot to use its buttons, toggles, and sliders.');
  // No kinds saved: every kind
  assert.equal(M.offlineHint({}), 'Connect to the robot to use its buttons, toggles, and sliders.');
  assert.equal(M.offlineHint({ kinds: [] }), 'Connect to the robot to use its buttons, toggles, and sliders.');
  assert.equal(M.offlineHint({ kinds: ['color'] }), 'Connect to the robot to use its buttons, toggles, and sliders.');
});

test('rows in two columns: a wide card with more than a few rows and short names; else one', () => {
  const toggle = (label) => ({ kind: 'toggle', key: label, topic: label, label });
  const slider = (label, units) => ({ kind: 'number', key: label, topic: label, label, units, range: { min: 0, max: 1, step: 0.1 } });
  const five = ['a', 'b', 'c', 'd', 'e'].map(toggle);
  assert.equal(M.rowColumns(five, 408), 2);
  assert.equal(M.rowColumns(five, 300), 1, 'a narrow card');
  assert.equal(M.rowColumns(five.slice(1), 408), 1, 'four rows');
  assert.equal(M.rowColumns([...five, toggle('Reverse the intake')], 408), 1, 'a name that would be cut');
  assert.equal(M.rowColumns([...five, slider('Manual shot speed', 'ticks/s')], 408), 2);
  assert.equal(M.rowColumns([...five, slider('Manual shooter speed', 'ticks/s')], 408), 1);
  assert.equal(M.rowColumns([...five, { kind: 'missing', key: 'x', topic: 'x', label: 'x', reason: 'absent' }], 408), 1);
});