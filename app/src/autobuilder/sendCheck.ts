// What "Send to robot" would change on the robot, worked out from the robot's own files before anything is written.  Pure
// and test-importable (node --test).  Reading the robot and asking the user are in files/robotConfirm.ts and SendDialog.tsx.
import type { KAuto, KCommandNode, KPath, KProject, RobotAutoFile } from '@shared/protocol';
import { AUTO_PROJECT_FILE } from '../../shared/protocol.ts';
import { listText } from '../lib/text.ts';
import { autoPathNames } from './ioCore.ts';
import { ALLIANCE_FLIP_LABELS, defaultProject, parseRelPath, relPathFor, round3, sameButCapitals } from './model.ts';
import { canonicalAuto, canonicalPath, canonicalProject } from './modelSerialize.ts';
import { parseAutoText, parsePathText, parseProjectText } from './modelParse.ts';

export interface SendFile {
  rel: string;
  text: string;
}

export interface SendReview {
  /** Autos on the robot, not being sent, that would run differently; `stops` = why it could not start any more. */
  affected: { name: string; stops: string | null }[];
  /** True when `affected` is every auto on the robot that is not being sent. */
  every: boolean;
  /** `affected` lists only autos that are not open here (editing the robot's own files). */
  notOpen: boolean;
  /** Autos in `affected` that change even when the robot keeps its project file (they use a path being sent). */
  affectedByPaths: string[];
  /** What changes in the robot's project file, one line each. */
  projectChanges: string[];
  /** The robot has no project file: its autos run with the defaults, and `projectChanges` compares with those. */
  newProject: boolean;
  /** Files being sent whose robot copy is different and was never open here. */
  unseen: string[];
  /** The robot can keep its project file: nothing being sent needs a setting that is different there. */
  canKeepProject: boolean;
  /** Why the robot's project file cannot be kept, null when it can, or when it does not change. */
  keepBlocked: string | null;
}

/** JSON text that does not depend on the order of the keys. */
const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? '';
const same = (a: unknown, b: unknown) => stable(a) === stable(b);
const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const omit = (o: object, keys: readonly string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

function parseAuto(text: string | undefined): KAuto | null {
  const r = text === undefined ? null : parseAutoText(text);
  return r?.ok ? r.value : null;
}
function parsePath(text: string | undefined): KPath | null {
  const r = text === undefined ? null : parsePathText(text);
  return r?.ok ? r.value : null;
}
function parseProject(text: string | undefined): KProject | null {
  const r = text === undefined ? null : parseProjectText(text);
  return r?.ok ? r.value : null;
}

/** The file's meaning for the robot: canonical, without the editor's folder.  Null when it cannot be read. */
function meaning(rel: string, text: string): string | null {
  if (rel === AUTO_PROJECT_FILE) {
    const p = parseProject(text);
    return p && stable(canonicalProject(p));
  }
  const at = parseRelPath(rel);
  if (at === null || at === 'project') return null;
  if (at.kind === 'path') {
    const p = parsePath(text);
    return p && stable({ ...canonicalPath(p), name: at.name, folder: null });
  }
  const a = parseAuto(text);
  return a && stable({ ...canonicalAuto(a), name: at.name, folder: null });
}

/** True when two copies of a file mean the same to the robot (formatting, key order, and left-out defaults do not count). */
export function sameMeaning(rel: string, a: string, b: string): boolean {
  if (a === b) return true;
  const m = meaning(rel, a);
  return m !== null && m === meaning(rel, b);
}

const MAX_NAMES = 4;
/** "“A”, “B”, and 3 more" */
export function capped(items: string[], max = MAX_NAMES): string {
  return listText(items.length > max + 1 ? [...items.slice(0, max), `${items.length - max} more`] : items);
}
/** Every name: the user agrees to these changes, so none is left out. */
const quoted = (names: string[]) => listText(names.map((n) => `“${n}”`));

interface ProjectChange {
  text: string;
  /** The setting's name in "needs your ...". */
  what: string;
  /** The robot uses it for every auto (KineticProject and KineticAuto), so every auto can run differently. */
  drives: boolean;
}

const byName = <T extends { name: string }>(list: T[]): Record<string, T> => {
  const out: Record<string, T> = {};
  for (const x of list) if (own(out, x.name) === undefined) out[x.name] = x; // the robot uses the first of a name
  return out;
};

/** The settings that differ from `from` (the robot's project file) to `to` (the one being sent). */
function projectDiff(from: KProject, to: KProject): ProjectChange[] {
  const a = canonicalProject(from);
  const b = canonicalProject(to);
  const [ra, rb] = [a.robot, b.robot];
  const out: ProjectChange[] = [];
  const add = (what: string, text: string, drives = true) => out.push({ what, text, drives });
  const differs = <T extends object>(x: T, y: T, keys: readonly (keyof T)[]) => keys.some((k) => !same(x[k], y[k]));
  /** One line each for the names that are gone, changed, and new. */
  const named = (title: string, x: Record<string, unknown>, y: Record<string, unknown>, changed: string) => {
    const gone = Object.keys(x).filter((k) => own(y, k) === undefined);
    const moved = Object.keys(x).filter((k) => own(y, k) !== undefined && !same(x[k], y[k]));
    const added = Object.keys(y).filter((k) => own(x, k) === undefined);
    if (gone.length) add(title, `${title} removed: ${quoted(gone)}`, false);
    if (moved.length) add(title, `${title} ${changed}: ${quoted(moved)}`, false);
    if (added.length) add(title, `${title} added: ${quoted(added)}`, false);
  };

  if (a.allianceFlip !== b.allianceFlip)
    add('alliance flip', `Alliance flip: “${ALLIANCE_FLIP_LABELS[a.allianceFlip]}” becomes “${ALLIANCE_FLIP_LABELS[b.allianceFlip]}”`);
  if (a.defaultAlliance !== b.defaultAlliance) add('drawn alliance', `Paths are drawn for: ${a.defaultAlliance} becomes ${b.defaultAlliance}`);
  if (differs(a, b, ['frame', 'fieldSizeIn'])) add('field coordinates', 'Field coordinates change');
  named('Waypoints', a.linkedWaypoints, b.linkedWaypoints, 'moved');
  const size = (r: KProject['robot']) => `${round3(r.widthIn + 2 * r.bumperIn)} x ${round3(r.lengthIn + 2 * r.bumperIn)} in`;
  if (size(ra) !== size(rb)) add('robot size', `Robot size: ${size(ra)} becomes ${size(rb)}`);
  else if (differs(ra, rb, ['widthIn', 'lengthIn', 'bumperIn'])) add('robot size', 'Frame and bumper sizes change');
  named('Mechanisms', byName(ra.mechanisms), byName(rb.mechanisms), 'changed');
  if (!same(ra.trackingOffset, rb.trackingOffset)) add('tracking point', 'The tracking point moves');
  const speed = (x: number, y: number) => `${round3(x)} in/s becomes ${round3(y)} in/s`;
  const [ca, cb] = [a.defaultConstraints, b.defaultConstraints];
  if (ca.maxVelIn !== cb.maxVelIn) add('speed limits', `Speed limit: ${speed(ca.maxVelIn, cb.maxVelIn)}`);
  if (!same(omit(ca, ['maxVelIn']), omit(cb, ['maxVelIn']))) add('speed limits', 'Acceleration or turning limits change');
  if (ra.maxWheelSpeedIn !== rb.maxWheelSpeedIn) add('wheel speed', `Top wheel speed: ${speed(ra.maxWheelSpeedIn, rb.maxWheelSpeedIn)}`);
  if (a.batteryScale !== b.batteryScale) add('battery scale', `Battery scale: ${a.batteryScale} becomes ${b.batteryScale}`);
  if (a.holonomic !== b.holonomic || differs(ra, rb, ['drivetrain', 'trackWidthIn', 'wheelbaseIn', 'strafeMultiplier'])) add('drivetrain', 'Drivetrain settings change');
  if (!same(a.controller, b.controller)) add('path following gains', 'Path following gains change');
  if (!same(a.keepOut, b.keepOut)) {
    const kept = new Set(b.keepOut.map((k) => k.name));
    const gone = a.keepOut.map((k) => k.name).filter((n) => !kept.has(n));
    add('no-go areas', gone.length ? `No-go areas removed: ${quoted(gone)}` : 'No-go areas change');
  }
  if (differs(a, b, ['wallMarginIn', 'collisionMode'])) add('collision settings', 'Collision settings change');
  named('Named commands', a.namedCommands ?? {}, b.namedCommands ?? {}, 'changed');

  // The rest: settings the robot does not drive by, then keys this version does not know, which could mean anything.
  const infoKeys = ['fieldPreset', 'fieldTiles'] as const;
  const robotInfoKeys = ['wheelDiameterIn', 'motor', 'massLb', 'moiLbIn2', 'provenance', 'preload', 'envelope'] as const;
  if (differs(a, b, infoKeys) || differs(ra, rb, robotInfoKeys)) add('other settings', 'Other field and robot details change', false);
  const unknown = (p: KProject) => [
    omit(p, ['version', 'frame', 'fieldSizeIn', 'robot', 'holonomic', 'defaultConstraints', 'batteryScale', 'allianceFlip', 'defaultAlliance',
      'controller', 'linkedWaypoints', 'keepOut', 'wallMarginIn', 'collisionMode', 'namedCommands', ...infoKeys]),
    omit(p.robot, ['widthIn', 'lengthIn', 'bumperIn', 'trackingOffset', 'maxWheelSpeedIn', 'drivetrain', 'trackWidthIn', 'wheelbaseIn',
      'strafeMultiplier', 'mechanisms', ...(p.robot.envelope ? robotInfoKeys : robotInfoKeys.filter((k) => k !== 'envelope'))]),
  ];
  if (!same(unknown(a), unknown(b))) add('other settings', 'Settings from another Kinetic version change');
  // Only the order of a list is left, for example two mechanisms.
  if (!out.length && !same(a, b)) add('other settings', 'The order of the settings changes', false);
  return out;
}

/** Waypoints the tree drives to with "pathfind".  A path keeps its own points, so a linked waypoint does not move it. */
function pathfindWaypoints(n: KCommandNode): string[] {
  if (n.type === 'pathfind') return [n.waypoint];
  return 'children' in n ? n.children.flatMap(pathfindWaypoints) : [];
}

/** Mechanisms a path aims with. */
const aimMechanisms = (p: KPath): string[] => p.pointTowardsZones.map((z) => z.mechanism).filter((m): m is string => !!m);

/** The project file is new to a robot whose other autos run with the defaults (KineticProject.defaults) until now. */
export function addsProject(sending: Pick<SendFile, 'rel'>[], robotRels: string[]): boolean {
  if (robotRels.includes(AUTO_PROJECT_FILE)) return false;
  const sent = new Set(sending.map((f) => f.rel));
  return sent.has(AUTO_PROJECT_FILE) && robotRels.some((rel) => {
    const at = parseRelPath(rel);
    return !!at && at !== 'project' && at.kind === 'auto' && !sent.has(rel);
  });
}

/**
 * What sending `sending` would change on the robot, or null when there is nothing to ask: the robot has no other copy of
 * these files, or only copies `seen` here, and no other auto on the robot would change.  `robotRels` = the robot's file
 * list; `robotTexts` = the texts read from it (an auto that is missing there counts as affected when it could be).
 * `isOpen` = while the robot's own files are edited: this auto is open here as the robot has it, so the user knows that
 * their own change reaches it.
 */
export function reviewSend(opts: {
  name: string;
  sending: SendFile[];
  robotRels: string[];
  robotTexts: Record<string, string>;
  seen: (rel: string, text: string) => boolean;
  isOpen?: (rel: string) => boolean;
}): SendReview | null {
  const { name, sending, robotRels, robotTexts, seen } = opts;
  const changed = sending.filter((f) => own(robotTexts, f.rel) !== undefined && !sameMeaning(f.rel, f.text, robotTexts[f.rel]));
  const newProject = addsProject(sending, robotRels);
  if (!changed.length && !newProject) return null;
  const unseen = changed.filter((f) => !seen(f.rel, robotTexts[f.rel]));
  // Once someone else changed a file, replacing it is no longer only the user's own edit: then every auto counts.  So
  // does a first project file, which holds more than the user's own edits.
  const isOpen = unseen.length || newProject ? undefined : opts.isOpen;

  const mineFile = (newProject ? sending : changed).find((f) => f.rel === AUTO_PROJECT_FILE);
  const mine = parseProject(mineFile?.text);
  const theirs = newProject ? defaultProject() : mineFile ? parseProject(robotTexts[AUTO_PROJECT_FILE]) : null;
  const unreadable = !!mineFile && (!mine || !theirs);
  const diff = mine && theirs ? projectDiff(theirs, mine) : [];
  const all = unreadable || diff.some((d) => d.drives);

  const waypointChange = (w: string): 'gone' | 'moved' | null => {
    if (!mine || !theirs) return null;
    const [from, to] = [own(theirs.linkedWaypoints, w), own(mine.linkedWaypoints, w)];
    return from && !to ? 'gone' : from && !same(from, to) ? 'moved' : null;
  };
  // The robot reads only the heading of a mechanism, 0 when it has none of that name.
  const heading = (p: KProject, m: string) => own(byName(p.robot.mechanisms), m)?.headingDeg ?? 0;
  const aimChanged = (m: string) => !!mine && !!theirs && heading(mine, m) !== heading(theirs, m);
  const someAim = !!mine && !!theirs && [...mine.robot.mechanisms, ...theirs.robot.mechanisms].some((m) => aimChanged(m.name));
  const someWaypoint = !!theirs && Object.keys(theirs.linkedWaypoints).some((w) => waypointChange(w) !== null);
  const changedPaths = new Set(changed.map((f) => parseRelPath(f.rel)).flatMap((r) => (r && r !== 'project' && r.kind === 'path' ? [r.name.toLowerCase()] : [])));

  const affected: SendReview['affected'] = [];
  const affectedByPaths: string[] = [];
  const sent = new Set(sending.map((f) => f.rel));
  let others = 0;
  for (const rel of robotRels) {
    const at = parseRelPath(rel);
    if (!at || at === 'project' || at.kind !== 'auto' || sent.has(rel) || isOpen?.(rel)) continue;
    others++;
    const doc = parseAuto(own(robotTexts, rel));
    const paths = doc ? autoPathNames(doc.command) : [];
    const byPath = doc ? paths.some((p) => changedPaths.has(p.toLowerCase())) : changedPaths.size > 0;
    if (byPath) affectedByPaths.push(at.name);
    const waypoints = doc ? pathfindWaypoints(doc.command) : [];
    const gone = waypoints.find((w) => waypointChange(w) === 'gone');
    const aims = (p: string) => {
      const path = parsePath(own(robotTexts, relPathFor('path', p)));
      return path ? aimMechanisms(path).some(aimChanged) : true;
    };
    if (gone !== undefined) affected.push({ name: at.name, stops: `it needs the waypoint “${gone}”, which your project does not have` });
    else if (all || byPath || (doc ? waypoints.some((w) => waypointChange(w) !== null) || (someAim && paths.some(aims)) : someWaypoint || someAim))
      affected.push({ name: at.name, stops: null });
  }
  affected.sort((x, y) => Number(!x.stops) - Number(!y.stops));

  if (!affected.length && !unseen.length) return null;

  // What the files being sent need from the project file and would find different on the robot.
  const needs = diff.filter((d) => d.drives).map((d) => d.what);
  for (const f of sending) {
    const at = parseRelPath(f.rel);
    if (!mine || !theirs || !at || at === 'project') continue;
    if (at.kind === 'auto') {
      for (const w of pathfindWaypoints(parseAuto(f.text)?.command ?? { type: 'sequential', children: [] }))
        if (!same(own(mine.linkedWaypoints, w), own(theirs.linkedWaypoints, w))) needs.push(`waypoint “${w}”`);
    } else {
      const path = parsePath(f.text);
      for (const m of path ? aimMechanisms(path) : []) if (aimChanged(m)) needs.push(`mechanism “${m}”`);
    }
  }
  const canKeep = !!mineFile && !newProject && sending.length > 1;
  const canKeepProject = canKeep && !unreadable && !needs.length;
  return {
    affected,
    every: affected.length > 0 && affected.length === others,
    notOpen: !!isOpen,
    affectedByPaths,
    newProject,
    projectChanges: unreadable ? ['The robot’s copy cannot be read, so Kinetic cannot tell what changes'] : diff.map((d) => d.text),
    unseen: unseen.filter((f) => f.rel !== AUTO_PROJECT_FILE).map((f) => {
      const at = parseRelPath(f.rel);
      return at && at !== 'project' ? `${at.kind} “${at.name}”` : f.rel;
    }),
    canKeepProject,
    keepBlocked: !canKeep || canKeepProject
      ? null
      : unreadable
        ? 'The robot’s project file cannot be kept, because it cannot be read.'
        : `The robot’s project file cannot be kept, because “${name}” needs your ${listText([...new Set(needs)])}.`,
  };
}

/** The name in a relative path. */
export const nameOf = (rel: string): string => {
  const at = parseRelPath(rel);
  return at && at !== 'project' ? at.name : rel;
};

/** Why these files cannot be written to the robot, whose storage keeps only one of two names that differ by capitals. */
export function capitalsProblem(rels: string[], robot: Pick<RobotAutoFile, 'path' | 'sdcard'>[]): string | null {
  for (const rel of rels) {
    const twin = rels.find((r) => sameButCapitals(r, rel));
    if (twin) return `“${nameOf(rel)}” and “${nameOf(twin)}” differ only by capitals, and the robot can keep only one of them. Rename one of them first.`;
    const there = robot.find((f) => sameButCapitals(f.path, rel));
    if (!there) continue;
    const old = nameOf(there.path);
    return there.sdcard
      ? `The robot already has “${old}”, and “${nameOf(rel)}” differs from it only by capitals. Open the robot’s files and rename or delete “${old}” there first.`
      : `“${old}” is built into the robot app, and “${nameOf(rel)}” differs from it only by capitals. Deploy your robot code again first, or go back to the old name.`;
  }
  return null;
}

/** The message for a send that stopped partway: `sent` are on the robot, the first of `left` was not confirmed. */
export function sendStoppedText(error: string, sent: string[], left: string[]): string {
  const why = error.replace(/\.$/, '');
  if (!sent.length) return `${why}. The robot did not confirm any file. Send again before you run it.`;
  return `${why}. Sent: ${listText(sent)}. Not confirmed: ${listText(left)}. Send again before you run it.`;
}
