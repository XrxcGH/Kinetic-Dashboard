// Flywheel first-order ID and coast-down.  Pure module, tested in node.
//   First-order ID from a STEP or MAX_SPEED run: the drive phase (aux1 = 1) of the testSamples table, speed in mechanism
//     units per second, and the step's input = the mean applied volts less kS (the plant's steady speed is K per volt
//     above kS).  firstOrder.ts finds K and τ (a log-linear fit over 10 to 80% of K, with its guards: at least two samples
//     in the window and a negative slope); kV = 1/K and kA = τ/K.  kP = τ·α²/K for a chosen closed-loop speed-up α is a
//     starting heuristic, never a measured value.  A tail that is still rising (more than 3% across the samples K
//     averages) means the run ended before steady speed, so K reads low (kV = 1/K reads high) and kA is off.
//   Coast-down from a COAST run: the coast phase (aux1 = 2), deceleration d = a·v + b·v² through the origin
//     (quadOrigin.ts's coastDownFit), and the spin-down readout: the model's time from the cut speed to half and to a tenth
//     of it, the turns on the way, and the measured times beside them.
import { fitLine, rSquared } from './fit.ts';
import { firstOrderId, firstOrderKp, type FirstOrderRefusal, type FirstOrderResult } from './firstOrder.ts';
import { coastDistance, coastDownFit, coastTime } from './quadOrigin.ts';
import { plural } from '../../lib/text.ts';

/** aux1 of a STEP, MAX_SPEED, or COAST row: 1 while it drives (spins up), 2 while it coasts. */
export const DRIVE_PHASE = 1;
export const COAST_PHASE = 2;
/** The kP heuristic's closed-loop speed-up α: default and range. */
export const KP_ALPHA = { default: 3, min: 1, max: 10, step: 0.5 } as const;
/** Largest rise across the tail K averages (a fraction of K) that still counts as steady speed. */
export const STEADY_RISE_MAX = 0.03;
/** Coast samples at or below this fraction of the cut speed are left out (near a stop the derivative is mostly noise). */
export const COAST_MIN_SPEED_FRAC = 0.05;
/** Fewest coast samples the coast-down fit uses. */
export const COAST_MIN_SAMPLES = 5;

/** The test kinds a first-order ID reads. */
export const FIRST_ORDER_TESTS = ['STEP', 'MAX_SPEED'] as const;

/** A finished run as the Tune step keeps it (TestCard's CardRun, structurally). */
export interface FlyRun {
  test: string;
  ok: boolean;
  columns: readonly string[] | null;
  rows: readonly (readonly (number | null)[])[];
  params: Record<string, unknown> | null;
  values: Record<string, unknown> | null;
}

/** One phase of a run: time from the phase's first row (s), speed (units/s, absolute), and applied volts. */
export interface PhaseTable {
  t: number[];
  speed: number[];
  volts: number[];
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);

/**
 * Ticks per unit for reading a run: the mechanism's own (`mechanism`, so the values come out in the units its gains are
 * in, even when the units changed after the run), else the run's params; NaN when neither is a positive number.
 */
export function runTicksPerUnit(run: Pick<FlyRun, 'params'>, mechanism: number | null | undefined): number {
  if (typeof mechanism === 'number' && mechanism > 0) return mechanism;
  const p = num(run.params?.ticksPerUnit);
  return p > 0 ? p : NaN;
}

/** The rows of one phase (aux1), or null when the table lacks a column it needs or the phase has no rows. */
export function runPhase(run: Pick<FlyRun, 'columns' | 'rows'>, phase: number, tpu: number): PhaseTable | null {
  const c = run.columns;
  if (!c || !(tpu > 0)) return null;
  const it = c.indexOf('tNanos');
  const iv = c.indexOf('velocity');
  const ia = c.indexOf('appliedVolts');
  const ip = c.indexOf('aux1');
  if (it < 0 || iv < 0 || ip < 0) return null;
  const out: PhaseTable = { t: [], speed: [], volts: [] };
  let t0 = NaN;
  for (const r of run.rows) {
    if (num(r[ip]) !== phase) continue;
    const tn = num(r[it]);
    if (!Number.isFinite(tn)) continue;
    if (!Number.isFinite(t0)) t0 = tn;
    out.t.push((tn - t0) / 1e9);
    out.speed.push(Math.abs(num(r[iv])) / tpu);
    out.volts.push(ia >= 0 ? num(r[ia]) : NaN);
  }
  return out.t.length ? out : null;
}

function mean(xs: readonly number[]): number {
  let s = 0;
  let n = 0;
  for (const x of xs) {
    if (Number.isFinite(x)) {
      s += x;
      n++;
    }
  }
  return n ? s / n : NaN;
}

// ------------------------------------------------------------------------------------------------ first-order ID

export type FlyFirstOrderRefusal = FirstOrderRefusal | 'no-samples' | 'below-ks';

export interface FlyFirstOrderOptions {
  /** The mechanism's ticks per unit (1 for ticks); the run's params stand in when it has none. */
  tpu: number | null;
  /** The static friction volts subtracted from the input (default 0). */
  kS?: number;
  /** Samples averaged for K (default 15). */
  tail?: number;
}

export interface FlyFirstOrder extends Omit<FirstOrderResult, 'code'> {
  code: FlyFirstOrderRefusal | null;
  test: string;
  /** Mean applied volts while it drove (absolute). */
  volts: number;
  /** kS subtracted from the volts. */
  kS: number;
  /** The step's input: volts less kS. */
  input: number;
  /** Drive samples read. */
  samples: number;
  /** Rise across the tail K averages, as a fraction of K (NaN when unknown). */
  tailRise: number;
  /** The tail rose no more than STEADY_RISE_MAX: the run reached steady speed. */
  steady: boolean;
}

function flyRefused(base: Partial<FlyFirstOrder>, code: FlyFirstOrderRefusal, reason: string): FlyFirstOrder {
  return {
    test: '',
    volts: NaN,
    kS: 0,
    input: NaN,
    samples: 0,
    tailRise: NaN,
    steady: false,
    K: NaN,
    tau: NaN,
    kV: NaN,
    kA: NaN,
    kP: NaN,
    slope: NaN,
    intercept: NaN,
    logR2: NaN,
    modelR2: NaN,
    window: [],
    ...base,
    ok: false,
    code,
    reason,
  };
}

/** Rise of a line fit over the last `tail` speeds, across the tail's time span, as a fraction of K. */
function tailRise(t: readonly number[], speed: readonly number[], tail: number, K: number): number {
  const n = t.length;
  if (n < Math.max(3, tail) || !(K > 0)) return NaN;
  const ts = t.slice(n - tail);
  const line = fitLine(ts, speed.slice(n - tail));
  if (!line.ok || !Number.isFinite(line.slope)) return NaN;
  return (line.slope * (ts[ts.length - 1] - ts[0])) / K;
}

/**
 * First-order ID of a flywheel from a STEP or MAX_SPEED run.  K comes out in units/s per volt above kS (the speed
 * firstOrder.ts averages, over the input), so kV = 1/K is in V/(units/s) and kA = τ/K in V/(units/s²).
 */
export function flywheelFirstOrder(run: FlyRun, opts: FlyFirstOrderOptions): FlyFirstOrder {
  const kS = Math.max(0, Number.isFinite(opts.kS) ? (opts.kS as number) : 0);
  const tail = Math.max(1, Math.floor(opts.tail ?? 15));
  const tpu = runTicksPerUnit(run, opts.tpu);
  const base = { test: run.test, kS };
  if (!(tpu > 0)) {
    return flyRefused(base, 'no-samples', "Type the encoder ticks per wheel turn first, so the speed can be read in the mechanism's units.");
  }
  const drive = runPhase(run, DRIVE_PHASE, tpu);
  if (!drive || drive.t.length < 3) {
    return flyRefused(base, 'no-samples', 'The run has no spin-up samples. Run it again.');
  }
  const volts = Math.abs(mean(drive.volts));
  const input = volts - kS;
  const more = { ...base, volts, input, samples: drive.t.length };
  if (!Number.isFinite(volts) || !(input > 0)) {
    return flyRefused(
      more,
      'below-ks',
      Number.isFinite(volts)
        ? `The run's ${volts.toFixed(2)} V is not above kS (${kS.toFixed(3)} V), so the wheel had nothing left to gather speed with. Run it again with more volts.`
        : 'The run recorded no applied volts. Run it again.',
    );
  }
  const r = firstOrderId(drive.t, drive.speed, { input, tail });
  if (!r.ok) return flyRefused({ ...more, ...r, ok: false }, r.code ?? 'slope', r.reason ?? 'The fit was refused.');
  const rise = tailRise(drive.t, drive.speed, Math.min(tail, drive.t.length), r.K * input);
  return { ...r, ...more, tailRise: rise, steady: Number.isFinite(rise) && rise <= STEADY_RISE_MAX };
}

/** The kP starting heuristic τ·α²/K (V/(units/s)); NaN without a usable ID or α. */
export function flywheelKp(fo: Pick<FlyFirstOrder, 'ok' | 'tau' | 'K'>, alpha: number): number {
  if (!fo.ok || !(alpha >= KP_ALPHA.min) || !(alpha <= KP_ALPHA.max)) return NaN;
  const kP = firstOrderKp(fo.tau, fo.K, alpha);
  return Number.isFinite(kP) && kP > 0 ? kP : NaN;
}

// ------------------------------------------------------------------------------------------------ coast-down

export type FlyCoastRefusal = 'no-samples' | 'too-few' | 'fit' | 'speeds-up' | 'no-drag';

export interface FlyCoast {
  ok: boolean;
  code: FlyCoastRefusal | null;
  reason: string | null;
  /** d = a·v + b·v²: a in 1/s, b in 1/units (NaN when refused). */
  a: number;
  b: number;
  /** R² of the deceleration fit (low on a coarse hub velocity, where the derivative is mostly steps). */
  r2: number;
  /** R² of the model's spin-down speed against the measured speed over the fitted samples: how well it predicts. */
  speedR2: number;
  /** Coast samples the fit used. */
  n: number;
  /** Coast samples read. */
  samples: number;
  /** Speed when the power was cut, and at the last sample (units/s). */
  cutSpeed: number;
  endSpeed: number;
  /** The model's time (s) from the cut speed to half of it and to a tenth of it, and the turns (units) to a tenth. */
  modelHalfS: number;
  modelTenthS: number;
  modelTenthUnits: number;
  /** The measured times to the same speeds, or null when the run ended before it got that slow. */
  measuredHalfS: number | null;
  measuredTenthS: number | null;
}

/** Speed the coast-down model predicts t seconds after the cut from v0: 1/v grows as (1/v0 + b/a)·e^(a·t) − b/a. */
export function coastSpeed(a: number, b: number, v0: number, t: number): number {
  if (!(v0 > 0) || !(t >= 0)) return t === 0 ? v0 : NaN;
  const u = Math.abs(a) < 1e-12 ? 1 / v0 + b * t : (1 / v0 + b / a) * Math.exp(a * t) - b / a;
  return u > 0 ? 1 / u : NaN;
}

/** First time `speed` falls to `target`, interpolated between samples; null when it never does. */
export function crossingTime(t: readonly number[], speed: readonly number[], target: number): number | null {
  for (let i = 1; i < t.length; i++) {
    const a = speed[i - 1];
    const b = speed[i];
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    if (b <= target && a > target) return t[i - 1] + ((a - target) / (a - b)) * (t[i] - t[i - 1]);
  }
  return null;
}

function coastRefused(base: Partial<FlyCoast>, code: FlyCoastRefusal, reason: string): FlyCoast {
  return {
    a: NaN,
    b: NaN,
    r2: NaN,
    speedR2: NaN,
    n: 0,
    samples: 0,
    cutSpeed: NaN,
    endSpeed: NaN,
    modelHalfS: NaN,
    modelTenthS: NaN,
    modelTenthUnits: NaN,
    measuredHalfS: null,
    measuredTenthS: null,
    ...base,
    ok: false,
    code,
    reason,
  };
}

/** Coast-down of a flywheel from a COAST run: d = a·v + b·v² through the origin, and the spin-down readout. */
export function flywheelCoast(run: FlyRun, opts: { tpu: number | null }): FlyCoast {
  const tpu = runTicksPerUnit(run, opts.tpu);
  if (!(tpu > 0)) {
    return coastRefused({}, 'no-samples', "Type the encoder ticks per wheel turn first, so the speed can be read in the mechanism's units.");
  }
  const coast = runPhase(run, COAST_PHASE, tpu);
  if (!coast || coast.t.length < 3) return coastRefused({}, 'no-samples', 'The run has no coast samples. Run it again.');
  const { t, speed } = coast;
  const cutSpeed = speed[0];
  const endSpeed = speed[speed.length - 1];
  const base = {
    samples: t.length,
    cutSpeed,
    endSpeed,
    measuredHalfS: crossingTime(t, speed, cutSpeed / 2),
    measuredTenthS: crossingTime(t, speed, cutSpeed / 10),
  };
  if (!(cutSpeed > 0)) return coastRefused(base, 'no-samples', 'The wheel was not spinning when the power was cut. Run it again.');
  const fit = coastDownFit(t, speed, { minSpeed: COAST_MIN_SPEED_FRAC * cutSpeed });
  const used = fit.used.filter(Boolean).length;
  if (used < COAST_MIN_SAMPLES) {
    return coastRefused(
      { ...base, n: used },
      'too-few',
      `Only ${plural(used, 'coast sample')} ${used === 1 ? 'was' : 'were'} fast enough to fit; at least ${COAST_MIN_SAMPLES} are needed. Spin it up faster or coast longer.`,
    );
  }
  if (!fit.ok) return coastRefused({ ...base, n: used }, 'fit', fit.reason ?? 'The coast-down fit was refused.');
  const { a, b } = fit;
  const pred = t.map((ti) => coastSpeed(a, b, cutSpeed, ti));
  const more = { ...base, a, b, r2: fit.r2, speedR2: rSquared(speed, pred, fit.used), n: used };
  const modelHalfS = coastTime(a, b, cutSpeed, cutSpeed / 2);
  const modelTenthS = coastTime(a, b, cutSpeed, cutSpeed / 10);
  if (!Number.isFinite(modelTenthS) || !Number.isFinite(modelHalfS)) {
    return coastRefused(more, 'speeds-up', 'The fitted model does not slow the wheel down. Check the encoder, then run it again.');
  }
  // b is the squared (air drag) term.  At or below 0 the wheel slowed at a nearly steady rate (rubbing friction), which
  // a·v + b·v² cannot describe: its times and turns are not a result, whatever the R² says.
  if (!(b > 0)) {
    return coastRefused(
      more,
      'no-drag',
      'The wheel slowed at an almost steady rate, so the fit found no air drag (b, the drag that grows with the square of the speed, came out at or below 0) and its times would not be trustworthy. Spin it up faster (more spin-up volts) and coast longer, then run it again. If it still happens, look for a rubbing part or a tight belt. The speed-up card does not need these values.',
    );
  }
  return {
    ...more,
    ok: true,
    code: null,
    reason: null,
    modelHalfS,
    modelTenthS,
    modelTenthUnits: coastDistance(a, b, cutSpeed, cutSpeed / 10),
  };
}

/**
 * The spin-down distance in words: turns when the turns per unit are known (units rev or deg, or ticks with the encoder
 * ticks per wheel turn), else the mechanism's own units said plainly ("encoder ticks", "inches").
 */
export function coastDistanceText(distance: number, units: string, ticksPerTurn: number | null): string {
  if (!Number.isFinite(distance) || distance < 0) return 'an unknown distance';
  const turnsPerUnit = units === 'rev' ? 1 : units === 'deg' ? 1 / 360 : units === 'ticks' && ticksPerTurn != null && ticksPerTurn > 0 ? 1 / ticksPerTurn : null;
  if (turnsPerUnit != null) {
    const turns = distance * turnsPerUnit;
    const shown = turns < 10 ? Math.round(turns * 10) / 10 : Math.round(turns);
    return `about ${shown.toLocaleString('en-US')} ${shown === 1 ? 'turn' : 'turns'}`;
  }
  const word = units === 'ticks' ? 'encoder ticks' : units === 'in' ? 'inches' : units;
  const shown = distance < 10 ? Math.round(distance * 10) / 10 : Math.round(distance);
  return `about ${shown.toLocaleString('en-US')} ${word}`;
}

// ------------------------------------------------------------------------------------------------ picking runs

/** The finished runs (in the store's order) of one mechanism by test kind, from the cards store (`<mechanism>:<card>` keys). */
export function mechanismRuns<R extends FlyRun>(runs: Readonly<Record<string, R>>, mechanism: string, tests: readonly string[]): { key: string; run: R }[] {
  const prefix = `${mechanism}:`;
  const out: { key: string; run: R }[] = [];
  for (const [key, run] of Object.entries(runs)) {
    if (!key.startsWith(prefix) || !run || !run.ok || !tests.includes(run.test)) continue;
    if (!run.columns || run.rows.length < 3) continue;
    out.push({ key, run });
  }
  return out;
}
