// Small lookups in a pack.
import type { Achievement, AssessKind, SeasonPack, SeasonParam } from './schema.ts';

// ------------------------------------------------------------------------------------------------ lookups

export function findAchievement(pack: SeasonPack, id: string): Achievement | undefined {
  return pack.achievements.find((a) => a.id === id);
}

export function findParam(pack: SeasonPack, id: string): SeasonParam | undefined {
  return pack.params.find((p) => p.id === id);
}

/** `assess` as a list. */
export function assessList(a: Achievement): AssessKind[] {
  if (a.assess === undefined) return [];
  return Array.isArray(a.assess) ? a.assess : [a.assess];
}

/** The pack's source line: "Rules from Competition Manual TU11 (checked Dec 2, 2026)". */
export function sourceLine(pack: SeasonPack): string {
  const s = pack.source;
  const day = new Date(`${s.checkedOn}T12:00:00`);
  const checked = Number.isNaN(day.getTime()) ? s.checkedOn : day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return `Rules from ${s.document} ${s.version} (checked ${checked})`;
}
