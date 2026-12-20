// Built-in field drawings (like Elastic's game field images).  The field widget draws the chosen one under the
// robot's own overlays.  'plain' is a generic 6 x 6 tile field whose size comes from the widget settings.
//
// Presets may also carry named zones (season rules: launch areas, starting pieces, PARK), and `resolveZone` turns a
// season pack's zone id into a shape in the frame asked for (PRACTICE-MATCH-SPEC §4.4; item 7b plan C11: zone resolution
// lives here, not in @shared, because @shared is the lowest layer).  Pure: relative runtime imports carry the .ts suffix
// so node tests can import this file.
import type { FieldOp, KKeepOutShape, KPoint } from '@shared/protocol';
import type { FrameId, FrameOrigin, LengthUnit } from '../../../shared/frame.ts';
import { parseZoneRef, resolveZoneRef, type AllianceId } from '../../../shared/season.ts';
import { pedroHeadingToFrame, pedroPointToFrame, type FieldFrame } from '../routePlan.ts';
import { BIOBUZZ_2026 } from './biobuzz2026.ts';
import { BIOBUZZ_2026_ZONES } from './biobuzz2026.zones.ts';

/** A named field area for season rules. Shapes are Pedro inches, the same shapes as keep-outs. */
export interface FieldZone {
  /** Zone id, for example `loading.red` (grammar: `parseZoneRef` in `@shared/season`). */
  id: string;
  name: string;
  /** The alliance the zone belongs to, or null for a shared zone. */
  alliance: 'red' | 'blue' | null;
  shape: KKeepOutShape;
}

/** How a field turns into the other alliance's view: a mirror image, or a half turn (FRC-SPEC §3.8). */
export type FieldAllianceFlip = 'mirror' | 'rotate180';

export interface FieldPreset {
  id: string;
  name: string;
  /** Field side length in inches (wall to wall). */
  size: number;
  tiles: number;
  ops: FieldOp[];
  /** Named zones in Pedro inches (season rules); absent when the preset has none. */
  zones?: readonly FieldZone[];
  /** The AprilTag layout id for this field (one of TAG_LAYOUT_IDS in field/tagLayouts); absent when none. */
  tagLayout?: string;
  // Rectangular fields in any unit (item 12 plan P6). The drawing code still reads `size` and draws a square; these
  // describe the field for the FRC field views (S10). FTC presets get the square defaults (`squareField`).
  /** Field length along the drawing frame's x axis, wall to wall, in `unit`. */
  length: number;
  /** Field width along the drawing frame's y axis, wall to wall, in `unit`. */
  width: number;
  unit: LengthUnit;
  /** Where the drawing frame's origin is (the first of `frames`). */
  origin: FrameOrigin;
  /** The frames poses on this field can use; the first is the drawing frame. */
  frames: readonly FrameId[];
  allianceFlip: FieldAllianceFlip;
}

/** The fields a square FTC preset adds to its drawing: length and width = side, inches, Pedro and FTC frames. */
export function squareField(size: number, allianceFlip: FieldAllianceFlip): Pick<FieldPreset, 'length' | 'width' | 'unit' | 'origin' | 'frames' | 'allianceFlip'> {
  return { length: size, width: size, unit: 'in', origin: 'red-audience-corner', frames: ['pedro', 'ftc'], allianceFlip };
}

// BIOBUZZ's drawing is the same after a half turn (the red and blue LOAD areas and collection strips swap places).
const BIOBUZZ: FieldPreset = { ...BIOBUZZ_2026, zones: BIOBUZZ_2026_ZONES, tagLayout: 'biobuzz', ...squareField(BIOBUZZ_2026.size, 'rotate180') };

export const FIELD_PRESETS: FieldPreset[] = [BIOBUZZ, { id: 'plain', name: 'Plain tiles', size: 0, tiles: 6, ops: [], ...squareField(0, 'rotate180') }];

/** The current season's field, used by new field widgets. */
export const DEFAULT_FIELD_PRESET = BIOBUZZ_2026.id;

/** The preset for an id; undefined (old layouts) means the current season field; 'plain' means none. */
export function fieldPreset(id: string | undefined): FieldPreset | undefined {
  const want = id ?? DEFAULT_FIELD_PRESET;
  return FIELD_PRESETS.find((p) => p.id === want && p.size > 0);
}

/**
 * The zone ids a preset defines, or undefined when Kinetic has no such preset or it has no zones. Passed to
 * `validateSeason(raw, { zonesFor: presetZoneIds })` so a pack's zone ids are checked against its `fieldPreset`.
 */
export function presetZoneIds(presetId: string): readonly string[] | undefined {
  const p = FIELD_PRESETS.find((x) => x.id === presetId);
  return p?.zones?.length ? p.zones.map((z) => z.id) : undefined;
}

/** A shape in Pedro inches moved into `frame`: points and centers converted, a rect's rotation turned with the frame. */
export function shapeToFrame(shape: KKeepOutShape, frame: FieldFrame, S: number): KKeepOutShape {
  if (frame === 'pedro') return shape;
  const pt = (x: number, y: number): KPoint => {
    const [fx, fy] = pedroPointToFrame(frame, S, x, y);
    return { x: fx, y: fy };
  };
  if (shape.type === 'polygon') return { type: 'polygon', points: shape.points.map((p) => pt(p.x, p.y)) };
  const c = pt(shape.cx, shape.cy);
  if (shape.type === 'circle') return { type: 'circle', cx: c.x, cy: c.y, r: shape.r };
  const rotationDeg = (pedroHeadingToFrame(frame, (shape.rotationDeg * Math.PI) / 180) * 180) / Math.PI;
  return { type: 'rect', cx: c.x, cy: c.y, w: shape.w, h: shape.h, rotationDeg };
}

/**
 * A season zone id resolved on a field preset. `half.own` and `half.opponent` resolve against `alliance` (null when
 * they need an alliance and none is given), and the shape comes back in `frame` (the 'pedro' drawing frame or the
 * official 'ftc' frame). Null when the preset or the zone does not exist.
 */
export function resolveZone(presetId: string, zoneId: string, alliance: AllianceId | null, frame: FieldFrame = 'pedro'): FieldZone | null {
  const preset = FIELD_PRESETS.find((p) => p.id === presetId);
  if (!preset?.zones || !(preset.size > 0)) return null;
  const ref = parseZoneRef(zoneId);
  if (!ref) return null;
  let id = zoneId;
  if (ref.alliance === 'own' || ref.alliance === 'opponent') {
    if (!alliance) return null;
    id = resolveZoneRef(zoneId, alliance) ?? zoneId;
  }
  const zone = preset.zones.find((z) => z.id === id);
  if (!zone) return null;
  return { ...zone, shape: shapeToFrame(zone.shape, frame, preset.size) };
}
