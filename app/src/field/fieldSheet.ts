// Route sheet PNG: renderRouteSheet draws one route from a ready
// RoutePlan (a live route topic, or a .kauto turned into a plan by autobuilder/exportRoutes.ts) on a canvas, with the
// pure layout of fieldSheetLayout.ts; renderContactSheet draws the optional index.png of "Export all".
//
// One drawing code path: the field panel is drawn by the same drawFieldScene the Field widget uses (field/fieldScene.ts),
// at the panel's size with sceneView, so the collision-aware labels (Placer, tile bands, halo chips) are the screen's.
// Colors come from exportPalette(theme, theme colors) only (SceneColors from its read, P, and series; the route colors
// from routeColors(P, read, theme)); nothing here reads the document's styles.  The field drawing is always a built-in
// vector preset (field/presets), never an imported field model (asserted).
//
// No-go areas: the project's (RouteSheetData.keepOuts, in Pedro inches from field/projectInfo.ts) are drawn by the
// scene's own drawKeepOutAreas (field/keepOutDraw.ts: hatched and outlined where they apply, dashed where they do not,
// each named on a chip placed by the sheet's Placer), and the legend lists "No-go area" whenever the sheet draws one.
//
// Layer rule: field/ imports nothing from autobuilder/ or components/; the SheetAdapter that wraps this is
// components/export/routeSheetAdapter.ts.
import { exportMode, type ExportColors, type ExportTheme } from '../lib/accent';
import { auditDot, auditFrame, auditText } from '../lib/canvasAudit';
import { resolveColorWith, type Palette } from '../lib/canvas';
import { exportPalette } from '../lib/exportPalette';
import { fitScale } from '../lib/pngBytes';
import { createExportCanvas } from '../lib/pngExport';
import { plural } from '../lib/text';
import { drawFieldScene, LABEL_FIELD, makeFramePlacer, sceneView, SMALL_FIELD, type FieldScene, type OverlayDraw, type PathDraw, type SceneColors } from './fieldScene';
import {
  COLUMN_W, contactSheetLayout, FIELD_PANEL, layoutRouteSheet, LEGEND_INSET, LEGEND_SCALE, longDate, routeSheetInput, sheetFont, sheetKeepOutScene, type RouteSheetItem,
  type RouteSheetLayout, type RouteSheetOptions, type SheetKeepOuts, type SheetMeasure,
} from './fieldSheetLayout';
import type { Frame, Rotation } from './fieldView';
import { drawRobot } from './robotDraw';
import { FIELD_PRESETS, fieldPreset, type FieldPreset } from './presets';
import { clockGlyph, diamondPath, flagGlyph, pinPath, starPath } from './routeShapes';
import { drawLegend, type LegendKind } from './routeLegend';
import { routeColors, type RouteColors } from './routeColors';
import type { RouteDrawInput } from './routeDraw';
import type { PoseSource, RoutePlanView } from './routePlan';
import type { RouteStepKind } from '@shared/protocol';

/** The preview draws at 0.5; saved and copied images at 1, 2, or 3. */
export type SheetScale = 0.5 | 1 | 2 | 3;

/** The field a sheet is drawn on (the view's settings, or the Auto Builder project's). */
export interface RouteSheetField {
  /** Field side (in) and tiles per side. */
  S: number;
  tiles: number;
  /** A built-in preset id ('plain' or an unknown id: plain tiles). */
  presetId: string | null;
  /** The readout frame (axes and the start line's fallback frame). */
  frame: Frame;
  rot: Rotation;
  mirror: boolean;
  /** Robot footprint (in) when the plan has none of its own. */
  robotW: number;
  robotL: number;
}

/** One sheet's content. */
export interface RouteSheetData {
  /** null: the field (and its overlays and paths) without a route. */
  plan: RoutePlanView | null;
  /** The title when the plan has no name: the topic's last part or the file name. */
  name: string;
  /** The route topic or file (only a key for the route layer). */
  topic: string;
  /** The topic's color (the route ink when the plan has no alliance and no color). */
  color?: unknown;
  field: RouteSheetField;
  overlays?: readonly OverlayDraw[];
  paths?: readonly PathDraw[];
  /** The "<route>Step" progress value ("Include progress"). */
  progress?: number;
  /** The robot's pose now, in the drawing (pedro) frame ("Include robot position now"). */
  robot?: { x: number; y: number; h: number; source: PoseSource } | null;
  /** The project's no-go areas (null or absent: none); sheetKeepOutScene decides whether they show. */
  keepOuts?: SheetKeepOuts | null;
}

/**
 * What every sheet of one export shares: the team line, the theme colors (the resolved `themeColors` setting, a
 * { primary, accent } pair, or a legacy team-color hex; '' = Iris), and the date (null: none).
 */
export interface RouteSheetEnv {
  team: string;
  colors: ExportColors;
  date: Date | null;
}

/** The built-in preset of a sheet, asserted: exports never draw an imported field model. */
export function sheetPreset(id: string | null): FieldPreset | null {
  const p = id ? fieldPreset(id) : undefined;
  if (p && !FIELD_PRESETS.includes(p)) throw new Error('Route sheets draw only the built-in field drawings');
  return p ?? null;
}

const presetName = (p: FieldPreset | null) => p?.name ?? FIELD_PRESETS.find((x) => x.id === 'plain')?.name ?? 'Plain tiles';

/** measureText in the sheet fonts on one context (font saved and restored). */
function measurer(ctx: CanvasRenderingContext2D): SheetMeasure {
  return (text, size, weight, font) => {
    const f = ctx.font;
    ctx.font = sheetFont(size, weight, font);
    const w = ctx.measureText(text).width;
    ctx.font = f;
    return w;
  };
}

/** The route ink: the plan's color, else its alliance color, else the topic color, else the accent. */
function routeInk(data: RouteSheetData, colors: SceneColors): string {
  const { P, read, RC } = colors;
  const plan = data.plan;
  const alliance = plan?.alliance === 'red' ? RC.red : plan?.alliance === 'blue' ? RC.blue : resolveColorWith(read, data.color, P.accent);
  return resolveColorWith(read, plan?.color, alliance);
}

/** The scene of a sheet: the built-in preset, the overlays and paths given, and the one route (no live layers). */
function sheetScene(data: RouteSheetData, opts: RouteSheetOptions, ink: string, preset: FieldPreset | null): FieldScene {
  const f = data.field;
  const audience = opts.orientation === 'audience';
  const routes: RouteDrawInput[] = data.plan
    ? [
        {
          topic: data.topic,
          plan: data.plan,
          frame: data.plan.frame ?? f.frame,
          ink,
          robotW: f.robotW,
          robotL: f.robotL,
          current: opts.includeProgress ? data.progress : undefined,
          pulse: null,
        },
      ]
    : [];
  return {
    S: f.S,
    tiles: f.tiles,
    frame: f.frame,
    rot: audience ? 0 : f.rot,
    mirror: audience ? false : f.mirror,
    preset,
    robotW: f.robotW,
    robotL: f.robotL,
    keepOuts: sheetKeepOutScene(data.keepOuts, opts),
    overlays: [...(data.overlays ?? [])],
    paths: [...(data.paths ?? [])],
    routes,
    legendInk: ink,
  };
}

/** Draws the field panel's scene (and the robot now) into ctx at (0, 0); returns the kinds the route drew. */
function drawPanel(ctx: CanvasRenderingContext2D, scene: FieldScene, colors: SceneColors, robot: RouteSheetData['robot'] | undefined, flush: boolean): Set<LegendKind> {
  const size = FIELD_PANEL;
  const v = sceneView(size, size, scene);
  const placer = makeFramePlacer(size, size);
  const fieldPx = scene.S * v.scale;
  const out = drawFieldScene(ctx, v, colors, placer, scene, { labels: fieldPx >= LABEL_FIELD, small: fieldPx < SMALL_FIELD });
  // sheetKeepOutScene gives keepOuts only when at least one area is on, and drawKeepOutAreas draws every area that is on
  if (scene.keepOuts) out.legendKinds.add('nogo');
  if (robot) {
    const { RC, P, series } = colors;
    const color = robot.source === 'fix' ? RC.fix : robot.source === 'odometry' ? RC.odo : series[0] ?? P.accent;
    drawRobot(ctx, v, robot.x, robot.y, robot.h, {
      color,
      P,
      w: scene.robotW,
      l: scene.robotL,
      dash: robot.source === 'odometry' ? [6, 4] : undefined,
      fillAlpha: robot.source === 'odometry' ? 0.12 : undefined,
      label: 'Robot now',
      placer,
      labelPrio: 100,
    });
    if (robot.source === 'fix') out.legendKinds.add('fix');
    if (robot.source === 'odometry') out.legendKinds.add('odo');
  }
  if (flush) placer.flush();
  return out.legendKinds;
}

/** The legend kinds this sheet will show, from a dry run of the scene on a scratch canvas (nothing is kept). */
function legendKindsOf(scratch: CanvasRenderingContext2D, scene: FieldScene, colors: SceneColors, robot: RouteSheetData['robot'] | undefined): Set<LegendKind> {
  scratch.save();
  try {
    return drawPanel(scratch, scene, colors, robot, false);
  } finally {
    scratch.restore();
  }
}

/** Legend rows drawLegend makes for these kinds (one column: the column is tall enough). */
function legendRowCount(kinds: Set<LegendKind>): number {
  return kinds.size;
}

// ------------------------------------------------------------------------------------------------ chrome

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
}

type ColorOf = (name: string) => string;

/** One step kind's glyph centered at (x, y), about `size` units across (the legend's shapes, scaled). */
function stepGlyph(ctx: CanvasRenderingContext2D, kind: RouteStepKind, x: number, y: number, size: number, ink: string, C: RouteColors, P: Palette, error: boolean) {
  ctx.save();
  ctx.translate(x, y);
  const k = size / 18;
  ctx.scale(k, k);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (kind) {
    case 'drive':
      ctx.strokeStyle = ink;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(-8, 0);
      ctx.lineTo(3, 0);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.moveTo(9, 0);
      ctx.lineTo(2, -5);
      ctx.lineTo(2, 5);
      ctx.closePath();
      ctx.fill();
      break;
    case 'start':
      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, Math.PI * 2);
      ctx.fillStyle = C.panel;
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.lineWidth = 2;
      ctx.stroke();
      // the letter is part of the shape, as on the field (the step text says "Start")
      ctx.fillStyle = C.text;
      ctx.font = sheetFont(10, 800, 'ui');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('S', 0, 0.5);
      break;
    case 'intake':
      diamondPath(ctx, 0, 0, 7);
      ctx.fillStyle = C.intake;
      ctx.fill();
      break;
    case 'score':
      starPath(ctx, 0, 0, 8);
      ctx.fillStyle = C.score;
      ctx.fill();
      break;
    case 'wait':
      clockGlyph(ctx, 0, 0, 14, C.wait, C.panel);
      break;
    case 'park':
      flagGlyph(ctx, -4, 7, 14, ink, C.panel, false, C.panel);
      break;
    case 'end':
      flagGlyph(ctx, -4, 7, 14, ink, C.panel, true, C.panel);
      break;
    case 'marker':
      pinPath(ctx, 0, 6, 12);
      ctx.fillStyle = ink;
      ctx.fill();
      break;
  }
  if (error) {
    // the checker's flag: a small "!" disc at the top right, in the route error color
    ctx.beginPath();
    ctx.arc(8, -8, 5, 0, Math.PI * 2);
    ctx.fillStyle = C.error;
    ctx.fill();
    ctx.strokeStyle = P.panel;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.restore();
}

/** Draws one chrome item (the background is drawn by the caller). */
function paintItem(ctx: CanvasRenderingContext2D, it: RouteSheetItem, color: ColorOf, glyph: (it: Extract<RouteSheetItem, { k: 'glyph' }>) => void, audit: boolean) {
  switch (it.k) {
    case 'rect':
      roundRect(ctx, it.x, it.y, it.w, it.h, it.rx ?? 0);
      if (it.fill) {
        ctx.fillStyle = color(it.fill);
        ctx.fill();
      }
      if (it.stroke) {
        ctx.strokeStyle = color(it.stroke);
        ctx.lineWidth = it.width ?? 1;
        ctx.stroke();
      }
      break;
    case 'dot':
      ctx.beginPath();
      ctx.arc(it.x, it.y, it.r, 0, Math.PI * 2);
      ctx.fillStyle = color(it.fill);
      ctx.fill();
      if (audit) auditDot(ctx, it.x, it.y, it.r, `route-sheet:${it.part}`);
      break;
    case 'glyph':
      glyph(it);
      if (audit) auditDot(ctx, it.x, it.y, it.size / 2, `route-sheet:${it.part}`);
      break;
    case 'text': {
      ctx.font = sheetFont(it.size, it.weight, it.font);
      ctx.fillStyle = color(it.color);
      ctx.textAlign = it.align;
      ctx.textBaseline = 'middle';
      it.lines.forEach((line, i) => {
        const ly = it.y + i * it.lineH + it.lineH / 2;
        ctx.fillText(line, it.x, ly);
        if (audit) auditText(ctx, line, it.x, ly, `route-sheet:${it.part}`);
      });
      break;
    }
  }
}

/** A canvas of the layout's size: the in-DOM preview `target`, or a detached export canvas (data-kinetic-export). */
function sheetCanvas(w: number, h: number, scale: SheetScale, target?: HTMLCanvasElement): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  if (!target) return createExportCanvas(w, h, scale);
  target.width = Math.max(1, Math.round(w * scale));
  target.height = Math.max(1, Math.round(h * scale));
  const ctx = target.getContext('2d');
  if (!ctx) throw new Error('Canvas drawing is not available.');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  auditFrame(ctx);
  return { canvas: target, ctx };
}

// ------------------------------------------------------------------------------------------------ the route sheet

/** The colors of an export theme for a scene: exportPalette's reader, Palette, and series, and the route colors. */
export function sheetColors(theme: ExportTheme, colors: ExportColors): SceneColors {
  const xp = exportPalette(theme, colors);
  return { P: xp.P, read: xp.read, RC: routeColors(xp.P, xp.read, exportMode(theme)), series: xp.series };
}

/** The layout of one sheet (for the size before drawing: fitScale). */
export function routeSheetLayout(data: RouteSheetData, opts: RouteSheetOptions, theme: ExportTheme, env: RouteSheetEnv): RouteSheetLayout {
  const { ctx: scratch } = createExportCanvas(1, 1, 1);
  return prepare(scratch, data, opts, sheetColors(theme, env.colors), env).layout;
}

function prepare(scratch: CanvasRenderingContext2D, data: RouteSheetData, opts: RouteSheetOptions, colors: SceneColors, env: RouteSheetEnv) {
  const preset = sheetPreset(data.field.presetId);
  const ink = routeInk(data, colors);
  const scene = sheetScene(data, opts, ink, preset);
  const robot = opts.includeRobot ? data.robot : null;
  const kinds = legendKindsOf(scratch, scene, colors, robot);
  const input = routeSheetInput(data.plan, opts, {
    name: data.name,
    team: env.team,
    date: env.date,
    frame: data.field.frame,
    presetName: presetName(preset),
    legendRows: legendRowCount(kinds),
  });
  return { layout: layoutRouteSheet(input, measurer(scratch)), scene, ink, robot, kinds };
}

/**
 * Draws one route sheet.  With `target` (the export dialog's in-DOM preview canvas) the canvas is sized to the sheet at
 * `scale` and its text, badges, and glyphs are registered with the UI audit; otherwise a detached export canvas
 * (marked data-kinetic-export) of logical size x scale is returned.  The caller waits for the fonts first.
 */
export function renderRouteSheet(data: RouteSheetData, opts: RouteSheetOptions, theme: ExportTheme, scale: SheetScale, target: HTMLCanvasElement | undefined, env: RouteSheetEnv): HTMLCanvasElement {
  const colors = sheetColors(theme, env.colors);
  const { ctx: scratch } = createExportCanvas(1, 1, 1);
  const { layout, scene, ink, robot, kinds } = prepare(scratch, data, opts, colors, env);
  const { canvas, ctx } = sheetCanvas(layout.width, layout.height, scale, target);
  const { read, P, RC } = colors;
  const audit = !!target;
  const color: ColorOf = (name) => (name === 'route:red' ? RC.red : name === 'route:blue' ? RC.blue : read(name) || P.text);

  // the background (a full fill, which also starts the UI audit's frame for this canvas)
  ctx.fillStyle = color('--bg');
  ctx.fillRect(0, 0, layout.width, layout.height);

  // the field panel, through the same scene code as the Field widget; its labels are placed inside the panel
  ctx.save();
  ctx.translate(layout.field.x, layout.field.y);
  ctx.beginPath();
  ctx.rect(0, 0, layout.field.w, layout.field.h);
  ctx.clip();
  drawPanel(ctx, scene, colors, robot, true);
  ctx.restore();

  // the chrome: header, the column panel with the start line and the step list, and the footer
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const glyph = (it: Extract<RouteSheetItem, { k: 'glyph' }>) => stepGlyph(ctx, it.kind, it.x, it.y, it.size, ink, RC, P, it.error);
  for (const it of layout.items) if (it.part !== 'background') paintItem(ctx, it, color, glyph, audit);

  // the legend, in the column (not over the field): drawLegend in its own sub-rectangle, scaled up for print
  if (layout.legend) {
    ctx.save();
    ctx.translate(layout.legend.x - LEGEND_INSET, layout.legend.y);
    ctx.scale(LEGEND_SCALE, LEGEND_SCALE);
    // a tall area keeps the legend in one column at the top left (its first corner)
    drawLegend(ctx, kinds, ink, RC, P, (layout.legend.w + LEGEND_INSET) / LEGEND_SCALE, 4000, []);
    ctx.restore();
  }
  return canvas;
}

// ------------------------------------------------------------------------------------------------ the contact sheet

/** One thumbnail of the contact sheet: a drawn sheet (any scale) and its name. */
export interface ContactThumb {
  name: string;
  canvas: HTMLCanvasElement;
  /** The sheet's logical size. */
  w: number;
  h: number;
}

/** The contact sheet (index.png): the sheets as thumbnails, 3 per row, with their names. */
export function renderContactSheet(thumbs: readonly ContactThumb[], theme: ExportTheme, scale: SheetScale, env: RouteSheetEnv, target?: HTMLCanvasElement): HTMLCanvasElement {
  const { read, P } = exportPalette(theme, env.colors);
  const { ctx: scratch } = createExportCanvas(1, 1, 1);
  const n = thumbs.length;
  const sub = [plural(n, 'route'), env.team.trim(), env.date ? longDate(env.date) : ''].filter(Boolean).join(' · ');
  const layout = contactSheetLayout('Routes', sub, thumbs.map((t) => t.name), thumbs.map((t) => ({ w: t.w, h: t.h })), measurer(scratch));
  // many routes make a tall index: the scale drops (as fitScale does for every sheet) to stay under the pixel limit
  const fit = scale === 0.5 ? scale : fitScale(layout.width, layout.height, scale);
  const { canvas, ctx } = sheetCanvas(layout.width, layout.height, fit, target);
  const color: ColorOf = (name) => read(name) || P.text;
  ctx.fillStyle = color('--bg');
  ctx.fillRect(0, 0, layout.width, layout.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  thumbs.forEach((t, i) => {
    const b = layout.thumbs[i];
    if (b) ctx.drawImage(t.canvas, b.x, b.y, b.w, b.h);
  });
  for (const it of layout.items) if (it.part !== 'background') paintItem(ctx, it, color, () => {}, !!target);
  return canvas;
}

/** A smaller copy of a drawn sheet for the contact sheet (so the full-size canvas can go). */
export function thumbnailOf(canvas: HTMLCanvasElement, maxW = COLUMN_W): HTMLCanvasElement {
  const k = Math.min(1, maxW / Math.max(1, canvas.width));
  const { canvas: out, ctx } = createExportCanvas(Math.max(1, Math.round(canvas.width * k)), Math.max(1, Math.round(canvas.height * k)), 1);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  return out;
}

