// Shared least-squares fitter for characterization (MECHANISM-TOOLS-SPEC §4.4.3, used by DRIVE-TUNING-SPEC §3.5 and §3.6):
// ordinary least squares with or without an intercept, on centered and scaled columns with compensated (Kahan-Babuska)
// sums, then unscaled. Reports R², adjusted R², RMSE, residuals, 3-sigma residual flags, standard errors, an eigenvalue
// data-sufficiency check, and honors an exclusion mask (box-select exclude and include). No mechanism or drive code here:
// callers build the columns. Pure module (no React, no store), tested in node.

/** Compensated running sum (Neumaier's improvement of Kahan summation): exact for sums like 1 + 1e100 + 1 − 1e100. */
export class KahanSum {
  #sum = 0;
  #c = 0;

  add(x: number): void {
    const t = this.#sum + x;
    if (Math.abs(this.#sum) >= Math.abs(x)) this.#c += this.#sum - t + x;
    else this.#c += x - t + this.#sum;
    this.#sum = t;
  }

  get value(): number {
    return this.#sum + this.#c;
  }
}

/** Compensated sum of `values` (Neumaier's Kahan variant). */
export function kahanSum(values: ArrayLike<number>): number {
  const s = new KahanSum();
  for (let i = 0; i < values.length; i++) s.add(values[i]);
  return s.value;
}

/** R² = 1 − SSres / SStot of predictions against observations over the rows where `use` is true (all rows when omitted)
 *  and both values are finite. NaN with fewer than two rows or when the observations do not vary. */
export function rSquared(y: ArrayLike<number>, yhat: ArrayLike<number>, use?: ArrayLike<boolean>): number {
  const rows: number[] = [];
  for (let i = 0; i < y.length; i++) {
    if (use && !use[i]) continue;
    if (Number.isFinite(y[i]) && Number.isFinite(yhat[i])) rows.push(i);
  }
  if (rows.length < 2) return NaN;
  const sy = new KahanSum();
  for (const i of rows) sy.add(y[i]);
  const mean = sy.value / rows.length;
  const res = new KahanSum();
  const tot = new KahanSum();
  for (const i of rows) {
    res.add((y[i] - yhat[i]) ** 2);
    tot.add((y[i] - mean) ** 2);
  }
  return tot.value > 0 ? 1 - res.value / tot.value : NaN;
}

/** Eigenvalues of a small symmetric matrix (cyclic Jacobi rotations), ascending. The input is not changed. */
export function symmetricEigenvalues(m: ReadonlyArray<ReadonlyArray<number>>): number[] {
  const n = m.length;
  const a = m.map((r) => r.slice());
  let frob = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) frob += a[i][j] * a[i][j];
  for (let sweep = 0; sweep < 64; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] * a[i][j];
    if (off <= 1e-30 * (frob || 1)) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p][q];
        if (apq === 0) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * apq);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
      }
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(a[i][i]);
  return out.sort((x, y) => x - y);
}

export interface FitOptions {
  /** Fit an intercept (default true). Without one the columns are scaled but not centered. */
  intercept?: boolean;
  /** Rows the user excluded (true = left out of the fit). Residuals are still reported for them. */
  exclude?: ArrayLike<boolean>;
  /** Smallest accepted ratio of the smallest to the largest eigenvalue of the scaled normal matrix (default 1e-6). */
  minEigenRatio?: number;
  /** Residual flag threshold in standard deviations (default 3). */
  outlierSigma?: number;
}

export type FitRefusal = 'too-few' | 'insufficient' | 'singular';

export interface FitEigen {
  /** Eigenvalues of the scaled normal matrix (centered when fitting an intercept), ascending (empty for an
   *  intercept-only fit). */
  values: number[];
  /** Smallest / largest eigenvalue (1 for an intercept-only fit, 0 when every column is constant). */
  ratio: number;
  /** True when the data separates every term (ratio at least `minEigenRatio`). */
  sufficient: boolean;
}

export interface FitResult {
  ok: boolean;
  code: FitRefusal | null;
  /** Plain-language reason when `ok` is false, else null. */
  reason: string | null;
  /** One coefficient per column, in the columns' own units (NaN when `ok` is false). */
  coef: number[];
  /** Intercept in y units (0 without an intercept, NaN when `ok` is false). */
  intercept: number;
  /** Standard error of each coefficient (NaN when there are no spare degrees of freedom). */
  stdErr: number[];
  /** Rows used: not excluded and every value finite. */
  n: number;
  /** Fitted parameters, the intercept included. */
  params: number;
  /** Centered R² over the used rows (also for fits without an intercept, so it is never inflated); NaN when y is flat. */
  r2: number;
  adjR2: number;
  /** Root mean square of the used residuals. */
  rmse: number;
  /** Residual standard deviation, sqrt(SSres / (n − params)); NaN when n equals params. */
  sigma: number;
  /** y − prediction for every row with finite values (excluded rows too); NaN for rows with a non-finite value. */
  residuals: number[];
  /** Used rows whose residual is beyond `outlierSigma` × sigma. */
  outliers: boolean[];
  used: boolean[];
  eigen: FitEigen;
}

function refuse(base: Omit<FitResult, 'ok' | 'code' | 'reason'>, code: FitRefusal, reason: string): FitResult {
  return { ...base, ok: false, code, reason };
}

/**
 * Ordinary least squares of `y` on `columns` (each column one regressor, all the same length as `y`).
 * Columns and y are centered on their means (when fitting an intercept) and scaled by their largest absolute deviation,
 * the normal equations are built with compensated sums and solved with partial pivoting, and the result is unscaled.
 */
export function olsFit(columns: ReadonlyArray<ArrayLike<number>>, y: ArrayLike<number>, opts: FitOptions = {}): FitResult {
  const intercept = opts.intercept ?? true;
  const minEigenRatio = opts.minEigenRatio ?? 1e-6;
  const outlierSigma = opts.outlierSigma ?? 3;
  const p = columns.length;
  const n = y.length;
  if (p === 0 && !intercept) throw new RangeError('olsFit needs at least one column or an intercept');
  for (const col of columns) if (col.length !== n) throw new RangeError('olsFit columns and y must have the same length');
  if (opts.exclude && opts.exclude.length !== n) throw new RangeError('olsFit exclude must have the same length as y');
  const k = p + (intercept ? 1 : 0);

  const finite: boolean[] = new Array(n);
  const used: boolean[] = new Array(n);
  let m = 0;
  for (let i = 0; i < n; i++) {
    let ok = Number.isFinite(y[i]);
    for (let j = 0; ok && j < p; j++) ok = Number.isFinite(columns[j][i]);
    finite[i] = ok;
    used[i] = ok && !(opts.exclude && opts.exclude[i]);
    if (used[i]) m++;
  }

  const nanCoef = new Array<number>(p).fill(NaN);
  const base: Omit<FitResult, 'ok' | 'code' | 'reason'> = {
    coef: nanCoef,
    intercept: NaN,
    stdErr: nanCoef.slice(),
    n: m,
    params: k,
    r2: NaN,
    adjR2: NaN,
    rmse: NaN,
    sigma: NaN,
    residuals: new Array<number>(n).fill(NaN),
    outliers: new Array<boolean>(n).fill(false),
    used,
    eigen: { values: [], ratio: NaN, sufficient: false },
  };
  if (m < k || m === 0) {
    return refuse(base, 'too-few', `Not enough points to fit: ${m} used, at least ${Math.max(k, 1)} needed.`);
  }

  // Centers and scales.
  const mx: number[] = new Array(p).fill(0);
  const sx: number[] = new Array(p).fill(1);
  let my = 0;
  if (intercept) {
    for (let j = 0; j < p; j++) {
      const s = new KahanSum();
      for (let i = 0; i < n; i++) if (used[i]) s.add(columns[j][i]);
      mx[j] = s.value / m;
    }
    const s = new KahanSum();
    for (let i = 0; i < n; i++) if (used[i]) s.add(y[i]);
    my = s.value / m;
  }
  for (let j = 0; j < p; j++) {
    let big = 0;
    for (let i = 0; i < n; i++) if (used[i]) big = Math.max(big, Math.abs(columns[j][i] - mx[j]));
    sx[j] = big > 0 ? big : 1;
  }
  let sy = 0;
  for (let i = 0; i < n; i++) if (used[i]) sy = Math.max(sy, Math.abs(y[i] - my));
  if (!(sy > 0)) sy = 1;

  // Scaled normal matrix A = Z'Z / m and right side b = Z'w / m.
  const A: number[][] = [];
  const b: number[] = [];
  for (let r = 0; r < p; r++) {
    A.push(new Array(p).fill(0));
    for (let c = r; c < p; c++) {
      const s = new KahanSum();
      for (let i = 0; i < n; i++) {
        if (used[i]) s.add(((columns[r][i] - mx[r]) / sx[r]) * ((columns[c][i] - mx[c]) / sx[c]));
      }
      A[r][c] = s.value / m;
    }
    const s = new KahanSum();
    for (let i = 0; i < n; i++) if (used[i]) s.add(((columns[r][i] - mx[r]) / sx[r]) * ((y[i] - my) / sy));
    b.push(s.value / m);
  }
  for (let r = 0; r < p; r++) for (let c = 0; c < r; c++) A[r][c] = A[c][r];

  const values = p > 0 ? symmetricEigenvalues(A) : [];
  const largest = values.length ? values[values.length - 1] : 0;
  const ratio = p === 0 ? 1 : largest > 0 ? Math.max(0, values[0]) / largest : 0;
  const eigen: FitEigen = { values, ratio, sufficient: ratio >= minEigenRatio };
  base.eigen = eigen;
  if (!eigen.sufficient) {
    return refuse(
      base,
      'insufficient',
      'The data cannot tell the terms apart. Run more of the test, use a wider range, or include both directions.',
    );
  }

  // Gauss-Jordan with partial pivoting on [A | b | I]: gives the scaled coefficients and A⁻¹ for the standard errors.
  const aug: number[][] = A.map((row, r) => [...row, b[r], ...row.map((_, c) => (c === r ? 1 : 0))]);
  for (let col = 0; col < p; col++) {
    let piv = col;
    for (let r = col + 1; r < p; r++) if (Math.abs(aug[r][col]) > Math.abs(aug[piv][col])) piv = r;
    if (!(Math.abs(aug[piv][col]) > 1e-14)) {
      return refuse(base, 'singular', 'The fit could not be solved. Run more of the test or use a wider range.');
    }
    [aug[col], aug[piv]] = [aug[piv], aug[col]];
    const d = aug[col][col];
    for (let c = 0; c < aug[col].length; c++) aug[col][c] /= d;
    for (let r = 0; r < p; r++) {
      if (r === col) continue;
      const f = aug[r][col];
      if (f === 0) continue;
      for (let c = 0; c < aug[r].length; c++) aug[r][c] -= f * aug[col][c];
    }
  }
  const beta = aug.map((row) => row[p]);
  const coef = beta.map((bj, j) => (sy * bj) / sx[j]);
  let icpt = 0;
  if (intercept) {
    const s = new KahanSum();
    s.add(my);
    for (let j = 0; j < p; j++) s.add(-coef[j] * mx[j]);
    icpt = s.value;
  }

  // Residuals (computed from centered values for accuracy), R², RMSE, sigma, flags, standard errors.
  const residuals = new Array<number>(n).fill(NaN);
  const ssRes = new KahanSum();
  const yUsed = new KahanSum();
  for (let i = 0; i < n; i++) {
    if (!finite[i]) continue;
    const s = new KahanSum();
    s.add(y[i] - my);
    for (let j = 0; j < p; j++) s.add(-coef[j] * (columns[j][i] - mx[j]));
    residuals[i] = s.value;
    if (used[i]) {
      ssRes.add(residuals[i] * residuals[i]);
      yUsed.add(y[i]);
    }
  }
  const yMean = yUsed.value / m;
  const ssTot = new KahanSum();
  for (let i = 0; i < n; i++) if (used[i]) ssTot.add((y[i] - yMean) ** 2);
  const r2 = ssTot.value > 0 ? 1 - ssRes.value / ssTot.value : NaN;
  const dof = m - k;
  const adjR2 = dof > 0 && m > 1 ? 1 - ((1 - r2) * (m - 1)) / dof : NaN;
  const rmse = Math.sqrt(ssRes.value / m);
  const sigma = dof > 0 ? Math.sqrt(ssRes.value / dof) : NaN;
  const outliers = residuals.map((r, i) => used[i] && sigma > 0 && Math.abs(r) > outlierSigma * sigma);
  const stdErr = coef.map((_, j) => {
    const inv = aug[j][p + 1 + j];
    return Number.isFinite(sigma) && inv >= 0 ? Math.sqrt((sigma * sigma * inv) / m) / sx[j] : NaN;
  });

  return {
    ok: true,
    code: null,
    reason: null,
    coef,
    intercept: icpt,
    stdErr,
    n: m,
    params: k,
    r2,
    adjR2,
    rmse,
    sigma,
    residuals,
    outliers,
    used,
    eigen,
  };
}

export interface LineFit extends FitResult {
  slope: number;
}

/** y = intercept + slope·x, by `olsFit` with an intercept (Road Runner's kS and kV ramp fit). */
export function fitLine(x: ArrayLike<number>, y: ArrayLike<number>, opts: Omit<FitOptions, 'intercept'> = {}): LineFit {
  const r = olsFit([x], y, { ...opts, intercept: true });
  return { ...r, slope: r.coef[0] };
}

/** y = slope·x through the origin, by `olsFit` without an intercept (slope = Σxy / Σx² with compensated sums). */
export function fitThroughOrigin(
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  opts: Omit<FitOptions, 'intercept'> = {},
): LineFit {
  const r = olsFit([x], y, { ...opts, intercept: false });
  return { ...r, slope: r.coef[0] };
}

/** A plot-space rectangle; corners may be given in any order. */
export interface SelectBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** True for each point inside `box` (edges included). Non-finite points are never inside. */
export function pointsInBox(x: ArrayLike<number>, y: ArrayLike<number>, box: SelectBox): boolean[] {
  const xl = Math.min(box.x0, box.x1);
  const xh = Math.max(box.x0, box.x1);
  const yl = Math.min(box.y0, box.y1);
  const yh = Math.max(box.y0, box.y1);
  const out: boolean[] = new Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i] >= xl && x[i] <= xh && y[i] >= yl && y[i] <= yh;
  return out;
}

/** New exclusion mask after a box select: 'exclude' (key E) marks the points inside as excluded, 'include' (key I)
 *  brings them back. Points outside the box keep their state. `exclude` may be undefined (nothing excluded yet). */
export function updateExclusion(
  exclude: ArrayLike<boolean> | undefined,
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  box: SelectBox,
  mode: 'exclude' | 'include',
): boolean[] {
  const inside = pointsInBox(x, y, box);
  const out: boolean[] = new Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = inside[i] ? mode === 'exclude' : !!(exclude && exclude[i]);
  return out;
}
