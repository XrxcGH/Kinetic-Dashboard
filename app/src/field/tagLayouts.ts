// AprilTag layouts for the field presets (VISION-TOOLS-SPEC §4.4, V13; item 7c S11). One JSON file per layout in
// ./tagLayouts/, in inches, in the FTC field frame, each citing its source: the FTC SDK AprilTagGameDatabase values,
// read from the SDK. No value comes from the official field CAD (spec Q2, 7c D4): where the SDK gives no field pose
// (the DECODE obelisk, the BIOBUZZ clusters, the sample tags), the pose is null and teams add measured positions in the
// tag map editor (V22).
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

/** The frame note every layout carries (the spec's frame: FTC center origin, heading 0 along +X, CCW-positive). */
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
 * the tests and by imports (V22) before a layout is trusted.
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
