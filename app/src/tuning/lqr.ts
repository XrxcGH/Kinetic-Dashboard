// Suggested kP and kD from a mechanism's measured kV and kA: a discrete LQR, set up as WPILib's
// LinearQuadraticRegulator is (exact zero-order hold plant, Bryson's rule costs, the same latency compensation).
// Units follow the inputs: with u the mechanism's unit, kV is V/(u/s) and kA is V/(u/s^2); a speed loop's kP is
// V/(u/s), and a position loop's kP is V/u and kD is V/(u/s).  These are starting points, not measured values.
// No imports: node tests load it.

export interface LqrInput {
  kV: number;
  kA: number;
  /** The error that is acceptable: in u/s for a speed loop, in u for a position loop. */
  maxError: number;
  /** The volts to spend on that error. */
  maxVolts: number;
  /** The control loop's period, in seconds. */
  periodS: number;
  /** How old the measurement is when the loop acts on it, in seconds (default 0). */
  delayS?: number;
}

export type LqrResult<G> = ({ ok: true } & G) | { ok: false; reason: string };

type Mat = [number, number, number, number]; // 2x2, by rows

const NAMES: Record<string, string> = {
  kV: 'kV', kA: 'kA', maxError: 'The allowed error', maxVelocityError: 'The allowed speed error',
  maxVolts: 'The maximum voltage', periodS: 'The loop period',
};
const NO_ANSWER = 'These values are too far apart to give a gain. Check their units.';

function refusal(values: object): string | null {
  const v = values as Record<string, number | undefined>;
  for (const key of Object.keys(NAMES)) {
    if (key in v && !(Number.isFinite(v[key]) && (v[key] as number) > 0)) return `${NAMES[key]} must be a number above zero.`;
  }
  const d = v.delayS ?? 0;
  return Number.isFinite(d) && d >= 0 ? null : 'The measurement delay must be zero or a number above zero.';
}

/** kP of a speed loop (the scalar Riccati equation has a closed form). */
export function velocityGains(i: LqrInput): LqrResult<{ kP: number }> {
  const why = refusal(i);
  if (why) return { ok: false, reason: why };
  const x = (-i.kV / i.kA) * i.periodS;
  const a = Math.exp(x);
  const b = -Math.expm1(x) / i.kV;
  const q = (i.maxVolts / i.maxError) ** 2; // the costs divided by the volts cost, so that one is 1
  // b^2 s^2 + c s - q = 0; the positive root, written so that it does not cancel.
  const c = 1 - a * a - q * b * b;
  const root = Math.sqrt(c * c + 4 * b * b * q);
  const s = c > 0 ? (2 * q) / (c + root) : (root - c) / (2 * b * b);
  let kP = (b * s * a) / (1 + b * b * s);
  kP *= (a - b * kP) ** ((i.delayS ?? 0) / i.periodS);
  return Number.isFinite(kP) && kP > 0 ? { ok: true, kP } : { ok: false, reason: NO_ANSWER };
}

const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
];
const add = (m: Mat, n: Mat): Mat => [m[0] + n[0], m[1] + n[1], m[2] + n[2], m[3] + n[3]];
const flip = (m: Mat): Mat => [m[0], m[2], m[1], m[3]];
const inv = (m: Mat): Mat => {
  const det = m[0] * m[3] - m[1] * m[2];
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det];
};

/** The stabilizing solution of the discrete Riccati equation, by the structure-preserving doubling algorithm. */
function riccati(a: Mat, g: Mat, h: Mat): Mat | null {
  for (let n = 0; n < 60; n++) {
    const w = inv(add([1, 0, 0, 1], mul(g, h)));
    const next = add(h, mul(mul(flip(a), h), mul(w, a)));
    g = add(g, mul(mul(a, w), mul(g, flip(a))));
    a = mul(a, mul(w, a));
    if (!next.every(Number.isFinite)) return null;
    if (next.every((v, k) => Math.abs(v - h[k]) <= 1e-12 * Math.abs(v))) return next;
    h = next;
  }
  return null;
}

/** m to a real power p, from its eigenvalues; null when a negative real eigenvalue leaves no real answer. */
function power(m: Mat, p: number): Mat | null {
  const half = (m[0] + m[3]) / 2;
  const det = m[0] * m[3] - m[1] * m[2];
  const disc = half * half - det;
  let r1: number; // m^p = r1 m + r0 I
  let r0: number;
  if (disc < 0) {
    const rho = Math.sqrt(det);
    const th = Math.atan2(Math.sqrt(-disc), half);
    r1 = (rho ** (p - 1) * Math.sin(p * th)) / Math.sin(th);
    r0 = (rho ** p * Math.sin((1 - p) * th)) / Math.sin(th);
  } else {
    const l1 = half + Math.sqrt(disc);
    const l2 = half - Math.sqrt(disc);
    if (!(l2 > 0) && !Number.isInteger(p)) return null;
    r1 = l1 - l2 > 1e-9 * l1 ? (l1 ** p - l2 ** p) / (l1 - l2) : p * half ** (p - 1);
    r0 = (l1 ** p + l2 ** p - r1 * (l1 + l2)) / 2;
  }
  return [r1 * m[0] + r0, r1 * m[1], r1 * m[2], r1 * m[3] + r0];
}

/** kP and kD of a position loop.  Gravity and friction belong to the feedforward, not to these. */
export function positionGains(i: LqrInput & { maxVelocityError: number }): LqrResult<{ kP: number; kD: number }> {
  const why = refusal(i);
  if (why) return { ok: false, reason: why };
  const T = i.periodS;
  const rate = i.kV / i.kA;
  const x = -rate * T;
  const e = Math.exp(x);
  const k = -Math.expm1(x) / rate;
  const a: Mat = [1, k, 0, e];
  // The first term loses its digits when x is tiny, so a series takes over there.
  const b0 = -x < 1e-4 ? (T * T * (0.5 + x / 6)) / i.kA : (T - k) / i.kV;
  const b1 = k / i.kA;
  const s = riccati(
    a,
    [b0 * b0, b0 * b1, b0 * b1, b1 * b1],
    [(i.maxVolts / i.maxError) ** 2, 0, 0, (i.maxVolts / i.maxVelocityError) ** 2],
  );
  if (!s) return { ok: false, reason: NO_ANSWER };
  const bs0 = b0 * s[0] + b1 * s[2];
  const bs1 = b0 * s[1] + b1 * s[3];
  const r = 1 + bs0 * b0 + bs1 * b1;
  let kP = (bs0 * a[0] + bs1 * a[2]) / r;
  let kD = (bs0 * a[1] + bs1 * a[3]) / r;
  const delay = i.delayS ?? 0;
  if (delay > 0) {
    const m = power([a[0] - b0 * kP, a[1] - b0 * kD, a[2] - b1 * kP, a[3] - b1 * kD], delay / T);
    const late = 'The measurement delay is too long for gains this strong. Allow more error or fewer volts.';
    if (!m) return { ok: false, reason: late };
    [kP, kD] = [kP * m[0] + kD * m[2], kP * m[1] + kD * m[3]];
    if (!(kP > 0 && kD >= 0)) return { ok: false, reason: late };
  }
  return Number.isFinite(kP) && kP > 0 && Number.isFinite(kD) && kD >= 0 ? { ok: true, kP, kD } : { ok: false, reason: NO_ANSWER };
}
