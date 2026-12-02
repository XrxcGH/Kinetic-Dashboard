// Controller geometry (CONTROLLERS-SPEC section 3.2): 5 drawings, 9 variants, every control present, anchors and
// wells inside the view box, path data that parses, and names for every control.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AXIS_IDS, CONTROL_IDS } from '../../src/controllers/controlIds.ts';
import {
  FAMILIES, FAMILY_VARIANTS, comboName, controlName, drawnControl, familyChoices, resolveFamily,
} from '../../src/controllers/families.ts';

// Absolute M, L, H, V, C, A, and Z commands with numbers (Path2D is not in node).
const PATH_RE = /^(?:\s*(?:[MLHVCAZ](?:\s*-?\d+(?:\.\d+)?(?:[\s,]+-?\d+(?:\.\d+)?)*)?)\s*)+$/;
const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, A: 7, Z: 0 };

function checkPath(d, where) {
  assert.match(d, PATH_RE, where);
  for (const m of d.matchAll(/([MLHVCAZ])([^MLHVCAZ]*)/g)) {
    const nums = m[2].trim() ? m[2].trim().split(/[\s,]+/) : [];
    const per = ARGS[m[1]];
    if (per === 0) assert.equal(nums.length, 0, `${where}: Z takes no numbers`);
    else assert.equal(nums.length % per, 0, `${where}: ${m[1]} ${m[2]}`);
  }
}

const inside = ([x, y], [w, h]) => x >= 0 && x <= w && y >= 0 && y <= h;

test('5 drawings and 9 variants', () => {
  assert.equal(FAMILY_VARIANTS.length, 9);
  assert.deepEqual(new Set(FAMILY_VARIANTS.map((v) => FAMILIES[v].id)), new Set(['xbox', 'playstation', 'f310', 'switch', 'generic']));
  for (const v of FAMILY_VARIANTS) assert.equal(FAMILIES[v].variant, v);
});

test('every family has every required control (the touchpad only on PlayStation)', () => {
  const required = CONTROL_IDS.filter((id) => !AXIS_IDS.includes(id) && id !== 'touchpad');
  for (const v of FAMILY_VARIANTS) {
    const f = FAMILIES[v];
    const ids = f.controls.map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length, `${v}: duplicate control`);
    for (const id of required) assert.ok(ids.includes(id), `${v} lacks ${id}`);
    const ps = f.id === 'playstation';
    assert.equal(ids.includes('touchpad'), ps, `${v} touchpad`);
    assert.equal(f.hasTouchpad, ps);
    // the axis ids are drawn at their stick
    for (const a of AXIS_IDS) assert.ok(drawnControl(f, a), `${v} draws ${a}`);
  }
});

test('anchors, wells, bars, and boxes are inside the view box; paths parse', () => {
  for (const v of FAMILY_VARIANTS) {
    const f = FAMILIES[v];
    f.body.forEach((d, i) => checkPath(d, `${v} body ${i}`));
    for (const c of f.controls) {
      checkPath(c.d, `${v} ${c.id}`);
      assert.ok(inside(c.anchor, f.viewBox), `${v} ${c.id} anchor ${c.anchor}`);
      const b = c.box;
      assert.ok(inside([b.x, b.y], f.viewBox) && inside([b.x + b.w, b.y + b.h], f.viewBox), `${v} ${c.id} box`);
      if (c.well) {
        const { cx, cy, r } = c.well;
        assert.ok(inside([cx - r, cy - r], f.viewBox) && inside([cx + r, cy + r], f.viewBox), `${v} ${c.id} well`);
      }
      if (c.bar) assert.ok(inside([c.bar.x, c.bar.y], f.viewBox) && inside([c.bar.x + c.bar.w, c.bar.y + c.bar.h], f.viewBox));
      assert.equal(c.kind === 'stick', !!c.well, `${v} ${c.id} well`);
      assert.equal(c.kind === 'trigger', !!c.bar, `${v} ${c.id} bar`);
    }
  }
});

test('every left anchor is left of every right anchor (leaders from the two columns never meet)', () => {
  for (const v of FAMILY_VARIANTS) {
    const f = FAMILIES[v];
    const maxLeft = Math.max(...f.controls.filter((c) => c.side === 'left').map((c) => c.anchor[0]));
    const minRight = Math.min(...f.controls.filter((c) => c.side === 'right').map((c) => c.anchor[0]));
    assert.ok(maxLeft < minRight, `${v}: ${maxLeft} < ${minRight}`);
  }
});

test('names cover every control, and the default Xbox shows both name sets', () => {
  for (const v of FAMILY_VARIANTS) {
    const f = FAMILIES[v];
    for (const id of CONTROL_IDS) assert.ok(f.names[id] && f.names[id].trim(), `${v}.${id}`);
  }
  assert.equal(FAMILIES.xbox.names.back, 'Back (View)');
  assert.equal(FAMILIES.xbox.names.start, 'Start (Menu)');
  assert.equal(FAMILIES.xbox360.names.back, 'Back');
  assert.equal(FAMILIES.xboxone.names.back, 'View');
  assert.equal(FAMILIES.xboxone.names.start, 'Menu');
  assert.equal(FAMILIES.ds4.names.back, 'Share');
  assert.equal(FAMILIES.dualsense.names.back, 'Create');
  assert.equal(FAMILIES.switchpro.names.a, 'B (SDK a)');
  assert.equal(controlName(FAMILIES.xbox, 'Paddle 1'), 'Paddle 1');
  assert.equal(comboName(FAMILIES.xbox, 'a', ['left_bumper']), 'LB + A');
});

test('no brand colors or logos: glyphs are plain text or shapes', () => {
  for (const v of FAMILY_VARIANTS) {
    for (const c of FAMILIES[v].controls) {
      if (!c.glyph) continue;
      assert.ok(c.glyph.text || c.glyph.shape);
      if (c.glyph.shape) assert.ok(['cross', 'circle', 'square', 'triangle'].includes(c.glyph.shape));
    }
    assert.equal(FAMILIES[v].controls.find((c) => c.id === 'guide').glyph, undefined, `${v}: the guide button is a plain circle`);
  }
});

test('family choice: the user wins, then detection, then Xbox', () => {
  assert.equal(resolveFamily('auto', null).variant, 'xbox');
  assert.equal(resolveFamily('auto', 'ds4').variant, 'ds4');
  assert.equal(resolveFamily('f310', 'ds4').variant, 'f310');
  assert.equal(resolveFamily(undefined, undefined).variant, 'xbox');
  const choices = familyChoices(null);
  assert.equal(choices[0].label, 'Auto (Xbox)');
  assert.equal(choices.length, 10);
});
