// Auto Builder field canvas: the field labels (tile labels, the preset's LOAD and HIVE text) go through one deferred
// Placer per frame, and the flush order keeps them under the editing layers.
//
// The canvas code draws on a DOM canvas and cannot be loaded under node --test (the controller's constructor uses
// TypeScript parameter properties, and the field's drawing files import extensionless modules), so this test reads the
// source and checks the order of the calls in each drawing function.  The UI audit checks the result on screen
// (npm run audit:ui --pages autobuilder: no canvas-label-crowded "LOAD", no HIVE label on marks or lines).
// Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, '..', '..', 'src', 'autobuilder', 'canvas', name), 'utf8').replace(/\r\n/g, '\n');
const SRC = read('editorController.ts');
const LAYERS = read('editLayers.ts');
const KEEP_OUTS = read('keepOutLayer.ts');
const PATHS = read('pathLayer.ts');
const AUTO = read('autoLayer.ts');
const HUD = read('hudLayer.ts');

/** The body of a class method (from its signature to the closing brace at two spaces of indentation). */
function method(name) {
  const start = SRC.indexOf(`\n  private ${name}(`);
  assert.ok(start >= 0, `method ${name} exists`);
  const end = SRC.indexOf('\n  }\n', start);
  assert.ok(end > start, `method ${name} ends`);
  return SRC.slice(start, end + 4);
}

/** A top-level function of a layer file (from its signature to the closing brace at column 0). */
function fn(text, name) {
  const start = text.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} exists`);
  const end = text.indexOf('\n}\n', start);
  assert.ok(end > start, `function ${name} ends`);
  return text.slice(start, end + 2);
}

/** Asserts that the snippets appear in this order in the text (each after the one before it). */
function inOrder(text, snippets, what) {
  let at = -1;
  for (const s of snippets) {
    const i = text.indexOf(s, at + 1);
    assert.ok(i > at, `${what}: "${s}" comes after the previous step`);
    at = i;
  }
}

const count = (text, s) => text.split(s).length - 1;

test('the editor keeps one deferred Placer (imported from field/placer) and resets it every frame', () => {
  assert.match(SRC, /import \{[^}]*\bPlacer\b[^}]*\} from '\.\.\/\.\.\/field\/placer';/);
  assert.doesNotMatch(SRC, /import \{[^}]*\bPlacer\b[^}]*\} from '\.\.\/\.\.\/field\/routeDraw';/);
  assert.equal(count([SRC, LAYERS, KEEP_OUTS, PATHS, AUTO, HUD].join('\n'), 'new Placer('), 1, 'one placer for the whole editor, not one per frame or per layer');
  assert.match(SRC, /private readonly placer = new Placer\(1, 1, \{ deferred: true \}\);/);
  assert.match(method('draw'), /const placer = this\.placer\.reset\(this\.w, this\.h\);/);
});

test('draw(): field and preset text go into the placer, and the first flush comes before the editing layers', () => {
  const d = method('draw');
  assert.match(d, /drawField\(ctx, v, m\.tiles, P, project\.frame, placer\)/);
  // the colors are inputs: the frame's palette and the document's token reader
  assert.match(d, /drawOp\(ctx, v, op, 'pedro', rw, rl, \{ P, read: cssVar \}, placer, 30\)/);
  // the text threshold and the shape alpha stay
  assert.match(d, /op\.op !== 'text' \|\| \(fieldPx >= 380 && !said\?\.has\(op\.text\)\)/, 'and a name that a no-go area says already is left out');
  assert.match(d, /ctx\.globalAlpha = 0\.85;/);
  assert.equal(count(d, 'placer.flush()'), 2, 'the first flush and the last one (the route flushes inside drawAuto)');
  inOrder(
    d,
    [
      'this.placer.reset(',
      'notesLayout(ctx, hudNotes(m, C)', // the HUD notes' box, before any label is placed
      'placer.box(notesBox, 2)',
      'drawField(',
      'drawOp(',
      'drawKeepOuts(',
      'drawOtherPaths(ctx, m, m.pm, C, placer)', // the other paths' names are field chips
      'registerEditLayers(m, placer, route)',
      'placer.flush()', // first flush: the field chips
      'drawKeepOutHandles(',
      'drawPath(',
      'drawAuto(ctx, m, m.am, C, scene, placer, route, this.hover)',
      'drawDrafts(',
      'drawLive(',
      'drawHud(ctx, m, C, scene, placer, ',
      'placer.flush()', // last flush
      'this.scene = scene;',
    ],
    'draw()',
  );
});

test('registerEditLayers(): the open path, or each path of the open auto, is registered before the first flush', () => {
  const both = fn(LAYERS, 'registerEditLayers');
  assert.match(both, /if \(m\.pm\) registerPath\(m, m\.pm, placer\);\n  else if \(m\.am\) registerAuto\(m, m\.am, placer, route\);/);
  const path = fn(LAYERS, 'registerPath');
  const auto = fn(LAYERS, 'registerAuto');
  const r = path + auto;
  for (const part of [path, auto]) assert.match(part, /placer\.path\(pts, false, OVER_WT\)/);
  // a line drawn over the chips later costs more than a field chip may (it moves or is left out)
  const wt = Number(/const OVER_WT = (\d+(?:\.\d+)?);/.exec(LAYERS)?.[1]);
  assert.ok(wt * 0.5 > 3, 'crossing the path costs more than a field chip may cost');
  // the rotation knobs (stem and knob) and the robots drawn later are registered too
  assert.match(r, /placer\.line\(cx, cy, kx, ky, OVER_WT\)/);
  assert.match(r, /placer\.block\(kx, ky, 8\)/);
  for (const part of [path, auto]) assert.ok(part.includes('registerFootprint(placer'), 'robot footprints are registered');
  assert.ok(path.includes('pm.curve') && auto.includes('am.tl.drives'), 'both the path and the auto are covered');
});

test('drawKeepOuts(): outlines and name boxes are registered; the handles draw after the first flush', () => {
  const k = fn(KEEP_OUTS, 'drawKeepOuts');
  assert.match(k, /placer\.path\(poly\.flat\(\), true, 0\.6\)/);
  assert.match(k, /placer\.soft\(circle\.x, circle\.y, circle\.r/);
  // the no-go names are chips placed by the placer (their box is the hit area) and report to the UI audit
  assert.match(k, /placer\.label\(\{/);
  assert.match(k, /group: 'ab:keepOut'/);
  assert.match(k, /keep: k\.id === sel\?\.id/);
  assert.match(k, /body\.box = \{ x: box\.x, y: box\.y, w: chip\.w, h: chip\.h \}/);
  assert.match(k, /drawChipText\([^;]*src: 'ab:keepOut'/);
  // the handles are not drawn here (they would sit under the field chips), only kept free of them
  assert.ok(!k.includes('drawKnob(') && !k.includes('scene.points.push'), 'no handle drawing in drawKeepOuts');
  assert.match(k, /placer\.block\(p\.x, p\.y/);
  const h = fn(KEEP_OUTS, 'drawKeepOutHandles');
  assert.ok(h.includes('drawKnob(') && h.includes("kind: 'keepOutHandle'") && h.includes('PRIORITY.keepOutHandle'));
});

test('drawAuto(): the route uses the frame placer and flushes right after drawRoute, before reading its hits', () => {
  const a = fn(AUTO, 'drawAuto');
  assert.ok(!a.includes('new Placer('), 'no placer of its own');
  assert.match(a, /\{ view: m\.view, colors: RC, placer, labels: fieldPx >= 300, small: fieldPx < 220 \}/);
  inOrder(a, ['drawRoute(', 'placer.flush()', 'hits = r.hits;'], 'drawAuto()');
  // the starting pose (draggable) and the robot draw after the route labels
  inOrder(a, ['placer.flush()', 'am.doc.startingPose', 'drawFootprint('], 'drawAuto() layers');
});

test('drawHud(): the notes, legends, and readout register their boxes', () => {
  const h = fn(HUD, 'drawHud');
  assert.match(h, /placer\.box\(b, 2\)/);
  assert.match(h, /hud\(drawNotes\(/);
  assert.match(h, /hud\(drawSpeedLegend\(/);
  assert.match(h, /drawLegend\([^;]*\{ placer, view: m\.view \}\)\);/, 'the legend knows the field, so it goes beside it');
  assert.match(h, /drawInfoBox\([^;]*P, \{ placer \}\);/);
});
