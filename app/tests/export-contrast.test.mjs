// Export colors (CONTROLLERS-SPEC sections 8.5 and 9.8, THEME-SPEC 2.9): src/lib/exportTokens.ts and src/lib/accent.ts.
//   drift guard    the ink and paper tables equal the brand.css (and theme.css) defaults; the series arrays equal
//                  lib/theme.ts, parsed as text (theme.ts imports zustand, so node cannot load it)
//   coverage       every token read by paletteFrom (lib/canvas.ts), routeColors (field/routeDraw.ts), and
//                  controllers/diagramStyle.ts (once it exists) is in every table
//   AA             default tables, the screen pairs the controller diagram uses, and every theme preset plus the custom
//                  pairs of the theme engine's sweep in all three export themes (exports follow the whole theme)
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { contrast, parseHex, toHex } from '../shared/colorMath.ts';
import { DEFAULT_ACCENT } from '../src/lib/accentPresets.ts';
import { EXPORT_THEMES, exportAccent, exportMode, exportSurfaces, exportThemeTokens } from '../src/lib/accent.ts';
import { EXPORT_SERIES, EXPORT_TOKENS, GRAPHITE_EXPORT_TOKENS, GRAPHITE_PRINT_SURFACES, PRINT_SURFACES } from '../src/lib/exportTokens.ts';
import { deriveTheme } from '../src/lib/themeEngine.ts';
import { THEME_PRESETS } from '../src/lib/themePresets.ts';
import { GRAPHITE_INKS, GRAPHITE_TOKENS, THEME_INKS } from '../src/lib/themeTokens.ts';
import { resolveThemeColors } from '../src/lib/themeModel.ts';

const src = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

// ------------------------------------------------------------------------------------------------ helpers

function rgb(c) {
  const v = parseHex(c);
  assert.ok(v, `not a #rrggbb color: ${c}`);
  return v;
}
const ratio = (a, b) => contrast(rgb(a), rgb(b));
function atLeast(min, fg, bg, what) {
  const r = ratio(fg, bg);
  assert.ok(r >= min, `${what}: ${fg} on ${bg} is ${r.toFixed(2)}:1, needs ${min}:1`);
}

/** The custom properties of brand.css / theme.css per app theme (top-level :root rules; @media blocks ignored). */
function stylesheetTokens(files) {
  const ink = {};
  const paperOnly = {};
  const base = {};
  for (const file of files) {
    let css = src(file).replace(/\/\*[\s\S]*?\*\//g, '');
    css = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sels = m[1].split(',').map((s) => s.trim().replace(/"/g, "'"));
      const isRoot = sels.includes(':root');
      const isDark = isRoot || sels.includes(":root[data-theme='dark']");
      const isLight = sels.includes(":root[data-theme='light']");
      if (!isDark && !isLight) continue;
      for (const d of m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
        const v = d[2].trim().replace(/\s+/g, ' ').toLowerCase();
        if (isDark) ink[d[1]] = v;
        if (isRoot) base[d[1]] = v;
        if (isLight) paperOnly[d[1]] = v;
      }
    }
  }
  return { ink, paper: { ...base, ...paperOnly } };
}

/** String literals naming CSS variables inside one function's source text. */
function tokensIn(text, fnName) {
  const at = text.indexOf(`function ${fnName}(`);
  assert.ok(at >= 0, `${fnName} not found`);
  const end = text.indexOf('\n}\n', at);
  return [...new Set([...text.slice(at, end).matchAll(/'(--[a-z0-9-]+)'/g)].map((m) => m[1]))];
}

const isHex = (v) => /^#[0-9a-f]{6}$/i.test(v);
/** The chrome and accent tokens every export table holds (the derived theme overrides them). */
const CHROME = [
  '--card-head-bg', '--card-head-bg-active', '--card-head-text', '--card-head-hover', '--tabstrip-bg', '--tab-active-bg', '--tab-active-text',
  '--accent', '--accent-strong', '--accent-soft', '--accent-text', '--btn-primary-bg', '--btn-primary-hover', '--btn-primary-text', '--info',
  '--info-soft', '--grid-line', '--grid-line-strong', '--bg-glow', '--iris', '--iris-light', '--iris-deep',
];
const surfaces = (T) => [T['--bg'], T['--bg-2'], T['--panel'], T['--panel-2']];

// ------------------------------------------------------------------------------------------------ drift guard

const sheet = stylesheetTokens(['styles/brand.css', 'styles/theme.css']);

test('drift guard: ink and paper tables equal the brand.css defaults', () => {
  const exportOnly = new Set(['--export-accent-fill', '--export-accent-fill-text', '--export-accent-line']);
  for (const [theme, sheetTheme] of [
    ['ink', sheet.ink],
    ['paper', sheet.paper],
  ]) {
    for (const [k, v] of Object.entries(EXPORT_TOKENS[theme])) {
      if (exportOnly.has(k)) continue;
      assert.ok(k in sheetTheme, `${theme} ${k} is not defined in brand.css or theme.css`);
      assert.equal(v.toLowerCase(), sheetTheme[k], `${theme} ${k}`);
    }
  }
});

test('drift guard: export series equal SERIES_COLORS_INK and SERIES_COLORS_PAPER in lib/theme.ts', () => {
  const text = src('lib/theme.ts');
  const arr = (name) => {
    const m = new RegExp(`${name}\\b[^=]*=\\s*\\[([^\\]]*)\\]`).exec(text);
    assert.ok(m, `${name} not found in lib/theme.ts`);
    return [...m[1].matchAll(/'(#[0-9a-f]{6})'/gi)].map((x) => x[1].toLowerCase());
  };
  const ink = arr('SERIES_COLORS_INK');
  const paper = arr('SERIES_COLORS_PAPER');
  assert.equal(ink.length, 8);
  assert.deepEqual([...EXPORT_SERIES.ink], ink);
  assert.deepEqual([...EXPORT_SERIES.paper], paper);
  assert.deepEqual([...EXPORT_SERIES.print], paper);
  for (const t of EXPORT_THEMES) EXPORT_SERIES[t].forEach((c, i) => assert.equal(EXPORT_TOKENS[t][`--series-${i + 1}`], c, `${t} --series-${i + 1}`));
});

test('print is paper on white; exportSurfaces of the default matches the tables', () => {
  for (const [k, v] of Object.entries(EXPORT_TOKENS.print)) {
    if (k in PRINT_SURFACES) assert.equal(v, PRINT_SURFACES[k], k);
    else assert.equal(v, EXPORT_TOKENS.paper[k], `print ${k} stays paper`);
  }
  assert.equal(EXPORT_TOKENS.print['--bg'], '#ffffff');
  assert.equal(EXPORT_TOKENS.print['--field-bg'], '#ffffff');
  for (const t of EXPORT_THEMES) {
    const s = exportSurfaces(t);
    const T = EXPORT_TOKENS[t];
    assert.equal(toHex(s.bg), T['--bg'], `${t} bg`);
    assert.equal(toHex(s.panel), T['--panel'], `${t} panel`);
    assert.equal(toHex(s.fieldBg), T['--field-bg'], `${t} field bg`);
    assert.equal(toHex(s.paper), THEME_INKS[exportMode(t)].paper, `${t} paper ink`);
    assert.equal(toHex(s.ink), THEME_INKS[exportMode(t)].ink, `${t} ink`);
  }
  assert.equal(EXPORT_TOKENS.ink['--radius-sm'], '8px');
});

test('coverage: every token read by paletteFrom, routeColors, and diagramStyle.ts is in every table', () => {
  const read = [...tokensIn(src('lib/canvas.ts'), 'paletteFrom'), ...tokensIn(src('field/routeDraw.ts'), 'routeColors')];
  assert.ok(read.includes('--bg') && read.includes('--field-bg') && read.includes('--route-red'), 'parsed the readers');
  const style = new URL('../src/controllers/diagramStyle.ts', import.meta.url);
  if (existsSync(style)) read.push(...[...readFileSync(style, 'utf8').matchAll(/'(--[a-z0-9-]+)'/g)].map((m) => m[1]));
  // the chrome and accent tokens are there too, so an export never falls back to the screen
  read.push(...CHROME);
  for (const t of EXPORT_THEMES) for (const k of read) assert.ok(k in EXPORT_TOKENS[t], `${t} is missing ${k}`);
});

// ------------------------------------------------------------------------------------------------ default tables

const TEXT = ['--text', '--text-2', '--muted', '--accent', '--accent-strong', '--go', '--stop', '--warn', '--info'];
const GRAPHIC = ['--border-input', '--route-red', '--route-blue', '--route-intake', '--route-score', '--route-wait', '--route-error', '--pose-fix', '--pose-odo'];

test('default tables: text 4.5:1 and outlines, routes, and poses 3:1 on their backgrounds', () => {
  for (const t of EXPORT_THEMES) {
    const T = EXPORT_TOKENS[t];
    for (const k of TEXT) for (const bg of surfaces(T)) atLeast(4.5, T[k], bg, `${t} ${k}`);
    for (const k of GRAPHIC) for (const bg of [...surfaces(T), T['--field-bg'], T['--field-tile']]) atLeast(3, T[k], bg, `${t} ${k}`);
    for (const c of EXPORT_SERIES[t]) for (const bg of [T['--field-bg'], T['--field-tile']]) atLeast(3, c, bg, `${t} series`);
    atLeast(4.5, T['--btn-primary-text'], T['--btn-primary-bg'], `${t} primary button`);
    atLeast(4.5, T['--card-head-text'], T['--card-head-bg'], `${t} title bar`);
    atLeast(4.5, T['--export-accent-fill-text'], T['--export-accent-fill'], `${t} accent fill text`);
    for (const bg of [T['--bg'], T['--panel']]) atLeast(3, T['--export-accent-fill'], bg, `${t} accent fill`);
    for (const bg of [T['--bg'], T['--panel'], T['--field-bg']]) atLeast(3, T['--export-accent-line'], bg, `${t} accent line`);
  }
});

test('default tables: the export accent tokens are the Iris values of exportAccent()', () => {
  for (const t of EXPORT_THEMES) {
    const iris = exportAccent(DEFAULT_ACCENT, t);
    for (const k of ['--export-accent-fill', '--export-accent-fill-text', '--export-accent-line']) assert.equal(EXPORT_TOKENS[t][k], iris[k], `${t} ${k}`);
  }
});

/** A translucent color laid over an opaque one, as #rrggbb (what a sheet strokes). */
function flatten(rgba, under) {
  const m = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(rgba);
  if (!m) return rgba;
  const b = rgb(under);
  const a = Number(m[4]);
  return toHex(b.map((u, i) => Math.round(u + (m[i + 1] - u) * a)));
}

test('Graphite tables: its brand.css values (dark borders flattened over --panel), Print on white, AA, and what a Graphite export reads', () => {
  for (const [t, mode] of [['ink', 'dark'], ['paper', 'light']]) {
    const T = GRAPHITE_EXPORT_TOKENS[t];
    const G = GRAPHITE_TOKENS[mode];
    for (const [k, v] of Object.entries(G)) {
      if (!(k in T) || k.startsWith('--shadow') || k === '--icon-check') continue;
      // the dark borders are translucent on screen; the table holds them laid over --panel, where a sheet draws them
      const flat = t === 'ink' && (k === '--border' || k === '--border-strong');
      assert.equal(T[k], flat ? flatten(v, G['--panel']) : v, `${t} ${k}`);
    }
    // the tokens that never follow the theme are Iris's
    for (const k of ['--route-red', '--series-1', '--go', '--warn', '--radius-sm']) assert.equal(T[k], EXPORT_TOKENS[t][k], `${t} ${k}`);
  }
  for (const [k, v] of Object.entries(GRAPHITE_EXPORT_TOKENS.print)) {
    if (k in GRAPHITE_PRINT_SURFACES) assert.equal(v, GRAPHITE_PRINT_SURFACES[k], k);
    else assert.equal(v, GRAPHITE_EXPORT_TOKENS.paper[k], `print ${k} stays paper`);
  }
  const graphite = resolveThemeColors({ preset: 'graphite', primary: '', accent: '', linkAccent: false, from: 'iris' });
  for (const t of EXPORT_THEMES) {
    const T = GRAPHITE_EXPORT_TOKENS[t];
    assert.deepEqual(Object.keys(T).sort(), Object.keys(EXPORT_TOKENS[t]).filter((k) => k !== '--bg-glow').sort(), `${t} same tokens`);
    for (const k of TEXT) for (const bg of surfaces(T)) atLeast(4.5, T[k], bg, `graphite ${t} ${k}`);
    for (const k of GRAPHIC) for (const bg of [...surfaces(T), T['--field-bg'], T['--field-tile']]) atLeast(3, T[k], bg, `graphite ${t} ${k}`);
    for (const c of EXPORT_SERIES[t]) for (const bg of [T['--field-bg'], T['--field-tile']]) atLeast(3, c, bg, `graphite ${t} series`);
    atLeast(4.5, T['--btn-primary-text'], T['--btn-primary-bg'], `graphite ${t} primary button`);
    atLeast(4.5, T['--card-head-text'], T['--card-head-bg'], `graphite ${t} title bar`);
    atLeast(4.5, T['--export-accent-fill-text'], T['--export-accent-fill'], `graphite ${t} accent fill text`);
    for (const bg of [T['--bg'], T['--panel']]) atLeast(3, T['--export-accent-fill'], bg, `graphite ${t} accent fill`);
    for (const bg of [T['--bg'], T['--panel'], T['--field-bg']]) atLeast(3, T['--export-accent-line'], bg, `graphite ${t} accent line`);
    // the resolved Graphite preset exports exactly these tables, on Graphite's inks
    assert.deepEqual(exportThemeTokens(t, graphite).tokens, { ...T });
    const s = exportSurfaces(t, graphite);
    assert.deepEqual([toHex(s.bg), toHex(s.panel), toHex(s.paper), toHex(s.ink)], [T['--bg'], T['--panel'], GRAPHITE_INKS[exportMode(t)].paper, GRAPHITE_INKS[exportMode(t)].ink]);
  }
});

test('screen pairs of the controller diagram (ink and paper defaults from brand.css)', () => {
  for (const [name, T] of [
    ['ink', sheet.ink],
    ['paper', sheet.paper],
  ]) {
    atLeast(4.5, T['--text-2'], T['--panel'], `${name} glyph`);
    atLeast(4.5, T['--btn-primary-text'], T['--btn-primary-bg'], `${name} pressed control`);
    atLeast(3, T['--text'], T['--panel-2'], `${name} ring`);
    atLeast(4.5, T['--warn'], T['--panel'], `${name} drift text`);
    for (const bg of [T['--panel'], T['--panel-2']]) atLeast(3, T['--text'], bg, `${name} focus ring`);
    for (const bg of [T['--panel'], T['--panel-2']]) atLeast(3, T['--border-input'], bg, `${name} control outline`);
  }
});

test('meaning-carrying diagram roles never use the title-bar color (not 3:1 on the surfaces for a light team color)', () => {
  const style = new URL('../src/controllers/diagramStyle.ts', import.meta.url);
  const text = readFileSync(style, 'utf8');
  for (const role of ['triggerBar', 'leader', 'controlStroke', 'ring', 'stickDot']) {
    const m = text.match(new RegExp(`${role}: '(--[a-z0-9-]+)'`));
    assert.ok(m, `${role} not found`);
    assert.notEqual(m[1], '--btn-primary-bg', role);
  }
  const css = readFileSync(new URL('../src/controllers/controllers.css', import.meta.url), 'utf8');
  for (const sel of ["[data-p='callout'].ctl-on", '.ctl-editor-pick.on', '.ctl-mod.on']) {
    const rule = css.slice(css.indexOf(sel), css.indexOf('}', css.indexOf(sel)));
    assert.ok(!/(border-color|stroke|box-shadow):[^;]*--btn-primary-bg/.test(rule), `${sel} outlines with --btn-primary-bg`);
  }
});

// ------------------------------------------------------------------------------------------------ theme sweep (Q13)

function hsv(h, sat, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return v - v * sat * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return toHex([f(5) * 255, f(3) * 255, f(1) * 255]);
}

/** The presets, then the custom pairs of tests/themeEngine.test.mjs item 5 (linked grid at hue step 30, unlinked pairs). */
function sweepThemes() {
  const out = THEME_PRESETS.map((p) => ({ primary: p.primary, accent: p.accent }));
  const grid = [];
  for (let h = 0; h < 360; h += 30) for (const sat of [0, 0.15, 0.4, 0.7, 1]) for (const v of [0.1, 0.3, 0.5, 0.7, 0.9, 1]) grid.push(hsv(h, sat, v));
  const extremes = ['#000000', '#ffffff', '#ffff00', '#00ff00', '#00ffff', '#1a1228', '#fffff0', '#c58a0a'];
  for (const h of [...new Set([...grid, ...extremes])]) out.push({ primary: h, accent: h });
  for (const primary of [...new Set(grid)].filter((_, i) => i % 3 === 0)) for (const accent of ['#000000', '#ffffff', '#ffff00', '#00ffff', '#ff0000', '#6b4a94', '#f5e56b', '#ffe066']) out.push({ primary, accent });
  return out;
}

test('theme sweep: every export palette stays AA for every preset and custom pair, in Ink, Paper, and Print', () => {
  const themes = sweepThemes();
  assert.ok(themes.length > 600, `themes: ${themes.length}`);
  for (const colors of themes) {
    for (const t of EXPORT_THEMES) {
      const T = exportThemeTokens(t, colors).tokens;
      const what = `${colors.primary}/${colors.accent} ${t}`;
      for (const k of TEXT) for (const bg of surfaces(T)) atLeast(4.5, T[k], bg, `${what} ${k}`);
      for (const k of GRAPHIC) for (const bg of [...surfaces(T), T['--field-bg'], T['--field-tile']]) atLeast(3, T[k], bg, `${what} ${k}`);
      for (const c of EXPORT_SERIES[t]) for (const bg of [T['--field-bg'], T['--field-tile']]) atLeast(3, c, bg, `${what} series`);
      atLeast(4.5, T['--btn-primary-text'], T['--btn-primary-bg'], `${what} primary button`);
      atLeast(4.5, T['--card-head-text'], T['--card-head-bg'], `${what} title bar`);
      atLeast(4.5, T['--export-accent-fill-text'], T['--export-accent-fill'], `${what} fill text`);
      for (const bg of [T['--bg'], T['--panel']]) atLeast(3, T['--export-accent-fill'], bg, `${what} fill`);
      for (const bg of [T['--bg'], T['--panel'], T['--field-bg']]) atLeast(3, T['--export-accent-line'], bg, `${what} line`);
      // the route, series, and status colors never follow the theme
      for (const k of ['--route-red', '--route-blue', '--series-1', '--go', '--stop', '--warn']) assert.equal(T[k], EXPORT_TOKENS[t][k], `${what} ${k}`);
    }
    for (const theme of ['dark', 'light']) {
      const v = deriveTheme(colors, theme).vars;
      atLeast(4.5, v['--btn-primary-text'], v['--btn-primary-bg'], `${colors.primary} screen ${theme} pressed`);
      // the trigger bar, the pressed callout, and selected chips: --accent, 3:1 or more on the surfaces they sit on
      for (const k of ['--panel', '--panel-2', '--bg-2']) atLeast(3, v['--accent'], v[k], `${colors.primary} screen ${theme} --accent on ${k}`);
      atLeast(4.5, v['--tab-active-text'], v['--tab-active-bg'], `${colors.primary} screen ${theme} active tab`);
    }
  }
});

test('exports use the chosen accent for the export accent tokens, on the derived surfaces', () => {
  const pair = { primary: '#2f6f8f', accent: '#e0a040' };
  for (const t of EXPORT_THEMES) {
    const x = exportThemeTokens(t, pair);
    assert.equal(x.accent, '#e0a040');
    assert.equal(x.primary, '#2f6f8f');
    assert.deepEqual(
      { '--export-accent-fill': x.tokens['--export-accent-fill'], '--export-accent-fill-text': x.tokens['--export-accent-fill-text'], '--export-accent-line': x.tokens['--export-accent-line'] },
      exportAccent('#e0a040', t, exportSurfaces(t, pair)),
      t,
    );
    // the accent drives them, not the primary
    assert.notDeepEqual(exportAccent('#e0a040', t, exportSurfaces(t, pair)), exportAccent('#2f6f8f', t, exportSurfaces(t, pair)));
    // print keeps white surfaces
    if (t === 'print') for (const [k, v] of Object.entries(PRINT_SURFACES)) if (v === '#ffffff') assert.equal(x.tokens[k], '#ffffff', k);
  }
});

test('tab strip focus ring: --tabstrip-tool-ring (the tab text) is 3:1 on the theme-derived strip for any theme', () => {
  // the ring is the tab text, which the strip is derived around (lib/themeEngine.ts); never the title-bar text
  assert.equal(sheet.ink['--tabstrip-tool-ring'], 'var(--tab-text)');
  assert.equal(sheet.paper['--tabstrip-tool-ring'], 'var(--tab-text)');
  const dash = src('dashboard/dashboard.css').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const sel of ['.dash-stool:focus-visible', '.dash-auto .switch input:focus-visible + .switch-track', '.dash-tab:focus-visible', '.dash-tab-add:focus-visible']) {
    const at = dash.indexOf(`${sel} {`);
    assert.ok(at >= 0, `${sel} has its own rule`);
    const body = dash.slice(at, dash.indexOf('}', at));
    assert.match(body, /var\(--tabstrip-tool-ring\b/, `${sel} rings with --tabstrip-tool-ring`);
    assert.doesNotMatch(body, /--card-head-text/, `${sel} must not ring with --card-head-text`);
  }
  for (const colors of sweepThemes()) {
    for (const theme of ['dark', 'light']) {
      const v = deriveTheme(colors, theme).vars;
      atLeast(3, v['--tab-text'], v['--tabstrip-bg'], `${colors.primary}/${colors.accent} ${theme} strip focus ring`);
      atLeast(4.5, v['--tab-text'], v['--tabstrip-bg'], `${colors.primary}/${colors.accent} ${theme} tab text on the strip`);
    }
  }
});

test('exportAccent: exactly the three export tokens as #rrggbb; empty or invalid gives {}', () => {
  for (const t of EXPORT_THEMES) {
    assert.deepEqual(exportAccent('', t), {});
    assert.deepEqual(exportAccent('teal', t), {});
    assert.deepEqual(exportAccent(null, t), {});
    assert.deepEqual(exportAccent('#12345', t), {});
    const a = exportAccent('#237f86', t);
    assert.deepEqual(Object.keys(a), ['--export-accent-fill', '--export-accent-fill-text', '--export-accent-line']);
    for (const v of Object.values(a)) assert.ok(isHex(v), v);
  }
  assert.equal(exportMode('ink'), 'dark');
  assert.equal(exportMode('paper'), 'light');
  assert.equal(exportMode('print'), 'light');
  assert.equal(DEFAULT_ACCENT, '#6b4a94');
});
