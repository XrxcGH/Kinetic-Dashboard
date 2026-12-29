// AprilTag layouts for the field presets. One JSON file per layout in
// ./tagLayouts/, in inches, in the FTC field frame, each citing its source: the FTC SDK AprilTagGameDatabase values,
// read from the SDK. No value comes from the official field CAD: where the SDK gives no field pose
// (the DECODE obelisk, the BIOBUZZ clusters, the sample tags), the pose is null and teams add measured positions in the
// tag map editor.
//
// Field presets name a layout with `FieldPreset.tagLayout` (field/presets), and a season pack may name one with its
// optional `tagLayout` key (@shared/season); both hold an id from TAG_LAYOUT_IDS and never copy tag data.
//
// Pure (no React, no DOM): relative runtime imports carry the .ts suffix and JSON imports carry `type: 'json'`, so
// node --test loads this file directly.
import centerstage from './tagLayouts/centerstage.json' with { type: 'json' };
import intothedeep from './tagLayouts/intothedeep.json' with { type: 'json' };
import decode from './tagLayouts/decode.json' with { type: 'json' };
import biobuzz from './tagLayouts/biobuzz.json' with { type: 'json' };
import sample from './tagLayouts/sample.json' with { type: 'json' };

export const TAG_LAYOUT_FORMAT = 'kinetic.tagLayout/1';

/** The frame note every layout carries (FTC center origin, heading 0 along +X, CCW-positive). */
export const TAG_FRAME_NOTE =
  'FTC field frame: origin at the field center, +Z up, right-handed; heading 0 along +X, counterclockwise positive. ' +
  'Positions are inches. Each pose orientation is the SDK quaternion (w, x, y, z) of the tag in this frame.';

/** A tag's field pose: position in inches and the SDK orientation quaternion (w, x, y, z), FTC field frame. */
export interface TagFieldPose {
  x: number;
  y: number;
  z: number;
  qw: number;
  qx: number;
  qy: number;
  qz: number;
}

/** A single tag. `size` is the black-square edge in inches (the SDK's tag size); `pose` is null when unknown. */
export interface TagEntry {
  id: number;
  name: string;
  size: number;
  pose: TagFieldPose | null;
}

/** A cluster member: its offset is the SDK `positionInClusterPlane`, inches in the cluster's own frame. */
export interface TagClusterMember {
  id: number;
  size: number;
  offset: { x: number; y: number; z: number };
}

/** A group of tags that move together (BIOBUZZ cells, the sample goal). `pose` is the cluster's field pose or null. */
export interface TagCluster {
  id: string;
  name: string;
  shortName: string;
  pose: TagFieldPose | null;
  members: TagClusterMember[];
}

export interface TagLayoutFrame {
  /** Always the FTC field frame (center origin). */
  id: 'ftc';
  note: string;
  /** Present when a season's FTC frame differs from the earlier one: 'decode' (inverted, see seasonNote). */
  convention?: string;
  /** Season specifics of the frame or the poses, in plain words. */
  seasonNote?: string;
  /** Set by layoutInKineticFrame when it turned the layout's poses 180 degrees; never in a shipped file. */
  turned?: boolean;
}

export interface TagLayoutSource {
  /** One line naming where the values come from. */
  text: string;
  /** The SDK artifact read, for example `org.firstinspires.ftc:Vision:12.0.0`. */
  artifact: string;
  /** The SDK method that builds the library. */
  method: string;
  /** Always false: no shipped layout uses CAD-measured values. */
  cadDerived: false;
}

export interface TagLayout {
  format: typeof TAG_LAYOUT_FORMAT;
  id: string;
  name: string;
  /** Season years, for example `2024-2025`, or `any` for the sample tags. */
  season: string;
  units: 'inches';
  family: 'tag36h11';
  frame: TagLayoutFrame;
  source: TagLayoutSource;
  tags: TagEntry[];
  clusters: TagCluster[];
}

/** Every shipped layout id, newest season last; `sample` is the SDK sample OpMode tags. */
export const TAG_LAYOUT_IDS = ['centerstage', 'intothedeep', 'decode', 'biobuzz', 'sample'] as const;
export type TagLayoutId = (typeof TAG_LAYOUT_IDS)[number];

const LAYOUTS: Record<TagLayoutId, TagLayout> = {
  centerstage: centerstage as unknown as TagLayout,
  intothedeep: intothedeep as unknown as TagLayout,
  decode: decode as unknown as TagLayout,
  biobuzz: biobuzz as unknown as TagLayout,
  sample: sample as unknown as TagLayout,
};

/** For a season that Kinetic has no layout for: only the tags the team measured, in Kinetic's FTC frame. */
export const OWN_TAGS: TagLayout = { ...LAYOUTS.decode, id: 'own', name: 'My own tags', season: 'any', tags: [], clusters: [] };
/** The saved list (TEAM_TAGS_KEY) of the team's tags for such a season. */
export const ownTagList = (seasonId: string) => `own:${seasonId}`;
export const isOwnTagList = (id: string) => id.startsWith('own:');

export function isTagLayoutId(id: unknown): id is TagLayoutId {
  return typeof id === 'string' && (TAG_LAYOUT_IDS as readonly string[]).includes(id);
}

/** The layout for an id, or undefined when Kinetic ships no such layout. */
export function tagLayout(id: string | null | undefined): TagLayout | undefined {
  return isTagLayoutId(id) ? LAYOUTS[id] : undefined;
}

/** A tag as found in a layout: single tags carry their own pose; cluster members name their cluster. */
export interface TagLookup {
  id: number;
  size: number;
  name: string;
  pose: TagFieldPose | null;
  cluster?: { id: string; offset: { x: number; y: number; z: number } };
}

/** Every tag id in a layout (single tags, then cluster members), in file order. */
export function layoutTagIds(layout: TagLayout): number[] {
  return [...layout.tags.map((t) => t.id), ...layout.clusters.flatMap((c) => c.members.map((m) => m.id))];
}

/** One tag of a layout by id, or undefined. */
export function findTag(layout: TagLayout, id: number): TagLookup | undefined {
  const t = layout.tags.find((x) => x.id === id);
  if (t) return { id: t.id, size: t.size, name: t.name, pose: t.pose };
  for (const c of layout.clusters) {
    const m = c.members.find((x) => x.id === id);
    if (m) return { id: m.id, size: m.size, name: `${c.name} ${m.id}`, pose: null, cluster: { id: c.id, offset: m.offset } };
  }
  return undefined;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function poseProblems(pose: unknown, at: string): string[] {
  if (pose === null) return [];
  if (!isObj(pose)) return [`${at}: pose must be an object or null`];
  const out: string[] = [];
  for (const k of ['x', 'y', 'z', 'qw', 'qx', 'qy', 'qz']) if (!isNum(pose[k])) out.push(`${at}.${k}: not a number`);
  if (out.length) return out;
  const p = pose as unknown as TagFieldPose;
  const norm = Math.hypot(p.qw, p.qx, p.qy, p.qz);
  if (Math.abs(norm - 1) > 1e-4) out.push(`${at}: quaternion is not unit length (${norm.toFixed(6)})`);
  // Inches on a 12 ft field: anything past about 6.5 ft from the center is not on the field.
  if (Math.abs(p.x) > 80 || Math.abs(p.y) > 80 || p.z < -1 || p.z > 80) out.push(`${at}: position is off the field (inches?)`);
  return out;
}

/**
 * Problems with a layout object (an empty list means valid): the format, inches, the frame note, a source, unique
 * tag ids across single tags and cluster members, positive sizes, and poses that are null or on the field. Used by
 * the tests and by imports before a layout is trusted.
 */
export function tagLayoutProblems(raw: unknown): string[] {
  if (!isObj(raw)) return ['layout: not an object'];
  const out: string[] = [];
  if (raw.format !== TAG_LAYOUT_FORMAT) out.push(`format: expected ${TAG_LAYOUT_FORMAT}`);
  if (typeof raw.id !== 'string' || !raw.id) out.push('id: missing');
  if (typeof raw.name !== 'string' || !raw.name) out.push('name: missing');
  if (raw.units !== 'inches') out.push('units: must be inches');
  if (raw.family !== 'tag36h11') out.push('family: must be tag36h11');
  const frame = raw.frame;
  if (!isObj(frame) || frame.id !== 'ftc') out.push('frame.id: must be ftc');
  else if (typeof frame.note !== 'string' || !frame.note.trim()) out.push('frame.note: missing');
  const source = raw.source;
  if (!isObj(source) || typeof source.text !== 'string' || !source.text.trim()) out.push('source.text: missing');
  else if (source.cadDerived !== false) out.push('source.cadDerived: must be false');
  if (!Array.isArray(raw.tags)) out.push('tags: must be a list');
  if (!Array.isArray(raw.clusters)) out.push('clusters: must be a list');
  if (out.length) return out;

  const seen = new Set<number>();
  const checkId = (id: unknown, at: string) => {
    if (!Number.isInteger(id) || (id as number) < 0) out.push(`${at}.id: not a whole number`);
    else if (seen.has(id as number)) out.push(`${at}.id: ${id} is used twice`);
    else seen.add(id as number);
  };
  const checkSize = (size: unknown, at: string) => {
    if (!isNum(size) || size <= 0 || size > 24) out.push(`${at}.size: must be a positive size in inches`);
  };
  (raw.tags as unknown[]).forEach((t, i) => {
    const at = `tags[${i}]`;
    if (!isObj(t)) return void out.push(`${at}: not an object`);
    checkId(t.id, at);
    checkSize(t.size, at);
    if (typeof t.name !== 'string') out.push(`${at}.name: missing`);
    out.push(...poseProblems(t.pose, `${at}.pose`));
  });
  (raw.clusters as unknown[]).forEach((c, i) => {
    const at = `clusters[${i}]`;
    if (!isObj(c)) return void out.push(`${at}: not an object`);
    if (typeof c.id !== 'string' || !c.id) out.push(`${at}.id: missing`);
    out.push(...poseProblems(c.pose, `${at}.pose`));
    if (!Array.isArray(c.members) || c.members.length === 0) return void out.push(`${at}.members: must be a non-empty list`);
    c.members.forEach((m: unknown, j: number) => {
      const mat = `${at}.members[${j}]`;
      if (!isObj(m)) return void out.push(`${mat}: not an object`);
      checkId(m.id, mat);
      checkSize(m.size, mat);
      const o = m.offset;
      if (!isObj(o) || !isNum(o.x) || !isNum(o.y) || !isNum(o.z)) out.push(`${mat}.offset: needs x, y, and z in inches`);
    });
  });
  return out;
}

// ------------------------------------------------------------------------------------------------ frames
// Kinetic's `ftc` frame (KineticFrames) has +X toward the audience wall, which is the DECODE frame. CENTERSTAGE and INTO
// THE DEEP put the audience at negative X, so their SDK poses are turned 180 degrees about +Z before they are drawn,
// compared, or exported (the simulator's SimCamera.turnsLayout is the Java reference).

/** The `frame.convention` of a layout already in Kinetic's FTC frame. */
export const KINETIC_FRAME_CONVENTION = 'decode';

/** True when a layout's poses must be turned 180 degrees to land in Kinetic's FTC frame (every non-DECODE layout). */
export function layoutTurns(layout: { frame: { convention?: string } }): boolean {
  return layout.frame.convention !== KINETIC_FRAME_CONVENTION;
}

/** True when a layout has any field pose (a tag or a cluster), so a turn changes something. */
export function layoutHasPoses(layout: TagLayout): boolean {
  return layout.tags.some((t) => t.pose) || layout.clusters.some((c) => c.pose);
}

/** A field pose turned 180 degrees about +Z: (x, y) negated, and the turn applied to the quaternion (q' = z180 * q). */
export function turnPose180(p: TagFieldPose): TagFieldPose {
  return { x: -p.x + 0, y: -p.y + 0, z: p.z, qw: -p.qz + 0, qx: -p.qy + 0, qy: p.qx, qz: p.qw };
}

/**
 * The layout in Kinetic's FTC frame: unchanged for DECODE; otherwise a copy with every tag and cluster pose turned 180
 * degrees and the frame marked as the DECODE convention (cluster member offsets are in the cluster's own frame and stay).
 * `frame.turned` (and a new season note) is set only when a pose was turned; a layout with no pose keeps its note.
 */
export function layoutInKineticFrame(layout: TagLayout): TagLayout {
  if (!layoutTurns(layout)) return layout;
  const turn = (p: TagFieldPose | null) => (p ? turnPose180(p) : null);
  const turned = layoutHasPoses(layout)
    ? { turned: true, seasonNote: `Turned 180 degrees about +Z from the ${layout.name} SDK frame into Kinetic's FTC frame (the DECODE frame).` }
    : {};
  return {
    ...layout,
    frame: { ...layout.frame, convention: KINETIC_FRAME_CONVENTION, ...turned },
    tags: layout.tags.map((t) => ({ ...t, pose: turn(t.pose) })),
    clusters: layout.clusters.map((c) => ({ ...c, pose: turn(c.pose), members: c.members.map((m) => ({ ...m, offset: { ...m.offset } })) })),
  };
}

// ------------------------------------------------------------------------------------------------ tag orientation
// The SDK tag frame has x to the right, y down, and z into the tag, so the tag faces along its -z axis. A tag is
// described here by the way it faces: `yawDeg` (counterclockwise from +X) and `tiltDeg` (how far its face leans back
// toward the sky; 0 is a vertical tag, 30 is a CENTERSTAGE backdrop tag, 90 is a tag flat on the floor facing up).

const RAD = Math.PI / 180;

/** The way a tag faces (degrees) from its SDK orientation quaternion. */
export function tagFacing(p: Pick<TagFieldPose, 'qw' | 'qx' | 'qy' | 'qz'>): { yawDeg: number; tiltDeg: number } {
  const n = Math.hypot(p.qw, p.qx, p.qy, p.qz) || 1;
  const w = p.qw / n, x = p.qx / n, y = p.qy / n, z = p.qz / n;
  const nx = -2 * (x * z + w * y);
  const ny = -2 * (y * z - w * x);
  const nz = -(1 - 2 * (x * x + y * y));
  const flat = Math.hypot(nx, ny);
  let yawDeg = flat > 1e-9 ? Math.atan2(ny, nx) / RAD : 0;
  if (yawDeg <= -180 + 1e-9) yawDeg = 180; // (-180, 180]
  const tiltDeg = Math.atan2(nz, flat) / RAD;
  return { yawDeg: yawDeg + 0, tiltDeg: tiltDeg + 0 };
}

/** A unit quaternion (w, x, y, z; w >= 0) from a row-major 3 x 3 rotation matrix (Shepperd's method). */
export function quaternionFromMatrix(m: readonly number[]): { qw: number; qx: number; qy: number; qz: number } {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = m;
  const tr = m00 + m11 + m22;
  let w: number, x: number, y: number, z: number;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    w = s / 4; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s; x = s / 4; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s; x = (m01 + m10) / s; y = s / 4; z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = s / 4;
  }
  const n = Math.hypot(w, x, y, z) || 1;
  const k = w < 0 ? -1 / n : 1 / n;
  return { qw: w * k + 0, qx: x * k + 0, qy: y * k + 0, qz: z * k + 0 };
}

/** The row-major 3 x 3 rotation matrix of a quaternion (w, x, y, z), normalized first. */
export function matrixFromQuaternion(p: Pick<TagFieldPose, 'qw' | 'qx' | 'qy' | 'qz'>): number[] {
  const n = Math.hypot(p.qw, p.qx, p.qy, p.qz) || 1;
  const w = p.qw / n, x = p.qx / n, y = p.qy / n, z = p.qz / n;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
  ];
}

/** The SDK orientation quaternion of a tag that faces `yawDeg` with its face leaned back `tiltDeg` (see tagFacing). */
export function quaternionFromFacing(yawDeg: number, tiltDeg: number): { qw: number; qx: number; qy: number; qz: number } {
  const c = Math.cos(yawDeg * RAD), s = Math.sin(yawDeg * RAD);
  const ct = Math.cos(tiltDeg * RAD), st = Math.sin(tiltDeg * RAD);
  // Columns: the tag's x (right, level), y (down its face), and z (into the tag) axes in the field frame.
  const xa = [-s, c, 0];
  const za = [-ct * c, -ct * s, -st];
  const ya = [st * c, st * s, -ct];
  return quaternionFromMatrix([xa[0], ya[0], za[0], xa[1], ya[1], za[1], xa[2], ya[2], za[2]]);
}

// ------------------------------------------------------------------------------------------------ team-measured tags
// Tags a team measured on its own field: positions in inches and the facing in degrees, in Kinetic's FTC frame.
// They are saved as an app setting (lib/storage.ts, one list per layout id), not per project.

/** App setting (localStorage JSON): {layoutId or ownTagList: TeamTag[]}. */
export const TEAM_TAGS_KEY = 'kinetic.tagMap.teamTags';
/** Half the 12 ft field plus a little: a team tag farther than this from the center (inches) is off the field. */
export const TEAM_TAG_LIMIT_IN = 72;

export interface TeamTag {
  id: number;
  name: string;
  /** Always the FTC family. */
  family: 'tag36h11';
  /** Black-square edge, inches. */
  size: number;
  x: number;
  y: number;
  z: number;
  /** The way the tag faces, degrees counterclockwise from +X. */
  yawDeg: number;
  /** How far the face leans back, degrees (0 vertical, 90 flat facing up). */
  tiltDeg: number;
}

/** The field pose of a team tag (Kinetic's FTC frame). */
export function teamTagPose(t: TeamTag): TagFieldPose {
  return { x: t.x, y: t.y, z: t.z, ...quaternionFromFacing(t.yawDeg, t.tiltDeg) };
}

/** A new team tag for an id: the layout's name, size, and pose when it has them (in Kinetic's FTC frame). */
export function newTeamTag(layout: TagLayout, id: number): TeamTag {
  const k = layoutInKineticFrame(layout);
  const found = findTag(k, id);
  const pose = found?.pose ?? null;
  const facing = pose ? tagFacing(pose) : { yawDeg: 0, tiltDeg: 0 };
  const round = (v: number, d = 2) => Number(v.toFixed(d)) + 0;
  return {
    id,
    name: found?.name ?? `Tag ${id}`,
    family: 'tag36h11',
    size: found?.size ?? (layout.tags[0]?.size ?? layout.clusters[0]?.members[0]?.size ?? 2),
    x: pose ? round(pose.x) : 0,
    y: pose ? round(pose.y) : 0,
    z: pose ? round(pose.z) : 0,
    yawDeg: round(facing.yawDeg, 1),
    tiltDeg: round(facing.tiltDeg, 1),
  };
}

/**
 * The saved team tags of one list, keeping only well-formed entries (the stored JSON may be old or edited).  A season's
 * own list that is not there yet gives the tags of `drawn`, the layout of the field drawing in use, if it has one.
 */
export function readTeamTags(stored: unknown, listId: string, drawn?: string): TeamTag[] {
  if (!isObj(stored)) return [];
  const list = stored[drawn && isOwnTagList(listId) && !(listId in stored) ? drawn : listId];
  if (!Array.isArray(list)) return [];
  const out: TeamTag[] = [];
  for (const t of list) {
    if (!isObj(t)) continue;
    const nums = ['id', 'size', 'x', 'y', 'z', 'yawDeg', 'tiltDeg'] as const;
    if (!nums.every((k) => isNum(t[k]))) continue;
    out.push({
      id: t.id as number,
      name: typeof t.name === 'string' ? t.name : `Tag ${t.id}`,
      family: 'tag36h11',
      size: t.size as number,
      x: t.x as number,
      y: t.y as number,
      z: t.z as number,
      yawDeg: t.yawDeg as number,
      tiltDeg: t.tiltDeg as number,
    });
  }
  return out;
}

/**
 * The layout in Kinetic's FTC frame with the team's tags: a team tag replaces the layout's tag of the same id (also a
 * cluster member, whose cluster loses it; an emptied cluster is dropped), and every other team tag is added.
 */
export function withTeamTags(layout: TagLayout, tags: readonly TeamTag[]): TagLayout {
  const k = layoutInKineticFrame(layout);
  if (!tags.length) return k;
  const ids = new Set(tags.map((t) => t.id));
  return {
    ...k,
    tags: [
      ...k.tags.filter((t) => !ids.has(t.id)),
      ...tags.map((t) => ({ id: t.id, name: t.name, size: t.size, pose: teamTagPose(t) })),
    ],
    clusters: k.clusters
      .map((c) => ({ ...c, members: c.members.filter((m) => !ids.has(m.id)) }))
      .filter((c) => c.members.length > 0),
  };
}

/** A team tag from a layout tag with a pose (an imported .fmap tag, for example), rounded for editing. */
export function teamTagFromEntry(t: TagEntry & { pose: TagFieldPose }): TeamTag {
  const f = tagFacing(t.pose);
  const r = (v: number, d: number) => Number(v.toFixed(d)) + 0;
  return { id: t.id, name: t.name, family: 'tag36h11', size: r(t.size, 4), x: r(t.pose.x, 3), y: r(t.pose.y, 3), z: r(t.pose.z, 3), yawDeg: r(f.yawDeg, 2), tiltDeg: r(f.tiltDeg, 2) };
}

/**
 * Problems with the team's tags, in plain words (an empty list means valid): whole-number ids used once, a name, a
 * size in inches, a position on the field, and finite angles; then the merged layout must pass tagLayoutProblems.
 */
export function teamTagProblems(layout: TagLayout, tags: readonly TeamTag[]): string[] {
  const out: string[] = [];
  const seen = new Set<number>();
  for (const t of tags) {
    const who = Number.isFinite(t.id) ? `Tag ${t.id}` : 'A tag';
    if (!Number.isInteger(t.id) || t.id < 0) out.push(`${who}: the id must be a whole number, 0 or more.`);
    else if (seen.has(t.id)) out.push(`${who}: the id is used twice.`);
    else seen.add(t.id);
    if (!t.name.trim()) out.push(`${who}: give it a name.`);
    if (!isNum(t.size) || t.size <= 0 || t.size > 24) out.push(`${who}: the size must be more than 0 and at most 24 inches.`);
    if (![t.x, t.y, t.z].every(isNum)) out.push(`${who}: x, y, and z must be numbers.`);
    else {
      if (Math.abs(t.x) > TEAM_TAG_LIMIT_IN || Math.abs(t.y) > TEAM_TAG_LIMIT_IN) {
        out.push(`${who}: x and y must be within ${TEAM_TAG_LIMIT_IN} inches of the field center.`);
      }
      if (t.z < 0 || t.z > 80) out.push(`${who}: z must be from 0 to 80 inches.`);
    }
    if (!isNum(t.yawDeg) || !isNum(t.tiltDeg)) out.push(`${who}: the facing and tilt must be numbers.`);
    else if (Math.abs(t.tiltDeg) > 90) out.push(`${who}: the tilt must be from -90 to 90 degrees.`);
  }
  if (out.length) return out;
  return tagLayoutProblems(withTeamTags(layout, tags));
}

// ------------------------------------------------------------------------------------------------ Java snippet

const javaFloat = (v: number) => `${Number(v.toFixed(7)) + 0}f`;
const javaDouble = (v: number) => {
  const s = String(Number(v.toFixed(6)) + 0);
  return /[.eE]/.test(s) ? s : `${s}.0`;
};
const javaString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\u0000-\u001f\u007f]/g, ' ')}"`;

/** The Java class name the snippet declares (Save names the file after it). */
export const JAVA_TAG_LIBRARY_CLASS = 'TeamTagLibrary';

/**
 * A Java 8 class that builds the layout as an SDK AprilTagLibrary, in inches. Pass a layout already in Kinetic's FTC
 * frame (withTeamTags or layoutInKineticFrame); a layout that still needs the turn is turned here, and a turned layout
 * says so in a comment (frame.turned survives withTeamTags, so the editor's export keeps the note). Tags with a pose
 * use addTag(id, name, size, VectorF, DistanceUnit.INCH, Quaternion); tags without one (and cluster members) use
 * addTag(id, name, size, DistanceUnit.INCH), so the processor still knows their size.
 */
export function javaTagLibrarySnippet(layout: TagLayout): string {
  const k = layoutInKineticFrame(layout);
  const lines: string[] = [];
  lines.push(`// AprilTag library for ${k.name}, from the Kinetic tag map editor.`);
  lines.push("// Kinetic's FTC frame (the DECODE frame): origin at the field center, +X toward the audience wall,");
  lines.push('// +Z up, inches. Each orientation is the SDK quaternion (w, x, y, z).');
  if (k.frame.turned) lines.push(`// The ${k.name} SDK poses are turned 180 degrees about +Z into this frame.`);
  lines.push('// Add your package line, then pass get() to AprilTagProcessor.Builder.setTagLibrary(...).');
  lines.push('import org.firstinspires.ftc.robotcore.external.matrices.VectorF;');
  lines.push('import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;');
  lines.push('import org.firstinspires.ftc.robotcore.external.navigation.Quaternion;');
  lines.push('import org.firstinspires.ftc.vision.apriltag.AprilTagLibrary;');
  lines.push('');
  lines.push(`public final class ${JAVA_TAG_LIBRARY_CLASS} {`);
  lines.push(`    private ${JAVA_TAG_LIBRARY_CLASS}() {`);
  lines.push('    }');
  lines.push('');
  lines.push('    public static AprilTagLibrary get() {');
  lines.push('        return new AprilTagLibrary.Builder()');
  const sorted = [
    ...k.tags.map((t) => ({ id: t.id, name: t.name, size: t.size, pose: t.pose })),
    ...k.clusters.flatMap((c) => c.members.map((m) => ({ id: m.id, name: `${c.name} ${m.id}`, size: m.size, pose: null }))),
  ].sort((a, b) => a.id - b.id);
  for (const t of sorted) {
    const head = `${t.id}, ${javaString(t.name)}, ${javaDouble(t.size)}`;
    if (!t.pose) {
      lines.push(`                .addTag(${head}, DistanceUnit.INCH)`);
      continue;
    }
    const p = t.pose;
    lines.push(`                .addTag(${head},`);
    lines.push(`                        new VectorF(${javaFloat(p.x)}, ${javaFloat(p.y)}, ${javaFloat(p.z)}), DistanceUnit.INCH,`);
    lines.push(`                        new Quaternion(${javaFloat(p.qw)}, ${javaFloat(p.qx)}, ${javaFloat(p.qy)}, ${javaFloat(p.qz)}, 0))`);
  }
  lines.push('                .build();');
  lines.push('    }');
  lines.push('}');
  return lines.join('\n') + '\n';
}

// ------------------------------------------------------------------------------------------------ Limelight .fmap
// A Limelight field map: {"type": "ftc", "fiducials": [{family, id, size (mm), transform (16 numbers, row-major 4 x 4,
// meters), unique}]}. Not offered yet: the axes of Limelight's FTC map frame relative to Kinetic's FTC frame are
// UNVERIFIED, so read and write map the frames one to one (FMAP_FROM_KINETIC) and no button or menu offers them while
// FMAP_FRAME_CONFIRMED is false. When a check with a real Limelight records the frame, apply the mapping it found in
// FMAP_FROM_KINETIC and flip the flag.

/** False until a check with a real Limelight records the Limelight map frame: the editor shows no .fmap import or export while false. */
export const FMAP_FRAME_CONFIRMED = false as boolean;

/** Kinetic FTC frame -> Limelight FTC map frame, a row-major 3 x 3 rotation about the field center. Identity until that check. */
export const FMAP_FROM_KINETIC: readonly number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** The family string Limelight writes for the FTC tags. */
export const FMAP_FAMILY = 'apriltag3_36h11_classic';
export const MM_PER_IN = 25.4;
const M_PER_IN = 0.0254;

export interface FmapFiducial {
  family: string;
  id: number;
  /** Black-square edge, millimeters. */
  size: number;
  /** Row-major 4 x 4 transform, translation in meters (indices 3, 7, and 11). */
  transform: number[];
  unique: number;
}

export interface Fmap {
  type: 'ftc';
  fiducials: FmapFiducial[];
}

export type FmapAction = 'import' | 'export';

/** The .fmap actions the editor may show: none until FMAP_FRAME_CONFIRMED. */
export function fmapActions(confirmed: boolean = FMAP_FRAME_CONFIRMED): readonly FmapAction[] {
  return confirmed ? ['import', 'export'] : [];
}

const mul3 = (a: readonly number[], b: readonly number[]) => {
  const out: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out.push(a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]);
  return out;
};
const transpose3 = (a: readonly number[]) => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
const round = (v: number, d: number) => Number(v.toFixed(d)) + 0;

/** The .fmap of a layout: every tag with a field pose (after the turn into Kinetic's frame); `skipped` lists the rest. */
export function layoutToFmap(layout: TagLayout): { fmap: Fmap; skipped: number[] } {
  const k = layoutInKineticFrame(layout);
  const fiducials: FmapFiducial[] = [];
  const skipped: number[] = [];
  for (const t of [...k.tags].sort((a, b) => a.id - b.id)) {
    if (!t.pose) {
      skipped.push(t.id);
      continue;
    }
    const p = t.pose;
    const r = mul3(FMAP_FROM_KINETIC, matrixFromQuaternion(p));
    const m = FMAP_FROM_KINETIC;
    const pos = [p.x, p.y, p.z].map((v) => v * M_PER_IN);
    const tx = m[0] * pos[0] + m[1] * pos[1] + m[2] * pos[2];
    const ty = m[3] * pos[0] + m[4] * pos[1] + m[5] * pos[2];
    const tz = m[6] * pos[0] + m[7] * pos[1] + m[8] * pos[2];
    const transform = [r[0], r[1], r[2], tx, r[3], r[4], r[5], ty, r[6], r[7], r[8], tz, 0, 0, 0, 1].map((v, i) =>
      round(v, i === 3 || i === 7 || i === 11 ? 8 : 9),
    );
    fiducials.push({ family: FMAP_FAMILY, id: t.id, size: round(t.size * MM_PER_IN, 4), transform, unique: 1 });
  }
  for (const c of k.clusters) for (const mb of c.members) skipped.push(mb.id);
  return { fmap: { type: 'ftc', fiducials }, skipped: skipped.sort((a, b) => a - b) };
}

/** The .fmap file text (pretty JSON, a trailing newline). */
export function fmapText(fmap: Fmap): string {
  return JSON.stringify(fmap, null, 2) + '\n';
}

/**
 * Reads a .fmap into tags in Kinetic's FTC frame (inches, SDK quaternions), with plain-word problems. A file with
 * problems gives no tags.
 */
export function parseFmap(text: string): { tags: TagEntry[]; problems: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { tags: [], problems: ['The file is not JSON.'] };
  }
  if (!isObj(raw)) return { tags: [], problems: ['The file is not a field map.'] };
  const problems: string[] = [];
  if (raw.type !== 'ftc') problems.push('The map type is not ftc.');
  if (!Array.isArray(raw.fiducials)) return { tags: [], problems: [...problems, 'The file has no fiducials list.'] };
  const back = transpose3(FMAP_FROM_KINETIC);
  const tags: TagEntry[] = [];
  const seen = new Set<number>();
  raw.fiducials.forEach((f: unknown, i: number) => {
    const at = `Fiducial ${i + 1}`;
    if (!isObj(f)) return void problems.push(`${at} is not an object.`);
    const id = f.id;
    if (!Number.isInteger(id) || (id as number) < 0) return void problems.push(`${at}: the id is not a whole number.`);
    if (seen.has(id as number)) return void problems.push(`Tag ${id} is listed twice.`);
    seen.add(id as number);
    if (typeof f.family === 'string' && !/36h11/.test(f.family)) problems.push(`Tag ${id}: the family is not 36h11.`);
    if (!isNum(f.size) || f.size <= 0) return void problems.push(`Tag ${id}: the size is not a positive number of millimeters.`);
    const m = f.transform;
    if (!Array.isArray(m) || m.length !== 16 || !m.every(isNum)) return void problems.push(`Tag ${id}: the transform needs 16 numbers.`);
    const t = m as number[];
    if (Math.abs(t[12]) > 1e-6 || Math.abs(t[13]) > 1e-6 || Math.abs(t[14]) > 1e-6 || Math.abs(t[15] - 1) > 1e-6) {
      return void problems.push(`Tag ${id}: the transform's last row is not 0, 0, 0, 1.`);
    }
    const rot = [t[0], t[1], t[2], t[4], t[5], t[6], t[8], t[9], t[10]];
    const rtr = mul3(transpose3(rot), rot);
    const ortho = rtr.every((v, j) => Math.abs(v - (j % 4 === 0 ? 1 : 0)) < 1e-4);
    const det = rot[0] * (rot[4] * rot[8] - rot[5] * rot[7]) - rot[1] * (rot[3] * rot[8] - rot[5] * rot[6]) + rot[2] * (rot[3] * rot[7] - rot[4] * rot[6]);
    if (!ortho || Math.abs(det - 1) > 1e-4) return void problems.push(`Tag ${id}: the transform's rotation is not a rotation.`);
    const r = mul3(back, rot);
    const pos = [t[3], t[7], t[11]];
    const x = back[0] * pos[0] + back[1] * pos[1] + back[2] * pos[2];
    const y = back[3] * pos[0] + back[4] * pos[1] + back[5] * pos[2];
    const z = back[6] * pos[0] + back[7] * pos[1] + back[8] * pos[2];
    tags.push({
      id: id as number,
      name: `Tag ${id}`,
      size: round((f.size as number) / MM_PER_IN, 6),
      pose: { x: round(x / M_PER_IN, 6), y: round(y / M_PER_IN, 6), z: round(z / M_PER_IN, 6), ...quaternionFromMatrix(r) },
    });
  });
  return problems.length ? { tags: [], problems } : { tags, problems };
}
