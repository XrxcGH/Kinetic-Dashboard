// Callout layout contract for every family x {all bound, none bound, maximum callout}:
// no two boxes overlap (gap included), no leader crosses another leader or a box other than its own, every box is
// inside the diagram, no leader touches a control other than its own, and the result is deterministic.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CALLOUT_METRICS, OBSTACLE_CLEARANCE, calloutHeight, hitsControl, insideControl, layoutCallouts, leaderRoutes, polylinesIntersect, segmentHitsBox } from '../../src/controllers/calloutLayout.ts';
import { FAMILIES, FAMILY_VARIANTS } from '../../src/controllers/families.ts';
import { COL_W } from '../../src/controllers/diagramScene.ts';

const GAP = 8;
const CASES = {
  'all bound': { actionLines: 1, more: false },
  'none bound': { actionLines: 1, more: false },
  'all bound, two-line actions': { actionLines: 2, more: false },
  'maximum callout': { actionLines: 2, more: true },
  mixed: { mixed: true },
};

const ROUTES = new Map();
function routesOf(f) {
  if (!ROUTES.has(f.controls)) ROUTES.set(f.controls, leaderRoutes(f.controls, f.viewBox[1]));
  return ROUTES.get(f.controls);
}

function run(family, c, { by = 0 } = {}) {
  const [bodyW, bodyH] = family.viewBox;
  const routes = routesOf(family);
  const items = family.controls.map((g, i) => ({
    key: g.id,
    route: routes.get(g.id).map(([x, y]) => [x + COL_W, y + by]),
    side: g.side,
    actionLines: c.mixed ? i % 3 : c.actionLines,
    more: c.mixed ? i % 4 === 0 : c.more,
  }));
  const o = { bodyX: COL_W, bodyW, bodyH: bodyH + by, colW: COL_W, gap: GAP, top: 0 };
  return { ...layoutCallouts(items, o), width: COL_W * 2 + bodyW, bodyH: bodyH + by };
}

/** "leader key -> control" for every leader that comes closer to another control than the clearance. */
function hitsOf(family, r, by = 0) {
  const out = [];
  for (const it of r.items) {
    const leader = it.leader.map(([x, y]) => [x - COL_W, y - by]);
    const own = family.controls.find((g) => g.id === it.key);
    for (const g of family.controls) {
      // a stick's click sits inside the stick's well
      if (g.id === it.key || insideControl(own.anchor, g)) continue;
      if (hitsControl(leader, g, OBSTACLE_CLEARANCE)) out.push(`${it.key}->${g.id}`);
    }
  }
  return out;
}

const overlap = (a, b, gap) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

test('calloutHeight', () => {
  const m = CALLOUT_METRICS;
  assert.equal(calloutHeight({ actionLines: 0, more: false }), m.padY * 2 + m.nameH);
  assert.equal(calloutHeight({ actionLines: 2, more: true }), m.padY * 2 + m.nameH + 2 * m.actionH + m.moreH);
});

for (const v of FAMILY_VARIANTS) {
  for (const [name, c] of Object.entries(CASES)) {
    test(`layout contract: ${v}, ${name}`, () => {
      const f = FAMILIES[v];
      const r = run(f, c);
      assert.equal(r.items.length, f.controls.length);
      assert.ok(r.height >= r.bodyH);
      for (const it of r.items) {
        const b = it.box;
        assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= r.width + 1e-9 && b.y + b.h <= r.height + 1e-9, `${it.key} box inside`);
        assert.ok(b.w > 0 && b.h > 0);
        assert.ok(it.leader.length >= 4 && it.leader.length <= 6, `${it.key} leader points`);
        assert.equal(Math.abs(it.leader[1][0] - it.leader[0][0]), 12, `${it.key} stub`);
        // over the controls every part is level or upright
        for (let s = 2; s + 1 < it.leader.length; s++) {
          const [p, q] = [it.leader[s], it.leader[s + 1]];
          assert.ok(p[0] === q[0] || p[1] === q[1], `${it.key} part ${s} is level or upright`);
        }
      }
      for (let i = 0; i < r.items.length; i++) {
        for (let j = i + 1; j < r.items.length; j++) {
          const a = r.items[i];
          const b = r.items[j];
          assert.ok(!overlap(a.box, b.box, a.side === b.side ? GAP : 0), `${a.key} and ${b.key} overlap`);
          assert.ok(!polylinesIntersect(a.leader, b.leader), `leaders ${a.key} and ${b.key} cross`);
        }
      }
      for (const a of r.items) {
        for (const b of r.items) {
          if (a === b) continue;
          for (let s = 0; s + 1 < a.leader.length; s++) assert.ok(!segmentHitsBox(a.leader[s], a.leader[s + 1], b.box), `leader ${a.key} hits box ${b.key}`);
        }
      }
      assert.deepEqual(run(f, c), r, 'deterministic');
    });
  }
}

test('no leader touches a control other than its own, for every controller type and case', () => {
  for (const v of FAMILY_VARIANTS) {
    for (const [name, c] of Object.entries(CASES)) {
      for (const by of [0, 60]) assert.deepEqual(hitsOf(FAMILIES[v], run(FAMILIES[v], c, { by }), by), [], `${v}, ${name}`);
    }
  }
});

test('every leader ends on its own control', () => {
  for (const v of FAMILY_VARIANTS) {
    const f = FAMILIES[v];
    const routes = routesOf(f);
    for (const g of f.controls) {
      const [x, y] = routes.get(g.id).at(-1);
      const b = g.box;
      assert.ok(x >= b.x - 0.01 && x <= b.x + b.w + 0.01 && y >= b.y - 0.01 && y <= b.y + b.h + 0.01, `${v} ${g.id}`);
    }
  }
});
