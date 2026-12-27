// Field colors as inputs and the shared scene (task T9a).  The field drawing files, routeDraw.ts,
// fieldScene.ts, and the Field widget draw on a DOM canvas and cannot be loaded under node --test, so this test reads
// their source: no live-theme read is left on the scene path (the extended grep of section 8.3), and every caller
// passes its colors.  That the drawing did not change is checked in a browser: scripts/ui-audit/field-parity.mjs
// (canvas items against a capture, and the widget path against the export path).
// Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = (rel) => readFileSync(join(here, '..', 'src', rel), 'utf8').replace(/\r\n/g, '\n');
/** The field's geometry, label layout, and drawing helpers. */
const VIEW_FILES = ['fieldView', 'labelCands', 'placer', 'fieldInk', 'fieldText', 'fieldDraw', 'robotDraw', 'targetLegend', 'overlayDraw'];
const VIEW = VIEW_FILES.map((f) => src(`field/${f}.ts`)).join('\n');
const ROUTE_FILES = ['routeDraw', 'routeColors', 'routeShapes', 'routeLegend'];
const ROUTE = ROUTE_FILES.map((f) => src(`field/${f}.ts`)).join('\n');
const SCENE = src('field/fieldScene.ts');
const WIDGET = ['FieldWidget.tsx', 'fieldFrame.ts', 'fieldRobots.ts', 'fieldMarks.ts', 'fieldReadout.ts', 'fieldTopics.ts'].map((f) => src(`widgets/special/${f}`)).join('\n');
const EDITOR = ['editorController', 'editLayers', 'keepOutLayer', 'pathLayer', 'autoLayer', 'draftLayer', 'hudLayer'].map((f) => src(`autobuilder/canvas/${f}.ts`)).join('\n');
const count = (text, s) => text.split(s).length - 1;

/** The body of a top-level function (from its signature to the closing brace at column 0). */
function fn(text, name) {
  const at = text.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `${name} exists`);
  return text.slice(at, text.indexOf('\n}\n', at) + 2);
}

test('no live-theme read on the scene path (extended grep, R6)', () => {
  for (const [name, text] of [
    ...VIEW_FILES.map((f) => [`${f}.ts`, src(`field/${f}.ts`)]),
    ...ROUTE_FILES.map((f) => [`${f}.ts`, src(`field/${f}.ts`)]),
    ['fieldScene.ts', SCENE],
  ]) {
    for (const bad of ['cssVar(', 'SERIES_COLORS', 'seriesColor(', 'palette()']) assert.equal(count(text, bad), 0, `${name} has no ${bad}`);
    assert.doesNotMatch(text, /(^|[^A-Za-z])resolveColor\(/, `${name} has no bare resolveColor(`);
    assert.doesNotMatch(text, /^import \{[^}]*\} from '\.\.\/lib\/theme';/m, `${name} imports no runtime value from lib/theme`);
  }
  assert.equal(count(ROUTE, 'document.'), 0, 'the route drawing files never touch the document');
  assert.equal(count(SCENE, 'document.'), 0, 'fieldScene.ts never touches the document');
  // the field drawing files: the theme only in speedColor (live trails and the Auto Builder); the text-size cache watches font
  // loading (document.fonts), which is not a color
  const speed = fn(VIEW, 'speedColor');
  const rest = VIEW.replace(speed, '').replace(/document\.fonts/g, '');
  assert.equal(count(rest, 'document.'), 0, 'the field drawing files read the document only in speedColor (and the font-load state)');
  assert.match(speed, /document\.documentElement\.dataset\.theme/);
});

test('the helpers take their colors: no palette() default, P in RobotStyle, FieldColors in drawOp', () => {
  assert.match(VIEW, /export function drawField\(ctx: CanvasRenderingContext2D, v: View, tiles: number, P: Palette, /);
  assert.match(VIEW, /anchor: 'bl' \| 'tl' \| 'tr' \| 'br',\n  P: Palette,\n/, 'drawInfoBox takes P with no default');
  assert.match(VIEW, /export interface RobotStyle \{\n  color: string;\n[^}]*\n  P: Palette;/);
  assert.match(fn(VIEW, 'drawOp'), /colors: FieldColors,/);
  assert.match(fn(VIEW, 'drawOp'), /resolveColorWith\(read, /);
  // the field mat, tiles, and seams come from the palette
  const field = fn(VIEW, 'drawField');
  for (const k of ['P.fieldBg', 'P.fieldTile', 'P.fieldLine']) assert.ok(field.includes(k), `drawField uses ${k}`);
  // routeColors reads only through its reader, keyed on the reader, the theme, and the palette
  const rc = fn(ROUTE, 'routeColors');
  assert.match(rc, /^function routeColors\(P: Palette, read: TokenReader, theme: ThemeName\): RouteColors/);
  assert.match(rc, /read\(name\)/);
  assert.match(ROUTE, /import type \{ ThemeName \} from '\.\.\/lib\/theme';/);
});

test('Placer.placedBoxes is dev-only', () => {
  assert.match(VIEW, /const RECORD_PLACED = import\.meta\.env\.DEV;/);
  assert.match(VIEW, /placedBoxes\(\): PlacedBox\[\] \{\n    return RECORD_PLACED \? [^:]+ : \[\];/);
});

test('fieldScene.ts keeps the layer rule: only field/, lib/, and @shared imports', () => {
  const imports = [...SCENE.matchAll(/^import [^;]* from '([^']+)';/gm)].map((m) => m[1]);
  assert.ok(imports.length > 0);
  for (const from of imports) assert.ok(/^(\.\/|\.\.\/lib\/|@shared\/)/.test(from), `fieldScene.ts imports ${from}`);
  for (const name of ['export function drawFieldScene(', 'export function sceneView(', 'export function makeFramePlacer(', 'export interface FieldScene', 'export interface SceneColors']) {
    assert.ok(SCENE.includes(name), `fieldScene.ts has ${name}`);
  }
  // the screen's order: field, preset, no-go areas, overlays, paths, routes
  const body = fn(SCENE, 'drawFieldScene');
  let at = -1;
  for (const s of ['drawField(', "drawOp(ctx, v, op, 'pedro'", 'drawKeepOutAreas(', 'drawOp(ctx, v, op, ov.frame', 'placer.path(scr, false, 0.8)', 'drawRoute(']) {
    const i = body.indexOf(s, at + 1);
    assert.ok(i > at, `drawFieldScene: ${s} in order`);
    at = i;
  }
});

test('FieldView draws its static layers through drawFieldScene, with the document colors as inputs', () => {
  assert.equal(count(WIDGET, 'drawFieldScene('), 1);
  for (const gone of ['drawField(', 'drawOp(', 'drawRoute(', 'drawKeepOutAreas(', 'resolveColor(']) assert.equal(count(WIDGET.replace(/drawFieldScene\(/g, ''), gone), 0, `FieldWidget calls no ${gone}`);
  assert.match(WIDGET, /const colors: SceneColors = \{ P, read: cssVar, RC: routeColors\(P, cssVar, useTheme\.getState\(\)\.theme\), series: SERIES_COLORS \};/);
  // SERIES_COLORS is read once, into the colors (the live layers use colors.series)
  assert.equal(count(WIDGET.replace(/^import .*$/gm, '').replace(/^\s*\/\/.*$/gm, ''), 'SERIES_COLORS'), 1);
  // every robot gets the palette
  const robots = [...WIDGET.matchAll(/drawRobot\(ctx, v, [^{]*\{([^}]*)\}/g)].map((m) => m[1]);
  // the start ghost, the actual pose, the other robots, the main robot, and the vision ghost
  assert.equal(robots.length, 5, 'five drawRobot calls');
  for (const r of robots) assert.match(r, /(^|[\s,])P,/);
  // the stretched-drawing fix stays: measure and redraw in a layout effect and from a ResizeObserver
  assert.match(WIDGET, /const fitCanvas = \(\) => \{/);
  assert.match(WIDGET, /useLayoutEffect\(\(\) => fitRef\.current\(\)\);/);
  assert.match(WIDGET, /new ResizeObserver\(\(\) => fitRef\.current\(\)\)/);
  // the parity hook only in dev builds
  assert.match(WIDGET, /if \(import\.meta\.env\.DEV\) void import\('\.\.\/\.\.\/field\/fieldParity\.dev'\);/);
});

test('the Auto Builder passes its colors at every changed call site (plan P6, R8)', () => {
  assert.equal(count(EDITOR, 'routeColors(P, cssVar, useTheme.getState().theme)'), 2);
  assert.equal(count(EDITOR, 'routeColors(P)'), 0);
  assert.match(EDITOR, /drawOp\(ctx, v, op, 'pedro', rw, rl, \{ P, read: cssVar \}, placer, 30\)/);
  assert.match(EDITOR, /drawRobot\([^;]*\{ color: ghost \? C\.ink : C\.live, P: C\.P, /);
});

test('the parity harness is in place', () => {
  const dev = src('field/fieldParity.dev.ts');
  assert.match(dev, /__kineticFieldParity = fieldParity;/);
  assert.match(dev, /exportPalette\(theme\)/);
  assert.match(dev, /drawFieldScene\(/);
  const script = new URL('../scripts/ui-audit/field-parity.mjs', import.meta.url);
  assert.ok(existsSync(script));
  assert.match(readFileSync(script, 'utf8'), /__kineticFieldParity\(t\)/);
});
