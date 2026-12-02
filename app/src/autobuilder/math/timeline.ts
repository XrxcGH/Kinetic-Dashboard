// Auto command trees: walking, validation, the preview timeline, the pose at a time, and the RoutePlan the robot
// publishes (AUTO-DESIGN.md 2.16).  Pure and test-importable.  Owner: math agent.  Java mirror:
// com.kinetic.auto.KineticAutoPlan.
//
// Choices the design left open (the Java mirror must do the same):
//  - Sequential children start at t0 + acc, where acc = acc + childDuration (left to right); duration = acc.
//  - race and deadline cut their other children at the group end: descendant items that start after the end are
//    dropped, the rest get t1 = min(t1, end) and `interrupted: true` when cut.
//  - A path node whose trajectory is missing gets 0 s and the issue "Path “X” does not exist or cannot be driven".
//  - Start pose: auto.startingPose (flipped for the previewed alliance), else the earliest drive's Trajectory.startPose
//    (ties: DFS order).  Poses in the timeline are in the PROJECT frame.
//  - Route plan: marker steps use pose [x, y, 0] (RouteStep convention); named and wait steps carry the rotation.
//  - Validation messages: "Path “X” does not exist", "Choose a path for this step", "Two paths cannot run at the same
//    time", "Wait time must be zero or more seconds", "Choose a command name", "Unknown command “X”", and for markers
//    "Marker “X” cannot drive a path".
import type { AllianceColor, AutoFrame, KAuto, KCommandNode, KPath, KPose, KProject, RoutePlan, RouteStep, RouteStepKind } from '@shared/protocol';
import type { Trajectory } from './trajectory';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { DEG, sampleAt, timeAtT, trajectoryPolyline } from './trajectory.ts';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { convertPoint, convertRotation, flipPose, flipsFor } from './frames.ts';

/** Index path from the root's children: [] = root, [2, 0] = first child of the root's third child. */
export type NodePath = number[];

export interface TimelineItem {
  node: NodePath;
  type: 'path' | 'named' | 'wait';
  label: string;
  t0: number;
  t1: number;
  path?: string;
  /** Cut short by a race or deadline group. */
  interrupted?: boolean;
}

export interface TimelineDrive {
  path: string;
  node: NodePath;
  t0: number;
  t1: number;
  traj: Trajectory;
}

export type CommandIssueLevel = 'error' | 'warning';
export interface CommandIssue {
  level: CommandIssueLevel;
  node: NodePath;
  message: string;
}

export interface AutoTimeline {
  totalS: number;
  items: TimelineItem[];
  drives: TimelineDrive[];
  startPose: KPose | null;
  issues: CommandIssue[];
  /** Project frame of the poses (startPose, poseAtTime). */
  frame?: AutoFrame;
  fieldSizeIn?: number;
}

export interface TimelinePose {
  x: number;
  y: number;
  rotationDeg: number;
  velIn: number;
  /** Path driving at this time, null while holding. */
  path: string | null;
}

const isGroup = (n: KCommandNode): n is Extract<KCommandNode, { children: KCommandNode[] }> =>
  n.type === 'sequential' || n.type === 'parallel' || n.type === 'race' || n.type === 'deadline';

/** Depth-first visit of every node with its index path (the root first). */
export function walkCommands(root: KCommandNode, visit: (node: KCommandNode, path: NodePath, parent: KCommandNode | null) => void): void {
  const rec = (n: KCommandNode, p: NodePath, parent: KCommandNode | null) => {
    visit(n, p, parent);
    if (isGroup(n)) n.children.forEach((c, i) => rec(c, [...p, i], n));
  };
  rec(root, [], null);
}

/** The node at an index path, or null. */
export function commandAt(root: KCommandNode, path: NodePath): KCommandNode | null {
  let n: KCommandNode = root;
  for (const i of path) {
    if (!isGroup(n)) return null;
    const c: KCommandNode | undefined = n.children[i];
    if (!c) return null;
    n = c;
  }
  return n;
}

/** Path names in time order (DFS order of path nodes). */
export function pathNamesOf(auto: KAuto): string[] {
  const out: string[] = [];
  walkCommands(auto.command, (n) => {
    if (n.type === 'path') out.push(n.path);
  });
  return out;
}

const containsPath = (n: KCommandNode): boolean => n.type === 'path' || (isGroup(n) && n.children.some(containsPath));

/** Design 2.16 validation.  knownNamed = null skips the unknown-name warnings. */
export function validateCommandTree(root: KCommandNode, knownPaths: Set<string>, knownNamed: Set<string> | null): CommandIssue[] {
  const out: CommandIssue[] = [];
  walkCommands(root, (n, p) => {
    switch (n.type) {
      case 'path':
        if (!n.path) out.push({ level: 'error', node: p, message: 'Choose a path for this step' });
        else if (!knownPaths.has(n.path)) out.push({ level: 'error', node: p, message: `Path “${n.path}” does not exist` });
        break;
      case 'wait':
        if (!Number.isFinite(n.seconds) || n.seconds < 0) out.push({ level: 'error', node: p, message: 'Wait time must be zero or more seconds' });
        break;
      case 'named':
        if (!n.name || !n.name.trim()) out.push({ level: 'error', node: p, message: 'Choose a command name' });
        else if (knownNamed && !knownNamed.has(n.name)) out.push({ level: 'warning', node: p, message: `Unknown command “${n.name}”` });
        break;
      default:
        if (n.type !== 'sequential' && n.children.filter(containsPath).length >= 2) {
          out.push({ level: 'error', node: p, message: 'Two paths cannot run at the same time' });
        }
    }
  });
  return out;
}

/** Marker commands must not contain path nodes; named nodes inside them are checked like the auto's. */
export function validateMarkers(path: KPath, knownNamed: Set<string> | null): CommandIssue[] {
  const out: CommandIssue[] = [];
  path.eventMarkers.forEach((m, i) => {
    if (!m.command) return;
    if (containsPath(m.command)) out.push({ level: 'error', node: [i], message: `Marker “${m.name}” cannot drive a path` });
    for (const issue of validateCommandTree(m.command, new Set(), knownNamed)) {
      if (issue.message.startsWith('Path ') || issue.message === 'Choose a path for this step' || issue.message === 'Two paths cannot run at the same time') continue;
      out.push({ ...issue, node: [i, ...issue.node] });
    }
  });
  return out;
}

/** Preview duration of a named command (project hint, else 0). */
export function namedSeconds(project: KProject, name: string): number {
  const s = project.namedCommands?.[name]?.previewSeconds;
  return typeof s === 'number' && Number.isFinite(s) && s > 0 ? s : 0;
}

/**
 * Design 2.16 timeline.  getTrajectory returns the (already alliance-flipped) trajectory of a path, or null when the
 * path is missing or invalid (its node then gets an error issue and 0 s).  `alliance` flips auto.startingPose when it
 * is not the drawn alliance (pass the same alliance the trajectories were flipped for).
 */
export function buildTimeline(
  auto: KAuto,
  getTrajectory: (pathName: string) => Trajectory | null,
  project: KProject,
  alliance?: AllianceColor | null,
): AutoTimeline {
  const items: TimelineItem[] = [];
  const drives: TimelineDrive[] = [];
  const issues: CommandIssue[] = [];

  /** Cuts everything created since (itemStart, driveStart) except `keep` (an index in items) at `end`. */
  const cut = (itemStart: number, driveStart: number, end: number, keepItems: Set<number>, keepDrives: Set<number>) => {
    for (let i = items.length - 1; i >= itemStart; i--) {
      if (keepItems.has(i)) continue;
      const it = items[i];
      if (it.t0 > end) items.splice(i, 1);
      else if (it.t1 > end) {
        it.t1 = end;
        it.interrupted = true;
      }
    }
    for (let i = drives.length - 1; i >= driveStart; i--) {
      if (keepDrives.has(i)) continue;
      const d = drives[i];
      if (d.t0 > end) drives.splice(i, 1);
      else if (d.t1 > end) d.t1 = end;
    }
  };

  const sched = (n: KCommandNode, p: NodePath, t0: number): number => {
    switch (n.type) {
      case 'path': {
        const traj = n.path ? getTrajectory(n.path) : null;
        const dur = traj ? traj.totalTimeS : 0;
        if (!traj) issues.push({ level: 'error', node: p, message: `Path “${n.path}” does not exist or cannot be driven` });
        items.push({ node: p, type: 'path', label: n.path, t0, t1: t0 + dur, path: n.path });
        if (traj) drives.push({ path: n.path, node: p, t0, t1: t0 + dur, traj });
        return dur;
      }
      case 'named': {
        const dur = namedSeconds(project, n.name);
        items.push({ node: p, type: 'named', label: n.name, t0, t1: t0 + dur });
        return dur;
      }
      case 'wait': {
        const dur = Number.isFinite(n.seconds) && n.seconds > 0 ? n.seconds : 0;
        items.push({ node: p, type: 'wait', label: `Wait ${dur} s`, t0, t1: t0 + dur });
        return dur;
      }
      case 'sequential': {
        let acc = 0;
        n.children.forEach((c, i) => {
          acc = acc + sched(c, [...p, i], t0 + acc);
        });
        return acc;
      }
      case 'parallel': {
        let dur = 0;
        n.children.forEach((c, i) => {
          dur = Math.max(dur, sched(c, [...p, i], t0));
        });
        return dur;
      }
      case 'race':
      case 'deadline': {
        if (!n.children.length) return 0;
        const itemStart = items.length;
        const driveStart = drives.length;
        const durs: number[] = [];
        const firstItems = new Set<number>();
        const firstDrives = new Set<number>();
        n.children.forEach((c, i) => {
          const a = items.length;
          const b = drives.length;
          durs.push(sched(c, [...p, i], t0));
          if (i === 0) {
            for (let k = a; k < items.length; k++) firstItems.add(k);
            for (let k = b; k < drives.length; k++) firstDrives.add(k);
          }
        });
        const dur = n.type === 'race' ? Math.min(...durs) : durs[0];
        // the deadline child (and in a race, the shortest one) is never cut; cutting at its own end is a no-op
        cut(itemStart, driveStart, t0 + dur, n.type === 'deadline' ? firstItems : new Set(), n.type === 'deadline' ? firstDrives : new Set());
        return dur;
      }
    }
  };

  const totalS = sched(auto.command, [], 0);
  items.sort((a, b) => a.t0 - b.t0 || cmpNode(a.node, b.node));

  const S = project.fieldSizeIn;
  const flip = flipsFor(project, alliance ?? null);
  let startPose: KPose | null = null;
  if (auto.startingPose) startPose = flip ? flipPose(project.allianceFlip, project.frame, S, auto.startingPose) : { ...auto.startingPose };
  else if (drives.length) {
    let first = drives[0];
    for (const d of drives) if (d.t0 < first.t0) first = d;
    startPose = toProject(first.traj.startPose, first.traj, project);
  }
  return { totalS, items, drives, startPose, issues, frame: project.frame, fieldSizeIn: S };
}

function cmpNode(a: NodePath, b: NodePath): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

function toProject(p: KPose, traj: Trajectory, project: KProject): KPose {
  if (!traj.frame || traj.frame === project.frame) return { x: p.x, y: p.y, rotationDeg: p.rotationDeg };
  const q = convertPoint(traj.frame, project.frame, project.fieldSizeIn, p.x, p.y);
  return { x: q.x, y: q.y, rotationDeg: convertRotation(traj.frame, project.frame, p.rotationDeg) };
}

function drivePose(d: TimelineDrive, timeS: number, frame: AutoFrame | undefined, S: number | undefined): TimelinePose {
  const s = sampleAt(d.traj, Math.min(timeS, d.t1) - d.t0);
  let x = s.x;
  let y = s.y;
  let r = s.rotationDeg;
  if (frame && S !== undefined && d.traj.frame && d.traj.frame !== frame) {
    const q = convertPoint(d.traj.frame, frame, S, x, y);
    x = q.x;
    y = q.y;
    r = convertRotation(d.traj.frame, frame, r);
  }
  return { x, y, rotationDeg: r, velIn: s.velIn, path: d.path };
}

/** Pose at a time of the timeline (holds between drives; null when nothing is known).  Project frame. */
export function poseAtTime(tl: AutoTimeline, timeS: number): TimelinePose | null {
  let active: TimelineDrive | null = null;
  let held: TimelineDrive | null = null;
  for (const d of tl.drives) {
    if (d.t0 <= timeS && timeS <= d.t1) {
      if (!active || d.t0 >= active.t0) active = d;
    } else if (d.t1 < timeS) {
      if (!held || d.t1 >= held.t1) held = d;
    }
  }
  if (active) return drivePose(active, timeS, tl.frame, tl.fieldSizeIn);
  if (held) return { ...drivePose(held, held.t1, tl.frame, tl.fieldSizeIn), velIn: 0, path: null };
  return tl.startPose ? { x: tl.startPose.x, y: tl.startPose.y, rotationDeg: tl.startPose.rotationDeg, velIn: 0, path: null } : null;
}

/** Route step kind of a named command (design 2.16). */
export function namedKind(name: string): RouteStepKind {
  const n = name.toLowerCase();
  if (n.includes('intake')) return 'intake';
  if (n.includes('score') || n.includes('shoot') || n.includes('launch')) return 'score';
  if (n.includes('park')) return 'park';
  return 'marker';
}

/** Design 2.16 route plan (rotations in radians; points converted to publishFrame).  Uses the timeline's poses. */
export function routePlanFor(tl: AutoTimeline, auto: KAuto, project: KProject, alliance: AllianceColor, publishFrame: AutoFrame): RoutePlan {
  const S = project.fieldSizeIn;
  const pf = project.frame;
  const pose3 = (p: { x: number; y: number; rotationDeg: number }): [number, number, number] => {
    const q = convertPoint(pf, publishFrame, S, p.x, p.y);
    return [q.x, q.y, convertRotation(pf, publishFrame, p.rotationDeg) * DEG];
  };
  const steps: RouteStep[] = [];
  if (tl.startPose) steps.push({ kind: 'start', pose: pose3(tl.startPose), t0: 0 });
  // leaves in DFS order
  const ordered = tl.items.slice().sort((a, b) => cmpNode(a.node, b.node));
  for (const it of ordered) {
    if (it.type === 'path') {
      const d = tl.drives.find((x) => x.node.length === it.node.length && x.node.every((v, i) => v === it.node[i]));
      if (!d) continue;
      const tf = d.traj.frame ?? pf;
      const raw = trajectoryPolyline(d.traj, 2);
      const path: number[] = [];
      for (let i = 0; i < raw.length; i += 2) {
        const q = convertPoint(tf, publishFrame, S, raw[i], raw[i + 1]);
        path.push(q.x, q.y);
      }
      const step: RouteStep = { kind: 'drive', label: it.label, path, t0: it.t0, t1: it.t1 };
      if (it.interrupted) step.note = 'Interrupted';
      steps.push(step);
      for (const m of d.traj.path.eventMarkers) {
        const mt = d.t0 + timeAtT(d.traj, m.t);
        if (mt > d.t1 + 1e-9) continue;
        const s = sampleAt(d.traj, mt - d.t0);
        const q = convertPoint(tf, publishFrame, S, s.x, s.y);
        steps.push({ kind: 'marker', label: m.name, pose: [q.x, q.y, 0], t0: mt });
      }
    } else if (it.type === 'named') {
      const p = poseAtTime(tl, it.t0);
      const step: RouteStep = { kind: namedKind(it.label), label: it.label, t0: it.t0, t1: it.t1 };
      if (p) step.pose = step.kind === 'marker' ? [pose3(p)[0], pose3(p)[1], 0] : pose3(p);
      steps.push(step);
    } else {
      const p = poseAtTime(tl, it.t0);
      const step: RouteStep = { kind: 'wait', label: it.label, seconds: it.t1 - it.t0, t0: it.t0, t1: it.t1 };
      if (p) step.pose = pose3(p);
      steps.push(step);
    }
  }
  const end = poseAtTime(tl, tl.totalS);
  if (end) steps.push({ kind: 'end', pose: pose3(end), t0: tl.totalS });
  const r = project.robot;
  return {
    name: auto.name,
    id: auto.name,
    frame: publishFrame,
    alliance,
    robot: { w: r.widthIn + 2 * r.bumperIn, l: r.lengthIn + 2 * r.bumperIn },
    totalSec: tl.totalS,
    steps,
  };
}
