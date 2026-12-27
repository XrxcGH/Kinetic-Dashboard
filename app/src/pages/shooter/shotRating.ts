// Rating the next shot: which shot it is, the words Made and Missed choose, and the M and N keys.
import type { ResultVocab } from '@shared/season';
import type { SessionShot } from './shotLog';

/** The shot Made and Missed rate: the oldest one with no result (a pending launch row included), or null. */
export function rateTarget(shots: readonly SessionShot[]): SessionShot | null {
  return shots.find((s) => !s.result) ?? null;
}

/**
 * The result words Made and Missed choose: Made is the first word that scores; Missed is "miss" when the words have it,
 * else the first word marked as an error, else the last word that does not score.
 */
export function madeMissedWords(results: readonly ResultVocab[]): { made: ResultVocab | null; missed: ResultVocab | null } {
  const made = results.find((r) => r.hit) ?? null;
  const misses = results.filter((r) => !r.hit);
  const missed = misses.find((r) => r.id === 'miss') ?? misses.find((r) => r.tone === 'err') ?? misses[misses.length - 1] ?? null;
  return { made, missed };
}

/** A result word in the Result menu: its symbol, then its word ("✓ Score"); the word alone is the option's name. */
export function resultOptionText(r: Pick<ResultVocab, 'symbol' | 'label'>): string {
  return r.symbol ? `${r.symbol} ${r.label}` : r.label;
}

/** The M (Made) and N (Missed) keys: no modifier, not a held key's repeat, and never while the cursor is in a field. */
export function shotKeyAction(
  e: { key: string; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean; repeat?: boolean },
  inField: boolean,
): 'made' | 'missed' | null {
  if (inField || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return null;
  const k = e.key.toLowerCase();
  return k === 'm' ? 'made' : k === 'n' ? 'missed' : null;
}
