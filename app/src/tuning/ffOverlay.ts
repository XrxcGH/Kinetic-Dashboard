// Feedforward overlay math (MECHANISM-TOOLS-SPEC §4.6.3, plan item 10 S28; Road Runner's manual feedforward idea):
// target against measured velocity, the RMS velocity error over the visible window, and "Suggest kV and kA", which fits
// the feedforward from the visible data through the shared fitting path (`characterize/preprocess.ts` for velocity and
// acceleration over at least 50 ms from timestamped position, `characterize/mechanismFit.ts` over `characterize/fit.ts`
// for the gains, and `characterize/diagnostics.ts` for the verdicts). The window's samples are treated like quasistatic
// data for the drops (slower than the noise floor), with samples at 0 V while moving fitted as coasts, and are named
// forward or reverse by the direction of motion; there is no dynamic trim, because a teleop or auto window is not a step
// test.
// Pure module (no React, no store), node-importable, tested in node.
import type { Series } from '../robot/history';
import { lowerBound } from '../lib/num.ts';
import { heldAt } from './stepResponse.ts';
import { diagnose, type Verdict } from './characterize/diagnostics.ts';
import { fitMechanism, type MechModel, type MechanismFit } from './characterize/mechanismFit.ts';
import { preprocessRecording, type CharPart, type CharRecording, type PreparedRecording } from './characterize/preprocess.ts';

export interface TimeWindow {
  /** Robot seconds, inclusive. */
  from: number;
  to: number;
}

export interface VelocityError {
  /** Measured samples compared (inside the window, with a target before them). */
  n: number;
  /** √(mean (measured − target)²), in the series' units per second; NaN with no samples. */
  rms: number;
  /** mean (measured − target): positive means the mechanism runs faster than the target. */
  mean: number;
  /** Largest |measured − target|. */
  maxAbs: number;
  /** The error per compared sample, for the overlay's error trace. */
  t: number[];
  error: number[];
}

/**
 * The velocity error over a window: each measured sample against the target held from its last sample at or before it
 * (the target is a step-held setpoint, as the robot uses it).
 */
export function velocityError(target: Series | undefined, measured: Series | undefined, window: TimeWindow): VelocityError {
  const out: VelocityError = { n: 0, rms: NaN, mean: NaN, maxAbs: NaN, t: [], error: [] };
  if (!target || !measured || !target.t.length || !measured.t.length) return out;
  let sq = 0;
  let sum = 0;
  let max = 0;
  for (let i = lowerBound(measured.t, window.from); i < measured.t.length && measured.t[i] <= window.to; i++) {
    const want = heldAt(target, measured.t[i]);
    const got = measured.v[i];
    if (!Number.isFinite(want) || !Number.isFinite(got)) continue;
    const e = got - want;
    out.t.push(measured.t[i]);
    out.error.push(e);
    sq += e * e;
    sum += e;
    max = Math.max(max, Math.abs(e));
  }
  out.n = out.t.length;
  if (out.n) {
    out.rms = Math.sqrt(sq / out.n);
    out.mean = sum / out.n;
    out.maxAbs = max;
  }
  return out;
}

export interface FeedforwardGains {
  kS: number;
  kV: number;
  kA: number;
  /** 0 for a simple mechanism. */
  kG: number;
}

export interface SuggestInput {
  /** Measured velocity (units/s): integrated to position when `position` is not given. */
  velocity: Series;
  /** Applied volts (step-held). */
  volts: Series;
  /** Encoder position (units). Preferred: the hub's velocity lags and can wrap. */
  position?: Series;
  /** Without a position: how late the velocity reads are (s). A hub averages over a window that ends at its read, so its
   *  value belongs about half that window earlier. Default 0. */
  velocityLagS?: number;
  /** Arm only: angle from horizontal (rad), step-held. */
  angleRad?: Series;
  window: TimeWindow;
  model: MechModel;
  /** The gains in use now, for the difference in the result. */
  current?: Partial<FeedforwardGains>;
  /** Mechanism units, for the verdict words. */
  units?: string;
  /** 1 / ticks per unit, when known. */
  positionStep?: number;
}

export interface Suggestion {
  ok: boolean;
  /** Plain reason when not ok. */
  reason: string | null;
  gains: FeedforwardGains | null;
  /** (suggested − current) / current per gain, when a current value was given and is not 0. */
  change: Partial<Record<keyof FeedforwardGains, number>>;
  fit: MechanismFit;
  prepared: PreparedRecording;
  verdicts: Verdict[];
  /** True when the diagnostics flag kA (fast mechanism, weak or uncertain fit). */
  kAUnreliable: boolean;
}

/** Margin of data kept on each side of the window so the 50 ms derivative windows at its edges see real samples. */
const EDGE_S = 0.15;

/** Position by the trapezoid rule from a velocity series (starting at 0). */
function integrate(v: Series): number[] {
  const out: number[] = new Array(v.t.length);
  let p = 0;
  for (let i = 0; i < v.t.length; i++) {
    if (i > 0 && Number.isFinite(v.v[i]) && Number.isFinite(v.v[i - 1])) p += ((v.v[i] + v.v[i - 1]) / 2) * (v.t[i] - v.t[i - 1]);
    out[i] = p;
  }
  return out;
}

/** The window as one characterization recording, on the position (or the lag-corrected velocity) series' timestamps.
 *  Samples outside the window keep feeding the derivatives but are not fitted; samples with no volts while moving are
 *  coasts (fitted, like the coasts of the RAMP test), the rest are named forward or reverse by the direction of motion. */
export function windowRecording(input: SuggestInput): CharRecording {
  const lag = input.velocityLagS ?? 0;
  const vel: Series = lag ? { t: input.velocity.t.map((x) => x - lag), v: input.velocity.v } : input.velocity;
  const base = input.position ?? vel;
  const lo = lowerBound(base.t, input.window.from - EDGE_S);
  const hi = lowerBound(base.t, input.window.to + EDGE_S + 1e-9);
  const t = base.t.slice(lo, hi);
  const position = input.position ? input.position.v.slice(lo, hi) : integrate(vel).slice(lo, hi);
  const volts = t.map((x) => heldAt(input.volts, x));
  // direction of motion per sample, from the position's own slope (the measured velocity when no position)
  const part: (CharPart | null)[] = t.map((x, i) => {
    if (x < input.window.from || x > input.window.to) return null;
    let v: number;
    if (input.position) {
      const j = Math.max(0, i - 1);
      const k = Math.min(t.length - 1, i + 1);
      v = t[k] > t[j] ? (position[k] - position[j]) / (t[k] - t[j]) : 0;
    } else v = vel.v[lo + i];
    const dir = v >= 0 ? 'forward' : 'reverse';
    return (volts[i] === 0 ? `coast-${dir}` : `quasistatic-${dir}`) as CharPart;
  });
  const rec: CharRecording = { id: 'overlay', t, position, volts, part };
  if (input.angleRad) rec.angleRad = t.map((x) => heldAt(input.angleRad, x));
  return rec;
}

/** "Suggest kV and kA": the feedforward fitted from the visible window. */
export function suggestFeedforward(input: SuggestInput): Suggestion {
  const rec = windowRecording(input);
  const prepared = preprocessRecording(rec, { positionStep: input.positionStep });
  const fit = fitMechanism([prepared], input.model);
  const diag = diagnose([prepared], fit, { units: input.units, positionStep: input.positionStep });
  const change: Suggestion['change'] = {};
  if (!fit.ok || diag.refusal) {
    return {
      ok: false,
      reason: diag.refusal?.reason ?? fit.reason ?? 'The fit failed.',
      gains: null,
      change,
      fit,
      prepared,
      verdicts: diag.verdicts,
      kAUnreliable: true,
    };
  }
  const gains: FeedforwardGains = {
    kS: Math.max(0, fit.kS.value),
    kV: fit.kV.value,
    kA: fit.kA.value,
    kG: input.model === 'simple' ? 0 : fit.kG.value,
  };
  for (const k of ['kS', 'kV', 'kA', 'kG'] as const) {
    const now = input.current?.[k];
    if (typeof now === 'number' && Number.isFinite(now) && now !== 0) change[k] = (gains[k] - now) / now;
  }
  return { ok: diag.usable, reason: diag.usable ? null : 'Some gains came out wrong: see the notes.', gains, change, fit, prepared, verdicts: diag.verdicts, kAUnreliable: diag.kAUnreliable };
}
