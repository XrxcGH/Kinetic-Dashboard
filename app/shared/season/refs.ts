// Id, element ref, and zone ref grammars.
import type { AllianceId } from './schema.ts';

// ------------------------------------------------------------------------------------------------ id grammars

export const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
export const ACHIEVEMENT_ID_RE = /^[A-Za-z][A-Za-z0-9]*$/;
export const ELEMENT_ID_RE = /^[A-Za-z][A-Za-z0-9-]*$/;
export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Element ref: `<elementId>` or `<elementId>:<alliance>` for an owned element. */
export function parseElementRef(ref: string): { element: string; alliance: AllianceId | null } | null {
  const m = /^([A-Za-z][A-Za-z0-9-]*)(?::(red|blue))?$/.exec(ref);
  if (!m) return null;
  return { element: m[1], alliance: (m[2] as AllianceId | undefined) ?? null };
}

export type ZoneAlliance = AllianceId | 'own' | 'opponent';

/**
 * Zone ref grammar: dot-separated lowercase segments (`perimeter`, `loading.red`, `half.own`). A last segment of `red`,
 * `blue`, `own`, or `opponent` names the alliance; `own` and `opponent` resolve against the chosen alliance.
 */
export function parseZoneRef(ref: string): { base: string; alliance: ZoneAlliance | null } | null {
  if (!/^[a-z][a-zA-Z0-9-]*(?:\.[a-z][a-zA-Z0-9-]*)*$/.test(ref)) return null;
  const parts = ref.split('.');
  const last = parts[parts.length - 1];
  if (parts.length > 1 && (last === 'red' || last === 'blue' || last === 'own' || last === 'opponent')) {
    return { base: parts.slice(0, -1).join('.'), alliance: last };
  }
  return { base: ref, alliance: null };
}

export function isZoneRef(ref: unknown): ref is string {
  return typeof ref === 'string' && parseZoneRef(ref) !== null;
}

export function otherAlliance(a: AllianceId): AllianceId {
  return a === 'red' ? 'blue' : 'red';
}

/** `half.own` for red → `half.red`; `half.opponent` for red → `half.blue`; other refs unchanged. Null when not a zone ref. */
export function resolveZoneRef(ref: string, alliance: AllianceId): string | null {
  const z = parseZoneRef(ref);
  if (!z) return null;
  if (z.alliance === 'own') return `${z.base}.${alliance}`;
  if (z.alliance === 'opponent') return `${z.base}.${otherAlliance(alliance)}`;
  return ref;
}
