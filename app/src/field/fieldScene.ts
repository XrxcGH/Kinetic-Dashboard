// The static layers of a field drawing, in one place for every view that draws them: the tile
// field, the field preset's drawing, the Auto Builder project's no-go areas, the robot's field overlays, paths, and
// planned routes, in the screen's order and with the screen's label priorities.  The Field widget (and the Autos &
// Field page, which shows the same FieldView) draws these, then its live layers (hover, markers, trails, robots,
// measure, info box, legend) over them; the route sheet export (field/fieldSheet.ts) draws the same scene from a ready
// plan.  So the collision-aware label layout (Placer, tile bands, halo chips) is the same by construction.
//
// Colors are inputs: SceneColors comes from the document's styles on screen (FieldView builds it) and from
// exportPalette(theme, accent) in an export.  Nothing here reads the document's styles.
import type { FieldOp } from '@shared/protocol';
import { resolveColorWith } from '../lib/canvas';
import { drawField, poly } from './fieldDraw';
import { FIELD_TILE_BAND, fromFrame, makeView, toScreen, type Frame, type Rotation, type View } from './fieldView';
import { drawOp, type FieldColors } from './overlayDraw';
import { Placer } from './placer';
import { drawKeepOutAreas } from './keepOutDraw';
import type { FieldPreset } from './presets';
import type { FieldKeepOut } from './projectInfo';
import type { LegendKind } from './routeLegend';
import type { RouteColors } from './routeColors';
import { drawRoute, type RouteDrawInput, type RouteHit } from './routeDraw';

/** Field side (px) under which labels, drive-leg numbers, counts, and the legend are left out (shapes stay). */
export const SMALL_FIELD = 220;
/** Field side (px) from which step labels (and no-go area names) are drawn. */
export const LABEL_FIELD = 260;
/** Field scale (px per inch) from which a preset's text is drawn (about 500 px of field); its shapes always are. */
const PRESET_TEXT_SCALE = 3.5;

/** One field overlay (topic kind 'field'), already parsed: its ops in its frame. */
export interface OverlayDraw {
  ops: readonly FieldOp[];
  frame: Frame;
}

/** One path (topic kind 'path'): x, y pairs in its frame. */
export interface PathDraw {
  pts: readonly number[];
  frame: Frame;
  /** The topic's color ("--accent" or any CSS color); none: series color index + 1. */
  color?: unknown;
  /** The path's place in the view's path list (its default series color). */
  index: number;
}

/** The Auto Builder project's no-go areas, as the view shows them. */
export interface KeepOutScene {
  areas: readonly FieldKeepOut[];
  /** The alliance the field shows. */
  alliance: 'red' | 'blue';
  /** AUTO is on (or no OpMode runs: the planning view); false during TeleOp. */
  autoNow: boolean;
}

export interface FieldScene {
  /** Field size (in) and tiles per side. */
  S: number;
  tiles: number;
  /** The readout frame: where the origin and axes are drawn. */
  frame: Frame;
  rot: Rotation;
  mirror: boolean;
  /** The field drawing (always a built-in preset in exports), or null for plain tiles. */
  preset: FieldPreset | null;
  /** The robot footprint (in) for robot ops without a size of their own. */
  robotW: number;
  robotL: number;
  /** No-go areas, or null when they are off or the project is for another field size. */
  keepOuts: KeepOutScene | null;
  overlays: OverlayDraw[];
  paths: PathDraw[];
  /** Planned routes, already resolved (frame, ink, robot size, current step, pulse). */
  routes: RouteDrawInput[];
  /** The legend's path ink (the first route's), for the caller's legend. */
  legendInk: string;
}

/** The colors of a scene: the Palette and token reader (FieldColors), the route colors, and the series colors. */
export interface SceneColors extends FieldColors {
  RC: RouteColors;
  /** Graph-line colors: a path without a color of its own takes series[(index + 1) % n]. */
  series: readonly string[];
}

export interface SceneOut {
  placer: Placer;
  /** The route hover targets, one list per route; the badge spots are added when the placer flushes. */
  hits: RouteHit[][];
  /** The kinds the routes drew (for the legend). */
  legendKinds: Set<LegendKind>;
}

/** The view the widget and the export both use: the field square as large as fits, tile labels in bands outside it. */
export function sceneView(w: number, h: number, scene: Pick<FieldScene, 'S' | 'rot' | 'mirror'>): View {
  return makeView(w, h, scene.S, scene.rot, scene.mirror, 10, FIELD_TILE_BAND);
}

/** The deferred placer of one frame (labels placed at flush, highest priority first); `reuse` keeps its records. */
export function makeFramePlacer(w: number, h: number, reuse?: Placer | null): Placer {
  return (reuse ?? new Placer(w, h, { deferred: true })).reset(w, h);
}

/**
 * Draws the static layers: field, preset, no-go areas, overlays, paths, and routes, in that order, registering
 * everything in `placer` and queueing their labels there.  The caller draws its own layers on top and then calls
 * placer.flush() (the labels go last, over every layer).
 */
export function drawFieldScene(
  ctx: CanvasRenderingContext2D,
  v: View,
  colors: SceneColors,
  placer: Placer,
  scene: FieldScene,
  o: { labels: boolean; small: boolean },
): SceneOut {
  const { P, read, RC, series } = colors;
  const S = v.S;
  drawField(ctx, v, scene.tiles, P, scene.frame, placer);
  if (scene.preset) {
    // Text only where it is readable; shapes always.
    const labels = v.scale >= PRESET_TEXT_SCALE;
    // a no-go area on the same thing already says its name ("HIVE"): once is enough
    const said = scene.keepOuts && S * v.scale >= LABEL_FIELD ? new Set(scene.keepOuts.areas.filter((k) => k.enabled).map((k) => k.name.trim())) : null;
    for (const op of scene.preset.ops) if (op.op !== 'text' || (labels && !said?.has(op.text))) drawOp(ctx, v, op, 'pedro', scene.robotW, scene.robotL, colors, placer, 30);
  }

  // no-go areas under everything the robot sends
  const ko = scene.keepOuts;
  if (ko) drawKeepOutAreas(ctx, v, ko.areas, { P, placer, alliance: ko.alliance, autoNow: ko.autoNow, labels: S * v.scale >= LABEL_FIELD });

  for (const ov of scene.overlays) for (const op of ov.ops) drawOp(ctx, v, op, ov.frame, scene.robotW, scene.robotL, colors, placer, 40);

  for (const p of scene.paths) {
    const pts = p.pts;
    if (pts.length < 4) continue;
    const conv: number[] = [];
    const scr: number[] = [];
    for (let k = 0; k + 1 < pts.length; k += 2) {
      const q = fromFrame(p.frame, S, pts[k], pts[k + 1]);
      conv.push(...q);
      scr.push(...toScreen(v, q[0], q[1]));
    }
    placer.path(scr, false, 0.8);
    ctx.save();
    ctx.strokeStyle = resolveColorWith(read, p.color, series.length ? series[(p.index + 1) % series.length] : P.alt);
    ctx.lineWidth = 2.5;
    ctx.setLineDash([8, 5]);
    poly(ctx, v, conv, false);
    ctx.stroke();
    ctx.restore();
  }

  // planned routes: above overlays and paths, below everything the caller draws next
  const hits: RouteHit[][] = [];
  const legendKinds = new Set<LegendKind>();
  for (const input of scene.routes) {
    const r = drawRoute(ctx, input, { view: v, colors: RC, placer, labels: o.labels, small: o.small });
    // the list fills up at flush (badge spots), so keep the list itself
    hits.push(r.hits);
    r.kinds.forEach((k) => legendKinds.add(k));
  }
  return { placer, hits, legendKinds };
}
