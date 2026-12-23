// Unit tests for src/dashboard/layoutPack.ts and src/dashboard/defaultTabDefs.ts (default tabs 2, user 2026-12-18):
// the default tabs equal plans/default-tabs-2/layout.json (every card at its cell on the 24 x 13 grid), tile the grid
// exactly (no holes, no overlaps, nothing below row 13), and every card meets its widget's minimum size.  If the data
// and a golden row disagree, change the design on purpose and update layout.json with it; never change a row alone.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gridHoles, placeTab } from '../src/dashboard/layoutPack.ts';
import { BATTERY_LOW, BATTERY_WARN } from '../src/robot/powerLimits.ts';
import {
  AUTO_TAB,
  BATTERY_LOW_V,
  BATTERY_WARN_V,
  CARD_MIN,
  DEFAULT_GRID,
  DEFAULT_TAB_DEFS,
  SETUP_TAB,
  TELEOP_TAB,
  TESTING_GRAPH_AREA,
  TESTING_TAB,
  allSlotIds,
  slotDef,
} from '../src/dashboard/defaultTabDefs.ts';

const SRC = new URL('../src/', import.meta.url);

// ------------------------------------------------------------------------------------------------ golden (layout.json)

// Per tab, in the order the cards are listed: [slot, type, x, y, w, h] on the 24 x 13 grid of 64 px cells.
const GOLDEN = [
  {
    tab: SETUP_TAB,
    cards: [
      ['setup.status', 'robot-status', 0, 0, 10, 5],
      ['setup.battery', 'battery', 0, 5, 5, 4],
      ['setup.loopTime', 'gauge', 5, 5, 5, 4],
      ['setup.alerts', 'alerts', 0, 9, 10, 4],
      ['setup.opMode', 'opmode-control', 10, 0, 7, 3],
      ['setup.choices', 'chooserGroup', 10, 3, 7, 6],
      ['setup.actions', 'input-group', 10, 9, 7, 4],
      ['setup.camera', 'camera', 17, 0, 7, 5],
      ['setup.readouts', 'readouts', 17, 5, 7, 4],
      ['setup.log', 'log', 17, 9, 7, 4],
    ],
  },
  {
    tab: AUTO_TAB,
    cards: [
      ['auto.field', 'field', 0, 0, 10, 11],
      ['auto.timer', 'match-timer', 0, 11, 10, 2],
      ['auto.gamePiece', 'boolean-box', 10, 0, 7, 2],
      ['auto.vision', 'boolean-box', 17, 0, 7, 2],
      ['auto.heading', 'gyro', 10, 2, 7, 5],
      ['auto.speed', 'robot-speed', 17, 2, 7, 5],
      ['auto.camera', 'camera', 10, 7, 7, 6],
      ['auto.telemetry', 'telemetry', 17, 7, 7, 6],
    ],
  },
  {
    tab: TELEOP_TAB,
    cards: [
      ['teleop.field', 'field', 0, 0, 10, 11],
      ['teleop.timer', 'match-timer', 0, 11, 10, 2],
      ['teleop.gamePiece', 'boolean-box', 10, 0, 7, 2],
      ['teleop.vision', 'boolean-box', 17, 0, 7, 2],
      ['teleop.heading', 'gyro', 10, 2, 7, 5],
      ['teleop.battery', 'battery', 17, 2, 7, 5],
      ['teleop.driveMode', 'driveMode', 10, 7, 7, 2],
      ['teleop.drive', 'mecanum', 10, 9, 7, 4],
      ['teleop.mechanisms', 'mechanisms', 17, 7, 7, 6],
    ],
  },
  {
    tab: TESTING_TAB,
    cards: [
      ['testing.graph', 'graph', 0, 0, 10, 8],
      ['testing.telemetry', 'telemetry', 0, 8, 5, 5],
      ['testing.log', 'log', 5, 8, 5, 5],
      ['testing.opMode', 'opmode-control', 10, 0, 7, 3],
      ['testing.commands', 'input-group', 10, 3, 7, 4],
      ['testing.sliders', 'input-group', 10, 7, 7, 6],
      ['testing.tunables', 'tunableList', 17, 0, 7, 13],
    ],
  },
];

for (const { tab, cards } of GOLDEN) {
  test(`golden: ${tab.name} equals plans/default-tabs-2/layout.json, every card at its cell`, () => {
    assert.deepEqual(
      placeTab(tab).map((p) => [p.slot, p.type, p.x, p.y, p.w, p.h]),
      cards,
    );
  });
}

test('golden: the tab order, modes, and grid (24 x 13 cells, 37 cards with the basic Tuning tab)', () => {
  assert.deepEqual(DEFAULT_GRID, { cols: 24, rows: 13 });
  assert.deepEqual(
    DEFAULT_TAB_DEFS.map((t) => [t.name, t.mode]),
    [
      ['Setup', 'disabled'],
      ['Autonomous', 'auto'],
      ['TeleOp', 'teleop'],
      ['Testing', 'testing'],
    ],
  );
  // 34 slot cards, and the basic Tuning tab's 3 (PID tuner, Graph, Telemetry; tests/testingTabGraphs.test.mjs)
  assert.equal(allSlotIds().length, 34);
  assert.deepEqual(TESTING_GRAPH_AREA, { x: 0, y: 0, w: 10, h: 8 });
});

test('golden: the slots that went away in default tabs 2 are gone', () => {
  for (const id of ['auto.alerts', 'auto.battery', 'auto.readouts', 'auto.opMode', 'teleop.alerts', 'testing.battery']) {
    assert.equal(slotDef(id), undefined, id);
  }
});

// ------------------------------------------------------------------------------------------------ the rules (layout.json checks)

test('rules: every tab tiles the 24 x 13 grid exactly (no holes, no overlaps, nothing below row 13)', () => {
  for (const tab of DEFAULT_TAB_DEFS) assert.deepEqual(gridHoles(placeTab(tab), DEFAULT_GRID.cols, DEFAULT_GRID.rows), [], tab.name);
});

test('rules: every card is at or above its widget minimum size (CARD_MIN)', () => {
  for (const tab of DEFAULT_TAB_DEFS) {
    for (const p of placeTab(tab)) {
      const min = CARD_MIN[p.type];
      assert.ok(min, `${p.slot}: CARD_MIN has ${p.type}`);
      assert.ok(p.w >= min.w && p.h >= min.h, `${p.slot} is ${p.w} x ${p.h}, at least ${min.w} x ${min.h}`);
    }
  }
});

test('rules: every tab uses the column lines x = 0, 10, 17, 24, and no card crosses one', () => {
  for (const tab of DEFAULT_TAB_DEFS) {
    for (const p of placeTab(tab)) {
      for (const line of [10, 17]) assert.ok(!(p.x < line && line < p.x + p.w), `${p.slot} crosses x = ${line}`);
      // Inside the 10-wide column, two cards may share it half and half (Battery and Loop time; Telemetry and Robot log).
      assert.ok([0, 5, 10, 17].includes(p.x), `${p.slot} starts on a column line (x = ${p.x})`);
      assert.ok([5, 10, 17, 24].includes(p.x + p.w), `${p.slot} ends on a column line (x = ${p.x + p.w})`);
    }
  }
});

test('rules: cards keep their place across tabs', () => {
  const rect = (id) => {
    const s = slotDef(id);
    return [s.x, s.y, s.w, s.h];
  };
  assert.deepEqual(rect('setup.opMode'), rect('testing.opMode'), 'OpMode on Setup and Testing');
  for (const k of ['field', 'timer', 'gamePiece', 'vision', 'heading']) assert.deepEqual(rect(`auto.${k}`), rect(`teleop.${k}`), `${k} on Autonomous and TeleOp`);
  // No OpMode card on Autonomous and TeleOp: the connection bar shows the OpMode and Stop.
  for (const tab of [AUTO_TAB, TELEOP_TAB]) assert.ok(!placeTab(tab).some((p) => p.type === 'opmode-control'), tab.name);
});

test('placeTab: the output is deterministic and never shares the tab data', () => {
  for (const tab of DEFAULT_TAB_DEFS) {
    const a = placeTab(tab);
    assert.deepEqual(a, placeTab(tab), tab.name);
    for (const p of a) {
      if (p.config) {
        assert.notEqual(p.config, slotDef(p.slot).config, `${p.slot} config is a copy`);
        assert.deepEqual(p.config, slotDef(p.slot).config);
      }
      if (p.roles) assert.notEqual(p.roles, slotDef(p.slot).roles, `${p.slot} roles are a copy`);
    }
  }
});

test('gridHoles: names holes, shared cells, and cells outside the grid', () => {
  assert.deepEqual(gridHoles([{ x: 0, y: 0, w: 2, h: 2 }], 2, 2), []);
  assert.deepEqual(gridHoles([{ x: 0, y: 0, w: 1, h: 2 }], 2, 2), ['no card covers 1,0', 'no card covers 1,1']);
  assert.deepEqual(
    gridHoles(
      [
        { x: 0, y: 0, w: 2, h: 1 },
        { x: 1, y: 0, w: 1, h: 2 },
        { x: 0, y: 1, w: 1, h: 1 },
      ],
      2,
      2,
    ),
    ['cards 0 and 1 share 1,0'],
  );
  assert.deepEqual(gridHoles([{ x: 0, y: 0, w: 2, h: 3 }], 2, 2), ['card 0 covers 0,2 outside the grid', 'card 0 covers 1,2 outside the grid']);
});

// ------------------------------------------------------------------------------------------------ the data

test('data: slot ids are unique, prefixed by their tab, and titles are short', () => {
  const ids = allSlotIds();
  assert.equal(new Set(ids).size, ids.length);
  const prefix = { Setup: 'setup.', Autonomous: 'auto.', TeleOp: 'teleop.', Testing: 'testing.' };
  for (const tab of DEFAULT_TAB_DEFS) {
    for (const c of tab.columns) {
      for (const s of c.slots) {
        assert.ok(s.slot.startsWith(prefix[tab.name]), `${s.slot} starts with ${prefix[tab.name]}`);
        if (s.title !== 'Target vs. actual') assert.ok(s.title.length <= 14, `${s.slot} title "${s.title}" is at most 14 characters`);
      }
    }
  }
});

test('data: a bound key is saved empty, and every bind targets a key the config has', () => {
  const at = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  for (const id of allSlotIds()) {
    const s = slotDef(id);
    for (const r of s.roles ?? []) {
      assert.equal(at(s.config, r.key), '', `${id}: ${r.key} is saved empty (automatic)`);
      if (r.sameGroupAs) assert.ok(s.roles.some((o) => o.key === r.sameGroupAs), `${id}: ${r.key} follows a key the card binds`);
    }
  }
  // The Testing graph: the measured line by the first mechanism group, the setpoint in the same group and optional.
  const g = slotDef('testing.graph');
  assert.deepEqual(
    g.roles.find((r) => r.key === 'series.1.topic'),
    { key: 'series.1.topic', bind: 'mechanism', role: 'measured', group: '$first' },
  );
  assert.deepEqual(
    g.roles.find((r) => r.key === 'series.0.topic'),
    { key: 'series.0.topic', bind: 'mechanism', role: 'setpoint', sameGroupAs: 'series.1.topic', optional: true },
  );
  // The setpoint (series 0) is dashed and stepped, like the per-mechanism Testing graphs: a cue that is not color.
  assert.deepEqual(g.config.series, [{ topic: '', dashed: true, stepped: true }, { topic: '' }]);
  // Readouts has no Status row (Robot status shows it): its rows and binds start at Heading.
  const ro = slotDef('setup.readouts');
  assert.deepEqual(
    ro.config.items.map((i) => i.label),
    ['Heading', 'Position', 'Tags seen', 'Game piece', 'Target in view'],
  );
  assert.deepEqual(
    ro.roles.map((r) => [r.key, r.bind]),
    [
      ['items.0.topic', 'heading'],
      ['items.1.topic', 'position'],
      ['items.2.topic', 'tagCount'],
      ['items.3.topic', 'gamePiece'],
      ['items.4.topic', 'vision'],
    ],
  );
});

test('data: battery thresholds equal BATTERY_WARN and BATTERY_LOW in robot/powerLimits.ts', () => {
  assert.equal(BATTERY_WARN_V, BATTERY_WARN);
  assert.equal(BATTERY_LOW_V, BATTERY_LOW);
  for (const id of ['setup.battery', 'teleop.battery']) {
    // One battery look (1.9.1 audit B9): the Battery card (the bar, and the trend when tall).
    assert.equal(slotDef(id).type, 'battery', id);
    const c = slotDef(id).config;
    assert.equal(c.warnBelow, BATTERY_WARN_V, id);
    assert.equal(c.errBelow, BATTERY_LOW_V, id);
    assert.equal(c.min, undefined, `${id}: the widget's own scale`);
    assert.equal(c.max, undefined, id);
  }
});

test('data: the match timers show their own period while nothing runs', () => {
  assert.equal(slotDef('auto.timer').config?.period, 'auto');
  assert.equal(slotDef('teleop.timer').config?.period, 'teleop');
});

test("data: the default tabs' Field cards keep their tools in run mode (1.9.1 audit B1: Always)", () => {
  // A new Field card from the gallery starts as While unlocked (FieldWidget defaultConfig, NEW_FIELD_TOOLS); the slot
  // config is applied over it when the default layout builds the card, so the default tabs keep Always.
  for (const id of ['auto.field', 'teleop.field']) {
    assert.equal(slotDef(id).type, 'field', id);
    assert.equal(slotDef(id).config?.tools, 'always', id);
  }
  for (const def of DEFAULT_TAB_DEFS) for (const p of placeTab(def)) if (p.type === 'field') assert.equal(p.config?.tools, 'always', p.slot);
  const dl = readFileSync(new URL('dashboard/defaultLayout.ts', SRC), 'utf8');
  const build = dl.slice(dl.indexOf('function build(spec: Spec)'), dl.indexOf('function withSlot('));
  assert.ok(build.indexOf('makeInstance(def, topic') > 0, 'build makes the card from its defaultConfig');
  assert.ok(build.indexOf('if (spec.config) inst.config = { ...inst.config, ...spec.config };') > build.indexOf('makeInstance(def, topic'), 'then applies the slot config over it');
  assert.match(dl, /\.\.\.\(p\.config \? \{ config: p\.config \} : \{\}\),/, 'slotSpecs passes the slot config on');
});

test('data: CARD_MIN equals the minSize of every widget definition that exists today', () => {
  // The registry imports React, so read the widget sources: each definition has `type: '…'` and, a few lines later,
  // `minSize: { w: N, h: N }`.
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(name)) files.push(p);
    }
  };
  walk(fileURLToPath(new URL('widgets', SRC)));
  const found = new Map();
  // The lookahead keeps a definition without minSize from borrowing the next definition's.
  const re = /type: '([^']+)',(?:(?!type: ')[\s\S]){0,600}?minSize: \{ w: (\d+), h: (\d+) \}/g;
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(re)) if (!found.has(m[1])) found.set(m[1], { w: Number(m[2]), h: Number(m[3]) });
  }
  let checked = 0;
  for (const [type, min] of Object.entries(CARD_MIN)) {
    if (!found.has(type)) continue;
    assert.deepEqual(found.get(type), { ...min }, `CARD_MIN ${type}`);
    checked++;
  }
  assert.ok(checked >= 19, `checked ${checked} existing widget types`);
  for (const type of ['pidTuner', 'flywheelTuner', 'shotTable', 'limelight']) assert.ok(found.has(type), `the Tuning card ${type} is checked`);
});
