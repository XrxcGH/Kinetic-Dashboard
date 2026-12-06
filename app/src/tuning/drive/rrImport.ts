// Road Runner 1.0 tuning-log import (DRIVE-TUNING-SPEC §5.4; item 10 S42a).  Reads the JSON files road-runner-ftc's
// ramp loggers save (ForwardRampLogger, LateralRampLogger, AngularRampLogger in Tuning.kt; field names as recorded in
// research Run B and checked against road-runner-ftc v0.1.25) and returns exactly the inputs rrFits.ts takes, or one
// plain error sentence.  Written for Kinetic from the field list; no RR code is copied.
//
// File shape: one anonymous object per logger.  Each series is a "signal" {times: number[], values: number[]} (times in
// seconds), or a list of signals (one per motor or encoder).
//   forward-ramp: type, powers[], voltages, forwardEncPositions[], forwardEncVels[], forwardEncFixVels (booleans)
//   lateral-ramp: type, frontLeftPower, backLeftPower, frontRightPower, backRightPower, voltages, perpEncPositions[],
//                 perpEncVels[], perpEncFixVels
//   angular-ramp: type, leftPowers[], rightPowers[], voltages, {left,right,par,perp}EncPositions[], ...EncVels[],
//                 ...EncFixVels, angVels[x, y, z] (radians per second)
// Tolerance across versions: unknown fields are ignored; a missing velocity list means velocities are worked out from
// positions; a missing *FixVels list means the same (it is the only way to know which encoders are REV hub ports whose
// 16-bit velocity needs the overflow repair, and a hub velocity read without the repair can be wrong); a missing type
// means mecanum (with a note); a forward file without `powers` uses leftPowers and rightPowers.  Every series is cut to
// the shortest one.  The row clock is the voltages' times (every signal is sampled once per logger loop).
//
// kS and kV from the forward ramp feed the lateral ramp and the dead-wheel angular ramp (`rrFeedInputs`), so the student
// never retypes them (RR's own pages ask for them).  Pure module, tested in node.
import type { RrTuningKind } from '@shared/ipc';
import type {
  AngularDeadWheelInputs,
  AngularDriveEncoderInputs,
  DriveKind,
  ForwardRampResult,
  LateralRampInputs,
  MecanumPowers,
  MotorEncoder,
  RampLog,
} from './rrFits.ts';
import type { EncoderSeries } from './lynx.ts';

/** The dead-wheel angular inputs before kS and kV are known (they come from the forward ramp). */
export type RrDeadWheelBase = Omit<AngularDeadWheelInputs, 'kS' | 'kV'>;

interface RrFileBase {
  drive: DriveKind;
  log: RampLog;
  /** Plain sentences about what the parser assumed (shown under the plots). */
  notes: string[];
}

export interface RrForwardRampFile extends RrFileBase {
  kind: 'forward-ramp';
  /** Every drive motor's power: forwardRampFit's `powers`. */
  powers: number[][];
  /** The forward (parallel) encoders: forwardRampFit's `encoders`. */
  encoders: EncoderSeries[];
}

export interface RrLateralRampFile extends RrFileBase {
  kind: 'lateral-ramp';
  powers: MecanumPowers;
  perpEncoders: EncoderSeries[];
}

export interface RrAngularRampFile extends RrFileBase {
  kind: 'angular-ramp';
  /** IMU rates in radians per second (checkSpinAxis). */
  imuRates: { x: number[]; y: number[]; z: number[] };
  /** Drive-encoder inputs when the file has left and right encoders (angularRampDriveEncoders). */
  driveEncoders: AngularDriveEncoderInputs | null;
  /** Dead-wheel inputs when it has parallel or perpendicular encoders (angularRampDeadWheels, after rrFeedInputs). */
  deadWheels: RrDeadWheelBase | null;
}

export type RrRampFile = RrForwardRampFile | RrLateralRampFile | RrAngularRampFile;

export type RrImportResult = { ok: true; file: RrRampFile } | { ok: false; error: string };

/** Each kind with its article, for sentences. */
const KIND_NAME: Record<RrTuningKind, string> = {
  'forward-ramp': 'a forward ramp',
  'lateral-ramp': 'a lateral ramp',
  'angular-ramp': 'an angular ramp',
};

const NOT_RR = 'This file is not a Road Runner ramp log.';
const MIN_ROWS = 4;

// ------------------------------------------------------------------------------------------------ reading

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

interface Signal {
  times: number[] | null;
  values: number[];
}

/** A number, a numeric string (Jackson writes "NaN"), or NaN. */
function num(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '') return Number(v);
  return NaN;
}

/** One signal: {times, values}, or a bare list of values (no times). */
function signal(v: unknown): Signal | null {
  if (Array.isArray(v)) return { times: null, values: v.map(num) };
  if (!isObj(v) || !Array.isArray(v.values)) return null;
  return { times: Array.isArray(v.times) ? v.times.map(num) : null, values: v.values.map(num) };
}

/** A list of signals; null when the field is missing or any entry is not a signal. */
function signalList(v: unknown): Signal[] | null {
  if (!Array.isArray(v)) return null;
  const out: Signal[] = [];
  for (const s of v) {
    const sig = signal(s);
    if (!sig) return null;
    out.push(sig);
  }
  return out;
}

function flags(v: unknown): boolean[] | null {
  return Array.isArray(v) ? v.map((b) => b === true) : null;
}

/** JSON.parse, then once more with bare NaN and Infinity tokens read as null (some writers emit them). */
function parseJson(text: string): unknown {
  const clean = text.replace(/^\uFEFF/, '');
  try {
    return JSON.parse(clean);
  } catch {
    try {
      return JSON.parse(clean.replace(/([[,:]\s*)-?(?:NaN|Infinity)(?=\s*[,\]}])/g, '$1null'));
    } catch {
      return undefined;
    }
  }
}

/** Which logger wrote this object, from the fields only that logger writes. */
export function detectRrKind(o: Obj): RrTuningKind | null {
  if (['frontLeftPower', 'backLeftPower', 'frontRightPower', 'backRightPower'].some((k) => k in o)) return 'lateral-ramp';
  if (['angVels', 'leftEncPositions', 'rightEncPositions', 'parEncPositions'].some((k) => k in o)) return 'angular-ramp';
  if ('forwardEncPositions' in o) return 'forward-ramp';
  if ('perpEncPositions' in o) return 'lateral-ramp';
  return null;
}

/** Builds the encoder series of one group, cut to n rows. */
function encoderGroup(o: Obj, prefix: string, n: number, noteMissing: () => void): EncoderSeries[] {
  const pos = signalList(o[`${prefix}EncPositions`]) ?? [];
  const vels = signalList(o[`${prefix}EncVels`]);
  const fix = flags(o[`${prefix}EncFixVels`]);
  return pos.map((p, i) => {
    const series: EncoderSeries = { pos: p.values.slice(0, n) };
    const v = vels?.[i];
    if (v && v.values.length >= n) {
      if (fix && i < fix.length) {
        series.vel = v.values.slice(0, n);
        series.lynx = fix[i];
      } else noteMissing();
    }
    return series;
  });
}

/** Lengths of every series an analysis uses. */
function lengthsOf(o: Obj, singles: string[], lists: string[]): number[] {
  const out: number[] = [];
  for (const k of singles) {
    const s = signal(o[k]);
    if (s) out.push(s.values.length);
  }
  for (const k of lists) for (const s of signalList(o[k]) ?? []) out.push(s.values.length);
  return out;
}

/**
 * Parses one Road Runner ramp log.  `expected` is the kind the student asked for: a file of another kind is refused with
 * a sentence naming both.  Fits are not run here (rrFits.ts does that with the student's exclusions).
 */
export function parseRrTuningFile(text: string, expected?: RrTuningKind): RrImportResult {
  const root = parseJson(text);
  if (root === undefined) return { ok: false, error: 'This file is not a Road Runner ramp log (it is not valid JSON).' };
  if (!isObj(root)) return { ok: false, error: NOT_RR };
  const kind = detectRrKind(root);
  if (!kind) return { ok: false, error: NOT_RR };
  if (expected && kind !== expected) {
    return { ok: false, error: `This file is ${KIND_NAME[kind]} log, not ${KIND_NAME[expected]} log.` };
  }
  const notes: string[] = [];

  const type = typeof root.type === 'string' ? root.type.toLowerCase() : null;
  let drive: DriveKind = 'mecanum';
  if (type === 'tank') drive = 'tank';
  else if (type !== 'mecanum') notes.push('This file does not name the drive type, so Kinetic treats it as mecanum.');
  if (kind === 'lateral-ramp' && drive === 'tank') {
    return { ok: false, error: 'The lateral ramp is for mecanum drives, and this file comes from a tank drive.' };
  }

  const volts = signal(root.voltages);
  if (!volts || volts.values.length === 0) return { ok: false, error: 'This file has no battery voltages, so Kinetic cannot fit it.' };
  if (!volts.times) return { ok: false, error: 'This file has no timestamps, so Kinetic cannot fit it.' };

  // Series lengths, per kind.
  const enc = (p: string) => [`${p}EncPositions`];
  let lengths: number[];
  if (kind === 'forward-ramp') {
    const powerLists = 'powers' in root ? ['powers'] : ['leftPowers', 'rightPowers'];
    lengths = lengthsOf(root, ['voltages'], [...powerLists, ...enc('forward')]);
  } else if (kind === 'lateral-ramp') {
    lengths = lengthsOf(root, ['voltages', 'frontLeftPower', 'backLeftPower', 'frontRightPower', 'backRightPower'], enc('perp'));
  } else {
    lengths = lengthsOf(root, ['voltages'], ['leftPowers', 'rightPowers', 'angVels', ...enc('left'), ...enc('right'), ...enc('par'), ...enc('perp')]);
  }
  lengths.push(volts.times.length);
  const n = Math.min(...lengths);
  if (n < MIN_ROWS) return { ok: false, error: 'This file has too few samples to fit. Run the ramp for longer.' };
  if (Math.max(...lengths) > n) notes.push('Some series had extra samples at the end, which Kinetic left out.');

  const t = volts.times.slice(0, n);
  if (!t.every(Number.isFinite)) return { ok: false, error: 'This file has a missing timestamp, so Kinetic cannot fit it.' };
  for (let i = 1; i < n; i++) {
    if (t[i] < t[i - 1]) return { ok: false, error: 'The timestamps in this file go backward, so Kinetic cannot fit it.' };
  }
  const log: RampLog = { t, volts: volts.values.slice(0, n) };
  let velNoted = false;
  const noteVel = () => {
    if (velNoted) return;
    velNoted = true;
    notes.push('This file does not say which encoders are on a REV hub, so Kinetic worked out the speeds from positions.');
  };
  const cut = (s: Signal) => s.values.slice(0, n);

  if (kind === 'forward-ramp') {
    const listed = signalList(root.powers) ?? [...(signalList(root.leftPowers) ?? []), ...(signalList(root.rightPowers) ?? [])];
    if (listed.length === 0) return { ok: false, error: 'This file has no motor powers, so Kinetic cannot fit it.' };
    const encoders = encoderGroup(root, 'forward', n, noteVel);
    if (encoders.length === 0) return { ok: false, error: 'This file has no forward encoder data. The forward ramp needs dead wheels, a Pinpoint, or an OTOS.' };
    return { ok: true, file: { kind, drive, log, notes, powers: listed.map(cut), encoders } };
  }

  if (kind === 'lateral-ramp') {
    const wheels = ['frontLeft', 'backLeft', 'frontRight', 'backRight'] as const;
    const sigs = wheels.map((w) => signal(root[`${w}Power`]));
    if (sigs.some((s) => !s)) return { ok: false, error: 'This file is missing a motor power, so Kinetic cannot fit it.' };
    const [frontLeft, backLeft, frontRight, backRight] = sigs.map((s) => cut(s as Signal));
    const perpEncoders = encoderGroup(root, 'perp', n, noteVel);
    if (perpEncoders.length === 0) return { ok: false, error: 'This file has no perpendicular encoder data. The lateral ramp needs dead wheels, a Pinpoint, or an OTOS.' };
    return { ok: true, file: { kind, drive, log, notes, powers: { frontLeft, backLeft, frontRight, backRight }, perpEncoders } };
  }

  // angular-ramp
  const ang = signalList(root.angVels);
  if (!ang || ang.length < 3) return { ok: false, error: 'This file has no IMU turn rates, so Kinetic cannot fit it.' };
  const [x, y, z] = ang.slice(0, 3).map(cut);
  const leftPowers = (signalList(root.leftPowers) ?? []).map(cut);
  const rightPowers = (signalList(root.rightPowers) ?? []).map(cut);
  if (leftPowers.length === 0 || rightPowers.length === 0) return { ok: false, error: 'This file has no motor powers, so Kinetic cannot fit it.' };
  const left = encoderGroup(root, 'left', n, noteVel);
  const right = encoderGroup(root, 'right', n, noteVel);
  const par = encoderGroup(root, 'par', n, noteVel);
  const perp = encoderGroup(root, 'perp', n, noteVel);
  // Every motor on one side gets the same power in RR's spin, so an encoder pairs with its own motor's power when the
  // counts match and with the side's first power when they do not.
  const pair = (encs: EncoderSeries[], powers: number[][]): MotorEncoder[] =>
    encs.map((e, i) => ({ ...e, power: powers[encs.length === powers.length ? i : 0] }));
  const driveEncoders: AngularDriveEncoderInputs | null =
    left.length > 0 && right.length > 0 ? { left: pair(left, leftPowers), right: pair(right, rightPowers), zRate: z, drive } : null;
  const deadWheels: RrDeadWheelBase | null =
    par.length > 0 || perp.length > 0 ? { powers: [...leftPowers, ...rightPowers], par, perp, zRate: z, drive } : null;
  if (!driveEncoders && !deadWheels) return { ok: false, error: 'This file has no encoder data, so Kinetic cannot fit it.' };
  return { ok: true, file: { kind, drive, log, notes, imuRates: { x, y, z }, driveEncoders, deadWheels } };
}

// ------------------------------------------------------------------------------------------------ chaining

/** kS and kV in volts and encoder units. */
export interface RrFeedforward {
  kS: number;
  kV: number;
}

/** kS and kV from a forward-ramp fit (forwardRampFit or the drive-encoder angular feedforward), or null when it failed. */
export function rrFeedforward(fit: Pick<ForwardRampResult, 'ok' | 'kS' | 'kV'> | null | undefined): RrFeedforward | null {
  if (!fit || !fit.ok || !Number.isFinite(fit.kS) || !(Number.isFinite(fit.kV) && fit.kV > 0)) return null;
  return { kS: fit.kS, kV: fit.kV };
}

export interface RrFedInputs {
  /** lateralRampFit's inputs, when a lateral file is open. */
  lateral: LateralRampInputs | null;
  /** angularRampDeadWheels' inputs, when an angular file with dead wheels is open. */
  deadWheels: AngularDeadWheelInputs | null;
}

/**
 * Feeds kS and kV from the forward ramp into the lateral and dead-wheel angular analyses (§5.4).  With no forward fit
 * (or a failed one) kS and kV are NaN, so rrFits.ts refuses with its own "needs kS and kV from the forward ramp first";
 * likewise inPerTick (the forward push, or the project) for the lateral ramp.
 */
export function rrFeedInputs(
  forward: Pick<ForwardRampResult, 'ok' | 'kS' | 'kV'> | null | undefined,
  inPerTick: number | null | undefined,
  files: { lateral?: RrLateralRampFile | null; angular?: RrAngularRampFile | null },
): RrFedInputs {
  const ff = rrFeedforward(forward) ?? { kS: NaN, kV: NaN };
  return {
    lateral: files.lateral ? { kS: ff.kS, kV: ff.kV, inPerTick: inPerTick ?? NaN } : null,
    deadWheels: files.angular?.deadWheels ? { ...files.angular.deadWheels, kS: ff.kS, kV: ff.kV } : null,
  };
}
