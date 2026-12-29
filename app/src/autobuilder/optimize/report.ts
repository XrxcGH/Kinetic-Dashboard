// What a new route changes, in words: the few words per path, and what the person should check (R13).
import type { KAuto, KPath, KProject } from '@shared/protocol';
import { listText } from '../../lib/text.ts';
import { walkCommands } from '../commandTree.ts';
import { namedSeconds } from '../math/timeline.ts';
import type { Beside } from './beside.ts';
import type { Meets } from './commandRuns.ts';
import { distanceAtT, isHolonomic, sampleAt, shortestDeltaDeg, timeAtT, type Trajectory } from '../math/trajectory.ts';
import { movedPose } from './moves.ts';
import type { Move } from './params.ts';
import type { PoseGroupInfo } from './poses.ts';

const MARKER_MOVE_IN = 2;
const MARKER_LESS_S = 0.1;
const MARKER_TURN_DEG = 10;
/** A route that moved less than this (in) under a running command is as good as the drawn one. */
const RUN_MOVE_IN = 0.5;

const len = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

export function whatChanged(was: KPath, now: KPath, project: KProject): string[] {
  const out: string[] = [];
  const last = was.waypoints.length - 1;
  let inner = 0;
  let curves = false;
  const from = (c: { x: number; y: number } | null, a: { x: number; y: number }) => (c ? { x: c.x - a.x, y: c.y - a.y } : { x: 0, y: 0 });
  was.waypoints.forEach((w, j) => {
    const v = now.waypoints[j];
    const d = len(w.anchor, v.anchor);
    if (d > 0.005) {
      if (j === 0) out.push(`Start moved ${d.toFixed(1)} in`);
      else if (j === last) out.push(`End moved ${d.toFixed(1)} in`);
      else inner++;
    }
    if (len(from(w.prevControl, w.anchor), from(v.prevControl, v.anchor)) > 0.05 || len(from(w.nextControl, w.anchor), from(v.nextControl, v.anchor)) > 0.05) curves = true;
  });
  if (curves) out.push('Curves');
  if (inner) out.push(inner === 1 ? '1 middle waypoint moved' : `${inner} middle waypoints moved`);
  if (isHolonomic(was, project)) {
    const timing = was.rotationTargets.filter((r, i) => Math.abs(r.t - now.rotationTargets[i].t) > 1e-3).length;
    if (timing) out.push(timing === 1 ? '1 turn timed anew' : `${timing} turns timed anew`);
  }
  for (const [what, a, b] of [
    ['Start', was.idealStartingState, now.idealStartingState],
    ['End', was.goalEndState, now.goalEndState],
  ] as const) {
    const turn = Math.abs(shortestDeltaDeg(a.rotationDeg, b.rotationDeg));
    if (turn > 0.05) out.push(`${what} turned ${Math.round(turn * 10) / 10}°`);
  }
  return out;
}

/** The path an auto starts with, or null when it does not start by driving one. */
function firstPath(auto: KAuto): string | null {
  let first: string | null | undefined;
  walkCommands(auto.command, (n) => {
    if (first === undefined && (n.type === 'path' || n.type === 'pathfind')) first = n.type === 'path' ? n.path : null;
  });
  return first ?? null;
}

/** Where the robot must now stand before the match, for the autos whose start moved. */
export function startNotes(groups: { group: PoseGroupInfo; move: Move }[], autos: Record<string, KAuto>, project: KProject): string[] {
  const other = project.defaultAlliance === 'red' ? 'blue' : 'red';
  const side = project.allianceFlip === 'none' ? '' : ` on the ${project.defaultAlliance} alliance, and at the matching place on the ${other} alliance`;
  return groups.flatMap(({ group, move }) => {
    const names = Object.keys(autos).filter((a) => group.startOf.includes(a) || group.members.some((m) => m.end === 'start' && m.path === firstPath(autos[a])));
    if (!names.length) return [];
    const p = movedPose(group.at, move);
    const one = (v: number) => (Math.round(v * 10) / 10 || 0).toFixed(1);
    return [
      `${listText(names.map((n) => `“${n}”`))} now ${names.length > 1 ? 'start' : 'starts'} at (${one(p.x)}, ${one(p.y)}) facing ${one(p.rotationDeg)}°${side}. Put the robot there before the match. Old start marks on the field are wrong.`,
    ];
  });
}

/** Some of the commands beside a path, in words. */
function words(beside: Beside[]) {
  const quoted = (names: string[]) => listText([...new Set(names)].map((n) => `“${n}”`));
  return { commands: quoted(beside.map((b) => b.command)), many: new Set(beside.map((b) => b.command)).size > 1, where: `in ${quoted(beside.map((b) => b.auto))}` };
}

/** What stays as drawn for the commands beside a path.  `meets`: whether one runs beside it, as drawn and with the new route. */
export function heldNotes(name: string, path: KPath, beside: Beside[], meets: (b: Beside) => { was: Meets; now: Meets }): string[] {
  if (!beside.length) return [];
  const last = path.waypoints.length - 1;
  const until = Math.max(1, Math.ceil(Math.max(...beside.map((b) => b.untilT)) - 1e-9));
  const shape = `“${name}” keeps its shape${until < last ? ` up to waypoint ${until + 1}` : ''}`;
  const some = (of: (m: { was: Meets; now: Meets }) => boolean) => {
    const list = beside.filter((b) => of(meets(b)));
    return list.length ? [words(list)] : [];
  };
  const says = [
    ...some((m) => m.now === 'runs').map((w) => `${shape} while ${w.commands} ${w.many ? 'run' : 'runs'} beside it ${w.where}.`),
    ...some((m) => m.now === 'no' && m.was === 'runs').map((w) => `${shape} for ${w.commands} ${w.where}, which ${w.many ? 'do' : 'does'} not run beside it any more.`),
    ...some((m) => m.now === 'may' || (m.now === 'no' && m.was !== 'runs')).map((w) => `${shape}, because ${w.commands} could run beside it ${w.where}.`),
  ];
  const unknown = beside.filter((b) => !b.timed);
  const { commands, many } = words(unknown);
  if (unknown.length) says[says.length - 1] += ` ${commands} ${many ? 'have' : 'has'} no preview time in the project, so Kinetic does not know how long ${many ? 'they run' : 'it runs'}.`;
  return says;
}

/** How far the path moved where commands of the autos run beside it, when the person let it change there. */
export function besideNotes(name: string, beside: Beside[], runs: (b: Beside) => boolean, was: Trajectory, now: Trajectory): string[] {
  if (!beside.length) return [];
  const moved = movedBy(was, now, 0, distanceAtT(now.sampling, Math.max(...beside.map((b) => b.untilT))));
  if (moved <= RUN_MOVE_IN) return [];
  const { commands, many, where } = words(beside);
  return [`${commands} ${beside.every(runs) ? (many ? 'run' : 'runs') : 'could run'} beside “${name}” ${where}, and the route there moved by up to ${moved.toFixed(1)} in. Check that the robot still gets there what it needs.`];
}

/** How far (in) the new route is from the drawn one, at most, between two distances along it. */
function movedBy(was: Trajectory, now: Trajectory, from: number, until: number): number {
  let moved = 0;
  for (const s of now.states) if (s.distIn >= from && s.distIn <= until) moved = Math.max(moved, Math.min(...was.states.map((q) => len(s, q))));
  return moved;
}

/** Seconds that a marker without an end can run a named command: 0 for none, Infinity (to the path's end) when nobody knows. */
function markerSeconds(m: KPath['eventMarkers'][number], project: KProject): number {
  if (!m.command) return namedSeconds(project, m.name) || Infinity;
  if (m.command.type === 'named') return namedSeconds(project, m.command.name) || Infinity;
  let any = false;
  walkCommands(m.command, (n) => (any ||= n.type === 'named'));
  return any ? Infinity : 0;
}

/**
 * The markers of a path that now happen elsewhere, with less time before the end, or with the robot facing another way,
 * and those whose command runs on where the route moved.  Such a command holds no shape: most of them (a flywheel, an arm)
 * do not need the drawn way, and holding it took four of five savings.  An end on the marker holds it.
 */
export function markerNotes(name: string, was: Trajectory, now: Trajectory, project: KProject): string[] {
  const out: string[] = [];
  was.path.eventMarkers.forEach((m, i) => {
    const after = now.path.eventMarkers[i];
    const t0 = timeAtT(was, m.t);
    const t1 = timeAtT(now, after.t);
    const a = sampleAt(was, t0);
    const b = sampleAt(now, t1);
    const parts: string[] = [];
    const moved = len(a, b);
    if (moved > MARKER_MOVE_IN) parts.push(`${moved.toFixed(1)} in away from its old place`);
    const less = was.totalTimeS - t0 - (now.totalTimeS - t1);
    if (less > MARKER_LESS_S) parts.push(`${less.toFixed(2)} s less before the end of the path`);
    const turn = Math.abs(shortestDeltaDeg(a.rotationDeg, b.rotationDeg));
    if (turn > MARKER_TURN_DEG) parts.push(`the robot turned ${Math.round(turn)}° from before`);
    const runs = typeof m.endT === 'number' ? 0 : markerSeconds(m, project);
    const route = runs ? movedBy(was, now, b.distIn, sampleAt(now, t1 + runs).distIn) : 0;
    if (route > RUN_MOVE_IN) parts.push(`while its command can run, the route moved by up to ${route.toFixed(1)} in`);
    if (parts.length) out.push(`Marker “${m.name}” on “${name}”: ${parts.join(', ')}. Check that the robot still has the time and place it needs.${route > RUN_MOVE_IN ? ' To keep the route as drawn there, turn on Zoned for the marker.' : ''}`);
    if (typeof m.endT === 'number') {
      const l0 = distanceAtT(was.sampling, m.endT) - distanceAtT(was.sampling, m.t);
      const l1 = distanceAtT(now.sampling, m.endT) - distanceAtT(now.sampling, m.t);
      if (Math.abs(l1 - l0) > MARKER_MOVE_IN) out.push(`“${m.name}” on “${name}” now runs over ${l1.toFixed(0)} in, before ${l0.toFixed(0)} in.`);
    }
  });
  return out;
}