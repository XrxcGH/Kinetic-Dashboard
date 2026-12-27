// A control that is selected still shows the keyboard focus: the shadow of "selected" must not win over the focus ring.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const files = fs.readdirSync(SRC, { recursive: true }).map(String).filter((f) => f.endsWith('.css'));
const SELECTED = /\.(?:on|active|selected|is-on)$/;
// Rows and cards that hold the control and never get the focus themselves, and list options reached with the arrow keys.
const NOT_FOCUSED = new Set(['.ab-ko-item.selected', '.ab-row.active', '.poi-row.selected', '.sp-dev.active', '.ctl-combo-list > li.active']);
// Their ring is in another file, which theme.css imports later.
const LATER = new Set(['.tab.active', '.seg button.active']);

test('every selected style with a shadow leaves the focus ring visible', () => {
  const hidden = [];
  let seen = 0;
  for (const f of files) {
    if (f.endsWith('forcedColors.css')) continue; // no shadows there: an outline
    const css = fs.readFileSync(path.join(SRC, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({ sels: sel.split(',').map((s) => s.trim().replace(/\s+/g, ' ')), body }));
    rules.forEach(({ sels, body }, i) => {
      if (!/box-shadow\s*:/.test(body)) return;
      for (const sel of sels) {
        if (!SELECTED.test(sel) || NOT_FOCUSED.has(sel) || LATER.has(sel)) continue;
        seen++;
        // its own ring, or the ring of the same control later in the file with as many classes
        const own = rules.some((r) => r.sels.includes(`${sel}:focus-visible`) && /box-shadow|outline/.test(r.body));
        const base = sel.replace(SELECTED, '');
        const later = rules.slice(i + 1).some((r) => r.sels.includes(`${base}:focus-visible`) && /box-shadow/.test(r.body));
        if (!own && !later) hidden.push(`${f}: ${sel}`);
      }
    });
  }
  assert.ok(seen >= 15, `${seen} selected styles with a shadow`);
  assert.deepEqual(hidden, []);
});

test('a tool chip keeps the ring under the pointer and while it is pressed', () => {
  const css = fs.readFileSync(path.join(SRC, 'components/styles/tool-chips.css'), 'utf8');
  const at = (sel) => css.indexOf(`\n${sel} {`);
  // the same weight as the hover and pressed rules, and after them
  assert.ok(at('.sp-tool:focus-visible:not(:disabled)') > Math.max(at('.sp-tool:hover:not(:disabled)'), at('.sp-tool:active:not(:disabled)')));
  assert.ok(at('.sp-tool.on:focus-visible') > at('.sp-tool:focus-visible:not(:disabled)'));
});

test('the ring of a selected control is not the selected look again', () => {
  const css = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');
  assert.match(css('components/styles/pages.css'), /\.panel-head \.sp-head-btn\.on:focus-visible \{\s*box-shadow: 0 0 0 2px [^;]*, 0 0 0 4px /);
  assert.match(css('pages/settings/settings.css'), /\.settings-preset\.active:focus-visible,\s*\.settings-theme\.active:focus-visible \{\s*box-shadow: [^;]*var\(--focus-ring\);/);
});
