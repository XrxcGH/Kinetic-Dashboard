// Saved searches of the Robot log tab: a starting list of words that find common robot problems, which the user can add
// to and remove from. The list is stored in localStorage under SAVED_SEARCHES_KEY (RobotLog.tsx uses lib/storage.ts's
// usePersistentState); this module only holds the list rules, so it stays node-importable (node --test).

/** localStorage key: JSON string[] of saved searches. */
export const SAVED_SEARCHES_KEY = 'kinetic.robotLog.savedSearches';

/** The starting list (any team's robot): hub link, hub warnings, power, I2C, crashes, and Kinetic's OpMode run lines. */
export const DEFAULT_SAVED_SEARCHES: readonly string[] = [
  'lynx',
  'not responding',
  'battery',
  'voltage',
  'i2c',
  'sda_stuck',
  'Exception',
  '[opmode]',
];

/** The most searches kept, and the longest one. */
export const MAX_SAVED_SEARCHES = 30;
export const MAX_SEARCH_LENGTH = 120;

/** What a saved search is compared by: trimmed, case-insensitive (the search itself ignores case). */
function key(s: string): string {
  return s.trim().toLowerCase();
}

/** A stored value read back: strings only, trimmed, no empties or duplicates, bounded. Anything else gives the defaults. */
export function normalizeSavedSearches(v: unknown): string[] {
  if (!Array.isArray(v)) return [...DEFAULT_SAVED_SEARCHES];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    if (typeof item !== 'string') continue;
    const s = item.trim().slice(0, MAX_SEARCH_LENGTH);
    if (!s || seen.has(key(s))) continue;
    seen.add(key(s));
    out.push(s);
    if (out.length >= MAX_SAVED_SEARCHES) break;
  }
  return out;
}

/** The list contains this search (ignoring case and surrounding spaces). */
export function isSavedSearch(list: readonly string[], q: string): boolean {
  const k = key(q);
  return !!k && list.some((s) => key(s) === k);
}

/** The list with `q` added at the end (unchanged when empty, already there, or the list is full). */
export function addSavedSearch(list: readonly string[], q: string): string[] {
  const s = q.trim().slice(0, MAX_SEARCH_LENGTH);
  if (!s || isSavedSearch(list, s) || list.length >= MAX_SAVED_SEARCHES) return [...list];
  return [...list, s];
}

/** The list without `q`. */
export function removeSavedSearch(list: readonly string[], q: string): string[] {
  const k = key(q);
  return list.filter((s) => key(s) !== k);
}

/** The list is the starting list, unchanged (then "Restore the starting list" has nothing to do). */
export function isDefaultList(list: readonly string[]): boolean {
  return list.length === DEFAULT_SAVED_SEARCHES.length && list.every((s, i) => s === DEFAULT_SAVED_SEARCHES[i]);
}
