// Controller PNG sheet (CONTROLLERS-SPEC section 7.3, plan 3 S8): sheetInput (pads, title, subtitle), layoutSheet
// (header, panels, and table bands; one and two pads; height growth; never-negative sizes; no text overlap or clipping
// for every family and long labels), paintSheet (draws exactly the scene builder's primitives, everything inside the
// sheet), file names, and colors: every name the sheet reads resolves in every export theme with the team color laid
// on top (the exportPalette rule), and every text pair is AA.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FAMILIES, FAMILY_VARIANTS } from '../../src/controllers/families.ts';
import { buildDiagramScene } from '../../src/controllers/diagramScene.ts';
import {
  CONTROLLER_SHEET_DEFAULTS, HEADER_MIN_H, MADE_WITH, NO_LABELS_TEXT, PANEL_PAD, SHEET_MARGIN, SHEET_W,
  drewSceneExactly, layoutSheet, legendText, longDate, modeText, paintSheet, sheetFileName, sheetInput, sheetSlots,
  sheetTitle, sheetVarNames, shownBindings, tableOrder,
} from '../../src/controllers/sheetLayout.ts';
import { contrast, parseHex, toHex } from '../../shared/colorMath.ts';
import { ACCENT_PRESETS, DEFAULT_ACCENT } from '../../src/lib/accentPresets.ts';
import { EXPORT_THEMES, exportAccent } from '../../src/lib/accent.ts';
import { EXPORT_TOKENS } from '../../src/lib/exportTokens.ts';

// Fixed-width fake fonts (em per character): Inter 0.6 (0.65 at 600 and up), Archivo 0.7, the mono 0.62.
const measure = (text, size, weight, font) => text.length * size * (font === 'head' ? 0.7 : font === 'mono' ? 0.62 : weight >= 600 ? 0.65 : 0.6);
const sceneMeasure = (t, s, w) => measure(t, s, w, 'ui');

let seq = 0;
const bind = (control, action, extra = {}) => ({ id: `b${++seq}`, pad: 1, control, action, mode: 'press', source: 'user', confirmed: true, ...extra });

const LONG = 'Spin the flywheel up to the far shooting speed and hold it there until the driver lets go of it';
const WORD = 'Supercalifragilisticexpialidociousflywheelcontrollerthatneverends';

const SETS = {
  none: () => [],
  'all bound, long labels': (f) => f.controls.map((c) => bind(c.id, `${LONG} (${c.id})`, { mode: 'hold', note: `${LONG}. ${LONG}.` })),
  'three per control': (f) => f.controls.flatMap((c) => [bind(c.id, 'First'), bind(c.id, 'Second action', { mode: 'toggle' }), bind(c.id, 'Third', { initOnly: true })]),
  'combos, unknown controls, and one long word': (f) => [
    bind('a', 'Reset heading', { with: ['left_bumper'] }),
    bind('right_trigger', WORD, { note: WORD }),
    bind('left_stick_y', 'Drive forward and back', { mode: 'axis' }),
    bind('paddle_1', 'Climb'),
    bind('paddle_2', `${LONG} ${LONG} ${LONG}`, { mode: 'other' }),
    bind('x', 'Guess from a tunable', { source: 'tunable', confirmed: false }),
  ],
};

const data = (f1, b1, f2 = f1, b2 = []) => ({
  mapName: 'Manual TeleOp',
  opMode: 'Manual TeleOp',
  robotName: 'Test robot',
  pads: { 1: { role: 'Driver', family: f1, bindings: b1 }, 2: { role: 'Operator', family: f2, bindings: b2 } },
});
const CTX = { team: 'Team 12345 Robo Rangers', date: new Date(2026, 11, 1) };
const opts = (o = {}) => ({ ...CONTROLLER_SHEET_DEFAULTS, ...o });

// ------------------------------------------------------------------------------------------------ geometry helpers

const overlap = (a, b) => a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6;
const inside = (a, o, eps = 1e-6) => a.x >= o.x - eps && a.y >= o.y - eps && a.x + a.w <= o.x + o.w + eps && a.y + a.h <= o.y + o.h + eps;

function sheetTextBox(t) {
  const w = Math.max(0, ...t.lines.map((l) => measure(l, t.size, t.weight, t.font)));
  return { x: t.align === 'left' ? t.x : t.x - w, y: t.y, w, h: t.lines.length * t.lineH };
}
function sceneTextBox(p, d) {
  const w = Math.max(0, ...p.lines.map((l) => sceneMeasure(l, p.size, p.weight)));
  const x = p.align === 'left' ? p.x : p.align === 'right' ? p.x - w : p.x - w / 2;
  return { x: d.x + x * d.scale, y: d.y + p.y * d.scale, w: w * d.scale, h: p.lines.length * p.lineH * d.scale };
}

/** Every structural rule of a layout (the contract S9 and the dialog rely on). */
function checkLayout(L, label) {
  const sheet = { x: 0, y: 0, w: L.width, h: L.height };
  for (const b of [L.header, L.footer, ...L.panels, ...L.tables]) {
    assert.ok(b.w >= 0 && b.h >= 0, `${label}: never-negative sizes`);
    assert.ok(inside(b, sheet), `${label}: band inside the sheet`);
  }
  assert.ok(L.header.h >= HEADER_MIN_H, `${label}: header at least ${HEADER_MIN_H}`);
  assert.ok(L.header.y + L.header.h <= Math.min(...L.panels.map((p) => p.y)), `${label}: header above the panels`);
  assert.ok(Math.max(...L.panels.map((p) => p.y + p.h)) <= L.footer.y, `${label}: panels above the footer`);
  assert.ok(L.footer.y + L.footer.h <= L.height - SHEET_MARGIN + 1, `${label}: footer inside the margin`);
  for (let i = 1; i < L.panels.length; i++) {
    assert.equal(L.panels[i].h, L.panels[0].h, `${label}: panels equally tall`);
    assert.ok(L.panels[i - 1].x + L.panels[i - 1].w <= L.panels[i].x, `${label}: panels side by side`);
  }

  const boxes = [];
  for (const it of L.items) {
    if (it.k !== 'text') continue;
    for (const line of it.lines) assert.ok(measure(line, it.size, it.weight, it.font) <= it.maxW + 1e-6, `${label}: "${line}" fits ${it.maxW}`);
    const b = sheetTextBox(it);
    assert.ok(inside(b, sheet), `${label}: ${it.part} inside the sheet`);
    const panel = L.panels.find((p) => inside(b, p));
    if (panel) assert.ok(inside(b, { x: panel.x + PANEL_PAD, y: panel.y + PANEL_PAD, w: panel.w - 2 * PANEL_PAD, h: panel.h - 2 * PANEL_PAD }), `${label}: ${it.part} inside the panel padding`);
    else assert.ok(inside(b, { x: SHEET_MARGIN, y: SHEET_MARGIN, w: L.width - 2 * SHEET_MARGIN, h: L.height - 2 * SHEET_MARGIN }), `${label}: ${it.part} inside the margins`);
    boxes.push({ b, what: `${it.part} "${it.lines[0]}"` });
  }
  L.diagrams.forEach((d, i) => {
    const panel = L.panels[i];
    const area = { x: d.x, y: d.y, w: d.scene.width * d.scale, h: d.scene.height * d.scale };
    assert.ok(d.scale > 0 && d.scale <= 1, `${label}: diagram scale`);
    assert.ok(inside(area, { x: panel.x + PANEL_PAD, y: panel.y + PANEL_PAD, w: panel.w - 2 * PANEL_PAD, h: panel.h - 2 * PANEL_PAD }), `${label}: diagram ${d.slot} inside its panel`);
    for (const { b, what } of boxes) assert.ok(!overlap(area, b), `${label}: diagram ${d.slot} clear of ${what}`);
    for (const p of d.scene.prims) if (p.k === 'text') boxes.push({ b: sceneTextBox(p, d), what: `diagram ${d.slot} ${p.part} "${p.lines[0]}"` });
  });
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlap(boxes[i].b, boxes[j].b), `${label}: ${boxes[i].what} overlaps ${boxes[j].what}`);
  }
}

// ------------------------------------------------------------------------------------------------ a recording context

function fakeContext() {
  const stack = [];
  let m = { sx: 1, sy: 1, tx: 0, ty: 0 };
  const calls = { text: [], fills: 0, strokes: 0, paths: [], styles: new Set() };
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'miter',
    lineCap: 'butt',
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    save: () => stack.push({ ...m }),
    restore: () => (m = stack.pop()),
    translate: (x, y) => (m = { ...m, tx: m.tx + x * m.sx, ty: m.ty + y * m.sy }),
    scale: (x, y) => (m = { ...m, sx: m.sx * x, sy: m.sy * y }),
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arcTo() {},
    arc() {},
    closePath() {},
    setLineDash() {},
    fill() {
      calls.fills++;
      calls.styles.add(this.fillStyle);
    },
    stroke() {
      calls.strokes++;
      calls.styles.add(this.strokeStyle);
    },
    fillText(text, x, y) {
      calls.styles.add(this.fillStyle);
      calls.text.push({ text, x: m.tx + x * m.sx, y: m.ty + y * m.sy, font: this.font, color: this.fillStyle });
    },
  };
  return { ctx, calls, depth: () => stack.length };
}

// ------------------------------------------------------------------------------------------------ options and input

test('sheetSlots and shownBindings: auto shows pad 2 only when it has a label shown', () => {
  assert.deepEqual(sheetSlots('auto', 0), [1]);
  assert.deepEqual(sheetSlots('auto', 1), [1, 2]);
  assert.deepEqual(sheetSlots('1', 5), [1]);
  assert.deepEqual(sheetSlots('2', 0), [2]);
  assert.deepEqual(sheetSlots('both', 0), [1, 2]);
  const guess = bind('a', 'Guess', { confirmed: false, source: 'scan' });
  assert.deepEqual(shownBindings([guess], false), []);
  assert.deepEqual(shownBindings([guess], true), [guess]);
  // a pad 2 with only an unconfirmed guess stays off the sheet unless guesses are included
  const d = data(FAMILIES.xbox, [bind('a', 'Shoot')], FAMILIES.xbox, [guess]);
  assert.deepEqual(sheetInput(opts(), d, CTX).pads.map((p) => p.slot), [1]);
  assert.deepEqual(sheetInput(opts({ includeUnconfirmed: true }), d, CTX).pads.map((p) => p.slot), [1, 2]);
});

test('sheetInput: title and subtitle parts, joined with " · " and optional', () => {
  const d = data(FAMILIES.xboxone, [bind('a', 'Shoot')], FAMILIES.dualsense, [bind('b', 'Intake')]);
  const full = sheetInput(opts(), d, CTX);
  assert.equal(full.title, 'Manual TeleOp controls');
  assert.equal(full.subtitle, 'Team 12345 Robo Rangers · Test robot · Manual TeleOp · Xbox One / Series and PlayStation DualSense · December 1, 2026');
  const bare = sheetInput(opts({ date: false, familyInSubtitle: false, title: '  Match  day ', robotLine: 'Practice bot' }), { ...d, robotName: null }, { team: '', date: CTX.date });
  assert.equal(bare.title, 'Match day');
  assert.equal(bare.subtitle, 'Practice bot');
  assert.equal(sheetInput(opts({ date: false, familyInSubtitle: false }), { ...d, robotName: null, opMode: null }, { team: '', date: null }).subtitle, '');
  assert.equal(sheetTitle('', ''), 'Controls');
  assert.equal(sheetTitle('', 'All TeleOps'), 'All TeleOps controls');
  assert.equal(longDate(new Date(2026, 0, 9)), 'January 9, 2026');
});

test('modeText, legendText, and tableOrder', () => {
  assert.equal(modeText({ mode: 'press', confirmed: true }), 'Press');
  assert.equal(modeText({ mode: 'hold', initOnly: true, confirmed: true }), 'Hold · INIT only');
  assert.equal(modeText({ mode: 'toggle', confirmed: false }), 'Toggle · Unconfirmed guess');
  assert.equal(legendText([]), '');
  assert.equal(legendText([{ mode: 'axis' }, { mode: 'other' }]), '');
  assert.equal(legendText([{ mode: 'toggle' }, { mode: 'hold' }]), 'hold = keep pressed · toggle = press to switch on/off');
  assert.equal(legendText([{ mode: 'press' }, { mode: 'hold' }, { mode: 'toggle' }]), 'hold = keep pressed · press = once per press · toggle = press to switch on/off');
  const f = FAMILIES.xbox;
  const unknown = bind('paddle_1', 'Climb');
  const combo = bind('a', 'Reset', { with: ['left_bumper'] });
  const plain = bind('a', 'Shoot');
  const axis = bind('left_stick_y', 'Drive');
  const order = tableOrder(f, [unknown, combo, plain, axis]).map((b) => b.id);
  const ia = f.controls.findIndex((c) => c.id === 'a');
  const ils = f.controls.findIndex((c) => c.id === 'left_stick');
  const expected = ia < ils ? [plain.id, combo.id, axis.id, unknown.id] : [axis.id, plain.id, combo.id, unknown.id];
  assert.deepEqual(order, expected);
});

test('file names are sanitized', () => {
  assert.equal(sheetFileName('Manual TeleOp controls', 'Team 12345 Robo Rangers'), 'Manual TeleOp controls - Team 12345 Robo Rangers.png');
  assert.equal(sheetFileName('Manual TeleOp controls', ''), 'Manual TeleOp controls.png');
  const odd = sheetFileName('a/b:c*?"<>|..\\d', 'Team 1');
  assert.ok(!/[<>:"/\\|?*]/.test(odd), odd);
  assert.ok(!odd.includes('..'), odd);
  assert.equal(sheetFileName('CON', ''), 'CON export.png');
  assert.ok(sheetFileName('x'.repeat(300), 'Team 1').length <= 120);
});

// ------------------------------------------------------------------------------------------------ layout

test('layout bands: one pad is 1400 wide, two are 2700; the height grows with content; table off removes the table', () => {
  const f = FAMILIES.xbox;
  const one = layoutSheet(sheetInput(opts(), data(f, []), CTX), measure);
  assert.equal(one.width, SHEET_W.one);
  assert.equal(one.panels.length, 1);
  assert.deepEqual(one.tables, []);
  assert.ok(one.items.some((it) => it.k === 'text' && it.lines.join(' ') === NO_LABELS_TEXT), 'empty pad says so');
  assert.ok(one.items.some((it) => it.k === 'text' && it.lines[0] === MADE_WITH), 'footer');

  const few = layoutSheet(sheetInput(opts(), data(f, [bind('a', 'Shoot')]), CTX), measure);
  const many = layoutSheet(sheetInput(opts(), data(f, SETS['all bound, long labels'](f)), CTX), measure);
  assert.equal(few.tables.length, 1);
  assert.ok(many.tables[0].h > few.tables[0].h, 'the table grows');
  assert.ok(many.height > few.height, 'the sheet grows');
  const noTable = layoutSheet(sheetInput(opts({ table: false }), data(f, SETS['all bound, long labels'](f)), CTX), measure);
  assert.deepEqual(noTable.tables, []);
  assert.ok(noTable.height < many.height);

  const two = layoutSheet(sheetInput(opts({ pads: 'both' }), data(f, [bind('a', 'Shoot')]), CTX), measure);
  assert.equal(two.width, SHEET_W.two);
  assert.equal(two.panels.length, 2);
  assert.equal(two.panels[1].x - (two.panels[0].x + two.panels[0].w), 100, 'gutter of 100');
  const longTitle = layoutSheet(sheetInput(opts({ title: `${LONG} ${LONG}` }), data(f, []), CTX), measure);
  assert.ok(longTitle.header.h > one.header.h, 'a two-line title grows the header');
  const title = longTitle.items.find((it) => it.part === 'title');
  assert.equal(title.lines.length, 2);
  assert.ok(title.lines[1].endsWith('…'), 'a title past two lines is ellipsized');
});

test('layout is deterministic', () => {
  const f = FAMILIES.dualsense;
  const input = sheetInput(opts({ pads: 'both', showUnbound: true }), data(f, SETS['three per control'](f), FAMILIES.f310, SETS['combos, unknown controls, and one long word'](FAMILIES.f310)), CTX);
  assert.deepEqual(layoutSheet(input, measure), layoutSheet(input, measure));
});

for (const v of FAMILY_VARIANTS) {
  test(`${v}: every binding set, one and two pads, table on and off, and unbound shown: no overlap, no clipping`, () => {
    const f = FAMILIES[v];
    for (const [setName, make] of Object.entries(SETS)) {
      for (const o of [opts(), opts({ table: false }), opts({ showUnbound: true, includeUnconfirmed: true }), opts({ pads: 'both', includeUnconfirmed: true })]) {
        const other = FAMILIES[FAMILY_VARIANTS[(FAMILY_VARIANTS.indexOf(v) + 3) % FAMILY_VARIANTS.length]];
        const d = data(f, make(f), other, SETS['combos, unknown controls, and one long word'](other));
        const L = layoutSheet(sheetInput(o, d, CTX), measure);
        checkLayout(L, `${v} / ${setName} / ${JSON.stringify({ pads: o.pads, table: o.table, unbound: o.showUnbound })}`);
      }
    }
  });
}

test('long labels wrap or ellipsize: table cells and callouts stay inside their width', () => {
  const f = FAMILIES.xbox;
  const L = layoutSheet(sheetInput(opts(), data(f, SETS['combos, unknown controls, and one long word'](f)), CTX), measure);
  const action = L.items.filter((it) => it.part === 'cell-action');
  assert.ok(action.some((it) => it.lines.length > 1), 'the long word wraps across lines');
  const sdk = L.items.filter((it) => it.part === 'cell-sdk').map((it) => it.lines.join(''));
  assert.ok(sdk.includes('left_bumper+a'), 'a combo shows its SDK name under the control');
  assert.ok(!sdk.includes('paddle_1'), 'an unknown control does not repeat its SDK name');
  const off = L.items.filter((it) => it.part === 'off-item');
  assert.equal(off.length, 2, 'unknown controls are listed under "Not on the diagram"');
  assert.ok(off[1].lines.length <= 2 && off[1].lines.at(-1).endsWith('…'), 'a long off-diagram label is ellipsized at 2 lines');
  const scene = L.diagrams[0].scene;
  const callout = scene.prims.find((p) => p.k === 'text' && p.part === 'action' && p.control === 'right_trigger');
  assert.ok(callout.lines.length <= 2);
});

// ------------------------------------------------------------------------------------------------ painting

test('paintSheet draws exactly the scene builder primitives, every text inside the sheet', () => {
  for (const v of FAMILY_VARIANTS) {
    const f = FAMILIES[v];
    const d = data(f, SETS['three per control'](f), f, SETS['all bound, long labels'](f));
    const L = layoutSheet(sheetInput(opts({ pads: 'both', showUnbound: true }), d, CTX), measure);
    const { ctx, calls, depth } = fakeContext();
    const dots = [];
    const drawn = paintSheet(ctx, L, (name) => `color(${name})`, { path: (dd) => ({ d: dd }), onDot: (x, y, r) => dots.push({ x, y, r }) });
    assert.equal(depth(), 0, 'save and restore balance');
    assert.equal(drawn.length, 2);
    L.diagrams.forEach((dg, i) => {
      assert.ok(drewSceneExactly(drawn[i], dg.scene), `${v}: pad ${dg.slot} drew the builder's list`);
      // the export scene never carries screen-only live layers
      assert.ok(dg.scene.prims.every((p) => !p.hidden), `${v}: no hidden primitives in the export`);
      assert.deepEqual(dg.scene, buildDiagramScene(f, d.pads[dg.slot].bindings, { showUnbound: true, compact: false, screen: false }, sceneMeasure));
    });
    for (const t of calls.text) {
      assert.ok(t.x >= 0 && t.x <= L.width && t.y >= 0 && t.y <= L.height, `${v}: "${t.text}" drawn inside the sheet`);
      assert.ok(/^\d{3} [\d.]+px /.test(t.font), `${v}: font string ${t.font}`);
    }
    const textCount = L.items.filter((it) => it.k === 'text').reduce((s, it) => s + it.lines.length, 0) + L.diagrams.reduce((s, dg) => s + dg.scene.prims.filter((p) => p.k === 'text').reduce((n, p) => n + p.lines.length, 0), 0);
    assert.equal(calls.text.length, textCount, `${v}: every text line drawn once`);
    assert.ok(!calls.styles.has('color(undefined)'));
    assert.equal(dots.length, 0, 'no compact badges on the export (callouts instead)');
  }
  // the dev assertion catches a renderer that skips or reorders a primitive
  const scene = buildDiagramScene(FAMILIES.xbox, [bind('a', 'Shoot')], { showUnbound: false, compact: false, screen: false }, sceneMeasure);
  assert.equal(drewSceneExactly(scene.prims.slice(1), scene), false);
  assert.equal(drewSceneExactly([...scene.prims].reverse(), scene), scene.prims.length < 2);
  assert.equal(drewSceneExactly([...scene.prims], scene), true);
});

// ------------------------------------------------------------------------------------------------ colors

function hsl(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return toHex([f(0), f(8), f(4)]);
}
const ACCENTS = ['', ...ACCENT_PRESETS.map((p) => p.hex), '#000000', '#ffffff', '#ffff00', '#00ffff'];
for (let h = 0; h < 360; h += 60) for (const l of [0.2, 0.5, 0.8]) ACCENTS.push(hsl(h, 0.7, l));

/** The exportPalette rule (lib/exportPalette.ts cannot load in node: it imports React through lib/canvas.ts). */
function exportRead(theme, accentHex) {
  const rgb = parseHex(accentHex);
  const accent = rgb && toHex(rgb) !== DEFAULT_ACCENT ? toHex(rgb) : '';
  const tokens = { ...EXPORT_TOKENS[theme], ...(accent ? exportAccent(accent, theme) : {}) };
  return (name) => tokens[name] ?? '';
}

test('the exportPalette rule this test copies is still the one in lib/exportPalette.ts', () => {
  const src = readFileSync(new URL('../../src/lib/exportPalette.ts', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(src.includes('{ ...EXPORT_TOKENS[theme], ...(accent ? exportAccent(accent, theme) : {}) }'), 'token merge order');
  assert.ok(src.includes("toHex(rgb) !== DEFAULT_ACCENT ? toHex(rgb) : ''"), 'the default accent keeps the default tables');
});

// Text and non-text pairs the sheet draws: [foreground, background, minimum ratio, what].
const PAIRS = [
  ['--text', '--bg', 4.5, 'title'],
  ['--text-2', '--bg', 4.5, 'subtitle'],
  ['--muted', '--bg', 4.5, 'legend and footer'],
  ['--text', '--panel', 4.5, 'heading, table cells, off-diagram items'],
  ['--text-2', '--panel', 4.5, 'mode and note cells, off-diagram heading'],
  ['--muted', '--panel', 4.5, 'table head, SDK names, notes'],
  ['--muted', '--panel-2', 4.5, 'callout name (nameText)'],
  ['--text', '--panel-2', 4.5, 'callout action (actionText)'],
  ['--text-2', '--panel', 4.5, 'control glyph'],
  ['--border-input', '--panel', 3, 'leaders and control outlines on the panel'],
  ['--border-input', '--panel-2', 3, 'control outlines on the body, callout box outline'],
  ['--export-accent-fill', '--bg', 3, 'title rule'],
  ['--export-accent-fill-text', '--export-accent-fill', 4.5, 'badge text'],
];

test('every color the sheet reads resolves in each export theme with any team color, and every pair is AA', () => {
  const f = FAMILIES.dualsense;
  const L = layoutSheet(sheetInput(opts({ pads: 'both', showUnbound: true }), data(f, SETS['three per control'](f), FAMILIES.xbox, SETS['combos, unknown controls, and one long word'](FAMILIES.xbox)), CTX), measure);
  const names = sheetVarNames(L);
  for (const n of ['--bg', '--panel', '--text', '--muted', '--export-accent-fill', '--border-input']) assert.ok(names.includes(n), `uses ${n}`);
  let checked = 0;
  for (const theme of EXPORT_THEMES) {
    for (const accent of ACCENTS) {
      const read = exportRead(theme, accent);
      for (const n of names) assert.ok(parseHex(read(n)), `${theme} ${accent || 'default'}: ${n} resolves to a color (got "${read(n)}")`);
      for (const [fg, bg, min, what] of PAIRS) {
        const r = contrast(parseHex(read(fg)), parseHex(read(bg)));
        assert.ok(r >= min, `${theme} ${accent || 'default'}: ${what} ${fg} on ${bg} is ${r.toFixed(2)}:1 (needs ${min})`);
        checked++;
      }
    }
  }
  assert.ok(checked > 300);
  // the PAIRS table covers every text color the layout uses
  const textColors = new Set(L.items.filter((it) => it.k === 'text').map((it) => it.color));
  for (const c of textColors) assert.ok(PAIRS.some(([fg, , min]) => fg === c && min === 4.5), `${c} has a text pair`);
});
