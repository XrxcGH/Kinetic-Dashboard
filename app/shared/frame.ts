/**
 * Field frames as data (FRC-SPEC §3.8; item 12 plan P2 and P6): a `FrameSpec` names a frame's length unit, origin, and
 * axes, so geometry can say which frame its numbers are in instead of assuming Pedro inches.
 *
 * Rule P2, for every new piece of field geometry (kept in each FRC lane's review checklist): take a `FrameSpec` (or a
 * frame id that `frameSpec()` resolves) and the field's length and width, never a bare "Pedro inches on a square field"
 * constant. FTC keeps Pedro and FTC inches; FRC keeps WPILib meters end to end and never converts to inches.
 *
 * Debt: Pedro-inch-only geometry added after the rule (1.8.0 to 1.9.8), each owned by a later step that gives it the
 * `FrameSpec` treatment:
 *   - 3D scene: `src/field/3d/sceneFrame.ts` (`WORLD_PER_INCH`, `pedroToWorld`, square `S`) and the 3D objects built on
 *     it (`fieldModel.ts`, `planObjects.ts`, `poseObjects.ts`, `robotMesh.ts`). Step S70 (Robot 3D for FRC).
 *   - Truth pose (actual against estimated, 1.9.8 on item/r3d; arrives with the S165 merge). Step S10 (field views).
 *   - Pathfind preview: `src/field/pathfindLive.ts` and `src/field/pathfindDraw.ts` (inches on the square drawing), and
 *     `src/autobuilder/math/pathfind.ts` (`GRID_IN`, `PATHFIND_CLEAR_IN`). Step S37 (Auto Builder units and frames).
 *   - WPILOG struct import (1.9.8 on item/r3d, `lib/struct.ts` and the WPILOG reader): converts meters to inches. Step
 *     S15 (WPILOG FRC extensions); FRC keeps meters.
 *
 * Pure and node-importable: no runtime imports, no DOM.
 */

/** A length unit for field geometry. */
export type LengthUnit = 'in' | 'm';

/**
 * The frame ids Kinetic knows: `pedro` and `ftc` (FTC fields), `wpilib-blue` (WPILib 2026 and earlier, PathPlanner,
 * Choreo, and Limelight's `botpose_wpiblue`), and `wpilib-center` (WPILib 2027 and later, FRC-S0A-RESEARCH F-2).
 */
export type FrameId = 'pedro' | 'ftc' | 'wpilib-blue' | 'wpilib-center';

/** Where a frame's origin is on the field. */
export type FrameOrigin = 'red-audience-corner' | 'field-center' | 'blue-wall-corner';

/** One frame: its id, its length unit, its origin, and which way its axes point (rotations are counter-clockwise). */
export interface FrameSpec {
  id: FrameId;
  unit: LengthUnit;
  origin: FrameOrigin;
  /** Which way +x and +y point, in words (for docs and review; the math lives with each frame's conversions). */
  axes: { x: string; y: string };
  /** Positive rotation, seen from above. */
  rotation: 'ccw';
}

/**
 * The built-in frames. `pedro` and `ftc` match `field/routePlan.ts` (the conversions live there); `wpilib-blue` is the
 * WPILib 2026 and PathPlanner field frame, and `wpilib-center` the WPILib 2027 one (`convertWpilibPose` moves poses
 * between them; FRC-SPEC §3.8; checked for each season in S0a and S0b).
 */
export const FRAME_SPECS: Readonly<Record<FrameId, FrameSpec>> = Object.freeze({
  pedro: Object.freeze({
    id: 'pedro',
    unit: 'in',
    origin: 'red-audience-corner',
    axes: Object.freeze({ x: 'from the red alliance wall toward blue', y: 'away from the audience' }),
    rotation: 'ccw',
  }),
  ftc: Object.freeze({
    id: 'ftc',
    unit: 'in',
    origin: 'field-center',
    axes: Object.freeze({ x: 'toward the audience', y: 'from the red alliance wall toward blue' }),
    rotation: 'ccw',
  }),
  'wpilib-blue': Object.freeze({
    id: 'wpilib-blue',
    unit: 'm',
    origin: 'blue-wall-corner',
    axes: Object.freeze({ x: 'from the blue alliance wall toward red', y: 'left, seen from the blue alliance wall' }),
    rotation: 'ccw',
  }),
  'wpilib-center': Object.freeze({
    id: 'wpilib-center',
    unit: 'm',
    origin: 'field-center',
    axes: Object.freeze({ x: 'from the red alliance wall toward blue', y: 'left, seen facing the blue alliance wall' }),
    rotation: 'ccw',
  }),
} satisfies Record<FrameId, FrameSpec>);

/** Every frame id, in a stable order. */
export const FRAME_IDS: readonly FrameId[] = Object.freeze(['pedro', 'ftc', 'wpilib-blue', 'wpilib-center'] as FrameId[]);

/** True for a frame id Kinetic knows. */
export function isFrameId(v: unknown): v is FrameId {
  return typeof v === 'string' && (FRAME_IDS as readonly string[]).includes(v);
}

/** The frame for an id, or null for an id Kinetic does not know. */
export function frameSpec(id: unknown): FrameSpec | null {
  return isFrameId(id) ? FRAME_SPECS[id] : null;
}

/** Inches in one meter (exact: 1 in = 0.0254 m). */
export const INCHES_PER_METER = 1 / 0.0254;

/** Multiply a length in `from` by this to get it in `to`. */
export function lengthFactor(from: LengthUnit, to: LengthUnit): number {
  if (from === to) return 1;
  return from === 'm' ? INCHES_PER_METER : 1 / INCHES_PER_METER;
}

/** A length converted between units. */
export function convertLength(value: number, from: LengthUnit, to: LengthUnit): number {
  return from === to ? value : value * lengthFactor(from, to);
}

/**
 * The topic a WPILib robot publishes once to name the frame of every pose it logs or publishes (Q-S0a-1, decided
 * 2026-12-20; the robot template publishes `wpilib-blue-corner` there). It is part of the template's contracts, not a
 * protocol version.
 */
export const FIELD_FRAME_TOPIC = '/Kinetic/FieldFrame';

/**
 * The values a robot may publish on `FIELD_FRAME_TOPIC`, and the frame each one names: `wpilib-blue-corner` for the
 * blue-corner frame, and `wpilib-center` for the WPILib 2027 center frame (Z9-20; a robot without a marker still gets
 * its WPILib year's default).
 */
export const FIELD_FRAME_MARKERS: Readonly<Record<string, FrameId>> = Object.freeze({
  'wpilib-blue-corner': 'wpilib-blue',
  'wpilib-center': 'wpilib-center',
});

/** The first WPILib year whose fields load with the origin at field center (FRC-S0A-RESEARCH F-2). */
export const WPILIB_CENTER_ORIGIN_YEAR = 2027;

/** The frame a WPILib robot's poses are in, and how Kinetic knows it. */
export interface RobotFieldFrame {
  frame: FrameId;
  /** `marker` when the robot named its frame on `FIELD_FRAME_TOPIC`; `year` when Kinetic used the WPILib year's default. */
  from: 'marker' | 'year';
  /** A value on `FIELD_FRAME_TOPIC` that Kinetic does not know (the year's default is used instead). */
  unknownMarker?: string;
}

/**
 * The frame of a WPILib robot's poses: the frame its `FIELD_FRAME_TOPIC` marker names, else the WPILib year's own
 * default (`wpilib-center` from 2027, `wpilib-blue` before). The marker always wins over the year, so a 2027 robot that
 * moves its origin back to the blue corner is drawn where it is.
 */
export function robotFieldFrame(marker: unknown, wpilibYear: number): RobotFieldFrame {
  const byYear: FrameId = wpilibYear >= WPILIB_CENTER_ORIGIN_YEAR ? 'wpilib-center' : 'wpilib-blue';
  if (typeof marker !== 'string' || marker.trim() === '') return { frame: byYear, from: 'year' };
  const value = marker.trim();
  const named = Object.prototype.hasOwnProperty.call(FIELD_FRAME_MARKERS, value) ? FIELD_FRAME_MARKERS[value] : undefined;
  return named ? { frame: named, from: 'marker' } : { frame: byYear, from: 'year', unknownMarker: value };
}

/** A WPILib field pose: meters, and a heading in radians. */
export interface WpilibPose {
  x: number;
  y: number;
  heading: number;
}

/** A WPILib frame id (meters on an FRC-style field). */
export type WpilibFrameId = 'wpilib-blue' | 'wpilib-center';

/**
 * A pose moved between the WPILib frames on a field `length` by `width` meters. The center frame is the blue-corner
 * frame moved to field center and turned 180 degrees, so the same formula works both ways. The heading stays in
 * (-pi, pi].
 */
export function convertWpilibPose(pose: WpilibPose, from: WpilibFrameId, to: WpilibFrameId, length: number, width: number): WpilibPose {
  if (from === to) return { ...pose };
  let heading = pose.heading + Math.PI;
  heading = Math.atan2(Math.sin(heading), Math.cos(heading));
  if (heading === -Math.PI) heading = Math.PI;
  return { x: length / 2 - pose.x, y: width / 2 - pose.y, heading };
}
