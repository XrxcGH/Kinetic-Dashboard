// The 3D Field page's layout (pages/field3d/field3d.css): beside the view (the wide page area), the side column adds no
// height to the grid row (size containment) and scrolls on its own, so a long side panel (a long Points of interest
// list, the layers) never stretches the 3D view and its WebGL canvas; its panels keep their own height (flex: none)
// instead of being squeezed. Under the view (the narrow page area) nothing of this applies. The 3D Field widget has
// its own classes (f3w-*), so none of these rules reach it. Text checks on the stylesheet.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8').replace(/\r\n/g, '\n');
const CSS = read('src/pages/field3d/field3d.css').replace(/\/\*[\s\S]*?\*\//g, '');

/** The body of the first `@container f3-page (min-width: ...)` block (braces balanced). */
function wideBlock() {
  const at = CSS.search(/@container f3-page \(min-width: \d+px\)/);
  assert.ok(at >= 0, 'field3d.css has the wide container query');
  const open = CSS.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < CSS.length; i++) {
    if (CSS[i] === '{') depth++;
    else if (CSS[i] === '}' && --depth === 0) return CSS.slice(open + 1, i);
  }
  throw new Error('unbalanced container query');
}

/** The declarations of `selector`'s first rule in `src` (null when there is none). */
function rule(src, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&');
  const m = new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^}]*)\\}`).exec(src);
  return m ? m[1] : null;
}

test('wide page area: the side column adds no height to the row and scrolls on its own', () => {
  const wide = wideBlock();
  const side = rule(wide, '.f3-side');
  assert.ok(side, 'the wide container query styles .f3-side');
  assert.match(side, /contain:\s*size\b/, 'size containment: the row height comes from the view card alone');
  assert.match(side, /overflow-y:\s*auto\b/, 'the side column scrolls when it is taller than the row');
  const kids = rule(wide, '.f3-side > *');
  assert.ok(kids && /flex:\s*none\b/.test(kids), 'the side panels keep their own height in the scrolling column');
});

test('the 3D view still fills its card, and the body row is not sized by its content', () => {
  const view = rule(CSS, '.f3-view');
  assert.ok(view, '.f3-view rule');
  assert.match(view, /flex:\s*1 1 auto\b/);
  assert.match(view, /min-height:\s*320px\b/);
  const body = rule(CSS, '.f3-body');
  assert.ok(body && /min-height:\s*0\b/.test(body));
});

test('narrow page area: the side column is not contained (it stacks under the view at its full height)', () => {
  const count = (s) => (s.match(/contain:\s*size\b/g) || []).length;
  assert.equal(count(CSS), count(wideBlock()), 'size containment only in the wide container query');
});

test('the 3D Field widget keeps its own classes (the page layout rules never reach it)', () => {
  const widget = read('src/widgets/special/Field3dWidget.tsx');
  assert.doesNotMatch(widget, /className="[^"]*\bf3-(?:side|body|view|view-card)\b/);
});
