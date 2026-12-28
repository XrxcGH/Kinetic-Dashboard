// Measurements in the 3D field: the distance, bearing, and elevation from a point on
// the robot to field targets, for a robot pose. Pure: the Measure panel (pages/field3d/MeasurePanel.tsx) gathers the
// inputs, and `measureObjects.ts` draws the chosen row as a labeled dimension line.
//
// - From: a point of interest of the robot model (`shared/robot3d.ts` Poi: robot inches from the tracking point, +X
//   forward, +Y left, +Z up), placed at the pose with `shared/robot3dFrames.ts` `poiToField`; or the tracking point
//   itself, on the floor (TRACKING_POINT_ID), so a robot with no points still measures. The caller poses a point that
//   rides on a component, or a camera the robot reports, before it gets here.
// - Targets, in this order:
//   1. Aim points: the field's own 3D data (`fieldModel.ts` Field3dPreset, the one the season pack's field preset names),
//      each alliance's openings that face up, by `shotArc.ts` `allianceAimPoints` (the shot arc's rule). A field without
//      3D data has none. Nothing season-specific is written here: the ids and positions come from the data.
//   2. The nearest AprilTag: the Camera check's tag list (the tag layout with the team's measured tags, then the 3D
//      field's tags).
//   3. The nearest point of a no-go area that applies now (the Auto Builder project's areas, as the 3D view draws
//      them), on the floor: the closest point of its outline to the point's spot on the floor, inside or out.
//   4. Every other point of interest at the same pose.
//   Row ids are stable by role ("nearestTag", not the tag's id), so a chosen row stays chosen as the robot moves.
// - Readings: the distance along the floor (in), the straight-line distance (in), the rise (in, up positive), the
//   bearing from the robot's heading (degrees, counter-clockwise, so left positive, wrapped to (-180, 180]), and the
//   elevation from level (degrees, up positive). Every result is in Pedro inches (the 3D scene's frame), so a pose in
//   'pedro' or 'ftc' gives the same numbers.
//
// Node-importable: pure modules only, relative runtime imports with .ts, no DOM.
import { POI_TYPE_LABEL, type Poi } from '../../../shared/robot3d.ts';
import { poiToField, radToDeg, wrapDeg } from '../../../shared/robot3dFrames.ts';
import { fixed } from '../../lib/num.ts';
import type { FieldKeepOut } from '../projectInfo.ts';
import { FRAME_HELPERS, type CheckPose, type CheckTag } from './cameraCheck.ts';
import type { Field3dPreset } from './fieldModel.ts';
import { keepOutPolygon } from './planObjects.ts';
import { allianceAimPoints } from './shotArc.ts';

export type Vec3 = [number, number, number];

/** The "from" choice that measures from the tracking point on the floor (always offered, after the points). */
export const TRACKING_POINT_ID = 'tracking-point';

/** Row ids for the targets that are found again each time (the nearest one of a kind). */
export const NEAREST_TAG_ID = 'nearestTag';
export const NEAREST_KEEP_OUT_ID = 'nearestKeepOut';

/** The panel's and the view's words (sentence case, American English; the copy lint reads them). */
export const MEASURE_TEXT = {
  trackingPoint: 'Tracking point',
  noPose: 'No robot pose yet. Connect to a robot, open a replay, or choose Manual.',
  noTargets: 'Nothing to measure to on this field yet: no aim points, tags, no-go areas, or other points.',
  aim: (alliance: 'red' | 'blue') => `${alliance === 'red' ? 'Red' : 'Blue'} aim point`,
  side: { audience: 'audience side', far: 'far side' },
  tag: (id: number) => `Tag ${id}`,
  nearestTag: 'Nearest tag',
  keepOut: 'No-go area',
  nearestEdge: 'Nearest edge',
  insideEdge: 'Inside, nearest edge',
  left: 'left',
  right: 'right',
  up: 'up',
  down: 'down',
} as const;

export type MeasureTargetKind = 'aim' | 'tag' | 'keepOut' | 'poi';

/** Something to measure to: a point in Pedro inches (z up from the tile top). */
export interface MeasureTarget {
  /** Stable by role: `aim:<id>`, NEAREST_TAG_ID, NEAREST_KEEP_OUT_ID, or `poi:<id>`. */
  id: string;
  kind: MeasureTargetKind;
  /** The row's name. */
  label: string;
  /** A second line under the name (what kind of target, or which one was nearest). */
  note: string;
  point: Vec3;
}

/** The numbers from one point to another. */
export interface MeasureReading {
  /** Along the floor (in). */
  horizontalIn: number;
  /** In a straight line (in). */
  straightIn: number;
  /** Target height minus the point's (in). */
  riseIn: number;
  /** From the robot's heading, counter-clockwise (left) positive, (-180, 180] degrees; 0 straight above or below. */
  bearingDeg: number;
  /** From level, up positive (degrees). */
  elevationDeg: number;
}

export interface MeasureFrom {
  id: string;
  label: string;
  /** Pedro inches. */
  point: Vec3;
}

export interface MeasureRow {
  target: MeasureTarget;
  reading: MeasureReading;
}

export type MeasureReason = 'noPose' | 'noTargets';

export interface MeasureResult {
  /** The point measured from, at the pose (null without a pose). */
  from: MeasureFrom | null;
  /** The robot heading in Pedro (radians), the bearing's zero. */
  headingRad: number;
  rows: MeasureRow[];
  reason: MeasureReason | null;
  /** The reason in words, or ''. */
  message: string;
}

export interface MeasureInput {
  /** The robot model's points, posed for now (a point on a component moved with it). */
  pois: readonly Poi[];
  /** A POI id, or TRACKING_POINT_ID; an id not in `pois` falls back to the first point, else the tracking point. */
  fromId: string | null | undefined;
  pose: CheckPose | null;
  fieldSizeIn: number;
  /** `aimTargets(preset)`. */
  aims: readonly MeasureTarget[];
  tags: readonly CheckTag[];
  /** The no-go areas that apply now. */
  keepOuts: readonly Pick<FieldKeepOut, 'id' | 'name' | 'poly' | 'circle'>[];
}

// ------------------------------------------------------------------------------------------------ readings

/** The reading from `from` to `to` (both Pedro inches) for a robot heading `headingRad` (Pedro, counter-clockwise). */
export function measureBetween(from: readonly number[], to: readonly number[], headingRad: number): MeasureReading {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  const horizontalIn = Math.hypot(dx, dy);
  const flat = horizontalIn < 1e-9;
  const bearing = flat ? 0 : wrapDeg(radToDeg(Math.atan2(dy, dx) - headingRad));
  return {
    horizontalIn,
    straightIn: Math.hypot(horizontalIn, dz),
    riseIn: dz + 0,
    bearingDeg: bearing + 0,
    elevationDeg: radToDeg(Math.atan2(dz, horizontalIn)) + 0,
  };
}

/** A pose's tracking point and heading in Pedro (inches, radians). */
export function posePedro(pose: CheckPose, fieldSizeIn: number): { x: number; y: number; headingRad: number } {
  const [x, y] = FRAME_HELPERS.framePointToPedro(pose.frame, fieldSizeIn, pose.x, pose.y);
  return { x, y, headingRad: FRAME_HELPERS.frameHeadingToPedro(pose.frame, pose.headingRad) };
}

/** A point of interest on the field for a pose (Pedro inches). */
export function poiAtPose(poi: Pick<Poi, 'xIn' | 'yIn' | 'zIn' | 'yawDeg' | 'pitchDeg' | 'rollDeg' | 'direction'>, pose: CheckPose, fieldSizeIn: number): Vec3 {
  const f = poiToField(poi, { x: pose.x, y: pose.y, headingRad: pose.headingRad }, { frame: pose.frame, fieldSizeIn, helpers: FRAME_HELPERS, outFrame: 'pedro' });
  return [f.xIn, f.yIn, f.zIn];
}

/** The point named by `fromId` (falling back as MeasureInput says): its id, name, and the POI (null for the tracking point). */
export function measureFromPoi<P extends Pick<Poi, 'id'>>(pois: readonly P[], fromId: string | null | undefined): P | null {
  if (fromId === TRACKING_POINT_ID) return null;
  return pois.find((p) => p.id === fromId) ?? pois[0] ?? null;
}

// ------------------------------------------------------------------------------------------------ targets

/**
 * The aim points of the field's 3D data (each alliance's openings that face up), those of `own` first: the first row is
 * the one drawn until the person picks another, so it must be the team's own target.
 */
export function aimTargets(preset: Field3dPreset | undefined, own: 'red' | 'blue' = 'red'): MeasureTarget[] {
  const out: MeasureTarget[] = [];
  for (const alliance of own === 'blue' ? (['blue', 'red'] as const) : (['red', 'blue'] as const)) {
    const list = allianceAimPoints(preset, alliance);
    // two of one alliance's openings face up: their sides tell them apart, else the data's ids
    const sideOf = (id: string) => preset?.cells.find((c) => c.id === id)?.side;
    const sides = list.map((a) => sideOf(a.cellId));
    const bySide = sides.every((v) => !!v) && new Set(sides).size === sides.length;
    for (const a of list) {
      const side = sideOf(a.cellId);
      const label = list.length < 2 ? MEASURE_TEXT.aim(alliance) : bySide && side ? `${MEASURE_TEXT.aim(alliance)}, ${MEASURE_TEXT.side[side]}` : `${MEASURE_TEXT.aim(alliance)} ${a.cellId}`;
      out.push({ id: `aim:${a.cellId}`, kind: 'aim', label, note: '', point: [a.pedro[0], a.pedro[1], a.pedro[2]] });
    }
  }
  return out;
}

/** The tag nearest `from` in a straight line (Pedro inches), as a target; null with no tags. */
export function nearestTagTarget(from: readonly number[], tags: readonly CheckTag[]): MeasureTarget | null {
  let best: CheckTag | null = null;
  let bestD = Infinity;
  for (const t of tags) {
    const c = t.center;
    if (!c.every(Number.isFinite)) continue;
    const d = Math.hypot(c[0] - from[0], c[1] - from[1], c[2] - from[2]);
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  if (!best) return null;
  return { id: NEAREST_TAG_ID, kind: 'tag', label: MEASURE_TEXT.tag(best.id), note: MEASURE_TEXT.nearestTag, point: [best.center[0], best.center[1], best.center[2]] };
}

/** Whether (x, y) is inside a polygon (even-odd rule). */
export function insidePolygon(x: number, y: number, poly: readonly (readonly number[])[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The nearest point to (x, y) on a closed polygon's outline. */
export function nearestOnOutline(x: number, y: number, poly: readonly (readonly number[])[]): { x: number; y: number; d: number } {
  let best = { x: poly[0][0], y: poly[0][1], d: Infinity };
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    const ex = bx - ax;
    const ey = by - ay;
    const len2 = ex * ex + ey * ey;
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * ex + (y - ay) * ey) / len2)) : 0;
    const px = ax + ex * t;
    const py = ay + ey * t;
    const d = Math.hypot(x - px, y - py);
    if (d < best.d) best = { x: px, y: py, d };
  }
  return best;
}

/**
 * The nearest point of any area's outline to `from`'s spot on the floor (a circle exactly, a polygon by its edges), as a
 * target on the floor; null with no usable area. The note says when the spot is inside the area.
 */
export function nearestKeepOutTarget(from: readonly number[], areas: MeasureInput['keepOuts']): MeasureTarget | null {
  const [x, y] = from;
  let best: { x: number; y: number; d: number; inside: boolean; name: string } | null = null;
  for (const k of areas) {
    let hit: { x: number; y: number; d: number; inside: boolean } | null = null;
    const c = k.circle;
    if (c && [c.x, c.y, c.r].every(Number.isFinite) && c.r > 0) {
      const dx = x - c.x;
      const dy = y - c.y;
      const r = Math.hypot(dx, dy);
      // straight under the center every edge point is as near: take the one toward +x
      const ux = r > 1e-9 ? dx / r : 1;
      const uy = r > 1e-9 ? dy / r : 0;
      hit = { x: c.x + ux * c.r, y: c.y + uy * c.r, d: Math.abs(r - c.r), inside: r < c.r };
    } else {
      const poly = keepOutPolygon(k);
      if (poly && poly.length >= 3) hit = { ...nearestOnOutline(x, y, poly), inside: insidePolygon(x, y, poly) };
    }
    if (hit && (!best || hit.d < best.d)) best = { ...hit, name: k.name.trim() || MEASURE_TEXT.keepOut };
  }
  if (!best) return null;
  return {
    id: NEAREST_KEEP_OUT_ID,
    kind: 'keepOut',
    label: best.name,
    note: best.inside ? MEASURE_TEXT.insideEdge : MEASURE_TEXT.nearestEdge,
    point: [best.x, best.y, 0],
  };
}

// ------------------------------------------------------------------------------------------------ the result

/** Every row for a pose (see the file comment), or the reason there are none. */
export function measure(input: MeasureInput): MeasureResult {
  const { pose, fieldSizeIn: S } = input;
  if (!pose || ![pose.x, pose.y, pose.headingRad].every(Number.isFinite)) {
    return { from: null, headingRad: 0, rows: [], reason: 'noPose', message: MEASURE_TEXT.noPose };
  }
  const p = posePedro(pose, S);
  const poi = measureFromPoi(input.pois, input.fromId);
  const from: MeasureFrom = poi
    ? { id: poi.id, label: poi.label || poi.name, point: poiAtPose(poi, pose, S) }
    : { id: TRACKING_POINT_ID, label: MEASURE_TEXT.trackingPoint, point: [p.x, p.y, 0] };

  const targets: MeasureTarget[] = [...input.aims];
  const tag = nearestTagTarget(from.point, input.tags);
  if (tag) targets.push(tag);
  const ko = nearestKeepOutTarget(from.point, input.keepOuts);
  if (ko) targets.push(ko);
  for (const other of input.pois) {
    if (other.id === from.id) continue;
    targets.push({ id: `poi:${other.id}`, kind: 'poi', label: other.label || other.name, note: POI_TYPE_LABEL[other.type] ?? '', point: poiAtPose(other, pose, S) });
  }
  const rows = targets.map((target) => ({ target, reading: measureBetween(from.point, target.point, p.headingRad) }));
  return {
    from,
    headingRad: p.headingRad,
    rows,
    reason: rows.length ? null : 'noTargets',
    message: rows.length ? '' : MEASURE_TEXT.noTargets,
  };
}

/** The row to draw: the one chosen (by id), the first row when none was chosen yet (undefined), or none (null). */
export function chosenRow(rows: readonly MeasureRow[], selectedId: string | null | undefined): MeasureRow | null {
  if (selectedId === null) return null;
  if (selectedId === undefined) return rows[0] ?? null;
  return rows.find((r) => r.target.id === selectedId) ?? null;
}

// ------------------------------------------------------------------------------------------------ words

/** To a tenth, halves away from zero, with no negative zero. */
function tenth(v: number): number {
  return Math.sign(v) * (Math.round(Math.abs(v) * 10) / 10) + 0;
}

/** "44.4 in"; from 1e9 on "1.41e+15 in", so the table stays in its card. */
export function inchesText(v: number): string {
  return `${fixed(Math.abs(v) < 1e9 ? tenth(v) : v, 1)} in`;
}

/** "12.3° left", "4.0° right", or "0.0°" (the side in words, never a sign alone). */
export function bearingText(deg: number): string {
  const r = tenth(deg);
  if (r === 0) return '0.0°';
  return `${Math.abs(r).toFixed(1)}° ${r > 0 ? MEASURE_TEXT.left : MEASURE_TEXT.right}`;
}

/** "38.6° up", "12.0° down", or "0.0°". */
export function elevationText(deg: number): string {
  const r = tenth(deg);
  if (r === 0) return '0.0°';
  return `${Math.abs(r).toFixed(1)}° ${r > 0 ? MEASURE_TEXT.up : MEASURE_TEXT.down}`;
}
