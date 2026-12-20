// The Camera check of the 3D Field page (ROBOT3D-SPEC §2 "Camera check"; item 8 plan S20, C5): for a camera point of
// interest (a POI with `camera`: field of view and resolution, `@shared/robot3d.ts` PoiCamera) on the robot at its
// pose, which AprilTags are in the camera's view, the tx and ty the camera should report for each (predicted), the tx
// and ty the robot reports (measured), the difference, and a plain-words hint when a difference is large. When nothing
// can be compared, the result says why in words (no camera point, no pose, no tag in view, no measured values, or
// several tags in view and the measured angles fit none of them for sure).
//
// - One camera model (C5, VISION-TOOLS-SPEC §4.2): every angle comes from `field/cameraModel.ts` `predictTxTy` in the
//   'sim' convention (KineticSim's Limelight block), with the camera pose from `cameraPoseFromPose3` and the image from
//   `intrinsicsFromCameraSpec`. Which convention a real Limelight matches is open (VISION V2(g)), so the panel says
//   "Not yet checked against a real Limelight".
// - The camera roll: the sim publishes tx and ty negated when its camera is mounted upside down
//   (DemoConstants.Vision.CAMERA_RESULTS_ROLLED_180), and `predictTxTy` turns the (tx, ty) pair by the POI's roll the
//   same way, so a POI with roll 180 predicts the negated angles. Nothing here assumes a sign: the hints turn the
//   difference back by the same roll before they say which way the mount is off.
// - Tags: the active tag layout (`field/tagLayouts.ts`, in Kinetic's FTC frame, with the team's measured tags) gives
//   the poses it has; a tag the layout has no pose for comes from the 3D field model's tags (`fieldModel.ts` Tag3d, the
//   sticker tags) when the field has it. Everything is computed in the 3D scene's frame (pedro, z up).
// - Measured values are found by role first (`resolveRoleTopic` 'tx', 'ty', 'tagIds', 'tagId', 'visionValid'), then by
//   the names older robot code and the simulator publish (ROLE_FALLBACK_NAMES, which resolveRoleTopic tries next).
//   Tag ids are read with `robot/roles.ts` `tagIdList`.
//
// Pure and node-loadable: no DOM, no React, no three.js; relative runtime imports carry .ts; erasable TypeScript only.
import {
  cameraPoseFromPose3, incidenceRad, intrinsicsFromCameraSpec, isInImage, predictTxTy, projectFieldPoint, tagCorners, type CameraModel, type TxTy,
  type Vec3,
} from '../cameraModel.ts';
import { framePointToPedro, frameHeadingToPedro, pedroHeadingToFrame, pedroPointToFrame, type FieldFrame } from '../routePlan.ts';
import { matrixFromQuaternion, type TagLayout } from '../tagLayouts.ts';
import { tagIdList, visionGroups } from '../../robot/roles.ts';
import { resolveRoleTopic, type TopicInfo } from '../../../shared/protocol.ts';
import { poiToField, yawPitchFromDirection, type FrameHelpers } from '../../../shared/robot3dFrames.ts';
import type { Poi } from '../../../shared/robot3d.ts';
import type { Tag3d } from './fieldModel.ts';

// ---------------------------------------------------------------------------------------------------------------
// Thresholds (one place)
// ---------------------------------------------------------------------------------------------------------------

/** Every threshold of the check, in degrees. */
export const CAMERA_CHECK_LIMITS = {
  /** A difference larger than this (either angle, as shown: to a tenth of a degree) is flagged and gets a hint. */
  flagDeg: 1,
  /** With several tags in view and no tag id for the angles, the nearest prediction must be this much nearer than the next. */
  matchMarginDeg: 2,
  /** A tag seen more than this far off its face normal is edge-on and not read (the simulator's limit). */
  maxIncidenceDeg: 65,
  /** The roll hint needs the predicted angles at least this far from the image center (nearer, a flip looks like a small aim error). */
  rollMinDeg: 3,
} as const;

/** True when a difference is large: past `flagDeg` as shown (to a tenth), so a flagged 1.04 never reads "1.0° Large". */
export function isLargeDiff(deg: number): boolean {
  return Math.round(Math.abs(deg) * 10) / 10 > CAMERA_CHECK_LIMITS.flagDeg;
}

/** The words of the check (sentence case, American English; the copy lint reads them). */
export const CAMERA_CHECK_TEXT = {
  noCameraPoi: 'No camera point yet. Add a Camera point under Points of interest, and set its position, direction, and field of view.',
  noPose: 'No robot pose yet, so Kinetic cannot tell where the camera is. Connect to the robot or play a recording.',
  noTags: 'This field has no AprilTag positions to check against. Add the tags your team measured with the Tag map on the Vision page.',
  noTagInView: 'No AprilTag is in this camera’s view at the robot’s pose. Drive to where the camera sees a tag, or check the point’s position and direction.',
  noTopics: 'Kinetic found no tx and ty values from the robot. Publish them with Kinetic.vision, or as Limelight/tx and Limelight/ty.',
  noTarget: 'The camera reports no target now, so there is nothing to compare. Point the camera at an AprilTag.',
  notInView: (id: number) => `The camera reports tag ${id}, but that tag is not in this camera’s view. Check the point’s position, yaw, and pitch.`,
  ambiguous: (n: number) => `${n} tags are in view, and the measured tx and ty fit more than one of them. Publish the tag id with the angles, or turn the robot so one tag is in view.`,
  roll: 'The measured tx and ty have the opposite signs of the predicted ones: the camera roll may be wrong (a camera mounted upside down needs roll 180°).',
  pitch: (axis: 'tx' | 'ty', deg: string, higher: boolean, setHigh: boolean) =>
    `Measured ${axis} is ${deg} ${higher ? 'higher' : 'lower'}: the camera pitch (or its height) may be set too ${setHigh ? 'high' : 'low'}.`,
  yaw: (axis: 'tx' | 'ty', deg: string, higher: boolean, setRight: boolean) =>
    `Measured ${axis} is ${deg} ${higher ? 'higher' : 'lower'}: the camera yaw may be set too far to the ${setRight ? 'right' : 'left'}.`,
} as const;

// ---------------------------------------------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------------------------------------------

/** A tag the check can see: its center, face normal, and width axis in the scene frame (pedro inches, z up). */
export interface CheckTag {
  id: number;
  name: string;
  center: Vec3;
  /** Unit normal out of the printed face. */
  normal: Vec3;
  /** Unit direction from the tag's left edge to its right edge, as seen facing it. */
  widthAxis: Vec3;
  /** Black-square edge (inches). */
  sizeIn: number;
  /** Where the pose came from: the tag layout (or the team's measured tags) or the 3D field model. */
  source: 'layout' | 'field';
}

/** An FTC-frame direction (dx, dy) as a pedro direction: the inverse of routePlan's pedroVectorToFrame. */
function ftcDirToPedro(d: readonly number[]): Vec3 {
  return [d[1] + 0, -d[0] + 0, d[2]];
}

/**
 * The tags of a layout that have a field pose, in the scene frame. Pass the layout in Kinetic's FTC frame (with the
 * team's tags: `withTeamTags`, which also turns it with `layoutInKineticFrame`). Cluster members carry no field pose of
 * their own in any shipped layout and are skipped (the 3D field's tags cover the BIOBUZZ cells).
 */
export function layoutCheckTags(layout: Pick<TagLayout, 'tags'>, fieldSizeIn: number): CheckTag[] {
  const out: CheckTag[] = [];
  for (const t of layout.tags) {
    if (!t.pose) continue;
    const m = matrixFromQuaternion(t.pose);
    // The SDK tag frame: x to the right (as seen facing it), y down, z into the tag, so the face points along -z.
    const [px, py] = framePointToPedro('ftc', fieldSizeIn, t.pose.x, t.pose.y);
    out.push({
      id: t.id,
      name: t.name,
      center: [px, py, t.pose.z],
      normal: ftcDirToPedro([-m[2], -m[5], -m[8]]),
      widthAxis: ftcDirToPedro([m[0], m[3], m[6]]),
      sizeIn: t.size,
      source: 'layout',
    });
  }
  return out;
}

/** The 3D field model's tags (pedro, as `fieldScene3d(presetId, 'pedro')` gives them) as check tags. */
export function fieldCheckTags(tags: readonly Pick<Tag3d, 'tagId' | 'cell' | 'center' | 'normal' | 'widthAxis' | 'sizeIn'>[]): CheckTag[] {
  return tags.map((t) => ({
    id: t.tagId,
    name: `Tag ${t.tagId}`,
    center: [t.center[0], t.center[1], t.center[2]],
    normal: [t.normal[0], t.normal[1], t.normal[2]],
    widthAxis: [t.widthAxis[0], t.widthAxis[1], t.widthAxis[2]],
    sizeIn: t.sizeIn,
    source: 'field',
  }));
}

/** The layout's tags, then the field model's tags for ids the layout has no pose for. */
export function mergeCheckTags(layoutTags: readonly CheckTag[], fieldTags: readonly CheckTag[]): CheckTag[] {
  const have = new Set(layoutTags.map((t) => t.id));
  return [...layoutTags, ...fieldTags.filter((t) => !have.has(t.id))];
}

// ---------------------------------------------------------------------------------------------------------------
// The camera on the field
// ---------------------------------------------------------------------------------------------------------------

/** A robot pose (tracking point, inches; heading radians, counterclockwise) in a field frame. */
export interface CheckPose {
  x: number;
  y: number;
  headingRad: number;
  frame: FieldFrame;
}

/** routePlan's frame conversions, in the shape `@shared/robot3dFrames.ts` takes them. */
export const FRAME_HELPERS: FrameHelpers = { framePointToPedro, pedroPointToFrame, frameHeadingToPedro, pedroHeadingToFrame };

/** True when a POI carries camera values (a field of view and a resolution). */
export function isCameraPoi(p: Pick<Poi, 'camera'>): boolean {
  const c = p.camera;
  return !!c && c.hfovDeg > 0 && c.vfovDeg > 0 && Array.isArray(c.resolution) && c.resolution[0] > 0 && c.resolution[1] > 0;
}

/** The camera points of a POI list, in list order. */
export function cameraPois<T extends Pick<Poi, 'camera'>>(pois: readonly T[]): T[] {
  return pois.filter(isCameraPoi);
}

/**
 * The camera model of a camera POI at a robot pose, in the scene frame (pedro), or null when the POI has no camera
 * values. An explicit `direction` on the POI sets the yaw and pitch, as it does for the POI's ray.
 */
export function cameraAtPose(poi: Poi, pose: CheckPose, fieldSizeIn: number): CameraModel | null {
  if (!isCameraPoi(poi) || !poi.camera) return null;
  const f = poiToField(poi, { x: pose.x, y: pose.y, headingRad: pose.headingRad }, { frame: pose.frame, fieldSizeIn, helpers: FRAME_HELPERS, outFrame: 'pedro' });
  const aim = poi.direction ? yawPitchFromDirection(f.direction) : { yawDeg: f.yawDeg, pitchDeg: f.pitchDeg };
  return {
    pose: cameraPoseFromPose3({ xIn: f.xIn, yIn: f.yIn, zIn: f.zIn, yawDeg: aim.yawDeg, pitchDeg: aim.pitchDeg, rollDeg: f.rollDeg }),
    intrinsics: intrinsicsFromCameraSpec(poi.camera),
  };
}

/** Why a tag is not in view, or '' when it is. */
export type ViewMiss = '' | 'behind' | 'outside' | 'edgeOn';

/** Whether the camera can read a tag: every corner in front of it and inside the image, and the face not edge-on. */
export function tagInView(camera: CameraModel, tag: CheckTag): ViewMiss {
  const cam = [camera.pose.x, camera.pose.y, camera.pose.z];
  for (const c of tagCorners({ center: tag.center, normal: tag.normal, widthAxis: tag.widthAxis }, tag.sizeIn)) {
    const p = projectFieldPoint(camera, c);
    if (!p) return 'behind';
    if (!isInImage(camera, p)) return 'outside';
  }
  if (incidenceRad(cam, tag.center, tag.normal) * (180 / Math.PI) >= CAMERA_CHECK_LIMITS.maxIncidenceDeg) return 'edgeOn';
  return '';
}

/** A tag in view with its predicted angles and its distance from the camera (inches). */
export interface PredictedTag {
  tag: CheckTag;
  predicted: TxTy;
  rangeIn: number;
}

/** The tags in the camera's view, nearest first, each with its predicted tx and ty (the 'sim' convention, C5). */
export function predictVisibleTags(camera: CameraModel, tags: readonly CheckTag[]): PredictedTag[] {
  const out: PredictedTag[] = [];
  const p = camera.pose;
  for (const tag of tags) {
    if (tagInView(camera, tag)) continue;
    const predicted = predictTxTy(camera, tag.center, 'sim');
    if (!predicted) continue;
    out.push({ tag, predicted, rangeIn: Math.hypot(tag.center[0] - p.x, tag.center[1] - p.y, tag.center[2] - p.z) });
  }
  return out.sort((a, b) => a.rangeIn - b.rangeIn || a.tag.id - b.tag.id);
}

// ---------------------------------------------------------------------------------------------------------------
// Measured values
// ---------------------------------------------------------------------------------------------------------------

type TopicMap = Record<string, TopicInfo>;

/** The topics the measured values come from (undefined when the robot publishes none for that role). */
export interface MeasuredTopics {
  tx?: string;
  ty?: string;
  tagIds?: string;
  tagId?: string;
  valid?: string;
}

/** What the robot reports now. */
export interface Measured {
  txDeg: number | null;
  tyDeg: number | null;
  /** Every tag id the camera reports (may be empty). */
  tagIds: number[];
  /** The id of the tag the angles belong to (the tagId role), or null. */
  primaryId: number | null;
  /** The camera's valid flag, or null when the robot publishes none. */
  valid: boolean | null;
  topics: MeasuredTopics;
}

/** The camera group to read for a camera POI: the vision group named like the POI, else the only one, else none. */
export function cameraGroupFor(topics: TopicMap, poiName: string): string | undefined {
  const groups = visionGroups(topics);
  const want = poiName.trim().toLowerCase();
  return groups.find((g) => g.toLowerCase() === want) ?? (groups.length === 1 ? groups[0] : undefined);
}

/** The measured topics: by role first (within `group` when given), then by the fallback names. */
export function measuredTopics(topics: TopicMap, group?: string): MeasuredTopics {
  return {
    tx: resolveRoleTopic(topics, 'tx', group),
    ty: resolveRoleTopic(topics, 'ty', group),
    tagIds: resolveRoleTopic(topics, 'tagIds', group),
    tagId: resolveRoleTopic(topics, 'tagId', group),
    valid: resolveRoleTopic(topics, 'visionValid', group),
  };
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The measured values from the robot's topics and values. */
export function readMeasured(topics: TopicMap, values: Record<string, unknown>, group?: string): Measured {
  const t = measuredTopics(topics, group);
  const at = (name: string | undefined) => (name ? values[name] : undefined);
  // AprilTag ids are 0 or more: a Limelight reports tid -1 when it sees no tag
  const ids = tagIdList(at(t.tagIds)).map(Number).filter((n) => Number.isInteger(n) && n >= 0);
  const primary = num(at(t.tagId));
  const valid = at(t.valid);
  return {
    txDeg: num(at(t.tx)),
    tyDeg: num(at(t.ty)),
    tagIds: ids,
    primaryId: primary !== null && Number.isInteger(primary) && primary >= 0 ? primary : null,
    valid: typeof valid === 'boolean' ? valid : null,
    topics: t,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------------------------------------------

export type CameraCheckReason = 'noCameraPoi' | 'noPose' | 'noTags' | 'noTagInView' | 'noTopics' | 'noTarget' | 'notInView' | 'ambiguous';

export interface CameraCheckInput {
  /** The chosen camera point, or null when the robot has none. */
  poi: Poi | null;
  pose: CheckPose | null;
  fieldSizeIn: number;
  tags: readonly CheckTag[];
  measured: Measured;
}

/** One table row: a tag in view, or a tag the camera reports that is not in view. */
export interface CameraCheckRow {
  id: number;
  name: string;
  /** Null when the tag is not in this camera's view. */
  predicted: TxTy | null;
  /** The measured angles when they belong to this tag, else null. */
  measured: TxTy | null;
  /** Measured minus predicted, when both are known. */
  diff: TxTy | null;
  /** The camera lists this tag among the ones it sees. */
  seen: boolean;
  /** The measured angles are this tag's. */
  matched: boolean;
  flagTx: boolean;
  flagTy: boolean;
}

export interface CameraCheckResult {
  rows: CameraCheckRow[];
  /** The tag the measured angles were compared with, or null. */
  matchedId: number | null;
  /** Why nothing was compared, or null when a tag was compared. */
  reason: CameraCheckReason | null;
  /** The reason in words ('' when compared). */
  message: string;
  /** Plain-words hints for the large differences (empty when none). */
  hints: string[];
}

/** An angle difference for the hints: one decimal, without a sign, with the degree sign. */
export function degText(v: number): string {
  return `${Math.abs(v).toFixed(1)}°`;
}

/** The hints for one compared tag (see the file header for the roll). */
export function differenceHints(predicted: TxTy, measured: TxTy, rollRad: number): string[] {
  const flag = CAMERA_CHECK_LIMITS.flagDeg;
  const dTx = measured.txDeg - predicted.txDeg;
  const dTy = measured.tyDeg - predicted.tyDeg;
  if (!isLargeDiff(dTx) && !isLargeDiff(dTy)) return [];
  // Opposite signs on both angles (the pair turned half a turn): a roll that is off by 180 degrees. Near the image
  // center a flip is no bigger than a small aim error, so it needs the predicted pair at least rollMinDeg out.
  const flipped = Math.abs(measured.txDeg + predicted.txDeg) <= flag && Math.abs(measured.tyDeg + predicted.tyDeg) <= flag;
  if (flipped && Math.hypot(predicted.txDeg, predicted.tyDeg) >= CAMERA_CHECK_LIMITS.rollMinDeg) return [CAMERA_CHECK_TEXT.roll];
  // Turn the difference back by the roll: in the unrolled image tx0 = -(bearing - yaw) and ty0 = elevation - pitch.
  const c = Math.cos(rollRad), s = Math.sin(rollRad);
  const dTx0 = dTx * c + dTy * s;
  const dTy0 = -dTx * s + dTy * c;
  // The reported axis an unrolled axis lands on (roll 0 or 180: the same axis), and its share of the difference.
  const onAxis = (ux: number, uy: number): { axis: 'tx' | 'ty'; d: number } => {
    const rx = ux * c - uy * s, ry = ux * s + uy * c;
    return Math.abs(ry) >= Math.abs(rx) ? { axis: 'ty', d: ry } : { axis: 'tx', d: rx };
  };
  const out: string[] = [];
  if (isLargeDiff(dTy0)) {
    // The tag sits higher in the image than predicted: the camera tips up less than the POI says.
    const r = onAxis(0, dTy0);
    out.push(CAMERA_CHECK_TEXT.pitch(r.axis, degText(dTy0), r.d > 0, dTy0 > 0));
  }
  if (isLargeDiff(dTx0)) {
    // The tag sits farther right than predicted: the camera points farther left than the POI says.
    const r = onAxis(dTx0, 0);
    out.push(CAMERA_CHECK_TEXT.yaw(r.axis, degText(dTx0), r.d > 0, dTx0 > 0));
  }
  return out;
}

function empty(reason: CameraCheckReason, rows: CameraCheckRow[] = [], message?: string): CameraCheckResult {
  const m = CAMERA_CHECK_TEXT[reason];
  return { rows, matchedId: null, reason, message: message ?? (typeof m === 'string' ? m : ''), hints: [] };
}

type Match = { ok: true; id: number } | { ok: false; reason: 'notInView' | 'ambiguous' | 'noTagInView'; id?: number; n?: number };

/** Which predicted tag the measured angles belong to: its id, or the reason none can be chosen. */
function matchTag(visible: readonly PredictedTag[], m: Measured, at: TxTy): Match {
  const inView = (id: number) => visible.some((v) => v.tag.id === id);
  if (m.primaryId !== null && (m.tagIds.length === 0 || m.tagIds.includes(m.primaryId))) {
    return inView(m.primaryId) ? { ok: true, id: m.primaryId } : { ok: false, reason: 'notInView', id: m.primaryId };
  }
  if (m.tagIds.length === 1) return inView(m.tagIds[0]) ? { ok: true, id: m.tagIds[0] } : { ok: false, reason: 'notInView', id: m.tagIds[0] };
  const pool = m.tagIds.length ? visible.filter((v) => m.tagIds.includes(v.tag.id)) : [...visible];
  if (!pool.length) return m.tagIds.length ? { ok: false, reason: 'notInView', id: m.tagIds[0] } : { ok: false, reason: 'noTagInView' };
  if (pool.length === 1) return { ok: true, id: pool[0].tag.id };
  const near = pool
    .map((v) => ({ id: v.tag.id, d: Math.hypot(v.predicted.txDeg - at.txDeg, v.predicted.tyDeg - at.tyDeg) }))
    .sort((a, b) => a.d - b.d);
  if (near[0].d + CAMERA_CHECK_LIMITS.matchMarginDeg <= near[1].d) return { ok: true, id: near[0].id };
  return { ok: false, reason: 'ambiguous', n: pool.length };
}

/** Rounds away float dust so -0.00001 reads as 0 (values are shown to a tenth of a degree). */
const clean = (v: number) => Math.round(v * 1e6) / 1e6 + 0;

/** The Camera check: predicted, measured, and the differences per tag, with hints or the reason nothing compares. */
export function cameraCheck(input: CameraCheckInput): CameraCheckResult {
  const { poi, pose } = input;
  // without a target the tag ids may be stale (the simulator keeps its last tagId), so no tag counts as seen
  const m: Measured = input.measured.valid === false ? { ...input.measured, tagIds: [], primaryId: null } : input.measured;
  if (!poi || !isCameraPoi(poi)) return empty('noCameraPoi');
  if (!pose) return empty('noPose');
  if (!input.tags.length) return empty('noTags');
  const camera = cameraAtPose(poi, pose, input.fieldSizeIn);
  if (!camera) return empty('noCameraPoi');
  const visible = predictVisibleTags(camera, input.tags);
  const rows: CameraCheckRow[] = visible.map((v) => ({
    id: v.tag.id,
    name: v.tag.name,
    predicted: { txDeg: clean(v.predicted.txDeg), tyDeg: clean(v.predicted.tyDeg) },
    measured: null,
    diff: null,
    seen: m.tagIds.includes(v.tag.id) || m.primaryId === v.tag.id,
    matched: false,
    flagTx: false,
    flagTy: false,
  }));
  // tags the camera reports that are not in this camera's view (after the ones in view)
  const extra = [...new Set([...(m.primaryId !== null ? [m.primaryId] : []), ...m.tagIds])].filter((id) => !rows.some((r) => r.id === id));
  for (const id of extra.sort((a, b) => a - b)) {
    const tag = input.tags.find((t) => t.id === id);
    rows.push({ id, name: tag?.name ?? `Tag ${id}`, predicted: null, measured: null, diff: null, seen: true, matched: false, flagTx: false, flagTy: false });
  }
  if (!m.topics.tx || !m.topics.ty) return empty(visible.length ? 'noTopics' : 'noTagInView', rows);
  if (m.valid === false || m.txDeg === null || m.tyDeg === null) return empty(visible.length ? 'noTarget' : 'noTagInView', rows);
  if (!visible.length && !extra.length) return empty('noTagInView', rows);
  const at: TxTy = { txDeg: m.txDeg, tyDeg: m.tyDeg };
  const match = matchTag(visible, m, at);
  if (!match.ok) {
    const message = match.reason === 'notInView' ? CAMERA_CHECK_TEXT.notInView(match.id ?? 0) : match.reason === 'ambiguous' ? CAMERA_CHECK_TEXT.ambiguous(match.n ?? 0) : undefined;
    return empty(match.reason, rows, message);
  }
  const row = rows.find((r) => r.id === match.id) as CameraCheckRow;
  const pred = row.predicted as TxTy;
  row.matched = true;
  row.seen = true;
  row.measured = { txDeg: clean(at.txDeg), tyDeg: clean(at.tyDeg) };
  row.diff = { txDeg: clean(at.txDeg - pred.txDeg), tyDeg: clean(at.tyDeg - pred.tyDeg) };
  row.flagTx = isLargeDiff(row.diff.txDeg);
  row.flagTy = isLargeDiff(row.diff.tyDeg);
  return { rows, matchedId: row.id, reason: null, message: '', hints: differenceHints(pred, row.measured, camera.pose.rollRad) };
}
