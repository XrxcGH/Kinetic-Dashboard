// Diagram scene: deterministic, wrapLabel limits, no overlapping text for every family
// on screen and in the export, and every style role in diagramStyle.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAMILIES, FAMILY_VARIANTS } from '../../src/controllers/families.ts';
import { COL_W, CALLOUT_TEXT_W, buildDiagramScene, shift, wrapLabel } from '../../src/controllers/diagramScene.ts';
import { DIAGRAM_STYLE, EXPORT_STYLE_OVERRIDES, STYLE_ROLES, styleVar, styleVarNames } from '../../src/controllers/diagramStyle.ts';

// Fixed-width fake font: 0.6 em per character (0.65 em bold).
const measure = (text, size, weight) => text.length * size * (weight >= 600 ? 0.65 : 0.6);

let seq = 0;
const bind = (control, action, extra = {}) => ({ id: `b${++seq}`, pad: 1, control, action, mode: 'press', source: 'user', confirmed: true, ...extra });

function allBound(family) {
  return family.controls.map((c) => bind(c.id, `Action for ${c.id} with a long description that wraps`));
}
function maxBound(family) {
  return family.controls.flatMap((c) => [bind(c.id, 'First'), bind(c.id, 'Second action'), bind(c.id, 'Third')]);
}

function textBox(p) {
  const w = Math.max(0, ...p.lines.map((l) => measure(l, p.size, p.weight)));
  const x = p.align === 'left' ? p.x : p.align === 'right' ? p.x - w : p.x - w / 2;
  return { x, y: p.y, w, h: p.lines.length * p.lineH };
}
const overlap = (a, b) => a.x < b.x + b.w - 1e-9 && b.x < a.x + a.w - 1e-9 && a.y < b.y + b.h - 1e-9 && b.y < a.y + a.h - 1e-9;

test('wrapLabel never exceeds maxLines or maxW, and ellipsizes the last line', () => {
  const texts = ['Reverse intake', 'Spin the flywheel up to the far shooting speed and hold it there', 'Supercalifragilisticexpialidocious-and-more', '', '   '];
  for (const t of texts) {
    for (const maxLines of [1, 2, 3]) {
      for (const maxW of [40, 120, CALLOUT_TEXT_W]) {
        const lines = wrapLabel(measure, t, 18, 400, maxW, maxLines);
        assert.ok(lines.length <= maxLines);
        for (const l of lines) assert.ok(measure(l, 18, 400) <= maxW, `"${l}" fits ${maxW}`);
        if (!t.trim()) assert.deepEqual(lines, []);
      }
    }
  }
  assert.deepEqual(wrapLabel(measure, 'Reverse intake', 18, 400, 1000, 2), ['Reverse intake']);
  const cut = wrapLabel(measure, 'one two three four five six', 10, 400, 60, 2);
  assert.equal(cut.length, 2);
  assert.ok(cut[1].endsWith('…'));
});

test('shift moves absolute paths', () => {
  assert.equal(shift('M1 2L3 4H5V6Z', 10, 20), 'M11 22L13 24H15V26Z');
  assert.equal(shift('M0 0A5 5 0 1 0 10 0Z', 1, 1), 'M1 1A5 5 0 1 0 11 1Z');
  assert.equal(shift('M1 2', 0, 0), 'M1 2');
});

const OPTS = {
  screen: { showUnbound: false, compact: false, screen: true },
  'export, bound only': { showUnbound: false, compact: false, screen: false },
  'export, show unbound': { showUnbound: true, compact: false, screen: false },
};

for (const v of FAMILY_VARIANTS) {
  for (const [optName, opts] of Object.entries(OPTS)) {
    for (const [caseName, make] of [['none bound', () => []], ['all bound', allBound], ['three per control', maxBound]]) {
      test(`scene: ${v}, ${optName}, ${caseName}`, () => {
        const f = FAMILIES[v];
        const bindings = make(f);
        const s = buildDiagramScene(f, bindings, opts, measure);
        assert.deepEqual(buildDiagramScene(f, bindings, opts, measure), s, 'deterministic');
        assert.equal(s.width, COL_W * 2 + f.viewBox[0]);
        assert.ok(s.height >= f.viewBox[1]);
        const expected = opts.screen || opts.showUnbound ? f.controls.length : bindings.length ? f.controls.length : 0;
        assert.equal(s.callouts.length, expected);
        const texts = s.prims.filter((p) => p.k === 'text');
        for (const t of texts) {
          assert.ok(t.lines.length > 0, 'no empty text');
          const b = textBox(t);
          assert.ok(b.x >= -1e-9 && b.x + b.w <= s.width + 1e-9 && b.y >= -1e-9 && b.y + b.h <= s.height + 1e-9, `${t.part} ${t.lines[0]} inside`);
        }
        for (let i = 0; i < texts.length; i++) {
          for (let j = i + 1; j < texts.length; j++) {
            assert.ok(!overlap(textBox(texts[i]), textBox(texts[j])), `"${texts[i].lines[0]}" (${texts[i].control}) and "${texts[j].lines[0]}" (${texts[j].control}) overlap`);
          }
        }
        // callout text stays inside its box
        for (const c of s.callouts) {
          for (const t of texts.filter((p) => p.control === c.control && ['name', 'action', 'more'].includes(p.part))) {
            const b = textBox(t);
            assert.ok(b.x >= c.box.x && b.x + b.w <= c.box.x + c.box.w && b.y >= c.box.y && b.y + b.h <= c.box.y + c.box.h + 1e-9, `${c.control} ${t.part} in its box`);
          }
        }
        // live layers only on screen
        const live = s.prims.filter((p) => ['ring', 'bar', 'value', 'deadzone', 'dot', 'crosshair'].includes(p.part));
        assert.equal(live.length > 0, opts.screen);
        // every role is in the style table
        for (const p of s.prims) for (const r of [p.fill, p.stroke, p.role].filter(Boolean)) assert.ok(STYLE_ROLES.includes(r), r);
      });
    }
  }
}

test('callout content: unbound, one binding, combos, axes, and "+N more"', () => {
  const f = FAMILIES.xbox;
  const s = buildDiagramScene(
    f,
    [
      bind('a', 'Reset heading', { with: ['left_bumper'] }),
      bind('right_bumper', 'Intake', { mode: 'hold' }),
      bind('left_stick_y', 'Arm'),
      bind('left_stick', 'Drive', { mode: 'axis' }),
      bind('y', 'One'),
      bind('y', 'Two'),
      bind('y', 'Three'),
      bind('y', 'Four'),
      bind('Paddle 1', 'Turbo'),
    ],
    OPTS.screen,
    measure,
  );
  const textOf = (control, part) => s.prims.find((p) => p.k === 'text' && p.control === control && p.part === part)?.lines;
  assert.deepEqual(textOf('a', 'name'), ['LB + A']);
  assert.deepEqual(textOf('a', 'action'), ['Reset heading']);
  assert.deepEqual(textOf('right_bumper', 'action'), ['Intake (hold)']);
  assert.deepEqual(textOf('left_stick', 'action'), ['Up/down: Arm', 'Drive (axis)']);
  assert.deepEqual(textOf('y', 'action'), ['One', 'Two']);
  assert.deepEqual(textOf('y', 'more'), ['+2 more']);
  assert.deepEqual(textOf('b', 'action'), ['Add label']);
  assert.equal(s.offDiagram.length, 1);
  assert.equal(s.offDiagram[0].control, 'Paddle 1');
  // the keyboard order: the left column top to bottom, then the right column
  const sides = s.callouts.map((c) => c.side);
  assert.equal(sides.indexOf('right'), sides.lastIndexOf('left') + 1);
  const unbound = s.prims.find((p) => p.k === 'rect' && p.control === 'b' && p.part === 'callout');
  assert.equal(unbound.fill, 'calloutBoxUnbound');
  assert.equal(unbound.stroke, 'calloutStrokeUnbound');
  assert.ok(unbound.dash);
  // the "Add label" placeholder is no larger than the control name, and lighter than a bound action
  const action = (control) => s.prims.find((p) => p.k === 'text' && p.control === control && p.part === 'action');
  const name = s.prims.find((p) => p.k === 'text' && p.control === 'b' && p.part === 'name');
  assert.ok(action('b').size <= name.size);
  assert.equal(action('b').weight, 400);
  assert.equal(action('a').size, 18);
});

test('the export says "Not used" for unbound controls; touchpad bindings are off the diagram on Xbox', () => {
  const s = buildDiagramScene(FAMILIES.xbox, [bind('touchpad', 'Menu')], OPTS['export, show unbound'], measure);
  assert.deepEqual(s.prims.find((p) => p.k === 'text' && p.control === 'a' && p.part === 'action').lines, ['Not used']);
  assert.equal(s.offDiagram.length, 1);
  const ps = buildDiagramScene(FAMILIES.ds4, [bind('touchpad', 'Menu')], OPTS['export, bound only'], measure);
  assert.equal(ps.offDiagram.length, 0);
  assert.equal(ps.callouts.length, 1);
});

test('compact mode: no callouts, numbered badges at 12 units or more, and the list in the keyboard order', () => {
  const f = FAMILIES.xbox;
  const s = buildDiagramScene(f, [bind('a', 'Shoot'), bind('dpad_up', 'Arm up'), bind('left_bumper', 'Slow')], { showUnbound: false, compact: true, screen: true }, measure);
  assert.equal(s.callouts.length, 0);
  assert.equal(s.width, f.viewBox[0]);
  assert.deepEqual(s.compactItems.map((i) => i.control), ['left_bumper', 'dpad_up', 'a']);
  assert.deepEqual(s.compactItems.map((i) => i.n), [1, 2, 3]);
  assert.deepEqual(s.compactItems[2].lines, ['A · Shoot']);
  const badges = s.prims.filter((p) => p.k === 'text' && p.part === 'badge');
  assert.equal(badges.length, 3);
  for (const b of badges) assert.ok(b.size >= 12);
  assert.equal(s.prims.some((p) => p.part === 'modifier'), false, 'no modifier marker without a combo');
});

test('compact mode names the controls that have no letter on them', () => {
  const tags = (v) => Object.fromEntries(buildDiagramScene(FAMILIES[v], [], { showUnbound: false, compact: true, screen: true }, measure).prims.filter((p) => p.part === 'tag').map((p) => [p.control, p.lines[0]]));
  assert.deepEqual(tags('xbox'), { left_trigger: 'LT', right_trigger: 'RT', dpad_down: 'D-pad', back: 'Back', start: 'Start', guide: 'Guide' });
  assert.deepEqual(tags('dualsense'), { left_trigger: 'L2', right_trigger: 'R2', dpad_down: 'D-pad', touchpad: 'Touchpad', back: 'Create', start: 'Options', guide: 'PS' });
  assert.equal(buildDiagramScene(FAMILIES.xbox, [], OPTS.screen, measure).prims.some((p) => p.part === 'tag'), false, 'the callouts name them');
});

test('compact mode: a combo keeps its modifier in the list, and the modifier control gets a "+" marker', () => {
  const s = buildDiagramScene(FAMILIES.xbox, [bind('a', 'Reset heading', { with: ['left_bumper'] })], { showUnbound: false, compact: true, screen: true }, measure);
  assert.deepEqual(s.compactItems.map((i) => i.lines), [['LB + A · Reset heading']]);
  const marks = s.prims.filter((p) => p.part === 'modifier');
  assert.deepEqual(marks.map((p) => [p.control, p.lines[0]]), [['left_bumper', '+']]);
  // the full callout keeps the combo in its name line, for the title and the aria-label
  const full = buildDiagramScene(FAMILIES.xbox, [bind('a', 'Reset heading', { with: ['left_bumper'] })], OPTS.screen, measure);
  const a = full.callouts.find((c) => c.control === 'a');
  assert.equal(a.name, 'LB + A');
  assert.deepEqual(a.full, ['Reset heading']);
  assert.equal(full.callouts.find((c) => c.control === 'b').name, 'B');
  assert.equal(full.prims.some((p) => p.part === 'modifier'), false, 'markers are for compact mode only');
});

for (const v of FAMILY_VARIANTS) {
  test(`compact mode: ${v}, every control bound and held as a modifier, nothing overlaps or leaves the diagram`, () => {
    const f = FAMILIES[v];
    const ids = f.controls.map((c) => c.id);
    const bindings = [...ids.map((id) => bind(id, `Action ${id}`)), bind('a', 'Everything', { with: ids.filter((id) => id !== 'a') })];
    const s = buildDiagramScene(f, bindings, { showUnbound: false, compact: true, screen: true }, measure);
    const texts = s.prims.filter((p) => p.k === 'text');
    const marks = texts.filter((p) => p.part === 'modifier');
    assert.equal(marks.length, ids.length - 1);
    for (const t of texts) {
      const b = textBox(t);
      assert.ok(b.x >= 0 && b.x + b.w <= s.width && b.y >= 0 && b.y + b.h <= s.height, `${t.part} ${t.control} inside`);
    }
    for (let i = 0; i < texts.length; i++) {
      for (let j = i + 1; j < texts.length; j++) {
        assert.ok(!overlap(textBox(texts[i]), textBox(texts[j])), `${texts[i].part} ${texts[i].control} and ${texts[j].part} ${texts[j].control} overlap`);
      }
    }
    const badges = s.prims.filter((p) => p.k === 'circle' && p.part === 'badge');
    assert.equal(badges.length, ids.length);
    for (let i = 0; i < badges.length; i++) {
      const a = badges[i];
      assert.ok(a.cx - a.r >= 0 && a.cx + a.r <= s.width && a.cy - a.r >= 0 && a.cy + a.r <= s.height, `badge ${a.control} inside`);
      for (let j = i + 1; j < badges.length; j++) {
        const b = badges[j];
        assert.ok(Math.hypot(a.cx - b.cx, a.cy - b.cy) >= a.r + b.r, `badges ${a.control} and ${b.control} overlap`);
      }
      const box = { x: a.cx - a.r, y: a.cy - a.r, w: 2 * a.r, h: 2 * a.r };
      // a badge never covers a glyph, a value, or a marker (its own number is drawn inside it)
      for (const t of texts.filter((p) => p.part !== 'badge')) assert.ok(!overlap(textBox(t), box), `${t.part} ${t.control} under badge ${a.control}`);
      // ...nor another control (a stick click's badge may sit inside its own stick's well)
      const well = { left_stick_button: 'left_stick', right_stick_button: 'right_stick' }[a.control];
      for (const g of f.controls) {
        if (g.id === a.control || g.id === well) continue;
        assert.ok(!overlap(box, g.box), `badge ${a.control} covers ${g.id}`);
      }
    }
  });
}

test('the style table maps every role to a CSS variable name only', () => {
  for (const r of STYLE_ROLES) assert.match(DIAGRAM_STYLE[r], /^--[a-z0-9-]+$/);
  for (const v of Object.values(EXPORT_STYLE_OVERRIDES)) assert.match(v, /^--[a-z0-9-]+$/);
  assert.equal(styleVar('pressedFill'), '--btn-primary-bg');
  assert.equal(styleVar('pressedGlyph'), '--btn-primary-text');
  // outlines and leaders that carry meaning use the 3:1 border token (brand.css: --border-input on every surface)
  assert.equal(styleVar('controlStroke'), '--border-input');
  assert.equal(styleVar('leader'), '--border-input');
  assert.equal(styleVar('badge', 'export'), '--export-accent-fill');
  assert.equal(styleVar('badge', 'screen'), '--btn-primary-bg');
  assert.ok(styleVarNames('export').includes('--export-accent-fill-text'));
});
