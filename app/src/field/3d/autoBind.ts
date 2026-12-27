// Automatic binding and the 3D pose source. A team opens a robot log, a
// sim log, or connects to a running sim, and the 3D field fills itself: no drag-and-drop and no type picking. Kinetic
// names, never a team's or a season's:
//
//   Field/Robot                      pose     the estimate: the main robot, or the ghost when a truth pose exists
//   Field/Truth                      pose     the true pose: the main robot (solid)
//   Field/Pieces/<elementId>[/Red|Blue]  3 or 7 numbers per piece   pieces of a season element (pack color and size)
//   Field/Elements/<componentId>     number or pose   a field component's value (fieldComponents.ts draws it)
//   Field/Shots/<name>               3 numbers per point   a 3D arc
//   Field/Paths/<name>               path     a floor ribbon
//   Match/Phase                      string   the phase bands and jumps (field/3d/phaseSource.ts reads it)
//
// - Root prefix (found automatically): the one root that holds Field/Robot or Field/Truth ("Logs/" for
//   Logs/Field/Robot). Several roots: the one with the most of these entries, then the one whose poses are WPILib structs,
//   then the shortest; the note names the others.
// - Entry metadata roles win over names: truthPose, gamePieces (with element and alliance), fieldComponent (with
//   component), shotPath, and matchPhase. Then the names above under the prefix; then poseRank's rank for the main pose.
// - Objects the user listed in the Objects panel win: a topic the list reads gets no automatic object.
// - Nothing here is saved: every log or live source binds from scratch (no stale bindings). Only the pose
//   source choice (Automatic or a named pose topic) is kept, per project folder.
// - Pieces from the log replace the season's staged pieces of the same kind only (`hiddenStagedKinds`); field elements
//   are never hidden by piece entries.
// - The note (`bindNote`): the entries not found and the entries skipped, in words. Shown only for a source that
//   follows the convention (`conventional`), so a robot that does not use these names gets no note.
//
// Pure and node-importable: relative runtime imports with .ts, no DOM, nothing kept between calls.
import { roleMetaOf, type TopicInfo } from '../../../shared/protocol.ts';
import { listText } from '../../lib/text.ts';
import { mainPoseTopic, rankPoseTopics, type PoseSource3d } from '../../robot/poseRank.ts';
import { VISION_POSE_ROLES } from '../../robot/roles.ts';
import { createArcObject, createPieceObject, findElement, type PieceAlliance, type PieceElement } from './extraObjects.ts';
import { OBJECT_PALETTE, type ObjectEntry } from './objectStore.ts';
import { defaultObjectLabel } from './objectTypes.ts';
import { matchPhaseTopic } from './phaseSource.ts';

type TopicMap = Readonly<Record<string, TopicInfo>>;

// ------------------------------------------------------------------------------------------------ the convention

/** The entry names of the convention (under the root prefix). */
export const G47_NAMES = {
  robot: 'Field/Robot',
  truth: 'Field/Truth',
  pieces: 'Field/Pieces/',
  elements: 'Field/Elements/',
  shots: 'Field/Shots/',
  paths: 'Field/Paths/',
  phase: 'Match/Phase',
} as const;

/** The metadata roles of the convention (app-side role strings, not part of the protocol). */
export const G47_ROLES = {
  truth: 'truthPose',
  pieces: 'gamePieces',
  element: 'fieldComponent',
  shot: 'shotPath',
  phase: 'matchPhase',
} as const;

/** true when `rest` (a name after the root prefix) is an entry name of the convention. */
function isG47Name(rest: string): boolean {
  return (
    rest === G47_NAMES.robot ||
    rest === G47_NAMES.truth ||
    rest === G47_NAMES.phase ||
    rest.startsWith(G47_NAMES.pieces) ||
    rest.startsWith(G47_NAMES.elements) ||
    rest.startsWith(G47_NAMES.shots) ||
    rest.startsWith(G47_NAMES.paths)
  );
}

const roleOf = (t: TopicInfo | undefined): string | undefined => {
  const r = t?.meta?.role;
  return typeof r === 'string' ? r : undefined;
};
const metaText = (t: TopicInfo | undefined, key: string): string | undefined => {
  const v = (t?.meta as Record<string, unknown> | undefined)?.[key];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
};
const isStruct = (t: TopicInfo | undefined) => typeof (t?.meta as Record<string, unknown> | undefined)?.struct === 'string';
const strideOf = (t: TopicInfo | undefined): number | undefined => {
  const v = (t?.meta as Record<string, unknown> | undefined)?.stride;
  return typeof v === 'number' ? v : undefined;
};

/** The element id and alliance suffix a "Field/Pieces/<id>[/Red|Blue]" name gives (under any root), or null. */
function pieceRefOfName(name: string): { id: string; side?: string } | null {
  const at = name.lastIndexOf(G47_NAMES.pieces);
  if (at < 0 || (at > 0 && name[at - 1] !== '/')) return null;
  const seg = name.slice(at + G47_NAMES.pieces.length).split('/');
  const side = seg[1]?.toLowerCase();
  if (!seg[0] || !(seg.length === 1 || (seg.length === 2 && (side === 'red' || side === 'blue')))) return null;
  return { id: seg[0], side: seg[1] };
}

/**
 * The root prefix of the convention's entries: '' or a root ending in "/" ("Logs/"), and every root found that holds
 * Field/Robot or Field/Truth.
 */
export function detectLogPrefix(topics: TopicMap): { prefix: string; roots: string[] } {
  const roots = new Set<string>();
  for (const name in topics) {
    for (const leaf of [G47_NAMES.robot, G47_NAMES.truth]) {
      if (!name.endsWith(leaf)) continue;
      const root = name.slice(0, name.length - leaf.length);
      if (root === '' || root.endsWith('/')) roots.add(root);
    }
  }
  const list = [...roots].sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
  if (list.length <= 1) return { prefix: list[0] ?? '', roots: list };
  const score = (root: string) => {
    let entries = 0;
    let structs = 0;
    for (const name in topics) {
      if (!name.startsWith(root) || !isG47Name(name.slice(root.length))) continue;
      entries++;
      if (isStruct(topics[name])) structs++;
    }
    return { entries, structs };
  };
  const scored = list.map((root) => ({ root, ...score(root) }));
  scored.sort((a, b) => b.entries - a.entries || b.structs - a.structs || a.root.length - b.root.length);
  return { prefix: scored[0].root, roots: list };
}

// ------------------------------------------------------------------------------------------------ binding

export interface BoundPiece {
  topic: string;
  /** The season element's id (its own case) when it is one, else the name the entry gave. */
  elementId: string;
  alliance: PieceAlliance | null;
  /** The season has this element. */
  known: boolean;
}

export interface BoundElement {
  topic: string;
  componentId: string;
  /** A number (a turn or slide amount) or a pose (a field-absolute pose). */
  value: 'number' | 'pose';
}

export interface BoundNamed {
  topic: string;
  name: string;
}

/** A part of the convention the source does not have (the note lists them). */
export type MissingPart = 'robot' | 'truth' | 'pieces' | 'elements' | 'shots' | 'phase';

/** An entry that is not drawn as named, and why (in words, for the note). */
export interface BindIssue {
  name: string;
  reason: string;
}

export interface AutoBinding {
  /** The root prefix ('' or "Logs/"), and every root that holds Field/Robot or Field/Truth. */
  prefix: string;
  roots: string[];
  /** The estimate (Field/Robot) and the true pose (Field/Truth or role truthPose), kind pose. */
  robot: string | null;
  truth: string | null;
  pieces: BoundPiece[];
  elements: BoundElement[];
  shots: BoundNamed[];
  paths: BoundNamed[];
  phase: string | null;
  /**
   * The source follows the convention: a root prefix, one of its roles, a piece, element, shot, or path entry (bound or skipped), or a
   * WPILib struct robot or truth pose. Only then is a note shown and Field/Robot alone the main robot.
   */
  conventional: boolean;
  missing: MissingPart[];
  issues: BindIssue[];
}

export interface AutoBindInput {
  topics: TopicMap;
  /** The season pack's elements (piece ids, colors, and sizes). */
  elements?: readonly PieceElement[];
  /** Topics the Objects panel's list reads: they get no automatic object. */
  manualTopics?: Iterable<string>;
  /** The field component ids the field knows; absent: not known, so every id binds. */
  componentIds?: readonly string[] | null;
  /** Entries the WPILOG import left out (`WpilogImport.skipped`), for the note. */
  importSkipped?: readonly BindIssue[];
}

const REASON = {
  notPose: 'it is not a pose (x, y, and heading), so it is not drawn',
  notPieces: 'it is not a list of piece positions (3 or 7 numbers each), so it is not drawn',
  notPoints: 'it is not a list of 3D points (3 numbers each), so it is not drawn',
  notPath: 'it is not a path, so it is not drawn',
  notElement: 'it is neither a number nor a pose, so no field component moves with it',
  pieceName: 'a piece entry is Field/Pieces/<piece> or Field/Pieces/<piece>/Red or /Blue, so it is not drawn',
  unknownPiece: (id: string) => `this season has no game piece "${id}", so its pieces are drawn gray`,
  unknownComponent: (id: string) => `the field has no component "${id}", so nothing moves with it`,
  secondTruth: (used: string) => `${used} is the true pose already, so this one is not drawn`,
  secondRobot: (used: string) => `${used} is the robot pose already, so this one is not drawn`,
  noName: 'it has no name after the folder, so it is not drawn',
} as const;

const byLengthThenName = (a: string, b: string) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

/** The automatic bindings of a source's topics (see the file comment). Pure: the same topics give the same bindings. */
export function autoBind(input: AutoBindInput): AutoBinding {
  const topics = input.topics;
  const elements = input.elements ?? [];
  const manual = new Set(input.manualTopics ?? []);
  const components = input.componentIds ? new Set(input.componentIds.map((c) => c.toLowerCase())) : null;
  const { prefix, roots } = detectLogPrefix(topics);
  const issues: BindIssue[] = [];
  const issue = (name: string, reason: string) => issues.push({ name, reason });

  const truthRole: string[] = [];
  const truthNamed: string[] = [];
  const robotNamed: string[] = [];
  const pieces: BoundPiece[] = [];
  const parts: BoundElement[] = [];
  const shots: BoundNamed[] = [];
  const paths: BoundNamed[] = [];
  let roleBound = false;

  const addPiece = (name: string, t: TopicInfo, id: string | undefined, side: string | undefined) => {
    if (!id) return issue(name, REASON.pieceName);
    const stride = strideOf(t);
    if (t.type !== 'double[]' || (stride !== undefined && stride !== 3 && stride !== 7)) return issue(name, REASON.notPieces);
    if (manual.has(name)) return;
    const element = findElement(elements, id);
    const s = side?.toLowerCase();
    const alliance: PieceAlliance | null = s === 'red' || s === 'blue' ? s : null;
    if (!element) issue(name, REASON.unknownPiece(id));
    pieces.push({ topic: name, elementId: element?.id ?? id, alliance, known: !!element });
  };
  const addElement = (name: string, t: TopicInfo, id: string | undefined) => {
    if (!id) return issue(name, REASON.noName);
    const value = t.type === 'double' ? 'number' : t.kind === 'pose' || (t.type === 'double[]' && strideOf(t) === 7) ? 'pose' : null;
    if (!value) return issue(name, REASON.notElement);
    if (components && !components.has(id.toLowerCase())) return issue(name, REASON.unknownComponent(id));
    parts.push({ topic: name, componentId: id, value });
  };
  const addShot = (name: string, t: TopicInfo, label: string | undefined) => {
    if (!label) return issue(name, REASON.noName);
    const stride = strideOf(t);
    if (t.type !== 'double[]' || (stride !== undefined && stride !== 3)) return issue(name, REASON.notPoints);
    if (!manual.has(name)) shots.push({ topic: name, name: label });
  };
  const addPath = (name: string, t: TopicInfo, label: string | undefined) => {
    if (!label) return issue(name, REASON.noName);
    if (t.kind !== 'path' && t.kind !== 'route') return issue(name, REASON.notPath);
    if (!manual.has(name)) paths.push({ topic: name, name: label });
  };

  for (const name of Object.keys(topics).sort()) {
    const t = topics[name];
    const role = roleOf(t);
    // 1. metadata roles
    if (role === G47_ROLES.truth) {
      roleBound = true;
      if (t.kind === 'pose') truthRole.push(name);
      else issue(name, REASON.notPose);
      continue;
    }
    if (role === G47_ROLES.pieces) {
      roleBound = true;
      // the metadata's element and alliance, else a Field/Pieces/<id>[/Red|Blue] name's, else the name's last part
      const ref = pieceRefOfName(name);
      const leaf = name.split('/');
      addPiece(name, t, metaText(t, 'element') ?? ref?.id ?? leaf[leaf.length - 1], metaText(t, 'alliance') ?? ref?.side);
      continue;
    }
    if (role === G47_ROLES.element) {
      roleBound = true;
      addElement(name, t, metaText(t, 'component') ?? defaultObjectLabel(name));
      continue;
    }
    if (role === G47_ROLES.shot) {
      roleBound = true;
      addShot(name, t, defaultObjectLabel(name));
      continue;
    }
    if (role === G47_ROLES.phase) {
      roleBound = true;
      continue;
    }
    // 2. names under the prefix
    if (!name.startsWith(prefix)) continue;
    const rest = name.slice(prefix.length);
    if (rest === G47_NAMES.robot) {
      if (t.kind === 'pose') robotNamed.push(name);
      else if (prefix || isStruct(t)) issue(name, REASON.notPose);
    } else if (rest === G47_NAMES.truth) {
      if (t.kind === 'pose') truthNamed.push(name);
      else issue(name, REASON.notPose);
    } else if (rest.startsWith(G47_NAMES.pieces)) {
      const seg = rest.slice(G47_NAMES.pieces.length).split('/');
      const side = seg[1]?.toLowerCase();
      const ok = seg[0] && (seg.length === 1 || (seg.length === 2 && (side === 'red' || side === 'blue')));
      if (ok) addPiece(name, t, seg[0], seg[1]);
      else issue(name, REASON.pieceName);
    } else if (rest.startsWith(G47_NAMES.elements)) {
      addElement(name, t, rest.slice(G47_NAMES.elements.length).trim() || undefined);
    } else if (rest.startsWith(G47_NAMES.shots)) {
      addShot(name, t, rest.slice(G47_NAMES.shots.length).trim() || undefined);
    } else if (rest.startsWith(G47_NAMES.paths)) {
      addPath(name, t, rest.slice(G47_NAMES.paths.length).trim() || undefined);
    }
  }

  const truths = [...truthRole.sort(byLengthThenName), ...truthNamed.sort(byLengthThenName)];
  const truth = truths[0] ?? null;
  for (const extra of truths.slice(1)) if (extra !== truth) issue(extra, REASON.secondTruth(truth as string));
  const robots = robotNamed.filter((n) => n !== truth).sort(byLengthThenName);
  const robot = robots[0] ?? null;
  for (const extra of robots.slice(1)) issue(extra, REASON.secondRobot(robot as string));
  const phase = matchPhaseTopic(Object.values(topics));

  // a plain Field/Robot and Field/Truth (the Kinetic simulator's) bind the poses but do not count as following the convention
  const conventional =
    prefix !== '' ||
    roleBound ||
    pieces.length > 0 ||
    parts.length > 0 ||
    shots.length > 0 ||
    paths.length > 0 ||
    issues.length > 0 ||
    (!!robot && isStruct(topics[robot])) ||
    (!!truth && isStruct(topics[truth]));

  const missing: MissingPart[] = [];
  if (conventional) {
    if (!robot && !truth) missing.push('robot');
    if (!truth) missing.push('truth');
    if (!pieces.length && !issues.some((i) => i.name.startsWith(prefix + G47_NAMES.pieces))) missing.push('pieces');
    if (!parts.length && !issues.some((i) => i.name.startsWith(prefix + G47_NAMES.elements))) missing.push('elements');
    if (!shots.length && !issues.some((i) => i.name.startsWith(prefix + G47_NAMES.shots))) missing.push('shots');
    if (!phase) missing.push('phase');
  }
  const seen = new Set(issues.map((i) => i.name));
  for (const s of input.importSkipped ?? []) {
    if (seen.has(s.name)) continue;
    seen.add(s.name);
    issues.push({ name: s.name, reason: s.reason });
  }
  return { prefix, roots, robot, truth, pieces, elements: parts, shots, paths, phase, conventional, missing, issues };
}

// ------------------------------------------------------------------------------------------------ what it draws

/** The colors of the shot arcs, in entry order (the first is extraObjects.ts's default arc orange). */
export const SHOT_COLORS: readonly string[] = ['#f2994a', '#56ccf2', '#bb6bd9', '#27ae60', '#f2c94c'];
/** A bound path's color (the palette's green). */
export const PATH_COLOR = OBJECT_PALETTE[2].hex;

/** The objects the bindings draw (pieces, shot arcs, and paths), with "auto:" ids; drawn like listed ones, never saved. */
export function autoBindObjects(bind: AutoBinding, elements: readonly PieceElement[] = []): ObjectEntry[] {
  const out: ObjectEntry[] = [];
  for (const p of bind.pieces) out.push(createPieceObject({ topic: p.topic, elementId: p.elementId, alliance: p.alliance, elements, id: `auto:pieces:${p.topic}` }));
  bind.shots.forEach((s, i) => out.push(createArcObject({ topic: s.topic, id: `auto:shot:${s.topic}`, label: s.name, color: SHOT_COLORS[i % SHOT_COLORS.length] })));
  for (const p of bind.paths) {
    out.push({ id: `auto:path:${p.topic}`, type: 'trajectory', topic: p.topic, label: p.name, color: PATH_COLOR, icon: 'route', visible: true, robotId: null });
  }
  return out;
}

/** The season elements (lowercase ids) whose staged pieces the log's pieces replace: only kinds the log has. */
export function hiddenStagedKinds(bind: AutoBinding): string[] {
  return [...new Set(bind.pieces.filter((p) => p.known).map((p) => p.elementId.toLowerCase()))].sort();
}

/** The field components' values now, by component id (fieldComponents.ts reads them): a number, or a pose's numbers. */
export function elementValues(bind: AutoBinding, values: Readonly<Record<string, unknown>>): Record<string, number | readonly number[]> {
  const out: Record<string, number | readonly number[]> = {};
  for (const e of bind.elements) {
    const v = values[e.topic];
    if (e.value === 'number' && typeof v === 'number' && Number.isFinite(v)) out[e.componentId] = v;
    else if (e.value === 'pose' && Array.isArray(v) && v.length >= 2 && v.every((x) => typeof x === 'number' && Number.isFinite(x))) out[e.componentId] = v as number[];
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ the pose source

/** The pose source choice, kept per project folder: Automatic, or one pose topic for the main robot. */
export type PoseSourceChoice = { mode: 'auto' } | { mode: 'topic'; topic: string };

export const AUTO_POSE_SOURCE: PoseSourceChoice = { mode: 'auto' };

/** App setting key: the pose source of each project folder ({ [projectDir or '']: PoseSourceChoice }). */
export const POSE_SOURCE_SETTING_KEY = 'field3d.poseSource';

/** The choice of `dir` ('' with no project folder) from the setting's value (Automatic for anything malformed). */
export function readPoseSource(raw: unknown, dir: string): PoseSourceChoice {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return AUTO_POSE_SOURCE;
  const v = (raw as Record<string, unknown>)[dir];
  if (!v || typeof v !== 'object' || Array.isArray(v)) return AUTO_POSE_SOURCE;
  const o = v as Record<string, unknown>;
  return o.mode === 'topic' && typeof o.topic === 'string' && o.topic.trim() ? { mode: 'topic', topic: o.topic } : AUTO_POSE_SOURCE;
}

/** The setting's value with `dir`'s choice replaced (Automatic removes the folder's entry). */
export function writePoseSource(raw: unknown, dir: string, next: PoseSourceChoice): Record<string, PoseSourceChoice> {
  const all: Record<string, PoseSourceChoice> = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const k of Object.keys(raw as Record<string, unknown>)) {
      const c = readPoseSource(raw, k);
      if (c.mode === 'topic') all[k] = c;
    }
  }
  if (next.mode === 'topic') all[dir] = { mode: 'topic', topic: next.topic };
  else delete all[dir];
  return all;
}

/** Where the main pose came from. */
export type PoseRole = 'truth' | 'estimate' | 'ranked' | 'chosen';

export interface ResolvedPoseSource extends PoseSource3d {
  mainRole: PoseRole;
  /** The chosen topic is not in this source, so Automatic applies. */
  chosenMissing?: string;
}

/** The estimate beside a truth pose with no Field/Robot: the best ranked pose that is neither the truth nor a vision pose. */
function rankedEstimate(topics: TopicMap, truth: string): string | undefined {
  return rankPoseTopics(topics as Record<string, TopicInfo>).find((t) => {
    if (t === truth) return false;
    const role = roleMetaOf(topics[t]).role;
    return !(typeof role === 'string' && VISION_POSE_ROLES.includes(role));
  });
}

/**
 * The main pose and the ghost. Automatic: a truth pose is the main robot and the estimate (Field/Robot, else the best
 * ranked other pose that is not a vision pose) its ghost; else, for a source that follows the convention, the estimate alone; for
 * any other source, poseRank's main pose and no ghost. A chosen pose topic: the main robot, with the automatic main pose
 * as its ghost (or the automatic ghost, when the chosen topic is the automatic main pose).
 */
export function resolvePoseSource(choice: PoseSourceChoice, topics: TopicMap, bind: AutoBinding): ResolvedPoseSource {
  const auto = (): ResolvedPoseSource => {
    if (bind.truth) {
      const estimate = bind.robot ?? rankedEstimate(topics, bind.truth);
      return estimate ? { main: bind.truth, ghost: estimate, mainRole: 'truth' } : { main: bind.truth, mainRole: 'truth' };
    }
    if (bind.conventional && bind.robot) return { main: bind.robot, mainRole: 'estimate' };
    const main = mainPoseTopic(topics as Record<string, TopicInfo>);
    return main ? { main, mainRole: 'ranked' } : { mainRole: 'ranked' };
  };
  const a = auto();
  if (choice.mode !== 'topic') return a;
  const t = topics[choice.topic];
  if (!t || t.kind !== 'pose') return { ...a, chosenMissing: choice.topic };
  const out: ResolvedPoseSource = { main: choice.topic, mainRole: 'chosen' };
  const ghost = a.main && a.main !== choice.topic ? a.main : a.ghost;
  if (ghost && ghost !== choice.topic) out.ghost = ghost;
  return out;
}

/** The word the legend uses for a pose topic: Truth, Estimate, or the topic's last part. */
export function poseWord(topic: string, bind: Pick<AutoBinding, 'truth' | 'robot'>): string {
  if (topic === bind.truth) return 'Actual';
  if (topic === bind.robot) return 'Estimate';
  return defaultObjectLabel(topic);
}

// ------------------------------------------------------------------------------------------------ the note

const MISSING_WORDS: Readonly<Record<MissingPart, string>> = {
  robot: 'Field/Robot (no robot pose)',
  truth: 'Field/Truth (no ghost)',
  pieces: 'Field/Pieces (the staged pieces stay)',
  elements: 'Field/Elements (field elements stay at their start)',
  shots: 'Field/Shots',
  phase: 'Match/Phase',
};

/** How many skipped entries the note names before "and N more". */
export const NOTE_ISSUES_SHOWN = 3;

export interface BindNote {
  /** "Not found: ..." or null. */
  missing: string | null;
  /** "<entry>: <reason>." lines, at most NOTE_ISSUES_SHOWN. */
  issues: string[];
  /** Issues not named. */
  more: number;
  /** "Reading Logs/; the top level also has ..." when several roots hold Field/Robot or Field/Truth, else null. */
  roots: string | null;
  /** Changes with the note's content (a dismissed note shows again when it changes). */
  key: string;
}

/** The note's words, or null when there is nothing to say (or the source does not follow the convention and skipped nothing). */
export function bindNote(bind: AutoBinding): BindNote | null {
  const missing = bind.missing.length ? `Not found: ${listText(bind.missing.map((m) => MISSING_WORDS[m]))}.` : null;
  const lines = bind.issues.map((i) => `${i.name}: ${i.reason}.`);
  const others = bind.roots.filter((r) => r !== bind.prefix).map((r) => (r ? r : 'the top level'));
  const roots = bind.roots.length > 1 ? `Reading ${bind.prefix || 'the top level'}; ${listText(others)} also ${others.length === 1 ? 'has' : 'have'} Field/Robot or Field/Truth.` : null;
  if (!missing && !lines.length && !roots) return null;
  return {
    missing,
    issues: lines.slice(0, NOTE_ISSUES_SHOWN),
    more: Math.max(0, lines.length - NOTE_ISSUES_SHOWN),
    roots,
    key: JSON.stringify([bind.prefix, bind.missing, bind.issues.map((i) => i.name)]),
  };
}
