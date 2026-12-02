// Tunable search, shared by the Tunables page and the dashboard Tunables card (widgets must not import pages/).
// A field matches when every search term is in its id, type, @KineticTunable label, units, role, or description, or
// in the Javadoc text and marker found in the project sources (the page passes them; the card has none).
import type { FieldDoc } from '@shared/ipc';
import type { TunableField } from '@shared/protocol';

export interface FieldFilters {
  modified: boolean;
  saved: boolean;
  readOnly: boolean;
}

/** The fields fieldMatches reads (a whole TunableField fits). */
export type SearchableField = Pick<TunableField, 'id' | 'type' | 'modified' | 'saved' | 'readOnly' | 'label' | 'units' | 'role' | 'description'>;

/** The search box text as lower-case terms (split on white space; empty terms dropped). */
export function searchTerms(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/** A metadata value as search text: only a string counts (the robot sends what the code declared). */
const text = (v: unknown) => (typeof v === 'string' ? v : '');

/** Everything a search term can match for one field, lower case. */
export function fieldSearchText(f: SearchableField, doc?: Pick<FieldDoc, 'doc' | 'marker'>): string {
  return [f.id, f.type, doc?.doc ?? '', doc?.marker ?? '', text(f.label), text(f.units), text(f.role), text(f.description)]
    .join(' ')
    .toLowerCase();
}

export function fieldMatches(f: SearchableField, terms: string[], filters: FieldFilters, doc?: Pick<FieldDoc, 'doc' | 'marker'>): boolean {
  if (filters.modified && !f.modified) return false;
  if (filters.saved && !f.saved) return false;
  if (filters.readOnly && !f.readOnly) return false;
  if (!terms.length) return true;
  const hay = fieldSearchText(f, doc);
  return terms.every((t) => hay.includes(t));
}
