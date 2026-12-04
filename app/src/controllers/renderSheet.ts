// Controller PNG sheet (CONTROLLERS-SPEC section 7.3): the SheetAdapter the export button and dialog use
// (controllerSheetAdapter), drawn on a canvas from the pure layout in sheetLayout.ts.  The diagram is the same
// buildDiagramScene primitives the page draws (screen: false: no live layers), so the PNG has the page's callout boxes
// and wrapping.  Colors come from exportPalette(theme, theme colors) only: each CSS variable name (diagram roles through
// diagramStyle.ts) is resolved with its read(); the document's styles are never read.  Browser only.
//
// Data: the Controllers page registers what it shows with setControllerSheetSource(); with nothing registered the sheet
// shows an Xbox pad with "No action labels yet".
import type { SheetAdapter, ExportTheme, RenderScale } from '../components/export/types';
import { exportTeamLine, exportThemeColors } from '../components/export/exportOptions';
import { auditDot, auditFrame, auditText } from '../lib/canvasAudit';
import { exportPalette } from '../lib/exportPalette';
import { createExportCanvas } from '../lib/pngExport';
import { FAMILIES } from './families.ts';
import { DEFAULT_ROLES, ALL_TELEOPS } from './bindingsModel.ts';
import {
  CONTROLLER_SHEET_DEFAULTS, drewSceneExactly, layoutSheet, paintSheet, sheetFileName, sheetFont, sheetInput, sheetTitle,
  type ControllerSheetData, type ControllerSheetOptions, type SheetFont, type SheetLayout, type SheetMeasure,
} from './sheetLayout.ts';

export type { ControllerSheetData, ControllerSheetOptions, SheetPadData, SheetPads } from './sheetLayout.ts';

// ------------------------------------------------------------------------------------------------ data source

type SheetSource = () => ControllerSheetData | null;
let source: SheetSource | null = null;

/**
 * The Controllers page calls this with a getter for the map and pads it shows (resolved families, merged bindings);
 * the returned function unregisters it (only when it is still the registered one).
 */
export function setControllerSheetSource(get: SheetSource | null): () => void {
  source = get;
  return () => {
    if (source === get) source = null;
  };
}

/** No page data: the default map, an Xbox pad per slot, and no labels. */
export function emptySheetData(): ControllerSheetData {
  return {
    mapName: ALL_TELEOPS,
    pads: {
      1: { role: DEFAULT_ROLES[1], family: FAMILIES.xbox, bindings: [] },
      2: { role: DEFAULT_ROLES[2], family: FAMILIES.xbox, bindings: [] },
    },
  };
}

function currentData(): ControllerSheetData {
  try {
    return source?.() ?? emptySheetData();
  } catch {
    return emptySheetData();
  }
}

// ------------------------------------------------------------------------------------------------ fonts and measuring

const FONT_FACES: readonly [SheetFont, number][] = [
  ['head', 800],
  ['ui', 400],
  ['ui', 600],
  ['ui', 700],
  ['mono', 400],
];

/** Waits for the bundled families (Archivo, Inter, Spline Sans Mono) so measuring and drawing use them. */
export async function sheetFontsReady(): Promise<void> {
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
  if (!fonts) return;
  try {
    await Promise.all(FONT_FACES.map(([f, w]) => fonts.load(sheetFont(16, w, f))));
    await fonts.ready;
  } catch {
    // a font that cannot load falls back to the next family in the stack; the sheet still draws
  }
}

let measureCtx: CanvasRenderingContext2D | null = null;

/** measureText in the sheet fonts (one offscreen context, so measuring never touches the drawing context). */
const measure: SheetMeasure = (text, size, weight, font) => {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * size * 0.6;
  measureCtx.font = sheetFont(size, weight, font);
  return measureCtx.measureText(text).width;
};

// ------------------------------------------------------------------------------------------------ rendering

/** The layout for these options with the page's data, the team line, and today's date. */
export function controllerSheetLayout(opts: ControllerSheetOptions, data: ControllerSheetData = currentData()): SheetLayout {
  return layoutSheet(sheetInput(opts, data, { team: exportTeamLine(), date: new Date() }), measure);
}

/**
 * Draws the sheet.  With `target` (the dialog's in-DOM preview canvas) the canvas is sized to the sheet at `scale` and
 * its text and badges are registered with the UI audit; otherwise a detached export canvas (marked
 * data-kinetic-export) of logical size x scale is returned.
 */
export async function renderControllerSheet(opts: ControllerSheetOptions, theme: ExportTheme, scale: RenderScale, target?: HTMLCanvasElement, data?: ControllerSheetData): Promise<HTMLCanvasElement> {
  await sheetFontsReady();
  const layout = controllerSheetLayout(opts, data ?? currentData());
  let canvas: HTMLCanvasElement;
  let ctx: CanvasRenderingContext2D;
  if (target) {
    canvas = target;
    canvas.width = Math.max(1, Math.round(layout.width * scale));
    canvas.height = Math.max(1, Math.round(layout.height * scale));
    const c = canvas.getContext('2d');
    if (!c) throw new Error('Canvas drawing is not available.');
    ctx = c;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    auditFrame(ctx);
  } else {
    ({ canvas, ctx } = createExportCanvas(layout.width, layout.height, scale));
  }
  const { read } = exportPalette(theme, exportThemeColors());
  // Every name the sheet reads is in the export tables (tests/controllers/sheet.test.mjs); the fallback only guards
  // against a future table gap drawing nothing.
  const color = (name: string) => read(name) || read('--text') || '#000000';
  const drawn = paintSheet(ctx, layout, color, {
    path: (d) => new Path2D(d),
    ...(target
      ? {
          onText: (text: string, x: number, y: number, src: string) => auditText(ctx, text, x, y, src),
          onDot: (x: number, y: number, r: number, src: string) => auditDot(ctx, x, y, r, src),
        }
      : {}),
  });
  if (import.meta.env.DEV) {
    layout.diagrams.forEach((d, i) => {
      if (!drewSceneExactly(drawn[i], d.scene)) throw new Error(`Controller sheet: gamepad ${d.slot} did not draw the scene builder's primitives exactly`);
    });
  }
  return canvas;
}

// ------------------------------------------------------------------------------------------------ the adapter

export const CONTROLLER_SHEET_FIELDS: SheetAdapter<ControllerSheetOptions>['fields'] = [
  {
    key: 'pads',
    label: 'Gamepads',
    kind: 'select',
    choices: [
      { value: 'auto', label: 'Auto' },
      { value: '1', label: 'Gamepad 1' },
      { value: '2', label: 'Gamepad 2' },
      { value: 'both', label: 'Both side by side' },
    ],
  },
  { key: 'title', label: 'Title', kind: 'text' },
  { key: 'robotLine', label: 'Robot and OpMode', kind: 'text' },
  { key: 'date', label: 'Date', kind: 'switch' },
  { key: 'familyInSubtitle', label: 'Controller type in subtitle', kind: 'switch' },
  { key: 'table', label: 'Binding table', kind: 'switch' },
  { key: 'showUnbound', label: 'Show unbound controls', kind: 'switch' },
  { key: 'includeUnconfirmed', label: 'Include unconfirmed guesses', kind: 'switch' },
];

/** The controller sheet: labeled diagrams of one or both pads, with the binding table. */
export const controllerSheetAdapter: SheetAdapter<ControllerSheetOptions> = {
  id: 'controllers',
  title: 'Export controller PNG',
  fields: CONTROLLER_SHEET_FIELDS,
  defaults: { ...CONTROLLER_SHEET_DEFAULTS },
  render: (opts, theme, scale, target) => renderControllerSheet(opts, theme, scale, target),
  fileName: (opts) => sheetFileName(sheetTitle(opts.title, currentData().mapName), exportTeamLine()),
  size: (opts) => {
    const l = controllerSheetLayout(opts);
    return { w: l.width, h: l.height };
  },
};
