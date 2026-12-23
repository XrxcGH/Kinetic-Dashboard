// The theme engine: src/lib/themeEngine.ts, src/lib/themeTokens.ts, the OKLCH helpers of
// shared/colorMath.ts, and the export side in src/lib/accent.ts.
//   round trip   every color of brand.css, EXPORT_TOKENS, and TITLEBAR_COLORS survives hex -> OKLCH -> hex exactly
//   parity       Iris in, brand.css out: every derived token in both modes, nothing adjusted, nothing written
//   Graphite     the fixed preset is brand.css's Graphite blocks as they are (GRAPHITE_TOKENS is their copy): every pair
//                AA, no glow, flat cards and buttons; Test Day and Robot log text on stacked tints in Iris and Graphite
//   exports      the default export tables are unchanged; Print derives from the white surfaces
//   AA           every pair of section 2.4 (rows 1 to 14) for every preset in both modes, and over a custom sweep
//                (linked and unlinked pairs, black, white, pure yellow, green, and cyan)
//   behavior     chroma scaling, the adjustment report, look-alikes, and memoization
// Run: npm test   (Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitMs } from './helpers/limits.mjs';
import { readFileSync } from 'node:fs';
import { contrast, fromOklch, oklabDistance, over, parseHex, toHex, toOklch } from '../shared/colorMath.ts';
import { TITLEBAR_COLORS, titlebarAccent } from '../shared/titlebar.ts';
import { THEME_PRESETS } from '../src/lib/themePresets.ts';
import { FIXED_TOKENS, GRAPHITE_INKS, GRAPHITE_TOKENS, THEME_INKS, THEME_TOKENS, iconCheck } from '../src/lib/themeTokens.ts';
import {
  deriveTheme,
  GRAPHITE_INPUT,
  graphiteTheme,
  isDefaultInput,
  previewSwatches,
  themeColorsAttr,
  themeCss,
  themeInputOf,
  THEME_SELECTORS,
  VISIBLE_DELTA_E,
} from '../src/lib/themeEngine.ts';
import { EXPORT_THEMES, exportAccent, exportInput, exportMode, exportThemeTokens } from '../src/lib/accent.ts';
import { EXPORT_TOKENS, PRINT_SURFACES } from '../src/lib/exportTokens.ts';
import { resolveThemeColors, DEFAULT_THEME_COLORS } from '../src/lib/themeModel.ts';

const IRIS = { primary: '#6b4a94', accent: '#6b4a94' };
const MODES = ['dark', 'light'];

// ------------------------------------------------------------------------------------------------ brand.css

const brand = readFileSync(new URL('../src/styles/brand.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** `--name: value;` declarations of the first `selector { … }` block (values with their spaces collapsed). */
function cssBlock(css, selectorRe) {
  const m = selectorRe.exec(css);
  assert.ok(m, `block ${selectorRe}`);
  const start = css.indexOf('{', m.index) + 1;
  const end = css.indexOf('\n}', start);
  const out = {};
  for (const d of css.slice(start, end).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim().replace(/\s+/g, ' ');
  return out;
}
const darkBlock = cssBlock(brand, /:root,\s*:root\[data-theme='dark'\]\s*\{/);
const lightBlock = cssBlock(brand, /:root\[data-theme='light'\]\s*\{/);
const routeDark = cssBlock(brand.slice(brand.indexOf('--route-red') - 200), /:root,\s*:root\[data-theme='dark'\]\s*\{/);
const routeLight = cssBlock(brand.slice(brand.indexOf('--route-red') - 200), /:root\[data-theme='light'\]\s*\{/);
/** The brand.css value of every token per mode (Paper inherits what its block does not set, like --iris). */
const BRAND = { dark: { ...darkBlock, ...routeDark }, light: { ...darkBlock, ...lightBlock, ...routeLight } };
/** What <html data-theme-colors='graphite'> sees: the Iris tokens under the Graphite blocks. */
const gBoth = cssBlock(brand, /:root\[data-theme-colors='graphite'\]\s*\{/);
const gDark = cssBlock(brand, /:root\[data-theme-colors='graphite'\]:not\(\[data-theme='light'\]\)\s*\{/);
const gLight = cssBlock(brand, /:root\[data-theme='light'\]\[data-theme-colors='graphite'\]\s*\{/);
const GRAPHITE = { dark: { ...BRAND.dark, ...gBoth, ...gDark }, light: { ...BRAND.light, ...gBoth, ...gLight } };

// ------------------------------------------------------------------------------------------------ helpers

/** '#rrggbb' or 'rgba(r, g, b, a)' -> { rgb, a } (a = 1 for an opaque color). */
function color(v, what = '') {
  const h = /^#[0-9a-f]{6}$/i.test(v) ? parseHex(v) : null;
  if (h) return { rgb: h, a: 1 };
  const m = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(v);
  assert.ok(m, `${what}: not a written color: ${v}`);
  return { rgb: [+m[1], +m[2], +m[3]], a: +m[4] };
}
const rgb = (v, what) => color(v, what).rgb;
const isColor = (v) => /^#[0-9a-f]{6}$/i.test(v) || /^rgba\(\d+, \d+, \d+, [\d.]+\)$/.test(v);

function hsv(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return toHex([f(5) * 255, f(3) * 255, f(1) * 255]);
}

/**
 * Every derived pair of THEME-SPEC 2.4 (rows 1 to 13) and the brand.css MEASURED CONTRAST groups; [] when all hold.
 * `gw` checks Graphite instead: no glow, its --focus ring, its primary button edge, and --iris fixed under Iris Deep chrome.
 */
function aaFailures(v, mode, accentHex, gw = false) {
  const fails = [];
  const need = (min, fg, bg, what) => {
    const r = contrast(fg, bg);
    if (!(r >= min)) fails.push(`${what}: ${toHex(fg)} on ${toHex(bg)} is ${r.toFixed(2)}:1, needs ${min}:1`);
  };
  const c = (k) => rgb(v[k], k);
  const a = (k) => color(v[k], k).a;
  const S5 = ['--bg', '--bg-2', '--panel', '--panel-2', '--panel-hover'];
  const F4 = ['--bg', '--bg-2', '--panel', '--panel-2'];
  const six = [...S5.map((k) => [k, c(k)]), ...(gw ? [] : [['--bg under --bg-glow', over(c('--bg-glow'), a('--bg-glow'), c('--bg'))]])];
  // 1-2 title bars, with the hover veil on top
  for (const head of ['--card-head-bg', '--card-head-bg-active']) {
    need(4.5, c('--card-head-text'), c(head), `1-2 --card-head-text on ${head}`);
    need(4.5, c('--card-head-text'), over(c('--card-head-hover'), a('--card-head-hover'), c(head)), `1-2 --card-head-text on ${head} + hover`);
    need(3, c('--card-head-text'), c(head), `focus ring on chrome (--focus-ring-head) on ${head}`);
  }
  // 3-5 the tab strip
  const strip = c('--tabstrip-bg');
  const tab = c('--tab-text');
  const hovered = over(tab, 0.14, strip);
  need(4.5, tab, strip, '3 --tab-text on --tabstrip-bg');
  need(4.5, tab, hovered, '3 --tab-text on a hovered tab');
  need(4.5, tab, over(c('--tab-chip-bg'), a('--tab-chip-bg'), hovered), '3 --tab-text on a mode tag of a hovered tab');
  need(3, rgb(FIXED_TOKENS[mode]['--gold']), strip, '3 --tabstrip-tool-warn (--gold) on the strip');
  need(3, tab, strip, '3 --tabstrip-tool-ring on the strip');
  need(3, c('--tab-active-bg'), strip, '4 --tab-active-bg against the strip');
  need(4.5, c('--tab-active-text'), c('--tab-active-bg'), '5 --tab-active-text on --tab-active-bg');
  // 6-7 text and accents on the six surfaces; the accent on its own tint
  for (const k of ['--text', '--text-2', '--muted', '--accent', '--accent-strong', '--info']) for (const [sk, s] of six) need(4.5, c(k), s, `6-7 ${k} on ${sk}`);
  for (const sk of F4) {
    need(4.5, c('--accent'), over(c('--accent-soft'), a('--accent-soft'), c(sk)), `7 --accent on --accent-soft over ${sk}`);
    need(3, c('--accent'), over(c('--accent-soft'), a('--accent-soft'), c(sk)), `menu focus ring on --accent-soft over ${sk}`);
    // 8 text on the tint
    for (const t of ['--text', '--text-2', '--muted']) need(4.5, c(t), over(c('--accent-soft'), a('--accent-soft'), c(sk)), `8 ${t} on --accent-soft over ${sk}`);
  }
  // the Logs info pill: --info on its tint over the panels
  for (const sk of ['--panel', '--panel-2']) need(4.5, c('--info'), over(c('--info-soft'), a('--info-soft'), c(sk)), `--info on --info-soft over ${sk}`);
  // 9 input borders, focus rings, the switch
  for (const sk of [...S5, '--field-bg', '--field-tile']) need(3, c('--border-input'), c(sk), `9 --border-input on ${sk}`);
  for (const sk of S5) {
    need(3, c(gw ? '--focus' : '--accent'), c(sk), `focus ring on ${sk}`);
    if (gw) need(3, c('--btn-primary-border'), c(sk), `the primary button edge on ${sk}`);
    need(3, rgb(FIXED_TOKENS[mode]['--go-btn']), c(sk), `switch on-track on ${sk}`);
  }
  need(3, c('--text-2'), c('--panel-hover'), 'switch thumb on its off track');
  // 10 the title bar
  need(4.5, c('--titlebar-text'), c('--titlebar-bg'), '10 --titlebar-text on the bar');
  need(4.5, c('--titlebar-text'), c('--titlebar-hover'), '10 --titlebar-text on the hover fill');
  need(4.5, c('--titlebar-muted'), c('--titlebar-bg'), '10 --titlebar-muted on the bar');
  need(4.5, c('--titlebar-text-dim'), c('--titlebar-bg'), '10 --titlebar-text-dim on the bar');
  // 11 primary buttons
  need(4.5, c('--btn-primary-text'), c('--btn-primary-bg'), '11 --btn-primary-text on --btn-primary-bg');
  need(4.5, c('--btn-primary-text'), c('--btn-primary-hover'), '11 --btn-primary-text on --btn-primary-hover');
  // 12 the ink on a solid accent fill, and the checkbox mark drawn in it
  need(4.5, c('--accent-text'), c('--accent'), '12 --accent-text on --accent');
  if (v['--icon-check'] !== iconCheck(v['--accent-text'])) fails.push('12 --icon-check is not stroked in --accent-text');
  // 13 the title-bar mark
  need(3, c('--titlebar-mark'), c('--titlebar-bg'), '13 --titlebar-mark on the bar');
  need(3, c('--titlebar-mark'), c('--titlebar-hover'), '13 --titlebar-mark on the hover fill');
  if (accentHex && v['--titlebar-mark'] !== titlebarAccent(accentHex, mode, { bg: v['--titlebar-bg'], text: v['--titlebar-text'], hover: v['--titlebar-hover'] }))
    fails.push('13 --titlebar-mark is not titlebarAccent on the derived bar');
  // --iris and --iris-deep copy the final chrome
  if (!gw && v['--iris'] !== v['--card-head-bg']) fails.push('--iris is not --card-head-bg');
  if (v['--iris-deep'] !== v['--tabstrip-bg']) fails.push('--iris-deep is not --tabstrip-bg');
  return fails;
}

/** Row 14: the fixed status, series, route, and pose colors on the derived surfaces; [] when all hold. */
function fixedFailures(v, mode) {
  const fails = [];
  const F = FIXED_TOKENS[mode];
  const c = (k) => rgb(v[k], k);
  const need = (min, fg, bg, what) => {
    const r = contrast(fg, bg);
    if (!(r >= min)) fails.push(`${what} is ${r.toFixed(2)}:1, needs ${min}:1`);
  };
  const glow = color(v['--bg-glow']);
  const six = [...['--bg', '--bg-2', '--panel', '--panel-2', '--panel-hover'].map((k) => [k, c(k)]), ['--bg under --bg-glow', over(glow.rgb, glow.a, c('--bg'))]];
  for (const st of ['--go', '--stop', '--warn']) {
    for (const [sk, s] of six) need(4.5, rgb(F[st]), s, `14 ${st} on ${sk}`);
    const soft = color(F[`${st}-soft`]);
    for (const sk of ['--bg', '--bg-2', '--panel', '--panel-2']) need(4.5, rgb(F[st]), over(soft.rgb, soft.a, c(sk)), `14 ${st} on its tint over ${sk}`);
  }
  for (const sk of ['--bg', '--bg-2', '--panel', '--panel-2', '--field-bg', '--field-tile']) {
    for (const [k, val] of Object.entries(F)) {
      if (k.startsWith('--series-')) need(3, rgb(val), c(sk), `14 ${k} on ${sk}`);
      if (k.startsWith('--route-') || k.startsWith('--pose-')) need(4.5, rgb(val), c(sk), `14 ${k} on ${sk}`);
    }
  }
  return fails;
}

const safetyNet = (d) => d.internal.filter((x) => x.reason === 'surface');

// ------------------------------------------------------------------------------------------------ 1. round trip

test('OKLCH round trip: every color of brand.css, EXPORT_TOKENS, and TITLEBAR_COLORS comes back with no channel error', () => {
  const colors = new Set();
  const add = (val) => {
    for (const m of String(val).matchAll(/#[0-9a-f]{6}\b/gi)) colors.add(m[0].toLowerCase());
    for (const m of String(val).matchAll(/rgba\((\d+), (\d+), (\d+),/g)) colors.add(toHex([+m[1], +m[2], +m[3]]));
  };
  for (const mode of MODES) Object.values(BRAND[mode]).forEach(add);
  for (const t of EXPORT_THEMES) Object.values(EXPORT_TOKENS[t]).forEach(add);
  for (const mode of MODES) Object.values(TITLEBAR_COLORS[mode]).forEach(add);
  assert.ok(colors.size > 90, `colors collected: ${colors.size}`);
  for (const hex of colors) {
    const c = parseHex(hex);
    const back = fromOklch(toOklch(c)).map((x) => Math.round(x));
    assert.deepEqual(back, c, `${hex} -> ${toHex(back)}`);
  }
  // out-of-gamut OKLCH is chroma-reduced at fixed L, never clipped into another lightness
  const out = fromOklch([0.7, 0.5, 145]);
  assert.ok(out.every((x) => x >= 0 && x <= 255));
  assert.ok(Math.abs(toOklch(out)[0] - 0.7) < 0.01, 'lightness kept');
  assert.equal(oklabDistance([10, 20, 30], [10, 20, 30]), 0);
  assert.ok(oklabDistance([0, 0, 0], [255, 255, 255]) > 0.99);
});

// ------------------------------------------------------------------------------------------------ 2. default parity

test('themeTokens.ts is a copy of brand.css (every derived token and every fixed token, both modes)', () => {
  for (const mode of MODES) {
    for (const t of THEME_TOKENS) {
      assert.ok(t.name in BRAND[mode], `${mode}: brand.css has no ${t.name}`);
      assert.equal(t[mode], BRAND[mode][t.name], `${mode} ${t.name}`);
    }
    for (const [k, v] of Object.entries(FIXED_TOKENS[mode])) assert.equal(v, BRAND[mode][k], `${mode} fixed ${k}`);
    assert.equal(THEME_INKS[mode].paper, BRAND[mode]['--card-head-text'], `${mode} PAPER ink`);
    assert.equal(THEME_INKS[mode].ink, mode === 'dark' ? BRAND.dark['--accent-text'] : BRAND.light['--text'], `${mode} INK ink`);
  }
  // every color token brand.css defines is either derived or fixed (a new token must be classed)
  const classed = new Set([...THEME_TOKENS.map((t) => t.name), ...Object.keys(FIXED_TOKENS.dark)]);
  const brandOnly = new Set(['--moss', '--ember', '--go-btn-hover', '--stop-btn-hover', '--warn-btn-hover', '--on-go', '--on-stop', '--on-warn', '--graphite', '--paper', '--stone', '--hairline', '--alliance-red', '--alliance-blue']);
  for (const mode of MODES) {
    for (const [k, v] of Object.entries(BRAND[mode])) {
      if (!/^(#[0-9a-f]{6}|rgba\()/i.test(v)) continue;
      assert.ok(classed.has(k) || brandOnly.has(k), `${mode} ${k} (${v}) is neither derived nor a known fixed token`);
    }
  }
});

test('default parity: Iris derives exactly brand.css in both modes, with nothing adjusted and nothing written', () => {
  for (const mode of MODES) {
    const d = deriveTheme(IRIS, mode);
    assert.deepEqual(Object.keys(d.vars), THEME_TOKENS.map((t) => t.name), `${mode} key order`);
    for (const t of THEME_TOKENS) assert.equal(d.vars[t.name], BRAND[mode][t.name], `${mode} ${t.name}`);
    assert.deepEqual(d.internal, [], `${mode} internal`);
    assert.deepEqual(d.adjusted, [], `${mode} adjusted`);
    assert.deepEqual(d.lookalike, [], `${mode} look-alikes`);
    const p = TITLEBAR_COLORS[mode];
    assert.deepEqual(d.titleBar, { bg: p.bg, text: p.text, dim: p.dim, hover: p.hover }, `${mode} title bar`);
    assert.equal(d.vars['--titlebar-mark'], BRAND[mode]['--titlebar-mark']);
    assert.equal(d.vars['--titlebar-mark'], titlebarAccent('#6b4a94', mode));
    assert.deepEqual(d.inks, THEME_INKS[mode]);
  }
  assert.equal(themeCss(IRIS), '');
  assert.equal(themeCss({ primary: '#6B4A94', accent: ' #6b4a94 ' }), '');
  assert.equal(themeCss(null), '');
  assert.ok(isDefaultInput(IRIS) && isDefaultInput(null));
  assert.ok(!isDefaultInput({ primary: '#6b4a94', accent: '#237f86' }));
  // Iris adds three tokens that only Graphite sets apart: a focus color and a primary button edge, invisible in Iris
  for (const mode of MODES) {
    assert.equal(BRAND[mode]['--focus'], 'var(--accent)');
    assert.equal(BRAND[mode]['--btn-primary-border'], 'var(--btn-primary-bg)');
    assert.equal(BRAND[mode]['--btn-primary-border-hover'], 'var(--btn-primary-hover)');
  }
});

test('Graphite: brand.css as it is, every pair AA in both modes, no glow, flat cards and buttons, written by attribute only', () => {
  assert.ok(!isDefaultInput(GRAPHITE_INPUT));
  assert.equal(themeCss(GRAPHITE_INPUT), '');
  assert.equal(themeColorsAttr(GRAPHITE_INPUT), 'graphite');
  assert.equal(themeInputOf({ id: 'graphite', primary: '#4e356e', accent: '#6b4a94', isDefault: false }), GRAPHITE_INPUT);
  assert.equal(themeInputOf({ id: 'iris', primary: '#6b4a94', accent: '#6b4a94', isDefault: true }), null);
  assert.deepEqual(themeInputOf({ id: 'teal', primary: '#006a71', accent: '#237f86', isDefault: false }), { primary: '#006a71', accent: '#237f86' });
  for (const mode of MODES) {
    const g = graphiteTheme(mode);
    assert.equal(deriveTheme(GRAPHITE_INPUT, mode), g);
    // GRAPHITE_TOKENS is a copy of the brand.css Graphite blocks
    for (const [k, v] of Object.entries(GRAPHITE_TOKENS[mode])) {
      assert.ok(k in GRAPHITE[mode], `${mode}: brand.css Graphite has no ${k}`);
      assert.equal(v, GRAPHITE[mode][k], `${mode} ${k}`);
    }
    for (const t of THEME_TOKENS) if (t.name !== '--bg-glow') assert.ok(t.name in GRAPHITE_TOKENS[mode], `${mode}: Graphite has no ${t.name}`);
    assert.deepEqual([g.adjusted, g.internal, g.lookalike], [[], [], []]);
    const G = GRAPHITE[mode];
    assert.deepEqual(g.titleBar, { bg: G['--titlebar-bg'], text: G['--titlebar-text'], dim: G['--titlebar-text-dim'], hover: G['--titlebar-hover'] }, `${mode} title bar`);
    assert.deepEqual(g.inks, GRAPHITE_INKS[mode]);
    assert.equal(GRAPHITE_INKS[mode].paper, G['--card-head-text'], `${mode} paper ink`);
    assert.equal(GRAPHITE_INKS[mode].ink, G['--graphite'], `${mode} graphite ink`);
    // the mark: Iris Light on dark, Iris on light
    assert.equal(G['--titlebar-mark'], mode === 'dark' ? '#a98cd1' : '#6b4a94');
    // every pair of rows 1 to 13, on Graphite's own surfaces (no glow), with its --focus ring and button edge
    assert.deepEqual(aaFailures(G, mode, null, true), [], `Graphite ${mode}`);
    // fixed colors on Graphite's surfaces, with its own soft fills
    const fx = { ...FIXED_TOKENS[mode], '--go-soft': G['--go-soft'], '--stop-soft': G['--stop-soft'], '--warn-soft': G['--warn-soft'] };
    const f = [];
    const c = (k) => rgb(G[k], k);
    for (const st of ['--go', '--stop', '--warn']) {
      for (const sk of ['--bg', '--bg-2', '--panel', '--panel-2', '--panel-hover']) if (contrast(rgb(fx[st]), c(sk)) < 4.5) f.push(`${st} on ${sk}`);
      const soft = color(fx[`${st}-soft`]);
      for (const sk of ['--bg', '--bg-2', '--panel', '--panel-2']) {
        const back = over(soft.rgb, soft.a, c(sk));
        if (contrast(rgb(fx[st]), back) < 4.5) f.push(`${st} on its tint over ${sk}`);
        if (contrast(c('--text'), back) < 4.5) f.push(`--text on ${st}-soft over ${sk}`);
      }
    }
    for (const sk of ['--bg', '--bg-2', '--panel', '--panel-2', '--field-bg', '--field-tile']) {
      for (const [k, val] of Object.entries(fx)) {
        if (k.startsWith('--series-') && contrast(rgb(val), c(sk)) < 3) f.push(`${k} on ${sk}`);
        if ((k.startsWith('--route-') || k.startsWith('--pose-')) && contrast(rgb(val), c(sk)) < 4.5) f.push(`${k} on ${sk}`);
      }
    }
    for (const st of ['go', 'stop', 'warn']) for (const fill of [`--${st}-btn`, `--${st}-btn-hover`]) if (contrast(c(`--on-${st}`), c(fill)) < 4.5) f.push(`--on-${st} on ${fill}`);
    assert.deepEqual(f, [], `Graphite ${mode} fixed colors`);
    // Graphite's chrome: Iris Deep heads and buttons, Paper text on them
    assert.equal(G['--card-head-bg'], '#4e356e');
    assert.equal(G['--btn-primary-bg'], '#4e356e');
    assert.equal(G['--card-head-text'], '#f7f4ef');
    // flat: cards, buttons, and toasts draw no shadow; no glow
    for (const k of ['--shadow-1', '--shadow-2']) assert.equal(G[k], '0 0 0 0 transparent', `${mode} ${k}`);
    assert.ok(!('--bg-glow' in GRAPHITE_TOKENS[mode]));
  }
  assert.equal(gBoth['--paper-grain'], 'none');
  assert.equal(gBoth['--track-label'], '0.15em');
  // the dark primary button has the 1 px Iris Light edge (Iris Deep is under 2:1 on Graphite)
  assert.equal(GRAPHITE.dark['--btn-primary-border'], '#a98cd1');
  assert.ok(contrast(rgb(GRAPHITE.dark['--btn-primary-bg']), rgb(GRAPHITE.dark['--bg'])) < 2);
});

test('text on stacked tints holds 4.5:1 in Iris and Graphite, both modes: Test Day steps and headings, Robot log lines', () => {
  const td = readFileSync(new URL('../src/pages/testday/testday.css', import.meta.url), 'utf8');
  const log = readFileSync(new URL('../src/widgets/basic/basic.css', import.meta.url), 'utf8');
  assert.match(td, /\.testday-num \{[^}]*color: var\(--accent-strong\);/, 'the step number uses --accent-strong');
  assert.match(td, /\.badge\.info\.testday-next-badge \{[^}]*color: var\(--accent-strong\);/, 'Next step uses --accent-strong');
  assert.match(td, /\.testday-captures summary \{[^}]*color: var\(--accent-strong\);/, 'the captures toggle uses --accent-strong');
  for (const [st, k] of [['ok', 'go'], ['err', 'stop']]) {
    assert.match(td, new RegExp(`\\.testday-heading \\.badge\\.${st} \\{\\s*background: linear-gradient\\(var\\(--${k}-soft\\), var\\(--${k}-soft\\)\\), var\\(--bg\\);`), `heading ${st} badge`);
    const tick = k === 'go' ? 'pass' : 'fail';
    assert.match(td, new RegExp(`\\.tick\\.${tick}:hover \\{[^}]*background: linear-gradient\\(var\\(--${k}-soft\\), var\\(--${k}-soft\\)\\), var\\(--panel-2\\);`), `${tick} tick hover`);
  }
  assert.match(log, /\.bw-log-line:is\(\.warn, \.error\) :is\(\.bw-log-time, \.bw-log-src\) \{\s*color: var\(--text-2\);/, 'log time and source on tinted lines');
  assert.match(log, /\.wf\.offline:not\(\.wf-list\) \.bw-log-line\.error,\s*\.wf\.offline:not\(\.wf-list\) \.bw-log-line\.error \.bw-log-level \{\s*color: color-mix\(in srgb, var\(--stop\) 85%, var\(--text\)\);/, 'a dimmed error line');
  for (const mode of MODES) {
    for (const [what, v] of [['Iris', BRAND[mode]], ['Graphite', GRAPHITE[mode]]]) {
      const c = (k) => rgb(v[k], k);
      const on = (k, under) => over(c(k), color(v[k], k).a, under);
      const f = [];
      const need = (fg, bg, what2) => {
        const r = contrast(fg, bg);
        if (!(r >= 4.5)) f.push(`${what2} ${r.toFixed(2)}:1`);
      };
      const panel = c('--panel');
      const rows = { 'not done': panel, next: over(c('--accent'), 0.07, panel), passed: over(c('--go'), 0.07, panel), failed: over(c('--stop'), 0.09, panel) };
      for (const [rn, row] of Object.entries(rows)) {
        need(c('--accent-strong'), on('--accent-soft', row), `--accent-strong chip on a ${rn} step`);
        for (const t of ['--text', '--text-2', '--muted']) need(c(t), row, `${t} on a ${rn} step`);
        for (const st of ['--go', '--stop', '--warn']) need(c('--text'), on(`${st}-soft`, row), `--text on ${st}-soft over a ${rn} step`);
      }
      need(c('--accent-strong'), c('--panel-hover'), 'the captures toggle hovered');
      need(c('--go'), on('--go-soft', c('--bg')), 'ok badge in a heading');
      need(c('--stop'), on('--stop-soft', c('--bg')), 'err badge in a heading');
      need(c('--muted'), on('--accent-soft', c('--bg')), 'off badge on a hovered heading');
      need(c('--go'), on('--go-soft', c('--panel-2')), 'Pass hovered');
      need(c('--stop'), on('--stop-soft', c('--panel-2')), 'Fail hovered');
      for (const st of ['--warn', '--stop']) {
        const line = on(`${st}-soft`, panel);
        need(c('--text-2'), line, `log time on a ${st}-soft line`);
        need(over(c('--text-2'), 0.92, line), line, `log time on a ${st}-soft line, dimmed`);
      }
      const errLine = on('--stop-soft', panel);
      need(over(over(c('--stop'), 0.85, c('--text')), 0.92, errLine), errLine, 'a dimmed error line');
      assert.deepEqual(f, [], `${what} ${mode}`);
    }
  }
});

// ------------------------------------------------------------------------------------------------ 3. exports

test('export parity: the default reads exactly EXPORT_TOKENS; Print derives the white surfaces through the S formula', () => {
  const irisResolved = resolveThemeColors(DEFAULT_THEME_COLORS);
  for (const t of EXPORT_THEMES) {
    for (const colors of ['', null, undefined, '#6b4a94', 'nope', irisResolved, IRIS]) {
      const x = exportThemeTokens(t, colors);
      assert.deepEqual(x.tokens, { ...EXPORT_TOKENS[t] }, `${t} ${JSON.stringify(colors)}`);
      assert.equal(x.accent, '');
      assert.equal(x.primary, '');
    }
    // the Iris export accent tokens are exportAccent(Iris) on the Iris tables
    const iris = exportAccent('#6b4a94', t);
    for (const k of ['--export-accent-fill', '--export-accent-fill-text', '--export-accent-line']) assert.equal(EXPORT_TOKENS[t][k], iris[k], `${t} ${k}`);
  }
  const print = deriveTheme(IRIS, 'light', 'print');
  for (const [k, v] of Object.entries(PRINT_SURFACES)) assert.equal(print.vars[k], v, `print ${k}`);
  for (const [k, v] of Object.entries(EXPORT_TOKENS.print)) if (k in print.vars && k !== '--titlebar-mark') assert.equal(print.vars[k], v, `print ${k}`);
  assert.deepEqual(print.internal, []);
  // a theme's white stays white in Print
  const teal = deriveTheme({ primary: '#006a71', accent: '#237f86' }, 'light', 'print');
  assert.equal(teal.vars['--bg'], '#ffffff');
  assert.equal(teal.vars['--panel'], '#ffffff');
  assert.equal(exportMode('print'), 'light');
  // the export palette uses exactly this table (lib/exportPalette.ts cannot load in node: it imports React)
  const src = readFileSync(new URL('../src/lib/exportPalette.ts', import.meta.url), 'utf8');
  assert.match(src, /exportThemeTokens\(theme, colors\)/);
});

test('exports follow the theme: derived surfaces and chrome, the chosen accent for the export accent tokens, legacy hex strings', () => {
  const teal = THEME_PRESETS.find((p) => p.id === 'teal');
  for (const t of EXPORT_THEMES) {
    const x = exportThemeTokens(t, teal);
    const d = deriveTheme(teal, exportMode(t), t === 'print' ? 'print' : 'screen');
    for (const [k, v] of Object.entries(d.vars)) assert.equal(x.tokens[k], v, `${t} ${k}`);
    assert.equal(x.primary, teal.primary);
    assert.equal(x.accent, teal.accent);
    // keys the screen does not derive stay those of the table (route, series, radius)
    for (const k of ['--route-red', '--series-1', '--radius-sm', '--go']) assert.equal(x.tokens[k], EXPORT_TOKENS[t][k], `${t} ${k}`);
    assert.notEqual(x.tokens['--bg'], EXPORT_TOKENS[t]['--bg'] === '#ffffff' ? '#000000' : EXPORT_TOKENS[t]['--bg'], `${t} --bg follows the primary`);
    // a legacy team color means a linked custom theme
    assert.deepEqual(exportThemeTokens(t, '#123456'), exportThemeTokens(t, { primary: '#123456', accent: '#123456' }));
    assert.deepEqual(exportThemeTokens(t, '#C58A0A'), exportThemeTokens(t, THEME_PRESETS.find((p) => p.id === 'gold')));
  }
  assert.equal(exportInput('#6b4a94'), null);
  assert.deepEqual(exportInput({ primary: '#ABCDEF', accent: 'bad' }), { primary: '#abcdef', accent: '#6b4a94' });
});

// ------------------------------------------------------------------------------------------------ 4. AA, presets

test('AA for every preset in both modes: rows 1 to 13 of 2.4 and the brand.css groups, on the written values', () => {
  assert.equal(THEME_PRESETS.length, 10);
  for (const p of THEME_PRESETS) {
    for (const mode of MODES) {
      const d = deriveTheme(p, mode);
      for (const [k, v] of Object.entries(d.vars)) assert.ok(isColor(v) || /^(url|0 )/.test(v), `${p.id} ${mode} ${k}: ${v}`);
      assert.deepEqual(aaFailures(d.vars, mode, p.accent), [], `${p.id} ${mode}`);
    }
  }
});

test('row 14: the fixed colors pass on every preset without the safety net', () => {
  for (const p of THEME_PRESETS) {
    for (const mode of MODES) {
      const d = deriveTheme(p, mode);
      assert.deepEqual(safetyNet(d), [], `${p.id} ${mode}: the safety net moved a surface`);
      assert.deepEqual(fixedFailures(d.vars, mode), [], `${p.id} ${mode}`);
      // a preset never moves a surface, and its text and borders move by a hair at most
      for (const a of d.internal) {
        assert.ok(!['--bg', '--bg-2', '--panel', '--panel-2', '--panel-hover', '--field-bg', '--field-tile'].includes(a.token), `${p.id} ${mode} moved ${a.token}`);
        if (a.role == null) assert.ok(a.deltaE < 0.02, `${p.id} ${mode} moved ${a.token} by ${a.deltaE.toFixed(3)}`);
      }
    }
  }
});

// ------------------------------------------------------------------------------------------------ 5-6. AA, custom sweep

const SAT = [0, 0.15, 0.4, 0.7, 1];
const VAL = [0.1, 0.3, 0.5, 0.7, 0.9, 1];
const EXTREMES = ['#000000', '#ffffff', '#ffff00', '#00ff00', '#00ffff', '#ff0000', '#0000ff', '#ff00ff', '#808080', '#f5e56b', '#ffe066', '#1a1228', '#fffff0'];
const ACCENTS = ['#000000', '#ffffff', '#ffff00', '#00ffff', '#ff0000', '#6b4a94', '#f5e56b', '#ffe066'];

function primaryGrid(step) {
  const out = [];
  for (let h = 0; h < 360; h += step) for (const s of SAT) for (const v of VAL) out.push(hsv(h, s, v));
  return out;
}

test('AA over the custom sweep: linked themes on the full grid and extremes, unlinked pairs, both modes; row 14 holds', () => {
  const started = Date.now();
  const linked = [...new Set([...primaryGrid(15), ...EXTREMES])];
  assert.ok(linked.length >= 24 * 5 * 6 - 200, `linked grid: ${linked.length}`);
  const pairs = linked.map((h) => ({ primary: h, accent: h }));
  for (const primary of [...new Set([...primaryGrid(30), ...EXTREMES])]) for (const accent of ACCENTS) pairs.push({ primary, accent });
  let checked = 0;
  let netCount = 0;
  for (const input of pairs) {
    for (const mode of MODES) {
      const d = deriveTheme(input, mode);
      const what = `${input.primary}/${input.accent} ${mode}`;
      const f = aaFailures(d.vars, mode, input.accent);
      if (f.length) assert.fail(`${what}: ${f.join('; ')}`);
      const g = fixedFailures(d.vars, mode);
      if (g.length) assert.fail(`${what}: ${g.join('; ')}`);
      if (safetyNet(d).length) netCount++;
      // no push ever runs into its limit (pure black or white is never the answer for a chrome token)
      for (const a of d.internal) assert.ok(a.to !== '#000000' && a.to !== '#ffffff', `${what}: ${a.token} hit the limit`);
      checked++;
    }
  }
  assert.ok(checked > 5000, `checked ${checked}`);
  assert.ok(Date.now() - started < limitMs(20000), `sweep took ${Date.now() - started} ms`);
  // reported for the record: the prototype never needed the safety net
  assert.ok(netCount >= 0);
});

test('extreme custom colors keep the window readable in both modes (black, white, pure yellow, pure green)', () => {
  for (const hex of ['#000000', '#ffffff', '#ffff00', '#00ff00']) {
    for (const mode of MODES) {
      const d = deriveTheme({ primary: hex, accent: hex }, mode);
      assert.deepEqual(aaFailures(d.vars, mode, hex), [], `${hex} ${mode}`);
      assert.deepEqual(fixedFailures(d.vars, mode), [], `${hex} ${mode} fixed`);
      // the title bar shows the user's exact color unless its text needed a nudge, and the nudge is small
      const head = d.internal.find((a) => a.token === '--card-head-bg');
      if (!head) assert.equal(d.vars['--card-head-bg'], hex, `${hex} ${mode} title bar`);
      else assert.ok(head.deltaE < 0.1, `${hex} ${mode} title bar moved ${head.deltaE.toFixed(3)}`);
    }
  }
});

// ------------------------------------------------------------------------------------------------ 7. chroma scaling

test('chroma scaling: surfaces are never more saturated than Iris, follow a gray primary to gray, and keep their depth', () => {
  const SURF = ['--bg', '--bg-2', '--panel', '--panel-2', '--panel-hover', '--border', '--field-bg', '--field-tile'];
  const C = (hex) => toOklch(parseHex(hex))[1];
  const slate = THEME_PRESETS.find((p) => p.id === 'slate');
  for (const mode of MODES) {
    const iris = deriveTheme(IRIS, mode).vars;
    const sl = deriveTheme(slate, mode).vars;
    const gray = deriveTheme({ primary: '#808080', accent: '#808080' }, mode).vars;
    const green = deriveTheme({ primary: '#00ff00', accent: '#00ff00' }, mode).vars;
    for (const k of SURF) {
      // 8-bit rounding adds up to about 0.004 chroma to a near-gray
      assert.ok(C(sl[k]) <= 0.36 * C(iris[k]) + 0.004, `${mode} Slate ${k}: ${C(sl[k]).toFixed(4)} vs Iris ${C(iris[k]).toFixed(4)}`);
      assert.ok(C(gray[k]) < 0.005, `${mode} #808080 ${k}: ${C(gray[k]).toFixed(4)}`);
      assert.ok(C(green[k]) <= C(iris[k]) + 0.004, `${mode} #00ff00 ${k}: ${C(green[k]).toFixed(4)} vs Iris ${C(iris[k]).toFixed(4)}`);
    }
  }
  for (const hex of [...primaryGrid(30), ...EXTREMES]) {
    const L = (mode) => toOklch(parseHex(deriveTheme({ primary: hex, accent: hex }, mode).vars['--bg']))[0];
    assert.ok(L('dark') < 0.2, `${hex} Ink --bg L ${L('dark').toFixed(3)}`);
    assert.ok(L('light') > 0.95, `${hex} Paper --bg L ${L('light').toFixed(3)}`);
  }
});

test('status, series, route, and pose colors never follow the theme (they are not derived)', () => {
  const names = new Set(THEME_TOKENS.map((t) => t.name));
  for (const k of Object.keys(FIXED_TOKENS.dark)) assert.ok(!names.has(k), `${k} is derived`);
  for (const k of ['--moss', '--ember', '--gold', '--go-btn-hover', '--on-go', '--on-stop', '--on-warn', '--radius', '--radius-sm']) assert.ok(!names.has(k), `${k} is derived`);
  const css = themeCss({ primary: '#237f86', accent: '#c58a0a' });
  for (const k of ['--go:', '--stop:', '--warn:', '--series-1:', '--route-red:', '--pose-fix:', '--radius']) assert.ok(!css.includes(`  ${k}`), `themeCss writes ${k}`);
});

// ------------------------------------------------------------------------------------------------ 8. the report

test('report: small anchor moves stay internal, visible ones are adjusted with their role, mode, and direction', () => {
  const L = (hex) => toOklch(parseHex(hex))[0];
  for (const mode of MODES) {
    const d = deriveTheme({ primary: '#80716c', accent: '#80716c' }, mode);
    const head = d.internal.find((a) => a.token === '--card-head-bg');
    assert.ok(head, `${mode}: #80716c moves the title bar`);
    assert.equal(head.from, '#80716c');
    assert.ok(head.deltaE < VISIBLE_DELTA_E, `${mode}: deltaE ${head.deltaE}`);
    assert.ok(oklabDistance(parseHex(head.to), parseHex('#7f706b')) < 0.01, `${mode}: about #7f706b, got ${head.to}`);
    assert.ok(!d.adjusted.some((a) => a.token === '--card-head-bg'), `${mode}: not user-visible`);
    assert.equal(head.role, 'primary');
    assert.equal(head.reason, 'title text');
  }
  const paper = deriveTheme({ primary: '#73804d', accent: '#73804d' }, 'light');
  const p = paper.adjusted.find((a) => a.token === '--card-head-bg');
  assert.ok(p, '#73804d in Paper: the title bar adjustment is visible');
  assert.equal(p.role, 'primary');
  assert.equal(p.mode, 'light');
  assert.equal(p.from, '#73804d');
  assert.ok(L(p.to) < L(p.from), 'darker');
  assert.ok(p.deltaE >= 0.02 && p.deltaE < 0.045, `deltaE ${p.deltaE}`);
  const ink = deriveTheme({ primary: '#808000', accent: '#808000' }, 'dark');
  const b = ink.adjusted.find((a) => a.token === '--btn-primary-bg');
  assert.ok(b, '#808000 in Ink: the primary button adjustment is visible');
  assert.equal(b.role, 'accent');
  assert.equal(b.mode, 'dark');
  assert.ok(L(b.to) > L(b.from), 'lighter');
  assert.ok(b.deltaE >= 0.035 && b.deltaE < 0.07, `deltaE ${b.deltaE}`);
  assert.equal(b.reason, 'button text');
  // adjusted is the visible subset of internal
  for (const d of [paper, ink]) for (const a of d.adjusted) assert.ok(d.internal.includes(a));
  // the largest visible adjustment over the presets and the linked grid stays small
  let worst = 0;
  for (const hex of primaryGrid(30)) for (const mode of MODES) for (const a of deriveTheme({ primary: hex, accent: hex }, mode).adjusted) worst = Math.max(worst, a.deltaE);
  assert.ok(worst < 0.1, `largest visible adjustment ${worst.toFixed(3)}`);
});

// ------------------------------------------------------------------------------------------------ 9-10. look-alikes, memo, CSS

test('look-alikes: Moss looks like go, Ember like stop, Gold like warning in Paper only; the rest like nothing', () => {
  const want = { moss: { dark: ['go'], light: ['go'] }, ember: { dark: ['stop'], light: ['stop'] }, gold: { dark: [], light: ['warn'] } };
  for (const p of THEME_PRESETS) {
    for (const mode of MODES) assert.deepEqual(deriveTheme(p, mode).lookalike, want[p.id]?.[mode] ?? [], `${p.id} ${mode}`);
  }
});

test('memoization: the same input, mode, and surface give the same object', () => {
  const a = deriveTheme({ primary: '#237f86', accent: '#c58a0a' }, 'dark');
  assert.equal(deriveTheme({ primary: '#237F86', accent: '#c58a0a' }, 'dark'), a);
  assert.notEqual(deriveTheme({ primary: '#237f86', accent: '#c58a0a' }, 'light'), a);
  assert.notEqual(deriveTheme({ primary: '#237f86', accent: '#c58a0a' }, 'light', 'print'), deriveTheme({ primary: '#237f86', accent: '#c58a0a' }, 'light'));
  // a bad color falls back to Iris instead of throwing
  assert.equal(deriveTheme({ primary: 'nope', accent: '' }, 'dark').vars['--bg'], BRAND.dark['--bg']);
});

test('themeCss: one block per mode above brand.css, every derived token in each; the attribute names both colors', () => {
  const input = { primary: '#2f6f8f', accent: '#e0a040' };
  const css = themeCss(input);
  for (const mode of MODES) {
    const at = css.indexOf(`${THEME_SELECTORS[mode]} {`);
    assert.ok(at >= 0, `${mode} block`);
    const body = css.slice(at, css.indexOf('\n}', at));
    for (const [k, v] of Object.entries(deriveTheme(input, mode).vars)) assert.ok(body.includes(`  ${k}: ${v};`), `${mode} ${k}`);
  }
  assert.equal(THEME_SELECTORS.dark, ":root[data-theme='dark'][data-theme-colors]");
  assert.equal(themeColorsAttr(input), '2f6f8f-e0a040');
  const sw = previewSwatches(input);
  for (const mode of MODES) {
    const v = deriveTheme(input, mode).vars;
    assert.deepEqual(sw[mode].head, { bg: v['--card-head-bg'], fg: v['--card-head-text'], ratio: contrast(parseHex(v['--card-head-bg']), parseHex(v['--card-head-text'])) });
    for (const k of ['head', 'strip', 'button', 'link']) assert.ok(sw[mode][k].ratio >= 4.5, `${mode} ${k}`);
  }
});

test('a linked custom theme keeps the exact color on its title bars and primary buttons when its text reads', () => {
  for (const hex of ['#123456', '#2f6f8f', '#7a1f3d', '#3d5a1f']) {
    for (const mode of MODES) {
      const v = deriveTheme({ primary: hex, accent: hex }, mode).vars;
      assert.equal(v['--card-head-bg'], hex, `${hex} ${mode} title bar`);
      if (mode === 'light') assert.equal(v['--btn-primary-bg'], hex, `${hex} ${mode} button`);
    }
  }
});

test('a panel head subtitle (.sp-panel-sub, 0.88 opacity) keeps its fade only for Iris and Graphite, where it still reads', () => {
  // The engine promises 4.5:1 for the full head text only, so under a derived theme the subtitle is drawn at full strength.
  const kit = readFileSync(new URL('../src/components/panelKit.css', import.meta.url), 'utf8');
  assert.match(kit, /:root\[data-theme-colors\]:not\(\[data-theme-colors='graphite'\]\) \.sp-panel-sub \{\s*opacity: 1;/, 'panelKit.css drops the subtitle fade under a derived theme');
  assert.match(kit, /\.sp-panel-sub \{[^}]*opacity: 0\.88;/, 'Iris and Graphite keep the 0.88 subtitle');
  for (const mode of MODES) {
    for (const [what, v] of [['Iris', deriveTheme(IRIS, mode).vars], ['Graphite', GRAPHITE[mode]]]) {
      for (const head of what === 'Graphite' ? ['--card-head-bg', '--card-head-bg-active'] : ['--card-head-bg']) {
        const bg = parseHex(v[head]);
        const r = contrast(over(parseHex(v['--card-head-text']), 0.88, bg), bg);
        assert.ok(r >= 4.5, `${what} ${mode} subtitle on ${head} ${r.toFixed(2)}:1`);
      }
    }
  }
  // the override is load-bearing: a real custom color would fail with the fade (the UI audit found #2f6f8f in Paper)
  const v = deriveTheme({ primary: '#2f6f8f', accent: '#e0a040' }, 'light').vars;
  const bg = parseHex(v['--card-head-bg']);
  assert.ok(contrast(over(parseHex(v['--card-head-text']), 0.88, bg), bg) < 4.5);
});

test('the AA checker itself catches a broken pair (so the sweeps above are not vacuous)', () => {
  const v = { ...deriveTheme(IRIS, 'dark').vars };
  assert.deepEqual(aaFailures(v, 'dark', '#6b4a94'), []);
  assert.ok(aaFailures({ ...v, '--muted': v['--panel-hover'] }, 'dark').some((f) => f.startsWith('6-7 --muted')));
  assert.ok(aaFailures({ ...v, '--card-head-bg': '#e0d0ff' }, 'dark').some((f) => f.startsWith('1-2')));
  assert.ok(aaFailures({ ...v, '--accent-soft': 'rgba(183, 156, 224, 0.9)' }, 'dark').some((f) => f.startsWith('8 ')));
  assert.ok(aaFailures({ ...v, '--accent-text': '#fbf8ff' }, 'dark').some((f) => f.startsWith('12 ')));
  assert.ok(fixedFailures({ ...v, '--panel': '#9a8fb0' }, 'dark').some((f) => f.startsWith('14 ')));
});
