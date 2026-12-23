// Every copy of the Kinetic mark matches src/components/brand/markGeometry.ts: the small loader's CSS mask, the docs
// pictures, and the generated app icons; the old "◢◤" mark and the ring spinner are gone; the title bar, Help > About,
// and the README headers show the mark.  Checked in the sources.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARK_JOINS_PATH, MARK_PATH, MARK_TIGHT_VIEWBOX } from '../../src/components/brand/markGeometry.ts';
import { readCss } from '../helpers/css.mjs';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPO = path.join(APP, '..');
const read = (p) => fs.readFileSync(path.join(APP, p), 'utf8');
const readRepo = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx?|css)$/.test(e.name)) out.push(p);
  }
  return out;
}

test('the small loader (.spinner, busy buttons) is the mark drawing in; reduced motion holds it still at 45%', () => {
  const css = readCss('styles/theme.css');
  const m = /--kinetic-mark-mask:\s*url\("data:image\/svg\+xml,([^"]+)"\)/.exec(css);
  assert.ok(m, 'the mask token');
  const svg = decodeURIComponent(m[1]);
  assert.ok(svg.includes(`viewBox='${MARK_TIGHT_VIEWBOX}'`), 'cropped to the mark');
  assert.ok(svg.includes(`d='${MARK_PATH}'`), 'the trace is MARK_PATH');
  assert.ok(svg.includes(`d='${MARK_JOINS_PATH}'`), 'with the round joins');
  assert.ok(svg.includes("<circle cx='44' cy='183' r='28'/>"), 'and the dot');
  const rule = (sel) => {
    const i = css.indexOf(`\n${sel} {`);
    assert.ok(i >= 0, sel);
    return css.slice(i, css.indexOf('}', i));
  };
  for (const sel of ['.spinner', '.btn.busy::before']) {
    const r = rule(sel);
    assert.match(r, /mask: var\(--kinetic-mark-mask\) center \/ contain no-repeat/);
    assert.match(r, /animation: kf-mark-draw /);
    assert.doesNotMatch(r, /border|kf-spin\b/, `${sel}: no ring spinner`);
  }
  // The wipe starts past the dot and its joins (x 75 of 14..251 is 26% from the left), and the mark dims rather than
  // vanishing: the dot always shows.
  const kf = css.slice(css.indexOf('@keyframes kf-mark-draw {'), css.indexOf('@keyframes kf-shimmer'));
  assert.match(kf, /^@keyframes kf-mark-draw \{\s*0% \{\s*clip-path: inset\(0 74% 0 0\);\s*opacity: 0\.35;/);
  assert.doesNotMatch(kf, /opacity: 0;/);
  assert.doesNotMatch(css, /@keyframes kf-spin \{/, 'the ring spinner keyframes are gone');
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reduced, /\.spinner,\s*\.btn\.busy::before \{\s*animation: none !important;\s*clip-path: none;\s*opacity: 0\.45;/);
});

test('the old mark is gone from the app, and the title bar and About show the Kinetic mark', () => {
  for (const f of walk(path.join(APP, 'src'))) assert.ok(!/[◢◤]/.test(fs.readFileSync(f, 'utf8')), `${path.relative(APP, f)} still has the old mark`);
  const tb = read('src/shell/titlebar/TitleBar.tsx');
  assert.match(tb, /function Mark\(\) \{\s*return <KineticMark className="tb-mark" tight \/>;/);
  assert.match(read('src/shell/titlebar/titlebar.css'), /\.tb-mark \{[^}]*color: var\(--titlebar-mark\);/);
  assert.match(read('src/pages/settings/AboutTab.tsx'), /<div className="settings-about-mark" aria-hidden="true">\s*<KineticMark tight \/>/);
  assert.match(read('src/shell/ConnectionBar.tsx'), /connecting \? <span className="spinner" \/>/);
  assert.match(read('src/pages/DashboardPage.tsx'), /<KineticLoader size=\{32\} \/>\s*<div>Loading the dashboard layout…<\/div>/);
  assert.match(read('src/pages/DriverPage.tsx'), /<KineticLoader size=\{26\} delayMs=\{0\} \/>\s*<\/span>\s*<div className="empty-title">Waiting for the OpMode list<\/div>/);
});

test('the docs pictures are the mark, and the README headers show it', () => {
  for (const f of ['docs/assets/kinetic-mark.svg', 'docs/assets/kinetic-icon.svg']) {
    const svg = readRepo(f);
    assert.ok(svg.includes(`d="${MARK_PATH}"`), `${f}: MARK_PATH`);
    assert.ok(svg.includes(`d="${MARK_JOINS_PATH}"`), `${f}: the joins`);
    assert.ok(svg.includes('<circle cx="44" cy="183" r="28"'), `${f}: the dot`);
  }
  assert.ok(readRepo('README.md').startsWith('<img src="docs/assets/kinetic-icon.svg" width="64" height="64" alt="Kinetic logo">\n\n# '));
  assert.ok(readRepo('docs/README.md').startsWith('<img src="assets/kinetic-icon.svg" width="64" height="64" alt="Kinetic logo">\n\n# '));
});

test('the app icons are generated from the mark at 256 and 1024 px', () => {
  assert.match(read('scripts/make-icon.mjs'), /from '\.\.\/src\/components\/brand\/markGeometry\.ts'/);
  for (const [f, size] of [
    ['build/icon.png', 256],
    ['build/icon-mac.png', 1024],
  ]) {
    const png = fs.readFileSync(path.join(APP, f));
    assert.equal(png.toString('ascii', 12, 16), 'IHDR');
    assert.equal(png.readUInt32BE(16), size, `${f} width`);
    assert.equal(png.readUInt32BE(20), size, `${f} height`);
    assert.equal(png[25], 6, `${f} is RGBA`);
  }
});
