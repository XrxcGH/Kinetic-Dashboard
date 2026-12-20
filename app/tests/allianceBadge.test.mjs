// The shared alliance badge (FRC plan P17; FRC-SPEC FR22): every red or blue alliance mark combines the color, a shape
// glyph, and the word, from one component (components/AllianceBadge.tsx) that every page with an alliance mark draws.
// Source pins: the component's markup and shapes, and the seam the FRC lanes check (`git grep AllianceBadge app/src`
// finds the connection bar, the Autos page, the Auto Builder, and Practice).  The audit rule itself is in
// uiAuditAlliance.test.mjs.
// Run: npm test   (node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('the badge names the mark, draws a glyph, and shows the word', () => {
  const src = read('src/components/AllianceBadge.tsx');
  assert.match(src, /export function AllianceBadge\(/);
  assert.match(src, /data-alliance=\{inMark \? undefined : alliance\}/, 'one data-alliance per mark: a host mark keeps its own');
  assert.match(src, /<span className="alliance-badge-glyph" data-alliance-glyph aria-hidden \/>/);
  assert.match(src, /\{!iconOnly && <span className="alliance-badge-word">\{children \?\? word\}<\/span>\}/);
  assert.match(src, /const word = allianceWord\(alliance\);/, 'the word comes from the shared helper');
  // On its own, the icon-only form carries the word in its accessible name.
  assert.match(src, /const named = iconOnly && !inMark;/);
  assert.match(src, /aria-label=\{named \? `\$\{word\} alliance` : undefined\}/);
  assert.match(src, /import '\.\/AllianceBadge\.css';/);
});

test('red is a circle and blue a square, in the route tokens, and host classes win the layout', () => {
  const css = read('src/components/AllianceBadge.css');
  assert.match(css, /\.alliance-badge-glyph \{[^}]*width: 10px;[^}]*height: 10px;[^}]*border-radius: 50%;[^}]*background: var\(--alliance-red, var\(--route-red/);
  assert.match(css, /\.alliance-badge\.blue \.alliance-badge-glyph \{[^}]*border-radius: 2px;[^}]*background: var\(--alliance-blue, var\(--route-blue/);
  assert.match(css, /:where\(\.alliance-badge\) \{[^}]*display: inline-flex;/);
  // Motion collapses with the duration tokens (reduced motion).
  assert.match(css, /transition: border-radius var\(--dur-fast\) var\(--ease\), background-color var\(--dur-fast\) var\(--ease\);/);
});

test('every alliance mark draws the badge (the FRC seam: git grep AllianceBadge app/src)', () => {
  const uses = {
    'src/shell/ConnectionBar.tsx': /<AllianceBadge alliance=\{alliance\} iconOnly=\{iconOnly\} inMark \/>/,
    'src/pages/autos/RouteSteps.tsx': /<AllianceBadge alliance=\{plan\.alliance\} className="rs-chip rs-alliance">/,
    'src/autobuilder/Toolbar.tsx': /<AllianceBadge alliance=\{a\} inMark \/>/,
    'src/pages/PracticePage.tsx': /<AllianceBadge alliance=\{o\.alliance\} className="pm-alliance-badge">/,
  };
  for (const [file, use] of Object.entries(uses)) {
    const src = read(file);
    assert.match(src, /import \{ AllianceBadge \} from '(?:\.\.\/)+components\/AllianceBadge';/, `${file} imports the badge`);
    assert.match(src, use, `${file} draws the badge`);
  }
  // The old local glyphs are gone, so no mark can drift back to color alone.
  assert.doesNotMatch(read('src/shell/ConnectionBar.tsx'), /connbar-alliance-mark/);
  assert.doesNotMatch(read('src/pages/autos/RouteSteps.tsx'), /rs-dot/);
  assert.doesNotMatch(read('src/autobuilder/Toolbar.tsx'), /ab-alliance-swatch/);
  assert.match(read('src/pages/PracticePage.tsx'), /label: cap\(a\), alliance: a \}/, 'the Practice alliance picker passes the alliance');
  // The Practice piece swatches (pieces, not alliances) keep their own look.
  assert.match(read('src/practice/practice.css'), /\.pm-piece\.red \.pm-swatch \{/);
});
