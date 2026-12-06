// FEEDBACK gain history and the optional bounded refine (item 10 S47; DRIVE-TUNING-SPEC §3.5 FEEDBACK row, D13).
//
// Trials.  Every FEEDBACK run is one trial: the gains it ran with and, per pass, the step metrics of
// MECHANISM-TOOLS-SPEC §4.6.2 (tuning/stepResponse.ts stepMetrics, S28): overshoot and settling time, plus the peak and
// RMS cross-track and heading errors, and the along-track error where the follower sends it.  Road Runner 1.0's
// TeamFeedback measures overshoot and settling itself (a 1 in and 2° band) and sends no along-track error; the Kinetic
// follower sends along-track, cross-track, and heading errors, and its overshoot and settling come from the samples
// (the position along the line against the pass's end, settled within 2% of the distance).
//
// Refine.  An optional coordinate descent on one score per trial, overshoot (in) plus settling time (s), averaged over
// the passes.  It is never the default: the student starts it, and every proposal is a trial the student starts from
// the safety column.  It never proposes a value outside the stated search bounds (FEEDBACK_BOUNDS, inside every limit
// Road Runner's TeamFeedback checks, testPlan.ts rrGainProblem), changes one gain per trial, needs two scored trials
// before its first proposal, and stops when no step improves the score (after halving the steps down to the smallest
// one) or at its trial cap, with the reason in plain words.  The search state is replayed from the trial list, so it
// keeps nothing of its own: a trial whose gains are not the proposal (the student typed something else) is kept in the
// history but not used by the search.
//
// Works for any team and any drive library.  Pure module (node tests import it): runtime imports use .ts suffixes.
import type { DriveKind, ProfileId } from './targetMap.ts';
import { RR_FEEDBACK_GAINS } from '../../pages/drivetuning/testPlan.ts';
import { stepMetrics } from '../stepResponse.ts';

// ------------------------------------------------------------------------------------------------ bounds

/** One gain the refine may change, with its inclusive search bounds and its label. */
export interface GainBound {
  /** The result key (applyModel.ts targetKey): "axialGain", "translation.kP". */
  key: string;
  label: string;
  lo: number;
  hi: number;
}

/**
 * The search bounds (Kinetic design values, shown to the student).  Road Runner's position gains and the Kinetic
 * follower's kP stay within 0 to 20, the velocity gains and kI and kD within 0 to 5 and 0 to 2; ramseteZeta (open 0 to
 * 1) within 0.05 to 0.95 and ramseteBBar (above 0) within 0.1 to 10, so no proposal is a value TeamFeedback refuses.
 */
const RR_BOUNDS: Record<string, Omit<GainBound, 'key'>> = {
  axialGain: { label: 'Axial gain', lo: 0, hi: 20 },
  lateralGain: { label: 'Lateral gain', lo: 0, hi: 20 },
  headingGain: { label: 'Heading gain', lo: 0, hi: 20 },
  axialVelGain: { label: 'Axial velocity gain', lo: 0, hi: 5 },
  lateralVelGain: { label: 'Lateral velocity gain', lo: 0, hi: 5 },
  headingVelGain: { label: 'Heading velocity gain', lo: 0, hi: 5 },
  ramseteZeta: { label: 'Ramsete zeta', lo: 0.05, hi: 0.95 },
  ramseteBBar: { label: 'Ramsete b-bar', lo: 0.1, hi: 10 },
  turnGain: { label: 'Turn gain', lo: 0, hi: 20 },
  turnVelGain: { label: 'Turn velocity gain', lo: 0, hi: 5 },
};

/** The Kinetic follower's translation and rotation gains (profiles/kinetic.ts results "translation.kP" and so on). */
const KINETIC_BOUNDS: GainBound[] = (['translation', 'rotation'] as const).flatMap((group) =>
  (
    [
      ['kP', 0, 20],
      ['kI', 0, 2],
      ['kD', 0, 2],
    ] as const
  ).map(([k, lo, hi]) => ({ key: `${group}.${k}`, label: `${group === 'translation' ? 'Translation' : 'Rotation'} ${k}`, lo, hi })),
);

/** Which follower a profile's FEEDBACK runs: Road Runner 1.0's own drive, or the Kinetic follower. */
export type FeedbackFollower = 'rr1' | 'kinetic';

/** The gains the refine may change for a follower and drive (Road Runner: six mecanum or four tank). */
export function feedbackBounds(follower: FeedbackFollower, drive: DriveKind): GainBound[] {
  if (follower === 'kinetic') return KINETIC_BOUNDS.map((b) => ({ ...b }));
  return RR_FEEDBACK_GAINS[drive].map((key) => ({ key, ...RR_BOUNDS[key] }));
}

/** The follower a profile's FEEDBACK step runs (Road Runner 1.0's runs through the team's drive). */
export function feedbackFollower(profile: ProfileId): FeedbackFollower {
  return profile === 'rr1' ? 'rr1' : 'kinetic';
}

/** "0 to 20" (the bounds in words). */
export function boundText(b: GainBound): string {
  return `${roundSig(b.lo)} to ${roundSig(b.hi)}`;
}

// ------------------------------------------------------------------------------------------------ trials and metrics

/** One pass of a FEEDBACK trial (null: not measured). */
export interface PassMetrics {
  pass: number;
  direction: 'out' | 'back' | null;
  overshootIn: number | null;
  /** Seconds from the pass's start until it settled; null when it did not (settled false) or was not measured. */
  settleS: number | null;
  settled: boolean | null;
  peakCrossIn: number | null;
  rmsCrossIn: number | null;
  peakHeadingDeg: number | null;
  rmsHeadingDeg: number | null;
  /** Null where the follower sends none (Road Runner's TeamFeedback): shown as "Not measured". */
  peakAlongIn: number | null;
  rmsAlongIn: number | null;
  /** The pass's length in seconds, when known (an unsettled pass scores this as its settling time). */
  windowS: number | null;
}

/** The parts of a kept run this module reads (pageStore.ts RunRecord). */
export interface FeedbackRunLike {
  id: number;
  time: number;
  run: { ok?: boolean; values: Record<string, unknown>; columns: string[] | null; rows: number[][] };
  params: Record<string, unknown>;
  stopReason?: string | null;
  inputs?: { typedGains?: Record<string, number> };
}

/** One FEEDBACK trial: the gains it ran with (the GainSet shape of the PID tuner's history) and its passes. */
export interface FeedbackTrial {
  id: number;
  time: number;
  gains: Record<string, number>;
  passes: PassMetrics[];
  /** Mean over the passes of overshoot (in) plus settling time (s); null when no pass had either. */
  score: number | null;
}

/** Score of a pass that did not settle and has no known length: as if it settled after this many seconds. */
export const NOT_SETTLED_S = 5;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The run went through Road Runner 1.0's own drive (DriveFollowTests.TeamFeedback). */
export function isTeamFeedback(r: Pick<FeedbackRunLike, 'run' | 'params'>): boolean {
  return r.run.values.follower === 'rr1' || r.params.follower === 'rr1';
}

/**
 * The Kinetic follower's passes from its samples: the position along the line (the reference's projection on the
 * start heading, less the along-track error `ea`), split where the reference starts to move again, and each pass's
 * stepMetrics against its end.  [] without the columns.
 */
export function kineticPassSteps(columns: readonly string[] | null, rows: readonly number[][]): { overshootIn: number | null; settleS: number | null; windowS: number }[] {
  if (!columns || rows.length < 3) return [];
  const c = (n: string) => columns.indexOf(n);
  const [ti, rxi, ryi, rhi, eai] = [c('t'), c('rx'), c('ry'), c('rh'), c('ea')];
  if ([ti, rxi, ryi, rhi, eai].some((i) => i < 0)) return [];
  const h0 = rows[0][rhi];
  const x0 = rows[0][rxi];
  const y0 = rows[0][ryi];
  if (![h0, x0, y0].every(Number.isFinite)) return [];
  const t: number[] = [];
  const ref: number[] = [];
  const meas: number[] = [];
  for (const r of rows) {
    const s = (r[rxi] - x0) * Math.cos(h0) + (r[ryi] - y0) * Math.sin(h0);
    if (!Number.isFinite(r[ti]) || !Number.isFinite(s)) continue;
    t.push(r[ti]);
    ref.push(s);
    meas.push(Number.isFinite(r[eai]) ? s - r[eai] : NaN);
  }
  const moving = ref.map((v, i) => i > 0 && Math.abs(v - ref[i - 1]) > 1e-6);
  const starts: number[] = [];
  for (let i = 1; i < ref.length; i++) if (moving[i] && !moving[i - 1]) starts.push(i - 1);
  const series = { t, v: meas };
  return starts.map((s, k) => {
    const e = k + 1 < starts.length ? starts[k + 1] : t.length - 1;
    const from = ref[s];
    const to = ref[e];
    const m = stepMetrics(series, t[s], from, to, t[e]);
    const size = Math.abs(to - from);
    return {
      overshootIn: m.overshootPct == null || !(size > 0) ? null : (m.overshootPct / 100) * size,
      settleS: m.settling2,
      windowS: t[e] - t[s],
    };
  });
}

/** Every pass of a FEEDBACK run with its metrics (Road Runner's from its result, the Kinetic follower's with its samples). */
export function passMetrics(r: Pick<FeedbackRunLike, 'run' | 'params'>): PassMetrics[] {
  const passes = Array.isArray(r.run.values.passes) ? (r.run.values.passes as unknown[]).map(obj) : [];
  const team = isTeamFeedback(r);
  const steps = team ? [] : kineticPassSteps(r.run.columns, r.run.rows);
  return passes.map((p, i) => {
    const dir = p.direction === 'back' ? 'back' : p.direction === 'out' ? 'out' : team ? null : i % 2 === 0 ? 'out' : 'back';
    const base = {
      pass: i + 1,
      direction: dir as PassMetrics['direction'],
      peakCrossIn: num(p.peakCrossIn),
      rmsCrossIn: num(p.rmsCrossIn),
      peakHeadingDeg: num(p.peakHeadingDeg),
      rmsHeadingDeg: num(p.rmsHeadingDeg),
    };
    if (team) {
      const settle = num(p.settleS);
      const overshoot = num(p.overshootIn);
      // TeamFeedback sends settleS NaN (null in JSON) for a pass that did not settle, next to a measured overshoot.
      return { ...base, overshootIn: overshoot, settleS: settle, settled: settle != null ? true : overshoot != null ? false : null, peakAlongIn: null, rmsAlongIn: null, windowS: num(p.moveS) };
    }
    const s = steps[i];
    return {
      ...base,
      overshootIn: s?.overshootIn ?? null,
      settleS: s?.settleS ?? null,
      settled: s ? s.settleS != null : null,
      peakAlongIn: num(p.peakAlongIn),
      rmsAlongIn: num(p.rmsAlongIn),
      windowS: s?.windowS ?? null,
    };
  });
}

/** The refine's score of a trial: mean over the passes of overshoot (in) plus settling time (s); lower is better. */
export function trialScore(passes: readonly PassMetrics[]): number | null {
  const per: number[] = [];
  for (const p of passes) {
    if (p.overshootIn == null && p.settled == null) continue;
    const settle = p.settled === false || p.settleS == null ? (p.windowS != null && p.windowS > 0 ? p.windowS : NOT_SETTLED_S) : p.settleS;
    per.push((p.overshootIn ?? 0) + settle);
  }
  return per.length ? per.reduce((a, b) => a + b, 0) / per.length : null;
}

/** The gains a run used: Road Runner's in effect at the end (else the typed ones), the Kinetic follower's typed ones. */
export function trialGains(r: Pick<FeedbackRunLike, 'run' | 'params' | 'inputs'>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(r.inputs?.typedGains ?? {})) if (num(v) != null) out[k] = v;
  if (isTeamFeedback(r)) {
    for (const [k, v] of Object.entries(obj(r.params.gains))) if (num(v) != null) out[k] = v as number;
    for (const [k, v] of Object.entries(obj(r.run.values.gains))) if (num(v) != null) out[k] = v as number;
  }
  return out;
}

/** One kept run as a trial. */
export function trialOf(r: FeedbackRunLike): FeedbackTrial {
  const passes = passMetrics(r);
  return { id: r.id, time: r.time, gains: trialGains(r), passes, score: trialScore(passes) };
}

/** The FEEDBACK trials of one follower, oldest first, from the kept runs. */
export function feedbackTrials(runs: readonly (FeedbackRunLike & { test: string })[], follower: FeedbackFollower): FeedbackTrial[] {
  return runs.filter((r) => r.test === 'FEEDBACK' && isTeamFeedback(r) === (follower === 'rr1')).map(trialOf);
}

// ------------------------------------------------------------------------------------------------ the refine

export interface RefineOptions {
  /** The refine starts from the best scored trial up to this one (the trials after it are its own). */
  startAfterId: number;
  /** At most this many refine trials (default REFINE_TRIAL_CAP). */
  maxTrials?: number;
  /** A trial must lower the best score by this fraction to count as better (default 2%). */
  minImprovement?: number;
}

export const REFINE_TRIAL_CAP = 12;
export const REFINE_MIN_IMPROVEMENT = 0.02;
/** The first step is a quarter of the value, at least this fraction of the bounds' span; the search stops below MIN_STEP_FRAC. */
const FIRST_STEP_FRAC = 0.05;
const MIN_STEP_FRAC = 0.005;

export type RefineStop = 'needTrials' | 'noGains' | 'converged' | 'cap';

export type RefineStep =
  | {
      kind: 'propose';
      /** The whole set to type: the best gains with one changed. */
      gains: Record<string, number>;
      key: string;
      label: string;
      from: number;
      to: number;
      bound: GainBound;
      bestId: number;
      bestScore: number;
      /** Refine trials run so far, and how many are left. */
      used: number;
      left: number;
      text: string;
    }
  | { kind: 'stop'; reason: RefineStop; bestId: number | null; bestGains: Record<string, number> | null; used: number; text: string };

/** Rounds to `sig` significant digits (so a proposal is a value a student can type). */
export function roundSig(v: number, sig = 4): number {
  if (v === 0 || !Number.isFinite(v)) return v;
  const p = Math.pow(10, sig - 1 - Math.floor(Math.log10(Math.abs(v))));
  return Math.round(v * p) / p;
}

function clampTo(v: number, b: GainBound): number {
  return Math.min(b.hi, Math.max(b.lo, roundSig(Math.min(b.hi, Math.max(b.lo, v)))));
}

const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

interface SearchState {
  x: Record<string, number>;
  fx: number;
  bestId: number;
  steps: number[];
  /** The coordinate being tried, its direction, and whether a step on it improved (then the other way is not tried). */
  i: number;
  dir: 1 | -1;
  movedHere: boolean;
  improvedInSweep: boolean;
  used: number;
}

/** After a failed (or impossible) step: the other direction, else the next gain; a sweep with no gain improved halves every step. */
function advance(s: SearchState, keys: readonly GainBound[]): void {
  if (s.dir === 1 && !s.movedHere) {
    s.dir = -1;
    return;
  }
  s.dir = 1;
  s.movedHere = false;
  s.i++;
  if (s.i >= keys.length) {
    s.i = 0;
    if (!s.improvedInSweep) s.steps = s.steps.map((st) => st / 2);
    s.improvedInSweep = false;
  }
}

function converged(s: SearchState, keys: readonly GainBound[]): boolean {
  return keys.every((b, k) => s.steps[k] < MIN_STEP_FRAC * (b.hi - b.lo));
}

/** The next gain to try from the state, or null once every step is below the smallest one. */
function nextCandidate(s: SearchState, keys: readonly GainBound[]): { k: number; to: number } | null {
  for (let guard = 0; guard < 10_000; guard++) {
    if (converged(s, keys)) return null;
    const b = keys[s.i];
    const to = clampTo(s.x[b.key] + s.dir * s.steps[s.i], b);
    if (!same(to, s.x[b.key])) return { k: s.i, to };
    advance(s, keys); // at a bound or below the rounding: nothing to try that way
  }
  return null;
}

const bestWords = (id: number | null, trials: readonly FeedbackTrial[]) => {
  const n = trials.findIndex((t) => t.id === id);
  return n >= 0 ? `Trial ${n + 1} is the best set, and Restore puts it back.` : '';
};

/**
 * The refine's next step over the trials (oldest first): a proposal (one gain changed from the best set) or why it
 * stopped.  Pure and replayed from the list each time.
 */
export function refineStep(trials: readonly FeedbackTrial[], bounds: readonly GainBound[], opts: RefineOptions): RefineStep {
  const cap = Math.max(1, Math.floor(opts.maxTrials ?? REFINE_TRIAL_CAP));
  const minImp = Math.max(0, opts.minImprovement ?? REFINE_MIN_IMPROVEMENT);
  const startAt = trials.findIndex((t) => t.id === opts.startAfterId);
  const base = (startAt >= 0 ? trials.slice(0, startAt + 1) : []).filter((t) => t.score != null);
  if (base.length < 2) {
    return {
      kind: 'stop',
      reason: 'needTrials',
      bestId: null,
      bestGains: null,
      used: 0,
      text: 'Run Feedback tuning at least twice first: the refine starts from your best trial and needs a second one to compare it with.',
    };
  }
  const best = base.reduce((a, t) => ((t.score as number) < (a.score as number) ? t : a));
  const keys = bounds.filter((b) => Number.isFinite(best.gains[b.key]));
  if (!keys.length) {
    return {
      kind: 'stop',
      reason: 'noGains',
      bestId: best.id,
      bestGains: { ...best.gains },
      used: 0,
      text: 'Your best trial has none of these gains to start from. Type them, run Feedback tuning twice, then refine.',
    };
  }
  const x: Record<string, number> = { ...best.gains };
  for (const b of keys) x[b.key] = clampTo(x[b.key], b);
  const s: SearchState = {
    x,
    fx: best.score as number,
    bestId: best.id,
    steps: keys.map((b) => Math.max(0.25 * Math.abs(x[b.key]), FIRST_STEP_FRAC * (b.hi - b.lo))),
    i: 0,
    dir: 1,
    movedHere: false,
    improvedInSweep: false,
    used: 0,
  };
  const later = trials.slice(startAt + 1);
  let cand = nextCandidate(s, keys);
  for (const t of later) {
    if (!cand || s.used >= cap) break;
    const want = { ...s.x, [keys[cand.k].key]: cand.to };
    if (!keys.every((b) => Number.isFinite(t.gains[b.key]) && same(t.gains[b.key], want[b.key]))) continue; // not the proposal
    s.used++;
    const score = t.score ?? Infinity; // a run with no pass scored counts as worse
    if (score < s.fx - Math.max(1e-9, minImp * Math.abs(s.fx))) {
      s.x = want;
      s.fx = score;
      s.bestId = t.id;
      s.movedHere = true;
      s.improvedInSweep = true;
    } else {
      advance(s, keys);
    }
    cand = nextCandidate(s, keys);
  }
  const bestGains = { ...best.gains, ...s.x };
  if (!cand) {
    return {
      kind: 'stop',
      reason: 'converged',
      bestId: s.bestId,
      bestGains,
      used: s.used,
      text: `No change to any gain lowered overshoot and settling time any more, even in small steps, so the refine stopped. ${bestWords(s.bestId, trials)}`.trim(),
    };
  }
  if (s.used >= cap) {
    return {
      kind: 'stop',
      reason: 'cap',
      bestId: s.bestId,
      bestGains,
      used: s.used,
      text: `The refine used all ${cap} of its trials, so it stopped. ${bestWords(s.bestId, trials)}`.trim(),
    };
  }
  const b = keys[cand.k];
  const from = s.x[b.key];
  return {
    kind: 'propose',
    gains: { ...bestGains, [b.key]: cand.to },
    key: b.key,
    label: b.label,
    from,
    to: cand.to,
    bound: { ...b },
    bestId: s.bestId,
    bestScore: s.fx,
    used: s.used,
    left: cap - s.used,
    text: `Next trial: ${b.label} from ${roundSig(from)} to ${cand.to} (search bounds ${boundText(b)}). Press Use the proposed gains, then start the run.`,
  };
}
