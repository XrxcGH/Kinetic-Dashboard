// Flywheel tools math (§4.5 "Counted versus fed").
//   readBurst: a BURST testResult's values (the robot measures every burst number; the app only presents them).
//   burstTrace / ballDips: the burst's samples (testSamples) as speed over time with the per-ball markers aux2 carries
//     (+k when feed k starts, −k when dip k starts), and each feed's own dip measured from the samples.
//   calibrateDips: the dip auto-calibration (a shot-detection threshold of about half the median per-ball dip, a
//     refractory time of about 0.7 × the feed interval, and an ignore window during spin-up).  These are Kinetic design
//     values, not sourced: the card says so.  countDips replays a team-style shot counter with them over the recorded
//     burst, so the card can say what such a counter would have counted.
//   hubPidfFromMaxSpeed: FIRST Global's hub PIDF starting values from MAX SPEED (F = 32,767 ÷ the measured max ticks/s,
//     inferred from the guide's worked example and UNVERIFIED as a formula; P = F/10, I = P/10, D = 0).  Hub units only:
//     Kinetic never converts volts gains into these.
//   countedVsFed: the BURST's own Counted versus fed reading, with the same rule as the robot's check.
// Pure module (no React, no store, no DOM), node-importable, tested in node (tests/mechanisms/burst.test.mjs).

// ------------------------------------------------------------------------------------------------ small helpers

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/** The median of the finite values, or null. */
export function median(xs: readonly number[]): number | null {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const round = (x: number, step: number) => Math.round(x / step) * step;
const ceilTo = (x: number, step: number) => Math.ceil(x / step - 1e-9) * step;
/** x rounded to `step` without float noise (0.35, not 0.35000000000000003). */
const tidy = (x: number, digits = 6) => Number(x.toFixed(digits));

// ------------------------------------------------------------------------------------------------ BURST result

/** One ball of a BURST, as the robot measured it. */
export interface BurstBall {
  ball: number;
  /** When the dip started, from the first feed (s). */
  startS: number | null;
  /** The speed just before the dip (ticks/s). */
  entryTps: number | null;
  /** The lowest speed in the dip (ticks/s). */
  minTps: number | null;
  /** How far the speed fell below the shot speed (% of the shot speed). */
  dipPct: number | null;
  /** From the dip's start until the speed was back in the at-speed band (s); null when it never came back. */
  recoveryS: number | null;
  /** From the previous ball's dip (s); null for the first. */
  intervalS: number | null;
}

/** The at-speed band BURST suggests (KineticMechanismControl.atSpeedBand: fractions of the target, floor in units/s). */
export interface BandSuggestion {
  belowFrac: number;
  aboveFrac: number;
  floor: number;
}

/** A BURST testResult's values (MechanismTests.Burst.addResult). */
export interface BurstResult {
  units: string;
  /** The shot speed (units/s) and the same in encoder ticks/s; negative for a wheel that shoots in reverse. */
  setpoint: number;
  setpointTps: number;
  bandFrac: number;
  balls: number;
  fed: number;
  /** Dips Kinetic counted on the encoder. */
  counted: number;
  intervalS: number | null;
  feeder: string | null;
  timeToBandS: number | null;
  timeToFirstShotS: number | null;
  perBall: BurstBall[];
  meanDipPct: number | null;
  worstDipPct: number | null;
  shotsPerSecond: number | null;
  firstShotOvershootPct: number | null;
  suggestedBand: BandSuggestion | null;
  /** The team's shot counter topic, and how far it counted during the burst (null: none, or not read). */
  shotCounter: string | null;
  counterDelta: number | null;
}

/** A BURST result's values, or null when they are not a BURST's (no shot speed). */
export function readBurst(values: unknown): BurstResult | null {
  const v = obj(values);
  if (!v) return null;
  const spT = num(v.setpointTps);
  const sp = num(v.setpoint);
  if (!spT || sp == null) return null;
  const perBall: BurstBall[] = (Array.isArray(v.perBall) ? v.perBall : []).map((b, i) => {
    const o = obj(b) ?? {};
    return {
      ball: num(o.ball) ?? i + 1,
      startS: num(o.startS),
      entryTps: num(o.entryTps),
      minTps: num(o.minTps),
      dipPct: num(o.dipPct),
      recoveryS: num(o.recoveryS),
      intervalS: num(o.intervalS),
    };
  });
  const band = obj(v.suggestedBand);
  const suggestedBand =
    band && num(band.belowFrac) != null && num(band.aboveFrac) != null
      ? { belowFrac: band.belowFrac as number, aboveFrac: band.aboveFrac as number, floor: num(band.floor) ?? 0 }
      : null;
  return {
    units: str(v.units) ?? 'ticks',
    setpoint: sp,
    setpointTps: spT,
    bandFrac: num(v.bandFrac) ?? 0.05,
    balls: num(v.balls) ?? perBall.length,
    fed: num(v.fed) ?? 0,
    counted: num(v.counted) ?? perBall.length,
    intervalS: num(v.intervalS),
    feeder: str(v.feeder),
    timeToBandS: num(v.timeToBandS),
    timeToFirstShotS: num(v.timeToFirstShotS),
    perBall,
    meanDipPct: num(v.meanDipPct),
    worstDipPct: num(v.worstDipPct),
    shotsPerSecond: num(v.shotsPerSecond),
    firstShotOvershootPct: num(v.firstShotOvershootPct),
    suggestedBand,
    shotCounter: str(v.shotCounter),
    counterDelta: num(v.counterDelta),
  };
}

/** The mean recovery of the balls that came back into the band (s), or null. */
export function meanRecoveryS(b: Pick<BurstResult, 'perBall'>): number | null {
  const r = b.perBall.map((x) => x.recoveryS).filter((x): x is number => x != null);
  return r.length ? r.reduce((a, x) => a + x, 0) / r.length : null;
}

/** The suggested band as the KineticMechanismControl option a team pastes into its code. */
export function atSpeedBandJava(b: BandSuggestion): string {
  const f = (x: number) => String(Number(x.toPrecision(3)));
  return `.atSpeedBand(${f(b.belowFrac)}, ${f(b.aboveFrac)}, ${f(b.floor)})`;
}

// ------------------------------------------------------------------------------------------------ samples

/** A testSamples table (columns and rows; a missing reading is null or NaN). */
export interface SampleTable {
  columns: readonly string[] | null;
  rows: readonly (readonly (number | null)[])[];
}

/** A burst's speed over time (s from the first sample; ticks/s, positive in the shot direction) and its markers. */
export interface BurstTrace {
  t: number[];
  v: number[];
  /** When each feed started (s), in order. */
  feeds: number[];
  /** When each dip the robot counted started (s), in order. */
  dipMarks: number[];
  /** When the burst ended: the spin-down's start (aux1 phase 4), else the last sample (s). */
  endS: number;
}

/** BURST's spin-down phase in aux1 (MechanismTests.Burst.SPIN_DOWN). */
const BURST_SPIN_DOWN = 4;

/** The burst's samples as a trace, or null without the time and velocity columns or with fewer than three rows. */
export function burstTrace(table: SampleTable): BurstTrace | null {
  const cols = table.columns;
  if (!cols) return null;
  const it = cols.indexOf('tNanos');
  const iv = cols.indexOf('velocity');
  const ia = cols.indexOf('aux2');
  const ip = cols.indexOf('aux1');
  if (it < 0 || iv < 0) return null;
  const raw: { t: number; v: number; a: number | null; p: number | null }[] = [];
  for (const r of table.rows) {
    const t = num(r[it]);
    const v = num(r[iv]);
    if (t == null || v == null) continue;
    raw.push({ t, v, a: ia >= 0 ? num(r[ia]) : null, p: ip >= 0 ? num(r[ip]) : null });
  }
  if (raw.length < 3) return null;
  const t0 = raw[0].t;
  // the shot direction: the sign most of the speed has (a reversed motor or encoder reads negative)
  const sign = raw.reduce((s, x) => s + x.v, 0) < 0 ? -1 : 1;
  const out: BurstTrace = { t: [], v: [], feeds: [], dipMarks: [], endS: (raw[raw.length - 1].t - t0) / 1e9 };
  let ended = false;
  for (const x of raw) {
    const t = (x.t - t0) / 1e9;
    if (!ended && x.p === BURST_SPIN_DOWN) {
      ended = true;
      out.endS = t;
    }
    out.t.push(t);
    out.v.push(sign * x.v);
    if (x.a != null && x.a !== 0 && Number.isInteger(x.a)) (x.a > 0 ? out.feeds : out.dipMarks).push(t);
  }
  return out;
}

/** One feed's dip, measured from the samples. */
export interface BallDip {
  ball: number;
  feedS: number;
  entryTps: number;
  minTps: number;
  /** (shot speed − lowest speed) ÷ shot speed × 100. */
  dipPct: number;
  /** The speed fell below the at-speed band after this feed (the feed made a dip at all). */
  dipped: boolean;
  /** From the first sample below the band until back inside it (s); null when it did not dip or never came back. */
  recoveryS: number | null;
}

/**
 * Each feed's dip from the samples: the window from its feed to the next feed (or the spin-down), the speed at the feed, and
 * the lowest speed in the window.  A feed with no game piece (a jam) shows only the loop's ripple and `dipped` false.
 * The shot speed counts by its size, because the trace is positive in the shot direction.
 */
export function ballDips(trace: BurstTrace, setpointTps: number, bandFrac: number): BallDip[] {
  const out: BallDip[] = [];
  const speed = Math.abs(setpointTps);
  if (!(speed > 0)) return out;
  const low = speed * (1 - bandFrac);
  const inBand = (v: number) => Math.abs(v - speed) <= bandFrac * speed;
  for (let k = 0; k < trace.feeds.length; k++) {
    const from = trace.feeds[k];
    const to = k + 1 < trace.feeds.length ? trace.feeds[k + 1] : trace.endS;
    let entry = NaN;
    let min = Infinity;
    let below = NaN;
    let back = NaN;
    for (let i = 0; i < trace.t.length; i++) {
      const t = trace.t[i];
      const v = trace.v[i];
      if (t <= from) {
        entry = v;
        continue;
      }
      if (t >= to) break;
      if (v < min) min = v;
      if (!Number.isFinite(below) && v < low) below = t;
      else if (Number.isFinite(below) && !Number.isFinite(back) && inBand(v)) back = t;
    }
    if (!Number.isFinite(min)) continue;
    if (!Number.isFinite(entry)) entry = min;
    out.push({
      ball: k + 1,
      feedS: from,
      entryTps: entry,
      minTps: min,
      dipPct: ((speed - min) / speed) * 100,
      dipped: Number.isFinite(below),
      recoveryS: Number.isFinite(back) ? back - below : null,
    });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ dip calibration

/** Kinetic design values (not sourced): the threshold is this fraction of the median per-ball dip. */
export const DIP_THRESHOLD_OF_MEDIAN = 0.5;
/** Kinetic design value (not sourced): the refractory time is this fraction of the feed interval. */
export const REFRACTORY_OF_INTERVAL = 0.7;
/** Kinetic design value (not sourced): the spin-up ignore window is this multiple of the time to the at-speed band. */
export const IGNORE_OF_TIME_TO_BAND = 1.5;
/** The shortest spin-up ignore window offered (s). */
export const IGNORE_MIN_S = 0.2;

/** A team-style shot counter's settings. */
export interface DipCounterSettings {
  /** A shot counts when the speed falls this fraction below the shot speed (0.07 = 7%). */
  thresholdFrac: number;
  /** After a counted shot, nothing more counts for this long (s). */
  refractoryS: number;
  /** Nothing counts this long after the wheel starts spinning up (s). */
  ignoreS: number;
}

/**
 * Replays a team-style shot counter over the trace: a shot is the speed crossing down through (1 − threshold) × the
 * shot speed after the ignore window and before the spin-down, at least the refractory time after the last counted
 * shot.  Returns the count and when each counted shot started (s).
 */
export function countDips(trace: BurstTrace, setpointTps: number, s: DipCounterSettings): { count: number; times: number[] } {
  const level = Math.abs(setpointTps) * (1 - s.thresholdFrac);
  const times: number[] = [];
  let last = -Infinity;
  for (let i = 1; i < trace.t.length; i++) {
    const t = trace.t[i];
    if (t >= trace.endS) break;
    if (t < s.ignoreS) continue;
    if (trace.v[i - 1] >= level && trace.v[i] < level && t - last >= s.refractoryS) {
      times.push(t);
      last = t;
    }
  }
  return { count: times.length, times };
}

/** The dip auto-calibration and what it rests on. */
export interface DipCalibration extends DipCounterSettings {
  /** The threshold as % of the shot speed, and as a speed drop in ticks/s and in the mechanism's units per second. */
  thresholdPct: number;
  thresholdTps: number;
  thresholdUnits: number | null;
  /** The median dip of the feeds that made one (%), the feed interval (s), and the time to the band (s) it used. */
  medianDipPct: number;
  feedIntervalS: number;
  timeToBandS: number | null;
  /** Feeds that made a dip, and feeds in all. */
  dipsUsed: number;
  fed: number;
  /** What a counter with these settings counts on this burst (null without samples). */
  recount: number | null;
}

/**
 * The dip auto-calibration from a BURST: a threshold of about half the median per-ball
 * dip, a refractory time of about 0.7 × the feed interval, and an ignore window during spin-up of 1.5 × the time to the
 * band (at least 0.2 s, and ending before the first feed).  The per-ball dips come from the samples (one per feed that
 * made a dip, so a loop that counted one ball twice does not skew them), else from the robot's table.  Null when no
 * ball made a dip.
 */
export function calibrateDips(burst: BurstResult, trace: BurstTrace | null): DipCalibration | null {
  const dips = trace ? ballDips(trace, burst.setpointTps, burst.bandFrac).filter((d) => d.dipped) : [];
  const pcts = dips.length ? dips.map((d) => d.dipPct) : burst.perBall.map((b) => b.dipPct).filter((x): x is number => x != null && x > 0);
  const med = median(pcts);
  if (med == null || !(med > 0)) return null;
  const thresholdPct = tidy(Math.max(0.5, round(DIP_THRESHOLD_OF_MEDIAN * med, 0.1)), 1);
  const thresholdFrac = tidy(thresholdPct / 100, 4);
  const gaps = trace ? trace.feeds.slice(1).map((f, i) => f - trace.feeds[i]) : [];
  const feedIntervalS = median(gaps) ?? burst.intervalS ?? median(burst.perBall.map((b) => b.intervalS ?? NaN)) ?? 1;
  const refractoryS = tidy(Math.max(0.02, round(REFRACTORY_OF_INTERVAL * feedIntervalS, 0.01)), 2);
  const firstFeed = trace?.feeds[0] ?? null;
  let ignoreS = burst.timeToBandS != null ? ceilTo(IGNORE_OF_TIME_TO_BAND * burst.timeToBandS, 0.05) : (firstFeed ?? 1);
  if (firstFeed != null) ignoreS = Math.min(ignoreS, Math.max(0, firstFeed - 0.05));
  ignoreS = tidy(Math.max(IGNORE_MIN_S, ignoreS), 2);
  const tpu = burst.setpoint ? Math.abs(burst.setpointTps / burst.setpoint) : null;
  const thresholdTps = thresholdFrac * Math.abs(burst.setpointTps);
  const settings = { thresholdFrac, refractoryS, ignoreS };
  return {
    ...settings,
    thresholdPct,
    thresholdTps,
    thresholdUnits: tpu ? thresholdTps / tpu : null,
    medianDipPct: med,
    feedIntervalS,
    timeToBandS: burst.timeToBandS,
    dipsUsed: dips.length || pcts.length,
    fed: burst.fed,
    recount: trace ? countDips(trace, burst.setpointTps, settings).count : null,
  };
}

// ------------------------------------------------------------------------------------------------ write to code

/** How a calibrated value is written into a team's field. */
export type DipValueForm = 'fraction' | 'percent' | 'ticksPerS' | 'unitsPerS' | 'seconds' | 'milliseconds';

export const DIP_FORM_LABELS: Record<DipValueForm, string> = {
  fraction: 'Fraction of the shot speed',
  percent: 'Percent of the shot speed',
  ticksPerS: 'Ticks per second',
  unitsPerS: 'Units per second',
  seconds: 'Seconds',
  milliseconds: 'Milliseconds',
};

/** The forms a threshold field can take, and the forms a time field can take. */
export const THRESHOLD_FORMS: readonly DipValueForm[] = ['fraction', 'percent', 'ticksPerS', 'unitsPerS'];
export const TIME_FORMS: readonly DipValueForm[] = ['seconds', 'milliseconds'];

/** The three calibrated values a team writes. */
export type DipSetting = 'threshold' | 'refractory' | 'ignore';

/** A form guessed from a field's name and units text (a field documented in milliseconds gets milliseconds). */
export function guessForm(setting: DipSetting, name: string, units?: string): DipValueForm {
  const u = (units ?? '').toLowerCase();
  const n = name.toLowerCase();
  if (setting !== 'threshold') return /\bms\b|milli/.test(u) || /(^|_)ms$|millis/.test(n) ? 'milliseconds' : 'seconds';
  if (/%|percent/.test(u) || /pct|percent/.test(n)) return 'percent';
  if (/tick/.test(u) || /tps|tick/.test(n)) return 'ticksPerS';
  // RPM is not units per second (a rev/s value written into an RPM field is 60 times too small): no guess for it
  if (!/rpm|per min|\/min/.test(u) && /rev|\/s|per s/.test(u)) return 'unitsPerS';
  return 'fraction';
}

/** A field name that looks like the setting's (for the first choice offered); higher is a better match, 0 none. */
export function nameScore(setting: DipSetting, name: string): number {
  const n = name.toLowerCase();
  if (setting === 'threshold') return /dip.*thresh|thresh.*dip|shot.*thresh/.test(n) ? 3 : /thresh/.test(n) ? 2 : /dip/.test(n) ? 1 : 0;
  if (setting === 'refractory') return /refract/.test(n) ? 3 : /debounce|lockout|holdoff/.test(n) ? 2 : 0;
  return /ignore|spin.?up.*(window|time)|spinup/.test(n) ? 3 : 0;
}

/** The calibrated value in a form, rounded for code; integer field types get a whole number. */
export function dipValue(cal: DipCalibration, setting: DipSetting, form: DipValueForm, integer = false): number | null {
  let x: number | null;
  if (setting === 'threshold') {
    x =
      form === 'fraction'
        ? cal.thresholdFrac
        : form === 'percent'
          ? cal.thresholdPct
          : form === 'ticksPerS'
            ? cal.thresholdTps
            : form === 'unitsPerS'
              ? cal.thresholdUnits
              : null;
  } else {
    const s = setting === 'refractory' ? cal.refractoryS : cal.ignoreS;
    x = form === 'seconds' ? s : form === 'milliseconds' ? s * 1000 : null;
  }
  if (x == null || !Number.isFinite(x)) return null;
  return integer ? Math.round(x) : Number(x.toPrecision(4));
}

// ------------------------------------------------------------------------------------------------ MAX SPEED and hub PIDF

/** A MAX_SPEED result's values (MechanismTests.MaxSpeed). */
export interface MaxSpeedResult {
  power: number | null;
  peakTps: number;
  steadyTps: number | null;
  reachedSteady: boolean;
  timeToSteadyS: number | null;
  batteryVolts: number | null;
  units: string | null;
}

export function readMaxSpeed(values: unknown): MaxSpeedResult | null {
  const v = obj(values);
  const peak = v ? num(v.peakTps) : null;
  if (!v || peak == null || !(Math.abs(peak) > 0)) return null;
  return {
    power: num(v.power),
    peakTps: Math.abs(peak),
    steadyTps: num(v.steadyTps) != null ? Math.abs(v.steadyTps as number) : null,
    reachedSteady: v.reachedSteady === true,
    timeToSteadyS: num(v.timeToSteadyS),
    batteryVolts: num(v.batteryVolts) ?? num(v.batteryEndV),
    units: str(v.units),
  };
}

/** The hub's F numerator in FIRST Global's worked example (the largest 16-bit value). */
export const HUB_F_NUMERATOR = 32767;

/** Hub PIDF starting values (hub units, not Kinetic volts gains). */
export interface HubPidf {
  F: number;
  P: number;
  I: number;
  D: number;
  /** The speed F came from (ticks/s). */
  maxTps: number;
}

/** F = 32,767 ÷ the max ticks/s (UNVERIFIED as a formula), P = F/10, I = P/10, D = 0; null without a speed. */
export function hubPidfFromMaxSpeed(maxTps: number | null | undefined): HubPidf | null {
  if (maxTps == null || !Number.isFinite(maxTps) || !(Math.abs(maxTps) > 0)) return null;
  const F = HUB_F_NUMERATOR / Math.abs(maxTps);
  const P = F / 10;
  return { F, P, I: P / 10, D: 0, maxTps: Math.abs(maxTps) };
}

/** The speed the hub PIDF helper uses: the steady speed when MAX SPEED reached one, else the peak. */
export const maxSpeedTps = (m: MaxSpeedResult): number => (m.reachedSteady && m.steadyTps ? m.steadyTps : m.peakTps);

// ------------------------------------------------------------------------------------------------ Counted versus fed

export interface CountedVsFed {
  fed: number;
  counted: number;
  /** Whose count: the team's shot counter (it moved during the burst), or Kinetic's encoder dips standing in. */
  source: 'counter' | 'dips';
  level: 'ok' | 'warn' | 'fail';
  text: string;
}

/**
 * The BURST's Counted versus fed reading, with the robot check's rule: the team's counter decides when it moved
 * (equal passes, else fails); otherwise Kinetic's dip count stands in, and a match only warns because the team's own
 * counter was not checked.
 */
export function countedVsFed(b: BurstResult): CountedVsFed {
  if (b.shotCounter && b.counterDelta != null && b.counterDelta > 0) {
    const counted = Math.round(b.counterDelta);
    const ok = counted === b.fed;
    return {
      fed: b.fed,
      counted,
      source: 'counter',
      level: ok ? 'ok' : 'fail',
      text: ok
        ? `Your shot counter ${b.shotCounter} counted all ${b.fed} fed.`
        : `Your shot counter ${b.shotCounter} counted ${counted} of ${b.fed} fed. Write the dip calibration below into your code, or look for a feed jam.`,
    };
  }
  const why = b.shotCounter
    ? `Your shot counter ${b.shotCounter} did not count during the burst (it may count only in your own OpMode), so Kinetic's encoder dips stand in`
    : "No shot counter was found (publish one with the role launchCount), so Kinetic's encoder dips stand in";
  const ok = b.counted === b.fed;
  return {
    fed: b.fed,
    counted: b.counted,
    source: 'dips',
    level: ok ? 'warn' : 'fail',
    text: ok
      ? `${why}: ${b.counted} counted for ${b.fed} fed. Your own counter was not checked.`
      : `${why}: ${b.counted} counted for ${b.fed} fed. Look for a feed jam, or pieces fed too close together.`,
  };
}

// ------------------------------------------------------------------------------------------------ two targets

/** The two-target toggle's setpoints: first, second, first, … (`switches` changes; 2 to 8). */
export function twoTargetSetpoints(first: number, second: number, switches: number): number[] {
  const n = Math.max(2, Math.min(8, Math.round(switches)));
  return Array.from({ length: n + 1 }, (_, i) => (i % 2 ? second : first));
}

/** The toggle's mean time to the target going up (to the faster speed) and going down, from SETPOINT_RUN's steps. */
export function switchTimes(
  steps: readonly { setpoint: number; timeToTarget: number | null; reached: boolean }[],
): { upS: number | null; downS: number | null; missed: number } {
  const up: number[] = [];
  const down: number[] = [];
  let missed = 0;
  for (let i = 1; i < steps.length; i++) {
    const s = steps[i];
    if (!s.reached || s.timeToTarget == null) {
      missed++;
      continue;
    }
    (s.setpoint > steps[i - 1].setpoint ? up : down).push(s.timeToTarget);
  }
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null);
  return { upS: mean(up), downS: mean(down), missed };
}
