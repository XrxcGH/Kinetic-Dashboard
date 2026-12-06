// Diagnostics and plain-language verdicts for "Measure automatically" (MECHANISM-TOOLS-SPEC §4.4.3 and §4.4.5): the
// refusals (a run that did not finish, an encoder that did not move, an encoder that counts against the volts), the
// simulated-velocity R² (the fitted model replays the measured volts), the hub velocity cross-check, per-gain verdicts
// (kA unreliable when the acceleration fit is weak, uncertain, or faster than the velocity window can follow), the
// eigenvalue data-sufficiency check, and the hold-probe fallback when travel is too short, with the table that compares
// hold-probe and fitted values. Each verdict carries an icon id from `components/icons.tsx` and words, so color is never
// the only cue. Thresholds are Kinetic design values (stated in each constant's comment), not sourced.
// Pure module (no React, no store), node-importable, tested in node.
import { rSquared } from './fit.ts';
import { listText } from '../../lib/text.ts';
import type { GainName, MechanismFit } from './mechanismFit.ts';
import { isCoast, isForward, isQuasistatic, type CharPart, type CharSample, type PreparedRecording } from './preprocess.ts';

export type VerdictLevel = 'ok' | 'warn' | 'fail' | 'info';
/** Icon ids in `components/icons.tsx` (the mechanisms page's Verdict uses the same four). */
export type VerdictIcon = 'check' | 'alert' | 'stopSign' | 'info';

export const VERDICT_ICON: Record<VerdictLevel, VerdictIcon> = { ok: 'check', warn: 'alert', fail: 'stopSign', info: 'info' };

export interface Verdict {
  /** Stable id (for keys and tests). */
  id: string;
  level: VerdictLevel;
  icon: VerdictIcon;
  /** One or two plain sentences: what was found and what to do. */
  text: string;
  /** The gain the verdict is about, if any. */
  gain?: GainName;
}

const verdict = (id: string, level: VerdictLevel, text: string, gain?: GainName): Verdict =>
  gain ? { id, level, icon: VERDICT_ICON[level], text, gain } : { id, level, icon: VERDICT_ICON[level], text };

/** Acceleration R² under this makes kA unreliable (Kinetic design value; the spec's example verdict reads 0.12). */
export const KA_MIN_R2 = 0.5;
/** A gain whose standard error is over this fraction of its value is uncertain (Kinetic design value). */
export const MAX_REL_ERR = 0.25;
/** kA is unreliable when the mechanism reaches speed (kA ÷ kV) in under this many velocity windows: a 50 ms difference
 *  cannot see an acceleration that is over that fast (Kinetic design value, from the known-truth fixtures). */
export const KA_MIN_WINDOWS = 1.5;
/** Adjusted R² at or over this reads as a good fit (Kinetic design value). */
export const GOOD_R2 = 0.9;
/** Simulated-velocity R² under this means the model does not replay the run (Kinetic design value). */
export const SIM_MIN_R2 = 0.8;
/** Fewer fit rows than this is too little travel for a fit; the hold-probe values are used (Kinetic design value). */
export const MIN_FIT_ROWS = 30;
/** The hub's velocity disagreeing with the position on more than this fraction of samples is reported. */
export const HUB_DISAGREE_FRACTION = 0.2;

export const REFUSE_DEAD = 'The encoder did not move while the volts rose: check its cable, then run the test again.';
export const REFUSE_REVERSED =
  'The encoder counted the other way from the volts: check the encoder direction (Calibrate), then run the test again.';

// ---------------------------------------------------------------------------------------------------- refusals

export interface RunResult {
  ok: boolean;
  message?: string | null;
  test?: string;
}

/**
 * Why these recordings cannot be fitted, or null: a test that did not finish (its own message), an encoder that did not
 * move (top speed under two position steps per window, or under two noise floors when the step is unknown), or an
 * encoder that counts against the volts (the signs of velocity and volts disagree more than they agree).
 */
export function refusal(
  prepared: readonly PreparedRecording[],
  opts: { results?: readonly RunResult[]; positionStep?: number } = {},
): { code: 'not-finished' | 'dead-encoder' | 'reversed-encoder'; reason: string } | null {
  for (const r of opts.results ?? []) {
    if (!r.ok) {
      const what = r.test ? `The ${r.test} run` : 'The run';
      return { code: 'not-finished', reason: `${what} did not finish: ${r.message ?? 'no reason was given.'}` };
    }
  }
  let top = 0;
  let floor = 0;
  let agree = 0;
  for (const p of prepared) {
    const stepFloor = opts.positionStep && p.windowS > 0 ? opts.positionStep / p.windowS : 0;
    for (const part of p.parts) floor = Math.max(floor, stepFloor || part.velocityFloor);
    for (const s of p.samples) {
      if (!s.part || !Number.isFinite(s.velocity)) continue;
      top = Math.max(top, Math.abs(s.velocity));
      // direction: before the soft-limit cut, which a reversed count escapes
      if (!isCoast(s.part) && (s.drop === null || s.drop === 'outside-limits')) agree += Math.sign(s.velocity) * Math.sign(s.volts);
    }
  }
  if (!(top > 2 * floor)) return { code: 'dead-encoder', reason: REFUSE_DEAD };
  if (agree < 0) return { code: 'reversed-encoder', reason: REFUSE_REVERSED };
  return null;
}

// ------------------------------------------------------------------------------------------- simulated velocity

export interface SimulatedVelocity {
  /** Per prepared recording, per sample: the replayed velocity (NaN outside the replayed stretches). */
  velocity: number[][];
  /** R² of the replayed against the measured velocity over the fitted rows (excluded rows left out). */
  r2: number;
  /** Rows compared. */
  n: number;
}

/**
 * Replays each part of each recording through the fitted model from its first fitted sample's measured velocity to its
 * last, with the measured volts (each row's volts held to the next row) and, for an arm, the measured angle. The linear part is
 * stepped exactly (v ← e^(α·dt)·v + (e^(α·dt) − 1)/α · u), so a fast mechanism at a slow loop stays stable.
 */
export function simulateVelocity(prepared: readonly PreparedRecording[], fit: MechanismFit): SimulatedVelocity {
  const out: number[][] = prepared.map((p) => new Array(p.samples.length).fill(NaN));
  const meas: number[] = [];
  const sim: number[] = [];
  if (!fit.ok) return { velocity: out, r2: NaN, n: 0 };
  const excluded = new Set(fit.rows.filter((_, i) => fit.excluded[i]).map((s) => s.id));
  const c = fit.coef;
  prepared.forEach((p, r) => {
    const byPart = new Map<string, CharSample[]>();
    for (const s of p.samples) {
      if (!s.part) continue;
      if (!byPart.has(s.part)) byPart.set(s.part, []);
      byPart.get(s.part)!.push(s);
    }
    for (const list of byPart.values()) {
      const first = list.findIndex((s) => !s.drop);
      if (first < 0) continue;
      let last = list.length - 1;
      while (last > first && list[last].drop) last--;
      let v = list[first].velocity;
      out[r][list[first].index] = v;
      for (let k = first; k < last; k++) {
        const s = list[k];
        const next = list[k + 1];
        const dt = next.t - s.t;
        if (!(dt > 0)) continue;
        let u = c.beta * s.appliedVolts + c.gamma * Math.sign(v);
        if (fit.model === 'elevator') u += c.delta;
        else if (fit.model === 'arm') u += c.delta * Math.cos(s.angleRad) + c.epsilon * Math.sin(s.angleRad);
        const e = Math.exp(c.alpha * dt);
        v = Math.abs(c.alpha * dt) > 1e-9 ? e * v + ((e - 1) / c.alpha) * u : v + dt * (c.alpha * v + u);
        out[r][next.index] = v;
        if (!next.drop && !excluded.has(next.id)) {
          meas.push(next.velocity);
          sim.push(v);
        }
      }
    }
  });
  return { velocity: out, r2: rSquared(meas, sim), n: meas.length };
}

// ------------------------------------------------------------------------------------------ hub cross-check

export interface HubCheck {
  /** Samples compared (hub velocity and position-derived velocity both finite). */
  n: number;
  /** Fraction of them where the hub disagrees by more than max(3 position steps per window, 20% of the speed). */
  disagree: number;
}

/** Compares the hub's velocity with the position-derived window velocity, the hub shifted by half a window (it averages
 *  over the window that ends at its read). The hub value is never fitted. */
export function hubCrossCheck(prepared: readonly PreparedRecording[], positionStep = 0): HubCheck {
  let n = 0;
  let bad = 0;
  for (const p of prepared) {
    const s = p.samples;
    if (s.length < 3) continue;
    const dt = (s[s.length - 1].t - s[0].t) / (s.length - 1);
    const lag = dt > 0 && p.windowS > 0 ? Math.round(p.windowS / 2 / dt) : 0;
    const tol = positionStep && p.windowS > 0 ? (3 * positionStep) / p.windowS : 0;
    for (let i = lag; i < s.length; i++) {
      const hub = s[i].hubVelocity;
      const pos = s[i - lag].windowVelocity;
      if (!s[i].part || !Number.isFinite(hub) || !Number.isFinite(pos)) continue;
      n++;
      if (Math.abs(hub - pos) > Math.max(tol, 0.2 * Math.abs(pos))) bad++;
    }
  }
  return { n, disagree: n ? bad / n : 0 };
}

// ---------------------------------------------------------------------------------------------------- verdicts

export interface DiagnosticsOptions {
  /** Mechanism units (in, deg, rev, ...), for the words. */
  units?: string;
  /** 1 / ticks per unit. */
  positionStep?: number;
  /** The test results (for the not-finished refusal). */
  results?: readonly RunResult[];
  /** Skip the simulated-velocity replay (default false). */
  skipSimulation?: boolean;
}

export interface Diagnostics {
  /** True when the fit may be used ("Use these values" enabled). */
  usable: boolean;
  /** True when the hold-probe values should be used instead (the fit failed or travel was too short). */
  useHoldProbe: boolean;
  refusal: ReturnType<typeof refusal>;
  simulated: SimulatedVelocity | null;
  hub: HubCheck;
  /** Reaching speed (kA ÷ kV), in seconds, and the median velocity window. */
  tauS: number;
  windowS: number;
  kAUnreliable: boolean;
  verdicts: Verdict[];
}

const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : '—');
const pct = (x: number) => `${Math.round(x * 100)}%`;
const ms = (s: number) => `${Math.round(s * 1000)} ms`;
const sig = (x: number) => (Number.isFinite(x) ? Number(x.toPrecision(3)).toString() : '—');
/** "kA unreliable: more volts gave less acceleration. Check the encoder direction." from a gain's problem sentence. */
const unreliable = (name: GainName, problem: string | null) => {
  const p = problem ?? 'It could not be computed.';
  return `${name} unreliable: ${p.charAt(0).toLowerCase()}${p.slice(1)}`;
};
/** The gains the hold probe stands in for: a simple mechanism has no kG. */
const holdProbeGains = (fit: MechanismFit) => (fit.model === 'simple' ? 'kS' : 'kG and kS');

/** Every diagnostic and verdict for one fit. */
export function diagnose(prepared: readonly PreparedRecording[], fit: MechanismFit, opts: DiagnosticsOptions = {}): Diagnostics {
  const units = opts.units ?? 'units';
  const out: Verdict[] = [];
  const refused = refusal(prepared, { results: opts.results, positionStep: opts.positionStep });
  const hub = hubCrossCheck(prepared, opts.positionStep);
  const windowS = Math.max(0, ...prepared.map((p) => (Number.isFinite(p.windowS) ? p.windowS : 0)));
  const base = { refusal: refused, hub, windowS, simulated: null as SimulatedVelocity | null };

  if (refused) {
    out.push(verdict(refused.code, 'fail', refused.reason));
    return { ...base, usable: false, useHoldProbe: true, tauS: NaN, kAUnreliable: true, verdicts: out };
  }
  if (!fit.ok) {
    const short = fit.code === 'too-few' || fit.code === 'no-samples' || fit.code === 'insufficient';
    out.push(verdict(`fit-${fit.code ?? 'failed'}`, 'fail', fit.reason ?? 'The fit failed.'));
    if (short) {
      out.push(verdict('hold-probe', 'info', `Travel was too short for a fit, so the hold-probe values are used for ${holdProbeGains(fit)}.`));
    }
    out.push(...coverageVerdicts(prepared));
    return { ...base, usable: false, useHoldProbe: true, tauS: NaN, kAUnreliable: true, verdicts: out };
  }

  const shortTravel = fit.fit.n < MIN_FIT_ROWS;
  const r2 = fit.fit.r2;
  const adj = fit.fit.adjR2;
  out.push(
    verdict(
      'fit-quality',
      adj >= GOOD_R2 ? 'ok' : adj >= KA_MIN_R2 ? 'info' : 'warn',
      `The model fits ${fit.fit.n} samples: adjusted R² ${f2(adj)}, RMSE ${sig(fit.fit.rmse)} ${units}/s².` +
        (adj >= KA_MIN_R2 ? '' : ' Check for binding, a slipping belt, or a cable that catches, then run the tests again.'),
    ),
  );
  out.push(verdict('eigen', 'ok', 'The data was rich enough to tell every term apart.'));

  let simulated: SimulatedVelocity | null = null;
  if (!opts.skipSimulation) {
    simulated = simulateVelocity(prepared, fit);
    if (Number.isFinite(simulated.r2)) {
      out.push(
        simulated.r2 >= SIM_MIN_R2
          ? verdict('sim-r2', 'ok', `Replaying the volts through the model matches the run: simulated-velocity R² ${f2(simulated.r2)}.`)
          : verdict(
              'sim-r2',
              'warn',
              `Replaying the volts through the model does not match the run: simulated-velocity R² ${f2(simulated.r2)}. Check for binding or a slipping belt, then run the tests again.`,
            ),
      );
    }
  }

  // kA: weak fit, uncertain, or too fast for the velocity window
  const tauS = fit.kA.value / fit.kV.value;
  const why: string[] = [];
  if (!(r2 >= KA_MIN_R2)) why.push(`acceleration R² ${f2(r2)}`);
  if (!(fit.kA.relErr <= MAX_REL_ERR)) why.push(`uncertain by ${pct(fit.kA.relErr)}`);
  const tooFast = !(tauS >= KA_MIN_WINDOWS * windowS);
  if (!fit.kA.valid) {
    out.push(verdict('kA-invalid', 'fail', unreliable('kA', fit.kA.problem), 'kA'));
  } else if (why.length) {
    out.push(verdict('kA-unreliable', 'warn', `kA unreliable: ${listText(why)}. Check for a loose belt or string.`, 'kA'));
  } else if (tooFast) {
    out.push(
      verdict(
        'kA-fast',
        'warn',
        `kA may be off: the mechanism reaches speed in ${ms(tauS)}, faster than ${KA_MIN_WINDOWS} velocity windows of ${ms(windowS)} can follow. Use it as a starting value.`,
        'kA',
      ),
    );
  } else {
    out.push(verdict('kA-ok', 'ok', `kA ${sig(fit.kA.value)} V per ${units}/s².`, 'kA'));
  }
  const kAUnreliable = !fit.kA.valid || why.length > 0 || tooFast;

  // kV, kS, kG
  out.push(gainVerdict(fit, 'kV', `V per ${units}/s`));
  out.push(gainVerdict(fit, 'kS', 'V'));
  if (fit.model !== 'simple') out.push(gainVerdict(fit, 'kG', 'V'));
  if (fit.model === 'arm' && fit.kG.valid) {
    const deg = (fit.offsetRad * 180) / Math.PI;
    if (Math.abs(deg) > 5) {
      out.push(
        verdict(
          'arm-offset',
          'warn',
          `Gravity peaks ${Math.abs(deg).toFixed(0)}° ${deg > 0 ? 'below' : 'above'} the calibrated horizontal. Check the horizontal calibration (Calibrate).`,
          'kG',
        ),
      );
    }
  }

  if (shortTravel) {
    out.push(
      verdict(
        'hold-probe',
        'warn',
        `Travel was short: only ${fit.fit.n} samples could be fitted (at least ${MIN_FIT_ROWS} needed), so the hold-probe values are used for ${holdProbeGains(fit)}.`,
      ),
    );
  }
  out.push(...coverageVerdicts(prepared));
  if (hub.n && hub.disagree > HUB_DISAGREE_FRACTION) {
    out.push(
      verdict(
        'hub-velocity',
        'info',
        `The hub's velocity disagreed with the encoder position on ${pct(hub.disagree)} of samples. Kinetic fits velocity from position, so this is only a note (the hub's value can wrap at high speed).`,
      ),
    );
  }
  const usable = fit.kV.valid && fit.kA.valid && fit.kS.valid && fit.kG.valid;
  return { ...base, simulated, usable, useHoldProbe: shortTravel, tauS, kAUnreliable, verdicts: out };
}

function gainVerdict(fit: MechanismFit, name: 'kS' | 'kV' | 'kG', unit: string): Verdict {
  const g = fit[name];
  if (!g.valid) return verdict(`${name}-invalid`, 'fail', unreliable(name, g.problem), name);
  // A kS just under zero means friction too small to measure; one well below zero is a poor fit, not small friction.
  if (name === 'kS' && g.value < 0 && Math.abs(g.value) < 0.05) {
    return verdict('kS-small', 'info', `kS came out just under zero (${sig(g.value)} V): friction is too small to measure, so use 0.`, 'kS');
  }
  if (name === 'kS' && g.value < 0) {
    const why = g.relErr > MAX_REL_ERR ? `, uncertain by ${pct(g.relErr)}` : '';
    return verdict('kS-negative', 'warn', `kS came out below zero (${sig(g.value)} V${why}), which friction cannot be, so 0 is used. Run the tests again over more travel.`, 'kS');
  }
  if (g.relErr > MAX_REL_ERR && !(name === 'kS' && Math.abs(g.value) < 0.05)) {
    return verdict(`${name}-uncertain`, 'warn', `${name} uncertain by ${pct(g.relErr)}. Run the tests again over more travel.`, name);
  }
  return verdict(`${name}-ok`, 'ok', `${name} ${sig(g.value)} ${unit}.`, name);
}

/** Notes about which parts ran: reverse missing, or no dynamic and no coast rows to pin kA. */
function coverageVerdicts(prepared: readonly PreparedRecording[]): Verdict[] {
  const kept = new Map<CharPart, number>();
  for (const p of prepared) for (const s of p.parts) kept.set(s.part, (kept.get(s.part) ?? 0) + s.kept);
  const any = (pred: (part: CharPart) => boolean) => [...kept.entries()].some(([k, n]) => pred(k) && n > 0);
  const out: Verdict[] = [];
  const fwd = any((k) => isForward(k));
  const rev = any((k) => !isForward(k));
  if (fwd !== rev) {
    out.push(
      verdict(
        'one-direction',
        'info',
        `Only ${fwd ? 'forward' : 'reverse'} data was used. Run both directions so kS and kG can be told apart.`,
      ),
    );
  }
  if (!any((k) => !isQuasistatic(k))) {
    out.push(verdict('no-dynamic', 'info', 'Only slow ramp data was used. Run the dynamic tests too so kA can be measured.'));
  }
  return out;
}

// ------------------------------------------------------------------------------------------ hold-probe fallback

export interface HoldProbeValues {
  kS: number;
  kG: number;
}

export interface CompareRow {
  gain: GainName;
  holdProbe: number | null;
  fitted: number | null;
  /** (fitted − hold probe) / hold probe, or null. */
  difference: number | null;
}

export interface ChosenGains {
  kS: number;
  kV: number;
  kA: number;
  kG: number;
  /** Where kS and kG came from. kV and kA always come from the fit (0 when it failed). */
  source: 'fit' | 'holdProbe';
  compare: CompareRow[];
}

/** The gains "Use these values" writes: the fit's, or the hold probe's kS and kG when the diagnostics say so (kV and kA
 *  from the fit when it ran, else 0). A kS just under zero is written as 0; a simple mechanism's kG is always 0. */
export function chooseGains(fit: MechanismFit, diag: Diagnostics, hold: HoldProbeValues | null): ChosenGains {
  const val = (n: GainName) => (fit.ok && fit[n].valid ? fit[n].value : null);
  const useHold = diag.useHoldProbe && !!hold;
  const kS = useHold ? hold!.kS : Math.max(0, val('kS') ?? 0);
  const kG = fit.model === 'simple' ? 0 : useHold ? hold!.kG : (val('kG') ?? 0);
  const rows: CompareRow[] = (['kS', 'kV', 'kA', 'kG'] as GainName[])
    .filter((g) => g !== 'kG' || fit.model !== 'simple')
    .map((g) => {
      const fitted = val(g);
      const hp = hold && (g === 'kS' || g === 'kG') ? hold[g] : null;
      return { gain: g, holdProbe: hp, fitted, difference: hp !== null && fitted !== null && hp !== 0 ? (fitted - hp) / hp : null };
    });
  return { kS, kV: val('kV') ?? 0, kA: val('kA') ?? 0, kG, source: useHold ? 'holdProbe' : 'fit', compare: rows };
}
