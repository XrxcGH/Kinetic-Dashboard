// Result words, with the generic ones used when no pack names its own.
import type { ResultVocab, SeasonPack } from './schema.ts';

// ------------------------------------------------------------------------------------------------ generic results

/** The shot-log words with no pack: today's set (score, high, low, miss). Old stored shots map to these. */
export const GENERIC_RESULTS: readonly ResultVocab[] = Object.freeze([
  { id: 'score', label: 'Score', symbol: '✓', tone: 'ok', hit: true },
  { id: 'high', label: 'High', symbol: '↑', tone: 'warn', hit: false },
  { id: 'low', label: 'Low', symbol: '↓', tone: 'warn', hit: false },
  { id: 'miss', label: 'Miss', symbol: '✕', tone: 'err', hit: false },
] satisfies ResultVocab[]);

/** The miss directions the shot log offers next to any vocabulary. */
export const GENERIC_MISSES: readonly ResultVocab[] = Object.freeze([
  { id: 'short', label: 'Short', symbol: '−', tone: 'warn', hit: false },
  { id: 'long', label: 'Long', symbol: '+', tone: 'warn', hit: false },
  { id: 'left', label: 'Left', symbol: '←', tone: 'warn', hit: false },
  { id: 'right', label: 'Right', symbol: '→', tone: 'warn', hit: false },
] satisfies ResultVocab[]);

/** Short, Long, Left, and Right for a vocabulary: its own word where it has one with that id or label, else the generic one. */
export function missWordsFor(results: readonly ResultVocab[]): ResultVocab[] {
  return GENERIC_MISSES.map((m) => results.find((r) => r.id === m.id || r.label.toLowerCase() === m.id) ?? m).filter((r) => !r.hit);
}

/** The pack's result words, or the generic ones when there is no pack or the pack has none. */
export function resultsFor(pack: SeasonPack | null): readonly ResultVocab[] {
  return pack && pack.results.length ? pack.results : GENERIC_RESULTS;
}
