// Unit tests for rgbOf in src/field/fieldView.ts (item 10 S5, INTEROP-SPEC §4.4): the color parser behind readableInk
// accepts #rgb, #rgba, #rrggbb, and #rrggbbaa (FieldDraw and FTC Dashboard drawings send #rrggbbaa), plus rgb() and
// rgba(), and gives null for anything else.  fieldView.ts draws on a DOM canvas and imports extensionless modules, so it
// cannot be loaded under node --test: the self-contained function is taken from the file's text, its types stripped
// (node:module stripTypeScriptTypes), and run.  The hex forms agree with canvasOps.ts parseCanvasColor.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCanvasColor } from '../src/field/canvasOps.ts';

const here = dirname(fileURLToPath(import.meta.url));
const VIEW = readFileSync(join(here, '..', 'src', 'field', 'fieldView.ts'), 'utf8').replace(/\r\n/g, '\n');

/** A top-level function of fieldView.ts (from its signature to the closing brace at column 0), as TypeScript text. */
function fnText(name) {
  let at = VIEW.indexOf(`export function ${name}(`);
  if (at < 0) at = VIEW.indexOf(`\nfunction ${name}(`) + 1;
  assert.ok(at > 0, `fieldView.ts has ${name}`);
  return VIEW.slice(at, VIEW.indexOf('\n}\n', at) + 2).replace(/^export /, '');
}

/** The named functions of fieldView.ts run together (with `prelude` first); returns the last one. */
function load(names, prelude = '') {
  const src = prelude + names.map(fnText).join('\n');
  return new Function(`${stripTypeScriptTypes(src)}\nreturn ${names[names.length - 1]};`)();
}

const rgbOf = load(['rgbOf']);

test('#rrggbbaa and #rgba parse to the color, the alpha dropped', () => {
  assert.deepEqual(rgbOf('#4caf507a'), [0x4c, 0xaf, 0x50]);
  assert.deepEqual(rgbOf('#3F51B5FF'), [0x3f, 0x51, 0xb5]);
  assert.deepEqual(rgbOf('#00000000'), [0, 0, 0]);
  assert.deepEqual(rgbOf('#f808'), [0xff, 0x88, 0x00]);
  assert.deepEqual(rgbOf('#ABCD'), [0xaa, 0xbb, 0xcc]);
});

test('#rgb and #rrggbb still parse, with spaces around them', () => {
  assert.deepEqual(rgbOf('#fff'), [255, 255, 255]);
  assert.deepEqual(rgbOf('#102030'), [16, 32, 48]);
  assert.deepEqual(rgbOf('  #102030 '), [16, 32, 48]);
});

test('rgb() and rgba() parse their first three channels', () => {
  assert.deepEqual(rgbOf('rgb(1, 2, 3)'), [1, 2, 3]);
  assert.deepEqual(rgbOf('rgba(10,20,30,0.5)'), [10, 20, 30]);
  assert.deepEqual(rgbOf('rgb(10 20 30 / 50%)'), [10, 20, 30]);
});

test('anything else is null: other hex lengths, bad digits, named colors, hsl(), tokens', () => {
  for (const bad of ['#12', '#12345', '#1234567', '#123456789', '#ggg', '#12345g', 'red', 'hsl(0 0% 0%)', '--accent', '', 'color-mix(in srgb, #fff 50%, transparent)']) {
    assert.equal(rgbOf(bad), null, bad);
  }
});

test('the hex forms agree with parseCanvasColor (the FTC Dashboard canvas parser)', () => {
  for (const c of ['#abc', '#abcd', '#a1b2c3', '#a1b2c3d4', '#FFFFFF80', '#0000']) {
    const p = parseCanvasColor(c);
    assert.ok(p, c);
    assert.deepEqual(rgbOf(c), p.slice(0, 3), c);
  }
});

test('readableInk keeps a #rrggbbaa drawing color (moved toward the text color for contrast), not the text color', () => {
  const readableInk = load(['rgbOf', 'luminance', 'readableInk'], 'const readableCache = new Map();\n');
  // a dark green with an alpha on a white chip: already 4.5:1 or close, so it stays green, never plain black
  const out = readableInk('#1b5e2080', '#ffffff', '#000000');
  assert.notEqual(out, '#000000');
  const [r, g, b] = rgbOf(out);
  assert.ok(g > r && g > b, `${out} is still green`);
  // the same color without the alpha gives the same ink (the alpha is not part of the contrast)
  assert.equal(readableInk('#1b5e20', '#ffffff', '#000000'), out);
  // #rgba too; a color that is not one still falls back to the text color
  assert.notEqual(readableInk('#2a28', '#ffffff', '#000000'), '#000000');
  assert.equal(readableInk('not a color', '#ffffff', '#000000'), '#000000');
});
