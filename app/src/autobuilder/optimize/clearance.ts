// How much room a new route leaves beside an obstacle.  No rule: a faster route goes as close as the margin and the extra
// room let it, but a real robot drifts, so the person should know.
import type { KPath, KProject } from '@shared/protocol';
import { listText } from '../../lib/text.ts';
import { tryGenerateTrajectory } from '../math/trajectory.ts';
import { poseMoves } from './check.ts';
import { SAME_PLACE_IN, alongWith, contactsOf, makeChecker, type Contact, type NearPoint } from './contacts.ts';

/** How far around the margins to look (in). */
const LOOK_IN = 48;
/** Room under this is worth a note (in), when the drawn route had LESS_IN more there. */
const TIGHT_IN = 1;
const LESS_IN = 0.5;
/** And so is room under this, when it was at least twice as much, and MUCH_LESS_IN more. */
const NARROW_IN = 4;
const MUCH_LESS_IN = 2;
/** What a pose touches at the very start or end (in), such as the wall, is no news, unless it gets worse by these. */
const AT_POSE_IN = 3;
const LONGER_S = 0.005;
const LONGER_IN = 0.5;
const DEEPER_IN = 0.05;
/** Places looked at for each one that the planner looks at. */
const FINER = 5;

const roomAt = (p: NearPoint) => LOOK_IN - p.depthIn;

/** The drawn room at the place next to `p`. */
function roomBy(p: NearPoint, places: NearPoint[]): { near: number; room: number } {
  let near = Infinity;
  let room = LOOK_IN;
  for (const q of places) {
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d < near) {
      near = d;
      room = roomAt(q);
    }
  }
  return { near, room };
}

/**
 * The tightest place of the new route beside one obstacle that is worth a note (room in in, below 0 = touching).
 * `along`: the drawn places around a moved pose, moved with it: a start that slid along the wall is as close as it was.
 */
function tightest(was: NearPoint[], along: NearPoint[], now: NearPoint[], lengthIn: number, touched?: Contact, touching?: Contact): { now: number; was: number; longer: string } | null {
  let touches = false;
  let least = 0;
  let most: { now: number; was: number } | null = null;
  for (const p of now) {
    const room = roomAt(p);
    least = Math.min(least, room);
    touches ||= room < -0.05 && p.at > AT_POSE_IN && p.at < lengthIn - AT_POSE_IN;
    if (room >= NARROW_IN || (most && room >= most.now)) continue;
    const there = roomBy(p, was);
    const pose = roomBy(p, along);
    const drawn = pose.near <= Math.max(SAME_PLACE_IN, there.near) ? Math.min(there.room, pose.room) : there.room;
    if ((room < TIGHT_IN && drawn - room >= LESS_IN) || (room <= drawn / 2 && drawn - room >= MUCH_LESS_IN)) most = { now: Math.max(0, room), was: Math.max(0, drawn) };
  }
  const s = (touching?.timeS ?? 0) - (touched?.timeS ?? 0);
  const l = (touching?.lenIn ?? 0) - (touched?.lenIn ?? 0);
  const drawn = was.reduce((a, p) => Math.min(a, roomAt(p)), 0);
  if (!touches && !(least < 0 && (s > LONGER_S || l > LONGER_IN || least < drawn - DEEPER_IN))) return most && { ...most, longer: '' };
  return { now: least, was: drawn, longer: s > LONGER_S ? `, and ${s.toFixed(2)} s longer` : l > LONGER_IN ? `, and over ${l.toFixed(1)} in more of the route` : '' };
}

/** One sentence for each obstacle, whichever paths and alliances pass it, and at the end how to get more room. */
export function clearanceNotes(paths: { name: string; was: KPath; now: KPath }[], project: KProject): string[] {
  const c = makeChecker(project, false, LOOK_IN);
  const drawnSide = c.sides[0].alliance;
  const tight = new Map<string, { names: string[]; now: number; was: number; longer: string; where: string }>();
  const called = new Map<string, string>(c.sides.flatMap((s) => s.obstacles.map((o) => [`${s.alliance}|${o.id}`, `“${o.name}”`] as const)));
  for (const p of paths) {
    const was = tryGenerateTrajectory(p.was, project).traj;
    const now = tryGenerateTrajectory(p.now, project).traj;
    if (!was || !now) continue;
    const before = contactsOf(was, c, FINER);
    const after = contactsOf(now, c, FINER);
    const moves = poseMoves(p.was, was, p.now, project);
    // the drawn alliance first
    const rows = [...after.near].sort(([a], [b]) => Number(!a.startsWith(drawnSide)) - Number(!b.startsWith(drawnSide)));
    for (const [key, points] of rows) {
      const drawn = before.near.get(key) ?? [];
      const found = tightest(drawn, alongWith(drawn, moves), points, now.lengthIn, before.contacts.get(key), after.contacts.get(key));
      if (!found) continue;
      const what = called.get(key) ?? 'the wall';
      const t = tight.get(what);
      if (!t) {
        const side = key.slice(0, key.indexOf('|'));
        tight.set(what, { names: [p.name], ...found, where: side === drawnSide ? '' : `, on the ${side} alliance` });
        continue;
      }
      if (!t.names.includes(p.name)) t.names.push(p.name);
      const longer = t.longer || found.longer;
      if (found.now < t.now) Object.assign(t, found);
      t.longer = longer;
    }
  }
  let advice = false;
  const out = [...tight].sort(([, a], [, b]) => Number(b.now < 0) - Number(a.now < 0)).map(([what, t]) => {
    const many = t.names.length > 1;
    const names = listText(t.names.map((n) => `“${n}”`));
    if (t.now < 0) return `${names} still ${many ? 'touch' : 'touches'} ${what}: up to ${(-t.now).toFixed(1)} in deep with the margin, before ${(-t.was).toFixed(1)} in${t.longer}${t.where}.`;
    advice = true;
    return `${names} now ${many ? 'pass' : 'passes'} ${what} with ${t.now.toFixed(1)} in to spare beyond the margin, before ${t.was.toFixed(1)} in${t.where}.`;
  });
  if (advice) out[out.length - 1] += ' For more room, raise “Extra room beside obstacles”, or the margins in the project.';
  return out;
}
