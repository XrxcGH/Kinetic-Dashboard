// Plan objects in the 3D field: the route plan and Auto Builder trajectories as
// ribbons on the floor, keep-outs as translucent volumes, and the shot arc: the 2D plan
// layers of the Field widget, in 3D.
//
// - Trajectories: the planned routes (`field/routePlan.ts` `parseRoutePlan`, resolved the way `field/fieldScene.ts`
//   takes them: a `RouteDrawInput` is a `RouteRibbonInput`) as flat ribbons just above the tiles, one per drive step,
//   with an arrowhead at the end of each. As in `field/routeDraw.ts`: the route's ink; done steps faded; an approximate
//   (nominal) step dashed; a step the checker flagged gets a wider band in the error color under it. The shot arc
//   (`shotArc.ts`) is part of this layer.
// - No-go areas: the Auto Builder project's areas (`useFieldProject`, `keepOutSceneFor`) as translucent volumes with a
//   dashed top edge, with the 2D rules of `field/keepOutDraw.ts`: off areas are skipped; an area that applies now
//   (`keepOutApplies`) is in the stop color, more solid, and outlined on the floor; one that does not is muted and
//   fainter with no floor outline. Its label is the 2D one (`keepOutLabel`: the name with its scope in words).
// - Labels are DOM items, never text in WebGL: `planLabels` lists them with world anchors, and `placePlanLabels`
//   lays them out with `field/placer.ts`'s `Placer` and colors them with fieldInk.ts's `readableInk` (both passed in by the page,
//   because node cannot load placer.ts), so the audit's DOM checks cover them.
// - Every built object is in world coordinates (meters, `sceneFrame.ts`), so a 'pedro' or an 'ftc' plan lands on the
//   same physical field. Colors come from the caller (theme tokens; `planColorsFrom(palette(), routeColors())`).
//
// `trajectoriesLayer` and `keepOutsLayer` are the `LayerImpl` values for the registry ids 'trajectories' and 'keepOuts'
// (`layers.ts`); the 3D page registers them. A builder returns null while it has nothing to draw.
//
// Node-importable: three's DOM-free classes and pure modules only, relative runtime imports with .ts, no DOM.
import {
  BufferGeometry, DoubleSide, Float32BufferAttribute, Group, Line, LineBasicMaterial, LineDashedMaterial, Mesh, MeshBasicMaterial,
  ShapeUtils, Vector2, type Object3D,
} from 'three';
import type { Palette } from '../../lib/canvas.ts';
import type { KeepOutScene } from '../fieldScene.ts';
import type { BoxRect, LabelSpec } from '../placer.ts';
import { keepOutApplies, keepOutLabel, type FieldKeepOut, type FieldProject } from '../projectInfo.ts';
import type { RouteColors } from '../routeColors.ts';
import { framePointToPedro, stepState, type RoutePlanView, type StepState } from '../routePlan.ts';
import type { LayerImpl } from './layers.ts';
import { disposeObject } from './renderer.ts';
import { pedroToWorld, WORLD_PER_INCH, type FieldFrame, type Vec3 } from './sceneFrame.ts';
import { buildShotArcObject, dashPolyline, shotArcApexWorld, shotArcSpec, shotArcColorsFrom, type ShotArcColors, type ShotArcInput, type ShotArcSpec } from './shotArc.ts';

// ---------------------------------------------------------------------------------------------------------------
// Colors (pure)
// ---------------------------------------------------------------------------------------------------------------

export interface PlanColors {
  /** A no-go area that applies now (--stop) and one that does not (--muted). */
  keepOut: string;
  keepOutOff: string;
  /** The label of an area that applies (--text): in the stop color it reads as the Red alliance. */
  keepOutLabel: string;
  /** The band under a step the checker flagged (the route error color). */
  error: string;
  shot: ShotArcColors;
}

/** The plan colors from the theme palette and the route colors (`planColorsFrom(palette(), routeColors())`). */
export function planColorsFrom(P: Pick<Palette, 'text' | 'stop' | 'muted' | 'accent' | 'warn'>, RC?: Pick<RouteColors, 'error'> | null): PlanColors {
  return { keepOut: P.stop, keepOutOff: P.muted, keepOutLabel: P.text, error: RC?.error ?? P.warn, shot: shotArcColorsFrom(P) };
}

// ---------------------------------------------------------------------------------------------------------------
// Ribbons (pure)
// ---------------------------------------------------------------------------------------------------------------

/** One planned route, as `field/fieldScene.ts` takes it (a `RouteDrawInput` fits). */
export interface RouteRibbonInput {
  topic: string;
  plan: RoutePlanView;
  /** The plan's frame, else the topic's meta.frame, else the view's frame. */
  frame: FieldFrame;
  /** Path ink: plan.color, else the alliance color, else the topic or accent color. */
  ink: string;
  /** The "<route>Step" progress value (undefined or < 0 = not running). */
  current?: number | undefined;
}

export interface RibbonOptions {
  /** Ribbon width (in). */
  widthIn?: number;
  /** Height above the tile top (in), under the pose trail (0.3 in). */
  liftIn?: number;
  /** Dash and gap (in) of an approximate step. */
  dashIn?: number;
  gapIn?: number;
  /** A corner's offset is capped at this many half widths (a hairpin does not spike). */
  miterLimit?: number;
}

export const RIBBON_DEFAULTS: Readonly<Required<RibbonOptions>> = { widthIn: 2.5, liftIn: 0.15, dashIn: 10, gapIn: 6, miterLimit: 2 };

/** A done step's opacity (as the 2D route), and a step to come. */
export const RIBBON_DONE_OPACITY = 0.4;
export const RIBBON_OPACITY = 0.85;
/** The error band: this many ribbon widths, this opacity. */
export const RIBBON_ERROR_WIDTH = 2.4;
export const RIBBON_ERROR_OPACITY = 0.7;

/** A triangle list in the world: positions (meters; x, y, z per vertex) and triangle indices. */
export interface TriangleData {
  positions: Float32Array;
  indices: number[];
}

/** A sampled path [x0, y0, x1, y1, ...] in `frame` as Pedro points, without repeated points. */
export function pathToPedro(path: readonly number[], frame: FieldFrame | undefined, S: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < path.length; i += 2) {
    const x = path[i];
    const y = path[i + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const [px, py] = framePointToPedro(frame, S, x, y);
    const n = out.length;
    if (n >= 2 && Math.abs(out[n - 2] - px) < 1e-9 && Math.abs(out[n - 1] - py) < 1e-9) continue;
    out.push(px, py);
  }
  return out;
}

/**
 * The ribbon of a sampled path (in `frame`): two vertices per sample, left then right of the direction of travel, half
 * the width out (mitered at corners, capped by `miterLimit`), `liftIn` above the tiles. `pedro` holds the same vertices
 * as Pedro x, y pairs; `positions` in the world. Two triangles per segment.
 */
export function ribbonVertices(path: readonly number[], frame: FieldFrame | undefined, S: number, opts: RibbonOptions = {}): TriangleData & { pedro: number[] } {
  const o = { ...RIBBON_DEFAULTS, ...opts };
  const p = pathToPedro(path, frame, S);
  const n = p.length >> 1;
  if (n < 2) return { positions: new Float32Array(0), indices: [], pedro: [] };
  const half = o.widthIn / 2;
  const pedro: number[] = [];
  const dir = (i: number): [number, number] => {
    const dx = p[2 * i + 2] - p[2 * i];
    const dy = p[2 * i + 3] - p[2 * i + 1];
    const l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  };
  for (let i = 0; i < n; i++) {
    let nx: number;
    let ny: number;
    let scale = 1;
    if (i === 0 || i === n - 1) {
      const [tx, ty] = dir(i === 0 ? 0 : n - 2);
      nx = -ty;
      ny = tx;
    } else {
      const [ax, ay] = dir(i - 1);
      const [bx, by] = dir(i);
      let mx = -(ay + by);
      let my = ax + bx;
      const ml = Math.hypot(mx, my);
      if (ml < 1e-9) {
        // a full reversal: square off on the incoming side
        mx = -ay;
        my = ax;
      } else {
        mx /= ml;
        my /= ml;
        // the offset along the miter that keeps both edges half a width out: 1 / cos(half the turn)
        const cos = mx * -ay + my * ax;
        scale = Math.min(o.miterLimit, 1 / Math.max(1e-6, cos));
      }
      nx = mx;
      ny = my;
    }
    const x = p[2 * i];
    const y = p[2 * i + 1];
    pedro.push(x + nx * half * scale, y + ny * half * scale, x - nx * half * scale, y - ny * half * scale);
  }
  const positions = new Float32Array(n * 2 * 3);
  for (let v = 0; v < n * 2; v++) {
    const w = pedroToWorld(S, [pedro[2 * v], pedro[2 * v + 1], o.liftIn]);
    positions.set(w, v * 3);
  }
  const indices: number[] = [];
  for (let i = 0; i + 1 < n; i++) {
    const l0 = 2 * i;
    const r0 = l0 + 1;
    const l1 = l0 + 2;
    const r1 = l0 + 3;
    indices.push(l0, r0, l1, r0, r1, l1);
  }
  return { positions, indices, pedro };
}

/** The arrowhead at the end of a path (world; three vertices): tip at the last sample, `lengthIn` long. */
export function ribbonArrowHead(path: readonly number[], frame: FieldFrame | undefined, S: number, opts: RibbonOptions & { lengthIn?: number } = {}): Float32Array | null {
  const o = { ...RIBBON_DEFAULTS, ...opts };
  const p = pathToPedro(path, frame, S);
  const n = p.length >> 1;
  if (n < 2) return null;
  const x = p[2 * n - 2];
  const y = p[2 * n - 1];
  const dx = x - p[2 * n - 4];
  const dy = y - p[2 * n - 3];
  const l = Math.hypot(dx, dy) || 1;
  const tx = dx / l;
  const ty = dy / l;
  const len = opts.lengthIn ?? o.widthIn * 2.4;
  const half = o.widthIn * 1.1;
  const z = o.liftIn + 0.05;
  const bx = x - tx * len;
  const by = y - ty * len;
  const out = new Float32Array(9);
  out.set(pedroToWorld(S, [x, y, z]), 0);
  out.set(pedroToWorld(S, [bx - ty * half, by + tx * half, z]), 3);
  out.set(pedroToWorld(S, [bx + ty * half, by - tx * half, z]), 6);
  return out;
}

/** One drive step's ribbon. */
export interface RibbonSpec {
  topic: string;
  /** The step's index in the plan (matches the progress topic). */
  stepIndex: number;
  stepNumber: number;
  state: StepState;
  nominal: boolean;
  error: boolean;
  color: string;
  opacity: number;
  /** The ribbon (one piece, or one per dash for an approximate step). */
  pieces: TriangleData[];
  /** The error band under it (null when the step is not flagged). */
  errorBand: TriangleData | null;
  arrow: Float32Array | null;
}

/** The ribbons of every drive step of every route, in order. */
export function routeRibbonSpecs(routes: readonly RouteRibbonInput[], S: number, opts: RibbonOptions = {}): RibbonSpec[] {
  const o = { ...RIBBON_DEFAULTS, ...opts };
  const out: RibbonSpec[] = [];
  for (const r of routes) {
    if (!r?.plan) continue;
    for (const s of r.plan.steps) {
      if (s.kind !== 'drive' || !s.path || s.path.length < 4) continue;
      const state = stepState(s.index, r.current);
      const nominal = !!s.nominal;
      const paths = nominal ? dashPolyline(s.path, 2, o.dashIn, o.gapIn) : [s.path];
      const pieces = paths.map((pp) => ribbonVertices(pp, r.frame, S, o)).filter((t) => t.indices.length > 0).map(({ positions, indices }) => ({ positions, indices }));
      if (!pieces.length) continue;
      let errorBand: TriangleData | null = null;
      if (s.error) {
        const e = ribbonVertices(s.path, r.frame, S, { ...o, widthIn: o.widthIn * RIBBON_ERROR_WIDTH, liftIn: o.liftIn * 0.6 });
        errorBand = { positions: e.positions, indices: e.indices };
      }
      out.push({
        topic: r.topic,
        stepIndex: s.index,
        stepNumber: s.number,
        state,
        nominal,
        error: !!s.error,
        color: r.ink,
        opacity: state === 'done' ? RIBBON_DONE_OPACITY : RIBBON_OPACITY,
        pieces,
        errorBand,
        arrow: ribbonArrowHead(s.path, r.frame, S, o),
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// No-go volumes (pure)
// ---------------------------------------------------------------------------------------------------------------

/** The volume's height above the tiles (in): under the walls, over a robot's bumpers. */
export const KEEP_OUT_HEIGHT_IN = 8;
/** The volume's floor above the tile top (in): over the field tape (0.03 in), under the ribbons' error band. */
export const KEEP_OUT_FLOOR_IN = 0.06;
/** Sides of the polygon a circle becomes (as `keepOutDraw.ts` registers it). */
export const KEEP_OUT_CIRCLE_SIDES = 24;
/** Opacity of the volume for an area that applies now and one that does not (the 2D fills are 0.1 and 0.04). */
export const KEEP_OUT_OPACITY = { active: 0.2, inactive: 0.08 } as const;
/** Dash and gap (in) of the top edge. */
export const KEEP_OUT_DASH_IN = [3, 2] as const;

/** The project's no-go areas for a field of side S: null when there is no project or it is for another field size. */
export function keepOutSceneFor(project: Pick<FieldProject, 'keepOuts' | 'fieldSizeIn'> | null | undefined, S: number, alliance: 'red' | 'blue', autoNow: boolean): KeepOutScene | null {
  if (!project || !Array.isArray(project.keepOuts)) return null;
  // the Field widget's rule (widgets/special/fieldConfig.ts keepOutsFit): the sizes agree within half an inch
  if (!(Math.abs(project.fieldSizeIn - S) <= 0.5)) return null;
  return { areas: project.keepOuts, alliance, autoNow };
}

/** An area's outline in Pedro inches (a circle as a polygon); null when it has no usable shape. */
export function keepOutPolygon(k: Pick<FieldKeepOut, 'poly' | 'circle'>, sides = KEEP_OUT_CIRCLE_SIDES): [number, number][] | null {
  let pts: [number, number][];
  if (k.circle) {
    const { x, y, r } = k.circle;
    if (![x, y, r].every(Number.isFinite) || r <= 0) return null;
    pts = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      pts.push([x + Math.cos(a) * r, y + Math.sin(a) * r]);
    }
  } else if (k.poly && k.poly.length >= 3) {
    pts = k.poly.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).map((p) => [p[0], p[1]] as [number, number]);
  } else return null;
  // drop repeated corners (and a closing point equal to the first)
  const out: [number, number][] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > 1e-9 || Math.abs(q[1] - p[1]) > 1e-9) out.push(p);
  }
  while (out.length > 1 && Math.abs(out[0][0] - out[out.length - 1][0]) < 1e-9 && Math.abs(out[0][1] - out[out.length - 1][1]) < 1e-9) out.pop();
  return out.length >= 3 ? out : null;
}

/** The signed area of a polygon (positive when counter-clockwise in its own x, y). */
export function polygonArea(pts: readonly (readonly [number, number])[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

/** The area centroid of a polygon (the vertex mean when it has no area). */
export function polygonCentroid(pts: readonly (readonly [number, number])[]): [number, number] {
  const A = polygonArea(pts);
  if (Math.abs(A) < 1e-9) {
    let x = 0;
    let y = 0;
    for (const p of pts) {
      x += p[0];
      y += p[1];
    }
    return [x / pts.length, y / pts.length];
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    const f = x0 * y1 - x1 * y0;
    cx += (x0 + x1) * f;
    cy += (y0 + y1) * f;
  }
  return [cx / (6 * A), cy / (6 * A)];
}

/** An extruded polygon: the triangles (sides, bottom, top) and the top and bottom outlines (closed: first point last). */
export interface ExtrudedPolygon extends TriangleData {
  /** Triangles of one cap (the top uses the same ones), as indices into the polygon's corners. */
  capTriangles: [number, number, number][];
  topEdge: Float32Array;
  bottomEdge: Float32Array;
}

/**
 * A Pedro polygon (convex or not, either winding) extruded from z0 to z1 inches, in the world. Vertex layout: the n
 * bottom corners, the n top corners, then four per side wall. Caps are triangulated with three's `ShapeUtils`
 * (earcut), so a concave outline gets no triangle outside it.
 */
export function extrudePolygon(polyPedro: readonly (readonly [number, number])[], z0: number, z1: number, S: number): ExtrudedPolygon {
  const n = polyPedro.length;
  const empty = { positions: new Float32Array(0), indices: [], capTriangles: [], topEdge: new Float32Array(0), bottomEdge: new Float32Array(0) };
  if (n < 3) return empty;
  const contour = polyPedro.map((p) => new Vector2(p[0], p[1]));
  const caps = ShapeUtils.triangulateShape(contour, []).map((f) => [f[0], f[1], f[2]] as [number, number, number]);
  const positions = new Float32Array((n * 2 + n * 4) * 3);
  const put = (v: number, x: number, y: number, z: number) => positions.set(pedroToWorld(S, [x, y, z]), v * 3);
  for (let i = 0; i < n; i++) {
    put(i, polyPedro[i][0], polyPedro[i][1], z0);
    put(n + i, polyPedro[i][0], polyPedro[i][1], z1);
  }
  const indices: number[] = [];
  for (const [a, b, c] of caps) {
    indices.push(a, c, b); // bottom
    indices.push(n + a, n + b, n + c); // top
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const v = 2 * n + 4 * i;
    put(v, polyPedro[i][0], polyPedro[i][1], z0);
    put(v + 1, polyPedro[j][0], polyPedro[j][1], z0);
    put(v + 2, polyPedro[j][0], polyPedro[j][1], z1);
    put(v + 3, polyPedro[i][0], polyPedro[i][1], z1);
    indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
  }
  const edge = (z: number) => {
    const e = new Float32Array((n + 1) * 3);
    for (let i = 0; i <= n; i++) e.set(pedroToWorld(S, [polyPedro[i % n][0], polyPedro[i % n][1], z]), i * 3);
    return e;
  };
  return { positions, indices, capTriangles: caps, topEdge: edge(z1), bottomEdge: edge(z0) };
}

/** One no-go volume. */
export interface KeepOutVolumeSpec {
  id: string;
  /** The 2D label: the name with its scope in words. */
  label: string;
  /** It applies to the shown alliance and match period now. */
  active: boolean;
  color: string;
  opacity: number;
  /** The outline in Pedro inches. */
  polygon: [number, number][];
  volume: ExtrudedPolygon;
  /** The label's anchor (world meters): over the area centroid, on the top face. */
  labelAt: Vec3;
}

/** The volumes of the enabled areas (off areas are skipped, as in 2D). */
export function keepOutVolumeSpecs(scene: KeepOutScene | null | undefined, S: number, colors: Pick<PlanColors, 'keepOut' | 'keepOutOff'>, heightIn = KEEP_OUT_HEIGHT_IN): KeepOutVolumeSpec[] {
  if (!scene) return [];
  const out: KeepOutVolumeSpec[] = [];
  for (const k of scene.areas) {
    if (!k || !k.enabled) continue;
    const polygon = keepOutPolygon(k);
    if (!polygon) continue;
    const active = keepOutApplies(k, scene.alliance, scene.autoNow);
    const [cx, cy] = polygonCentroid(polygon);
    out.push({
      id: k.id,
      label: keepOutLabel(k),
      active,
      color: active ? colors.keepOut : colors.keepOutOff,
      opacity: active ? KEEP_OUT_OPACITY.active : KEEP_OUT_OPACITY.inactive,
      polygon,
      volume: extrudePolygon(polygon, KEEP_OUT_FLOOR_IN, heightIn, S),
      labelAt: pedroToWorld(S, [cx, cy, heightIn]),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The scene input and labels (pure)
// ---------------------------------------------------------------------------------------------------------------

/** What the plan layers draw. */
export interface PlanSceneInput {
  /** The field side (in). */
  S: number;
  routes: readonly RouteRibbonInput[];
  /** The no-go areas (`keepOutSceneFor`), or null when they are off or for another field size. */
  keepOuts: KeepOutScene | null;
  /** The shot arc's inputs (`shotArc.ts`), or null for none. */
  shot?: ShotArcInput | null;
  colors: PlanColors;
  ribbon?: RibbonOptions;
  keepOutHeightIn?: number;
}

/** What the plan layers read from the registry's context. */
export interface PlanLayerContext {
  plan: PlanSceneInput;
}

export type PlanLabelKind = 'route' | 'step' | 'keepOut' | 'shot';

/** A label of the plan layers: a DOM item at a world point. */
export interface PlanLabel {
  id: string;
  kind: PlanLabelKind;
  text: string;
  /** The anchor (world meters). */
  at: Vec3;
  /** The thing's color (the chip border; the text is `readableInk` of it). */
  color: string;
  /** Placement order in the placer (higher first; the 2D no-go labels are 35). */
  prio: number;
  /** Always shown: a route's name, and its end. */
  keep?: boolean;
}

/** Label priorities: the current step and the shot arc over route names, over no-go names (as in 2D). */
export const PLAN_LABEL_PRIO: Readonly<Record<PlanLabelKind, number>> = { step: 95, shot: 70, route: 50, keepOut: 35 };

/** The route's name: the plan's, else the topic's last part. */
export function routeName(r: Pick<RouteRibbonInput, 'topic' | 'plan'>): string {
  const n = (r.plan.name ?? '').trim();
  if (n) return n;
  const parts = r.topic.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? r.topic;
}

function stepAnchorWorld(r: RouteRibbonInput, S: number, xy: readonly number[], liftIn: number): Vec3 {
  const [x, y] = framePointToPedro(r.frame, S, xy[0], xy[1]);
  return pedroToWorld(S, [x, y, liftIn]);
}

/** The labels of the plan layers: each route's name at its start, the current step, each no-go area, and the shot arc. */
export function planLabels(input: PlanSceneInput, extra: { shot?: ShotArcSpec | null } = {}): PlanLabel[] {
  const { S, colors } = input;
  const lift = (input.ribbon?.liftIn ?? RIBBON_DEFAULTS.liftIn) + 0.05;
  const out: PlanLabel[] = [];
  for (const r of input.routes) {
    if (!r?.plan) continue;
    const first = r.plan.steps.find((s) => s.anchor);
    if (first?.anchor) out.push({ id: `route:${r.topic}`, kind: 'route', text: routeName(r), at: stepAnchorWorld(r, S, first.anchor, lift), color: r.ink, prio: PLAN_LABEL_PRIO.route, keep: true });
    const cur = r.current;
    if (typeof cur === 'number' && Number.isFinite(cur) && cur >= 0) {
      const at = Math.floor(cur);
      const s = r.plan.steps.find((x) => x.index === at);
      if (s?.anchor) out.push({ id: `step:${r.topic}:${s.index}`, kind: 'step', text: `Step ${s.number} · ${s.text}`, at: stepAnchorWorld(r, S, s.anchor, lift), color: r.ink, prio: PLAN_LABEL_PRIO.step, ...(s.kind === 'end' ? { keep: true } : {}) });
    }
  }
  for (const k of keepOutVolumeSpecs(input.keepOuts, S, colors, input.keepOutHeightIn)) {
    out.push({ id: `keepOut:${k.id}`, kind: 'keepOut', text: k.label, at: k.labelAt, color: k.active ? colors.keepOutLabel : k.color, prio: PLAN_LABEL_PRIO.keepOut });
  }
  const shot = extra.shot !== undefined ? extra.shot : input.shot ? (() => {
    const r = shotArcSpec(input.shot);
    return r.ok ? r.arc : null;
  })() : null;
  if (shot) {
    out.push({ id: 'shot', kind: 'shot', text: shot.label, at: shotArcApexWorld(shot), color: shot.hit ? colors.shot.hit : colors.shot.miss, prio: PLAN_LABEL_PRIO.shot });
  }
  return out;
}

/** A label laid out on the 3D view (CSS px, the view's top left = 0, 0). */
export interface PlacedPlanLabel {
  id: string;
  kind: PlanLabelKind;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Text color (AA on `bg`), chip background, and chip border. */
  ink: string;
  bg: string;
  border: string;
}

/** What `placePlanLabels` needs from the page: placer.ts's `Placer`, fieldInk.ts's `readableInk`, the projection, and a measure. */
export interface PlanLabelTools {
  /** A `Placer` of the view's size (deferred or not). */
  placer: { label(s: LabelSpec): void };
  /** `field/fieldInk.ts` `readableInk`. */
  readableInk(color: string, bg: string, ink: string, min?: number): string;
  /** World (meters) to view CSS px; null when the point is behind the camera. */
  project(world: Vec3): readonly [number, number] | null;
  /** The chip size (CSS px) of a text, padding included. */
  measure(text: string): { w: number; h: number };
  /** The chip background (--panel) and the theme text color (--text). */
  bg: string;
  ink: string;
  /** Text size (px; default 11, the field's smallest label). */
  em?: number;
}

/** Candidate top-left corners around an anchor, best first: above, below, right, left, then the corners. */
export function labelCandidates(ax: number, ay: number, w: number, h: number, gap = 6): [number, number][] {
  return [
    [ax - w / 2, ay - h - gap],
    [ax - w / 2, ay + gap],
    [ax + gap, ay - h / 2],
    [ax - w - gap, ay - h / 2],
    [ax + gap, ay - h - gap],
    [ax - w - gap, ay - h - gap],
    [ax + gap, ay + gap],
    [ax - w - gap, ay + gap],
    [ax - w / 2, ay - h / 2],
  ];
}

/**
 * Lays the labels out with the page's placer: each goes to its best free spot near its projected anchor, or is dropped
 * when there is none. Returns the list the placed labels go in (filled when the placer places them: at once, or at its
 * flush when it is deferred). Labels behind the camera are left out.
 */
export function placePlanLabels(labels: readonly PlanLabel[], tools: PlanLabelTools): PlacedPlanLabel[] {
  const out: PlacedPlanLabel[] = [];
  const em = tools.em ?? 11;
  for (const l of labels) {
    const at = tools.project(l.at);
    if (!at || !Number.isFinite(at[0]) || !Number.isFinite(at[1])) continue;
    const { w, h } = tools.measure(l.text);
    const ink = tools.readableInk(l.color, tools.bg, tools.ink);
    tools.placer.label({
      prio: l.prio,
      w,
      h,
      em,
      group: `field3d:${l.kind}`,
      cands: labelCandidates(at[0], at[1], w, h),
      lineCost: 0.5,
      maxCost: 4,
      keep: l.kind === 'step',
      draw: (box: BoxRect) => {
        out.push({ id: l.id, kind: l.kind, text: l.text, x: box.x, y: box.y, w: box.w, h: box.h, ink, bg: tools.bg, border: l.color });
      },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The objects (three.js; no DOM)
// ---------------------------------------------------------------------------------------------------------------

/** Data on each plan layer's group (`object.userData`), for labels. */
export interface PlanLayerUserData {
  labels: PlanLabel[];
  key: string;
}

function triangleMesh(t: TriangleData, color: string, opacity: number, name: string): Mesh {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(t.positions, 3));
  g.setIndex(t.indices);
  g.computeBoundingSphere();
  const m = new MeshBasicMaterial({ color, transparent: true, opacity, side: DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const mesh = new Mesh(g, m);
  mesh.name = name;
  return mesh;
}

function lineOf(positions: Float32Array, color: string, dashed: boolean, name: string, opacity = 1): Line {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  const k = WORLD_PER_INCH;
  const m = dashed
    ? new LineDashedMaterial({ color, dashSize: KEEP_OUT_DASH_IN[0] * k, gapSize: KEEP_OUT_DASH_IN[1] * k, transparent: opacity < 1, opacity })
    : new LineBasicMaterial({ color, transparent: opacity < 1, opacity });
  const line = new Line(g, m);
  if (dashed) line.computeLineDistances();
  line.name = name;
  return line;
}

/** The ribbons as meshes (world coordinates). */
export function buildRibbonObjects(specs: readonly RibbonSpec[], colors: Pick<PlanColors, 'error'>): Group {
  const g = new Group();
  g.name = 'field3d.ribbons';
  for (const s of specs) {
    const base = `field3d.ribbon.${s.topic}.${s.stepIndex}`;
    if (s.errorBand) g.add(triangleMesh(s.errorBand, colors.error, RIBBON_ERROR_OPACITY * (s.state === 'done' ? RIBBON_DONE_OPACITY : 1), `${base}.error`));
    s.pieces.forEach((p, i) => g.add(triangleMesh(p, s.color, s.opacity, `${base}.${i}`)));
    if (s.arrow) g.add(triangleMesh({ positions: s.arrow, indices: [0, 1, 2] }, s.color, Math.min(1, s.opacity + 0.1), `${base}.arrow`));
  }
  return g;
}

/** The no-go volumes: a translucent volume, a dashed top edge, and (when it applies now) a solid floor outline. */
export function buildKeepOutObjects(specs: readonly KeepOutVolumeSpec[]): Group {
  const g = new Group();
  g.name = 'field3d.keepOuts';
  for (const s of specs) {
    const a = new Group();
    a.name = `field3d.keepOut.${s.id}`;
    a.userData = { id: s.id, label: s.label, active: s.active };
    a.add(triangleMesh(s.volume, s.color, s.opacity, `${a.name}.volume`));
    a.add(lineOf(s.volume.topEdge, s.color, true, `${a.name}.top`, s.active ? 1 : 0.8));
    if (s.active) a.add(lineOf(s.volume.bottomEdge, s.color, false, `${a.name}.floor`));
    g.add(a);
  }
  return g;
}

function clearChildren(g: Group) {
  for (const c of [...g.children]) {
    c.removeFromParent();
    disposeObject(c);
  }
}

// Object identity as a number, so a cache key notices a new plan or area list.
const ids = new WeakMap<object, number>();
let nextId = 1;
function idOf(o: object | null | undefined): number {
  if (!o) return 0;
  let id = ids.get(o);
  if (!id) ids.set(o, (id = nextId++));
  return id;
}

function ribbonKey(p: PlanSceneInput): string {
  const r = p.ribbon ?? {};
  return [
    p.S,
    p.colors.error,
    r.widthIn, r.liftIn, r.dashIn, r.gapIn, r.miterLimit,
    // the step progress counts by whole steps (stepState), so a fractional value does not rebuild every frame
    ...p.routes.map((x) => `${x.topic}|${idOf(x.plan)}|${x.frame}|${x.ink}|${typeof x.current === 'number' && Number.isFinite(x.current) ? Math.floor(x.current) : ''}`),
  ].join(';');
}

function shotKey(s: ShotArcSpec | null, colors: ShotArcColors): string {
  if (!s) return '';
  const w = s.world;
  const n = w.length;
  return [s.hit ? colors.hit : colors.miss, s.label, n, w[0], w[1], w[2], w[n - 3], w[n - 2], w[n - 1], s.aimWorld.join(',')].join(';');
}

/** The trajectories layer's contents now: true when something changed. Exported for tests and a page without the registry. */
export function updateTrajectories(group: Group, plan: PlanSceneInput): boolean {
  let ribbons = group.getObjectByName('field3d.ribbons') as Group | undefined;
  let shotG = group.getObjectByName('field3d.shot') as Group | undefined;
  if (!ribbons) {
    ribbons = new Group();
    ribbons.name = 'field3d.ribbons';
    group.add(ribbons);
  }
  if (!shotG) {
    shotG = new Group();
    shotG.name = 'field3d.shot';
    group.add(shotG);
  }
  let changed = false;
  const rk = ribbonKey(plan);
  if (ribbons.userData.key !== rk) {
    clearChildren(ribbons);
    const built = buildRibbonObjects(routeRibbonSpecs(plan.routes, plan.S, plan.ribbon), plan.colors);
    for (const c of [...built.children]) ribbons.add(c);
    ribbons.userData.key = rk;
    changed = true;
  }
  const res = plan.shot ? shotArcSpec(plan.shot) : null;
  const spec = res && res.ok ? res.arc : null;
  const sk = shotKey(spec, plan.colors.shot);
  if (shotG.userData.key !== sk) {
    clearChildren(shotG);
    if (spec) shotG.add(buildShotArcObject(spec, plan.colors.shot));
    shotG.userData.key = sk;
    changed = true;
  }
  shotG.userData.result = res;
  const labels = planLabels({ ...plan, keepOuts: null }, { shot: spec });
  (group.userData as PlanLayerUserData).labels = labels;
  (group.userData as PlanLayerUserData).key = `${rk}#${sk}`;
  return changed;
}

/** The no-go layer's contents now: true when something changed. */
export function updateKeepOuts(group: Group, plan: PlanSceneInput): boolean {
  const ko = plan.keepOuts;
  const key = ko
    ? [plan.S, idOf(ko.areas), ko.areas.length, ko.alliance, ko.autoNow, plan.colors.keepOut, plan.colors.keepOutOff, plan.colors.keepOutLabel, plan.keepOutHeightIn ?? KEEP_OUT_HEIGHT_IN].join(';')
    : '';
  if (group.userData.key === key) return false;
  clearChildren(group);
  const specs = keepOutVolumeSpecs(ko, plan.S, plan.colors, plan.keepOutHeightIn);
  const built = buildKeepOutObjects(specs);
  for (const c of [...built.children]) group.add(c);
  (group.userData as PlanLayerUserData).key = key;
  (group.userData as PlanLayerUserData).labels = specs.map((k) => ({ id: `keepOut:${k.id}`, kind: 'keepOut', text: k.label, at: k.labelAt, color: k.active ? plan.colors.keepOutLabel : k.color, prio: PLAN_LABEL_PRIO.keepOut }));
  return true;
}

/** Something to draw on the trajectories layer: a drive step with a path, or a shot arc. */
export function hasTrajectories(plan: PlanSceneInput): boolean {
  if (plan.routes.some((r) => r?.plan?.steps.some((s) => s.kind === 'drive' && !!s.path && s.path.length >= 4))) return true;
  return !!plan.shot && shotArcSpec(plan.shot).ok;
}

/** Something to draw on the no-go layer: an enabled area with a shape. */
export function hasKeepOuts(plan: PlanSceneInput): boolean {
  return !!plan.keepOuts && plan.keepOuts.areas.some((k) => k?.enabled && !!keepOutPolygon(k));
}

/** The 'trajectories' layer (`registry.register('trajectories', trajectoriesLayer)`): route ribbons and the shot arc. */
export const trajectoriesLayer: LayerImpl<PlanLayerContext> = {
  build(ctx) {
    if (!ctx?.plan || !hasTrajectories(ctx.plan)) return null;
    const g = new Group();
    g.name = 'field3d.trajectories';
    updateTrajectories(g, ctx.plan);
    return g;
  },
  update(object: Object3D, ctx) {
    if (!ctx?.plan) return false;
    return updateTrajectories(object as Group, ctx.plan);
  },
};

/** The 'keepOuts' layer (`registry.register('keepOuts', keepOutsLayer)`): the no-go volumes. */
export const keepOutsLayer: LayerImpl<PlanLayerContext> = {
  build(ctx) {
    if (!ctx?.plan || !hasKeepOuts(ctx.plan)) return null;
    const g = new Group();
    g.name = 'field3d.keepOutLayer';
    updateKeepOuts(g, ctx.plan);
    return g;
  },
  update(object: Object3D, ctx) {
    if (!ctx?.plan) return false;
    return updateKeepOuts(object as Group, ctx.plan);
  },
};

/** Both plan layers by registry id. */
export const PLAN_LAYER_IMPLS: Readonly<Record<'trajectories' | 'keepOuts', LayerImpl<PlanLayerContext>>> = {
  trajectories: trajectoriesLayer,
  keepOuts: keepOutsLayer,
};

/** The labels a built plan layer holds now ([] when it is not built). */
export function planLayerLabels(object: Object3D | null | undefined): PlanLabel[] {
  const l = (object?.userData as Partial<PlanLayerUserData> | undefined)?.labels;
  return Array.isArray(l) ? l : [];
}

