// Text and marks stand in the middle of their controls: the shared control classes take their line height from one token
// (--control-lh), which is a whole, even number of px at every text size, and the bars balance their 1 px border.  With
// 1.2 as a plain number a 13 px label has a 15.6 px line, and its letters land about 1 px high.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readCss } from './helpers/css.mjs';

const css = `${readCss('styles/brand.css')}\n${readCss('styles/theme.css')}`.replace(/\/\*[\s\S]*?\*\//g, '');
/** The declarations of the first rule whose selector is exactly `sel`. */
const rule = (sel, text = css) => {
  const m = text.match(new RegExp(`(?:^|[}\\n])${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`));
  assert.ok(m, `rule ${sel}`);
  return m[1];
};

test('--control-lh rounds to a whole, even number of px', () => {
  assert.match(css, /--control-lh: round\(up, 1\.2em, 2px\);/);
});

test('every shared control class uses the token', () => {
  for (const sel of ['.btn', '.tab', '.badge', '.seg button', '.statusbar']) assert.match(rule(sel), /line-height: var\(--control-lh\);/, sel);
  // these two keep their own, larger height
  assert.match(rule('.chip'), /line-height: round\(1\.4em, 2px\);/);
  assert.match(rule('.kbd'), /line-height: round\(1\.5em, 2px\);/);
});

test('at 150% screen scale the segments and tabs give back the pixel their border loses', () => {
  for (const sel of ['\\.seg button', '\\.tab']) {
    const m = css.match(new RegExp(`\\n${sel} \\{[^}]*\\}\\s*@media \\(min-resolution: 1\\.45dppx\\) and \\(max-resolution: 1\\.55dppx\\) \\{\\s*${sel} \\{\\s*padding-bottom: 1\\.34px;`));
    assert.ok(m, `${sel}: after its own rule, so it wins`);
  }
});

test('the bars balance their border, and the page header has whole line heights', () => {
  assert.match(rule('.connbar'), /padding: 1px var\(--space-4\) 0;/);
  assert.match(rule('.statusbar'), /padding: 0 var\(--space-3\) 1px;/);
  assert.match(rule('.page-header h1'), /line-height: round\(1\.15em, 2px\);/);
  assert.match(rule('.page-header .page-sub'), /line-height: round\(1\.5em, 1px\);/);
});

test('text that clips at its own box has room for the tails of g, p, and y', () => {
  assert.match(rule('.titlebar', readCss('shell/titlebar/titlebar.css')), /line-height: 20px;/);
  assert.match(rule('.bw-fill-text', readCss('widgets/basic/styles/inputs.css')), /line-height: 1\.35;/);
});

test('the menu of a dashboard card draws its icon; it does not print the name of the icon', () => {
  const src = readFileSync(new URL('../src/pages/DashboardPage.tsx', import.meta.url), 'utf8');
  assert.match(src, /icon: c\.def\.icon && <Icon name=\{c\.def\.icon\} \/>/);
  assert.doesNotMatch(src, /icon: c\.def\.icon,/);
});

test('Tunables: a long choice ends in an ellipsis with its whole value in the tooltip, and a default value stays in one block', () => {
  assert.match(readCss('components/tunables/styles/editor.css'), /\.tn-edit-cell \.select\.tn-enum \{[^}]*text-overflow: ellipsis;/);
  assert.match(readFileSync(new URL('../src/components/tunables/TunableEditor.tsx', import.meta.url), 'utf8'), /className="select tn-enum" value=\{cur\} title=\{cur \|\| undefined\}/);
  assert.match(readFileSync(new URL('../src/pages/tunables/TunableRow.tsx', import.meta.url), 'utf8'), /<span className="tn-default-value">\{softBreaks\(defaultShort\)\}<\/span>/);
  assert.match(readCss('components/tunables/styles/tree.css'), /\.tn-tree-label \{[^}]*overflow-wrap: break-word;/);
});

test('the names of no-go areas are drawn in the text color, never in the stop color, which reads as the Red alliance', () => {
  const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  assert.match(read('field/keepOutDraw.ts'), /const ink = active \? P\.text : /);
  assert.match(read('autobuilder/canvas/keepOutLayer.ts'), /const tone = L\.active \? C\.P\.text : C\.muted;/);
});
