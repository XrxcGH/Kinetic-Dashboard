// The one-line verdict that opens a Run tests result: "Good: 3 trials agree within 2%." or
// "Check it: the trials differ by 9%. Run it again."  The numbers behind it (R², spread, n, the estimator, the scatter)
// sit under Details.  A flagged result is never accepted by itself (soloPlan.ts autoAccepts); the person reads it and
// presses "Accept anyway" or runs the test again.
//
// Flagged when: the analysis gives nothing to accept, the push was short, the robot did not finish the run, a warning was
// raised, the trials spread more than SPREAD_LIMIT, or a fit's R² is below R2_LIMIT.
// Pure module (node tests import it).
import type { TestAnalysis } from './analysisTypes.ts';

export type VerdictTone = 'good' | 'check' | 'none';

export interface Verdict {
  tone: VerdictTone;
  text: string;
  /** Needs the person's judgment: never accepted by itself. */
  flagged: boolean;
}

/** Trials that spread more than this fraction ((max − min) / mean) are flagged. */
export const SPREAD_LIMIT = 0.05;
/** A fit below this R² is flagged. */
export const R2_LIMIT = 0.9;

function pct(f: number): string {
  const p = Math.abs(f) * 100;
  return `${p < 1 ? Math.max(0.1, Math.round(p * 10) / 10) : Math.round(p)}%`;
}

/** The analysis facts the verdict reads. */
export type VerdictInput = Pick<TestAnalysis, 'ok' | 'reason' | 'values' | 'warnings'>;

/**
 * The verdict for one result.  `finished`: the robot ended the run by itself (no stop reason, its result ok); a run that
 * was stopped is judged on what it measured, and flagged.  `shortPush`: the words for a push that stopped early, which
 * are then the verdict.
 */
export function verdictFor(a: VerdictInput, finished = true, shortPush: string | null = null): Verdict {
  if (!a.ok) return { tone: 'none', text: a.reason ? `No result: ${a.reason}` : 'No result to accept.', flagged: true };
  if (shortPush) return { tone: 'check', text: shortPush, flagged: true };
  const spreads = a.values.map((v) => v.spread).filter((s): s is number => typeof s === 'number' && Number.isFinite(s));
  const r2s = a.values.map((v) => v.r2).filter((r): r is number => typeof r === 'number' && Number.isFinite(r));
  const ns = a.values.map((v) => v.n).filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0);
  const spread = spreads.length ? Math.max(...spreads.map(Math.abs)) : null;
  const r2 = r2s.length ? Math.min(...r2s) : null;
  const n = ns.length ? Math.max(...ns) : null;
  if (spread != null && spread > SPREAD_LIMIT) {
    return { tone: 'check', text: `Check it: the trials differ by ${pct(spread)}. Run it again.`, flagged: true };
  }
  if (r2 != null && r2 < R2_LIMIT) {
    return { tone: 'check', text: 'Check it: the measured points do not line up. Run it again.', flagged: true };
  }
  if (a.warnings.length) {
    return { tone: 'check', text: `Check it: ${a.warnings[0]}`, flagged: true };
  }
  if (!finished) {
    return { tone: 'check', text: 'Check it: the run stopped before it finished.', flagged: true };
  }
  if (spread != null && n != null && n > 1) return { tone: 'good', text: `Good: ${n} trials agree within ${pct(spread)}.`, flagged: false };
  if (r2 != null) return { tone: 'good', text: 'Good: the measured points line up closely.', flagged: false };
  if (!a.values.length) return { tone: 'good', text: 'Good: the checks passed.', flagged: false };
  return { tone: 'good', text: 'Good: the run finished and its checks passed.', flagged: false };
}
