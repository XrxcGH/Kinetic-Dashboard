// Unit tests for the title bar's renderer helpers (item 4 S6; TITLEBAR-SPEC section 14): the narrow-width ladder
// (titlebarLayout), the center text and window title (titleText), the menu merge (mergeMenu), the keyboard zoom
// (uiScaleMath), and the brand.css copies of the title bar colors.  Imports only pure modules with .ts-suffixed
// relative paths; never uiScale.ts, appearance.ts, or anything that reaches src/lib/ipc.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fitCenter, titlebarLayout } from '../src/shell/titlebar/titlebarLayout.ts';
import { APP_NAME, centerSegments, documentTitle, robotSegment } from '../src/shell/titlebar/titleText.ts';
import { hasEnabledItem, mergeMenu, tidyMenu } from '../src/shell/titlebar/mergeMenu.ts';
import { UI_SCALES, nearestUiScale, stepUiScale } from '../src/lib/uiScaleMath.ts';
import { TITLEBAR_COLORS, titlebarAccent } from '../shared/titlebar.ts';
import { DEFAULT_ACCENT } from '../src/lib/accentPresets.ts';

// ------------------------------------------------------------------------------------------------ titlebarLayout

/** Four segments: Kinetic 60, page 90, layout 140 (ellipsized 100), robot 160 (ellipsized 110). */
const SEG = [60, 90, 140, 160];
const SEG_MIN = [60, 90, 100, 110];
const base = { reserve: 138, leftW: 290, menuBtnW: 110, actionsW: [190, 80], segW: SEG, segMinW: SEG_MIN };

/** Asserts the center of width c is truly centered and clear of both clusters for that layout's geometry. */
function assertCentered(input, out) {
  const gap = input.gap ?? 16;
  const used = out.level >= 2 ? input.actionsW[1] : input.actionsW[0];
  const left = out.level === 4 ? input.menuBtnW : input.leftW;
  let c = 0;
  for (let k = 0; k < out.count; k++) c += out.ellipsize.includes(k) ? input.segMinW[k] : input.segW[k];
  if (!out.count) return;
  assert.ok(input.width / 2 - c / 2 >= left + gap - 0.5, `left clear (level ${out.level}, c ${c})`);
  assert.ok(input.width / 2 + c / 2 <= input.width - input.reserve - used - gap + 0.5, `right clear (level ${out.level}, c ${c})`);
}

test('titlebarLayout: everything fits at a wide window (level 0, every segment)', () => {
  const i = { ...base, width: 1920 };
  const out = titlebarLayout(i);
  assert.deepEqual(out, { level: 0, count: 4, ellipsize: [] });
  assertCentered(i, out);
});

test('titlebarLayout: level 1 ellipsizes the robot, then drops it, then the layout, then the page', () => {
  // Room for the center = 2 * min(W/2 - L - g, W/2 - (reserve + actions) - g); the right side is the tighter one.
  const room = (w) => 2 * Math.min(w / 2 - 290 - 16, w / 2 - (138 + 190) - 16);
  const widthFor = (c) => {
    for (let w = 600; w < 4000; w++) if (room(w) >= c) return w;
    throw new Error('no width');
  };
  // robot ellipsized: 60 + 90 + 140 + 110 = 400
  let out = titlebarLayout({ ...base, width: widthFor(400) });
  assert.deepEqual(out, { level: 1, count: 4, ellipsize: [3] });
  // robot dropped: 290
  out = titlebarLayout({ ...base, width: widthFor(290) });
  assert.deepEqual(out, { level: 1, count: 3, ellipsize: [] });
  // layout ellipsized: 60 + 90 + 100 = 250
  out = titlebarLayout({ ...base, width: widthFor(250) });
  assert.deepEqual(out, { level: 1, count: 3, ellipsize: [2] });
  // layout dropped: 150
  out = titlebarLayout({ ...base, width: widthFor(150) });
  assert.deepEqual(out, { level: 1, count: 2, ellipsize: [] });
  // page dropped (it is never ellipsized): Kinetic alone, 60
  out = titlebarLayout({ ...base, width: widthFor(60) });
  assert.deepEqual(out, { level: 1, count: 1, ellipsize: [] });
});

test('titlebarLayout: "Kinetic" no longer fits with labels -> level 2 with the center refit', () => {
  const room2 = (w) => 2 * Math.min(w / 2 - 290 - 16, w / 2 - (138 + 80) - 16);
  const room1 = (w) => 2 * Math.min(w / 2 - 290 - 16, w / 2 - (138 + 190) - 16);
  let w = 600;
  while (!(room1(w) < 60 && room2(w) >= 60)) w++;
  const i = { ...base, width: w };
  const out = titlebarLayout(i);
  assert.equal(out.level, 2);
  assert.ok(out.count >= 1);
  assertCentered(i, out);
});

test('titlebarLayout: nothing fits in the center -> level 3 (count 0); level 3 does not fit -> level 4', () => {
  // 290 + 16 + 80 + 138 = 524 is the level 3 floor.
  let out = titlebarLayout({ ...base, width: 560 });
  assert.deepEqual(out, { level: 3, count: 0, ellipsize: [] });
  out = titlebarLayout({ ...base, width: 520 });
  assert.equal(out.level, 4);
});

test('titlebarLayout: the order is never "center hidden while the actions are labeled"', () => {
  for (let w = 300; w <= 2600; w += 3) {
    for (const actionsW of [[190, 80], [100, 44], [0, 0]]) {
      const i = { ...base, width: w, actionsW };
      const out = titlebarLayout(i);
      if (out.level <= 1) assert.ok(out.count >= 1, `width ${w}: labeled actions with a hidden center`);
      if (out.level === 3) assert.equal(out.count, 0);
      assertCentered(i, out);
    }
  }
});

test('titlebarLayout: asymmetric clusters keep true centering (a wide left cluster limits the center)', () => {
  const i = { ...base, width: 1100, leftW: 480, actionsW: [100, 44], reserve: 0 };
  const out = titlebarLayout(i);
  // W/2 - L - g = 550 - 480 - 16 = 54: only 108 px for a centered center, so "Kinetic" (60) alone.
  assert.deepEqual(out, { level: 1, count: 1, ellipsize: [] });
  assertCentered(i, out);
});

test('titlebarLayout: forceLevel', () => {
  const i = { ...base, width: 1920 };
  assert.deepEqual(titlebarLayout({ ...i, forceLevel: 0 }), { level: 0, count: 4, ellipsize: [] });
  assert.equal(titlebarLayout({ ...i, forceLevel: 2 }).level, 2);
  assert.deepEqual(titlebarLayout({ ...i, forceLevel: 3 }), { level: 3, count: 0, ellipsize: [] });
  const l4 = titlebarLayout({ ...i, forceLevel: 4 });
  assert.equal(l4.level, 4);
  assert.equal(l4.count, 4);
});

test('fitCenter: no segments, and a segment that cannot shrink is dropped at once', () => {
  assert.deepEqual(fitCenter(500, [], []), { count: 0, ellipsize: [] });
  assert.deepEqual(fitCenter(180, [60, 90, 140], [60, 90, 140]), { count: 2, ellipsize: [] });
  assert.deepEqual(fitCenter(50, [60, 90], [60, 90]), { count: 0, ellipsize: [] });
});

// ------------------------------------------------------------------------------------------------ titleText

test('documentTitle: "<page>[ · <layout>] — Kinetic", never with the robot', () => {
  assert.equal(documentTitle('Dashboard', 'Match day'), 'Dashboard · Match day — Kinetic');
  assert.equal(documentTitle('Logs & Recordings'), 'Logs & Recordings — Kinetic');
  assert.equal(documentTitle('Settings', null), 'Settings — Kinetic');
  assert.equal(documentTitle('Dashboard', '   '), 'Dashboard — Kinetic');
  assert.equal(documentTitle(''), APP_NAME);
  assert.ok(!documentTitle('Dashboard', 'Match day').includes('simulator'));
});

test('robotSegment and centerSegments', () => {
  assert.equal(robotSegment({ status: 'connected', source: 'live', name: 'Ranger', sim: false }), 'Ranger');
  assert.equal(robotSegment({ status: 'connected', source: 'live', name: 'Kinetic Simulator', sim: true }), 'Kinetic Simulator (simulator)');
  assert.equal(robotSegment({ status: 'disconnected', source: 'live', name: 'Ranger' }), null);
  assert.equal(robotSegment({ status: 'connecting', source: 'live', name: 'Ranger' }), null);
  assert.equal(robotSegment({ status: 'disconnected', source: 'replay', name: 'Ranger' }), 'Replaying a recording');
  assert.equal(robotSegment({ status: 'connected', source: 'live', name: '' }), 'Robot');
  assert.deepEqual(centerSegments('Dashboard', 'Match day', 'Ranger'), ['Kinetic', 'Dashboard', 'Match day', 'Ranger']);
  assert.deepEqual(centerSegments('Logs & Recordings', null, null), ['Kinetic', 'Logs & Recordings']);
  assert.deepEqual(centerSegments('Help', undefined, 'Ranger'), ['Kinetic', 'Help', 'Ranger']);
});

// ------------------------------------------------------------------------------------------------ mergeMenu

const item = (label, extra = {}) => ({ label, onSelect() {}, ...extra });
const labels = (list) => list.map((e) => (e.kind === 'sep' ? '—' : e.kind === 'title' ? `[${e.label}]` : e.label));

test('mergeMenu: no page items -> the app items only', () => {
  const app = [item('Manage layouts…'), item('Settings…'), { kind: 'sep' }, item('Exit')];
  assert.deepEqual(labels(mergeMenu(app)), ['Manage layouts…', 'Settings…', '—', 'Exit']);
  assert.deepEqual(labels(mergeMenu(app, [], 'Layout "A"')), ['Manage layouts…', 'Settings…', '—', 'Exit']);
});

test('mergeMenu: page items first under their heading, then "Kinetic" and the app items', () => {
  const out = mergeMenu([item('Settings…')], [item('Save'), item('Open…')], 'Layout "Match day" · Saved');
  assert.deepEqual(labels(out), ['[Layout "Match day" · Saved]', 'Save', 'Open…', '—', '[Kinetic]', 'Settings…']);
  // Without a heading the page items have no title line.
  assert.deepEqual(labels(mergeMenu([item('A')], [item('P')])), ['P', '—', '[Kinetic]', 'A']);
});

test('mergeMenu: separator cleanup and titles without items', () => {
  const out = mergeMenu([{ kind: 'sep' }, { kind: 'sep' }, item('A'), { kind: 'sep' }, { kind: 'sep' }, item('B'), { kind: 'sep' }], [{ kind: 'sep' }, item('P'), { kind: 'sep' }], 'Page');
  // "Kinetic" is followed by a separator in the raw list, so it goes with the repeated separators.
  assert.deepEqual(labels(out), ['[Page]', 'P', '—', 'A', '—', 'B']);
  // A title followed by another title is dropped ("Kinetic" then "Text" keeps only "Text").
  const edit = mergeMenu([{ kind: 'title', label: 'Text' }, item('Cut')], [item('Undo')], 'Dashboard');
  assert.deepEqual(labels(edit), ['[Dashboard]', 'Undo', '—', '[Text]', 'Cut']);
  // An empty app list after page items leaves no dangling separator or title.
  assert.deepEqual(labels(mergeMenu([], [item('Undo')], 'Dashboard')), ['[Dashboard]', 'Undo']);
  assert.deepEqual(labels(tidyMenu([{ kind: 'title', label: 'Lonely' }])), []);
});

test('hasEnabledItem', () => {
  assert.equal(hasEnabledItem([]), false);
  assert.equal(hasEnabledItem([{ kind: 'title', label: 'T' }, item('A', { disabled: true })]), false);
  assert.equal(hasEnabledItem([item('A', { disabled: true }), item('B')]), true);
});

// ------------------------------------------------------------------------------------------------ stepUiScale

test('stepUiScale: steps through UI_SCALES, clamps at both ends, and handles values off the list', () => {
  assert.deepEqual([...UI_SCALES], [0.9, 1, 1.1, 1.25, 1.5]);
  assert.equal(stepUiScale(1, 1), 1.1);
  assert.equal(stepUiScale(1.1, 1), 1.25);
  assert.equal(stepUiScale(1.25, 1), 1.5);
  assert.equal(stepUiScale(1.5, 1), 1.5);
  assert.equal(stepUiScale(1, -1), 0.9);
  assert.equal(stepUiScale(0.9, -1), 0.9);
  assert.equal(stepUiScale(1.2, 1), 1.25);
  assert.equal(stepUiScale(1.2, -1), 1.1);
  assert.equal(stepUiScale(3, -1), 1.5);
  assert.equal(stepUiScale(0.5, 1), 0.9);
  assert.equal(stepUiScale(Number.NaN, 1), 1.1);
  // dir 0 snaps an off-list value to the nearest entry.
  assert.equal(stepUiScale(1.2, 0), 1.25);
  assert.equal(stepUiScale(1.04, 0), 1);
  assert.equal(nearestUiScale(Number.POSITIVE_INFINITY), 1);
});

test('uiScale.ts lists the same UI_SCALES as uiScaleMath.ts', () => {
  const src = readFileSync(new URL('../src/lib/uiScale.ts', import.meta.url), 'utf8');
  const m = /export const UI_SCALES = \[([^\]]+)\]/.exec(src);
  assert.ok(m, 'UI_SCALES in uiScale.ts');
  assert.deepEqual(m[1].split(',').map((s) => Number(s.trim())), [...UI_SCALES]);
});

// ------------------------------------------------------------------------------------------------ brand.css copies

/** The declarations of the first block that starts with `selector` in brand.css (comments stripped). */
function cssBlock(css, selectorRe) {
  const m = selectorRe.exec(css);
  assert.ok(m, `block ${selectorRe}`);
  const start = css.indexOf('{', m.index) + 1;
  const end = css.indexOf('\n}', start);
  const out = {};
  for (const d of css.slice(start, end).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  return out;
}

test('brand.css --titlebar-* colors equal TITLEBAR_COLORS, and the default mark is titlebarAccent(Iris Light / Iris)', () => {
  const css = readFileSync(new URL('../src/styles/brand.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const dark = cssBlock(css, /:root,\s*:root\[data-theme='dark'\]\s*\{/);
  const light = cssBlock(css, /:root\[data-theme='light'\]\s*\{/);
  for (const [theme, t] of [['dark', dark], ['light', light]]) {
    const p = TITLEBAR_COLORS[theme];
    assert.equal(t['--titlebar-bg'], p.bg, `${theme} bg`);
    assert.equal(t['--titlebar-text'], p.text, `${theme} text`);
    assert.equal(t['--titlebar-muted'], p.muted, `${theme} muted`);
    assert.equal(t['--titlebar-text-dim'], p.dim, `${theme} dim`);
    assert.equal(t['--titlebar-hover'], p.hover, `${theme} hover`);
    // the rule under the bar: --border-strong in light; in dark the guide's opaque Stone rule (--border-strong is a tint there)
    assert.equal(t['--titlebar-divider'], theme === 'dark' ? '#545350' : t['--border-strong'], `${theme} divider`);
    assert.equal(t['--titlebar-mark'], titlebarAccent(theme === 'dark' ? '#a98cd1' : DEFAULT_ACCENT, theme), `${theme} mark`);
  }
});
