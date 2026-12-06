// Path C library forms (MECHANISM-TOOLS-SPEC §4.2.3, T34; item 10 plan S37): which argument of each SolversLib and
// FTCLib feedforward and PIDF form holds which of the mechanism's volt gains, the unit conversions, the form labels with
// units, a sample line per form, and the InterpLUT `lut.add` export note.  Kinetic writes numbers only; the writer
// shapes are INTEROP T25's (app/electron/lib/javaPatterns.ts, FTCLIB_PATTERNS), and codegen.ts turns a form built here
// into those TargetEdits.  Pure and test-importable (node --test, erasable TypeScript): no React, no IPC.
//
// Sources read for the argument orders (released sources, read only; nothing copied):
//   - FTCLib 2.1.x and SolversLib master: SimpleMotorFeedforward(ks, kv[, ka]), ElevatorFeedforward(ks, kg, kv[, ka]),
//     ArmFeedforward(ks, kcos, kv[, ka]) with calculate(positionRadians, velocityRadPerSec, accelRadPerSecSquared);
//     PIDFController(kp, ki, kd, kf), where kF multiplies the setpoint, not the error.
//   - Motor (both libraries): setVeloCoefficients(kp, ki, kd), setFeedforwardCoefficients(ks, kv[, ka]),
//     setPositionCoefficient(kp).  VelocityControl asks for bufferFraction (0.9) × output × ACHIEVABLE_MAX_TICKS_PER_SECOND
//     ticks/s, adds the velocity PID (on ticks/s) and the feedforward (on that target and the encoder's ticks/s²), and
//     divides the sum by ACHIEVABLE_MAX_TICKS_PER_SECOND to get power.  PositionControl sets power = output × kP × the
//     error in getDistance() units (encoder ticks unless setDistancePerPulse was called).  ACHIEVABLE_MAX_TICKS_PER_SECOND
//     = CPR × RPM / 60, from the GoBILDA preset or the CPR and RPM the MotorEx was built with (GOBILDA_PRESETS below).
//   - NextFTC v2: the builder names were NOT verified against the released v2 sources in S37, so its form stays behind
//     NEXTFTC_V2_VERIFIED (off).  NextFTC v1 (GPL-3.0) is a concept reference only.
import { radiansPerUnit } from './types.ts';
import type { AnyKineticMechanism, GainKey, MechanismType, MechanismUnits } from './types.ts';
import type { CatalogMotor } from '../../shared/motorCatalog.ts';

// ------------------------------------------------------------------------------------------------ flags and libraries

/**
 * True only once the NextFTC v2 builder names are checked against the released v2 sources (MECH T34's gate).  S37 did
 * not verify them, so the NextFTC form is never offered unless a developer turns on the override (pathCLibraries).
 */
export const NEXTFTC_V2_VERIFIED = false;

/** The localStorage key of the developer override that shows the unverified NextFTC v2 form anyway. */
export const NEXTFTC_V2_DEV_KEY = 'kinetic.dev.nextftcV2Forms';

export type PathCLibrary = 'solverslib' | 'ftclib' | 'nextftc';

export interface PathCLibraryInfo {
  id: PathCLibrary;
  label: string;
  /** The package the team's imports start with. */
  pkg: string;
  /** One sentence the card shows under the picker, or ''. */
  note: string;
}

export const PATH_C_LIBRARIES: Record<PathCLibrary, PathCLibraryInfo> = {
  solverslib: { id: 'solverslib', label: 'SolversLib', pkg: 'com.seattlesolvers.solverslib', note: '' },
  ftclib: {
    id: 'ftclib',
    label: 'FTCLib',
    pkg: 'com.arcrobotics.ftclib',
    note: 'FTCLib has had no release since 2.1.1. SolversLib keeps the same class and method names.',
  },
  nextftc: {
    id: 'nextftc',
    label: 'NextFTC v2 (not verified)',
    pkg: 'dev.nextftc',
    note: 'These builder names are not verified against the released NextFTC v2 sources yet. Check each one before you use it.',
  },
};

/** The libraries the card offers: SolversLib and FTCLib, plus NextFTC v2 only when verified or the override is on. */
export function pathCLibraries(override = false): PathCLibrary[] {
  return NEXTFTC_V2_VERIFIED || override ? ['solverslib', 'ftclib', 'nextftc'] : ['solverslib', 'ftclib'];
}

// ------------------------------------------------------------------------------------------------ forms

export type PathCFormId = 'elevatorFF' | 'armFF' | 'simpleFF' | 'pidf' | 'motorVelocity' | 'motorPosition' | 'nextPosition';

/** What the values are in: volts (the mechanism's own gains) or motor power at 12 V (volts ÷ 12). */
export type PathCOutput = 'volts' | 'power';

/** Which position the team's code passes: the mechanism's unit (inches, degrees, ...) or raw encoder ticks. */
export type PathCMeasure = 'units' | 'ticks';

/** The FTCLib and SolversLib writer pattern a call maps to (javaPatterns.ts FtcLibPatternId), when there is one. */
export type PathCPattern = 'setVeloCoefficients' | 'setFeedforwardCoefficients' | 'setPositionCoefficient' | 'pidfController';

export interface PathCArg {
  /** The argument as the library names it (kS, kCos, kV, kA, kP, kI, kD, kF). */
  name: string;
  /** The Kinetic gain it comes from ('kF': kV for a speed, 0 for a position). */
  gain: GainKey | 'kF';
  /** The converted value, or null when it cannot be computed yet (see the form's problems). */
  value: number | null;
  /** Units of the value as the library uses it. */
  units: string;
  /** True when the argument is left out (kA of 0 fits the shorter overload too). */
  omitted?: boolean;
}

export interface PathCCall {
  kind: 'constructor' | 'setter' | 'builder';
  /** The class for a constructor (ArmFeedforward), the method for a setter or a builder step. */
  name: string;
  pattern?: PathCPattern;
  args: PathCArg[];
}

export interface PathCForm {
  id: PathCFormId;
  library: PathCLibrary;
  /** The picker's label. */
  label: string;
  /** How the code reads, with argument names, for example `new ArmFeedforward(kS, kCos, kV, kA)`. */
  signature: string;
  /** One line about the units, for example "Radians: kV in V/(rad/s)". */
  unitsLabel: string;
  calls: PathCCall[];
  /** The sample line (or lines) with the values, ready to paste. */
  sample: string;
  /** How the values were converted from the mechanism's volt gains. */
  conversion: string;
  notes: string[];
  /** Why a value is missing; empty when every value is known. */
  problems: string[];
  /** The max ticks/s the Motor forms used, or null. */
  maxTicksPerSecond: number | null;
  /** True when the library's names for this form were not verified against its released sources. */
  unverified: boolean;
}

interface FormDef {
  id: PathCFormId;
  label: string;
  library: 'shared' | 'nextftc';
  /** The output and measure pickers apply. */
  output: boolean;
  measure: boolean;
}

const FORMS: Record<PathCFormId, FormDef> = {
  elevatorFF: { id: 'elevatorFF', label: 'Elevator feedforward', library: 'shared', output: true, measure: true },
  armFF: { id: 'armFF', label: 'Arm feedforward (radians)', library: 'shared', output: true, measure: false },
  simpleFF: { id: 'simpleFF', label: 'Simple motor feedforward', library: 'shared', output: true, measure: true },
  pidf: { id: 'pidf', label: 'PIDF controller', library: 'shared', output: true, measure: true },
  motorVelocity: { id: 'motorVelocity', label: 'Motor velocity control (MotorEx)', library: 'shared', output: false, measure: false },
  motorPosition: { id: 'motorPosition', label: 'Motor position control (MotorEx)', library: 'shared', output: false, measure: false },
  nextPosition: { id: 'nextPosition', label: 'Position constants builder', library: 'nextftc', output: false, measure: false },
};

export const PATH_C_FORM_LABELS: Record<PathCFormId, string> = Object.fromEntries(
  Object.values(FORMS).map((f) => [f.id, f.label]),
) as Record<PathCFormId, string>;

/** True when the form has the volts or power picker. */
export const formHasOutput = (id: PathCFormId): boolean => FORMS[id].output;
/** True when the form has the "position you pass" picker. */
export const formHasMeasure = (id: PathCFormId): boolean => FORMS[id].measure;
/** True for the MotorEx forms, which need the motor's max ticks/s. */
export const formNeedsMaxTicks = (id: PathCFormId): boolean => id === 'motorVelocity';

const isVelocity = (t: MechanismType): boolean => t === 'flywheel' || t === 'roller';

/** The forms a mechanism can use in a library, in the picker's order (none for servo positions). */
export function pathCForms(m: Pick<AnyKineticMechanism, 'type' | 'gains'>, library: PathCLibrary): PathCFormId[] {
  if (m.type === 'servo') return [];
  if (library === 'nextftc') return isVelocity(m.type) ? [] : ['nextPosition'];
  if (m.type === 'lift') return m.gains.gravity === 'NONE' ? ['elevatorFF', 'simpleFF', 'pidf', 'motorPosition'] : ['elevatorFF', 'pidf', 'motorPosition'];
  if (m.type === 'arm') return ['armFF', 'pidf', 'motorPosition'];
  if (m.type === 'turret') return ['simpleFF', 'pidf', 'motorPosition'];
  return ['simpleFF', 'pidf', 'motorVelocity'];
}

// ------------------------------------------------------------------------------------------------ conversions

/** A value as code: at most 6 significant digits, never -0. */
export function formNumber(x: number): string {
  const r = Number(x.toPrecision(6));
  return Object.is(r, -0) ? '0' : String(r);
}

const round6 = (x: number): number => Number(formNumber(x));

/** Volts → the picked output: volts as is, or motor power at 12 V. */
export function toOutput(volts: number, output: PathCOutput): number {
  return output === 'power' ? volts / 12 : volts;
}

/** Gains that do not scale with the position unit (constant volts). */
const CONSTANT_GAINS: ReadonlySet<string> = new Set(['kS', 'kG']);

/**
 * A volt gain per mechanism unit → per encoder tick (`ticksPerUnit` ticks in one unit), or as is for kS and kG and for
 * measure 'units'.  Null when ticks are asked for and ticks per unit is not known.
 */
export function perMeasure(value: number, gain: GainKey | 'kF', measure: PathCMeasure, ticksPerUnit: number | null): number | null {
  if (CONSTANT_GAINS.has(gain) || measure === 'units') return value;
  return ticksPerUnit != null && ticksPerUnit > 0 ? value / ticksPerUnit : null;
}

/**
 * ArmFeedforward takes radians: a gain per degree (or per revolution) → per radian, so kV and kA from V/(deg/s) are
 * × 180/π.  kS and kCos stay volts.  Null when the arm's unit is not an angle.
 */
export function perRadian(value: number, gain: GainKey | 'kF', units: MechanismUnits): number | null {
  if (CONSTANT_GAINS.has(gain)) return value;
  const rpu = radiansPerUnit(units);
  return rpu ? value / rpu : null;
}

/**
 * FTCLib and SolversLib Motor coefficients from a volt gain: the Motor divides its PID plus feedforward by the
 * MotorEx's max ticks/s to get power, so each coefficient is the volt gain × maxTicksPerSecond ÷ 12, per encoder tick
 * (kS has no unit to convert).  Null without ticks per unit or a positive max ticks/s.
 */
export function motorCoefficient(value: number, gain: GainKey, ticksPerUnit: number | null, maxTicksPerSecond: number | null): number | null {
  if (!(maxTicksPerSecond != null && maxTicksPerSecond > 0)) return null;
  const scale = maxTicksPerSecond / 12;
  if (gain === 'kS') return value * scale;
  return ticksPerUnit != null && ticksPerUnit > 0 ? (value / ticksPerUnit) * scale : null;
}

/** Motor.setPositionCoefficient(kP): power per encoder tick of error, from kP in volts per mechanism unit. */
export function positionCoefficient(kP: number, ticksPerUnit: number | null): number | null {
  return ticksPerUnit != null && ticksPerUnit > 0 ? kP / ticksPerUnit / 12 : null;
}

// ------------------------------------------------------------------------------------------------ max ticks/s

/** The GoBILDA presets of FTCLib's and SolversLib's Motor.GoBILDA (CPR and RPM as both libraries list them). */
export const GOBILDA_PRESETS: Readonly<Record<string, { cpr: number; rpm: number }>> = {
  RPM_30: { cpr: 5264, rpm: 30 },
  RPM_43: { cpr: 3892, rpm: 43 },
  RPM_60: { cpr: 2786, rpm: 60 },
  RPM_84: { cpr: 1993.6, rpm: 84 },
  RPM_117: { cpr: 1425.2, rpm: 117 },
  RPM_223: { cpr: 753.2, rpm: 223 },
  RPM_312: { cpr: 537.6, rpm: 312 },
  RPM_435: { cpr: 383.6, rpm: 435 },
  RPM_1150: { cpr: 145.6, rpm: 1150 },
  RPM_1620: { cpr: 103.6, rpm: 1620 },
  BARE: { cpr: 28, rpm: 6000 },
};

/** ACHIEVABLE_MAX_TICKS_PER_SECOND for a CPR and RPM: CPR × RPM / 60. */
export const maxTicksFor = (cpr: number, rpm: number): number => (cpr * rpm) / 60;

/** ACHIEVABLE_MAX_TICKS_PER_SECOND of a GoBILDA preset name (RPM_312), or null for an unknown name or NONE. */
export function presetMaxTicks(name: string): number | null {
  const p = GOBILDA_PRESETS[name];
  return p ? maxTicksFor(p.cpr, p.rpm) : null;
}

export type MaxTicksSource = 'catalog' | 'typed' | 'code';

export interface MaxTicks {
  value: number;
  source: MaxTicksSource;
  /** Where it came from, for the card ("goBILDA 5203 ... in the motor catalog", "GoBILDA.RPM_312 in Shooter.java"). */
  from: string;
}

/**
 * The catalog default for the mechanism's motor (free RPM × encoder counts per revolution / 60), or null when the
 * setup names no catalog or typed motor.  Only a prefilled default: the MotorEx's own preset or CPR and RPM win.
 */
export function catalogMaxTicks(m: Pick<AnyKineticMechanism, 'physics'>, motors: readonly CatalogMotor[] = []): MaxTicks | null {
  const ph = m.physics;
  if (ph?.motor) {
    const c = motors.find((x) => x.id === ph.motor);
    if (c && c.freeRpm > 0 && c.encoderCountsPerRev > 0) {
      return { value: maxTicksFor(c.encoderCountsPerRev, c.freeRpm), source: 'catalog', from: `${c.vendor} ${c.model}` };
    }
  } else if (ph?.motorOther) {
    const o = ph.motorOther;
    if (o.freeRpm != null && o.freeRpm > 0 && o.encoderCountsPerRev != null && o.encoderCountsPerRev > 0) {
      return { value: maxTicksFor(o.encoderCountsPerRev, o.freeRpm), source: 'catalog', from: 'the motor values you typed in Devices' };
    }
  }
  return null;
}

export interface MotorExFound {
  /** ACHIEVABLE_MAX_TICKS_PER_SECOND that construction gives. */
  value: number;
  /** The configuration name in the construction. */
  name: string;
  /** How the code builds it: "GoBILDA.RPM_312" or "CPR 537.6 and RPM 312". */
  how: string;
  /** 1-based line. */
  line: number;
}

/** The source with every comment blanked to spaces, newlines kept (so line numbers stay right); strings are kept. */
function blankComments(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') {
        out += ' ';
        i++;
      }
    } else if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? src.length : end + 2;
      for (; i < stop; i++) out += src[i] === '\n' ? '\n' : ' ';
    } else if (c === '"') {
      out += c;
      i++;
      while (i < src.length && src[i] !== '"' && src[i] !== '\n') {
        if (src[i] === '\\' && i + 1 < src.length) {
          out += src[i] + src[i + 1];
          i += 2;
        } else out += src[i++];
      }
      if (i < src.length) out += src[i++];
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?[dDfF]?$/;

/**
 * Every `new MotorEx(hardwareMap, "<name>", <GoBILDA preset>)` or `new MotorEx(hardwareMap, "<name>", <cpr>, <rpm>)` (and
 * the same for Motor, and Kotlin's form without `new`) in Java or Kotlin source, with the max ticks/s it gives.  Only
 * literal names, presets, and numbers count.  With `motorName`, only constructions of that configuration name.
 */
export function findMotorExMaxTicks(src: string, motorName: string | null = null): MotorExFound[] {
  const text = blankComments(src);
  const out: MotorExFound[] = [];
  const re = /(?<![\w.])(?:new\s+)?(?:[A-Za-z_$][\w$]*\.)*(MotorEx|Motor)\s*\(([^()]*)\)/g;
  for (const m of text.matchAll(re)) {
    const args = m[2].split(',').map((s) => s.trim());
    if (args.length < 3) continue;
    const nm = /^"((?:[^"\\]|\\.)*)"$/.exec(args[1]);
    if (!nm) continue;
    const name = nm[1];
    if (motorName != null && name !== motorName) continue;
    let value: number | null = null;
    let how = '';
    if (args.length === 3) {
      const preset = /(?:^|\.)GoBILDA\.([A-Z0-9_]+)$/.exec(args[2]);
      if (preset) {
        value = presetMaxTicks(preset[1]);
        how = `GoBILDA.${preset[1]}`;
      }
    } else if (args.length === 4 && NUMBER.test(args[2]) && NUMBER.test(args[3])) {
      const cpr = parseFloat(args[2]);
      const rpm = parseFloat(args[3]);
      if (cpr > 0 && rpm > 0) {
        value = maxTicksFor(cpr, rpm);
        how = `CPR ${formNumber(cpr)} and RPM ${formNumber(rpm)}`;
      }
    }
    if (value == null || !(value > 0)) continue;
    const line = text.slice(0, m.index).split('\n').length;
    out.push({ value, name, how, line });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ building a form

export interface PathCOptions {
  library: PathCLibrary;
  output?: PathCOutput;
  measure?: PathCMeasure;
  /** The MotorEx's max ticks/s (Motor forms). */
  maxTicksPerSecond?: number | null;
  /** The variable the sample line uses (default per form). */
  variable?: string;
}

/** The unit of a gain as a library uses it: `out` is V or power, `u` the position unit (in, tick, rad). */
function gainUnits(gain: GainKey | 'kF', out: string, u: string, velocity: boolean): string {
  if (gain === 'kS' || gain === 'kG') return out;
  if (gain === 'kF') return `${out}/(${u}/s)`;
  if (!velocity) {
    if (gain === 'kV' || gain === 'kD') return `${out}/(${u}/s)`;
    if (gain === 'kA') return `${out}/(${u}/s²)`;
    if (gain === 'kP') return `${out}/${u}`;
    return `${out}/(${u}·s)`; // kI
  }
  if (gain === 'kV' || gain === 'kP') return `${out}/(${u}/s)`;
  if (gain === 'kA' || gain === 'kD') return `${out}/(${u}/s²)`;
  return `${out}/${u}`; // kI
}

const UNIT_SINGULAR: Record<MechanismUnits, string> = { in: 'in', deg: 'deg', rev: 'rev', ticks: 'tick' };
/** A unit symbol as a word, for "Position error in inches". */
const UNIT_WORDS: Record<string, string> = { in: 'inches', deg: 'degrees', rev: 'revolutions', tick: 'encoder ticks' };
const DEFAULT_VARIABLE: Record<PathCFormId, string> = {
  elevatorFF: 'feedforward',
  armFF: 'feedforward',
  simpleFF: 'feedforward',
  pidf: 'pidf',
  motorVelocity: 'motor',
  motorPosition: 'motor',
  nextPosition: 'motor',
};

/** A call's argument list as code: values where known, names otherwise; omitted arguments left out. */
function argList(args: readonly PathCArg[]): string {
  return args.filter((a) => !a.omitted).map((a) => (a.value == null ? a.name : formNumber(a.value))).join(', ');
}

/**
 * The form `id` for a mechanism: each argument's value converted from the mechanism's volt gains, its units, the sample
 * line, the conversion in words, notes, and what is missing.  Values are rounded to 6 significant digits.
 */
export function buildPathCForm(id: PathCFormId, m: AnyKineticMechanism, o: PathCOptions): PathCForm {
  const def = FORMS[id];
  const output: PathCOutput = def.output ? o.output ?? 'volts' : 'volts';
  const measure: PathCMeasure = def.measure ? o.measure ?? 'units' : 'units';
  const velocity = isVelocity(m.type);
  const g = m.gains;
  const tpu = m.units === 'ticks' ? 1 : m.ticksPerUnit;
  const out = output === 'power' ? 'power' : 'V';
  const u = measure === 'ticks' ? 'tick' : UNIT_SINGULAR[m.units];
  const variable = o.variable && /^[A-Za-z_$][\w$]*$/.test(o.variable) ? o.variable : DEFAULT_VARIABLE[id];
  const problems: string[] = [];
  const notes: string[] = [];
  const needTicks = `Type the encoder ticks per ${UNIT_SINGULAR[m.units] === 'in' ? 'inch' : m.units === 'deg' ? 'degree' : 'revolution'} in Calibrate first, so Kinetic can convert to ticks.`;
  const outNote = output === 'power'
    ? 'Values are motor power at 12 V (volts ÷ 12).'
    : 'Values are volts: divide the result by the battery voltage before setPower, or pick power at 12 V.';
  let maxTicks: number | null = null;
  let calls: PathCCall[] = [];
  let signature = '';
  let unitsLabel = '';
  let conversion = '';
  let sample = '';
  let unverified = false;

  const scaled = (gain: GainKey | 'kF', volts: number): number | null => {
    const v = perMeasure(volts, gain, measure, tpu);
    return v == null ? null : round6(toOutput(v, output));
  };
  const kaArg = (value: number | null, units: string): PathCArg => ({ name: 'kA', gain: 'kA', value, units, omitted: value === 0 });

  switch (id) {
    case 'elevatorFF':
    case 'simpleFF': {
      const cls = id === 'elevatorFF' ? 'ElevatorFeedforward' : 'SimpleMotorFeedforward';
      const args: PathCArg[] = [{ name: 'kS', gain: 'kS', value: scaled('kS', g.kS), units: out }];
      if (id === 'elevatorFF') args.push({ name: 'kG', gain: 'kG', value: scaled('kG', g.gravity === 'STATIC' ? g.kG : 0), units: out });
      args.push({ name: 'kV', gain: 'kV', value: scaled('kV', g.kV), units: gainUnits('kV', out, u, true) });
      args.push(kaArg(scaled('kA', g.kA), gainUnits('kA', out, u, true)));
      calls = [{ kind: 'constructor', name: cls, args }];
      signature = `new ${cls}(${args.map((a) => a.name).join(', ')})`;
      unitsLabel = `Speeds in ${u}/s: kV in ${gainUnits('kV', out, u, true)}, kA in ${gainUnits('kA', out, u, true)}`;
      conversion = m.units === 'ticks'
        ? "The mechanism's gains are already per tick, so pass speeds in ticks/s."
        : measure === 'ticks'
        ? `The mechanism's gains per ${UNIT_SINGULAR[m.units]} divided by ${tpu ? formNumber(tpu) : 'the'} ticks per ${UNIT_SINGULAR[m.units]}, so pass speeds in ticks/s.`
        : `The mechanism's gains as they are: ${cls} works in any unit, so pass speeds in ${UNIT_SINGULAR[m.units]}/s.`;
      sample = `${cls} ${variable} = new ${cls}(${argList(args)});`;
      if (id === 'elevatorFF' && g.gravity !== 'STATIC') notes.push('This setup has no gravity term, so kG is 0.');
      break;
    }
    case 'armFF': {
      const rad = (gain: GainKey, volts: number): number | null => {
        const v = perRadian(volts, gain, m.units);
        return v == null ? null : round6(toOutput(v, output));
      };
      const args: PathCArg[] = [
        { name: 'kS', gain: 'kS', value: rad('kS', g.kS), units: out },
        { name: 'kCos', gain: 'kG', value: rad('kG', g.gravity === 'COSINE' ? g.kG : 0), units: out },
        { name: 'kV', gain: 'kV', value: rad('kV', g.kV), units: gainUnits('kV', out, 'rad', true) },
      ];
      args.push(kaArg(rad('kA', g.kA), gainUnits('kA', out, 'rad', true)));
      calls = [{ kind: 'constructor', name: 'ArmFeedforward', args }];
      signature = 'new ArmFeedforward(kS, kCos, kV, kA)';
      unitsLabel = `Radians: kV in ${gainUnits('kV', out, 'rad', true)}, kA in ${gainUnits('kA', out, 'rad', true)}; kCos is Kinetic's kG`;
      if (radiansPerUnit(m.units) == null) {
        problems.push('ArmFeedforward works in radians. Set the arm\'s units to degrees or revolutions in the Type step, so Kinetic can convert.');
      }
      conversion = m.units === 'rev'
        ? 'ArmFeedforward takes radians: kV and kA per revolution ÷ 2π. kS and kCos stay as they are.'
        : 'ArmFeedforward takes radians: kV and kA per degree × 180/π. kS and kCos stay as they are.';
      const c = m.calibration;
      const rpu = radiansPerUnit(m.units);
      if (c && c.horizontalTicks != null && tpu && rpu) {
        const tpr = (tpu / rpu) * (c.encoderSign || 1);
        notes.push(`Pass the angle from horizontal in radians: calculate((ticks - ${formNumber(c.horizontalTicks)}) / ${formNumber(tpr)}, velocity, acceleration), with velocity in rad/s.`);
      } else {
        notes.push('Pass the angle from horizontal in radians: (ticks - horizontalTicks) / ticksPerRadian. Mark horizontal in Calibrate to see the numbers.');
      }
      if (g.gravity !== 'COSINE') notes.push('This setup has no gravity term, so kCos is 0.');
      sample = `ArmFeedforward ${variable} = new ArmFeedforward(${argList(args)});`;
      break;
    }
    case 'pidf': {
      const kF = velocity ? g.kV : 0;
      const args: PathCArg[] = [
        { name: 'kP', gain: 'kP', value: scaled('kP', g.kP), units: gainUnits('kP', out, u, velocity) },
        { name: 'kI', gain: 'kI', value: scaled('kI', g.kI), units: gainUnits('kI', out, u, velocity) },
        { name: 'kD', gain: 'kD', value: scaled('kD', g.kD), units: gainUnits('kD', out, u, velocity) },
        { name: 'kF', gain: 'kF', value: scaled('kF', kF), units: gainUnits('kF', out, u, velocity) },
      ];
      calls = [{ kind: 'constructor', name: 'PIDFController', pattern: 'pidfController', args }];
      signature = 'new PIDFController(kP, kI, kD, kF)';
      unitsLabel = velocity
        ? `Speed error in ${u}/s: kP in ${args[0].units}, kF in ${args[3].units}`
        : `Position error in ${UNIT_WORDS[u] ?? u}: kP in ${args[0].units}, kD in ${args[2].units}`;
      conversion = m.units === 'ticks'
        ? `The mechanism's gains are already per tick, so pass ${velocity ? 'speeds in ticks/s' : 'positions in encoder ticks'}.`
        : measure === 'ticks'
        ? `The mechanism's gains per ${UNIT_SINGULAR[m.units]} divided by ${tpu ? formNumber(tpu) : 'the'} ticks per ${UNIT_SINGULAR[m.units]}, so pass ${velocity ? 'speeds in ticks/s' : 'positions in encoder ticks'}.`
        : `The mechanism's gains as they are, so pass ${velocity ? `speeds in ${u}/s` : `positions in ${UNIT_NAMES_PLURAL[m.units]}`}.`;
      notes.push(velocity
        ? 'kF multiplies the setpoint, so it holds kV here. kS is not in this form: add it yourself, or use a feedforward form too.'
        : 'kF multiplies the setpoint, not the speed, so it is 0 for a position. Use a feedforward form for kS, kG, and kV.');
      sample = `PIDFController ${variable} = new PIDFController(${argList(args)});`;
      break;
    }
    case 'motorVelocity': {
      const n = o.maxTicksPerSecond != null && o.maxTicksPerSecond > 0 ? o.maxTicksPerSecond : null;
      maxTicks = n;
      const c = (gain: GainKey, volts: number): number | null => {
        const v = motorCoefficient(volts, gain, tpu, n);
        return v == null ? null : round6(v);
      };
      const velo: PathCArg[] = [
        { name: 'kP', gain: 'kP', value: c('kP', g.kP), units: 'per tick/s' },
        { name: 'kI', gain: 'kI', value: c('kI', g.kI), units: 'per tick' },
        { name: 'kD', gain: 'kD', value: c('kD', g.kD), units: 'per tick/s²' },
      ];
      const ff: PathCArg[] = [
        { name: 'kS', gain: 'kS', value: c('kS', g.kS), units: 'ticks/s' },
        { name: 'kV', gain: 'kV', value: c('kV', g.kV), units: 'per tick/s' },
      ];
      ff.push(kaArg(c('kA', g.kA), 'per tick/s²'));
      calls = [
        { kind: 'setter', name: 'setVeloCoefficients', pattern: 'setVeloCoefficients', args: velo },
        { kind: 'setter', name: 'setFeedforwardCoefficients', pattern: 'setFeedforwardCoefficients', args: ff },
      ];
      signature = 'motor.setVeloCoefficients(kP, kI, kD); motor.setFeedforwardCoefficients(kS, kV, kA)';
      unitsLabel = `Ticks/s, scaled by the max ticks/s${n ? ` (${formNumber(n)})` : ''}: the Motor divides its output by it to get power`;
      conversion = `The Motor adds its velocity PID and feedforward, then divides by the MotorEx's max ticks/s (N${n ? ` = ${formNumber(n)}` : ''}) to get power. So kS = volts × N ÷ 12, and every other value = the volt gain ÷ ticks per ${UNIT_SINGULAR[m.units]} × N ÷ 12.`;
      if (!n) problems.push('Type the max ticks/s of your MotorEx, or read it from your code. The catalog value is only a starting point.');
      notes.push('set(x) in VelocityControl asks for 0.9 × x × N ticks/s (the default buffer).');
      sample = `${variable}.setVeloCoefficients(${argList(velo)});\n${variable}.setFeedforwardCoefficients(${argList(ff)});`;
      break;
    }
    case 'motorPosition': {
      const kp = positionCoefficient(g.kP, tpu);
      const args: PathCArg[] = [{ name: 'kP', gain: 'kP', value: kp == null ? null : round6(kp), units: 'power per tick' }];
      calls = [{ kind: 'setter', name: 'setPositionCoefficient', pattern: 'setPositionCoefficient', args }];
      signature = 'motor.setPositionCoefficient(kP)';
      unitsLabel = 'Power per encoder tick of error';
      conversion = `The Motor sets power = kP × the error in encoder ticks, so kP = the volt kP ÷ ticks per ${UNIT_SINGULAR[m.units]} ÷ 12.`;
      notes.push('This assumes your code does not call setDistancePerPulse. kS, kG, and kV need a feedforward form.');
      sample = `${variable}.setPositionCoefficient(${argList(args)});`;
      break;
    }
    case 'nextPosition': {
      // UNVERIFIED builder names (only shown with the developer override; MECH T34's gate keeps it off).
      unverified = true;
      const steps: [string, GainKey][] = [['withP', 'kP'], ['withI', 'kI'], ['withD', 'kD'], ['withS', 'kS'], ['withV', 'kV'], ['withA', 'kA'], ['withG', 'kG']];
      calls = steps.map(([name, gain]) => ({ kind: 'builder', name, args: [{ name: gain, gain, value: round6(g[gain]), units: gainUnits(gain, 'V', UNIT_SINGULAR[m.units], velocity) }] }));
      signature = 'positionConstants.withP(kP).withG(kG)…';
      unitsLabel = 'Not verified: check the units NextFTC v2 expects';
      conversion = 'No conversion: the builder names and units are not verified against the released NextFTC v2 sources.';
      problems.push('NextFTC v2 forms are not verified yet. Check each name against the NextFTC v2 sources before you use them.');
      sample = `${variable}.getPositionConstants()${calls.map((c) => `.${c.name}(${argList(c.args)})`).join('')};`;
      break;
    }
  }

  const needsTicks = (id === 'motorVelocity' || id === 'motorPosition' || (def.measure && measure === 'ticks')) && !(tpu != null && tpu > 0);
  if (needsTicks) problems.unshift(needTicks);
  if (def.output) notes.unshift(outNote);
  if (calls.some((c) => c.args.some((a) => a.omitted))) {
    notes.push('kA is 0, so it is left out and the shorter form fits. If your code passes a kA, set it to 0 yourself: Kinetic does not write it.');
  }
  if (g.source === 'default' && m.type !== 'servo') notes.push('The gains are not tuned yet, so these values are 0. Tune first, then come back.');
  if (o.library === 'ftclib') notes.push(PATH_C_LIBRARIES.ftclib.note);

  return {
    id,
    library: o.library,
    label: def.label,
    signature,
    unitsLabel,
    calls,
    sample,
    conversion,
    notes,
    problems,
    maxTicksPerSecond: maxTicks,
    unverified,
  };
}

const UNIT_NAMES_PLURAL: Record<MechanismUnits, string> = { in: 'inches', deg: 'degrees', rev: 'revolutions', ticks: 'encoder ticks' };

/** The text the copy button puts on the clipboard: a comment with the form and units, then the sample line. */
export function pathCCopyText(name: string, form: PathCForm): string {
  const lib = PATH_C_LIBRARIES[form.library].label;
  return [`// ${name}: ${form.label}, ${lib} (${form.unitsLabel}). Values from Kinetic Mechanism Setup.`, form.sample].join('\n') + '\n';
}

// ------------------------------------------------------------------------------------------------ InterpLUT

/**
 * The export note for a shot table in an FTCLib or SolversLib InterpLUT (§4.2.3, §4.7.4).  The rows and the clamped
 * lookup themselves come from tuning/shotFit.ts lutExport; this note only says how the table goes in.
 */
export const LUT_EXPORT_NOTE =
  'A shot table goes into an InterpLUT as one lut.add(x, y) per row, then lut.createLUT(). ' +
  'InterpLUT refuses a lookup at or beyond its first and last rows, so keep each lookup strictly inside them.';
