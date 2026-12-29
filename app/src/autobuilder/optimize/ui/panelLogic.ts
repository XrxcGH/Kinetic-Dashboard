// What the optimizer panel shows about the poses of its file: which ones belong to it, what moves along, and the points
// a pose can keep aiming at.  Pure.
import type { KAuto, KPath, KPoint, KProject } from '@shared/protocol';
import type { SeasonPack } from '@shared/season';
import { own } from '../../../lib/own';
import { listText } from '../../../lib/text';
import { pathNamesOf } from '../../commandTree';
import { convertPoint } from '../../math/frames';
import { isSampledPath } from '../../modelParse';
import { zoneTargetPoint } from '../../useAutoEstimate';
import { drivingRank } from '../poses';
import type { PoseGroup } from '../types';

type Target = { kind: 'path' | 'auto'; name: string };

/** The poses that the target's paths start, end, or link at, in the order the robot meets them. */
export function posesOf(groups: PoseGroup[], target: Target, auto: KAuto | undefined): PoseGroup[] {
  const order = target.kind === 'path' ? [target.name] : auto ? [...new Set(pathNamesOf(auto))] : [];
  const rank = (g: PoseGroup) => drivingRank(g, order);
  return groups
    .filter((g) => Number.isFinite(rank(g)) || (target.kind === 'auto' && g.autos.includes(target.name)))
    .sort((a, b) => rank(a) - rank(b));
}

/** "Also changes path A and auto B", without the open file, or null. */
export function alsoChanges(g: PoseGroup, target: Target): string | null {
  const word = (kind: string, names: string[]) => (names.length ? [`${kind}${names.length === 1 ? '' : 's'} ${listText(names)}`] : []);
  const parts = [
    ...word('path', g.paths.filter((n) => target.kind !== 'path' || n !== target.name)),
    ...word('auto', g.autos.filter((n) => target.kind !== 'auto' || n !== target.name)),
  ];
  return parts.length ? `Also changes ${parts.join('; ')}.` : null;
}

/** The seconds saved, as the difference of the two times that the panel shows beside it (two decimals). */
export const shownGain = (before: number, after: number): number => Number(before.toFixed(2)) - Number(after.toFixed(2));

export interface AimPoint extends KPoint {
  label: string;
}

const round = (p: KPoint): KPoint => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });

/**
 * Points the project already names, in its own frame: what its commands score in (the season's field zones, for the
 * drawn alliance) and the points of its point-towards zones.
 */
export function aimPoints(project: KProject, paths: Record<string, KPath>, pack: SeasonPack | null): AimPoint[] {
  const out: AimPoint[] = [];
  const add = (label: string, p: KPoint) => {
    const q = round(p);
    if (!out.some((a) => a.x === q.x && a.y === q.y)) out.push({ label: out.some((a) => a.label === label) ? `${label} (${q.x}, ${q.y})` : label, ...q });
  };
  const at = zoneTargetPoint(pack, project.frame);
  for (const [name, info] of Object.entries(project.namedCommands ?? {})) {
    const p = info.scores?.target ? at?.(info.scores.target, project.defaultAlliance) : null;
    if (p) add(`Target of ${name}`, p);
  }
  for (const path of Object.values(paths))
    for (const z of path.pointTowardsZones) add(`Point of ${z.name || 'a zone'}`, convertPoint(path.frame, project.frame, project.fieldSizeIn, z.x, z.y));
  return out;
}

/** Why Optimize is off for a file, or null.  `error` = why a path cannot be driven (derived.ts), null when it can. */
export function optimizeBlock(
  open: { kind: 'path'; path: KPath } | { kind: 'auto'; auto: KAuto; paths: Record<string, KPath> } | null,
  error: (path: KPath) => string | null,
): string | null {
  if (!open) return 'Open a path or an auto to make it faster';
  if (open.kind === 'path') {
    if (isSampledPath(open.path)) return 'This path is read-only. Make it editable to optimize it';
    const e = error(open.path);
    return e ? `This path cannot be driven yet: ${e}` : null;
  }
  const used = [...new Set(pathNamesOf(open.auto))].flatMap((n) => own(open.paths, n) ?? []);
  if (!used.length) return 'This auto has no path to optimize';
  if (used.every(isSampledPath)) return 'All paths of this auto are read-only. Make one editable to optimize it';
  const bad = used.find((p) => error(p));
  return bad ? `The path “${bad.name}” cannot be driven yet: ${error(bad)}` : null;
}
