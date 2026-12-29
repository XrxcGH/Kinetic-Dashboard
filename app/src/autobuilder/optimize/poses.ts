// The poses of an auto that several files share: ends with the same linked name, and the end of one drive with the start
// of the next.  They move together or not at all, or the robot would have to jump between two paths.
import type { KAuto, KPath, KPose, KProject } from '@shared/protocol';
import { own } from '../../lib/own.ts';
import { listText } from '../../lib/text.ts';
import { walkCommands } from '../commandTree.ts';
import { isSampledPath } from '../modelParse.ts';
import { convertPoint, convertRotation } from '../math/frames.ts';
import { RAD2DEG, isHolonomic, shortestDeltaDeg, tryGenerateTrajectory, wrapDeg } from '../math/trajectory.ts';
import { besidePaths } from './beside.ts';
import { heldSegments, travelAngle } from './held.ts';
import type { OptimizeOptions, OptimizeRequest, PoseGroup } from './types.ts';

/** Two poses this close are one place. */
const SAME_IN = 0.5;
const SAME_DEG = 1;

export type PoseRequest = Pick<OptimizeRequest, 'project' | 'paths' | 'autos'> & { options?: Pick<OptimizeOptions, 'heldStretches'> };

/** A group with what else moves with it. */
export interface PoseGroupInfo extends PoseGroup {
  /** Linked waypoint names (project.linkedWaypoints). */
  links: string[];
  /** Autos whose startingPose is this pose. */
  startOf: string[];
}

type End = PoseGroup['members'][number]['end'];
interface Node {
  key: string;
  path?: string;
  end?: End;
  link?: string;
  startOf?: string;
}

const endIndex = (path: KPath, end: End) => (end === 'start' ? 0 : end === 'end' ? path.waypoints.length - 1 : end);

/** Where the robot is at a path's end (project frame). */
export function endPose(path: KPath, end: End, project: KProject): KPose {
  const j = endIndex(path, end);
  const w = path.waypoints[j];
  const p = convertPoint(path.frame, project.frame, project.fieldSizeIn, w.anchor.x, w.anchor.y);
  let r = 0;
  if (typeof end === 'number') {
    const tr = tryGenerateTrajectory(path, project).traj;
    if (tr) r = tr.states[tr.sampling.waypointSample[j]].rotationDeg;
  } else if (isHolonomic(path, project)) r = (end === 'start' ? path.idealStartingState : path.goalEndState).rotationDeg;
  else r = travelAngle(path, j, end === 'start' ? 'next' : 'prev') * RAD2DEG + (path.reversed ? 180 : 0);
  return { x: p.x, y: p.y, rotationDeg: wrapDeg(convertRotation(path.frame, project.frame, r)) };
}

const samePose = (a: KPose, b: KPose) =>
  Math.hypot(a.x - b.x, a.y - b.y) <= SAME_IN + 1e-9 && Math.abs(shortestDeltaDeg(a.rotationDeg, b.rotationDeg)) <= SAME_DEG + 1e-9;

export function poseGroupInfos(req: PoseRequest): PoseGroupInfo[] {
  const { project, paths, autos } = req;
  const nodes = new Map<string, Node>();
  const parent = new Map<string, string>();
  const add = (n: Node): string => {
    if (!nodes.has(n.key)) {
      nodes.set(n.key, n);
      parent.set(n.key, n.key);
    }
    return n.key;
  };
  const root = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(k, r);
    return r;
  };
  const join = (a: string, b: string) => void parent.set(root(b), root(a));
  const endKey = (path: string, end: End) => add({ key: `p:${path}/${end}`, path, end });
  const linkKey = (link: string) => add({ key: `l:${link}`, link });
  const usable = (p: KPath | undefined): p is KPath => !!p && p.waypoints.length >= 2;

  for (const name of Object.keys(paths).sort()) {
    const p = paths[name];
    if (!usable(p)) continue;
    const n = p.waypoints.length;
    p.waypoints.forEach((w, j) => {
      const end: End = j === 0 ? 'start' : j === n - 1 ? 'end' : j;
      if (typeof end === 'number' && !w.linkedName) return;
      const k = endKey(name, end);
      if (w.linkedName) join(linkKey(w.linkedName), k);
    });
  }

  // drives that follow each other but do not meet: moving either would widen the gap
  const gaps = new Map<string, string>();
  const meet = (a: string, pa: KPose, b: string, pb: KPose, why: string) => {
    if (samePose(pa, pb)) join(a, b);
    else if (root(a) !== root(b)) {
      if (!gaps.has(a)) gaps.set(a, why);
      if (!gaps.has(b)) gaps.set(b, why);
    }
  };
  for (const auto of Object.keys(autos).sort()) {
    let before: { key: string; pose: KPose; what: string } | null = null;
    const start = autos[auto].startingPose;
    if (start) before = { key: add({ key: `a:${auto}`, startOf: auto }), pose: start, what: `the starting pose of “${auto}”` };
    walkCommands(autos[auto].command, (n) => {
      if (n.type === 'path') {
        const p = own(paths, n.path);
        if (!usable(p)) {
          before = null;
          return;
        }
        if (before) meet(before.key, before.pose, endKey(n.path, 'start'), endPose(p, 'start', project), `“${n.path}” does not start exactly at ${before.what}`);
        before = { key: endKey(n.path, 'end'), pose: endPose(p, 'end', project), what: `the end of “${n.path}”` };
      } else if (n.type === 'pathfind') {
        const at = own(project.linkedWaypoints, n.waypoint);
        before = at ? { key: linkKey(n.waypoint), pose: { ...at, rotationDeg: n.rotationDeg }, what: `“${n.waypoint}”` } : null;
      }
    });
  }

  const sets = new Map<string, Node[]>();
  for (const n of nodes.values()) {
    const r = root(n.key);
    if (!sets.has(r)) sets.set(r, []);
    sets.get(r)!.push(n);
  }
  const heldStretches = req.options?.heldStretches ?? false;
  const beside = heldStretches ? new Map() : besidePaths(project, paths, autos);
  const held = new Map<string, (string | null)[]>();
  const out: PoseGroupInfo[] = [];
  for (const set of sets.values()) {
    const members = set.filter((n) => n.path !== undefined).map((n) => ({ path: n.path!, end: n.end! }));
    if (!members.length) continue; // only a pathfind goal: no path changes with it
    const links = set.flatMap((n) => (n.link !== undefined ? [n.link] : [])).sort();
    const startOf = set.flatMap((n) => (n.startOf !== undefined ? [n.startOf] : []));
    const groupPaths = [...new Set(members.map((m) => m.path))];
    let fixedReason: string | null = null;
    for (const m of members) {
      const p = paths[m.path];
      const j = endIndex(p, m.end);
      if (!held.has(m.path)) held.set(m.path, heldSegments(p, heldStretches, beside.get(m.path)));
      const h = held.get(m.path)!;
      const why = h[j - 1] ?? h[j] ?? null;
      if (isSampledPath(p)) fixedReason ??= `“${m.path}” is an imported path, which stays as it is`;
      else if (p.waypoints[j].locked) fixedReason ??= `Waypoint ${j + 1} of “${m.path}” is locked`;
      else if (why) fixedReason ??= `On “${m.path}”, ${why} reaches this pose`;
    }
    for (const n of set) if (gaps.has(n.key)) fixedReason ??= gaps.get(n.key)!;
    const from = members.find((m) => typeof m.end !== 'number') ?? members[0];
    out.push({
      id: links.length ? `linked:${links[0]}` : `${members[0].path}/${members[0].end}`,
      label: links.length ? listText(links) : groupLabel(members),
      at: endPose(paths[from.path], from.end, project),
      members,
      paths: groupPaths,
      autos: Object.keys(autos).filter((a) => touches(autos[a], a)),
      fixedReason,
      links,
      startOf,
    });

    function touches(auto: KAuto, name: string): boolean {
      let hit = startOf.includes(name);
      walkCommands(auto.command, (n) => {
        if ((n.type === 'path' && groupPaths.includes(n.path)) || (n.type === 'pathfind' && links.includes(n.waypoint))) hit = true;
      });
      return hit;
    }
  }
  return out;
}

function groupLabel(members: PoseGroup['members']): string {
  // the end of a drive first: "End of A, start of B"
  const words = [...members].sort((a, b) => rank(a.end) - rank(b.end)).map((m) => `${m.end === 'start' ? 'start' : 'end'} of ${m.path}`);
  const text = words.length > 2 ? listText(words) : words.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
const rank = (end: End) => (end === 'end' ? 0 : 1);

/** Where the robot first meets a pose when it drives these paths in turn; Infinity when it does not. */
export const drivingRank = (g: PoseGroup, order: string[]): number =>
  Math.min(...g.members.map((m) => (order.includes(m.path) ? order.indexOf(m.path) + (m.end === 'start' ? 0 : m.end === 'end' ? 0.9 : 0.5) : Infinity)));

/** Every pose of the files that a person may let move, in a stable order.  With `options`, held stretches count as chosen there. */
export function poseGroups(req: PoseRequest): PoseGroup[] {
  return poseGroupInfos(req).map(({ links: _links, startOf: _startOf, ...g }) => g);
}