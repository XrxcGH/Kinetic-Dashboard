// Unit tests for src/dashboard/layoutPack.ts and src/dashboard/defaultTabDefs.ts (DEFAULT-TABS-SPEC §9, U1): the
// packed default tabs equal the §4 tables at the four reference canvases, and the packing rules hold on every canvas
// from 11 x 7 to 20 x 11.  If a golden value and the packer disagree, change the data or the rules on purpose and
// regenerate the §4 tables; never change a golden value alone.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packTab } from '../src/dashboard/layoutPack.ts';
import { BATTERY_LOW, BATTERY_WARN } from '../src/robot/powerLimits.ts';
import {
  AUTO_TAB,
  BATTERY_LOW_V,
  BATTERY_WARN_V,
  CARD_MIN,
  DEFAULT_TAB_DEFS,
  SETUP_TAB,
  TELEOP_TAB,
  TESTING_TAB,
  allSlotIds,
  slotDef,
} from '../src/dashboard/defaultTabDefs.ts';

const SRC = new URL('../src/', import.meta.url);
const CANVASES = [
  [11, 7],
  [13, 7],
  [17, 8],
  [20, 11],
];

// ------------------------------------------------------------------------------------------------ golden (§4)

// Per slot (without the tab prefix): one entry per canvas above, as [x, y, w, h], 'below' + [x, y, w, h], or null
// (omitted at that canvas).
const B = (x, y, w, h) => ['below', x, y, w, h];
const GOLDEN = [
  {
    tab: SETUP_TAB,
    prefix: 'setup',
    rows: {
      status: [[0, 0, 4, 3], [0, 0, 5, 3], [0, 0, 5, 4], [0, 0, 5, 6]],
      battery: [[0, 3, 4, 2], [0, 3, 5, 2], [0, 4, 5, 2], [0, 6, 5, 2]],
      alerts: [[0, 5, 4, 2], [0, 5, 5, 2], [0, 6, 5, 2], [0, 8, 5, 3]],
      opMode: [[4, 0, 4, 3], [5, 0, 4, 3], [5, 0, 4, 3], [5, 0, 5, 3]],
      actions: [[4, 3, 4, 2], [5, 3, 4, 2], [5, 3, 4, 3], [5, 3, 5, 3]],
      choices: [[4, 5, 4, 2], [5, 5, 4, 2], [5, 6, 4, 2], [5, 6, 5, 5]],
      readouts: [[8, 0, 3, 2], [9, 0, 4, 2], [9, 0, 4, 3], [10, 0, 6, 4]],
      loopTime: [[8, 2, 3, 2], [9, 2, 4, 2], [9, 3, 4, 2], [10, 4, 6, 3]],
      camera: [[8, 4, 3, 3], [9, 4, 4, 3], [9, 5, 4, 3], [10, 7, 6, 4]],
      log: [null, null, [13, 0, 4, 8], [16, 0, 4, 11]],
    },
  },
  {
    tab: AUTO_TAB,
    prefix: 'auto',
    rows: {
      field: [[0, 0, 5, 5], [0, 0, 6, 5], [0, 0, 6, 6], [0, 0, 8, 9]],
      alerts: [[0, 5, 5, 2], [0, 5, 6, 2], [0, 6, 6, 2], [0, 9, 8, 2]],
      timer: [[5, 0, 3, 3], [6, 0, 4, 3], [6, 0, 4, 2], [8, 0, 4, 5]],
      gamePiece: [[5, 3, 3, 2], [6, 3, 4, 2], [6, 2, 4, 2], [8, 5, 4, 2]],
      vision: [[5, 5, 3, 2], [6, 5, 4, 2], [6, 4, 4, 2], [8, 7, 4, 2]],
      battery: [null, null, [6, 6, 4, 2], [8, 9, 4, 2]],
      heading: [[8, 0, 3, 4], [10, 0, 3, 4], [10, 0, 3, 4], [12, 0, 3, 4]],
      speed: [[8, 4, 3, 3], [10, 4, 3, 3], [10, 4, 3, 4], [12, 4, 3, 4]],
      readouts: [null, null, null, [12, 8, 3, 3]],
      opMode: [B(0, 7, 5, 3), B(0, 7, 5, 3), [13, 0, 4, 3], [15, 0, 5, 3]],
      camera: [B(5, 7, 5, 4), B(5, 7, 5, 4), [13, 3, 4, 3], [15, 3, 5, 4]],
      telemetry: [B(0, 10, 5, 4), B(0, 10, 5, 4), [13, 6, 4, 2], [15, 7, 5, 4]],
    },
  },
  {
    tab: TELEOP_TAB,
    prefix: 'teleop',
    rows: {
      gamePiece: [B(0, 7, 4, 2), [0, 0, 3, 2], [0, 0, 3, 2], [0, 0, 4, 2]],
      vision: [B(4, 7, 4, 2), [0, 2, 3, 2], [0, 2, 3, 2], [0, 2, 4, 2]],
      alerts: [null, [0, 4, 3, 3], [0, 4, 3, 4], [0, 4, 4, 7]],
      field: [[0, 0, 5, 5], [3, 0, 4, 5], [3, 0, 6, 6], [4, 0, 8, 9]],
      timer: [[0, 5, 5, 2], [3, 5, 4, 2], [3, 6, 6, 2], [4, 9, 8, 2]],
      drive: [[5, 0, 3, 4], [7, 0, 3, 4], [9, 0, 4, 5], [12, 0, 4, 7]],
      heading: [[5, 4, 3, 3], [7, 4, 3, 3], [9, 5, 4, 3], [12, 7, 4, 4]],
      battery: [[8, 0, 3, 4], [10, 0, 3, 4], [13, 0, 4, 4], [16, 0, 4, 4]],
      mechanisms: [[8, 4, 3, 3], [10, 4, 3, 3], [13, 4, 4, 4], [16, 4, 4, 7]],
    },
  },
  {
    tab: TESTING_TAB,
    prefix: 'testing',
    rows: {
      opMode: [[0, 0, 4, 3], [0, 0, 4, 3], [0, 0, 5, 3], [0, 0, 5, 3]],
      commands: [[0, 3, 4, 2], [0, 3, 4, 2], [0, 3, 5, 3], [0, 3, 5, 3]],
      sliders: [[0, 5, 4, 2], [0, 5, 4, 2], [0, 6, 5, 2], [0, 6, 5, 5]],
      tunables: [[4, 0, 4, 7], [4, 0, 5, 7], [5, 0, 7, 8], [5, 0, 7, 11]],
      graph: [[8, 0, 3, 3], [9, 0, 4, 3], [12, 0, 5, 4], [12, 0, 8, 5]],
      telemetry: [[8, 3, 3, 2], [9, 3, 4, 2], [12, 4, 5, 2], [12, 5, 8, 2]],
      battery: [[8, 5, 3, 2], [9, 5, 4, 2], [12, 6, 5, 2], [12, 7, 8, 2]],
      log: [null, null, null, [12, 9, 8, 2]],
    },
  },
];

/** A packed card as the golden tables write it. */
function asRow(p) {
  return p.below ? ['below', p.x, p.y, p.w, p.h] : [p.x, p.y, p.w, p.h];
}

for (const { tab, prefix, rows } of GOLDEN) {
  test(`golden: ${tab.name} at 11x7, 13x7, 17x8, and 20x11 equals DEFAULT-TABS-SPEC §4`, () => {
    // Every slot of the tab has a golden row, and the other way around.
    const slots = tab.columns.flatMap((c) => c.slots.map((s) => s.slot)).sort();
    assert.deepEqual(slots, Object.keys(rows).map((k) => `${prefix}.${k}`).sort(), 'the golden table lists every slot');
    CANVASES.forEach(([W, H], ci) => {
      const got = new Map(packTab(tab, W, H).map((p) => [p.slot, asRow(p)]));
      for (const [key, want] of Object.entries(rows)) {
        const slot = `${prefix}.${key}`;
        assert.deepEqual(got.get(slot) ?? null, want[ci], `${slot} at ${W}x${H}`);
      }
      assert.equal(got.size, Object.values(rows).filter((r) => r[ci] !== null).length, `no extra cards at ${W}x${H}`);
    });
  });
}

// ------------------------------------------------------------------------------------------------ invariants

const REQUIRED = [
  'setup.status',
  'setup.battery',
  'setup.opMode',
  'setup.actions',
  'setup.readouts',
  'setup.loopTime',
  'setup.camera',
  'auto.field',
  'auto.gamePiece',
  'auto.vision',
  'auto.heading',
  'auto.speed',
  'teleop.field',
  'teleop.drive',
  'teleop.battery',
  'teleop.mechanisms',
  'testing.commands',
  'testing.sliders',
  'testing.tunables',
  'testing.graph',
];

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('invariants: every tab on every canvas from 11x7 to 20x11', () => {
  for (const tab of DEFAULT_TAB_DEFS) {
    for (let W = 11; W <= 20; W++) {
      for (let H = 7; H <= 11; H++) {
        const at = `${tab.name} at ${W}x${H}`;
        const out = packTab(tab, W, H);
        for (let i = 0; i < out.length; i++) {
          const p = out[i];
          assert.ok(p.x >= 0 && p.y >= 0 && p.w > 0 && p.h > 0, `${p.slot} has a real box (${at})`);
          assert.ok(p.x + p.w <= W, `${p.slot} is not wider than the grid (${at})`);
          if (p.below) assert.ok(p.y >= H, `${p.slot} is below row H (${at})`);
          else assert.ok(p.y + p.h <= H, `${p.slot} ends at or above row H (${at})`);
          const def = slotDef(p.slot);
          assert.ok(p.h >= def.minH, `${p.slot} meets its minimum height (${at})`);
          const column = tab.columns.find((c) => c.slots.includes(def));
          assert.ok(p.w >= column.minW, `${p.slot} meets its column's minimum width (${at})`);
          const min = CARD_MIN[p.type];
          assert.ok(p.w >= min.w && p.h >= min.h, `${p.slot} meets CARD_MIN ${p.type} (${at})`);
          for (let j = i + 1; j < out.length; j++) assert.ok(!overlap(p, out[j]), `${p.slot} and ${out[j].slot} do not overlap (${at})`);
        }
        // Above row H the cards tile the canvas exactly: no holes (and, with no overlaps, no double counts).
        const area = out.filter((p) => !p.below).reduce((a, p) => a + p.w * p.h, 0);
        assert.equal(area, W * H, `the cards above row H cover W x H (${at})`);
        // Slot ids are unique within the tab.
        assert.equal(new Set(out.map((p) => p.slot)).size, out.length, `slot ids are unique (${at})`);
        for (const slot of REQUIRED.filter((s) => slotDef(s) && tab.columns.some((c) => c.slots.some((d) => d.slot === s)))) {
          const p = out.find((o) => o.slot === slot);
          assert.ok(p, `required ${slot} is present (${at})`);
          assert.equal(p.below, false, `required ${slot} is above row H (${at})`);
        }
      }
    }
  }
});

test('invariants: the required list matches the priority-0 slots of the data', () => {
  const zero = DEFAULT_TAB_DEFS.flatMap((t) => t.columns.flatMap((c) => c.slots.filter((s) => s.priority === 0).map((s) => s.slot)));
  assert.deepEqual(zero.sort(), REQUIRED.slice().sort());
});

test('invariants: the output is deterministic and never shares the tab data', () => {
  for (const tab of DEFAULT_TAB_DEFS) {
    for (const [W, H] of CANVASES) {
      const a = packTab(tab, W, H);
      const b = packTab(tab, W, H);
      assert.deepEqual(a, b, `${tab.name} at ${W}x${H}`);
      for (const p of a) {
        if (p.config) {
          assert.notEqual(p.config, slotDef(p.slot).config, `${p.slot} config is a copy`);
          assert.deepEqual(p.config, slotDef(p.slot).config);
        }
        if (p.roles) assert.notEqual(p.roles, slotDef(p.slot).roles, `${p.slot} roles are a copy`);
      }
    }
  }
});

// ------------------------------------------------------------------------------------------------ the data

test('data: every slot minH and column minW are at least CARD_MIN of the type', () => {
  for (const tab of DEFAULT_TAB_DEFS) {
    for (const c of tab.columns) {
      assert.ok(c.minW <= c.prefW && c.prefW <= c.maxW, `${tab.name} column ${c.id}: minW <= prefW <= maxW`);
      assert.ok(c.slots.filter((s) => s.fill).length <= 1, `${tab.name} column ${c.id}: at most one fill card`);
      for (const s of c.slots) {
        const min = CARD_MIN[s.type];
        assert.ok(min, `${s.slot}: CARD_MIN has ${s.type}`);
        assert.ok(s.minH >= min.h, `${s.slot}: minH ${s.minH} >= ${min.h}`);
        assert.ok(c.minW >= min.w, `${s.slot}: column ${c.id} minW ${c.minW} >= ${min.w}`);
        assert.ok(s.minH <= s.prefH, `${s.slot}: minH <= prefH`);
      }
    }
    assert.ok(tab.columns.filter((c) => c.fill).length <= 1, `${tab.name}: at most one fill column`);
  }
});

test('data: slot ids are unique, prefixed by their tab, and titles are short', () => {
  const ids = allSlotIds();
  assert.equal(new Set(ids).size, ids.length);
  const prefix = { Setup: 'setup.', Autonomous: 'auto.', TeleOp: 'teleop.', Testing: 'testing.' };
  for (const tab of DEFAULT_TAB_DEFS) {
    for (const c of tab.columns) {
      for (const s of c.slots) {
        assert.ok(s.slot.startsWith(prefix[tab.name]), `${s.slot} starts with ${prefix[tab.name]}`);
        if (s.title === 'Target vs. actual') assert.ok(c.minW >= 3, 'the Target vs. actual column is never narrower than 3');
        else assert.ok(s.title.length <= 14, `${s.slot} title "${s.title}" is at most 14 characters`);
      }
    }
  }
  assert.deepEqual(
    DEFAULT_TAB_DEFS.map((t) => [t.name, t.mode]),
    [
      ['Setup', 'disabled'],
      ['Autonomous', 'auto'],
      ['TeleOp', 'teleop'],
      ['Testing', 'testing'],
    ],
  );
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
});

test('data: battery thresholds equal BATTERY_WARN and BATTERY_LOW in robot/powerLimits.ts', () => {
  assert.equal(BATTERY_WARN_V, BATTERY_WARN);
  assert.equal(BATTERY_LOW_V, BATTERY_LOW);
  for (const id of ['setup.battery', 'auto.battery', 'testing.battery', 'teleop.battery']) {
    // One battery look (1.9.1 audit B9): every default tab has the Battery card (the bar, and the trend when tall).
    assert.equal(slotDef(id).type, 'battery', id);
    const c = slotDef(id).config;
    assert.equal(c.warnBelow, BATTERY_WARN_V, id);
    assert.equal(c.errBelow, BATTERY_LOW_V, id);
    assert.equal(c.min, 4, id);
    assert.equal(c.max, 13, id);
  }
});

test('data: the default tabs\' Field cards keep their tools in run mode (1.9.1 audit B1: Always)', () => {
  // A new Field card from the gallery starts as While unlocked (FieldWidget defaultConfig, NEW_FIELD_TOOLS); the slot
  // config is applied over it when the default layout builds the card, so the default tabs keep Always.
  for (const id of ['auto.field', 'teleop.field']) {
    assert.equal(slotDef(id).type, 'field', id);
    assert.equal(slotDef(id).config?.tools, 'always', id);
  }
  for (const def of DEFAULT_TAB_DEFS)
    for (const p of packTab(def, 17, 8)) if (p.type === 'field') assert.equal(p.config?.tools, 'always', p.slot);
  const dl = readFileSync(new URL('dashboard/defaultLayout.ts', SRC), 'utf8');
  const build = dl.slice(dl.indexOf('function build(spec: Spec)'), dl.indexOf('function withSlot('));
  assert.ok(build.indexOf('makeInstance(def, topic') > 0, 'build makes the card from its defaultConfig');
  assert.ok(build.indexOf('if (spec.config) inst.config = { ...inst.config, ...spec.config };') > build.indexOf('makeInstance(def, topic'), 'then applies the slot config over it');
  assert.match(dl, /\.\.\.\(p\.config \? \{ config: p\.config \} : \{\}\),/, 'packedSpecs passes the slot config on');
});

test('data: CARD_MIN equals the minSize of every widget definition that exists today', () => {
  // The registry imports React, so read the widget sources: each definition has `type: '…'` and, a few lines later,
  // `minSize: { w: N, h: N }`.  Types that a later stage adds (robot-status, readouts, …) are skipped until they exist.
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
  assert.ok(checked >= 15, `checked ${checked} existing widget types`);
});

// ------------------------------------------------------------------------------------------------ the packer rules

const slot = (id, minH, prefH, priority, extra = {}) => ({ slot: id, type: 'alerts', title: id, minH, prefH, priority, dropped: 'below', ...extra });

test('packTab: throws when the required columns or cards cannot fit', () => {
  const wide = {
    name: 'Wide',
    mode: 'none',
    columns: [
      { id: 'a', minW: 6, prefW: 6, maxW: 6, priority: 1, slots: [slot('a', 2, 2, 0, { fill: true })] },
      { id: 'b', minW: 6, prefW: 6, maxW: 6, priority: 1, slots: [slot('b', 2, 2, 0, { fill: true })] },
    ],
  };
  assert.throws(() => packTab(wide, 11, 7), /required columns/);
  const tall = {
    name: 'Tall',
    mode: 'none',
    columns: [{ id: 'a', minW: 3, prefW: 3, maxW: 20, priority: 1, fill: true, slots: [slot('a', 4, 4, 0), slot('b', 4, 4, 0)] }],
  };
  assert.throws(() => packTab(tall, 11, 7), /required cards/);
});

test('packTab: drops the lowest-priority, then rightmost, column and bottom-most card; omit cards vanish', () => {
  const tab = {
    name: 'T',
    mode: 'none',
    columns: [
      { id: 'a', minW: 4, prefW: 4, maxW: 4, priority: 1, slots: [slot('a1', 3, 3, 0, { fill: true }), slot('a2', 2, 2, 3), slot('a3', 2, 2, 3, { dropped: 'omit' })] },
      { id: 'b', minW: 4, prefW: 4, maxW: 4, priority: 3, slots: [slot('b1', 2, 2, 1, { fill: true })] },
      { id: 'c', minW: 4, prefW: 4, maxW: 4, priority: 3, slots: [slot('c1', 2, 2, 1, { fill: true }), slot('c2', 2, 2, 2, { dropped: 'omit' })] },
    ],
  };
  const out = packTab(tab, 8, 5);
  const by = Object.fromEntries(out.map((p) => [p.slot, p]));
  // Column c (the rightmost of the two priority-3 columns) went; its below card follows under row H, the omit card is gone.
  assert.equal(by.c2, undefined);
  assert.equal(by.c1.below, true);
  // In column a, the bottom-most priority-3 card (a3, omit) went first; a2 still fits.
  assert.equal(by.a3, undefined);
  assert.deepEqual(asRow(by.a1), [0, 0, 4, 3]);
  assert.deepEqual(asRow(by.a2), [0, 3, 4, 2]);
  assert.deepEqual(asRow(by.b1), [4, 0, 4, 5]);
  assert.deepEqual(asRow(by.c1), ['below', 0, 5, 4, 2]);
});

test('packTab: without a fill column or card the remainder goes to the highest priority', () => {
  const tab = {
    name: 'T',
    mode: 'none',
    columns: [
      { id: 'a', minW: 3, prefW: 3, maxW: 3, priority: 2, slots: [slot('a1', 2, 2, 2), slot('a2', 2, 2, 1)] },
      { id: 'b', minW: 3, prefW: 3, maxW: 3, priority: 1, slots: [slot('b1', 2, 2, 1)] },
    ],
  };
  const by = Object.fromEntries(packTab(tab, 10, 6).map((p) => [p.slot, p]));
  assert.equal(by.b1.w, 7, 'column b has the highest priority and takes the extra columns');
  assert.equal(by.a1.w, 3);
  assert.equal(by.a2.h, 4, 'card a2 has the highest priority in its column and takes the extra rows');
  assert.equal(by.a1.h, 2);
  assert.equal(by.b1.h, 6);
});

test("packTab: maxH 'colW+1' keeps a field about square", () => {
  const tab = {
    name: 'T',
    mode: 'none',
    columns: [
      {
        id: 'a',
        minW: 4,
        prefW: 4,
        maxW: 4,
        priority: 1,
        slots: [slot('field', 4, 9, 0, { maxH: 'colW+1' }), slot('rest', 2, 2, 3, { fill: true })],
      },
    ],
  };
  const by = Object.fromEntries(packTab(tab, 4, 11).map((p) => [p.slot, p]));
  assert.equal(by.field.h, 5);
  assert.equal(by.rest.h, 6);
});
