// Callout layout contract (CONTROLLERS-SPEC section 4.4) for every family x {all bound, none bound, maximum callout}:
// no two boxes overlap (gap included), no leader crosses another leader or a box other than its own, every box is
// inside the diagram, and the result is deterministic.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CALLOUT_METRICS, OBSTACLE_CLEARANCE, calloutHeight, layoutCallouts, polylinesIntersect, segmentHitsBox } from '../../src/controllers/calloutLayout.ts';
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

/** Every control as an obstacle, the way diagramScene passes them (a circle around its center). */
function obstaclesOf(family, by = 0) {
  return family.controls.map((g) => ({ key: g.id, cx: g.box.x + g.box.w / 2 + COL_W, cy: g.box.y + g.box.h / 2 + by, r: (g.round ? g.box.w : Math.min(g.box.w, g.box.h)) / 2 }));
}

function run(family, c, { obstacles = true, by = 0 } = {}) {
  const [bodyW, bodyH] = family.viewBox;
  const items = family.controls.map((g, i) => ({
    key: g.id,
    anchor: [g.anchor[0] + COL_W, g.anchor[1] + by],
    side: g.side,
    actionLines: c.mixed ? i % 3 : c.actionLines,
    more: c.mixed ? i % 4 === 0 : c.more,
  }));
  const o = { bodyX: COL_W, bodyW, bodyH: bodyH + by, colW: COL_W, gap: GAP, top: 0, ...(obstacles ? { obstacles: obstaclesOf(family, by) } : {}) };
  return { ...layoutCallouts(items, o), width: COL_W * 2 + bodyW, bodyH: bodyH + by };
}

function distToSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
}

/** "leader key -> control" for every leader that runs within r + clearance of another control's center. */
function hitsOf(family, r, by = 0) {
  const out = [];
  for (const it of r.items) {
    const anchor = it.leader[it.leader.length - 1];
    for (const ob of obstaclesOf(family, by)) {
      if (ob.key === it.key || Math.hypot(anchor[0] - ob.cx, anchor[1] - ob.cy) <= ob.r) continue;
      if (it.leader.some((p, s) => s + 1 < it.leader.length && distToSegment([ob.cx, ob.cy], p, it.leader[s + 1]) < ob.r + OBSTACLE_CLEARANCE)) out.push(`${it.key}->${ob.key}`);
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
        assert.ok(it.leader.length >= 3 && it.leader.length <= 5, `${it.key} leader points`);
        assert.equal(Math.abs(it.leader[1][0] - it.leader[0][0]), 12, `${it.key} stub`);
        if (it.leader.length > 3) {
          // an elbow: along at the label's height, then straight down or up (then level into the anchor)
          assert.equal(it.leader[2][1], it.leader[1][1], `${it.key} elbow along`);
          assert.equal(it.leader[3][0], it.leader[2][0], `${it.key} elbow drop`);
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

test('obstacles: leaders run through no more controls than without them, for every family and case', () => {
  for (const v of FAMILY_VARIANTS) {
    for (const [name, c] of Object.entries(CASES)) {
      const f = FAMILIES[v];
      const before = hitsOf(f, run(f, c, { obstacles: false }));
      const after = hitsOf(f, run(f, c));
      assert.ok(after.length <= before.length, `${v}, ${name}: ${after.join(', ')} vs ${before.join(', ')}`);
    }
  }
});

test('obstacles: the Back (View) leader clears the left stick on the Xbox layout, as the page lays it out', () => {
  // the page centers the body when the columns are taller than it (diagramScene's second pass)
  const f = FAMILIES.xbox;
  const by = Math.round(Math.max(0, (run(f, CASES['none bound']).height - f.viewBox[1]) / 2));
  assert.ok(by > 0);
  const hits = hitsOf(f, run(f, CASES['none bound'], { by }), by);
  assert.ok(!hits.some((h) => h.startsWith('back->')), hits.join(', '));
});
