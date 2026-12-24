// Route sheet PNG: fieldSheetLayout (header, field panel, legend
// slot, start line, and step list bands; the two-column switch; height growth; never-negative sizes; no text overlap or
// clipping), file names per route and alliance, the live + .kauto merge (.kauto wins, "Also live on the robot"), the
// contact sheet grid, colors (every name the sheet reads resolves in each export theme with any team color, and every
// pair is AA), and the source rules of the browser side (field/fieldSheet.ts reads no document style, and field/ imports
// nothing from autobuilder/ or components/).  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import {
  COLUMN_W, contactSheetLayout, CONTACT_PER_ROW, FIELD_PANEL, footerText, HEADER_MIN_H, layoutRouteSheet, legendHeight, longDate, mergeRouteSources, MADE_WITH,
  NO_ROUTE_TEXT, ROUTE_SHEET_DEFAULTS, ROUTE_SHEET_MIN_H, ROUTE_SHEET_W, routeFileName, routeSheetInput, routeSheetTitle, SHEET_MARGIN, startLine,
  uniqueFileNames, wrapText,
} from '../src/field/fieldSheetLayout.ts';
import { parseRoutePlan } from '../src/field/routePlan.ts';
import { contrast, parseHex, toHex } from '../shared/colorMath.ts';
import { ACCENT_PRESETS } from '../src/lib/accentPresets.ts';
import { EXPORT_THEMES, exportThemeTokens } from '../src/lib/accent.ts';

// Fixed-width fake fonts (em per character): Inter 0.6 (0.65 at 600 and up), Archivo 0.7, the mono 0.62.
const measure = (text, size, weight, font) => text.length * size * (font === 'head' ? 0.7 : font === 'mono' ? 0.62 : weight >= 600 ? 0.65 : 0.6);

const H = -Math.PI / 2;
const PLAN = {
  name: 'Close 3, shoot, park',
  id: 'close_3',
  frame: 'ftc',
  alliance: 'red',
  totalSec: 24.6,
  steps: [
    { kind: 'start', pose: [9, 63, Math.PI / 2], t0: 0 },
    { kind: 'score', label: 'Shoot 3 at the goal', pose: [20, 40, H], target: [57.9, 54.2], count: 3, t0: 0, t1: 2.6 },
    { kind: 'drive', label: 'To the loading zone', path: [20, 40, 40, 60, 22, 120.5], t0: 2.6, t1: 6.2 },
    { kind: 'intake', label: 'Intake 3 from the loading zone', pose: [22, 120.5, 0.5], count: 3, t0: 6.2, t1: 7.4 },
    { kind: 'wait', pose: [22, 120.5, 0.5], seconds: 0.4, t0: 7.4, t1: 7.8 },
    { kind: 'marker', label: 'Gate', pose: [30, 100, 0], t0: 8 },
    { kind: 'park', pose: [22, 120.5, 0.5], t0: 8.0, t1: 8.4 },
  ],
};
const plan = (o = {}) => parseRoutePlan({ ...PLAN, ...o });
const CTX = { name: 'Auto', team: 'Team 12345 Robo Rangers', date: new Date(2026, 11, 1), frame: 'pedro', presetName: 'BIOBUZZ 2026-27', legendRows: 6 };
const opts = (o = {}) => ({ ...ROUTE_SHEET_DEFAULTS, ...o });

const LONG = 'Drive along the far wall to the loading zone, slow down past the gate, and line up with the goal before shooting';
const WORD = 'Supercalifragilisticexpialidociousroutesteplabelthatneverendsatall';
/** A plan with n steps, every label long. */
const longPlan = (n) =>
  parseRoutePlan({
    name: 'Long auto',
    alliance: 'blue',
    steps: Array.from({ length: n }, (_, i) => ({ kind: i % 2 ? 'intake' : 'score', label: `${i % 3 === 2 ? WORD : LONG} ${i + 1}`, pose: [20 + i, 40, 0], t0: i, t1: i + 1 })),
  });

// ------------------------------------------------------------------------------------------------ geometry helpers

const overlap = (a, b) => a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6;
const inside = (a, o, eps = 1e-6) => a.x >= o.x - eps && a.y >= o.y - eps && a.x + a.w <= o.x + o.w + eps && a.y + a.h <= o.y + o.h + eps;

function textBox(t) {
  const w = Math.max(0, ...t.lines.map((l) => measure(l, t.size, t.weight, t.font)));
  return { x: t.align === 'left' ? t.x : t.x - w / 2, y: t.y, w, h: t.lines.length * t.lineH };
}

/** Every structural rule of a layout. */
function checkLayout(L, label) {
  const sheet = { x: 0, y: 0, w: L.width, h: L.height };
  assert.equal(L.width, ROUTE_SHEET_W, `${label}: width`);
  assert.ok(L.height >= ROUTE_SHEET_MIN_H, `${label}: at least ${ROUTE_SHEET_MIN_H} tall`);
  for (const [name, b] of Object.entries({ header: L.header, field: L.field, column: L.column, footer: L.footer, ...(L.legend ? { legend: L.legend } : {}) })) {
    assert.ok(b.w >= 0 && b.h >= 0, `${label}: ${name} has no negative size`);
    assert.ok(inside(b, sheet), `${label}: ${name} is inside the sheet`);
  }
  assert.equal(L.field.w, FIELD_PANEL, `${label}: the field panel is ${FIELD_PANEL} wide`);
  assert.equal(L.field.h, FIELD_PANEL, `${label}: and square`);
  assert.equal(L.column.w, COLUMN_W, `${label}: the right column is ${COLUMN_W} wide`);
  assert.ok(!overlap(L.field, L.column), `${label}: the column sits beside the field, not over it`);
  assert.ok(L.field.y >= L.header.y + L.header.h, `${label}: the field is under the header`);
  assert.ok(L.footer.y >= Math.max(L.field.y + L.field.h, L.column.y + L.column.h), `${label}: the footer is under the field and the column`);
  if (L.legend) assert.ok(inside(L.legend, L.column) && !overlap(L.legend, L.field), `${label}: the legend is in the column, not over the field`);

  const texts = L.items.filter((it) => it.k === 'text');
  for (const t of texts) {
    for (const line of t.lines) assert.ok(measure(line, t.size, t.weight, t.font) <= t.maxW + 1e-6, `${label}: "${line}" fits its width (${t.part})`);
    const b = textBox(t);
    assert.ok(inside(b, sheet), `${label}: ${t.part} text is inside the sheet`);
    assert.ok(!overlap(b, L.field), `${label}: ${t.part} text is not over the field panel`);
    if (['start', 'steps-head', 'step', 'step-time', 'badge-number', 'empty'].includes(t.part)) assert.ok(inside(b, L.column), `${label}: ${t.part} text is inside the column`);
    if (L.legend) assert.ok(!overlap(b, L.legend), `${label}: ${t.part} text is not over the legend`);
  }
  // no two texts overlap, except a badge number on its own badge (not a text)
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) assert.ok(!overlap(textBox(texts[i]), textBox(texts[j])), `${label}: "${texts[i].lines[0]}" and "${texts[j].lines[0]}" do not overlap`);
  // step rows: inside the column, apart from each other
  for (const r of L.rows) assert.ok(inside(r, L.column), `${label}: a step row is inside the column`);
  for (let i = 0; i < L.rows.length; i++) for (let j = i + 1; j < L.rows.length; j++) assert.ok(!overlap(L.rows[i], L.rows[j]), `${label}: step rows ${i + 1} and ${j + 1} do not overlap`);
  // badges and glyphs sit in their rows and never under text
  const marks = L.items.filter((it) => it.k === 'dot' || it.k === 'glyph').map((it) => {
    const r = it.k === 'dot' ? it.r : it.size / 2;
    return { it, b: { x: it.x - r, y: it.y - r, w: 2 * r, h: 2 * r } };
  });
  for (const m of marks) {
    assert.ok(inside(m.b, sheet), `${label}: ${m.it.part} is inside the sheet`);
    for (const t of texts) if (t.part !== 'badge-number') assert.ok(!overlap(m.b, textBox(t)), `${label}: ${m.it.part} is clear of "${t.lines[0]}"`);
  }
}

// ------------------------------------------------------------------------------------------------ text

test('routeSheetInput: title, subtitle parts in order, start line, steps, and the footer', () => {
  const p = plan();
  const input = routeSheetInput(p, opts(), CTX);
  assert.equal(input.title, 'Close 3, shoot, park');
  assert.equal(input.subtitle, 'Red alliance · 7 steps · about 24.6 s · Team 12345 Robo Rangers · December 1, 2026');
  assert.equal(input.alliance, 'red');
  assert.equal(input.start, 'Start: x 9.0 in, y 63.0 in, heading 90° (FTC frame)');
  assert.equal(input.steps.length, 7);
  assert.deepEqual(input.steps[1], { number: 2, kind: 'score', text: 'Shoot 3 at the goal', time: 't 0.0–2.6 s', error: false, nominal: false });
  assert.equal(input.steps[5].time, 't 8.0 s');
  assert.equal(input.footer, 'Field: built-in BIOBUZZ 2026-27 drawing · Made with Kinetic');
  assert.equal(input.legendRows, 6);
  assert.equal(input.empty, '');
});

test('routeSheetInput: optional parts are left out (no alliance, no times, no team, date off)', () => {
  const p = parseRoutePlan({ name: 'Quiet', steps: [{ kind: 'start', pose: [10, 20, 0] }, { kind: 'park', pose: [30, 40, 0] }] });
  const input = routeSheetInput(p, opts({ date: false }), { ...CTX, team: '  ' });
  assert.equal(input.subtitle, '2 steps');
  assert.equal(input.alliance, null);
  assert.equal(input.start, 'Start: x 10.0 in, y 20.0 in, heading 0° (Pedro frame)');
  assert.equal(input.steps[0].time, '');
  const one = parseRoutePlan({ steps: [{ kind: 'park', pose: [1, 2, 0] }] });
  assert.equal(routeSheetInput(one, opts({ date: false }), { ...CTX, team: '' }).subtitle, '1 step');
});

test('the title: the option, then the plan name or id, then the topic or file name, then "Field"', () => {
  assert.equal(routeSheetTitle('  My   sheet ', plan(), 'Auto'), 'My sheet');
  assert.equal(routeSheetTitle('', plan(), 'Auto'), 'Close 3, shoot, park');
  assert.equal(routeSheetTitle('', { id: 'close_3' }, 'Auto'), 'close_3');
  assert.equal(routeSheetTitle('', null, 'Field/Auto'), 'Field/Auto');
  assert.equal(routeSheetTitle('', null, ''), 'Field');
});

test('no route: the field sheet says so; an empty route says it has no steps', () => {
  const none = routeSheetInput(null, opts(), { ...CTX, legendRows: 0 });
  assert.equal(none.title, 'Auto');
  assert.equal(none.subtitle, 'Team 12345 Robo Rangers · December 1, 2026');
  assert.equal(none.empty, NO_ROUTE_TEXT);
  assert.equal(none.start, '');
  const L = layoutRouteSheet(none, measure);
  checkLayout(L, 'no route');
  assert.ok(L.items.some((it) => it.k === 'text' && it.part === 'empty'));
  assert.equal(L.legend, null);
  const empty = parseRoutePlan({ name: 'Nothing', steps: [] });
  assert.equal(routeSheetInput(empty, opts(), CTX).empty, 'This route has no steps.');
});

test('startLine: the start step, else the first step with a pose; headings in (-180, 180]', () => {
  assert.equal(startLine(null, 'pedro'), '');
  assert.equal(startLine(parseRoutePlan({ steps: [{ kind: 'drive', path: [0, 0, 10, 10] }, { kind: 'park', pose: [5, 6, -Math.PI] }] }), 'ftc'), 'Start: x 5.0 in, y 6.0 in, heading 180° (FTC frame)');
  assert.equal(startLine(parseRoutePlan({ steps: [{ kind: 'start', pose: [1, 2, -0.2] }] }), 'pedro'), 'Start: x 1.0 in, y 2.0 in, heading -11.5° (Pedro frame)');
});

test('wrapText wraps words, breaks a long word, and ellipsizes past the line limit', () => {
  const m = (s) => s.length * 10;
  assert.deepEqual(wrapText(m, 'one two three', 80, 3), ['one two', 'three']);
  assert.ok(wrapText(m, 'abcdefghijklmnop', 50, 9).every((l) => m(l) <= 50));
  const cut = wrapText(m, 'aa bb cc dd ee ff gg', 50, 2);
  assert.equal(cut.length, 2);
  assert.ok(cut[1].endsWith('…') && m(cut[1]) <= 50);
  assert.deepEqual(wrapText(m, '   ', 50, 2), []);
});

// ------------------------------------------------------------------------------------------------ layout

test('layout: header band, field panel, legend slot, start line, and one-column step list', () => {
  const L = layoutRouteSheet(routeSheetInput(plan(), opts(), CTX), measure);
  checkLayout(L, 'seven steps');
  assert.ok(L.header.h >= HEADER_MIN_H, 'header at least 110');
  assert.ok(L.column.y + L.column.h <= L.field.y + L.field.h + 1e-6, 'a short route does not grow the column past the field panel');
  assert.ok(L.height <= L.field.y + L.field.h + 2 * HEADER_MIN_H, 'a short route does not grow the sheet');
  assert.equal(L.listColumns, 1);
  assert.equal(L.rows.length, 7);
  assert.ok(L.legend && L.legend.h >= legendHeight(6), 'the legend slot fits six rows');
  const parts = new Set(L.items.map((it) => it.part));
  for (const p of ['background', 'title', 'subtitle', 'alliance', 'rule', 'column', 'start', 'steps-head', 'badge', 'badge-number', 'glyph', 'step', 'step-time', 'footer']) assert.ok(parts.has(p), `has ${p}`);
  // the step badges and the header rule use the team accent; the alliance chip uses the route color
  assert.ok(L.items.filter((it) => it.part === 'badge').every((it) => it.fill === '--export-accent-fill'));
  assert.equal(L.items.find((it) => it.part === 'rule').fill, '--export-accent-fill');
  assert.equal(L.items.find((it) => it.part === 'alliance').fill, 'route:red');
  assert.ok(L.items.filter((it) => it.part === 'badge-number').every((it) => it.color === '--export-accent-fill-text'));
  // the rows are in step order, top to bottom
  for (let i = 1; i < L.rows.length; i++) assert.ok(L.rows[i].y > L.rows[i - 1].y);
  // the footer names the built-in drawing
  assert.ok(L.items.some((it) => it.part === 'footer' && it.lines.join(' ').includes('built-in BIOBUZZ 2026-27 drawing') && it.lines.join(' ').includes(MADE_WITH)));
});

test('layout: a long list moves to two columns, then the sheet grows; nothing clips', () => {
  const twelve = layoutRouteSheet(routeSheetInput(longPlan(12), opts(), CTX), measure);
  checkLayout(twelve, 'twelve long steps');
  assert.equal(twelve.listColumns, 2, 'two columns once one runs past the field panel');
  // steps stay in order: down the first column, then the second
  const xs = twelve.rows.map((r) => r.x);
  const second = xs.findIndex((x) => x > xs[0]);
  assert.ok(second > 0 && xs.slice(second).every((x) => x === xs[second]) && xs.slice(0, second).every((x) => x === xs[0]));

  const many = layoutRouteSheet(routeSheetInput(longPlan(60), opts(), CTX), measure);
  checkLayout(many, 'sixty long steps');
  assert.equal(many.listColumns, 2);
  assert.ok(many.height > ROUTE_SHEET_MIN_H, 'the sheet grows past the minimum height');
  assert.ok(many.column.h > FIELD_PANEL, 'the column grows past the field panel');
  assert.equal(many.rows.length, 60, 'every step has a row');
});

test('layout: a long title and subtitle wrap (at most two lines each) and push the field down', () => {
  const input = routeSheetInput(plan({ name: `${LONG} ${LONG}` }), opts(), { ...CTX, team: `Team 123456 ${'Robo Rangers '.repeat(8)}` });
  const L = layoutRouteSheet(input, measure);
  checkLayout(L, 'long header');
  const title = L.items.find((it) => it.part === 'title');
  const sub = L.items.find((it) => it.part === 'subtitle');
  assert.equal(title.lines.length, 2);
  assert.ok(sub.lines.length >= 1 && sub.lines.length <= 2);
  assert.ok(L.header.h > HEADER_MIN_H);
  // the subtitle is indented past the alliance chip
  const dot = L.items.find((it) => it.part === 'alliance');
  assert.ok(sub.x >= dot.x + (dot.r ?? dot.w) + 4);
});

test('layout: the alliance mark is a circle for red and a square for blue, around the same center', () => {
  const mark = (alliance) => layoutRouteSheet({ ...routeSheetInput(parseRoutePlan({ steps: [{ kind: 'park', pose: [1, 2, 0] }] }), opts(), CTX), alliance }, measure).items.find((it) => it.part === 'alliance');
  const red = mark('red');
  const blue = mark('blue');
  assert.equal(red.k, 'dot');
  assert.equal(blue.k, 'rect');
  assert.equal(blue.w, blue.h);
  assert.deepEqual([blue.x + blue.w / 2, blue.y + blue.h / 2], [red.x, red.y]);
});

test('layout: no legend rows, no slot; sizes never negative for a one-step route', () => {
  const L = layoutRouteSheet(routeSheetInput(parseRoutePlan({ steps: [{ kind: 'park', pose: [1, 2, 0] }] }), opts(), { ...CTX, legendRows: 0 }), measure);
  checkLayout(L, 'one step');
  assert.equal(L.legend, null);
  assert.equal(legendHeight(0), 0);
});

// ------------------------------------------------------------------------------------------------ names and sources

test('file names per route and alliance, sanitized and unique', () => {
  assert.equal(routeFileName('Close 3', 'red'), 'Close 3 - Red.png');
  assert.equal(routeFileName('Close 3', 'blue'), 'Close 3 - Blue.png');
  assert.equal(routeFileName('Field', null), 'Field.png');
  assert.equal(routeFileName('Auto: <far>/side?', 'red'), 'Auto far side - Red.png');
  assert.equal(routeFileName('CON', null), 'CON export.png');
  assert.ok(routeFileName('x'.repeat(300), 'red').length <= 120);
  assert.deepEqual(uniqueFileNames(['A - Red.png', 'a - red.png', 'A - Red.png', 'B.png']), ['A - Red.png', 'a - red (2).png', 'A - Red (3).png', 'B.png']);
  assert.deepEqual(uniqueFileNames(['Index.png', 'B.png'], ['index.png']), ['Index (2).png', 'B.png'], 'the contact sheet keeps index.png');
});

test('mergeRouteSources: the .kauto wins a name clash and says it is also live; live-only routes stay', () => {
  const live = [
    { key: 'live:Field/Auto', name: 'Close 3', kind: 'live' },
    { key: 'live:Field/Other', name: 'Far side', kind: 'live' },
    { key: 'live:Field/Dup', name: 'far  SIDE ', kind: 'live' },
  ];
  const files = [
    { key: 'auto:Close 3', name: 'close 3', kind: 'auto' },
    { key: 'auto:Park only', name: 'Park only', kind: 'auto' },
  ];
  const m = mergeRouteSources(live, files);
  assert.deepEqual(
    m.map((x) => [x.key, x.alsoLive]),
    [
      ['auto:Close 3', true],
      ['auto:Park only', false],
      ['live:Field/Other', false],
    ],
  );
  assert.deepEqual(mergeRouteSources(live.slice(0, 1), []).map((x) => x.key), ['live:Field/Auto']);
  assert.deepEqual(mergeRouteSources([], files).map((x) => x.alsoLive), [false, false]);
});

test('contact sheet: thumbnails 3 per row with names under them, the sheet grows with the rows', () => {
  const names = Array.from({ length: 7 }, (_, i) => `Route ${i + 1} - ${i % 2 ? 'Blue' : 'Red'}`);
  const sizes = names.map((_, i) => ({ w: ROUTE_SHEET_W, h: i === 4 ? 1800 : ROUTE_SHEET_MIN_H }));
  const C = contactSheetLayout('Routes', '7 routes · Team 12345 · December 1, 2026', names, sizes, measure);
  assert.equal(C.thumbs.length, 7);
  const sheet = { x: 0, y: 0, w: C.width, h: C.height };
  for (const t of C.thumbs) assert.ok(inside(t, sheet) && t.w > 0 && t.h > 0);
  for (let i = 0; i < C.thumbs.length; i++) for (let j = i + 1; j < C.thumbs.length; j++) assert.ok(!overlap(C.thumbs[i], C.thumbs[j]));
  // rows of three
  const rowsY = [...new Set(C.thumbs.map((t) => t.y))];
  assert.equal(rowsY.length, Math.ceil(7 / CONTACT_PER_ROW));
  assert.equal(C.thumbs.filter((t) => t.y === rowsY[0]).length, 3);
  // the aspect is kept
  C.thumbs.forEach((t, i) => assert.ok(Math.abs(t.h / t.w - sizes[i].h / sizes[i].w) < 1e-9));
  // names sit under their thumbnails and never overlap anything
  const texts = C.items.filter((it) => it.k === 'text');
  for (const t of texts) assert.ok(inside(textBox(t), sheet));
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) assert.ok(!overlap(textBox(texts[i]), textBox(texts[j])));
  for (const t of texts) for (const b of C.thumbs) assert.ok(!overlap(textBox(t), b), `"${t.lines[0]}" is not over a thumbnail`);
  const more = contactSheetLayout('Routes', '', [...names, ...names], [...sizes, ...sizes], measure);
  assert.ok(more.height > C.height);
});

test('longDate and footerText', () => {
  assert.equal(longDate(new Date(2026, 11, 1)), 'December 1, 2026');
  assert.equal(footerText(''), 'Field: built-in Plain tiles drawing · Made with Kinetic');
});

// ------------------------------------------------------------------------------------------------ colors

function hsl(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const v = l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return Math.round(v * 255);
  };
  return toHex([f(0), f(8), f(4)]);
}
const ACCENTS = ['', ...ACCENT_PRESETS.map((p) => p.hex), '#000000', '#ffffff', '#ffff00', '#00ffff', '#1a1228'];
for (let h = 0; h < 360; h += 60) for (const l of [0.2, 0.5, 0.8]) ACCENTS.push(hsl(h, 0.7, l));

/**
 * The exportPalette rule (lib/exportPalette.ts cannot load in node: it imports React through lib/canvas.ts): the
 * export table of the theme a legacy team-color string means ('' = Iris, a preset's accent = that preset, any other hex
 * = a linked custom theme, so the surfaces follow it too).
 */
function exportRead(theme, accentHex) {
  const { tokens } = exportThemeTokens(theme, accentHex);
  return (name) => tokens[name] ?? '';
}

test('the exportPalette rule this test copies is still the one in lib/exportPalette.ts', () => {
  const src = readFileSync(new URL('../src/lib/exportPalette.ts', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(src.includes('const { tokens, primary, accent } = exportThemeTokens(theme, colors);'), 'the palette reads exportThemeTokens');
  assert.ok(src.includes("const read: TokenReader = (name) => tokens[name] ?? '';"), 'and nothing else');
});

// Text and non-text pairs the sheet draws: [foreground, background, minimum ratio, what].
const PAIRS = [
  ['--text', '--bg', 4.5, 'title'],
  ['--text-2', '--bg', 4.5, 'subtitle'],
  ['--muted', '--bg', 4.5, 'footer'],
  ['--text', '--panel', 4.5, 'start line, steps heading, step text'],
  ['--muted', '--panel', 4.5, 'step times, the empty note'],
  ['--export-accent-fill', '--panel', 3, 'step badges on the column'],
  ['--export-accent-fill', '--bg', 3, 'title rule'],
  ['--export-accent-fill-text', '--export-accent-fill', 4.5, 'badge numbers'],
  ['--route-red', '--bg', 3, 'red alliance chip'],
  ['--route-blue', '--bg', 3, 'blue alliance chip'],
  ['--route-red', '--panel', 3, 'drive, marker, park, and end glyphs of a red route'],
  ['--route-blue', '--panel', 3, 'drive, marker, park, and end glyphs of a blue route'],
  ['--route-intake', '--panel', 3, 'intake glyph'],
  ['--route-score', '--panel', 3, 'score glyph'],
  ['--route-wait', '--panel', 3, 'wait glyph'],
  ['--route-error', '--panel', 3, 'the checker flag on a glyph'],
  ['--stop', '--panel', 3, 'the "No-go area" legend glyph'],
  ['--stop', '--field-bg', 3, 'a no-go area outline and hatch on the field'],
  ['--stop', '--field-tile', 3, 'a no-go area outline and hatch on a tile'],
  ['--muted', '--field-tile', 3, 'the dashed outline of a no-go area that does not apply'],
];

test('every color the sheet reads resolves in each export theme with any team color (print with #ffff00 and #1a1228 too), and every pair is AA', () => {
  const L = layoutRouteSheet(routeSheetInput(longPlan(14), opts(), CTX), measure);
  const names = new Set();
  for (const it of L.items) {
    if (it.k === 'text') names.add(it.color);
    if ((it.k === 'rect' || it.k === 'dot') && it.fill && it.fill.startsWith('--')) names.add(it.fill);
    if (it.k === 'rect' && it.stroke) names.add(it.stroke);
  }
  for (const n of ['--bg', '--panel', '--text', '--muted', '--export-accent-fill', '--export-accent-fill-text']) assert.ok(names.has(n), `uses ${n}`);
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
  const textColors = new Set(L.items.filter((it) => it.k === 'text').map((it) => it.color));
  for (const c of textColors) assert.ok(PAIRS.some(([fg, , min]) => fg === c && min === 4.5), `${c} has a text pair`);
});

// ------------------------------------------------------------------------------------------------ source rules

const src = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const SHEET = src('field/fieldSheet.ts');
const LAYOUT = src('field/fieldSheetLayout.ts');

test('fieldSheet.ts reads no document style: no cssVar(, document., palette(), SERIES_COLORS, seriesColor(, or bare resolveColor(', () => {
  for (const [name, text] of [
    ['fieldSheet.ts', SHEET],
    ['fieldSheetLayout.ts', LAYOUT],
  ]) {
    for (const bad of ['cssVar(', 'document.', 'palette()', 'SERIES_COLORS', 'seriesColor(']) assert.ok(!text.includes(bad), `${name} has no ${bad}`);
    assert.doesNotMatch(text, /(^|[^A-Za-z])resolveColor\(/, `${name} has no bare resolveColor(`);
  }
  assert.ok(SHEET.includes('exportPalette(theme, colors)'), 'the sheet colors come from exportPalette');
  assert.ok(SHEET.includes('drawFieldScene('), 'the field panel is drawn by the shared scene code');
});

test('field/ imports nothing from autobuilder/ or components/ (plan P14)', () => {
  const dir = new URL('../src/field/', import.meta.url);
  const files = readdirSync(dir, { recursive: true }).filter((f) => /\.tsx?$/.test(f)).map((f) => String(f).replace(/\\/g, '/'));
  assert.ok(files.includes('fieldSheet.ts') && files.includes('fieldSheetLayout.ts'), 'the sheet files are scanned');
  for (const [name, text] of files.map((f) => [f, src(`field/${f}`)])) {
    const imports = [...text.matchAll(/^(?:import|export)[^;]*?from '([^']+)';/gms)].map((m) => m[1]);
    for (const i of imports) assert.ok(!/(^|\/)(autobuilder|components)(\/|$)/.test(i), `${name} imports ${i}`);
  }
});

test('exports draw only the built-in field drawings (an assertion in the sheet path)', () => {
  assert.match(SHEET, /if \(p && !FIELD_PRESETS\.includes\(p\)\) throw new Error\('Route sheets draw only the built-in field drawings'\)/);
  assert.match(SHEET, /const preset = sheetPreset\(data\.field\.presetId\)/);
});
