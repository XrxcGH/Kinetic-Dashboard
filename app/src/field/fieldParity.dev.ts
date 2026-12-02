// Dev-only parity hook (CONTROLLERS-SPEC 8.3, task T9a).  Loaded only in dev builds (widgets/special/FieldWidget.tsx
// imports it behind import.meta.env.DEV), it sets window.__kineticFieldParity(theme): draws one fixture scene (the
// default field preset, an overlay, a path, and a planned route) at the same logical field size twice, through the
// widget path (the document's colors, as FieldView builds them) and through the export path (exportPalette(theme), a
// detached canvas marked data-kinetic-export), and returns the Placer.placedBoxes() list of each.  The two must be
// equal: the export places every label where the screen does.  app/scripts/ui-audit/field-parity.mjs calls it for the
// ink and paper export themes.
//
// The route sheet (field/fieldSheet.ts, task T9b) renders through the same drawFieldScene; when it lands, the export
// path here should call its renderer instead of drawing the scene itself.
import type { FieldOverlay } from '@shared/protocol';
import { exportMode, type ExportTheme } from '../lib/accent';
import { palette } from '../lib/canvas';
import { exportPalette } from '../lib/exportPalette';
import { cssVar, SERIES_COLORS, useTheme } from '../lib/theme';
import { drawFieldScene, makeFramePlacer, sceneView, SMALL_FIELD, LABEL_FIELD, type FieldScene, type SceneColors } from './fieldScene';
import type { PlacedBox } from './fieldView';
import { DEFAULT_FIELD_PRESET, fieldPreset } from './presets';
import { routeColors } from './routeDraw';
import { parseRoutePlan } from './routePlan';

/** The logical size of both canvases: the route sheet's field panel (CONTROLLERS-SPEC 8.2). */
const SIZE = 1080;
const H = -Math.PI / 2;

/** A route with every step kind that places a label: badges, a count, a step label, a marker, and the park flag. */
const FIXTURE_ROUTE = {
  name: 'Parity fixture',
  frame: 'pedro',
  alliance: 'red',
  robot: { w: 16, l: 17.5 },
  totalSec: 8.4,
  steps: [
    { kind: 'start', pose: [57.924, 9.77, H], t0: 0, t1: 0 },
    { kind: 'score', label: 'Shoot 3 at the UP cell', pose: [57.924, 9.77, H], target: [57.924, 54.156], count: 3, t0: 0, t1: 2.6 },
    { kind: 'drive', path: [57.924, 9.77, 40, 60, 22, 120.5], t0: 2.6, t1: 6.2 },
    { kind: 'intake', label: 'Intake 3 from the loading zone', pose: [22, 120.5, 0.5], count: 3, t0: 6.2, t1: 7.4 },
    { kind: 'wait', pose: [22, 120.5, 0.5], seconds: 0.4 },
    { kind: 'marker', label: 'Gate', pose: [30, 100, 0] },
    { kind: 'park', pose: [22, 120.5, 0.5], t0: 8.0, t1: 8.4 },
  ],
};

const FIXTURE_OVERLAY: FieldOverlay = {
  frame: 'pedro',
  ops: [
    { op: 'circle', x: 100, y: 40, r: 3, color: '--accent', fill: '--accent' },
    { op: 'text', x: 100, y: 48, text: 'Shot spot', color: '--text' },
    { op: 'line', pts: [80, 30, 120, 30], color: '--warn', dash: true },
  ],
};

const FIXTURE_PATH = [100, 20, 110, 60, 96, 100];

function scene(): FieldScene {
  const plan = parseRoutePlan(FIXTURE_ROUTE);
  if (!plan) throw new Error('the parity fixture route does not parse');
  return {
    S: 144,
    tiles: 6,
    frame: 'pedro',
    rot: 0,
    mirror: false,
    preset: fieldPreset(DEFAULT_FIELD_PRESET) ?? null,
    robotW: 18,
    robotL: 18,
    keepOuts: null,
    overlays: [{ ops: FIXTURE_OVERLAY.ops, frame: 'pedro' }],
    paths: [{ pts: FIXTURE_PATH, frame: 'pedro', color: undefined, index: 0 }],
    // the ink is the alliance color of each drawing's own colors (drawWith)
    routes: [{ topic: 'Parity/Route', plan, frame: 'pedro', ink: '', robotW: 18, robotL: 18, current: undefined, pulse: null }],
    legendInk: '',
  };
}

/** Draws the fixture scene with `colors` into `canvas` and returns where its labels went. */
function drawWith(canvas: HTMLCanvasElement, colors: SceneColors): PlacedBox[] {
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2D canvas');
  const sc = scene();
  sc.routes = sc.routes.map((r) => ({ ...r, ink: colors.RC.red }));
  sc.legendInk = colors.RC.red;
  const v = sceneView(SIZE, SIZE, sc);
  const placer = makeFramePlacer(SIZE, SIZE);
  const fieldPx = sc.S * v.scale;
  drawFieldScene(ctx, v, colors, placer, sc, { labels: fieldPx >= LABEL_FIELD, small: fieldPx < SMALL_FIELD });
  placer.flush();
  const r = (x: number) => Math.round(x * 100) / 100;
  return placer.placedBoxes().map((b) => ({ src: b.src, text: b.text, x: r(b.x), y: r(b.y), w: r(b.w), h: r(b.h) }));
}

/** The widget path and the export path of one export theme. */
export function fieldParity(theme: ExportTheme): { widget: PlacedBox[]; sheet: PlacedBox[] } {
  // the widget: the document's colors, built the way FieldView builds them
  const P = palette();
  const widget = drawWith(document.createElement('canvas'), { P, read: cssVar, RC: routeColors(P, cssVar, useTheme.getState().theme), series: SERIES_COLORS });
  // the export: the fixed tables of the export theme, on a detached canvas the UI audit skips
  const xp = exportPalette(theme);
  const out = document.createElement('canvas');
  out.dataset.kineticExport = '1';
  const sheet = drawWith(out, { P: xp.P, read: xp.read, RC: routeColors(xp.P, xp.read, exportMode(theme)), series: xp.series });
  return { widget, sheet };
}

(globalThis as typeof globalThis & { __kineticFieldParity?: typeof fieldParity }).__kineticFieldParity = fieldParity;
