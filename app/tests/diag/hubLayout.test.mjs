// The Hubs card's layout (S2W8): the table or the per-hub blocks are chosen by a size observer on the hubs' box
// (useBoxSize's callback ref measures it whenever it mounts; HubTable returns a state first, and the old [] deps
// observer never saw a box that came later, so the table was always used: it scrolled sideways at 1024x640 at 125 %),
// the table falls back to the blocks when it does not fit, and no hub name, verdict, or serial is split mid-word.
// Checked in the source (tests/diag/useBoxSize.test.mjs runs the hook).  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

/** The body of `function name(` up to the next top-level function. */
function fnBody(src, name) {
  const at = src.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `${name} exists`);
  const next = src.slice(at + 1).search(/\n(export )?function /);
  return next < 0 ? src.slice(at) : src.slice(at, at + 1 + next);
}

test('the size observer lives in HubGrid, which mounts only once there are hubs to show', () => {
  const src = read('widgets/special/HubHealthWidget.tsx');
  const table = fnBody(src, 'HubTable');
  const grid = fnBody(src, 'HubGrid');
  assert.ok(!table.includes('useBoxSize'), 'HubTable returns its states before the box exists');
  assert.match(table, /return <HubGrid rows=\{rows\}/);
  assert.match(grid, /const \[boxRef, size\] = useBoxSize<HTMLDivElement>\(\);/);
  assert.match(grid, /<div ref=\{boxRef\} className=\{.diag-hubs /);
  assert.match(src, /const HUB_TABLE_MIN_PX = 780;/);
  // never the table before the box is measured (size.width 0), and the blocks up to a width where it overflowed
  assert.match(grid, /const wide = size\.width >= HUB_TABLE_MIN_PX && size\.width > overflowAt;/);
  assert.match(grid, /<div ref=\{tableRef\} className="table-box">/);
  assert.match(grid, /box\.scrollWidth > box\.clientWidth \+ 1\) setOverflowAt\(size\.width\)/);
});

test('the narrow form is a list of hubs with name and value pairs (readable by screen readers)', () => {
  const grid = fnBody(read('widgets/special/HubHealthWidget.tsx'), 'HubGrid');
  assert.match(grid, /<ul className="diag-hub-cards" aria-label="Hubs">/);
  assert.match(grid, /<dl className="diag-kv">/);
  for (const k of ['Input', '5 V rail', 'Current', 'Temperature', 'Bulk reads', 'Firmware']) assert.ok(grid.includes(`<dt>${k}</dt>`), k);
  assert.match(grid, /<table className="table diag-hub-table" aria-label="Hubs">/);
});

test('names, verdicts, and serials wrap between words, never mid-letter', () => {
  const css = read('components/diag/diag.css');
  const rule = (sel) => new RegExp(`${sel.replace(/\./g, '\\.')} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
  assert.match(rule('.diag-hub-name'), /overflow-wrap: break-word;/);
  assert.match(rule('.badge.diag-badge'), /overflow-wrap: break-word;/);
  assert.match(rule('.diag-serial'), /white-space: nowrap;/);
  assert.ok(!/overflow-wrap: anywhere/.test(rule('.diag-hub-name') + rule('.badge.diag-badge')));
  // the Serial line itself may wrap after the word "Serial"
  const src = read('widgets/special/HubHealthWidget.tsx');
  assert.match(src, /<span className="hint">\s*Serial <span className="mono diag-serial">/);
});
