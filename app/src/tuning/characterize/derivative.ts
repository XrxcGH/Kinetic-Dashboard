// Derivatives for FTC data with jittery loop times (MECHANISM-TOOLS-SPEC §4.4.2(b); DRIVE-TUNING-SPEC §3.5 RAMP_FORWARD):
// velocity from timestamped encoder position by a nonuniform difference over at least 50 ms, and acceleration by a
// nonuniform central difference that uses each sample's real dt (FTC loops jitter between 5 and 50 ms). The SysId-style
// uniform difference with one mean dt is kept as the reference the nonuniform one must agree with on uniform-dt data.
// Pure module, tested in node. Times are in seconds and must not decrease.

/** Default minimum window for position-derived velocity, in seconds (spec: at least 50 ms). */
export const MIN_VELOCITY_WINDOW_S = 0.05;

/**
 * Sample indices [j, k] of the difference window around sample i: grown one sample on each side at a time (one side only
 * at the ends of the data) until it spans at least `minWindowS` seconds and holds at least two samples. Returns null when
 * the whole series is shorter than the window.
 */
export function differenceWindow(
  t: ArrayLike<number>,
  i: number,
  minWindowS: number = MIN_VELOCITY_WINDOW_S,
): [number, number] | null {
  const n = t.length;
  if (n < 2 || i < 0 || i >= n) return null;
  let j = i;
  let k = i;
  while (k === j || t[k] - t[j] < minWindowS) {
    if (j > 0 && k < n - 1) {
      j--;
      k++;
    } else if (j > 0) j--;
    else if (k < n - 1) k++;
    else break;
  }
  const span = t[k] - t[j];
  return k > j && span > 0 && span >= minWindowS ? [j, k] : null;
}

/**
 * Velocity from timestamped position: for each sample, (pos[k] − pos[j]) / (t[k] − t[j]) over the `differenceWindow`.
 * Centered in the interior (a central difference on uniform dt), one-sided at the ends. NaN where no window fits.
 */
export function velocityFromPosition(
  t: ArrayLike<number>,
  pos: ArrayLike<number>,
  minWindowS: number = MIN_VELOCITY_WINDOW_S,
): number[] {
  if (t.length !== pos.length) throw new RangeError('velocityFromPosition: t and pos must have the same length');
  const out: number[] = new Array(t.length);
  for (let i = 0; i < t.length; i++) {
    const w = differenceWindow(t, i, minWindowS);
    out[i] = w ? (pos[w[1]] - pos[w[0]]) / (t[w[1]] - t[w[0]]) : NaN;
  }
  return out;
}

/**
 * Derivative of `v` with each sample's real dt. Interior: the three-point nonuniform central difference
 * (h₁²·v[i+1] − h₂²·v[i−1] + (h₂² − h₁²)·v[i]) / (h₁·h₂·(h₁ + h₂)), with h₁ = t[i] − t[i−1] and h₂ = t[i+1] − t[i];
 * exact for quadratics and equal to (v[i+1] − v[i−1]) / 2h on uniform dt. Ends (and samples next to a repeated
 * timestamp): the one-sided difference. NaN where no positive step exists.
 */
export function centralDifference(t: ArrayLike<number>, v: ArrayLike<number>): number[] {
  if (t.length !== v.length) throw new RangeError('centralDifference: t and v must have the same length');
  const n = t.length;
  const out: number[] = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const h1 = i > 0 ? t[i] - t[i - 1] : 0;
    const h2 = i < n - 1 ? t[i + 1] - t[i] : 0;
    if (h1 > 0 && h2 > 0) {
      out[i] = (h1 * h1 * v[i + 1] - h2 * h2 * v[i - 1] + (h2 * h2 - h1 * h1) * v[i]) / (h1 * h2 * (h1 + h2));
    } else if (h2 > 0) out[i] = (v[i + 1] - v[i]) / h2;
    else if (h1 > 0) out[i] = (v[i] - v[i - 1]) / h1;
  }
  return out;
}

/**
 * SysId-style reference derivative: a uniform three-point central difference with one mean dt for the whole series.
 * The first and last samples are NaN (SysId zeroes the last one and then drops zero rows; NaN makes that drop explicit).
 */
export function uniformCentralDifference(t: ArrayLike<number>, v: ArrayLike<number>): number[] {
  if (t.length !== v.length) throw new RangeError('uniformCentralDifference: t and v must have the same length');
  const n = t.length;
  const out: number[] = new Array(n).fill(NaN);
  if (n < 3) return out;
  const dt = (t[n - 1] - t[0]) / (n - 1);
  if (!(dt > 0)) return out;
  for (let i = 1; i < n - 1; i++) out[i] = (v[i + 1] - v[i - 1]) / (2 * dt);
  return out;
}
