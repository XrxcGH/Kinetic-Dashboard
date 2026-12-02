// Export colors (CONTROLLERS-SPEC sections 8.5 and 9.8): src/lib/exportTokens.ts and src/lib/accent.ts.
//   drift guard    the ink and paper tables equal the brand.css (and theme.css) defaults; the series arrays equal
//                  lib/theme.ts, parsed as text (theme.ts imports zustand, so node cannot load it)
//   coverage       every token read by paletteFrom (lib/canvas.ts), routeColors (field/routeDraw.ts), and
//                  controllers/diagramStyle.ts (once it exists) is in every table
//   AA             default tables, the screen pairs the controller diagram uses, and the team-color sweep (Q13)
//   equality       accentVariables() from lib/accent.ts equals tests/fixtures/accent-snapshot.json
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { contrast, parseHex, toHex } from '../shared/colorMath.ts';
import { ACCENT_PRESETS, DEFAULT_ACCENT } from '../src/lib/accentPresets.ts';
import { EXPORT_FIELD_BG, EXPORT_SURFACES, EXPORT_THEMES, THEME, accentVariables, accentVariablesOn, exportAccent, exportMode } from '../src/lib/accent.ts';
import { EXPORT_SERIES, EXPORT_TOKENS, PRINT_SURFACES } from '../src/lib/exportTokens.ts';

const src = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
const snap = JSON.parse(readFileSync(new URL('./fixtures/accent-snapshot.json', import.meta.url), 'utf8'));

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

test('drift guard: the THEME surface rows of lib/accent.ts equal brand.css', () => {
  for (const [mode, sheetTheme] of [
    ['dark', sheet.ink],
    ['light', sheet.paper],
  ]) {
    const t = THEME[mode];
    assert.equal(toHex(t.bg), sheetTheme['--bg'], `${mode} bg`);
    assert.equal(toHex(t.bg2), sheetTheme['--bg-2'], `${mode} bg2`);
    assert.equal(toHex(t.panel), sheetTheme['--panel'], `${mode} panel`);
    assert.equal(toHex(t.panel2), sheetTheme['--panel-2'], `${mode} panel2`);
    assert.equal(toHex(t.panelHover), sheetTheme['--panel-hover'], `${mode} panelHover`);
    assert.equal(toHex(t.tabText), sheetTheme['--tab-text'], `${mode} tabText`);
  }
});

test('print is paper on white; EXPORT_SURFACES and EXPORT_FIELD_BG match the tables', () => {
  for (const [k, v] of Object.entries(EXPORT_TOKENS.print)) {
    if (k in PRINT_SURFACES) assert.equal(v, PRINT_SURFACES[k], k);
    else assert.equal(v, EXPORT_TOKENS.paper[k], `print ${k} stays paper`);
  }
  assert.equal(EXPORT_TOKENS.print['--bg'], '#ffffff');
  assert.equal(EXPORT_TOKENS.print['--field-bg'], '#ffffff');
  for (const t of EXPORT_THEMES) {
    const s = EXPORT_SURFACES[t];
    const T = EXPORT_TOKENS[t];
    assert.equal(toHex(s.bg), T['--bg'], `${t} bg`);
    assert.equal(toHex(s.bg2), T['--bg-2'], `${t} bg2`);
    assert.equal(toHex(s.panel), T['--panel'], `${t} panel`);
    assert.equal(toHex(s.panel2), T['--panel-2'], `${t} panel2`);
    assert.equal(toHex(s.panelHover), T['--panel-hover'], `${t} panelHover`);
    assert.equal(toHex(EXPORT_FIELD_BG[t]), T['--field-bg'], `${t} field bg`);
  }
  assert.deepEqual(EXPORT_SURFACES.ink, THEME.dark);
  assert.deepEqual(EXPORT_SURFACES.paper, THEME.light);
  assert.equal(EXPORT_TOKENS.ink['--radius-sm'], '8px');
});

test('coverage: every token read by paletteFrom, routeColors, and diagramStyle.ts is in every table', () => {
  const read = [...tokensIn(src('lib/canvas.ts'), 'paletteFrom'), ...tokensIn(src('field/routeDraw.ts'), 'routeColors')];
  assert.ok(read.includes('--bg') && read.includes('--field-bg') && read.includes('--route-red'), 'parsed the readers');
  const style = new URL('../src/controllers/diagramStyle.ts', import.meta.url);
  if (existsSync(style)) read.push(...[...readFileSync(style, 'utf8').matchAll(/'(--[a-z0-9-]+)'/g)].map((m) => m[1]));
  // every key accentVariables sets is there too, so an export never falls back to the screen
  read.push(...Object.keys(accentVariables(DEFAULT_ACCENT, 'dark')));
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

// ------------------------------------------------------------------------------------------------ team-color sweep (Q13)

function hsl(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return toHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}

function sweepAccents() {
  const out = ACCENT_PRESETS.map((p) => p.hex);
  for (const s of [0.7, 0.3]) for (let h = 0; h < 360; h += 30) for (const l of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9]) out.push(hsl(h, s, l));
  out.push('#000000', '#ffffff', '#ffff00', '#00ffff');
  return out;
}

test('accent sweep: every export palette stays AA for any team color', () => {
  const accents = sweepAccents();
  assert.equal(accents.length, 9 + 144 + 4);
  for (const hex of accents) {
    for (const t of EXPORT_THEMES) {
      const A = exportAccent(hex, t);
      const T = { ...EXPORT_TOKENS[t], ...A };
      const what = `${hex} ${t}`;
      for (const bg of surfaces(T)) atLeast(4.5, T['--accent'], bg, `${what} --accent`);
      atLeast(4.5, T['--btn-primary-text'], T['--btn-primary-bg'], `${what} primary button`);
      atLeast(4.5, T['--card-head-text'], T['--card-head-bg'], `${what} title bar`);
      atLeast(4.5, T['--export-accent-fill-text'], T['--export-accent-fill'], `${what} fill text`);
      for (const bg of [T['--bg'], T['--panel']]) atLeast(3, T['--export-accent-fill'], bg, `${what} fill`);
      for (const bg of [T['--bg'], T['--panel'], T['--field-bg']]) atLeast(3, T['--export-accent-line'], bg, `${what} line`);
      // exportAccent never changes a surface, text, route, or series token
      for (const k of ['--bg', '--bg-2', '--panel', '--panel-2', '--text', '--field-bg', '--route-red', '--series-1']) assert.ok(!(k in A), `${what} overrides ${k}`);
    }
    for (const theme of ['dark', 'light']) {
      const v = accentVariables(hex, theme);
      atLeast(4.5, v['--btn-primary-text'], v['--btn-primary-bg'], `${hex} screen ${theme} pressed`);
      // the trigger bar, the pressed callout, and selected chips: --accent, 3:1 or more on the surfaces they sit on
      const s = sheet[theme === 'dark' ? 'ink' : 'paper'];
      for (const k of ['--panel', '--panel-2', '--bg-2']) atLeast(3, v['--accent'], s[k], `${hex} screen ${theme} --accent on ${k}`);
      // the active dashboard tab, as written out (#rrggbb), and --muted on --accent-soft (a focused menu item's
      // shortcut, a selected row) over every surface: a very light team color must not take either under 4.5:1
      atLeast(4.5, v['--tab-active-text'], v['--tab-active-bg'], `${hex} screen ${theme} active tab`);
      const soft = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(v['--accent-soft']);
      assert.ok(soft, `${hex} ${theme} --accent-soft ${v['--accent-soft']}`);
      const T = THEME[theme];
      for (const sf of [T.bg, T.bg2, T.panel, T.panel2]) {
        const a = Number(soft[4]);
        const under = sf.map((c, i) => c + (Number(soft[i + 1]) - c) * a);
        const r = contrast(T.muted, under);
        assert.ok(r >= 4.5, `${hex} screen ${theme} --muted on --accent-soft over ${toHex(sf)} is ${r.toFixed(2)}:1`);
      }
    }
  }
});

test('tab strip focus ring: --tabstrip-tool-ring (the tab text) is 3:1 on the team-derived strip for any team color', () => {
  // the ring is the tab text, which the strip is derived around (lib/accent.ts); never the title-bar text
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
  // every preset, the sweep, and extreme custom colors (pure yellow, near-black, black, white), in both app themes
  const accents = [...new Set([...sweepAccents(), '#ffff00', '#1a1228', '#000000', '#ffffff', '#fffff0', '#c58a0a'])];
  for (const hex of accents) {
    for (const theme of ['dark', 'light']) {
      const strip = accentVariables(hex, theme)['--tabstrip-bg'];
      const ring = toHex(THEME[theme].tabText);
      atLeast(3, ring, strip, `${hex} ${theme} strip focus ring`);
      atLeast(4.5, ring, strip, `${hex} ${theme} tab text on the strip`);
    }
  }
});

test('exportAccent: same keys as accentVariablesOn plus the three export tokens; empty or invalid gives {}', () => {
  for (const t of EXPORT_THEMES) {
    assert.deepEqual(exportAccent('', t), {});
    assert.deepEqual(exportAccent('teal', t), {});
    assert.deepEqual(exportAccent(null, t), {});
    assert.deepEqual(exportAccent('#12345', t), {});
    const keys = Object.keys(accentVariablesOn('#237f86', EXPORT_SURFACES[t], exportMode(t)));
    assert.deepEqual(Object.keys(exportAccent('#237f86', t)), [...keys, '--export-accent-fill', '--export-accent-fill-text', '--export-accent-line']);
    assert.ok(keys.includes('--info'));
    for (const v of Object.values(exportAccent('#237f86', t))) assert.ok(isHex(v) || /^rgba\(/.test(v), v);
  }
  assert.equal(exportMode('ink'), 'dark');
  assert.equal(exportMode('paper'), 'light');
  assert.equal(exportMode('print'), 'light');
});

// ------------------------------------------------------------------------------------------------ equality

test('equality: accentVariables() from lib/accent.ts equals the snapshot taken before the move', () => {
  assert.equal(snap.presets.length, 9);
  for (const p of snap.presets) {
    for (const theme of snap.themes) {
      const got = accentVariables(p.hex, theme);
      assert.deepEqual(Object.keys(got), Object.keys(p[theme]), `${p.name} ${theme} key order`);
      assert.deepEqual(got, p[theme], `${p.name} ${theme}`);
      assert.deepEqual(accentVariablesOn(p.hex, THEME[theme], theme), got);
    }
  }
  assert.deepEqual(accentVariables('', 'dark'), {});
  assert.deepEqual(accentVariables('nope', 'light'), {});
});
