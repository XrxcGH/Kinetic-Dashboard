// Kinetic is a Groundwork Robotics project (brand brief 4.6): the default theme is the Groundwork one (the Groundwork
// product tokens: Graphite and Paper surfaces, Iris Deep chrome, the Groundwork type), and the startup screen, Settings > About, the READMEs, and the main
// process's first log line carry "A GROUNDWORK ROBOTICS PROJECT" with the Groundwork mark (4.2 and 4.3: 3:2:1 bars,
// butt caps, one color).  Checked in the sources.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GW_PATHS, GW_STROKE, GW_VIEWBOX } from '../../src/components/brand/groundworkGeometry.ts';
import { GROUNDWORK_LINE, GROUNDWORK_URL, PRODUCT, startupLogLine } from '../../shared/names.ts';
import { DEFAULT_THEME_ID, THEME_PRESETS } from '../../src/lib/themePresets.ts';
import { DEFAULT_RESOLVED_THEME, DEFAULT_THEME_COLORS } from '../../src/lib/themeModel.ts';
import { dismissBoot, holdBoot } from '../../src/lib/boot.ts';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPO = path.join(APP, '..');
const read = (p) => fs.readFileSync(path.join(APP, p), 'utf8');
const readRepo = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');

/** The declarations of the first `selector { … }` block (comments removed). */
function block(css, selectorRe) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const m = selectorRe.exec(src);
  assert.ok(m, `block ${selectorRe}`);
  const start = src.indexOf('{', m.index) + 1;
  const end = src.indexOf('\n}', start);
  const out = {};
  for (const d of src.slice(start, end).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  return out;
}

const GROUNDWORK = { graphite: '#1c2126', paper: '#f7f4ef', iris: '#6b4a94', irisLight: '#a98cd1', irisDeep: '#4e356e', moss: '#3f7355' };

test('the default theme is Groundwork, first in the gallery, id iris; the purple Iris Ink is the second, optional', () => {
  assert.equal(DEFAULT_THEME_ID, 'iris');
  assert.equal(DEFAULT_THEME_COLORS.preset, 'iris');
  const p = THEME_PRESETS[0];
  assert.deepEqual(p, { id: 'iris', name: 'Groundwork', primaryName: 'Iris Deep', primary: GROUNDWORK.iris, accentName: 'Iris', accent: GROUNDWORK.iris });
  assert.deepEqual(THEME_PRESETS[1], { id: 'ink', name: 'Iris Ink', primaryName: 'Iris', primary: GROUNDWORK.iris, accentName: 'Iris', accent: GROUNDWORK.iris });
  assert.equal(DEFAULT_RESOLVED_THEME.name, 'Groundwork');
  assert.equal(DEFAULT_RESOLVED_THEME.isDefault, true);
  assert.match(read('src/pages/settings/ThemeCard.tsx'), /sub="Groundwork, in Graphite and Paper with Iris chrome, is the default/);
});

test('the default tokens are the Groundwork product tokens: Graphite and Paper, Iris Deep chrome, no pure black or white', () => {
  const css = read('src/styles/brand.css');
  const dark = block(css, /:root,\s*:root\[data-theme='dark'\]\s*\{/);
  const light = block(css, /:root\[data-theme='light'\]\s*\{/);
  assert.equal(dark['--iris'], GROUNDWORK.iris);
  assert.equal(dark['--iris-light'], GROUNDWORK.irisLight);
  assert.equal(dark['--iris-deep'], GROUNDWORK.irisDeep);
  assert.equal(dark['--moss'], GROUNDWORK.moss);
  assert.equal(dark['--graphite'], GROUNDWORK.graphite);
  assert.equal(dark['--paper'], GROUNDWORK.paper);
  assert.equal(dark['--bg'], GROUNDWORK.graphite, 'Graphite is the dark window');
  assert.equal(light['--bg'], GROUNDWORK.paper, 'Paper is the light window');
  assert.equal(dark['--text'], GROUNDWORK.paper);
  assert.equal(light['--text'], GROUNDWORK.graphite);
  for (const [mode, t] of [['dark', dark], ['light', light]]) {
    assert.equal(t['--card-head-bg'], GROUNDWORK.irisDeep, `${mode}: Iris Deep title bars`);
    assert.equal(t['--tabstrip-bg'], GROUNDWORK.irisDeep, `${mode}: an Iris Deep tab strip`);
    assert.equal(t['--btn-primary-bg'], GROUNDWORK.irisDeep, `${mode}: Iris Deep primary buttons`);
    for (const [k, v] of Object.entries(t)) assert.doesNotMatch(v, /#(000|fff)(000|fff)?\b/i, `${mode} ${k}: no pure black or white`);
  }
  // the 1 px Iris Light edge on the dark primary button (Iris Deep alone is 1.6:1 on Graphite)
  assert.equal(dark['--btn-primary-border'], GROUNDWORK.irisLight);
  assert.equal(light['--accent'], GROUNDWORK.iris, 'Iris is the accent on Paper');
  assert.equal(light['--accent-strong'], GROUNDWORK.irisDeep);
  assert.match(css, /--font-head: 'Archivo',/);
  assert.match(css, /--font-ui: 'Inter',/);
  assert.match(css, /--font-mono: 'Spline Sans Mono',/);
  const faces = read('src/styles/fonts.css');
  for (const f of ['Archivo', 'Inter', 'Spline Sans Mono']) assert.match(faces, new RegExp(`font-family: '${f}';`));
});

test('the Groundwork mark: the brief geometry (3:2:1 bars 18 units apart, 10 unit butt strokes) in every copy', () => {
  assert.equal(GW_VIEWBOX, '0 0 100 100');
  assert.equal(GW_STROKE, 10);
  const bars = GW_PATHS.slice(1).map((d) => /^M(\d+),(\d+) H(\d+)$/.exec(d).slice(1).map(Number));
  assert.deepEqual(bars.map(([x0, , x1]) => x1 - x0), [90, 60, 30]);
  assert.deepEqual(bars.map(([, y]) => y), [46, 64, 82]);
  assert.equal(GW_PATHS[0], 'M50,18 V46');
  const has = (src, what) => {
    for (const d of GW_PATHS) assert.ok(src.includes(`d="${d}"`) || src.includes(`d='${d}'`), `${what}: ${d}`);
    assert.match(src, /stroke-width[=:]["']?10/, `${what}: 10 unit strokes`);
    assert.match(src, /stroke-linecap[=:]["']?butt/, `${what}: butt caps`);
    assert.doesNotMatch(src.replace(/<style>[\s\S]*?<\/style>/, ''), /<(rect|circle)\b/, `${what}: never in a container`);
  };
  has(readRepo('docs/assets/groundwork-mark.svg'), 'docs/assets/groundwork-mark.svg');
  const html = read('index.html');
  has(html.slice(html.indexOf('<div id="boot"')), 'index.html');
  const css = read('src/styles/theme.css');
  const mask = /--groundwork-mark-mask:\s*url\("data:image\/svg\+xml,([^"]+)"\)/.exec(css);
  assert.ok(mask, 'the docs mask');
  has(decodeURIComponent(mask[1]), 'theme.css mask');
  const tsx = read('src/components/brand/GroundworkMark.tsx');
  assert.match(tsx, /stroke="currentColor" strokeWidth=\{GW_STROKE\} strokeLinecap="butt" fill="none"/);
});

test('the startup screen shows the Kinetic wordmark and the Groundwork line, and fades out once the shell mounts', () => {
  const html = read('index.html');
  const boot = html.slice(html.indexOf('<div id="boot"'), html.indexOf('<div id="root">'));
  assert.ok(boot.length > 0, '#boot comes before #root');
  assert.match(boot, /<div class="boot-word">Kinetic<\/div>/);
  assert.ok(boot.includes(`<span>${GROUNDWORK_LINE}</span>`));
  assert.match(html, /#boot \{[^}]*pointer-events: none;/, 'never takes input');
  assert.match(html, /\.boot-gw span \{[^}]*font-family: 'Spline Sans Mono'[^}]*letter-spacing: 0\.15em;/);
  assert.match(html, /@media \(prefers-reduced-motion: reduce\) \{\s*#boot \{\s*transition: none;/);
  const main = read('src/main.tsx');
  assert.match(main, /useEffect\(\(\) => dismissBoot\(\), \[\]\)/);
  assert.ok(main.indexOf('holdBoot();') < main.indexOf('createRoot('), 'held before the first render');
  assert.match(main, /<App \/>\s*<BootDone \/>/);
});

/** A minimal document with a #boot element, for boot.ts. */
function fakeDoc() {
  const listeners = {};
  const el = {
    dataset: {},
    style: {},
    classes: new Set(),
    removed: false,
    classList: { add: (c) => el.classes.add(c) },
    addEventListener: (t, f) => (listeners[t] = f),
    remove: () => (el.removed = true),
    fire: (t) => listeners[t]?.(),
  };
  const doc = { documentElement: {}, getElementById: (id) => (id === 'boot' && !el.removed ? el : null) };
  return { doc, el };
}

test('boot.ts: holds the window color, fades once (twice is safe), and leaves at once under reduced motion', () => {
  const saved = { matchMedia: globalThis.matchMedia, raf: globalThis.requestAnimationFrame, gcs: globalThis.getComputedStyle };
  try {
    globalThis.getComputedStyle = () => ({ backgroundColor: 'rgb(21, 16, 31)' });
    let reduce = false;
    globalThis.matchMedia = () => ({ matches: reduce });
    const frames = [];
    globalThis.requestAnimationFrame = (f) => frames.push(f);

    const a = fakeDoc();
    holdBoot(a.doc);
    assert.equal(a.el.style.backgroundColor, 'rgb(21, 16, 31)');
    dismissBoot(a.doc);
    dismissBoot(a.doc);
    assert.equal(frames.length, 1, 'one fade, even when called twice');
    frames[0]();
    assert.ok(a.el.classes.has('is-leaving'));
    assert.equal(a.el.removed, false);
    a.el.fire('transitionend');
    assert.equal(a.el.removed, true);

    reduce = true;
    const b = fakeDoc();
    dismissBoot(b.doc);
    assert.equal(b.el.removed, true, 'reduced motion: gone at once');
    assert.equal(frames.length, 1, 'with no fade');
  } finally {
    globalThis.matchMedia = saved.matchMedia;
    globalThis.requestAnimationFrame = saved.raf;
    globalThis.getComputedStyle = saved.gcs;
  }
});

test('Settings > About ends with the Groundwork line, a link to groundworkrobotics.org that opens in the browser', () => {
  assert.equal(GROUNDWORK_LINE, 'A GROUNDWORK ROBOTICS PROJECT');
  assert.equal(GROUNDWORK_URL, 'https://groundworkrobotics.org');
  const about = read('src/pages/settings/AboutTab.tsx');
  const foot = about.slice(about.indexOf('<footer className="settings-about-foot">'));
  assert.ok(foot.length > 0 && about.indexOf('<footer') > about.indexOf('id="updates"'), 'the foot comes after the last card');
  assert.match(foot, /className="gw-endorse"\s*href=\{GROUNDWORK_URL\}/);
  assert.match(foot, /e\.preventDefault\(\);\s*openExternal\(GROUNDWORK_URL,/);
  assert.match(foot, /<GroundworkEndorsement \/>/);
  assert.match(read('src/components/brand/GroundworkMark.tsx'), /<span className="gw-endorse-line">\{GROUNDWORK_LINE\}<\/span>/);
  const css = read('src/styles/theme.css');
  assert.match(css, /\.gw-endorse \{[^}]*color: var\(--muted\);/, 'the line is --muted (AA on every surface)');
  assert.match(css, /\.gw-mark \{[^}]*width: 20px;[^}]*color: var\(--text\);/, 'the mark is one color, at least 16 px');
  assert.match(css, /\.gw-endorse-line \{[^}]*font-family: var\(--font-mono\);[^}]*letter-spacing: 0\.15em;[^}]*text-transform: uppercase;/);
});

test('the README and the docs home end with the Groundwork mark and line; the main process logs the line first', () => {
  const foot = (img) => `<p align="center"><a href="${GROUNDWORK_URL}"><img src="${img}" width="28" height="28" alt="Groundwork Robotics"></a><br><sub>${GROUNDWORK_LINE}</sub></p>\n`;
  assert.ok(readRepo('README.md').endsWith(foot('docs/assets/groundwork-mark.svg')), 'README.md');
  assert.ok(readRepo('docs/README.md').endsWith(foot('assets/groundwork-mark.svg')), 'docs/README.md');
  assert.equal(startupLogLine('1.9.9'), `${PRODUCT} 1.9.9, a Groundwork Robotics project`);
  assert.match(read('electron/main.ts'), /app\.whenReady\(\)\.then\(\(\) => \{\s*console\.log\(startupLogLine\(app\.getVersion\(\)\)\);/);
});
