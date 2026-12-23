// Drive Tuning result analysis (item 7 plan S11c; DRIVE-TUNING-SPEC §3.5, §3.6, §3.13): turns one test's testResult
// values and its sample rows into the values the student can accept, each with its units, the estimator that produced
// it ("Road Runner's fit, written", "Pedro's estimator, written", "Kinetic's fit"), its confidence (R², spread over
// trials), and a Kinetic check in words.  The robot only drives, guards, and streams; every fit happens here, through
// the shared fitters in tuning/characterize and tuning/drive.
//
// Units.  Every fit runs in inches, seconds, and volts (the robot's pose is in inches); the value written is converted
// to what the profile's target expects: Road Runner 1.0 keeps its tick units (kV in volts per tick/s, so kV_RR =
// kV_in × inPerTick), the Kinetic follower its power units (power = volts / 12) unless the project is in volts mode, and
// Pedro Pathing 3 and 2.x their own (in/s, in/s², power per in; Pedro 2.x's zero-power accelerations are signed, so
// negative).  `canon` carries the inch and volt values later tests reuse.
//
// Phase 2 (item 10 S46): Road Runner 1.0's FEEDBACK is a run through the team's drive (DriveFollowTests.TeamFeedback),
// whose result carries the gains in effect at the end; Pedro Pathing 2.x's PIDF_LOOP, PREDICTIVE_BRAKE, and CENTRIPETAL
// (DriveLoopTests) report what they measured without a writable value until the 2.x library is checked (H3).
//
// Phase 3 (item 11 S43): OCTOQUAD (DriveSetupTests.OctoQuadPods) gives each OctoQuad pod's direction and ticks per inch
// from a push forward and a push to the left, through push.ts podPush as the pushes do.  Pedro Pathing 3's
// OctoQuadConfig targets stay at phase 3 until a robot run checks them (held, 11 §6), so it reports without a writable
// value, as the Pedro 2.x kinds do.  Not yet hub-tested with an OctoQuad.
//
// Phase 3 (item 11 S44): FF_CHECK's turn variant (DriveFollowTests.FfCheck, params.variant "turn") regresses the turn's
// residual volts on the reference wheel-surface angular acceleration for angular kA, and turns it with the linear kA
// and the robot's mass into robot.moiLbIn2 (estimators.ts moiEstimate).  The Pedro Foresight α values come from the
// team's tuner copy (estimators.ts resolveFollowerConstants), and HEADING_ID says α and ζ in words.  Not yet
// robot-tested.
//
// Works for any team and any drive library: nothing here names a team or a robot.
// Pure module (node tests import it): `import type` only from @shared; runtime imports use .ts suffixes.
import type { DriveLocalizerKind, DriveTestKind, HubFacing } from '@shared/protocol';
import { holonomicDrive, targetsFor, type DriveKind, type ProfileId } from '../../tuning/drive/targetMap.ts';
import type { ResultKey } from '../../tuning/drive/order.ts';
import { fitLine, fitThroughOrigin, type LineFit } from '../../tuning/characterize/fit.ts';
import {
  brakingCurve,
  foresightHeadingId,
  foresightTranslationalId,
  headingAlphaText,
  maxVelocity,
  moiEstimate,
  naturalDeceleration,
  resolveFollowerConstants,
  trialStats,
  turnLeverIn,
  type TunerIdentity,
} from '../../tuning/drive/estimators.ts';
import { angularScalar, GOBILDA_POD_TICKS_PER_IN, otosLinearScalar, pedroForwardPodSign, pedroPodOffsets, podPush, rrLateralTicks, spinAccepted, spinPodOffsets, spinSolvable, trackedPointFromSpin } from '../../tuning/drive/push.ts';
import { rr05ResultKey, rr05Targets, rr05Values } from '../../tuning/drive/profiles/rr05.ts';
import { rr1Targets } from '../../tuning/drive/profiles/rr1.ts';
import { deadWheelTrackFactor } from '../../tuning/drive/rrFits.ts';
import { NOMINAL_VOLTS } from '../../tuning/drive/units.ts';
import { theoryCheck } from '../../tuning/drive/push.ts';
import type { DriveCatalogRef } from '../../lib/templateSetup.ts';
import { listText, plural } from '../../lib/text.ts';

// ------------------------------------------------------------------------------------------------ types

/** One value a test measured, in the units its target expects. */
export interface MeasuredValue {
  /** The target map's result name (DriveTarget.result, else its member): "kV", "xPodOffset", "headingFeedback.kP". */
  key: string;
  label: string;
  value: number | string | boolean;
  /** Units as written (the target's own units). */
  units: string;
  /** The value in inches (or in/s, V per in/s), when that reads differently from `value`. */
  inches?: string;
  /** Which estimator produced the written value. */
  estimator: string;
  /** R² of the fit behind it, when there is one. */
  r2?: number;
  /** Spread over trials, as a fraction ((max − min) / mean), when there were several. */
  spread?: number;
  /** Trials or points behind it. */
  n?: number;
  /** A suggestion (RR maxWheelVel, Kinetic maxWheelSpeedIn), not a measured constant. */
  suggestion?: boolean;
}

/** The scatter behind a fit (shown with ScatterFit: box select, E and I, residuals). */
export interface ScatterSpec {
  x: number[];
  y: number[];
  xLabel: string;
  yLabel: string;
  model: 'line' | 'origin';
  slopeLabel?: string;
  interceptLabel?: string;
}

export interface TestAnalysis {
  test: DriveTestKind;
  ok: boolean;
  /** Why nothing can be accepted from this run (one or two sentences); null when ok. */
  reason: string | null;
  values: MeasuredValue[];
  /** The order.ts results this run gives once accepted. */
  produces: ResultKey[];
  /** Kinetic checks and verdicts, one sentence each. */
  notes: string[];
  /** Warnings the student should read before accepting. */
  warnings: string[];
  scatter?: ScatterSpec;
  /** The catalog cross-check (PUSH_FORWARD and VMAX on a starter template with a catalog motor or pod; KR 19). */
  checks?: CatalogCheck[];
  /** Inch and volt values later tests reuse ("inPerTick", "kS.V", "kV.Vin", "kA.Vin2", "trackWidthIn", ...). */
  canon: Record<string, number>;
}

/**
 * A measured value beside the value Kinetic's motor catalog (or the SDK's pod data) gives for the selected hardware
 * (DRIVE-TUNING-SPEC §3.5 "Kinetic thresholds"; FTC backends design FB-L5, KR 19).
 */
export interface CatalogCheck {
  label: string;
  measured: number;
  catalog: number;
  units: string;
  /** The catalog motor or pod id the value came from. */
  basis: string;
  /** Signed fraction, (measured − catalog) / catalog. */
  diff: number;
  /** Over the 5% ticks threshold (THEORY_TOLERANCE): a wrong catalog id, wheel, or pulley.  Speeds are never flagged. */
  flag: boolean;
}

/** What the analysis needs besides the run itself. */
export interface AnalyzeContext {
  profile: ProfileId;
  drive: DriveKind;
  localizer: DriveLocalizerKind | null;
  /** Canonical values accepted earlier or read from the team's code (see TestAnalysis.canon). */
  known?: Record<string, number>;
  /** kinetic.project.json controller.feedforward.units ("power" by default). */
  ffUnits?: 'power' | 'volts';
  /** The IMU orientation the Setup step sends (IMU test). */
  imu?: { logo: HubFacing; usb: HubFacing };
  /** The motor directions the Setup step sends, by corner (DIRECTIONS test). */
  motorDirections?: Partial<Record<'fl' | 'fr' | 'bl' | 'br', 'FORWARD' | 'REVERSE'>>;
  /** The tape-measure distance of a push or an OTOS linear run, in inches (default: the localizer's distance). */
  typedDistanceIn?: number;
  /** The params sent with the test (direction, mode, turns, ...). */
  params?: Record<string, unknown>;
  /** Gains the student typed for FEEDBACK (result key → value). */
  typedGains?: Record<string, number>;
  /** The starter template's catalog values for the PUSH_FORWARD and VMAX cross-check (driveData templateCatalogRef). */
  catalog?: DriveCatalogRef | null;
  /** Variants of this test already accepted this session ("left"), so a result does not ask for one again. */
  doneVariants?: readonly string[];
  /**
   * The team's Pedro Quickstart tuner copy (its ALPHA and fingerprint; pedroAutoTune.ts teamTunerIdentity), which picks
   * the Foresight α values (estimators.ts resolveFollowerConstants).  Absent or null: not identified.
   */
  tuner?: TunerIdentity | null;
}

/** The run: the robot's testResult values and the sample rows. */
export interface TestRun {
  test: DriveTestKind;
  /** testResult.ok */
  ok: boolean;
  /** testResult.message (a stop or fault reason). */
  message?: string | null;
  values: Record<string, unknown>;
  columns: string[] | null;
  rows: number[][];
}

// ------------------------------------------------------------------------------------------------ helpers

/** One column of the sample rows by name, or null when the robot did not send it. */
export function column(run: Pick<TestRun, 'columns' | 'rows'>, name: string): number[] | null {
  const i = run.columns ? run.columns.indexOf(name) : -1;
  if (i < 0) return null;
  return run.rows.map((r) => (i < r.length ? r[i] : NaN));
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : NaN;
}
function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function nums(v: unknown): number[] {
  return Array.isArray(v) ? v.map(num) : [];
}
const finite = Number.isFinite;

/** Significant-figure text for a value ("0.0153", "61.2", "12,345"); "n/a" for a non-number. */
export function fmtValue(v: unknown, sig = 4): string {
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return v;
  if (typeof v !== 'number' || !finite(v)) return 'n/a';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1000) return v.toFixed(0);
  const digits = Math.max(0, sig - 1 - Math.floor(Math.log10(a)));
  return Number(v.toFixed(Math.min(digits, 8))).toString();
}

/** A percentage with one decimal ("1.2%"). */
export function fmtPct(fraction: number): string {
  return finite(fraction) ? `${(fraction * 100).toFixed(1)}%` : 'n/a';
}

function analysis(test: DriveTestKind, partial: Partial<TestAnalysis>): TestAnalysis {
  const values = partial.values ?? [];
  const ok = partial.ok ?? true;
  const notes = [...(partial.notes ?? [])];
  // A run that finished but measures nothing this library stores (Pedro's DECEL on a Road Runner robot) is still a
  // good run: say so instead of refusing it.
  if (ok && values.length === 0 && !partial.reason && !REPORT_ONLY.has(test)) notes.push(NO_TARGET_NOTE);
  return {
    test,
    ok,
    reason: partial.reason ?? null,
    values,
    produces: partial.produces ?? [],
    notes,
    warnings: partial.warnings ?? [],
    scatter: partial.scatter,
    ...(partial.checks?.length ? { checks: partial.checks } : {}),
    canon: partial.canon ?? {},
  };
}

/** One line for a catalog check that is not flagged (a flagged one is in the warnings). */
export function catalogCheckText(c: CatalogCheck): string {
  const u = c.units ? ` ${c.units}` : '';
  if (c.units === 'in/s') {
    return `${c.label}: ${fmtValue(c.measured, 4)}${u}, ${fmtPct(c.measured / c.catalog)} of the free speed ${fmtValue(c.catalog, 4)}${u} from ${c.basis} (catalog).`;
  }
  return `${c.label}: ${fmtValue(c.measured, 4)}${u}; ${c.basis} gives ${fmtValue(c.catalog, 4)} (catalog, ${c.diff >= 0 ? '+' : ''}${fmtPct(c.diff)}).`;
}

/** A ticks check: flagged over 5% (THEORY_TOLERANCE), with a warning that names both numbers. */
function ticksCheck(label: string, measured: number, catalog: number | null | undefined, basis: string, warnings: string[]): CatalogCheck | null {
  if (!(measured > 0) || !(typeof catalog === 'number' && catalog > 0)) return null;
  const { flag } = theoryCheck(measured, catalog);
  const diff = (measured - catalog) / catalog;
  if (flag) {
    warnings.push(
      `${label}: measured ${fmtValue(measured, 4)}, but ${basis} gives ${fmtValue(catalog, 4)} (${diff >= 0 ? '+' : ''}${fmtPct(diff)}). Check the selected motor or pod, the wheel diameter, and the gear ratio.`,
    );
  }
  return { label, measured, catalog, units: 'ticks per in', basis, diff, flag };
}

/** The note on a finished run whose numbers this library has no place for. */
export const NO_TARGET_NOTE = 'This library has no setting for this number, so nothing is written. The result is kept for reference and for later tests.';

/** Tests whose result is a report, not a value: no NO_TARGET_NOTE when they give none. */
const REPORT_ONLY = new Set<DriveTestKind>(['ODOMETRY_CHECK', 'LOCALIZATION', 'FEEDBACK', 'PIDF_LOOP', 'PREDICTIVE_BRAKE', 'CENTRIPETAL', 'OCTOQUAD']);

/**
 * Pedro Pathing 2.x's loop kinds (PIDF_LOOP, PREDICTIVE_BRAKE, CENTRIPETAL) measure values that stay read-only until
 * the 2.x library is checked (held check H3; profiles/pedro2.ts MEASURED_READ_ONLY): the result says so.
 */
export const PEDRO2_READ_ONLY_NOTE =
  'Read-only for now: Kinetic has not checked these settings against the Pedro Pathing 2.x library yet, so it writes nothing. Change them in your code by hand, then run the test again to compare.';

/**
 * Along-track error through Road Runner's own drive: Road Runner follows a time-based reference that Kinetic cannot see,
 * so it measures only the offset from the path (d2-follow's spec gap, item 10 S46).
 */
export const ALONG_NOT_MEASURED = 'Along the path: not measured, because Road Runner follows a time-based target Kinetic cannot see.';

function refused(test: DriveTestKind, reason: string, extra: Partial<TestAnalysis> = {}): TestAnalysis {
  return analysis(test, { ...extra, ok: false, reason, values: [] });
}

const RR = "Road Runner's fit, written";
const PEDRO = "Pedro's estimator, written";
const KINETIC = "Kinetic's fit, written";
const KINETIC_SUGGEST = "Kinetic's suggestion";

/** The robot's own refusal or stop, when the run did not finish. */
function runFailed(run: TestRun): string | null {
  if (run.ok) return null;
  const msg = (run.message || (typeof run.values.error === 'string' ? run.values.error : '') || '').trim();
  return msg || 'The test did not finish.';
}

/** Applied volts per row: the mean of the given power columns (signed) × the battery voltage. */
function appliedVolts(run: TestRun, n: number, pick: (p: number[]) => number): number[] | null {
  const vb = column(run, 'vbatt');
  const ps: number[][] = [];
  for (let i = 0; i < 8; i++) {
    const c = column(run, `p${i}`);
    if (!c) break;
    ps.push(c);
  }
  if (!vb || ps.length === 0) return null;
  const out: number[] = new Array(n);
  for (let r = 0; r < n; r++) {
    const row = ps.map((c) => c[r]);
    const v = finite(vb[r]) && vb[r] > 0 ? vb[r] : NOMINAL_VOLTS;
    out[r] = pick(row) * v;
  }
  return out;
}

const maxPower = (p: number[]) => Math.max(0, ...p.filter(finite));
const meanAbs = (p: number[]) => {
  const f = p.filter(finite);
  return f.length ? f.reduce((s, x) => s + Math.abs(x), 0) / f.length : NaN;
};

/**
 * How many rows there are up to the last one with power. The robot keeps recording at zero power while it coasts and
 * the review prompt waits (up to 20 s); those rows are not part of the test.
 */
function poweredEnd(run: TestRun): number {
  const ps = (run.columns ?? []).flatMap((c, i) => (/^p\d$/.test(c) ? [i] : []));
  if (!ps.length) return run.rows.length;
  let end = run.rows.length;
  while (end > 0 && !ps.some((i) => Math.abs(run.rows[end - 1][i]) > 0)) end--;
  return end;
}

/** Rows to leave out of a ramp fit: RR drops the first sample and the last two of the ramp, which stops at row `end`. */
function trimMask(n: number, end: number): boolean[] {
  return Array.from({ length: n }, (_, i) => i === 0 || i >= end - 2);
}

/** Scatter x values without the rows a fit always leaves out, so the plot's own fit uses the same samples. */
function plotted(x: readonly number[], left: readonly boolean[]): number[] {
  return x.map((v, i) => (left[i] ? NaN : v));
}

/** Combines a trim mask and the student's exclusion (either may be shorter: missing = kept). */
function mergeMask(a: boolean[], b: ArrayLike<boolean> | undefined): boolean[] {
  return a.map((v, i) => v || !!(b && b[i]));
}

function sign(v: unknown): number {
  const n = num(v);
  return n > 0 ? 1 : n < 0 ? -1 : 0;
}

/** Feedforward in the Kinetic follower's units (power per in/s, or volts when the project is in volts mode). */
function kineticFf(voltsValue: number, units: 'power' | 'volts' | undefined): number {
  return units === 'volts' ? voltsValue : voltsValue / NOMINAL_VOLTS;
}
function kineticFfUnits(base: 'per in/s' | 'per in/s²' | '', units: 'power' | 'volts' | undefined): string {
  const u = units === 'volts' ? 'V' : 'power';
  return base ? `${u} ${base}` : u;
}

// ------------------------------------------------------------------------------------------------ per test

const HUB_AXIS_UP: Record<HubFacing, { axis: 'x' | 'y' | 'z'; sign: number } | null> = {
  // The hub's z axis comes out of the logo face: a counter-clockwise turn reads +z when the logo faces up.
  UP: { axis: 'z', sign: 1 },
  DOWN: { axis: 'z', sign: -1 },
  FORWARD: null,
  BACKWARD: null,
  LEFT: null,
  RIGHT: null,
};

function analyzeImu(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const axis = typeof run.values.dominantAxis === 'string' ? run.values.dominantAxis : null;
  const s = sign(run.values.sign);
  if (!axis || !s) return refused('IMU', 'The IMU did not report a turn. Check the IMU name in Setup and run the test again.');
  const turned = Math.abs(num(run.values.turnedRad));
  const notes = [`The hub's ${axis} axis read the counter-clockwise turn as ${s > 0 ? 'positive' : 'negative'}${finite(turned) ? ` over ${fmtValue((turned * 180) / Math.PI, 3)}°` : ''}.`];
  const imu = ctx.imu;
  if (!imu) return refused('IMU', 'Set the hub orientation in Setup first, then run the test again.', { notes });
  const want = HUB_AXIS_UP[imu.logo];
  const consistent = want ? want.axis === axis && want.sign === s : axis !== 'z';
  if (!consistent) {
    const fix =
      axis === 'z'
        ? `Pick logo ${s > 0 ? 'UP' : 'DOWN'} in Setup.`
        : 'The logo faces sideways, forward, or backward: pick the face that matches the robot in Setup.';
    return refused('IMU', `The orientation in Setup (logo ${imu.logo}, USB ${imu.usb}) does not match what the IMU read. ${fix} Then run the test again.`, { notes });
  }
  notes.push(`The orientation in Setup (logo ${imu.logo}, USB ${imu.usb}) matches the turn the IMU read.`);
  const est = 'Kinetic check of the orientation you picked';
  return analysis('IMU', {
    values: [
      { key: 'logoFacingDirection', label: 'Hub logo faces', value: imu.logo, units: '', estimator: est },
      { key: 'usbFacingDirection', label: 'Hub USB ports face', value: imu.usb, units: '', estimator: est },
    ],
    produces: ['imu'],
    notes,
  });
}

const CORNERS = ['fl', 'fr', 'bl', 'br'] as const;

function flip(d: 'FORWARD' | 'REVERSE' | undefined): 'FORWARD' | 'REVERSE' {
  return d === 'REVERSE' ? 'FORWARD' : 'REVERSE';
}

function analyzeDirections(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const motors = Array.isArray(run.values.motors) ? (run.values.motors as unknown[]).map(obj) : [];
  const patterns = obj(run.values.patterns);
  const tank = run.values.tank === true || ctx.drive === 'tank';
  const notes: string[] = [];
  const warnings: string[] = [];
  const values: MeasuredValue[] = [];
  const est = 'Kinetic diagnosis';
  // 1. Each motor alone: its own encoder should count up.
  let encodersOk = true;
  motors.forEach((m, i) => {
    const wheels = nums(m.wheels);
    const own = wheels[i];
    if (!finite(own)) return;
    if (own < 0) {
      encodersOk = false;
      warnings.push(`Motor ${i + 1} ran forward but its encoder counted down: the encoder direction is reversed (or the motor is).`);
    } else if (own === 0) {
      warnings.push(`Motor ${i + 1}'s encoder did not move: check its cable, or the motor is not plugged into the port named in Setup.`);
    }
    const most = num(m.mostMoved);
    if (finite(most) && most !== i) warnings.push(`Motor ${i + 1} moved encoder ${most + 1} the most: two motor ports or names are swapped.`);
  });
  if (motors.length && encodersOk && !warnings.length) notes.push('Each motor moved its own encoder, counting up.');
  // 2. Chassis patterns: forward should go forward, left should go left, the turn should turn counter-clockwise.
  const fwd = obj(patterns.forward);
  const left = obj(patterns.left);
  const turn = obj(patterns.turn);
  const dx = num(fwd.dx);
  const fdh = num(fwd.dh);
  let chassisOk = finite(dx);
  if (finite(dx)) {
    const dirs = ctx.motorDirections ?? {};
    if (dx < 0) {
      chassisOk = false;
      warnings.push('Driving forward moved the robot backward: every motor direction is reversed.');
      for (const c of CORNERS) values.push(dirValue(c, flip(dirs[c]), est));
    } else if (finite(fdh) && Math.abs(fdh) > 0.15) {
      chassisOk = false;
      // The side turning against the drive is reversed: a counter-clockwise turn means the left side ran backward.
      const side = fdh > 0 ? ['fl', 'bl'] : ['fr', 'br'];
      warnings.push(`Driving forward turned the robot ${fdh > 0 ? 'counter-clockwise' : 'clockwise'}: the ${fdh > 0 ? 'left' : 'right'} side's motor directions are reversed.`);
      for (const c of CORNERS) values.push(dirValue(c, side.includes(c) ? flip(dirs[c]) : (dirs[c] ?? 'FORWARD'), est));
    } else {
      notes.push(`Driving forward moved the robot ${fmtValue(dx, 3)} in forward.`);
    }
    if (!tank) {
      const ldy = num(left.dy);
      const ldx = num(left.dx);
      if (finite(ldy) && ldy <= 0) {
        chassisOk = false;
        warnings.push('Strafing left did not move the robot left: one diagonal pair of motors is reversed, or two motors on one side are swapped.');
      } else if (finite(ldy) && finite(ldx) && Math.abs(ldx) > Math.abs(ldy)) {
        chassisOk = false;
        warnings.push('Strafing left moved the robot mostly forward or backward: the front and back motors on one side are swapped.');
      } else if (finite(ldy)) {
        notes.push(`Strafing left moved the robot ${fmtValue(ldy, 3)} in left.`);
      }
    }
    const tdh = num(turn.dh);
    if (finite(tdh) && tdh <= 0) {
      chassisOk = false;
      warnings.push('The counter-clockwise turn pattern turned the robot clockwise (or not at all): check the localizer heading direction.');
    } else if (finite(tdh)) {
      notes.push(`The turn pattern turned the robot ${fmtValue((tdh * 180) / Math.PI, 3)}° counter-clockwise.`);
    }
    if (chassisOk) for (const c of CORNERS) values.push(dirValue(c, dirs[c] ?? 'FORWARD', 'Kinetic check of the directions you set'));
  } else {
    notes.push('The robot was on blocks (or had no pose), so only the encoders were checked.');
  }
  // 3. Pods (odometry): forward should count up on the forward pod, left on the strafe pod.
  const fpods = nums(fwd.pods);
  const lpods = nums(left.pods);
  if (fpods.length >= 1 && finite(fpods[0]) && fpods[0] !== 0) {
    const x = fpods[0] > 0 ? 'FORWARD' : ctx.localizer === 'pinpoint' ? 'REVERSED' : 'REVERSE';
    if (fpods[0] < 0) warnings.push('The forward pod counted down while driving forward: its direction is reversed.');
    // Road Runner names the pods par and perp; Pedro Pathing and the Kinetic follower x and y.
    if (ctx.profile === 'rr1') values.push({ key: 'podDirection.par', label: 'Parallel pod direction', value: x, units: '', estimator: est });
    else values.push({ key: 'podDirection.x', label: 'Forward pod direction', value: x, units: '', estimator: est });
  }
  if (!tank && lpods.length >= 2 && finite(lpods[1]) && lpods[1] !== 0) {
    const y = lpods[1] > 0 ? 'FORWARD' : ctx.localizer === 'pinpoint' ? 'REVERSED' : 'REVERSE';
    if (lpods[1] < 0) warnings.push('The strafe pod counted down while strafing left: its direction is reversed.');
    if (ctx.profile === 'rr1') values.push({ key: 'podDirection.perp', label: 'Perpendicular pod direction', value: y, units: '', estimator: est });
    else values.push({ key: 'podDirection.y', label: 'Strafe pod direction', value: y, units: '', estimator: est });
  }
  const good = encodersOk && (chassisOk || !finite(dx));
  return analysis('DIRECTIONS', {
    ok: values.length > 0 || good,
    reason: values.length > 0 || good ? null : 'Fix the problems below, then run the test again.',
    values,
    produces: good && !warnings.length ? ['directions'] : values.length ? ['directions'] : [],
    notes,
    warnings,
  });
}

function dirValue(c: 'fl' | 'fr' | 'bl' | 'br', d: 'FORWARD' | 'REVERSE', estimator: string): MeasuredValue {
  const label = { fl: 'Front left', fr: 'Front right', bl: 'Back left', br: 'Back right' }[c];
  return { key: `direction.${c}`, label: `${label} motor direction`, value: d, units: '', estimator };
}

function pushDistance(run: TestRun, ctx: AnalyzeContext): number {
  const typed = num(ctx.typedDistanceIn);
  return typed > 0 ? typed : Math.abs(num(run.values.distanceIn));
}

function analyzePush(run: TestRun, ctx: AnalyzeContext, lateral: boolean): TestAnalysis {
  const test: DriveTestKind = lateral ? 'PUSH_LATERAL' : 'PUSH_FORWARD';
  if (run.values.moved === false) return refused(test, 'The robot did not move. Push it slowly and straight, then let go.');
  const dist = pushDistance(run, ctx);
  if (!(dist > 0)) return refused(test, 'Enter the distance you pushed the robot, in inches.');
  const wheels = nums(run.values.wheels);
  const pods = nums(run.values.pods);
  const measured = Math.abs(num(run.values.distanceIn));
  const notes: string[] = [];
  const warnings: string[] = [];
  const values: MeasuredValue[] = [];
  const canon: Record<string, number> = {};
  const checks: CatalogCheck[] = [];
  const typed = num(ctx.typedDistanceIn) > 0;
  if (typed && measured > 0) {
    const err = (measured - dist) / dist;
    notes.push(`The localizer read ${fmtValue(measured, 4)} in against your ${fmtValue(dist, 4)} in (${err >= 0 ? '+' : ''}${fmtPct(err)}).`);
  } else if (measured > 0) {
    notes.push(`Using the localizer's ${fmtValue(measured, 4)} in. Type the tape-measure distance for a better value.`);
  }
  const loc = ctx.localizer ?? 'driveEncoders';
  const usePods = loc === 'deadWheels2' || loc === 'deadWheels3';
  // Road Runner counts a Pinpoint's own pod ticks (its PinpointView encoders and the ramp loggers read the device's raw
  // encoder counts, and RAMP_ANGULAR fits parYTicks and perpXTicks in them), so its inPerTick is per pod tick there.
  const podTicks = usePods || (ctx.profile === 'rr1' && loc === 'pinpoint');
  if (!lateral) {
    let ticks = NaN;
    if (podTicks && pods.length) ticks = loc === 'deadWheels3' && pods.length >= 2 ? (pods[0] + pods[1]) / 2 : pods[0];
    else if (wheels.length) ticks = wheels.reduce((s, x) => s + x, 0) / wheels.length;
    if (finite(ticks) && wheels.length && !podTicks) {
      const mag = wheels.reduce((s, x) => s + Math.abs(x), 0) / wheels.length;
      if (Math.abs(ticks) < 0.25 * mag) return refused(test, 'The forward ticks are near zero: the encoders on one side are probably reversed. Run Directions first.', { notes });
    }
    if (finite(ticks) && ticks < 0) return refused(test, 'The forward ticks went down while pushing forward. Fix the encoder directions (Directions) first.', { notes });
    if (finite(ticks) && ticks > 0) {
      const inPerTick = dist / ticks;
      canon.inPerTick = inPerTick;
      // The catalog cross-check (KR 19): drive-encoder ticks against the drive motor's, pod ticks against the pod's.
      const ref = ctx.catalog;
      if (ref) {
        // Every drive encoder must count (a pod robot may leave some unplugged or reversed): else no drive-encoder check.
        const mags = wheels.map((x) => Math.abs(x));
        const top = mags.length ? Math.max(...mags) : 0;
        const wheelTicks = top > 0 && mags.every((x) => x >= 0.5 * top) ? mags.reduce((sum, x) => sum + x, 0) / mags.length : NaN;
        const podCount = pods.length && (usePods || loc === 'pinpoint') ? (loc === 'deadWheels3' && pods.length >= 2 ? (pods[0] + pods[1]) / 2 : pods[0]) : NaN;
        const c1 = ref.motorId && wheelTicks > 0 ? ticksCheck('Drive encoder ticks per inch', wheelTicks / dist, ref.ticksPerIn, ref.motorId, warnings) : null;
        const c2 = ref.podId && podCount > 0 ? ticksCheck('Pod ticks per inch', podCount / dist, ref.podTicksPerIn, ref.podId, warnings) : null;
        if (c1) checks.push(c1);
        if (c2) checks.push(c2);
      }
      if (ctx.profile === 'rr1') {
        values.push({ key: 'inPerTick', label: 'Inches per tick', value: inPerTick, units: 'in per tick', estimator: RR, inches: `${fmtValue(1 / inPerTick, 4)} ticks per in` });
      } else if (ctx.profile === 'pedro3' && usePods) {
        values.push({ key: 'forwardTicksToInches', label: 'Forward inches per tick', value: inPerTick, units: 'in per tick', estimator: PEDRO });
      } else if (ctx.profile === 'pedro3' && loc === 'pinpoint' && pods.length && pods[0] > 0) {
        notes.push(`The Pinpoint counted ${fmtValue(pods[0] / dist, 4)} ticks per inch; goBILDA pods need no ticksPerUnit.`);
      } else {
        notes.push(`${fmtValue(1 / inPerTick, 4)} encoder ticks per inch.`);
      }
    }
  } else {
    let lateralInPerTick = NaN;
    if (usePods && pods.length >= 2 && pods[pods.length - 1] > 0) lateralInPerTick = dist / pods[pods.length - 1];
    else if (wheels.length === 4) {
      const lt = rrLateralTicks({ leftFront: wheels[0], rightFront: wheels[1], leftBack: wheels[2], rightBack: wheels[3] });
      if (!(lt > 0)) return refused(test, 'The lateral ticks are zero or negative. Push the robot to the left, and check the motor and encoder directions.', { notes });
      lateralInPerTick = dist / lt;
      const fwdTicks = wheels.reduce((s, x) => s + Math.abs(x), 0) / 4;
      const known = num(ctx.known?.inPerTick);
      const ratio = known > 0 ? lateralInPerTick / known : NaN;
      if (finite(ratio)) {
        canon.strafeMultiplier = 1 / ratio;
        if (ratio < 0.6 || ratio > 1.0) warnings.push(`lateralInPerTick is ${fmtValue(ratio, 3)} × inPerTick; 0.6 to 1.0 is typical (strafing slips). Push again and check.`);
      } else if (fwdTicks > 0) {
        canon.strafeMultiplier = lt / (dist / (known > 0 ? known : dist / lt));
      }
    }
    if (finite(lateralInPerTick) && lateralInPerTick > 0) {
      canon.lateralInPerTick = lateralInPerTick;
      if (ctx.profile === 'rr1') values.push({ key: 'lateralInPerTick', label: 'Lateral inches per tick', value: lateralInPerTick, units: 'in per tick', estimator: RR });
      else if (ctx.profile === 'pedro3' && usePods) values.push({ key: 'strafeTicksToInches', label: 'Strafe inches per tick', value: lateralInPerTick, units: 'in per tick', estimator: PEDRO });
      const known = num(ctx.known?.inPerTick);
      if (known > 0 && holonomicDrive(ctx.drive)) {
        const m = known / lateralInPerTick;
        canon.strafeMultiplier = m;
        if (ctx.profile === 'kinetic' || ctx.profile === 'measure') {
          values.push({ key: 'strafeMultiplier', label: 'Strafe multiplier', value: m, units: '', estimator: KINETIC, inches: `Strafing needs ${fmtValue(m, 3)} × the wheel travel of driving` });
        }
      }
    }
  }
  if (!values.length && !notes.length) return refused(test, 'No encoder moved during the push. Check the encoder cables and names in Setup.');
  return analysis(test, {
    ok: true,
    values,
    produces: lateral ? ['lateralInPerTick'] : ['inPerTick'],
    notes,
    warnings,
    checks,
    canon,
  });
}

function analyzeSpin(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const reading = { x: num(run.values.dx), y: num(run.values.dy), headingChange: num(run.values.dh) };
  if (![reading.x, reading.y, reading.headingChange].every(finite)) return refused('SPIN_OFFSETS', 'The localizer did not report the spin. Check the localizer in Setup.');
  if (!spinAccepted(reading)) {
    return refused('SPIN_OFFSETS', `The robot turned ${fmtValue((Math.abs(reading.headingChange) * 180) / Math.PI, 3)}°; at least 175° is needed. Run it again and let it finish the half turn.`);
  }
  if (!spinSolvable(reading)) return refused('SPIN_OFFSETS', 'The robot turned close to a whole turn, so the offsets cannot be solved. Run it again and stop after a half turn.');
  const notes: string[] = [];
  const values: MeasuredValue[] = [];
  const canon: Record<string, number> = {};
  if (ctx.localizer === 'otos') {
    const exact = trackedPointFromSpin(reading);
    values.push({ key: 'xOffset', label: 'OTOS x offset', value: exact.px, units: 'in', estimator: KINETIC });
    values.push({ key: 'yOffset', label: 'OTOS y offset', value: exact.py, units: 'in', estimator: KINETIC });
  } else {
    const r = spinPodOffsets([reading]);
    if (!r.ok) return refused('SPIN_OFFSETS', r.reason ?? 'The offsets could not be solved. Run the spin again.');
    // Solved for the heading change the localizer measured (a powered spin stops past 180°), for every profile; Pedro's
    // own tuner halves the displacement, which assumes exactly 180°, so that value is shown as a check.
    const fwd = r.offsets.forwardPodLateral;
    const str = r.offsets.strafePodForward;
    // Pedro's two-wheel localizer subtracts xPodOffset·Δθ from the forward pod, so it wants minus the lateral position
    // (push.ts pedroPodOffsets); every other localizer and profile takes the position itself. canon keeps the meaning.
    const pedro = ctx.profile === 'pedro3';
    const written = pedro ? pedroPodOffsets(r.offsets, ctx.localizer) : { xPodOffset: fwd, yPodOffset: str };
    const flipped = pedro && pedroForwardPodSign(ctx.localizer) < 0;
    values.push({
      key: 'xPodOffset',
      label: 'Forward pod offset',
      value: written.xPodOffset,
      units: 'in',
      estimator: KINETIC,
      inches: flipped ? 'Positive = right of center' : 'Positive = left of center',
    });
    values.push({ key: 'yPodOffset', label: 'Strafe pod offset', value: written.yPodOffset, units: 'in', estimator: KINETIC, inches: 'Positive = forward of center' });
    canon.xPodOffset = fwd;
    canon.yPodOffset = str;
    notes.push(`Solved for the measured ${fmtValue((reading.headingChange * 180) / Math.PI, 4)}° turn, not an assumed 180°.`);
    if (flipped) {
      notes.push(
        `The forward pod is ${fmtValue(Math.abs(fwd), 3)} in ${fwd >= 0 ? 'left' : 'right'} of center. Pedro's two-wheel localizer subtracts the forward pod offset times the turn, so its offset is positive right of center: the opposite of Pinpoint's sign.`,
      );
    }
    if (pedro) {
      // Pedro's own tuners, Pinpoint and two-wheel alike, show (−y/2, −x/2) of the displacement (push.ts
      // pedroPodOffsets), so the check is shown as Pedro shows it; on two-wheel its forward value is the opposite sign.
      const half = r.halfTurn;
      const shown = `${fmtValue(half.forwardPodLateral, 3)} in and ${fmtValue(half.strafePodForward, 3)} in`;
      notes.push(
        flipped
          ? `Pedro's two-wheel tuner, which assumes exactly 180°, would show ${shown}. It uses Pinpoint's sign for the forward pod, which Pedro's two-wheel localizer reads the other way, so Kinetic's value is the one to write.`
          : `Pedro's tuner, which assumes exactly 180°, would show ${shown}.`,
      );
    }
  }
  return analysis('SPIN_OFFSETS', { values, produces: ['podOffsets'], notes, canon });
}

function analyzeOtos(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const mode = typeof run.values.mode === 'string' ? run.values.mode : 'angular';
  const values: MeasuredValue[] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  if (mode === 'angular') {
    const turns = num(ctx.params?.turns ?? run.values.turns);
    const acc = num(run.values.accumulatedRad);
    const imu = num(run.values.imuTurnedRad);
    const realTurns = imu > 0 && !(turns > 0) ? Math.abs(imu) / (2 * Math.PI) : turns;
    if (!(realTurns > 0) || !finite(acc) || acc === 0) return refused('OTOS', 'The OTOS did not report a turn. Turn the robot the number of full turns you set, then press STOP.');
    const s = angularScalar(realTurns, acc);
    values.push({ key: 'angularScalar', label: 'OTOS angular scalar', value: s, units: '', estimator: "SparkFun's formula, written" });
    if (imu > 0) notes.push(`The hub IMU counted ${fmtValue(imu / (2 * Math.PI), 4)} turns.`);
    if (s < 0.872 || s > 1.127) warnings.push('The scalar is outside 0.872 to 1.127: check the turn count and run it again.');
  } else if (mode === 'linear') {
    const measured = Math.abs(num(run.values.distanceIn));
    const actual = num(ctx.typedDistanceIn);
    if (!(actual > 0)) return refused('OTOS', 'Type the tape-measure distance you pushed, in inches.');
    if (!(measured > 0)) return refused('OTOS', 'The OTOS did not report a distance. Push the robot along the lane, then let go.');
    const s = otosLinearScalar(actual, measured);
    values.push({ key: 'linearScalar', label: 'OTOS linear scalar', value: s, units: '', estimator: "SparkFun's formula, written" });
    notes.push("Road Runner's docs state the inverse ratio; Kinetic writes actual / measured, as SparkFun and Pedro do.");
    if (s < 0.872 || s > 1.127) warnings.push('The scalar is outside 0.872 to 1.127: measure again.');
  } else {
    return refused('OTOS', 'This OTOS mode is shown for reference only in this version.');
  }
  return analysis('OTOS', { values, produces: ['otos'], notes, warnings });
}

/** The power, velocity, and volts series of a ramp, with the trim and the student's exclusion applied. */
function rampSeries(run: TestRun, axis: 'forward' | 'lateral' | 'angular') {
  const n = run.rows.length;
  const end = poweredEnd(run);
  const v = column(run, axis === 'forward' ? 'vx' : axis === 'lateral' ? 'vy' : 'w')?.map((x, i) => (i < end ? x : NaN));
  const volts = appliedVolts(run, n, axis === 'angular' ? meanAbs : axis === 'lateral' ? meanAbs : maxPower);
  return { n, end, v, volts };
}

/** A ramp point slower than this (in/s) counts as not moving: STANDSTILL_MIN_IN_S or this fraction of the top speed. */
export const STANDSTILL_MIN_IN_S = 0.5;
export const STANDSTILL_FRACTION = 0.02;

/**
 * Ramp points where the robot was not moving yet (DRIVE-TUNING-SPEC §3.5 RAMP_FORWARD): a forward speed at or below
 * max(0.5 in/s, 2% of the run's top speed), or not a number. Before the power passes kS the robot stands still at any
 * voltage up to kS, so those points sit on the voltage axis below the line and tilt the fit (kV about 6% high on the
 * simulator).
 */
export function standstillMask(v: ArrayLike<number>): boolean[] {
  const limit = standstillLimit(v);
  return Array.from(v, (x) => !(x > limit));
}

/** The speed (in/s) at or below which standstillMask calls a point not moving. */
export function standstillLimit(v: ArrayLike<number>): number {
  let top = 0;
  for (let i = 0; i < v.length; i++) if (finite(v[i]) && v[i] > top) top = v[i];
  return Math.max(STANDSTILL_MIN_IN_S, STANDSTILL_FRACTION * top);
}

function analyzeRampForward(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  const { n, end, v, volts } = rampSeries(run, 'forward');
  if (!v || !volts || end < 5) return refused('RAMP_FORWARD', 'Too few samples were recorded. Run the ramp again on a longer lane.');
  const trim = trimMask(n, end);
  const still = standstillMask(v);
  const stillKept = still.filter((s, i) => s && !trim[i] && !(exclude && exclude[i])).length;
  // Road Runner's page fits every point unless the student excludes some (parity); the others leave out the points
  // before the robot moved, automatically.
  const rr = ctx.profile === 'rr1';
  const kept = mergeMask(trim, exclude);
  const mask = rr ? kept : kept.map((m, i) => m || still[i]);
  const fit = fitLine(v, volts, { exclude: mask });
  const scatter: ScatterSpec = { x: plotted(v, rr ? trim : trim.map((m, i) => m || still[i])), y: volts, xLabel: 'Velocity (in/s)', yLabel: 'Applied voltage (V)', model: 'line', slopeLabel: 'kV', interceptLabel: 'kS' };
  // Every kept point standing still (or driving backward): say so, not that the fit had too few points.
  if (!rr && !still.some((s, i) => !s && !kept[i])) return refused('RAMP_FORWARD', 'The robot did not drive forward. Check the directions and run the ramp again.', { scatter: { ...scatter, x: v } });
  if (!fit.ok) return refused('RAMP_FORWARD', fit.reason ?? 'The fit failed.', { scatter });
  if (!(fit.slope > 0)) return refused('RAMP_FORWARD', 'The velocity did not rise with power (kV is not positive). Check the directions and run the ramp again.', { scatter });
  const a = rampValues('RAMP_FORWARD', fit, ctx, scatter, ['kS', 'kV']);
  if (stillKept > 0) {
    a.notes.push(
      rr
        ? `${stillKept} ${stillKept === 1 ? 'point was' : 'points were'} recorded before the robot started moving. Road Runner's tuning page keeps them, and they raise kV and lower kS: drag a box around them on the scatter and press E to leave them out.`
        : `Left out ${plural(stillKept, 'point')} from before the robot started moving (${fmtValue(standstillLimit(v), 2)} in/s or slower).`,
    );
  }
  return a;
}

/** kS and kV from a volts-vs-in/s line, in the profile's units. */
function rampValues(test: DriveTestKind, fit: LineFit, ctx: AnalyzeContext, scatter: ScatterSpec, produces: ResultKey[]): TestAnalysis {
  const kS = fit.intercept;
  const kV = fit.slope;
  const warnings: string[] = [];
  // Only Road Runner keeps the standstill points (analyzeRampForward); the others already leave them out.
  if (kS < 0)
    warnings.push(
      ctx.profile === 'rr1'
        ? 'kS came out negative. Exclude the points before the robot started moving and check again.'
        : 'kS came out negative. Look for points off the line on the scatter, exclude them, and check again.',
    );
  const values: MeasuredValue[] = [];
  const canon: Record<string, number> = { 'kS.V': kS, 'kV.Vin': kV };
  const inches = `${fmtValue(kS, 3)} V + ${fmtValue(kV, 4)} V per in/s`;
  if (ctx.profile === 'rr1') {
    const ipt = num(ctx.known?.inPerTick);
    if (!(ipt > 0)) return refused(test, 'Road Runner needs inches per tick first (Forward push, or the value in your code).', { scatter });
    values.push({ key: 'kS', label: 'kS (static)', value: kS, units: 'V', estimator: RR, r2: fit.r2, n: fit.n, inches });
    values.push({ key: 'kV', label: 'kV (velocity)', value: kV * ipt, units: 'V per tick/s', estimator: RR, r2: fit.r2, n: fit.n, inches });
  } else if (ctx.profile === 'kinetic' || ctx.profile === 'measure') {
    values.push({ key: 'kS', label: 'kStatic', value: kineticFf(kS, ctx.ffUnits), units: kineticFfUnits('', ctx.ffUnits), estimator: KINETIC, r2: fit.r2, n: fit.n, inches });
    values.push({ key: 'kV', label: 'kV (velocity)', value: kineticFf(kV, ctx.ffUnits), units: kineticFfUnits('per in/s', ctx.ffUnits), estimator: KINETIC, r2: fit.r2, n: fit.n, inches });
  } else if (ctx.profile === 'rr05') {
    // Road Runner 0.5.x keeps the feedforward in power units: withRr05Values adds kStatic and kV from the canonical volts.
  } else {
    values.push({ key: 'kS', label: 'kS (static)', value: kS, units: 'V', estimator: KINETIC, r2: fit.r2, n: fit.n });
    values.push({ key: 'kV', label: 'kV (velocity)', value: kV, units: 'V per in/s', estimator: KINETIC, r2: fit.r2, n: fit.n });
  }
  return analysis(test, { values, produces, notes: [`R² ${fmtValue(fit.r2, 4)} over ${fit.n} points.`], warnings, scatter, canon });
}

function analyzeRampLateral(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  const kS = num(ctx.known?.['kS.V']);
  const kV = num(ctx.known?.['kV.Vin']);
  if (!(kV > 0) || !finite(kS)) return refused('RAMP_LATERAL', 'Needs kS and kV from the forward ramp first.');
  const { n, end, v, volts } = rampSeries(run, 'lateral');
  if (!v || !volts || end < 5) return refused('RAMP_LATERAL', 'Too few samples were recorded. Run the ramp again.');
  // x: the forward speed the same voltage would give; y: the measured lateral speed.  Slope = lateral efficiency.
  const x = volts.map((V) => Math.max(0, (V - kS) / kV));
  const left = trimMask(n, end).map((m, i) => m || !(x[i] > 0));
  const fit = fitThroughOrigin(x, v, { exclude: mergeMask(left, exclude) });
  const scatter: ScatterSpec = { x: plotted(x, left), y: v, xLabel: 'Forward-equivalent speed (in/s)', yLabel: 'Lateral speed (in/s)', model: 'origin', slopeLabel: 'Efficiency' };
  if (!fit.ok || !(fit.slope > 0)) return refused('RAMP_LATERAL', fit.reason ?? 'The robot did not strafe left. Check the directions.', { scatter });
  const eff = fit.slope;
  const values: MeasuredValue[] = [];
  const canon: Record<string, number> = { strafeEfficiency: eff, strafeMultiplier: 1 / eff };
  const ipt = num(ctx.known?.inPerTick);
  if (ctx.profile === 'rr1') {
    if (!(ipt > 0)) return refused('RAMP_LATERAL', 'Road Runner needs inches per tick first.', { scatter });
    values.push({ key: 'lateralInPerTick', label: 'Lateral inches per tick', value: eff * ipt, units: 'in per tick', estimator: RR, r2: fit.r2, n: fit.n });
    canon.lateralInPerTick = eff * ipt;
  } else {
    values.push({ key: 'strafeMultiplier', label: 'Strafe multiplier', value: 1 / eff, units: '', estimator: KINETIC, r2: fit.r2, n: fit.n, inches: `Strafing reaches ${fmtPct(eff)} of the forward speed` });
  }
  const negs = v.filter((x) => x < 0);
  const big = Math.max(...v.map((x) => Math.abs(x)).filter(finite));
  const warnings = negs.length && Math.abs(Math.min(...negs)) > 0.2 * big ? ['The lateral speed went negative for part of the run: check the strafe pod direction.'] : [];
  return analysis('RAMP_LATERAL', { values, produces: ['lateralInPerTick'], notes: [`Strafing reaches ${fmtPct(eff)} of the forward speed.`], warnings, scatter, canon });
}

function analyzeRampAngular(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  const n = run.rows.length;
  const end = poweredEnd(run);
  const w = column(run, 'gz') ?? column(run, 'w');
  const volts = appliedVolts(run, n, meanAbs);
  if (!w || !volts || end < 5) return refused('RAMP_ANGULAR', 'Too few samples were recorded. Run the ramp again.');
  const values: MeasuredValue[] = [];
  const canon: Record<string, number> = {};
  const notes: string[] = [];
  const produces: ResultKey[] = [];
  let kS = num(ctx.known?.['kS.V']);
  let kV = num(ctx.known?.['kV.Vin']);
  const ipt = num(ctx.known?.inPerTick);
  const tank = ctx.drive === 'tank';
  const rr = ctx.profile === 'rr1';
  // Road Runner: the track width its kinematics turn with (×1 mecanum, ×2 tank; rrFits deadWheelTrackFactor), from RR
  // core's Kinematics.kt: MecanumKinematics wheels at ω × trackWidth, TankKinematics sides at ω × 0.5 × trackWidth.
  // RR's own dead-wheel page (road-runner-ftc web/tuning/common.ts loadDeadWheelAngularRampRegression) multiplies by
  // ×2 mecanum and ×1 tank instead, so it shows twice this value on mecanum and half on tank (the rrPage note). Others fit
  // the turn radius r (×1: one wheel's surface speed against the turn rate) and turn it into the track width Kinetic's
  // own drive turns with: tank wheels at ω × trackWidth / 2 (KineticDrivetrains.tank), so 2r; mecanum wheels at
  // ω × (trackWidth + wheelbase) / 2 (KineticMecanum), so 2r − wheelbase.
  const factor = rr ? deadWheelTrackFactor(holonomicDrive(ctx.drive) ? 'mecanum' : 'tank') : 1;
  const base = trimMask(n, end);
  // Road Runner with drive encoders: kS and kV come from this ramp (wheel speed against volts).
  const vels = [0, 1, 2, 3].map((i) => column(run, `vel${i}`));
  if (ctx.profile === 'rr1' && (ctx.localizer ?? 'driveEncoders') === 'driveEncoders' && vels.every(Boolean)) {
    if (!(ipt > 0)) return refused('RAMP_ANGULAR', 'Road Runner needs inches per tick first (Forward push).');
    // Wheel order fl, fr, bl, br: the left side runs backward in a counter-clockwise spin.
    const wheelIn = run.rows.map((_, r) => ((Math.abs(vels[0]![r]) + Math.abs(vels[1]![r]) + Math.abs(vels[2]![r]) + Math.abs(vels[3]![r])) / 4) * ipt);
    const fit = fitLine(wheelIn, volts, { exclude: mergeMask(base, exclude) });
    if (fit.ok && fit.slope > 0) {
      kS = fit.intercept;
      kV = fit.slope;
      values.push({ key: 'kS', label: 'kS (static)', value: kS, units: 'V', estimator: RR, r2: fit.r2, n: fit.n });
      values.push({ key: 'kV', label: 'kV (velocity)', value: kV * ipt, units: 'V per tick/s', estimator: RR, r2: fit.r2, n: fit.n });
      canon['kS.V'] = kS;
      canon['kV.Vin'] = kV;
      produces.push('kS', 'kV');
    }
  }
  if (!(kV > 0) || !finite(kS)) return refused('RAMP_ANGULAR', 'Needs kS and kV from the forward ramp first.');
  // Track width: the wheel surface speed the voltage gives, × factor, against the turn rate.
  const y = volts.map((V) => (Math.max(0, V - kS) / kV) * factor);
  const x = w.map((v) => Math.abs(v));
  const left = base.map((m, i) => m || !(x[i] > 0.05));
  const fit = fitThroughOrigin(x, y, { exclude: mergeMask(left, exclude) });
  const scatter: ScatterSpec = {
    x: plotted(x, left),
    y,
    xLabel: 'Turn rate (rad/s)',
    yLabel: factor === 1 ? 'Wheel speed (in/s)' : `Wheel speed × ${factor} (in/s)`,
    model: 'origin',
    slopeLabel: rr ? 'Track width' : 'Turn radius',
  };
  if (!fit.ok || !(fit.slope > 0)) return refused('RAMP_ANGULAR', fit.reason ?? 'The robot did not turn. Check the directions.', { scatter });
  let tw = fit.slope;
  const kineticNotes: string[] = [];
  if (!rr) {
    const radius = fit.slope;
    const radiusNote = `Turn radius ${fmtValue(radius, 4)} in (R² ${fmtValue(fit.r2, 4)}).`;
    if (ctx.profile === 'rr05') {
      // Road Runner 0.5.x's TRACK_WIDTH comes from the turn radius itself (× 1 mecanum, × 2 tank; withRr05Values), so it
      // needs no wheelbase, whatever the project states, and the Kinetic track width is not shown beside it.
      tw = NaN;
    } else if (tank) {
      tw = 2 * radius;
      kineticNotes.push('Kinetic turns a tank robot with track width / 2, so the track width is twice the turn radius.');
    } else {
      const wb = num(ctx.known?.wheelbaseIn);
      if (!(wb > 0))
        return refused('RAMP_ANGULAR', "Set the Wheelbase in the Auto Builder's Project settings (Robot tab) first: Kinetic turns a mecanum robot with (track width + wheelbase) / 2.", { scatter, notes: [radiusNote] });
      // An X-drive turns about its half diagonal (KineticProject.effectiveRadiusIn): radius² = (tw / 2)² + (wb / 2)².
      const xdrive = ctx.drive === 'xdrive';
      tw = xdrive ? (2 * radius > wb ? Math.sqrt(4 * radius * radius - wb * wb) : NaN) : 2 * radius - wb;
      if (!(tw > 0))
        return refused('RAMP_ANGULAR', `The Wheelbase (${fmtValue(wb, 4)} in) is at least twice the turn radius, so it looks wrong. Check it in the Auto Builder's Project settings (Robot tab).`, { scatter, notes: [radiusNote] });
      kineticNotes.push(
        xdrive
          ? `Kinetic turns an X-drive about its half diagonal, so the track width shown is √((2 × turn radius)² − wheelbase²), with the wheelbase ${fmtValue(wb, 4)} in.`
          : `Kinetic turns a mecanum robot with (track width + wheelbase) / 2, so the track width shown is twice the turn radius minus the wheelbase (${fmtValue(wb, 4)} in).`,
      );
    }
    canon.turnRadiusIn = radius;
    kineticNotes.unshift(radiusNote);
  }
  if (finite(tw)) canon.trackWidthIn = tw;
  produces.push('trackWidth');
  if (rr) {
    if (ipt > 0) values.push({ key: 'trackWidthTicks', label: 'Track width', value: tw / ipt, units: 'ticks', estimator: RR, r2: fit.r2, n: fit.n, inches: `${fmtValue(tw, 4)} in` });
  } else if (finite(tw)) {
    values.push({ key: 'trackWidthIn', label: 'Track width', value: tw, units: 'in', estimator: KINETIC, r2: fit.r2, n: fit.n, inches: `Turn radius ${fmtValue(fit.slope, 4)} in` });
  }
  // Three dead wheels, any profile: the parallel pods' lateral separation, which the robot's heading without the IMU
  // divides by (setupModel.headingLengths). Each pod moves at −y·ω; the left pod and the right pod sit on either side
  // of the center, so the separation is the sum of the two slopes' sizes whatever each pod's raw direction.
  if (ctx.localizer === 'deadWheels3' && ipt > 0) {
    const p0 = column(run, 'podv0');
    const p1 = column(run, 'podv1');
    if (p0 && p1) {
      const wz = column(run, 'gz') ?? w;
      const f0 = fitThroughOrigin(wz, p0, { exclude: mergeMask(base, exclude) });
      const f1 = fitThroughOrigin(wz, p1, { exclude: mergeMask(base, exclude) });
      const sep = (Math.abs(f0.slope) + Math.abs(f1.slope)) * ipt;
      if (f0.ok && f1.ok && sep > 0) canon.parSeparationIn = sep;
    }
  }
  // Dead-wheel positions (Road Runner): each pod's speed against the turn rate (signs: rrWheelSign.test.mjs).
  const podv = [0, 1, 2].map((i) => column(run, `podv${i}`)).filter((c): c is number[] => !!c);
  if (ctx.profile === 'rr1' && podv.length >= 2 && (ctx.localizer === 'deadWheels2' || ctx.localizer === 'deadWheels3' || ctx.localizer === 'pinpoint')) {
    const wz = column(run, 'gz') ?? w;
    const podFit = (c: number[]) => fitThroughOrigin(wz, c, { exclude: mergeMask(base, exclude) });
    // Physically a parallel pod at y (left positive) moves at −y·ω and a perpendicular pod at x (forward positive) at
    // x·ω. The written value is each pod's slope against ω, as Road Runner's own tuning page writes it (master_common.ts
    // loadDeadWheelAngularRampRegression), because RR's localizers read the parallel pods as par = vx + parYTicks·ω:
    // TwoDeadWheelLocalizer's x = par − parYTicks·Δθ, ThreeDeadWheelLocalizer's heading = (par0 − par1) /
    // (par0YTicks − par1YTicks), and both read the perpendicular pod as perp = vy + perpXTicks·ω. So RR's "y position" is
    // minus the pod's lateral position. Pinpoint is the exception: PinpointLocalizer hands parYTicks straight to
    // GoBildaPinpointDriver.setOffsets as the X pod offset, which goBILDA documents as left of center positive (the
    // pod's lateral position, the same convention Pedro Pathing uses), so its parallel pod is written as −slope. Its
    // perpendicular pod is the Y pod offset, forward positive, the slope itself.
    const pinpoint = ctx.localizer === 'pinpoint';
    const names: [string, string, number][] =
      ctx.localizer === 'deadWheels3'
        ? [
            ['par0YTicks', 'Parallel wheel 0 y', 1],
            ['par1YTicks', 'Parallel wheel 1 y', 1],
            ['perpXTicks', 'Perpendicular wheel x', 1],
          ]
        : pinpoint
          ? [
              // A Pinpoint has pods, as the rr1 profile's PinpointLocalizer targets call them; dead wheels are wheels.
              ['parYTicks', 'Parallel pod y', -1],
              ['perpXTicks', 'Perpendicular pod x', 1],
            ]
          : [
              ['parYTicks', 'Parallel wheel y', 1],
              ['perpXTicks', 'Perpendicular wheel x', 1],
            ];
    names.forEach(([key, label, s], i) => {
      const c = podv[i];
      if (!c) return;
      const f = podFit(c);
      if (f.ok) values.push({ key, label, value: s * f.slope, units: 'ticks', estimator: RR, r2: f.r2, n: f.n });
    });
    if (values.some((v) => /Ticks$/.test(v.key) && v.key !== 'trackWidthTicks')) produces.push('wheelPositions');
    notes.push(
      pinpoint
        ? "Pod positions (ticks): the parallel pod's y is goBILDA's X pod offset, left of center positive, so it is minus the pod's slope against the turn rate; the perpendicular pod's x is its slope. Road Runner's own tuning page shows the parallel pod's slope itself, the opposite sign."
        : "Wheel positions (ticks): each wheel's slope against the turn rate, as Road Runner's own tuning page shows it, so a parallel wheel's y is minus its distance left of center.",
    );
  }
  // Road Runner on dead wheels, Pinpoint, or OTOS: RR's own tuning page fits (V − kS) / kV × 2 (mecanum) or × 1 (tank)
  // against ω, where Kinetic uses × 1 and × 2 (RR's kinematics), so the page shows twice Kinetic's value on mecanum and
  // half on tank. Pinned against RR's page formula in tests/drive/driveSigns.test.mjs.
  const rrPage =
    ctx.profile === 'rr1' && !!ctx.localizer && ctx.localizer !== 'driveEncoders'
      ? [`Road Runner's own tuning page shows ${tank ? 'half' : 'twice'} this track width for dead wheels; Kinetic's value matches how Road Runner turns the robot.`]
      : [];
  if (rr) notes.unshift(`Track width ${fmtValue(tw, 4)} in (R² ${fmtValue(fit.r2, 4)}).`, ...rrPage);
  else notes.unshift(...kineticNotes, ...(finite(tw) ? [`Track width ${fmtValue(tw, 4)} in.`] : []));
  return analysis('RAMP_ANGULAR', { values, produces, notes, scatter, canon });
}

function analyzeFfCheck(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  if (isFfTurn(run, ctx)) return analyzeFfTurn(run, ctx, exclude);
  const n = run.rows.length;
  const ra = column(run, 'ra');
  const rv = column(run, 'rv');
  const mv = column(run, 'mv') ?? column(run, 'vx');
  const volts = appliedVolts(run, n, (p) => {
    const f = p.filter(finite);
    return f.length ? f.reduce((s, x) => s + x, 0) / f.length : NaN;
  });
  const kS = num(ctx.known?.['kS.V']);
  const kV = num(ctx.known?.['kV.Vin']);
  const passes = Array.isArray(run.values.passes) ? (run.values.passes as unknown[]).map(obj) : [];
  const notes = passes.map((p, i) => `Pass ${i + 1}: RMS velocity error ${fmtValue(num(p.rmsVelocityError), 3)} in/s, peak ${fmtValue(num(p.peakVelocityError), 3)} in/s.`);
  if (!ra || !rv || !mv || !volts || n < 5) return refused('FF_CHECK', 'Too few samples were recorded. Run the check again.', { notes });
  if (!(kV > 0) || !finite(kS)) return refused('FF_CHECK', 'Needs kS and kV from a ramp first.', { notes });
  // kA: residual voltage (V − kS·sgn(v) − kV·v) against the reference acceleration, through the origin.
  const resid = run.rows.map((_, r) => volts[r] - kS * Math.sign(rv[r]) - kV * mv[r]);
  // A check that ends at its time cap keeps recording its last reference acceleration at zero power.
  const end = poweredEnd(run);
  const left = ra.map((a, r) => r >= end || !(Math.abs(a) > 1));
  const fit = fitThroughOrigin(ra, resid, { exclude: mergeMask(left, exclude) });
  const scatter: ScatterSpec = { x: plotted(ra, left), y: resid, xLabel: 'Reference acceleration (in/s²)', yLabel: 'Residual voltage (V)', model: 'origin', slopeLabel: 'kA' };
  if (!fit.ok) return refused('FF_CHECK', fit.reason ?? 'The kA fit failed.', { notes, scatter });
  const kA = Math.max(0, fit.slope);
  const values: MeasuredValue[] = [];
  const inches = `${fmtValue(kA, 4)} V per in/s²`;
  if (ctx.profile === 'rr1') {
    const ipt = num(ctx.known?.inPerTick);
    if (!(ipt > 0)) return refused('FF_CHECK', 'Road Runner needs inches per tick first.', { notes, scatter });
    values.push({ key: 'kA', label: 'kA (acceleration)', value: kA * ipt, units: 'V per tick/s²', estimator: "Kinetic's residual fit, written", r2: fit.r2, n: fit.n, inches });
  } else if (ctx.profile === 'kinetic' || ctx.profile === 'measure') {
    values.push({ key: 'kA', label: 'kA (acceleration)', value: kineticFf(kA, ctx.ffUnits), units: kineticFfUnits('per in/s²', ctx.ffUnits), estimator: "Kinetic's residual fit, written", r2: fit.r2, n: fit.n, inches });
  } else if (ctx.profile === 'rr05') {
    // Road Runner 0.5.x: withRr05Values adds kA in power units from the canonical volts.
  } else {
    values.push({ key: 'kA', label: 'kA (acceleration)', value: kA, units: 'V per in/s²', estimator: KINETIC, r2: fit.r2, n: fit.n });
  }
  if (fit.slope < 0) notes.push('The fit gave a negative kA; Kinetic uses 0.');
  return analysis('FF_CHECK', { values, produces: ['kA'], notes, scatter, canon: { 'kA.Vin2': kA } });
}

/** True for a run of FF_CHECK's turn variant (the library's result says so; the params and the columns agree). */
export function isFfTurn(run: Pick<TestRun, 'values' | 'columns'>, ctx?: Pick<AnalyzeContext, 'params'>): boolean {
  return run.values.variant === 'turn' || ctx?.params?.variant === 'turn' || !!run.columns?.includes('rw');
}

/** The turn command of each sample, as a power: mecanum (−fl + fr − bl + br) / 4; tank (right − left) / 2. */
function turnPowers(run: TestRun, n: number, tank: boolean): number[] | null {
  const ps: number[][] = [];
  for (let i = 0; i < 8; i++) {
    const c = column(run, `p${i}`);
    if (!c) break;
    ps.push(c);
  }
  if (ps.length < 2 || (!tank && ps.length !== 4)) return null;
  const out: number[] = new Array(n);
  const half = ps.length / 2;
  for (let r = 0; r < n; r++) {
    if (tank) {
      let left = 0;
      let right = 0;
      for (let i = 0; i < ps.length; i++) {
        if (i < half) left += ps[i][r] / half;
        else right += ps[i][r] / (ps.length - half);
      }
      out[r] = (right - left) / 2;
    } else {
      out[r] = (-ps[0][r] + ps[1][r] - ps[2][r] + ps[3][r]) / 4;
    }
  }
  return out;
}

function rms(xs: readonly number[]): number {
  const f = xs.filter(finite);
  return f.length ? Math.sqrt(f.reduce((s, x) => s + x * x, 0) / f.length) : NaN;
}

/**
 * FF_CHECK turn variant (§3.5, §3.6 "Angular kA, MOI"): the residual volts V − kS·sgn(ω) − kV·(ω × lever), with V the
 * turn command times the battery, regressed through the origin on the reference wheel-surface angular acceleration
 * (α × lever), as the linear check fits kA.  The RMS angular velocity error is shown before (as run) and after (with the
 * fitted kA in place of the one applied, estimated as (kA fit − kA applied)·α / kV).  The MOI follows from the linear
 * kA and the robot's mass (moiEstimate).
 */
function analyzeFfTurn(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  const n = run.rows.length;
  const rw = column(run, 'rw');
  const rwa = column(run, 'rwa');
  const mw = column(run, 'mw') ?? column(run, 'w');
  const vb = column(run, 'vbatt');
  const tank = ctx.drive === 'tank';
  const tp = turnPowers(run, n, tank);
  const passes = Array.isArray(run.values.passes) ? (run.values.passes as unknown[]).map(obj) : [];
  const notes = passes.map((p, i) => `Pass ${i + 1}: RMS angular velocity error ${fmtValue(num(p.rmsAngularVelocityError), 3)} rad/s, peak ${fmtValue(num(p.peakAngularVelocityError), 3)} rad/s.`);
  if (!rw || !rwa || !mw || !tp || n < 5) return refused('FF_CHECK', 'Too few samples were recorded. Run the turn check again.', { notes });
  const kS = num(ctx.known?.['kS.V']);
  const kV = num(ctx.known?.['kV.Vin']);
  if (!(kV > 0) || !finite(kS)) return refused('FF_CHECK', 'Needs kS and kV from a ramp first.', { notes });
  const robot = obj(obj(ctx.params?.project).robot);
  const trackWidthIn = num(robot.trackWidthIn) > 0 ? num(robot.trackWidthIn) : num(ctx.known?.trackWidthIn);
  const wheelbaseIn = num(robot.wheelbaseIn) > 0 ? num(robot.wheelbaseIn) : num(ctx.known?.wheelbaseIn);
  // The lever the robot turned the wheels with; the project's when an older result lacks it.
  const lever = num(run.values.leverIn) > 0 ? num(run.values.leverIn) : turnLeverIn(trackWidthIn, wheelbaseIn, tank);
  if (!(lever > 0)) return refused('FF_CHECK', "Set the track width and the wheelbase in the Auto Builder's Project settings (Robot tab) first.", { notes });
  const volts = tp.map((p, r) => p * (vb && finite(vb[r]) && vb[r] > 0 ? vb[r] : NOMINAL_VOLTS));
  const resid = run.rows.map((_, r) => volts[r] - kS * Math.sign(rw[r]) - kV * mw[r] * lever);
  const x = rwa.map((a) => a * lever);
  const end = poweredEnd(run);
  const left = x.map((a, r) => r >= end || !(Math.abs(a) > 1) || !finite(resid[r]));
  const fit = fitThroughOrigin(x, resid, { exclude: mergeMask(left, exclude) });
  const scatter: ScatterSpec = { x: plotted(x, left), y: resid, xLabel: 'Reference wheel-surface acceleration in the turn (in/s²)', yLabel: 'Residual voltage (V)', model: 'origin', slopeLabel: 'Angular kA' };
  if (!fit.ok) return refused('FF_CHECK', fit.reason ?? 'The angular kA fit failed.', { notes, scatter });
  const kAAngular = Math.max(0, fit.slope);
  // Before: as run.  After: the error the fitted kA would have removed, (kA fit − kA applied)·α / kV, taken off.
  const appliedRaw = num(run.values.kA);
  const kAApplied = finite(appliedRaw) ? (run.values.units === 'power' ? appliedRaw * NOMINAL_VOLTS : appliedRaw) : 0;
  const moving = run.rows.map((_, r) => r < end && (rw[r] !== 0 || rwa[r] !== 0));
  const before = rms(run.rows.map((_, r) => (moving[r] ? rw[r] - mw[r] : NaN)));
  const after = rms(run.rows.map((_, r) => (moving[r] ? rw[r] - mw[r] - ((kAAngular - kAApplied) * rwa[r]) / kV : NaN)));
  notes.unshift(
    `Angular kA ${fmtValue(kAAngular, 4)} V per in/s² at the wheel surface (R² ${fmtValue(fit.r2, 4)}), turning with a ${fmtValue(lever, 4)} in lever.`,
    `RMS angular velocity error: ${fmtValue(before, 3)} rad/s as run, about ${fmtValue(after, 3)} rad/s with this kA.`,
  );
  if (fit.slope < 0) notes.push('The fit gave a negative angular kA; Kinetic uses 0.');
  const canon = { 'kAAngular.Vin2': kAAngular };
  const kALinear = num(ctx.known?.['kA.Vin2']);
  const massLb = num(robot.massLb) > 0 ? num(robot.massLb) : num(ctx.known?.massLb);
  const moi = moiEstimate({ kALinear, kAAngular, massLb, trackWidthIn, wheelbaseIn, tank, leverIn: lever });
  if (!moi.ok) return refused('FF_CHECK', moi.reason ?? 'The moment of inertia could not be estimated.', { notes, scatter, canon });
  notes.push(`From kA ${fmtValue(kALinear, 4)} V per in/s² straight ahead and a mass of ${fmtValue(massLb, 4)} lb: the radius of gyration is ${fmtValue(moi.gyrationIn, 3)} in.`);
  const values: MeasuredValue[] = [];
  if (ctx.profile === 'kinetic') {
    values.push({ key: 'moiLbIn2', label: 'Moment of inertia', value: moi.moiLbIn2, units: 'lb·in²', estimator: "Kinetic's estimate from the two kA values, written", r2: fit.r2, n: fit.n });
  }
  return analysis('FF_CHECK', { values, produces: ['moi'], notes, scatter, canon: { ...canon, moiLbIn2: moi.moiLbIn2 } });
}

function analyzeVmax(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const fwd = obj(run.values.forward);
  const left = obj(run.values.left);
  const vf = Math.abs(num(fwd.maxVelocity));
  const vl = Math.abs(num(left.maxVelocity));
  if (!(vf > 0) && !(vl > 0)) return refused('VMAX', 'No top speed was measured. Give the robot a longer lane and run it again.');
  const values: MeasuredValue[] = [];
  const notes: string[] = [];
  const warnings: string[] = [];
  const canon: Record<string, number> = {};
  // Kinetic check: the plateau over the forward run's samples.
  const t = column(run, 't');
  const vx = column(run, 'vx');
  const x = column(run, 'x');
  const trial = column(run, 'trial');
  const phase = column(run, 'phase');
  if (t && vx && x && trial && phase) {
    const idx = run.rows.map((_, i) => i).filter((i) => trial[i] === 0 && phase[i] === 0);
    if (idx.length >= 10) {
      const x0 = x[idx[0]];
      const r = maxVelocity({ t: idx.map((i) => t[i]), v: idx.map((i) => vx[i]), pos: idx.map((i) => x[i] - x0), distance: num(run.values.distanceIn) || 48 });
      if (r.ok) notes.push(r.plateau ? `Kinetic check: the forward speed reached a plateau (${fmtValue(r.value, 4)} in/s).` : 'Kinetic check: no plateau within the lane; the robot was still speeding up.');
      warnings.push(...r.warnings);
    }
  }
  if (vf > 0) {
    canon.vmaxForward = vf;
    notes.push(`Forward: ${fmtValue(vf, 4)} in/s over ${fmtValue(num(fwd.samples), 3)} samples at ${fmtValue(num(fwd.batteryV), 3)} V.`);
  }
  if (vl > 0) {
    canon.vmaxStrafe = vl;
    notes.push(`Strafe: ${fmtValue(vl, 4)} in/s at ${fmtValue(num(left.batteryV), 3)} V.`);
  }
  if (ctx.profile === 'pedro3') {
    if (vf > 0) values.push({ key: 'maxAchievableForwardVelocity', label: 'Max forward velocity', value: vf, units: 'in/s', estimator: PEDRO });
    if (vl > 0) values.push({ key: 'maxAchievableStrafeVelocity', label: 'Max strafe velocity', value: vl, units: 'in/s', estimator: PEDRO });
  } else if (ctx.profile === 'pedro2') {
    // Pedro Pathing 2.x MecanumConstants .xVelocity(v) and .yVelocity(v) (§3.11): the same last-10 estimator.
    if (vf > 0) values.push({ key: 'xVelocity', label: 'Forward top speed', value: vf, units: 'in/s', estimator: PEDRO });
    if (vl > 0) values.push({ key: 'yVelocity', label: 'Strafe top speed', value: vl, units: 'in/s', estimator: PEDRO });
    if (vf > 0 && !(vl > 0) && holonomicDrive(ctx.drive)) notes.push('Run it again forward, then left, for the strafe top speed.');
  } else if (ctx.profile === 'rr1') {
    if (vf > 0) values.push({ key: 'maxWheelVel', label: 'Max wheel velocity', value: Number((vf * 0.85).toFixed(1)), units: 'in/s', estimator: KINETIC_SUGGEST, suggestion: true, inches: `85% of ${fmtValue(vf, 4)} in/s` });
  } else if (vf > 0) {
    values.push({ key: 'maxWheelSpeedIn', label: 'Max wheel speed', value: Number(vf.toFixed(1)), units: 'in/s', estimator: KINETIC_SUGGEST, suggestion: true });
  }
  // The catalog cross-check (KR 19): the measured top speed beside the drive motor's free wheel speed.  Information
  // only: a loaded robot is slower than free speed, and the 5% threshold is for ticks.
  const ref = ctx.catalog;
  const free = ref?.freeSpeedInPerS;
  const checks: CatalogCheck[] = ref && ref.motorId && vf > 0 && typeof free === 'number' && free > 0
    ? [{ label: 'Forward top speed', measured: vf, catalog: free, units: 'in/s', basis: ref.motorId, diff: (vf - free) / free, flag: false }]
    : [];
  return analysis('VMAX', { values, produces: ['vmax'], notes, warnings, checks, canon });
}

function analyzeDecel(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const trials = Array.isArray(run.values.trials) ? (run.values.trials as unknown[]).map(obj) : [];
  const per = trials
    .map((tr) => {
      const v0 = Math.abs(num(tr.cutoffSpeed));
      const s = num(tr.coastS);
      return v0 > 1 && s > 0 ? (v0 - 1) / s : NaN;
    })
    .filter(finite);
  if (!per.length) return refused('DECEL', 'No coast was measured. Give the robot about one tile of room and run it again.');
  const st = trialStats(per);
  const dir = (ctx.params?.direction ?? run.values.direction) === 'left' ? 'left' : 'forward';
  if (ctx.profile === 'pedro2') return analyzeDecelPedro2(run, ctx, trials, dir, st.mean);
  const values: MeasuredValue[] = [];
  const key = dir === 'left' ? 'naturalStrafeDeceleration' : 'naturalForwardDeceleration';
  const label = dir === 'left' ? 'Strafe coast deceleration' : 'Forward coast deceleration';
  if (ctx.profile === 'pedro3') values.push({ key, label, value: st.mean, units: 'in/s²', estimator: PEDRO, spread: st.n > 1 ? st.spread : undefined, n: st.n });
  const notes = [`${label}: ${fmtValue(st.mean, 4)} in/s² over ${plural(st.n, 'trial')}${st.n > 1 ? ` (spread ${fmtPct(st.spread)})` : ''}.`];
  if (dir === 'forward' && ctx.profile === 'pedro3' && !ctx.doneVariants?.includes('left')) notes.push('Run it again with the direction set to left for the strafe value.');
  return analysis('DECEL', { values, produces: ['decel'], notes, canon: { [dir === 'left' ? 'decelStrafe' : 'decelForward']: st.mean } });
}

/**
 * Pedro Pathing 2.x zero-power accelerations (§3.5 DECEL, §3.11): the mean finite-difference acceleration of each
 * trial's coast along its travel, signed (estimators.ts DecelMode 'pedro2', so negative), averaged over the trials.
 * Each trial's coast is read from the samples (phase 1, robot-frame vx forward or vy left, times the trial's sign);
 * without samples, the speed lost over the coast time ((cutoff − 1 in/s) / coast time) stands in, negated.
 */
function analyzeDecelPedro2(run: TestRun, ctx: AnalyzeContext, trials: Record<string, unknown>[], dir: 'forward' | 'left', fallbackMagnitude: number): TestAnalysis {
  const t = column(run, 't');
  const phase = column(run, 'phase');
  const trialCol = column(run, 'trial');
  const vel = column(run, dir === 'left' ? 'vy' : 'vx');
  const per: number[] = [];
  const lineR2: number[] = [];
  let fromSamples = 0;
  for (const [k, tr] of trials.entries()) {
    const index = finite(num(tr.trial)) ? num(tr.trial) : k;
    const sgn = Math.sign(num(tr.cutoffSpeed)) || Math.sign(num(tr.sign)) || 1;
    let value = NaN;
    if (t && phase && trialCol && vel) {
      const rows = run.rows.map((_, i) => i).filter((i) => trialCol[i] === index && phase[i] === 1);
      if (rows.length >= 3) {
        const r = naturalDeceleration({ t: rows.map((i) => t[i]), v: rows.map((i) => vel[i] * sgn), mode: 'pedro2' });
        if (r.ok) {
          value = r.value;
          if (finite(r.lineR2)) lineR2.push(r.lineR2);
          fromSamples++;
        }
      }
    }
    if (!finite(value)) {
      const v0 = Math.abs(num(tr.cutoffSpeed));
      const sec = num(tr.coastS);
      if (v0 > 1 && sec > 0) value = -(v0 - 1) / sec;
    }
    if (finite(value)) per.push(value);
  }
  if (!per.length && finite(fallbackMagnitude)) per.push(-Math.abs(fallbackMagnitude));
  const st = trialStats(per);
  const key = dir === 'left' ? 'lateralZeroPowerAcceleration' : 'forwardZeroPowerAcceleration';
  const label = dir === 'left' ? 'Lateral zero-power acceleration' : 'Forward zero-power acceleration';
  const values: MeasuredValue[] = [
    { key, label, value: st.mean, units: 'in/s²', estimator: PEDRO, spread: st.n > 1 ? Math.abs(st.spread) : undefined, n: st.n, r2: lineR2.length ? Math.min(...lineR2) : undefined },
  ];
  const notes = [
    `${label}: ${fmtValue(st.mean, 4)} in/s² over ${plural(st.n, 'trial')}${st.n > 1 ? ` (spread ${fmtPct(Math.abs(st.spread))})` : ''}. Negative: Pedro Pathing 2.x keeps the slowdown as a signed acceleration.`,
  ];
  if (fromSamples < st.n) notes.push('Some trials had no coast samples, so their value comes from the speed lost over the coast time.');
  if (dir === 'forward' && holonomicDrive(ctx.drive) && !ctx.doneVariants?.includes('left')) notes.push('Run it again with the direction set to left for the lateral value.');
  return analysis('DECEL', { values, produces: ['decel'], notes, canon: { [dir === 'left' ? 'decelStrafe' : 'decelForward']: Math.abs(st.mean) } });
}

function brakeTrials(run: TestRun, speedKey: string, distKey: string) {
  const trials = Array.isArray(run.values.trials) ? (run.values.trials as unknown[]).map(obj) : [];
  return trials
    .map((tr) => ({ speed: Math.abs(num(tr[speedKey])), distance: Math.abs(num(tr[distKey])), end: tr.endReason }))
    .filter((t) => finite(t.speed) && finite(t.distance) && t.speed > 0);
}

function analyzeHeadingBrake(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  const trials = brakeTrials(run, 'omega', 'angle');
  if (trials.length < 3) return refused('HEADING_BRAKE', 'Fewer than three trials finished. Run it again with room to spin in place.');
  const fit = brakingCurve(trials, exclude);
  const scatter: ScatterSpec = { x: trials.map((t) => t.speed), y: trials.map((t) => t.distance), xLabel: 'Turn rate (rad/s)', yLabel: 'Angle while braking (rad)', model: 'origin' };
  if (!fit.ok) return refused('HEADING_BRAKE', fit.reason ?? 'The braking fit failed.', { scatter });
  const values: MeasuredValue[] = [];
  if (ctx.profile === 'pedro3') {
    values.push({ key: 'headingBrakeCoefficients.a', label: 'Heading brake a', value: fit.linear, units: 'rad per rad/s', estimator: PEDRO, r2: fit.r2, n: fit.n });
    values.push({ key: 'headingBrakeCoefficients.b', label: 'Heading brake b', value: fit.quadratic, units: 'rad per (rad/s)²', estimator: PEDRO, r2: fit.r2, n: fit.n });
  }
  return analysis('HEADING_BRAKE', {
    values,
    produces: ['headingBrake'],
    notes: [`angle = ${fmtValue(fit.linear, 4)}·ω + ${fmtValue(fit.quadratic, 4)}·ω² (R² ${fmtValue(fit.r2, 4)}, ${fit.n} trials).`],
    canon: { headingBrakeA: fit.linear, headingBrakeB: fit.quadratic },
  });
}

function analyzeBrake(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  const trials = brakeTrials(run, 'speed', 'brakeIn');
  const dir = (ctx.params?.direction ?? run.values.direction) === 'left' ? 'left' : 'forward';
  if (trials.length < 3) {
    const why = runFailed(run);
    return refused('BRAKE', `Fewer than three trials finished${why ? ` (${why.replace(/\.$/, '')})` : ''}. ${BRAKE_ROOM_HINT}`);
  }
  const fit = brakingCurve(trials, exclude);
  const scatter: ScatterSpec = { x: trials.map((t) => t.speed), y: trials.map((t) => t.distance), xLabel: 'Speed (in/s)', yLabel: 'Braking distance (in)', model: 'origin' };
  if (!fit.ok) return refused('BRAKE', fit.reason ?? 'The braking fit failed.', { scatter });
  const values: MeasuredValue[] = [];
  const suffix = dir === 'left' ? 'strafe' : 'forward';
  if (ctx.profile === 'pedro3') {
    values.push({ key: `linearBrakeCoefficients.${suffix}`, label: `Linear brake, ${suffix}`, value: fit.linear, units: 'in per in/s', estimator: PEDRO, r2: fit.r2, n: fit.n });
    values.push({ key: `quadraticBrakeCoefficients.${suffix}`, label: `Quadratic brake, ${suffix}`, value: fit.quadratic, units: 'in per (in/s)²', estimator: PEDRO, r2: fit.r2, n: fit.n });
  }
  const notes = [`distance = ${fmtValue(fit.linear, 4)}·v + ${fmtValue(fit.quadratic, 5)}·v² (R² ${fmtValue(fit.r2, 4)}, ${fit.n} trials).`];
  if (dir === 'forward' && ctx.profile === 'pedro3' && !ctx.doneVariants?.includes('left')) notes.push('Run it again with the direction set to left for the strafe values.');
  return analysis('BRAKE', { values, produces: ['brake'], notes, scatter });
}

/** Rows of one phase (and its first `seconds`), as time from the phase start. */
function phaseRows(run: TestRun, phase: number, seconds: number, value: string): { t: number[]; v: number[] } {
  const t = column(run, 't');
  const ph = column(run, 'phase');
  const v = column(run, value);
  if (!t || !ph || !v) return { t: [], v: [] };
  const idx = run.rows.map((_, i) => i).filter((i) => ph[i] === phase);
  if (!idx.length) return { t: [], v: [] };
  const t0 = t[idx[0]];
  const keep = idx.filter((i) => t[i] - t0 <= seconds + 1e-9);
  return { t: keep.map((i) => t[i] - t0), v: keep.map((i) => v[i]) };
}

function analyzeHeadingId(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const power = num(run.values.power) || 0.4;
  const { t, v } = phaseRows(run, 0, num(run.values.spinS) || 1.2, 'w');
  if (t.length < 15) return refused('HEADING_ID', 'Too few samples were recorded during the spin. Run it again.');
  const fc = resolveFollowerConstants(ctx.tuner);
  const r = foresightHeadingId(t, v, { power, alpha: fc.headingAlpha });
  if (!r.ok) return refused('HEADING_ID', r.reason ?? 'The identification failed.');
  const values: MeasuredValue[] = [];
  if (ctx.profile === 'pedro3') values.push({ key: 'headingFeedback.kP', label: 'Heading kP', value: r.headingKp, units: 'power per rad', estimator: PEDRO, r2: r.modelR2 });
  const notes = [`K ${fmtValue(r.K, 4)} rad/s per power, τ ${fmtValue(r.tau, 3)} s; Kinetic check: the fitted curve matches with R² ${fmtValue(r.modelR2, 4)}.`];
  // α and ζ in words (§3.6), and on Pedro Pathing 3 the note when Kinetic could not identify the team's tuner copy.
  if (ctx.profile === 'pedro3') {
    notes.push(headingAlphaText(fc.headingAlpha, r.tau, fc.by === 'unmatched' ? undefined : fc.file?.replace(/\.java$/i, '')));
    if (fc.note) notes.push(fc.note);
  }
  return analysis('HEADING_ID', { values, produces: ['headingId'], notes });
}

function analyzeTranslationalId(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const power = num(run.values.power) || 0.4;
  const moveS = num(ctx.params?.moveS) || 1.2;
  const fc = resolveFollowerConstants(ctx.tuner);
  const values: MeasuredValue[] = [];
  const notes: string[] = [];
  const axes: ['forward' | 'strafe', number, string][] = [
    ['forward', 0, 'vx'],
    ['strafe', 1, 'vy'],
  ];
  let any = false;
  for (const [axis, phase, col] of axes) {
    if (axis === 'strafe' && ctx.drive === 'tank') continue;
    const { t, v } = phaseRows(run, phase, moveS, col);
    if (t.length < 15) continue;
    const r = foresightTranslationalId(t, v, { axis, power, primaryAlpha: fc.primaryAlpha, secondaryAlpha: fc.secondaryAlpha, breakpointIn: fc.breakpointIn, brakeRatio: fc.brakeKvRatio });
    if (!r.ok) {
      notes.push(`${axis === 'forward' ? 'Forward' : 'Strafe'}: ${r.reason}`);
      continue;
    }
    any = true;
    const m = axis === 'forward' ? 'forwardTranslational' : 'strafeTranslational';
    const label = axis === 'forward' ? 'Forward' : 'Strafe';
    if (ctx.profile === 'pedro3') {
      values.push({ key: `${m}.secondary`, label: `${label} kP below ${r.breakpointIn} in`, value: r.secondaryKp, units: 'power per in', estimator: PEDRO, r2: r.primary.modelR2 });
      values.push({ key: `${m}.primary`, label: `${label} kP from ${r.breakpointIn} in`, value: r.primaryKp, units: 'power per in', estimator: PEDRO, r2: r.primary.modelR2 });
      if (axis === 'forward') {
        values.push({ key: 'coast.kV', label: 'Coast kV', value: r.coastKv, units: 'power per in/s', estimator: PEDRO, r2: r.primary.modelR2 });
        values.push({ key: 'brake.kV', label: 'Brake kV', value: r.brakeKv, units: 'power per in/s', estimator: PEDRO, r2: r.primary.modelR2 });
      }
    }
    notes.push(`${label}: K ${fmtValue(r.primary.K, 4)} in/s per power, τ ${fmtValue(r.primary.tau, 3)} s, R² ${fmtValue(r.primary.modelR2, 4)}.`);
  }
  if (!any) return refused('TRANSLATIONAL_ID', 'No run could be identified. Give the robot 12 to 24 in of room and run it again.', { notes });
  return analysis('TRANSLATIONAL_ID', { values, produces: ['translationalId'], notes });
}

/** Pedro's ODOMETRY_CHECK pass rules: x and y each 2 to 144 in, the turn 0.02 to 2π rad; rest drift 0.2 in or 0.5°. */
function analyzeOdometryCheck(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const fwd = obj(run.values.forward);
  const left = obj(run.values.left);
  const turn = obj(run.values.turn);
  const rest = obj(run.values.rest);
  const notes: string[] = [];
  const warnings: string[] = [];
  const axis = (name: string, v: number, lo: number, hi: number, unit: string) => {
    if (!finite(v)) return;
    if (v < 0) warnings.push(`${name}: ${fmtValue(v, 3)} ${unit} went the wrong way: a pod or encoder direction is flipped.`);
    else if (v < lo) warnings.push(`${name}: ${fmtValue(v, 3)} ${unit} is too small: the resolution (ticks per inch) is set too high.`);
    else if (v > hi) warnings.push(`${name}: ${fmtValue(v, 3)} ${unit} is too large: the resolution is set too low.`);
    else notes.push(`${name}: ${fmtValue(v, 3)} ${unit}, within ${lo} to ${fmtValue(hi, 3)}.`);
  };
  axis('Forward', num(fwd.dx), 2, 144, 'in');
  if (ctx.drive !== 'tank') axis('Left', num(left.dy), 2, 144, 'in');
  axis('Turn', num(turn.dh), 0.02, 2 * Math.PI, 'rad');
  const rx = Math.hypot(num(rest.dx) || 0, num(rest.dy) || 0);
  const rh = Math.abs(num(rest.dh) || 0);
  if (rx > 0.2 || rh > (0.5 * Math.PI) / 180) warnings.push(`At rest it drifted ${fmtValue(rx, 2)} in and ${fmtValue((rh * 180) / Math.PI, 2)}° in 5 s (more than 0.2 in or 0.5°).`);
  else notes.push(`At rest it drifted ${fmtValue(rx, 2)} in and ${fmtValue((rh * 180) / Math.PI, 2)}° in 5 s.`);
  const pass = warnings.length === 0;
  return analysis('ODOMETRY_CHECK', { ok: pass, reason: pass ? null : 'The odometry check found problems (below).', produces: pass ? ['odometryCheck'] : [], notes, warnings, canon: { restDriftIn: rx, restDriftRad: rh } });
}

function analyzeLocalization(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const marks = Array.isArray(run.values.marks) ? (run.values.marks as unknown[]).map(obj) : [];
  const start = nums(run.values.start);
  const notes = [
    'Check the field view while you drove: forward is +x, left is +y, and counter-clockwise turns raise the heading.',
  ];
  const values: MeasuredValue[] = [];
  if (marks.length >= 2 && start.length >= 3) {
    const ex = marks.map((m) => num(m.x) - start[0]);
    const ey = marks.map((m) => num(m.y) - start[1]);
    const eh = marks.map((m) => num(m.h) - start[2]);
    const sx = trialStats(ex).sd;
    const sy = trialStats(ey).sd;
    const sh = trialStats(eh).sd;
    const floorIn = Math.max(0.05, num(ctx.known?.restDriftIn) || 0);
    const floorRad = Math.max(0.002, num(ctx.known?.restDriftRad) || 0);
    const est = "Kinetic's suggestion (spread of your returns to the mark)";
    values.push({ key: 'odometryStdDevs.xIn', label: 'Odometry std dev x', value: Math.max(sx, floorIn), units: 'in', estimator: est, suggestion: true, n: marks.length });
    values.push({ key: 'odometryStdDevs.yIn', label: 'Odometry std dev y', value: Math.max(sy, floorIn), units: 'in', estimator: est, suggestion: true, n: marks.length });
    values.push({ key: 'odometryStdDevs.headingRad', label: 'Odometry std dev heading', value: Math.max(sh, floorRad), units: 'rad', estimator: est, suggestion: true, n: marks.length });
  } else {
    notes.push('Press A on gamepad 1 each time the robot is back on the floor mark (two or more) for suggested odometry standard deviations.');
  }
  return analysis('LOCALIZATION', { ok: true, values, produces: ['localization'], notes });
}

function analyzeFeedback(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  if (run.values.follower === 'rr1' || (ctx.profile === 'rr1' && (ctx.params?.follower === 'rr1' || run.values.gains !== undefined))) return analyzeRrFeedback(run, ctx);
  const passes = Array.isArray(run.values.passes) ? (run.values.passes as unknown[]).map(obj) : [];
  const notes = passes.map(
    (p, i) =>
      `Pass ${i + 1}: along-track ${fmtValue(num(p.rmsAlongIn), 3)} in RMS (peak ${fmtValue(num(p.peakAlongIn), 3)}), cross-track ${fmtValue(num(p.rmsCrossIn), 3)} in, heading ${fmtValue(num(p.rmsHeadingDeg), 3)}°.`,
  );
  if (!passes.length) return refused('FEEDBACK', runFailed(run) ?? 'No pass finished. Give the robot 64 in of room and run it again.');
  const gains = ctx.typedGains ?? {};
  const values: MeasuredValue[] = Object.entries(gains)
    .filter(([, v]) => finite(v))
    .map(([key, v]) => ({ key, label: key, value: v, units: '', estimator: 'The gains you set for this run' }));
  return analysis('FEEDBACK', { ok: true, values, produces: ['feedback'], notes });
}

/** The along-the-line end offset of a TeamFeedback pass: past the end positive (out: +x; back: −x). */
function rrPassEndOffset(p: Record<string, unknown>): number {
  const ex = num(p.endErrorXIn);
  return p.direction === 'back' ? -ex : ex;
}

/**
 * Road Runner 1.0 FEEDBACK through the team's own drive (DriveFollowTests.TeamFeedback, item 10 S46): per pass the end
 * offset along the line, the peak and RMS cross-track and heading error, the overshoot, and the settle time; the
 * accepted values are the gains in effect at the end (`gains`, applied live, applies immediate), else the ones typed.
 * Road Runner's along-track error is not measured (ALONG_NOT_MEASURED).
 */
function analyzeRrFeedback(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const passes = Array.isArray(run.values.passes) ? (run.values.passes as unknown[]).map(obj) : [];
  if (!passes.length) return refused('FEEDBACK', runFailed(run) ?? 'No pass finished. Give the robot 64 in of room and run it again.');
  const f = (v: unknown, sig = 3) => fmtValue(num(v), sig);
  const notes = passes.map((p, i) => {
    const settle = num(p.settleS);
    const parts = [
      `cross-track ${f(p.rmsCrossIn)} in RMS (peak ${f(p.peakCrossIn)})`,
      `heading ${f(p.rmsHeadingDeg)}° RMS (peak ${f(p.peakHeadingDeg)}°)`,
      endOffsetWords(rrPassEndOffset(p)),
      `overshoot ${f(p.overshootIn)} in`,
      finite(settle) ? `settled in ${fmtValue(settle, 3)} s` : 'did not settle',
    ];
    return `Pass ${i + 1} (${p.direction === 'back' ? 'back' : 'out'}): ${listText(parts)}.`;
  });
  notes.push(ALONG_NOT_MEASURED);
  const drive: DriveKind = run.values.drive === 'tank' ? 'tank' : run.values.drive === 'mecanum' ? 'mecanum' : ctx.drive;
  const end = obj(run.values.gains);
  const before = obj(run.values.gainsBefore);
  const values: MeasuredValue[] = [];
  const warnings: string[] = [];
  if (Object.keys(end).length) {
    for (const [key, v] of Object.entries(end)) {
      const value = num(v);
      if (!finite(value)) continue;
      values.push({ key, label: rrGain(key).label, value, units: rrGain(key).units, estimator: 'The gain in effect at the end of the run' });
    }
    const changed = Object.keys(end).filter((k) => finite(num(before[k])) && num(before[k]) !== num(end[k]));
    notes.push(
      changed.length
        ? `${plural(changed.length, 'gain')} changed live on your drive during the run; Apply writes ${changed.length === 1 ? 'it' : 'them'} to your code.`
        : 'These are the gains your drive had during the run; they are already on the robot, and Apply writes them to your code.',
    );
  } else {
    const gains = ctx.typedGains ?? {};
    for (const [key, v] of Object.entries(gains)) if (finite(v)) values.push({ key, label: rrGain(key).label, value: v, units: rrGain(key).units, estimator: 'The gains you set for this run' });
    warnings.push(`The robot did not send the gains it used, so Kinetic kept the ones you typed. Check them against your ${drive === 'tank' ? 'TankDrive' : 'MecanumDrive'} PARAMS.`);
  }
  if (run.values.poseReset === false) warnings.push("Kinetic could not reset Road Runner's pose before the run, so the first pass may start off the line.");
  return analysis('FEEDBACK', { ok: true, values, produces: ['feedback'], notes, warnings });
}

/** "ended 0.4 in past the end" or "stopped 0.2 in short of the end" (along the line). */
function endOffsetWords(v: number): string {
  if (!finite(v)) return 'end offset not measured';
  const a = fmtValue(Math.abs(v) < 5e-4 ? 0 : Math.abs(v), 3);
  return v >= 0 ? `ended ${a} in past the end` : `stopped ${a} in short of the end`;
}

/** "1 push", "3 pushes" (a word whose plural is not just an added s). */
function countWord(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** A Road Runner path gain's label and units, from the rr1 target map (profiles/rr1.ts, the targets FEEDBACK measures). */
const RR_GAINS = new Map(rr1Targets.filter((t) => t.measuredBy?.includes('FEEDBACK')).map((t) => [t.result ?? t.member, { label: t.label ?? t.member, units: t.units }]));
function rrGain(key: string): { label: string; units: string } {
  return RR_GAINS.get(key) ?? { label: key, units: '' };
}

// ------------------------------------------------------------------------------------------------ Pedro Pathing 2.x loops

/**
 * PREDICTIVE_BRAKE (Pedro 2.1): braking distance (start to end of the braking) against the speed at the cut, fitted
 * through the origin as distance = kLinear·v + kQuadratic·v².  Read-only until H3 (no value to accept).
 */
function analyzePredictiveBrake(run: TestRun, exclude?: ArrayLike<boolean>): TestAnalysis {
  const trials = brakeTrials(run, 'speed', 'brakeIn');
  if (trials.length < 3) {
    const why = runFailed(run);
    return refused('PREDICTIVE_BRAKE', `Fewer than three braking trials finished${why ? ` (${why.replace(/\.$/, '')})` : ''}. Give the robot 72 in each way plus room to brake, then run it again.`);
  }
  const fit = brakingCurve(trials, exclude);
  const scatter: ScatterSpec = { x: trials.map((t) => t.speed), y: trials.map((t) => t.distance), xLabel: 'Speed (in/s)', yLabel: 'Braking distance (in)', model: 'origin' };
  if (!fit.ok) return refused('PREDICTIVE_BRAKE', fit.reason ?? 'The braking fit failed.', { scatter });
  const capped = trials.filter((t) => t.end === 'timeCap').length;
  const notes = [
    `Predictive braking: kLinear ${fmtValue(fit.linear, 4)} in per in/s and kQuadratic ${fmtValue(fit.quadratic, 4)} in per (in/s)² (R² ${fmtValue(fit.r2, 4)}, ${plural(fit.n, 'trial')}).`,
    'Keep kP from your code (start near 0.1, usually 0.05 to 0.3) and tune it on the Line validation run.',
    "Pedro's docs pair Predictive Braking with .centripetalScaling(0) and a parametric end constraint of 0.95 to 0.97 (not below 0.9).",
    PEDRO2_READ_ONLY_NOTE,
  ];
  const warnings = capped ? [`${plural(capped, 'trial')} reached the braking time cap before the robot stopped; the braking power may be too low.`] : [];
  return analysis('PREDICTIVE_BRAKE', { values: [], produces: ['predictiveBraking'], notes, warnings, scatter, canon: { predictiveKLinear: fit.linear, predictiveKQuadratic: fit.quadratic } });
}

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}

/**
 * PIDF_LOOP (Pedro 2): one loop alone.  Hold loops (translational, heading): per push the peak offset, the overshoot on
 * the way back, and the settle time; the drive loop: per pass the end offset, the overshoot, and the peak cross-track
 * and heading offsets.  Read-only until H3 (no value to accept).
 */
function analyzePidfLoop(run: TestRun): TestAnalysis {
  const loop = run.values.loop === 'heading' ? 'heading' : run.values.loop === 'drive' ? 'drive' : 'translational';
  const name = loop === 'heading' ? 'Heading loop' : loop === 'drive' ? 'Drive loop' : 'Translational loop';
  const notes: string[] = [];
  const warnings: string[] = [];
  const canon: Record<string, number> = {};
  if (loop === 'drive') {
    const passes = Array.isArray(run.values.passes) ? (run.values.passes as unknown[]).map(obj) : [];
    if (!passes.length) return refused('PIDF_LOOP', runFailed(run) ?? 'No pass finished. Give the robot 40 in of room and run it again.');
    for (const [i, p] of passes.entries()) {
      notes.push(
        `Pass ${i + 1} (${p.direction === 'back' ? 'back' : 'out'}): ended ${fmtValue(num(p.endOffsetIn), 3)} in from the end, overshoot ${fmtValue(num(p.overshootIn), 3)} in, off the path up to ${fmtValue(num(p.peakCrossIn), 3)} in, heading up to ${fmtValue(num(p.peakHeadingDeg), 3)}°, in ${fmtValue(num(p.moveS), 3)} s.`,
      );
    }
    canon.pidfDriveOvershootIn = Math.max(...passes.map((p) => num(p.overshootIn)).filter(finite), 0);
  } else {
    const heading = loop === 'heading';
    const pushes = Array.isArray(run.values.disturbances) ? (run.values.disturbances as unknown[]).map(obj) : [];
    if (!pushes.length) {
      const why = runFailed(run);
      return refused(
        'PIDF_LOOP',
        `${why && !/stop/i.test(why) ? `${why} ` : ''}No ${heading ? 'twist' : 'push'} was measured. ${heading ? 'Twist the robot at least 3°' : 'Push the robot at least 1 in'} while the loop holds it, let go, and wait for it to come back before you let go of the run button.`,
      );
    }
    const unit = heading ? '°' : ' in';
    const peaks = pushes.map((d) => num(heading ? d.peakDeg : d.peakIn)).filter(finite);
    const overs = pushes.map((d) => num(heading ? d.overshootDeg : d.overshootIn)).filter(finite);
    const settled = pushes.filter((d) => d.settled === true && finite(num(d.settleS)));
    const settle = settled.map((d) => num(d.settleS));
    notes.push(
      `${name}: ${countWord(pushes.length, heading ? 'twist' : 'push', heading ? 'twists' : 'pushes')}, up to ${fmtValue(Math.max(...peaks, 0), 3)}${unit} away; it came back with up to ${fmtValue(Math.max(...overs, 0), 3)}${unit} of overshoot${settle.length ? ` and settled in ${fmtValue(mean(settle), 3)} s on average` : ''}.`,
    );
    if (settled.length < pushes.length) warnings.push(`${countWord(pushes.length - settled.length, heading ? 'twist' : 'push', heading ? 'twists' : 'pushes')} did not settle before the run ended.`);
    if (run.values.holdScaling === 'followerDefault') notes.push("Your follower has no holdPoint(pose, false), so it held with its own scaling: the loop's response is a little softer than the loop alone.");
    if (settle.length) canon[heading ? 'pidfHeadingSettleS' : 'pidfTranslationalSettleS'] = mean(settle);
  }
  notes.push(PEDRO2_READ_ONLY_NOTE);
  return analysis('PIDF_LOOP', { values: [], produces: ['pidf'], notes, warnings, canon });
}

/** Within this mean offset (in) of the curve, the centripetal scaling looks right. */
const CENTRIPETAL_OK_IN = 0.25;

/**
 * CENTRIPETAL (Pedro 2): the signed mean offset from the curve over every pass (positive inside the turn, negative
 * outside), weighted by each pass's samples, turned into a direction for the scaling (Kinetic's suggestion: running
 * wide means too little centripetal correction).  Read-only until H3 (no value to accept).
 */
function analyzeCentripetal(run: TestRun): TestAnalysis {
  const passes = (Array.isArray(run.values.passes) ? (run.values.passes as unknown[]).map(obj) : []).filter((p) => finite(num(p.meanInsideIn)));
  if (!passes.length) return refused('CENTRIPETAL', runFailed(run) ?? 'No pass along the curve finished. Give the robot room for the 20 in curve and run it again.');
  let w = 0;
  let sum = 0;
  for (const p of passes) {
    const n = num(p.samples) > 0 ? num(p.samples) : 1;
    sum += num(p.meanInsideIn) * n;
    w += n;
  }
  const m = sum / w;
  const peakOut = Math.max(...passes.map((p) => num(p.peakOutsideIn)).filter(finite), 0);
  const peakIn = Math.max(...passes.map((p) => num(p.peakInsideIn)).filter(finite), 0);
  const side = m >= 0 ? 'inside' : 'outside';
  const notes = [
    `Over ${countWord(passes.length, 'pass', 'passes')} the robot ran ${fmtValue(Math.abs(m), 3)} in ${side} the curve on average (up to ${fmtValue(peakIn, 3)} in inside and ${fmtValue(peakOut, 3)} in outside).`,
    Math.abs(m) <= CENTRIPETAL_OK_IN
      ? "Kinetic's suggestion: the centripetal scaling looks about right."
      : m < 0
        ? "Kinetic's suggestion: the robot runs wide, so raise the centripetal scaling a little (for example by 10% to 20%) and run it again."
        : "Kinetic's suggestion: the robot cuts inside the turn, so lower the centripetal scaling a little (for example by 10% to 20%) and run it again.",
    'Pedro Pathing 2.x takes the robot mass in kilograms (1 lb is 0.45359237 kg).',
    PEDRO2_READ_ONLY_NOTE,
  ];
  return analysis('CENTRIPETAL', { values: [], produces: ['centripetal'], notes, canon: { centripetalMeanInsideIn: m } });
}

// ------------------------------------------------------------------------------------------------ OctoQuad (Phase 3)

/** One OctoQuad pod as OCTOQUAD found it. */
export interface OctoQuadPod {
  /** The pod's place in the robot's pod list (FtcDriveIO's channel order: par0, par, par1, perp). */
  pod: number;
  /** x when it followed the push forward, y the push to the left; null when it barely counted in either. */
  axis: 'x' | 'y' | null;
  /** FORWARD when it counted up moving forward (x pod) or left (y pod); null when it has no axis. */
  direction: 'FORWARD' | 'REVERSE' | null;
  ticksPerInch: number;
  /** Ticks in the other push as a fraction of its own push's ticks (a crooked push or a slipping pod); NaN when unknown. */
  crossTalk: number;
}

/** A pod moved in a push when it counted more than this (DriveTests.Proc.MOVED_TICKS). */
const POD_MOVED_TICKS = 200;
/** Cross-talk above this fraction is flagged (a push about 3° off straight). */
export const OCTOQUAD_CROSS_LIMIT = 0.05;
/** Two pods of the same type should agree within this fraction. */
const POD_AGREE = 0.05;
/** Within this fraction of a goBILDA preset, the note names the pod type. */
const PRESET_MATCH = 0.02;

/** OCTOQUAD's values are shown, not written, until a robot run checks Pedro's OctoQuadConfig names (held, 11 §6). */
export const OCTOQUAD_READ_ONLY_NOTE =
  "Shown, not written: Kinetic has not checked these settings against Pedro Pathing's OctoQuadConfig on a robot yet. Set the pod directions and the ticks per unit in your code by hand.";
/** The step's status until the held robot run (11 §6). */
export const OCTOQUAD_NOT_HUB_TESTED = 'Not yet hub-tested with an OctoQuad.';
/** The OctoQuad keeps the encoder directions it was last given; the test reads the counts through them. */
export const OCTOQUAD_DIRECTION_NOTE =
  'Kinetic reads the counts with the encoder directions the OctoQuad has now (your code may set them when it starts). REVERSE means flip the direction that pod has now.';

/**
 * Each pod's axis, direction, and ticks per inch from its ticks in the push forward and the push to the left (null:
 * not pushed left), over the pushed distance, through push.ts podPush.  A pod follows the push it counted most in.
 */
export function octoQuadPods(forward: readonly number[], left: readonly number[] | null, distanceIn: number): OctoQuadPod[] {
  return forward.map((f, i) => {
    const l = left ? left[i] : NaN;
    const af = finite(f) ? Math.abs(f) : 0;
    const al = finite(l) ? Math.abs(l) : 0;
    if (Math.max(af, al) <= POD_MOVED_TICKS) return { pod: i, axis: null, direction: null, ticksPerInch: NaN, crossTalk: NaN };
    const axis = af >= al ? 'x' : 'y';
    const push = podPush(axis === 'x' ? f : l, distanceIn);
    const cross = axis === 'x' ? (left ? al / af : NaN) : af / al;
    return { pod: i, axis, direction: push.reversed ? 'REVERSE' : 'FORWARD', ticksPerInch: push.ticksPerInch, crossTalk: cross };
  });
}

/** The pod's name as Setup asks for it (parallel, then perpendicular), else its place in the list. */
function podName(i: number, count: number): string {
  if (count === 2) return i === 0 ? 'the parallel pod' : 'the perpendicular pod';
  return `pod ${i + 1}`;
}

/** "close to goBILDA's 4-bar pod (505.3)" when a value is within 2% of a preset, else ''. */
function presetWords(tpi: number): string {
  const presets: [string, number][] = [
    ['4-bar', GOBILDA_POD_TICKS_PER_IN.fourBar],
    ['swing-arm', GOBILDA_POD_TICKS_PER_IN.swingArm],
  ];
  const hit = presets.find(([, v]) => Math.abs(tpi - v) / v <= PRESET_MATCH);
  return hit ? ` That is within 2% of goBILDA's ${hit[0]} pod (${fmtValue(hit[1], 4)}).` : '';
}

/**
 * OCTOQUAD (item 11 S43): the forward (x) pod and the strafe (y) pod, each with its direction and ticks per inch, over
 * the tape distance when one was typed, else the lane distance the robot used.  Read-only: Pedro's OctoQuadConfig
 * targets stay at phase 3 (no value to accept); `canon` keeps podDirection.x and podDirection.y (1 FORWARD, −1 REVERSE)
 * and ticksPerInch.x and ticksPerInch.y for later.
 */
function analyzeOctoQuad(run: TestRun, ctx: AnalyzeContext): TestAnalysis {
  const v = run.values;
  const count = num(v.podCount);
  if (count === 0) {
    return refused('OCTOQUAD', runFailed(run) ?? 'No OctoQuad pod channels were read. Name the parallel and perpendicular pod channels in Setup, then run it again.');
  }
  if (v.forwardDone !== true) {
    return refused('OCTOQUAD', runFailed(run) ?? 'The push forward did not finish. Push the robot forward, hold it still for a moment, and run it again.');
  }
  const typed = num(ctx.typedDistanceIn);
  const dist = typed > 0 ? typed : num(v.distanceIn);
  if (!(dist > 0)) return refused('OCTOQUAD', 'Enter the distance you pushed the robot, in inches.');
  const forward = nums(v.forwardPods);
  const left = v.leftDone === true ? nums(v.leftPods) : null;
  const pods = octoQuadPods(forward, left, dist);
  const x = pods.find((p) => p.axis === 'x');
  const y = pods.find((p) => p.axis === 'y');
  if (!x && !y) return refused('OCTOQUAD', "No pod counted during the pushes. Check the OctoQuad's pod channels and cables in Setup.");
  const notes: string[] = [];
  const warnings: string[] = [];
  const canon: Record<string, number> = {};
  const n = forward.length;
  for (const [p, word] of [
    [x, 'forward (x)'],
    [y, 'strafe (y)'],
  ] as const) {
    if (!p) continue;
    const moving = p.axis === 'x' ? 'forward' : 'left';
    const name = podName(p.pod, n);
    notes.push(
      `The ${word} pod is ${name}: ${p.direction} (it counted ${p.direction === 'FORWARD' ? 'up' : 'down'} moving ${moving}), ${fmtValue(p.ticksPerInch, 4)} ticks per inch.${presetWords(p.ticksPerInch)}`,
    );
    canon[`podDirection.${p.axis}`] = p.direction === 'REVERSE' ? -1 : 1;
    canon[`ticksPerInch.${p.axis}`] = p.ticksPerInch;
    if (finite(p.crossTalk) && p.crossTalk > OCTOQUAD_CROSS_LIMIT) {
      warnings.push(
        `The ${word} pod also counted ${fmtPct(p.crossTalk)} of its own push in the other push. Push straighter, along a wall or a tape, and run it again.`,
      );
    }
    // Setup names the parallel pod first and the perpendicular pod last: a pod on the other axis means swapped channels.
    if (n === 2 && ((p.axis === 'x' && p.pod !== 0) || (p.axis === 'y' && p.pod !== 1))) {
      warnings.push(`The ${word} pod is ${name}. The parallel and perpendicular channels in Setup may be swapped.`);
    }
  }
  // Without the push to the left a strafe pod cannot count, so only a run with both pushes flags a still pod.
  for (const p of left ? pods : []) {
    if (!p.axis) warnings.push(`${capitalize(podName(p.pod, n))} barely counted in either push. Check its channel number and cable.`);
  }
  const sameAxis = pods.filter((p) => p.axis === 'x').length > 1 || pods.filter((p) => p.axis === 'y').length > 1;
  if (sameAxis) warnings.push('Two pods followed the same push. Check the pod channels in Setup.');
  if (!left) {
    if (v.lateral === true) warnings.push('The push to the left did not finish, so the strafe pod has no result. Run it again and push the robot to its left too.');
    else notes.push('Only the push forward was measured, so the strafe pod has no result.');
  } else if (!y) {
    warnings.push('No pod followed the push to the left. Check the perpendicular pod channel in Setup.');
  }
  if (x && y && Math.abs(x.ticksPerInch - y.ticksPerInch) / Math.max(x.ticksPerInch, y.ticksPerInch) > POD_AGREE) {
    warnings.push(
      `The two pods read ${fmtValue(x.ticksPerInch, 4)} and ${fmtValue(y.ticksPerInch, 4)} ticks per inch. If they are the same type of pod, measure the distance and push again.`,
    );
  }
  const poseIn = num(v.forwardPoseIn);
  if (poseIn > 0) notes.push(`The OctoQuad's own localizer read ${fmtValue(poseIn, 4)} in for the push forward of ${fmtValue(dist, 4)} in.`);
  notes.push(`Over ${fmtValue(dist, 4)} in ${typed > 0 ? '(your tape distance)' : '(the lane distance)'}.`);
  notes.push(OCTOQUAD_DIRECTION_NOTE, OCTOQUAD_READ_ONLY_NOTE, OCTOQUAD_NOT_HUB_TESTED);
  return analysis('OCTOQUAD', { values: [], produces: [], notes, warnings, canon });
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

// ------------------------------------------------------------------------------------------------ entry

/** BRAKE's guidance where it fails (item 7 S9 found it on the simulator's defaults). */
export const BRAKE_ROOM_HINT =
  'A robot that coasts more than 24 in from a full-power strafe passes the overrun limit on the default settings, and the test stops with a fault. Give it a longer lane (raise the distance) or lower the first power, then run it again.';

/**
 * Analyzes one run.  `exclude` is the student's exclusion mask over the scatter points (ScatterFit); the analysis is
 * run again with it whenever it changes.  Never throws: a refusal says why in words.
 */
export function analyzeRun(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  const a = analyzeTest(run, ctx, exclude);
  return ctx.profile === 'rr05' ? withRr05Values(a, ctx) : a;
}

/**
 * Road Runner 0.5.x keeps its own units (power, inches, LATERAL_MULTIPLIER), so its targets take the values rr05Values
 * works out from this run's canonical values, plus the inches per tick accepted earlier for LATERAL_MULTIPLIER.  Only the
 * targets this test measures (their measuredBy) are added.
 */
function withRr05Values(a: TestAnalysis, ctx: AnalyzeContext): TestAnalysis {
  if (!a.ok) return a;
  const known: Record<string, number> = {};
  if (num(ctx.known?.inPerTick) > 0) known.inPerTick = num(ctx.known?.inPerTick);
  const out = rr05Values({ ...known, ...a.canon }, { drive: ctx.drive });
  // The feedforward in volts beside its power-unit value, so the two units are never mixed up.
  const volts: Record<string, string | undefined> = {
    [rr05ResultKey('DriveConstants.kStatic')]: finite(a.canon['kS.V']) ? `${fmtValue(a.canon['kS.V'], 3)} V at ${NOMINAL_VOLTS} V` : undefined,
    [rr05ResultKey('DriveConstants.kV')]: finite(a.canon['kV.Vin']) ? `${fmtValue(a.canon['kV.Vin'], 4)} V per in/s at ${NOMINAL_VOLTS} V` : undefined,
    [rr05ResultKey('DriveConstants.kA')]: finite(a.canon['kA.Vin2']) ? `${fmtValue(a.canon['kA.Vin2'], 4)} V per in/s² at ${NOMINAL_VOLTS} V` : undefined,
  };
  const values: MeasuredValue[] = [];
  // Only the targets this robot has (their `when`: the dead-wheel geometry for three dead wheels, SampleMecanumDrive's
  // values for mecanum).
  for (const t of targetsFor(rr05Targets, { drive: ctx.drive, localizer: ctx.localizer ?? undefined })) {
    const v = t.result ? out[t.result] : undefined;
    if (v === undefined || !t.measuredBy?.includes(a.test)) continue;
    const inches = volts[t.result as string];
    values.push({ key: t.result as string, label: t.label ?? t.member, value: v, units: t.units, ...(inches ? { inches } : {}), estimator: t.suggestion ? KINETIC_SUGGEST : KINETIC, suggestion: t.suggestion || undefined });
  }
  if (values.length === 0) return a;
  return { ...a, values: [...a.values, ...values], notes: a.notes.filter((n) => n !== NO_TARGET_NOTE) };
}

function analyzeTest(run: TestRun, ctx: AnalyzeContext, exclude?: ArrayLike<boolean>): TestAnalysis {
  try {
    const failed = runFailed(run);
    // A test the student ends with STOP may still have usable data (LOCALIZATION, OTOS hand turns, a partial ramp).
    const stopOk = run.test === 'LOCALIZATION' || run.test === 'OTOS' || run.test.startsWith('RAMP_');
    // These keep what finished before a stop (trials, passes, or pushes) and say why when nothing did.
    const partialOk = run.test === 'BRAKE' || run.test === 'FEEDBACK' || run.test === 'PIDF_LOOP' || run.test === 'PREDICTIVE_BRAKE' || run.test === 'CENTRIPETAL' || run.test === 'OCTOQUAD';
    if (failed && !stopOk && !partialOk) return refused(run.test, failed);
    switch (run.test) {
      case 'IMU':
        return analyzeImu(run, ctx);
      case 'DIRECTIONS':
        return analyzeDirections(run, ctx);
      case 'PUSH_FORWARD':
        return analyzePush(run, ctx, false);
      case 'PUSH_LATERAL':
        return analyzePush(run, ctx, true);
      case 'SPIN_OFFSETS':
        return analyzeSpin(run, ctx);
      case 'OTOS':
        return analyzeOtos(run, ctx);
      case 'RAMP_FORWARD':
        return analyzeRampForward(run, ctx, exclude);
      case 'RAMP_LATERAL':
        return analyzeRampLateral(run, ctx, exclude);
      case 'RAMP_ANGULAR':
        return analyzeRampAngular(run, ctx, exclude);
      case 'FF_CHECK':
        return analyzeFfCheck(run, ctx, exclude);
      case 'VMAX':
        return analyzeVmax(run, ctx);
      case 'DECEL':
        return analyzeDecel(run, ctx);
      case 'HEADING_BRAKE':
        return analyzeHeadingBrake(run, ctx, exclude);
      case 'HEADING_ID':
        return analyzeHeadingId(run, ctx);
      case 'BRAKE':
        return analyzeBrake(run, ctx, exclude);
      case 'TRANSLATIONAL_ID':
        return analyzeTranslationalId(run, ctx);
      case 'ODOMETRY_CHECK':
        return analyzeOdometryCheck(run, ctx);
      case 'LOCALIZATION':
        return analyzeLocalization(run, ctx);
      case 'FEEDBACK':
        return analyzeFeedback(run, ctx);
      case 'PREDICTIVE_BRAKE':
        return analyzePredictiveBrake(run, exclude);
      case 'PIDF_LOOP':
        return analyzePidfLoop(run);
      case 'CENTRIPETAL':
        return analyzeCentripetal(run);
      case 'OCTOQUAD':
        return analyzeOctoQuad(run, ctx);
      default:
        return refused(run.test, 'This test has no result to accept in this version.');
    }
  } catch (e) {
    return refused(run.test, `Kinetic could not read this run: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// ------------------------------------------------------------------------------------------------ CSV

/** The run's samples as CSV text (one header row, then one row per sample), for the raw-data export. */
export function samplesCsv(columns: readonly string[] | null, rows: readonly (readonly number[])[]): string {
  if (!columns || !columns.length) return '';
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [columns.map(esc).join(',')];
  for (const r of rows) lines.push(columns.map((_, i) => (i < r.length && finite(r[i]) ? String(r[i]) : '')).join(','));
  return `${lines.join('\n')}\n`;
}
