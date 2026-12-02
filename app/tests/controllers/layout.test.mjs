// Callout layout contract (CONTROLLERS-SPEC section 4.4) for every family x {all bound, none bound, maximum callout}:
// no two boxes overlap (gap included), no leader crosses another leader or a box other than its own, every box is
// inside the diagram, and the result is deterministic.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CALLOUT_METRICS, calloutHeight, layoutCallouts, polylinesIntersect, segmentHitsBox } from '../../src/controllers/calloutLayout.ts';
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

function run(family, c) {
  const [bodyW, bodyH] = family.viewBox;
  const items = family.controls.map((g, i) => ({
    key: g.id,
    anchor: [g.anchor[0] + COL_W, g.anchor[1]],
    side: g.side,
    actionLines: c.mixed ? i % 3 : c.actionLines,
    more: c.mixed ? i % 4 === 0 : c.more,
  }));
  return { ...layoutCallouts(items, { bodyX: COL_W, bodyW, bodyH, colW: COL_W, gap: GAP, top: 0 }), width: COL_W * 2 + bodyW, bodyH };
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
        assert.equal(it.leader.length, 3);
        assert.equal(Math.abs(it.leader[1][0] - it.leader[0][0]), 12, `${it.key} stub`);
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
