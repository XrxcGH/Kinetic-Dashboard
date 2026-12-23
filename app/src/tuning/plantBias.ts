// "Show why" of the Model check (triage K12-11): an offline fit of how
// far each measured gain is off, from the same aligned, gap-free stretches the Model check compares (plant.ts
// alignSeries, linkGaps, segments). It turns "R² fell" into "kV looks about 8% high", and it names a gain only when the
// recording can tell that gain apart from the others.
//
// The fit. While a mechanism moves one way, its model integrates exactly: over any stretch,
//   kA·Δv + kS·sgn(v)·Δt + kV·∫v dt + kG·∫basis dt = ∫V dt,
// with basis 1 (elevator, or an arm without its angle) or cos θ (an arm with its Horizontal mark). The stretches are
// non-overlapping windows of the Model check's prediction step (PREDICT_STEP_S); each end is averaged over the same 50 ms
// window the speed comes from (`characterize/derivative.ts`), so no second derivative is taken. Each window's residual
// volts (∫V minus the model's volts, over the window's length) is fit by least squares on one column per gain:
// sgn(v), mean speed, mean acceleration, and mean gravity basis. Every column is linear in the gain's error, so for the
// true gains the residual is exactly zero, and a gain that is 10% off shows as a 10% coefficient.
//
// Which gains it can name. A column enters only when the data can identify it:
//   kS  needs motion both ways (MIN_DIRECTION_ROWS, MIN_DIRECTION_SHARE); one way, a constant column takes its place,
//       and kS (and an elevator's kG, which is also constant) is never named.
//   kA  needs acceleration well above the acceleration noise (MIN_ACCEL_SNR): the measurement noise (each sample less
//       the cubic through its neighbors, which cancels smooth motion) carried through the speed windows at each end.
//   kG  of an arm needs MIN_ARM_ANGLE_DEG of travel.
//   Any column that moves with the others (variance inflation over MAX_VIF) is not named, with its partner said; a
//   column that makes the fit singular is dropped.
// A gain is named when its correction is at least MIN_NAME_PERCENT of the gain and SIGN_Z standard errors from zero, so
// its sign is clear; one at least MIN_NAME_PERCENT off whose sign is not clear is listed as too noisy to check, so
// ALL_AGREE ("within 5%") stays true. All thresholds are Kinetic design values. No WPILib code is used (WPILib's
// DCMotorBiasEstimator is an online observer; this is an offline least-squares fit). Pure module (no React, no store),
// tested in node.
import { olsFit } from './characterize/fit.ts';
import { MIN_VELOCITY_WINDOW_S, differenceWindow, velocityFromPosition } from './characterize/derivative.ts';
import { noiseFloor, windowAverage } from './characterize/preprocess.ts';
import { MIN_FIT_ROWS } from './characterize/diagnostics.ts';
import { listText } from '../lib/text.ts';
import {
  ACTIVE_FLOOR_MULT,
  MAX_SAMPLE_GAP_S,
  PREDICT_STEP_S,
  mergeGaps,
  plantProblem,
  segments,
  type ModelGainName,
  type ModelVerdict,
  type PlantKind,
  type PlantModel,
  type PlantSeries,
  type TimeGap,
} from './plant.ts';

// ------------------------------------------------------------------------------------------------- constants

/** A gain is named when its correction is at least this share of it, in percent (Kinetic design value). */
export const MIN_NAME_PERCENT = 5;
/** ...and at least this many standard errors from zero, so its sign is clear (Kinetic design value). */
export const SIGN_Z = 3;
/** Windows moving each way, at least, to check kS (Kinetic design value). */
export const MIN_DIRECTION_ROWS = 5;
/** ...and at least this share of the windows each way (Kinetic design value). */
export const MIN_DIRECTION_SHARE = 0.1;
/** The acceleration's spread over its noise, at least, to check kA: noise in the acceleration pulls kA's estimate down
 *  by about 1 / MIN_ACCEL_SNR², under 4% here (Kinetic design value). */
export const MIN_ACCEL_SNR = 5;
/** An arm's travel, at least, to check kG, in degrees (Kinetic design value). */
export const MIN_ARM_ANGLE_DEG = 45;
/** A column whose variance inflation is over this moves with the others: not named (the usual rule of thumb is 10). */
export const MAX_VIF = 10;
/** Variance inflation this large is a singular fit: the column is dropped (Kinetic design value). */
const SINGULAR_VIF = 1e8;
/** A gain whose error is at least this share of the volts the mechanism used changes the verdict: the same tenth that
 *  GOOD_R2 leaves unexplained. A smaller one, such as kS a little off, hardly changes the motion (design value). */
export const MATTERS_SHARE = 0.1;

// ------------------------------------------------------------------------------------------------- types

export type BiasDirection = 'high' | 'low';

/** A gain the data says is off. */
export interface BiasNamed {
  gain: ModelGainName;
  /** How far the model's gain is from the data's, in percent of the data's (positive: the model's is higher). Null when
   *  the model's gain or the data's is not above zero, so a percent would mislead. */
  percent: number | null;
  /** The model's gain is higher (high) or lower (low) than the data says. */
  direction: BiasDirection;
  /** The gain the data suggests, in the gain's own units. */
  suggested: number;
  /** Standard error of the correction. */
  stdErr: number;
  /** The volts this error makes, as a share of the volts the mechanism used (both RMS over the windows fit). */
  voltsShare: number;
}

/** A gain this recording cannot check, why, and what would let it. */
export interface BiasNotIdentifiable {
  gain: ModelGainName;
  /** Plain words. */
  reason: string;
  /** Plain words, for example "Run it in both directions to check kS." */
  howToFix: string;
}

export interface PlantBiasResult {
  /** False when there was too little to fit (every gain is then not identifiable). */
  ok: boolean;
  /** Plain words when not ok. */
  reason: string | null;
  named: BiasNamed[];
  notIdentifiable: BiasNotIdentifiable[];
  /** Gains checked and found within MIN_NAME_PERCENT. */
  agree: ModelGainName[];
  /** Windows fit. */
  rows: number;
}

export interface PlantBiasOptions {
  /** Wi-Fi gaps (linkGaps); stretches with no samples are found here too. */
  gaps?: readonly TimeGap[];
  /** Default MAX_SAMPLE_GAP_S. */
  maxGapS?: number;
  /** Window length (default PREDICT_STEP_S). */
  stepS?: number;
  /** The speed window at each end (default MIN_VELOCITY_WINDOW_S). */
  minWindowS?: number;
  /** Fewest windows to fit (default MIN_FIT_ROWS). */
  minRows?: number;
}

// ------------------------------------------------------------------------------------------------- words

const HOW_TO_FIX: Record<ModelGainName, string> = {
  kS: 'Run it in both directions to check kS.',
  kV: 'Run it at a few different speeds to check kV.',
  kA: 'Add quick starts and stops to check kA.',
  kG: 'Move it both up and down to check kG.',
};
const ARM_FIX = `Swing the arm through at least ${MIN_ARM_ANGLE_DEG} degrees to check kG.`;

// ------------------------------------------------------------------------------------------------- the fit

type ColKey = ModelGainName | 'offset';
interface Column {
  key: ColKey;
  x: number[];
}

/** Similarity at or over this to another gain's column names that gain as the partner, not the constant (design value). */
const PARTNER_CORR = 0.5;

/** The variance inflation of each column (from the inverse of the unit-RMS normal matrix), or null when the columns are
 *  singular; also, per column, the column it moves with most (another gain's when their correlation is at least
 *  PARTNER_CORR, else the constant), for saying why a gain is not named. */
function inflation(cols: readonly Column[]): { vif: number[] | null; partner: number[] } {
  const p = cols.length;
  const n = p ? cols[0].x.length : 0;
  const z = cols.map((c) => {
    const rms = Math.sqrt(c.x.reduce((s, v) => s + v * v, 0) / Math.max(1, n));
    return c.x.map((v) => (rms > 0 ? v / rms : 0));
  });
  const g: number[][] = [];
  for (let r = 0; r < p; r++) {
    g.push(new Array(p).fill(0));
    for (let c = 0; c < p; c++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += z[r][i] * z[c][i];
      g[r][c] = n ? s / n : 0;
    }
  }
  const constant = z.map((c) => c.length > 0 && c.every((v) => v === c[0]));
  const anyConstant = constant.some(Boolean);
  const mean = z.map((c) => c.reduce((s, v) => s + v, 0) / Math.max(1, n));
  // Correlation about the means when a constant is in the fit, else the plain cosine.
  const similar = (a: number, b: number) => {
    if (constant[a] || constant[b]) return Math.abs(constant[a] ? mean[b] : mean[a]);
    if (!anyConstant) return Math.abs(g[a][b]);
    const va = 1 - mean[a] ** 2;
    const vb = 1 - mean[b] ** 2;
    return va > 0 && vb > 0 ? Math.abs(g[a][b] - mean[a] * mean[b]) / Math.sqrt(va * vb) : 0;
  };
  const partner = cols.map((_, j) => {
    let best = -1;
    let score = -1;
    for (let k = 0; k < p; k++) {
      if (k === j || constant[k]) continue;
      const sim = similar(j, k);
      if (sim > score) [best, score] = [k, sim];
    }
    const c = constant.findIndex((x, k) => x && k !== j);
    return c >= 0 && (best < 0 || score < PARTNER_CORR) ? c : best;
  });

  const aug = g.map((row, r) => [...row, ...row.map((_, c) => (c === r ? 1 : 0))]);
  for (let col = 0; col < p; col++) {
    let piv = col;
    for (let r = col + 1; r < p; r++) if (Math.abs(aug[r][col]) > Math.abs(aug[piv][col])) piv = r;
    if (!(Math.abs(aug[piv][col]) > 1 / SINGULAR_VIF)) return { vif: null, partner };
    [aug[col], aug[piv]] = [aug[piv], aug[col]];
    const d = aug[col][col];
    for (let c = 0; c < 2 * p; c++) aug[col][c] /= d;
    for (let r = 0; r < p; r++) {
      if (r === col) continue;
      const f = aug[r][col];
      if (f !== 0) for (let c = 0; c < 2 * p; c++) aug[r][c] -= f * aug[col][c];
    }
  }
  // With a constant column in the fit, the others' inflation is measured about their means (the usual VIF): a speed far
  // from zero is not a problem when a constant takes up the offset.
  const vif = cols.map((_, j) => {
    const raw = aug[j][p + j];
    return constant[j] || !constant.some((k, i) => k && i !== j) ? raw : raw * (1 - mean[j] * mean[j]);
  });
  return { vif: vif.every((v) => Number.isFinite(v) && v < SINGULAR_VIF) ? vif : null, partner };
}

function median(xs: number[]): number {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return NaN;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

function std(xs: readonly number[]): number {
  if (xs.length < 2) return 0;
  const m = xs.reduce((s, v) => s + v, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / (xs.length - 1));
}

function rms(xs: readonly number[]): number {
  return Math.sqrt(xs.reduce((s, v) => s + v * v, 0) / Math.max(1, xs.length));
}

/**
 * Measurement noise residuals of one gap-free stretch, pushed to `out`: each sample less the cubic through its two
 * neighbors on each side (exact for any smooth motion up to a cubic, on uneven sample times), divided by the residual's
 * own noise gain, so the median absolute value times 1.4826 estimates the noise's standard deviation.
 */
function sampleNoise(t: readonly number[], x: readonly number[], out: number[]): void {
  for (let k = 2; k + 2 < t.length; k++) {
    const idx = [k - 2, k - 1, k + 1, k + 2];
    let est = 0;
    let gain = 1;
    for (const i of idx) {
      let l = 1;
      for (const j of idx) if (j !== i) l *= (t[k] - t[j]) / (t[i] - t[j]);
      est += l * x[i];
      gain += l * l;
    }
    const r = (x[k] - est) / Math.sqrt(gain);
    if (Number.isFinite(r)) out.push(Math.abs(r));
  }
}

/** The gains a model has: kG only with gravity. */
export function modelGains(m: PlantModel): ModelGainName[] {
  return m.model === 'simple' ? ['kS', 'kV', 'kA'] : ['kS', 'kV', 'kA', 'kG'];
}

/**
 * Which of a model's gains look off in `series` (the Model check's aligned series of one mechanism), and which the data
 * cannot check (see the header).
 */
export function plantBias(series: PlantSeries, kind: PlantKind, m: PlantModel, opts: PlantBiasOptions = {}): PlantBiasResult {
  const gains = modelGains(m);
  const n = series.t.length;
  const maxGap = opts.maxGapS ?? MAX_SAMPLE_GAP_S;
  const stepS = opts.stepS ?? PREDICT_STEP_S;
  const minWin = opts.minWindowS ?? MIN_VELOCITY_WINDOW_S;
  const minRows = opts.minRows ?? MIN_FIT_ROWS;
  const notId = new Map<ModelGainName, BiasNotIdentifiable>();
  const mark = (gain: ModelGainName, reason: string, howToFix: string = HOW_TO_FIX[gain]) => {
    if (gains.includes(gain) && !notId.has(gain)) notId.set(gain, { gain, reason, howToFix });
  };
  const refuse = (reason: string, fix: string): PlantBiasResult => ({
    ok: false,
    reason,
    named: [],
    notIdentifiable: gains.map((gain) => ({ gain, reason, howToFix: fix })),
    agree: [],
    rows: 0,
  });
  if (plantProblem(m)) return refuse('The model cannot be replayed, so its gains cannot be checked.', 'Run Measure automatically on the Mechanisms page.');
  if (n < 3) return refuse('This recording has too few samples of the mechanism.', 'Record a longer run that moves the mechanism.');

  // The same gap-free stretches as the Model check.
  const t = series.t;
  const linkG = mergeGaps(
    (opts.gaps ?? [])
      .filter((g) => g.end > t[0] && g.start < t[n - 1])
      .map((g) => ({ ...g, start: Math.max(g.start, t[0]), end: Math.min(g.end, t[n - 1]) })),
  );
  const segs = segments(t, linkG, maxGap);

  // Gravity basis: cos θ for an arm with its angle; 1 for an elevator or an arm without it.
  const h = m.horizontal;
  const u = m.unitsPerRadian;
  const hasAngle = kind === 'position' && m.model === 'arm' && typeof h === 'number' && Number.isFinite(h) && typeof u === 'number' && u > 0;
  const basis = (p: number) => (hasAngle ? Math.cos((p - (h as number)) / (u as number)) : 1);

  // Per segment: speed per sample, and window averages of time, speed, ∫V, ∫v, and ∫basis.
  interface Seg {
    a: number;
    speed: number[];
    tbar: number[];
    vbar: number[];
    FV: number[];
    FP: number[];
    FB: number[];
  }
  const parts: Seg[] = [];
  const allSpeed: number[] = [];
  const noiseRes: number[] = [];
  const spans: number[] = [];
  const counts: number[] = [];
  for (const [a, b] of segs) {
    if (b - a < 2) continue;
    const ts = t.slice(a, b + 1);
    const ys = series.measured.slice(a, b + 1);
    const vs = series.volts.slice(a, b + 1);
    const speed = kind === 'velocity' ? ys : velocityFromPosition(ts, ys, minWin);
    const cumV: number[] = [0];
    const cumP: number[] = [kind === 'position' ? ys[0] : 0];
    const cumB: number[] = [0];
    for (let k = 1; k < ts.length; k++) {
      const dt = ts[k] - ts[k - 1];
      cumV.push(cumV[k - 1] + vs[k - 1] * dt);
      cumP.push(kind === 'position' ? ys[k] : cumP[k - 1] + ((ys[k] + ys[k - 1]) / 2) * dt);
      const bk = kind === 'position' ? basis(ys[k]) : 1;
      const bk1 = kind === 'position' ? basis(ys[k - 1]) : 1;
      cumB.push(cumB[k - 1] + ((bk + bk1) / 2) * dt);
    }
    parts.push({
      a,
      speed,
      tbar: windowAverage(ts, ts, minWin),
      vbar: kind === 'velocity' ? windowAverage(ts, ys, minWin) : speed,
      FV: windowAverage(ts, cumV, minWin),
      FP: windowAverage(ts, cumP, minWin),
      FB: windowAverage(ts, cumB, minWin),
    });
    for (const v of speed) if (Number.isFinite(v)) allSpeed.push(v);
    sampleNoise(ts, ys, noiseRes);
    for (let k = 0; k < ts.length; k += 5) {
      const w = differenceWindow(ts, k, minWin);
      if (w) {
        spans.push(ts[w[1]] - ts[w[0]]);
        counts.push(w[1] - w[0] + 1);
      }
    }
  }
  const measNoise = 1.4826 * median(noiseRes);
  const floor = noiseFloor(allSpeed);
  const moving = Number.isFinite(floor) ? ACTIVE_FLOOR_MULT * floor : 0;

  // Non-overlapping windows, moving one way from the first sample of the start's speed window to the last of the end's.
  const y: number[] = [];
  const used: number[] = [];
  const cS: number[] = [];
  const cV: number[] = [];
  const cA: number[] = [];
  const cB: number[] = [];
  const lengths: number[] = [];
  let minAngle = Infinity;
  let maxAngle = -Infinity;
  for (const s of parts) {
    const ts = t.slice(s.a, s.a + s.speed.length);
    const len = ts.length;
    let i = 0;
    while (i < len) {
      const wi = differenceWindow(ts, i, minWin);
      let j = i + 1;
      while (j < len && ts[j] - ts[i] < stepS) j++;
      if (!wi || j >= len) break;
      const wj = differenceWindow(ts, j, minWin);
      const d = s.tbar[j] - s.tbar[i];
      let ok = !!wj && d > 0 && [s.vbar[i], s.vbar[j], s.FV[i], s.FV[j], s.FP[i], s.FP[j], s.FB[i], s.FB[j]].every(Number.isFinite);
      const sgn = Math.sign(s.speed[i]);
      if (ok) {
        for (let k = wi[0]; k <= wj![1]; k++) {
          const v = s.speed[k];
          if (!Number.isFinite(v) || Math.abs(v) <= moving || Math.sign(v) !== sgn) {
            ok = false;
            break;
          }
        }
      }
      if (!ok) {
        i++;
        continue;
      }
      const mv = (s.FP[j] - s.FP[i]) / d;
      const ma = (s.vbar[j] - s.vbar[i]) / d;
      const mb = (s.FB[j] - s.FB[i]) / d;
      const mV = (s.FV[j] - s.FV[i]) / d;
      y.push(mV - (m.kS * sgn + m.kV * mv + m.kA * ma + m.kG * mb * (m.model === 'simple' ? 0 : 1)));
      used.push(mV);
      cS.push(sgn);
      cV.push(mv);
      cA.push(ma);
      cB.push(mb);
      lengths.push(d);
      if (hasAngle) {
        for (let k = wi[0]; k <= wj![1]; k++) {
          const ang = ((series.measured[s.a + k] - (h as number)) / (u as number)) * (180 / Math.PI);
          if (ang < minAngle) minAngle = ang;
          if (ang > maxAngle) maxAngle = ang;
        }
      }
      i = j;
    }
  }
  const rows = y.length;
  if (rows < minRows) {
    return refuse(
      `Too little steady motion to check the gains: ${rows.toLocaleString('en-US')} of the ${minRows} moving stretches the check needs.`,
      'Record a longer run that moves the mechanism.',
    );
  }

  // Identifiability before the fit.
  const up = cS.filter((x) => x > 0).length;
  const down = rows - up;
  const both = Math.min(up, down) >= Math.max(MIN_DIRECTION_ROWS, MIN_DIRECTION_SHARE * rows);
  const oneWay = 'It moved only one way in this recording.';
  if (!both) mark('kS', `${oneWay} kS needs motion both ways.`);

  // Acceleration noise: the measurement noise (sampleNoise) carried through the speed windows at each end of a window.
  const span = median(spans);
  const perWindow = median(counts);
  const sigmaEnd = kind === 'position' ? (Math.SQRT2 * measNoise) / span : measNoise / Math.sqrt(Math.max(1, perWindow));
  const noiseA = (Math.SQRT2 * sigmaEnd) / median(lengths);
  const spreadA = std(cA);
  if (!(spreadA > 0) || !(Number.isFinite(noiseA) ? spreadA >= MIN_ACCEL_SNR * noiseA : true)) {
    mark('kA', 'The speed changed too little, compared with its noise, to measure kA.');
  }

  // Columns: one per gain, and a constant in kS's place when it moved one way.
  const cols: Column[] = [];
  if (both) cols.push({ key: 'kS', x: cS });
  else cols.push({ key: 'offset', x: cS.map(() => 1) });
  cols.push({ key: 'kV', x: cV });
  cols.push({ key: 'kA', x: cA });
  if (m.model !== 'simple') {
    if (hasAngle) {
      const range = maxAngle - minAngle;
      if (!(range >= MIN_ARM_ANGLE_DEG)) mark('kG', `The arm turned through only ${Math.max(0, range).toFixed(0)} degrees.`, ARM_FIX);
      cols.push({ key: 'kG', x: cB });
    } else if (both) cols.push({ key: 'kG', x: cB });
    else mark('kG', `${oneWay} kG needs motion both ways to tell it from kS.`);
  }

  const label = (k: ColKey) => (k === 'offset' ? (m.model === 'simple' || hasAngle ? 'kS' : 'kS and kG') : k);
  const together = (gain: ModelGainName, partner: ColKey) =>
    `${gain} changed together with ${label(partner)} in this recording, so the data can't tell them apart.`;

  // Drop columns that make the fit singular: first those already not named, then the one that leaves the best fit.
  let inf = inflation(cols);
  while (!inf.vif && cols.length > 1) {
    const candidates = cols.map((c, j) => ({ c, j })).filter(({ c }) => c.key !== 'offset');
    const known = candidates.filter(({ c }) => notId.has(c.key as ModelGainName));
    let best = -1;
    let bestMax = Infinity;
    for (const { j } of known.length ? known : candidates) {
      const rest = inflation(cols.filter((_, k) => k !== j));
      const worst = rest.vif ? Math.max(...rest.vif) : Infinity;
      if (best < 0 || worst < bestMax) [best, bestMax] = [j, worst];
    }
    if (best < 0) break;
    const gone = cols[best].key as ModelGainName;
    const partner = cols[inf.partner[best]]?.key ?? 'offset';
    mark(gone, together(gone, partner));
    cols.splice(best, 1);
    inf = inflation(cols);
  }
  if (!inf.vif) return refuse('The data cannot tell the gains apart.', 'Run it at a few different speeds, in both directions.');
  // Columns that move with the others: not named, with the partner they move with.
  cols.forEach((c, j) => {
    if (c.key === 'offset' || inf.vif![j] <= MAX_VIF) return;
    const partner = cols[inf.partner[j]]?.key ?? 'offset';
    mark(c.key, together(c.key, partner));
  });

  const fit = olsFit(
    cols.map((c) => c.x),
    y,
    { intercept: false, minEigenRatio: 1 / SINGULAR_VIF },
  );
  if (!fit.ok) return refuse('The data cannot tell the gains apart.', 'Run it at a few different speeds, in both directions.');

  const named: BiasNamed[] = [];
  const agree: ModelGainName[] = [];
  cols.forEach((c, j) => {
    if (c.key === 'offset' || notId.has(c.key)) return;
    const k = m[c.key];
    const delta = fit.coef[j];
    const se = fit.stdErr[j];
    const suggested = k + delta;
    const scale = Math.max(Math.abs(k), Math.abs(suggested));
    const rel = scale > 0 ? (100 * Math.abs(delta)) / scale : 0;
    const clear = Number.isFinite(se) ? Math.abs(delta) >= SIGN_Z * se : false;
    if (rel >= MIN_NAME_PERCENT && clear) {
      const percent = k > 0 && suggested > 0 ? (100 * (k - suggested)) / suggested : null;
      const voltsShare = (Math.abs(delta) * rms(c.x)) / rms(used);
      named.push({ gain: c.key, percent, direction: delta < 0 ? 'high' : 'low', suggested, stdErr: se, voltsShare });
    } else if (rel >= MIN_NAME_PERCENT) {
      // Off by more than MIN_NAME_PERCENT, but its sign is not clear: not "within" it (ALL_AGREE), so not checked.
      mark(c.key, `The recording is too noisy to tell whether ${c.key} is off.`, `Record a longer run to check ${c.key}.`);
    } else agree.push(c.key);
  });
  const order = (g: ModelGainName) => gains.indexOf(g);
  return {
    ok: true,
    reason: null,
    named: named.sort((a, b) => order(a.gain) - order(b.gain)),
    notIdentifiable: Array.from(notId.values()).sort((a, b) => order(a.gain) - order(b.gain)),
    agree: agree.sort((a, b) => order(a) - order(b)),
    rows,
  };
}

/** One named gain in words: "kV looks about 8% high", or without a percent, "kS looks low: the data suggests 0.21". */
export function biasLine(b: BiasNamed): string {
  if (b.percent != null && Number.isFinite(b.percent)) return `${b.gain} looks about ${Math.round(Math.abs(b.percent))}% ${b.direction}.`;
  const s = Number.isFinite(b.suggested) ? String(Number(b.suggested.toPrecision(2))) : 'another value';
  return `${b.gain} looks ${b.direction}: the data suggests about ${s}.`;
}

/**
 * The Model check's verdict with what "Show why" found. R² alone stays high when a steady voltage such as kG is far off,
 * so a good R² with a gain off by MATTERS_SHARE or more is a warning that names the gain. A smaller error is said, and
 * the model still matches.
 */
export function verdictWithGains(v: ModelVerdict, bias: PlantBiasResult): ModelVerdict {
  if (v.level !== 'ok') return v;
  if (!bias.ok) return { ...v, detail: `${v.detail} ${bias.reason}` };
  if (!bias.named.length) return v;
  const big = bias.named.filter((b) => b.voltsShare >= MATTERS_SHARE);
  const lines = (list: readonly BiasNamed[]) => list.map(biasLine).join(' ');
  if (!big.length) return { ...v, detail: `${v.detail} ${lines(bias.named)} That changes the motion only a little.` };
  return {
    ...v,
    level: 'warn',
    title: `${listText(big.map((b) => b.gain))} look${big.length === 1 ? 's' : ''} off`,
    detail: `${lines(big)} The speeds still line up, but the volts do not. If the mechanism moved freely, run Measure automatically again.`,
  };
}

/** The words when no gain is named: the data can't tell (with fixes to follow), or every checked gain agrees. */
export const CANT_TELL = "The data can't tell which gain is off.";
export const ALL_AGREE = `Each gain the data can check is within ${MIN_NAME_PERCENT}% of what the recording shows.`;
/** No gain is named, every gain could be checked, and the model still does not match. */
export const NOTHING_STANDS_OUT =
  'No single gain stands out. Something the model leaves out, such as a hard stop, a game piece, or a hand on the mechanism, may explain the mismatch.';
