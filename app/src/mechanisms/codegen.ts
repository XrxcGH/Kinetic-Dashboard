// Mechanism code generation (MECHANISM-TOOLS-SPEC §4.2.3): path B writes one self-contained `<Name>Mechanism.java` that
// runs the library's KineticMechanismControl (constants block first, @KineticTunable values, a Setpoint enum, init with
// the directions from Check, homing, goTo, an auto command, and a one-call update); path C's core form is the same values
// as TunableChange rows for the team's own @KineticTunable fields (the existing Write to code), and its library forms
// (SolversLib and FTCLib feedforward, PIDF, and Motor coefficients, T34) are built by pathC.ts and turned into writer
// TargetEdits here (pathCTargetEdits, through INTEROP T25's patterns in electron/lib/javaPatterns.ts).  Pure and
// test-importable (node --test): no React, no IPC.  app/tests/codegen.golden.test.mjs compares the output with the
// checked-in robot/examples/mechanisms/*Mechanism.java.  Path B is the `kinetic-ftc` backend of the codegen backend
// registry (backends/index.ts, FRC plan P10), where other robot libraries' backends sit beside it.
import type { TargetEdit, TargetShape, TunableChange } from '../../shared/ipc.ts';
import { ftclibTarget } from '../../electron/lib/javaPatterns.ts';
import type { PathCForm } from './pathC.ts';
import {
  MECHANISM_TYPE_LABELS, encoderMotor, hasServoFeedback, isPositionType, parentArm, ticksToUnits, travelUnits,
} from './types.ts';
import type {
  AnyKineticMechanism, GainKey, GainSource, MechMotor, MechPhysics, MechanismType, MechanismUnits,
} from './types.ts';
import { hasErrors, isJavaIdentifier, validateMechanism } from './validate.ts';
import type { CatalogMotor } from '../../shared/motorCatalog.ts';
import { listText } from '../lib/text.ts';
import { TEMPLATE_CLASS_JAVA } from './templateClasses.ts';

// ------------------------------------------------------------------------------------------------ contracts

/**
 * Stall and limit-switch homing (the contract MECHANISM-TOOLS-SPEC §3.6 shares with the robot's Homing check and the
 * simulator): drive toward the zero end at HOME_VOLTS until |velocity| <= HOME_STALL_TPS for HOME_STALL_S (stall) or the
 * switch reads pressed (limit switch), and give up after the homing timeout: at least HOME_TIMEOUT_S, longer for a tall
 * or slow mechanism (HOME_STALL_S plus HOME_TRAVEL_MARGIN times the travel at the homing speed), at most
 * HOME_TIMEOUT_MAX_S (see homeTimeout).  The robot's MechanismTests.homeTimeoutS uses the same rule with the speed it
 * measures while homing.
 */
export const HOMING = {
  volts: 1.5, stallTps: 20, stallS: 0.3, timeoutS: 3.0, maxTimeoutS: 10.0, travelMargin: 1.5,
} as const;

/** Where a generated class goes by default (§4.2.4) and its package. */
export const DEFAULT_FOLDER = 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/mechanisms/';
export const DEFAULT_PACKAGE = 'org.firstinspires.ftc.teamcode.mechanisms';

/** The at-target band each unit starts with (a starting point; the student retunes it). */
const POSITION_TOLERANCE: Record<MechanismUnits, number> = { in: 0.5, deg: 2, rev: 0.01, ticks: 20 };
const VELOCITY_TOLERANCE: Record<MechanismUnits, number> = { in: 1, deg: 10, rev: 0.5, ticks: 40 };
/** Seconds a servo move takes before its command finishes (a servo does not report where it is). */
const SERVO_MOVE_S = 0.5;
/**
 * An analog-feedback servo (item 11 S46), checked like a turret: its at-target band (servo positions), the most seconds
 * a move may take before its command stops waiting, and the feedback volts it starts with at servo positions 0 and 1
 * (the usual 0 to 3.3 V of an analog input; the student measures both ends).
 */
export const FEEDBACK_SERVO = { tolerance: 0.02, moveS: 1.0, voltsAt0: 0, voltsAt1: 3.3 } as const;

const UNIT_SUFFIX: Record<MechanismUnits, string> = { in: 'IN', deg: 'DEG', rev: 'REV', ticks: 'TICKS' };
const UNIT_WORDS: Record<MechanismUnits, string> = { in: 'inches', deg: 'degrees', rev: 'revolutions', ticks: 'encoder ticks' };
const LIBRARY_TYPE: Record<Exclude<MechanismType, 'servo'>, string> = {
  lift: 'LIFT', arm: 'ARM', turret: 'TURRET', flywheel: 'FLYWHEEL', roller: 'ROLLER',
};

// ------------------------------------------------------------------------------------------------ Java text helpers

/** A Java double literal: at most 6 significant digits, never NaN or infinite (the caller checks). */
export function javaNumber(x: number): string {
  const r = Number(x.toPrecision(6));
  return Object.is(r, -0) ? '0' : String(r);
}

/** A Java double literal that always shows a decimal point (3.0, not 3), for fixed contract constants. */
const javaFixed = (x: number): string => (Number.isInteger(x) ? x.toFixed(1) : javaNumber(x));

/** A Java string literal (quotes, backslashes, and control characters escaped). */
export function javaString(s: string): string {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === '"' || ch === '\\') out += '\\' + ch;
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (c < 0x20 || (c >= 0x7f && c < 0xa0)) out += '\\u' + c.toString(16).padStart(4, '0');
    else out += ch;
  }
  return out + '"';
}

/** The generated class name: the mechanism name with a capital first letter, plus "Mechanism" (unless it ends so). */
export function mechanismClassName(name: string): string {
  const base = name.charAt(0).toUpperCase() + name.slice(1);
  return base.endsWith('Mechanism') ? base : `${base}Mechanism`;
}

/** The Java package of a file under a `.../java/` source root, or null when the path has none. */
export function packageForPath(filePath: string): string | null {
  const parts = filePath.replace(/\\/g, '/').split('/').filter(Boolean);
  const i = parts.lastIndexOf('java');
  if (i < 0) return null;
  const dirs = parts.slice(i + 1, parts[parts.length - 1].endsWith('.java') ? -1 : undefined);
  return dirs.length > 0 && dirs.every(isJavaIdentifier) ? dirs.join('.') : null;
}

/** `public static ... A = 1, B = 2;` declarations, as many per line as fit in 120 columns (in order). */
function declare(prefix: string, pairs: readonly [string, string][], indent = '    '): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  const line = (items: string[]) => `${indent}${prefix} ${items.join(', ')};`;
  for (const [k, v] of pairs) {
    const item = `${k} = ${v}`;
    if (cur.length > 0 && line([...cur, item]).length > 120) {
      out.push(line(cur));
      cur = [];
    }
    cur.push(item);
  }
  if (cur.length > 0) out.push(line(cur));
  return out;
}

// ------------------------------------------------------------------------------------------------ shape of the class

interface MotorVar {
  motor: MechMotor;
  field: string; // Java field: motor, follower, follower2, …
  constant: string; // MOTOR, FOLLOWER, FOLLOWER_2, …
}

/** Leader first (the first motor not marked follower), then every other motor as a follower in list order. */
function motorVars(m: AnyKineticMechanism): MotorVar[] {
  const lead = m.motors.find((x) => !x.follower) ?? m.motors[0];
  const rest = m.motors.filter((x) => x !== lead);
  const out: MotorVar[] = lead ? [{ motor: lead, field: 'motor', constant: 'MOTOR' }] : [];
  rest.forEach((motor, i) => {
    out.push({ motor, field: i === 0 ? 'follower' : `follower${i + 1}`, constant: i === 0 ? 'FOLLOWER' : `FOLLOWER_${i + 1}` });
  });
  return out;
}

const isVelocityType = (t: MechanismType): boolean => t === 'flywheel' || t === 'roller';

/** How the comments name the zero end and the two directions (a turret turns; it has no bottom, up, or down). */
interface EndWords {
  stop: string; // the end stop at zero
  toZero: string; // drive direction toward zero
  toFar: string; // drive direction toward the far end
}
const endWords = (t: MechanismType): EndWords =>
  t === 'turret'
    ? { stop: 'zero end stop', toZero: 'toward zero', toFar: 'toward the far end' }
    : { stop: 'bottom stop', toZero: 'down', toFar: 'up' };

/** The Setpoint enum's value field: the unit for positions (`in`, `deg`), `<unit>PerSec` for speeds, `position` for servos. */
export function setpointField(m: Pick<AnyKineticMechanism, 'type' | 'units'>): string {
  if (m.type === 'servo') return 'position';
  return isVelocityType(m.type) ? `${m.units}PerSec` : m.units;
}

/** ASCII units of a volt gain (the file stays plain ASCII for OnBot Java). Velocity types control speed, not position. */
function gainUnitsAscii(k: GainKey, u: MechanismUnits, velocity: boolean): string {
  if (k === 'kS' || k === 'kG') return 'V';
  if (!velocity) {
    if (k === 'kV' || k === 'kD') return `V/(${u}/s)`;
    if (k === 'kA') return `V/(${u}/s^2)`;
    if (k === 'kP') return `V/${u}`;
    return `V/(${u}*s)`; // kI
  }
  if (k === 'kV' || k === 'kP') return `V/(${u}/s)`;
  if (k === 'kA' || k === 'kD') return `V/(${u}/s^2)`;
  return `V/${u}`; // kI
}

/** Feedforward first, then feedback; KG only when the mechanism has gravity. */
function gainOrder(m: AnyKineticMechanism): GainKey[] {
  const keys: GainKey[] = ['kS', 'kG', 'kV', 'kA', 'kP', 'kI', 'kD'];
  return m.gains.gravity === 'NONE' ? keys.filter((k) => k !== 'kG') : keys;
}

const gainConst = (k: GainKey): string => k.toUpperCase();

function sourceNote(source: GainSource): string {
  switch (source) {
    case 'holdProbe':
    case 'fit':
      return 'measured; gains are starting points';
    case 'tuned':
      return 'tuned on the robot';
    case 'typed':
      return 'typed gains; tune them on the robot';
    default:
      return 'gains not tuned yet';
  }
}

// ------------------------------------------------------------------------------------------------ values Kinetic owns

/**
 * Every value the generated class holds in a field Kinetic owns, by Java constant name, rounded the way the file writes
 * it.  The Save step stores it as `output.lastWritten` (ownership rule 3) and path C writes the same values into the
 * team's own fields.
 */
export function constantValues(m: AnyKineticMechanism): Record<string, number> {
  const out: Record<string, number> = {};
  const put = (k: string, v: number) => {
    out[k] = Number(javaNumber(v));
  };
  const u = UNIT_SUFFIX[m.units];
  if (m.type === 'servo') {
    if (m.servoRange) {
      put('MIN_POSITION', m.servoRange.min);
      put('MAX_POSITION', m.servoRange.max);
    }
    if (hasServoFeedback(m)) {
      // checked like a turret: a measured position within a band, with MOVE_S as the most a move may take
      put('TOLERANCE_POSITION', FEEDBACK_SERVO.tolerance);
      put('MOVE_S', FEEDBACK_SERVO.moveS);
    } else put('MOVE_S', SERVO_MOVE_S);
    return out;
  }
  if (m.units !== 'ticks' && m.ticksPerUnit != null) put(`TICKS_PER_${u}`, m.ticksPerUnit);
  if (isPositionType(m.type)) {
    if (m.limits) {
      put(`MIN_${u}`, m.limits.min);
      put(`MAX_${u}`, m.limits.max);
    }
    const c = m.calibration;
    if (m.type === 'arm' && m.gains.gravity === 'COSINE' && c && c.horizontalTicks != null) {
      const h = ticksToUnits(m, c.horizontalTicks);
      if (h != null) put(`HORIZONTAL_${u}`, h);
    }
    if (m.homing === 'limitSwitch' && m.limitSwitchEnd === 'max') {
      const t = travelUnits(m);
      if (t != null) put(`SWITCH_AT_${u}`, t);
    }
  }
  put('MAX_POWER', m.limits ? m.limits.maxPower : 1);
  if (isVelocityType(m.type)) put(`TOLERANCE_${u}_PER_S`, VELOCITY_TOLERANCE[m.units]);
  else put(`TOLERANCE_${u}`, POSITION_TOLERANCE[m.units]);
  if (m.profile && isPositionType(m.type)) {
    put('MAX_VELOCITY', m.profile.maxVelocity);
    put('MAX_ACCELERATION', m.profile.maxAcceleration);
  }
  for (const k of gainOrder(m)) put(gainConst(k), m.gains[k]);
  return out;
}

/**
 * Path C, core form: the values as TunableChange rows for Write to code.  `bindings` maps a Kinetic constant name
 * (KP, MAX_IN, …) to the team's own field; without it the field names are the generated ones (path B's class).
 * Constants with no binding are left out (never guessed).
 */
export function tunableChanges(
  className: string,
  values: Record<string, number>,
  bindings?: Record<string, string>,
): TunableChange[] {
  const out: TunableChange[] = [];
  for (const [k, v] of Object.entries(values)) {
    const field = bindings ? bindings[k] : k;
    if (!field || !Number.isFinite(v)) continue;
    out.push({ className, field, type: 'double', value: v });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ path C library forms

/**
 * Where a path C form is in the team's code (MECHANISM-TOOLS-SPEC §4.2.3, T34): the file, the class chain, the variable
 * that holds the feedforward or the PIDFController (or the motor a setter is called on), and, when that variable is
 * assigned in a method or constructor rather than in its own declaration, that method.
 */
export interface PathCWriteTarget {
  file: string;
  classChain: string[];
  variable: string;
  method?: string;
}

/** The id of one path C value in TargetEdit.id and in output.lastWritten: `<form>.<argument>` (armFF.kCos). */
export const pathCValueId = (form: PathCForm, arg: string): string => `${form.id}.${arg}`;

/**
 * Path C target definitions: one TargetEdit per known value of a form, for source.writeTargets.  The setter and
 * PIDFController values go through INTEROP T25's FTCLib and SolversLib patterns (ftclibTarget); the feedforward
 * constructors are constructor-argument edits of the shared writer (argument `index` of `new <Class>(...)` held by the
 * variable); the unverified NextFTC builder steps are builderCall shapes, which the writer always answers with the text
 * to type.  Omitted arguments (kA of 0, so the shorter overload fits too) and unknown values are left out; `lastWritten`
 * (by pathCValueId) lets the writer tell "you changed this in code".
 */
export function pathCTargetEdits(form: PathCForm, t: PathCWriteTarget, lastWritten: Record<string, number> = {}): TargetEdit[] {
  const out: TargetEdit[] = [];
  const file = t.file;
  const classChain = [...t.classChain];
  const method = t.method && t.method.trim() ? t.method.trim() : undefined;
  for (const call of form.calls) {
    call.args.forEach((a, index) => {
      if (a.omitted || a.value == null || !Number.isFinite(a.value)) return;
      const id = pathCValueId(form, a.name);
      const lw = Object.prototype.hasOwnProperty.call(lastWritten, id) ? lastWritten[id] : undefined;
      let edit: TargetEdit;
      if (call.pattern === 'pidfController') {
        edit = ftclibTarget('pidfController', { file, classChain, arg: a.name, value: a.value, holder: t.variable, method, id, lastWritten: lw });
      } else if (call.pattern) {
        edit = ftclibTarget(call.pattern, { file, classChain, arg: a.name, value: a.value, receiver: t.variable, id, lastWritten: lw });
      } else {
        const shape: TargetShape = call.kind === 'builder'
          ? { kind: 'builderCall', builder: t.variable }
          : { kind: 'constructorArgs', site: method ? { at: 'assignment', method } : { at: 'field' }, path: [{ call: `new ${call.name}`, index }] };
        edit = { id, file, classChain, member: call.kind === 'builder' ? call.name : t.variable, shape, value: a.value };
        if (lw !== undefined) edit.lastWritten = lw;
      }
      out.push(edit);
    });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ homing timeout

/** Where the homing speed in homeTimeout came from. */
export type HomingSpeedSource = 'gains' | 'motor';

export interface HomeTimeout {
  /** Seconds the generated home() waits before it gives up (HOME_TIMEOUT_S in the class), 0.1 s steps. */
  seconds: number;
  /** The calibrated travel in encoder ticks, or null without a calibration. */
  travelTicks: number | null;
  /** The homing speed in encoder ticks per second, or null when neither the gains nor the motor give one. */
  peakTps: number | null;
  source: HomingSpeedSource | null;
}

/**
 * The speed homing reaches at HOME_VOLTS, in encoder ticks per second, or null when it is not known.  From the gains
 * when kV is known: (HOME_VOLTS - kS) / kV.  Otherwise from the motor (catalog or typed): its free speed scaled to
 * HOME_VOLTS less kS, which is the encoder's no-load speed (encoder counts are per output-shaft turn, so the gearing
 * after the motor does not matter).  Gravity's help on the way down is left out (a top switch's homing volts add KG,
 * which cancels gravity on the way up), so the speed errs slow and the timeout errs long: a long wait only means a
 * blocked mechanism pushes at 1.5 V a little longer, while a short one fails homing on a tall lift.
 */
export function homingSpeedTps(
  m: AnyKineticMechanism,
  motors?: readonly CatalogMotor[],
): { tps: number; source: HomingSpeedSource } | null {
  const g = m.gains;
  const kS = Number.isFinite(g.kS) && g.kS > 0 ? g.kS : 0;
  const volts = HOMING.volts - kS;
  if (!(volts > 0)) return null;
  const tpu = m.units === 'ticks' ? 1 : m.ticksPerUnit;
  if (Number.isFinite(g.kV) && g.kV > 0 && tpu != null && Number.isFinite(tpu) && tpu > 0) {
    const tps = (volts / g.kV) * tpu;
    if (Number.isFinite(tps) && tps > 0) return { tps, source: 'gains' };
  }
  const ph: MechPhysics | undefined = m.physics;
  let rpm: number | null = null;
  let counts: number | null = null;
  let nominal = 12;
  if (ph?.motor) {
    const c = motors?.find((x) => x.id === ph.motor);
    if (c) {
      rpm = c.freeRpm;
      counts = c.encoderCountsPerRev;
      if (c.nominalVolts > 0) nominal = c.nominalVolts;
    }
  } else if (ph?.motorOther) {
    rpm = ph.motorOther.freeRpm;
    counts = ph.motorOther.encoderCountsPerRev;
  }
  if (rpm == null || counts == null || !(rpm > 0) || !(counts > 0)) return null;
  const tps = (rpm / 60) * counts * (volts / nominal);
  return Number.isFinite(tps) && tps > 0 ? { tps, source: 'motor' } : null;
}

/**
 * How long the generated home() waits before it gives up: clamp(HOME_STALL_S + HOME_TRAVEL_MARGIN * travel / speed,
 * HOME_TIMEOUT_S, HOME_TIMEOUT_MAX_S), rounded up to 0.1 s, from the calibrated travel and the homing speed
 * (homingSpeedTps).  HOME_TIMEOUT_S when either is unknown or the speed is at most HOME_STALL_TPS (the robot's
 * MechanismTests.homeTimeoutS rule).  At 1.5 V a lift covers only about 13 in in 3 s, so a tall lift needs longer.
 */
export function homeTimeout(m: AnyKineticMechanism, motors?: readonly CatalogMotor[]): HomeTimeout {
  const c = m.calibration;
  const travel = c ? Math.abs(c.topTicks - c.zeroTicks) : NaN;
  const travelTicks = Number.isFinite(travel) && travel > 0 ? travel : null;
  const speed = homingSpeedTps(m, motors);
  const peakTps = speed ? speed.tps : null;
  const source = speed ? speed.source : null;
  if (travelTicks == null || peakTps == null || !(peakTps > HOMING.stallTps)) {
    return { seconds: HOMING.timeoutS, travelTicks, peakTps, source };
  }
  const raw = HOMING.stallS + (HOMING.travelMargin * travelTicks) / peakTps;
  const up = Math.ceil(raw * 10 - 1e-9) / 10;
  const seconds = Math.min(HOMING.maxTimeoutS, Math.max(HOMING.timeoutS, up));
  return { seconds, travelTicks, peakTps, source };
}

/** The comment above HOME_TIMEOUT_S in the generated class (plain ASCII, at most 120 columns). */
function homeTimeoutComment(t: HomeTimeout): string {
  const lo = HOMING.timeoutS.toFixed(0);
  const hi = HOMING.maxTimeoutS.toFixed(0);
  if (t.travelTicks == null || t.peakTps == null || !(t.peakTps > HOMING.stallTps)) {
    return `    // HOME_TIMEOUT_S: the shortest wait (${lo} s); the travel or the homing speed was not known when this was written`;
  }
  const from = t.source === 'gains' ? 'from KS and KV' : 'from the motor';
  return `    // HOME_TIMEOUT_S = ${javaNumber(HOMING.stallS)} s + ${javaNumber(HOMING.travelMargin)} x the travel (${Math.round(t.travelTicks)} ticks)` +
    ` / ${Math.round(t.peakTps)} ticks/s (${from}), kept within ${lo} to ${hi} s`;
}

// ------------------------------------------------------------------------------------------------ path B

export interface CodegenOptions {
  /** Date in the header comment (YYYY-MM-DD); default today (local time). */
  date?: string;
  /** Java package; default DEFAULT_PACKAGE (use packageForPath for a picked folder). */
  packageName?: string;
  /**
   * What the limit switch reads at its end of travel.  Default: the setup's `limitSwitchPressed` when it has one, else
   * true (the Homing check's contract).  Many magnetic and touch switches read false when pressed.
   */
  limitPressed?: boolean;
  /**
   * The motor catalog (app/shared/motorCatalog.json, parsed): homeTimeout estimates the homing speed from the motor's
   * free speed when kV is not known yet.  Without it only the gains or a typed motor give the speed.
   */
  motors?: readonly CatalogMotor[];
}

export type CodegenResult =
  | { ok: true; className: string; fileName: string; text: string; values: Record<string, number> }
  | { ok: false; errors: string[] };

const today = (): string => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** Renders path B for a mechanism, or the reasons it cannot (every validation error must be fixed first). */
export function generateMechanism(name: string, m: AnyKineticMechanism, opts: CodegenOptions = {}): CodegenResult {
  const issues = validateMechanism(name, m);
  const errors = issues.filter((i) => i.level === 'error').map((i) => i.message);
  if (!hasErrors(issues) && m.type !== 'servo' && m.units !== 'ticks' && !(m.ticksPerUnit != null && m.ticksPerUnit > 0)) {
    errors.push(`Type the encoder ticks per ${m.units} so the code can convert ${UNIT_WORDS[m.units]} to ticks.`);
  }
  const pkg = opts.packageName ?? DEFAULT_PACKAGE;
  if (!pkg.split('.').every(isJavaIdentifier)) errors.push(`"${pkg}" is not a Java package name.`);
  if (errors.length > 0) return { ok: false, errors };
  const date = opts.date ?? today();
  const className = mechanismClassName(name);
  const values = constantValues(m);
  const body = m.type === 'servo' ? servoClass(name, className, m, values) : motorClass(name, className, m, values, opts);
  const header = `package ${pkg};\n\n`;
  const text = header + body.imports.map((i) => `import ${i};\n`).join('') + '\n' +
    body.lines.join('\n').replace(/@DATE@/g, date) + '\n';
  return { ok: true, className, fileName: `${className}.java`, text, values };
}

interface ClassText {
  imports: string[];
  lines: string[];
}

function setpointEnum(m: AnyKineticMechanism, what: string): string[] {
  const field = setpointField(m);
  const items = m.setpoints.map((s) => `${s.name}(${javaNumber(s.value)})`);
  const out = [`    /** Named ${what}. */`, '    public enum Setpoint {'];
  if (items.length === 0) out.push('        ; // add named positions on the Mechanisms page');
  else {
    const one = `        ${items.join(', ')};`;
    if (one.length <= 120) out.push(one);
    else items.forEach((it, i) => out.push(`        ${it}${i === items.length - 1 ? ';' : ','}`));
  }
  out.push(
    '',
    `        public final double ${field};`,
    '',
    `        Setpoint(double ${field}) {`,
    `            this.${field} = ${field};`,
    '        }',
    '    }',
  );
  return out;
}

function commandMethod(orStuck = false): string[] {
  return [
    orStuck
      ? '    /** For autos: starts the move and finishes at the target, or when stuck (register it with KineticNamedCommands). */'
      : '    /** For autos: starts the move and finishes at the target (register it with KineticNamedCommands). */',
    '    public KineticCommand command(final Setpoint s) {',
    '        return new KineticCommand() {',
    '            @Override public void initialize() { goTo(s); }',
    orStuck
      ? '            @Override public void execute() { } // the servo moves on its own'
      : '            @Override public void execute() { } // the OpMode loop calls update()',
    `            @Override public boolean isFinished() { return ${orStuck ? 'atTarget() || stuck()' : 'atTarget()'}; }`,
    '            @Override public void end(boolean interrupted) { }',
    '        };',
    '    }',
  ];
}

function motorClass(
  name: string,
  className: string,
  m: AnyKineticMechanism,
  values: Record<string, number>,
  opts: CodegenOptions,
): ClassText {
  const type = m.type as Exclude<MechanismType, 'servo'>;
  const position = isPositionType(type);
  const velocity = isVelocityType(type);
  const u = UNIT_SUFFIX[m.units];
  const words = UNIT_WORDS[m.units];
  const mv = motorVars(m);
  const enc = mv.find((x) => x.motor === encoderMotor(m)) ?? mv[0];
  const hasSwitch = position && !!m.limitSwitch;
  const homing = position ? m.homing : null;
  const switchAtMax = m.limitSwitchEnd === 'max';
  const raw = m as unknown as Record<string, unknown>;
  const pressed = opts.limitPressed ?? (typeof raw.limitSwitchPressed === 'boolean' ? raw.limitSwitchPressed : true);
  const gravity = m.gains.gravity;
  const n = (k: string) => javaNumber(values[k]);
  const tps = m.units === 'ticks' ? '1' : `TICKS_PER_${u}`;
  const tol = velocity ? `TOLERANCE_${u}_PER_S` : `TOLERANCE_${u}`;
  const label = name;
  const ends = endWords(type);
  // a wrist on an arm (item 11 S46): cosine gravity adds the parent arm's angle every loop (validate checked the name)
  const parent = type === 'arm' && gravity === 'COSINE' ? parentArm(m) : null;

  const imports = [
    'com.kinetic.KineticTunable',
    'com.kinetic.KineticMechanismControl',
    ...(gravity !== 'NONE' ? ['com.kinetic.KineticGains'] : []),
    'com.kinetic.auto.KineticCommand',
    'com.kinetic.auto.KineticCommands',
    'com.qualcomm.robotcore.hardware.DcMotor',
    'com.qualcomm.robotcore.hardware.DcMotorEx',
    'com.qualcomm.robotcore.hardware.DcMotorSimple',
    ...(hasSwitch ? ['com.qualcomm.robotcore.hardware.DigitalChannel'] : []),
    'com.qualcomm.robotcore.hardware.HardwareMap',
    'com.qualcomm.robotcore.hardware.VoltageSensor',
  ].sort();

  const L: string[] = [];
  // class comment
  L.push('/**', ` * ${label}. Generated by Kinetic Mechanism Setup on @DATE@ (${sourceNote(m.gains.source)}).`, ' *');
  if (position) {
    L.push(
      ' * <p>Call {@code init(hardwareMap)} once, then {@code update()} every loop: it finds zero first (see home()), then',
      ' * moves to the target given by {@code goTo(...)} or {@code command(...)}.',
      ' *',
      ' * <p>Zero carries over: the encoder is never reset and the zero is kept in a static field, so TeleOp keeps the',
      ' * zero that autonomous found and does not home again. After the robot is power cycled it homes on the first update().',
    );
    if (parent) L.push(...wristComment(name, parent));
  } else {
    L.push(
      ' * <p>Call {@code init(hardwareMap)} once, then {@code update()} every loop; {@code goTo(...)} sets the speed and',
      ` * {@code atTarget()} says when it is there${type === 'flywheel' ? ' (wait for it before feeding a game piece)' : ''}.`,
    );
  }
  L.push(
    ' *',
    ' * <p>The gains are volts for motors in RUN_WITHOUT_ENCODER, which init() sets. If other code switches these motors to',
    ' * RUN_USING_ENCODER, the hub runs its own speed loop under this one and the gains no longer fit.',
    ' *',
    ' * <p>Kinetic edits only the values in the constants block when you save from the Mechanisms page.',
    ' */',
    `public class ${className} {`,
  );

  // constants
  const hw: [string, string][] = mv.map((x) => [x.constant, javaString(x.motor.name)]);
  if (hasSwitch) hw.push(['LIMIT_SWITCH', javaString(m.limitSwitch as string)]);
  L.push('    // Hardware (names from the Robot Controller configuration)', ...declare('public static final String', hw));
  const tunable = '@KineticTunable(whileRunning = false) public static double';
  if (position) {
    L.push(`    // Geometry and limits (${words})`);
    const geo: [string, string][] = [];
    if (m.units !== 'ticks') geo.push([`TICKS_PER_${u}`, n(`TICKS_PER_${u}`)]);
    geo.push([`MIN_${u}`, n(`MIN_${u}`)], [`MAX_${u}`, n(`MAX_${u}`)]);
    L.push(...declare(tunable, geo));
    if (values[`HORIZONTAL_${u}`] !== undefined) {
      if (parent) L.push(`    // HORIZONTAL_${u}: the reading with the wrist in line with ${parent} (parentAngle adds ${parent}'s angle)`);
      L.push(...declare(tunable, [[`HORIZONTAL_${u}`, n(`HORIZONTAL_${u}`)]]));
    }
    L.push(...declare(tunable, [['MAX_POWER', n('MAX_POWER')], [tol, n(tol)]]));
    if (values.MAX_VELOCITY !== undefined) {
      L.push(`    // Motion profile (${words} per second, and per second squared)`);
      L.push(...declare(tunable, [['MAX_VELOCITY', n('MAX_VELOCITY')], ['MAX_ACCELERATION', n('MAX_ACCELERATION')]]));
    }
  } else {
    L.push(`    // Limits (speeds in ${words} per second)`);
    const lim: [string, string][] = [];
    if (m.units !== 'ticks') lim.push([`TICKS_PER_${u}`, n(`TICKS_PER_${u}`)]);
    lim.push(['MAX_POWER', n('MAX_POWER')], [tol, n(tol)]);
    L.push(...declare(tunable, lim));
  }
  L.push(`    // Gains (volts; starting points: retune with the game piece loaded${gravity === 'COSINE' ? '; KG is kCos in FTCLib and SolversLib' : ''})`);
  const groups = new Map<string, GainKey[]>();
  for (const k of gainOrder(m)) {
    const unit = gainUnitsAscii(k, m.units, velocity);
    groups.set(unit, [...(groups.get(unit) ?? []), k]);
  }
  for (const [unit, keys] of groups) {
    L.push(...declare(`@KineticTunable(role = "gain", units = ${javaString(unit)}) public static double`,
      keys.map((k): [string, string] => [gainConst(k), n(gainConst(k))])));
  }
  if (homing === 'limitSwitch' || homing === 'stall') {
    const timeout = homeTimeout(m, opts.motors);
    const dir = homing === 'limitSwitch' && switchAtMax ? ends.toFar : ends.toZero;
    if (homing === 'limitSwitch') {
      const lift = switchAtMax && gravity === 'STATIC' ? ' plus KG' : '';
      L.push(`    // Homing: drive ${dir} at HOME_VOLTS${lift} until the switch reads LIMIT_PRESSED; give up after HOME_TIMEOUT_S`);
      L.push(homeTimeoutComment(timeout));
      L.push(...declare('public static final double', [['HOME_VOLTS', javaFixed(HOMING.volts)], ['HOME_TIMEOUT_S', javaFixed(timeout.seconds)]]));
      L.push(`    public static final boolean LIMIT_PRESSED = ${pressed ? 'true' : 'false'};`);
      if (switchAtMax) L.push(...declare(tunable, [[`SWITCH_AT_${u}`, n(`SWITCH_AT_${u}`)]]));
    } else {
      L.push(`    // Homing: drive ${dir} at HOME_VOLTS until the encoder stops (stalled on the ${ends.stop}) for HOME_STALL_S`);
      L.push(homeTimeoutComment(timeout));
      L.push(...declare('public static final double', [
        ['HOME_VOLTS', javaFixed(HOMING.volts)], ['HOME_STALL_TPS', javaFixed(HOMING.stallTps)],
        ['HOME_STALL_S', javaFixed(HOMING.stallS)], ['HOME_TIMEOUT_S', javaFixed(timeout.seconds)],
      ]));
    }
  }
  L.push('');
  L.push(...setpointEnum(m, position ? `positions in ${words}` : `speeds in ${words} per second`));
  L.push('');

  // fields
  if (position) {
    L.push(
      '    private static int zeroTicks; // encoder reading at zero, kept from autonomous into TeleOp',
      '    private static boolean homed;',
      '',
    );
  }
  L.push(
    '    private final KineticMechanismControl control =',
    `            new KineticMechanismControl(${javaString(name)}, KineticMechanismControl.Type.${LIBRARY_TYPE[type]});`,
    `    private DcMotorEx ${mv.map((x) => x.field).join(', ')};`,
  );
  if (hasSwitch) L.push('    private DigitalChannel limitSwitch;');
  L.push(
    '    private VoltageSensor batterySensor;',
    '    private double batteryVolts = 12.0, batteryReadS = Double.NEGATIVE_INFINITY;',
  );
  if (homing === 'limitSwitch' || homing === 'stall') {
    L.push(`    private double homeStartS = Double.NaN${homing === 'stall' ? ', stillSinceS' : ''};`, '    private boolean homeFailed;');
  }
  if (parent) L.push(`    private double parentRadians; // ${parent}'s angle from level (radians), from parentAngle(...)`);
  L.push('');

  // init
  const zpb = velocity ? 'FLOAT' : 'BRAKE';
  L.push('    /** Gets the hardware and sets it up. Call once, in init. */', '    public void init(HardwareMap hw) {');
  for (const x of mv) {
    L.push(
      `        ${x.field} = hw.get(DcMotorEx.class, ${x.constant});`,
      `        ${x.field}.setDirection(DcMotorSimple.Direction.${x.motor.direction}); // confirmed in Check`,
      `        ${x.field}.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);`,
      `        ${x.field}.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.${zpb});`,
    );
  }
  if (position) L.push('        // no encoder reset: the zero carries over from autonomous');
  if (velocity) L.push('        // FLOAT: it coasts down when stopped instead of braking hard');
  if (hasSwitch) {
    L.push(
      '        limitSwitch = hw.get(DigitalChannel.class, LIMIT_SWITCH);',
      '        limitSwitch.setMode(DigitalChannel.Mode.INPUT);',
    );
  }
  L.push(
    '        for (VoltageSensor v : hw.voltageSensor) {',
    '            batterySensor = v;',
    '            break;',
    '        }',
  );
  const setup = [`control.units(${javaString(m.units)}).ticksPerUnit(${tps})`];
  if (position) setup.push(`.softLimits(MIN_${u}, MAX_${u})`);
  setup.push('.maxPower(MAX_POWER)', `.tolerance(${tol})`);
  if (values.MAX_VELOCITY !== undefined) setup.push('.profile(MAX_VELOCITY, MAX_ACCELERATION)');
  L.push(...chain('        ', setup));
  if (gravity === 'STATIC') L.push('        control.gains().gravity(KineticGains.Gravity.STATIC);');
  if (gravity === 'COSINE') {
    const upr = m.units === 'deg' ? '180 / Math.PI' : '1 / (2 * Math.PI)';
    L.push(...chain('        ', ['control.gains().gravity(KineticGains.Gravity.COSINE)', `.cosineZero(HORIZONTAL_${u}, ${upr})`]));
  }
  L.push('    }', '');

  // homing
  const encRead = `${enc.field}.getCurrentPosition()`;
  if (position) {
    L.push(...homeMethod(homing ?? 'zeroHere', enc.field, u, tps, switchAtMax, gravity === 'STATIC', ends));
    L.push(
      '',
      `    /** Sets zero here. Only with the ${MECHANISM_TYPE_LABELS[type].toLowerCase()} resting on its ${ends.stop}. */`,
      '    public void zeroHere() {',
      `        zeroTicks = ${encRead};`,
      '        homed = true;',
    );
    if (homing === 'limitSwitch' || homing === 'stall') L.push('        homeFailed = false;');
    L.push('        control.stop();', '    }', '');
    L.push(
      '    /** Forgets zero, so the next update() homes again (for example after a belt slipped). */',
      '    public void rehome() {',
      '        homed = false;',
    );
    if (homing === 'limitSwitch' || homing === 'stall') L.push('        homeFailed = false;', '        homeStartS = Double.NaN;');
    L.push('    }', '');
    if (homing === 'limitSwitch' || homing === 'stall') {
      L.push(
        '    /** True when homing gave up after HOME_TIMEOUT_S (the motors are off; check the mechanism, then rehome()). */',
        '    public boolean homingFailed() {',
        '        return homeFailed;',
        '    }',
        '',
      );
    }
  }

  // moves
  const field = setpointField(m);
  if (position) {
    L.push(
      '    /** Starts a move to a named position (update() does the moving). */',
      '    public void goTo(Setpoint s) {',
      `        control.goTo(s.${field});`,
      '    }',
      '',
      `    /** Starts a move to a position in ${words}, kept inside MIN_${u} to MAX_${u}. */`,
      `    public void goTo(double ${field}) {`,
      `        control.goTo(${field});`,
      '    }',
      '',
    );
  } else {
    L.push(
      '    /** Spins up to a named speed (update() does the work). */',
      '    public void goTo(Setpoint s) {',
      `        control.velocity(s.${field});`,
      '    }',
      '',
      `    /** Spins at a speed in ${words} per second. */`,
      `    public void velocity(double ${field}) {`,
      `        control.velocity(${field});`,
      '    }',
      '',
    );
  }
  L.push(
    '    /** Stops driving the motors (they coast or brake as set in init). */',
    '    public void stop() {',
    '        control.stop();',
    '    }',
    '',
  );
  if (parent) {
    L.push(
      '    /**',
      `     * Mounted on ${parent}: its angle from level in radians (positive turns the same way as a positive angle here).`,
      '     * Call it every loop, before update().',
      '     */',
      '    public void parentAngle(double radians) {',
      '        parentRadians = radians;',
      '    }',
      '',
    );
  }
  L.push(...commandMethod(), '');

  // update
  const gainArgs = (['kP', 'kI', 'kD', 'kS', 'kV', 'kA', 'kG'] as const)
    .map((k) => (k === 'kG' && gravity === 'NONE' ? '0' : gainConst(k))).join(', ');
  const posArg = position ? `${encRead} - zeroTicks` : encRead;
  L.push(
    `    /** Runs the controller and sets the motor power. Call every loop${position ? ' (it homes first when zero is not known)' : ''}. */`,
    '    public void update() {',
  );
  if (position) L.push('        if (!home()) return;');
  L.push(
    `        control.gains().set(${gainArgs});`,
    ...(parent ? [`        control.gains().gravityAngleOffset(parentRadians); // mounted on ${parent}`] : []),
    `        setPower(control.update(${posArg}, ${enc.field}.getVelocity(), battery()));`,
    '    }',
    '',
    velocity ? '    /** True when it spins at the target speed (within the tolerance). */'
      : '    /** True when the move is finished and it is at the target. */',
    '    public boolean atTarget() {',
    `        return ${position ? 'homed && ' : ''}control.atTarget();`,
    '    }',
    '',
    `    /** Where it is now, in ${words}${velocity ? ' (the speed is velocity())' : ''}. */`,
    '    public double position() {',
    '        return control.position();',
    '    }',
    '',
  );
  if (velocity) {
    L.push(
      `    /** How fast it spins now, in ${words} per second. */`,
      '    public double velocity() {',
      '        return control.velocity();',
      '    }',
      '',
    );
  }
  L.push('    private void setPower(double p) {', ...mv.map((x) => `        ${x.field}.setPower(p);`), '    }', '');
  L.push(
    '    /** Battery volts, read at most every 100 ms (a VoltageSensor read is slow) and kept between reads. */',
    '    private double battery() {',
    '        double now = KineticCommands.nowS();',
    '        if (batterySensor != null && now - batteryReadS >= 0.1) {',
    '            batteryReadS = now;',
    '            double v = batterySensor.getVoltage();',
    '            if (v > 0) batteryVolts = v;',
    '        }',
    '        return batteryVolts;',
    '    }',
    '}',
  );
  return { imports, lines: L };
}

/** The class comment's paragraph for a wrist on an arm: what to call each loop, with an example for an arm in degrees. */
function wristComment(name: string, parent: string): string[] {
  const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
  const self = lower(name) === lower(parent) ? `${lower(name)}Wrist` : lower(name);
  return [
    ' *',
    ` * <p>Mounted on ${parent}: call {@code parentAngle(radians)} every loop before {@code update()} with ${parent}'s angle`,
    ' * from level, so gravity is figured at the real angle (this one\'s plus the arm\'s). For an arm in degrees:',
    ` * {@code ${self}.parentAngle(Math.toRadians(${lower(parent)}.position() - ${mechanismClassName(parent)}.HORIZONTAL_DEG));}`,
  ];
}

/** `a.b().c().d()` as one line, or wrapped with the dots aligned 8 spaces in when it passes 120 columns. */
function chain(indent: string, parts: string[]): string[] {
  const one = `${indent}${parts.join('')};`;
  if (one.length <= 120) return [one];
  const out: string[] = [];
  let line = indent + parts[0];
  for (const p of parts.slice(1)) {
    if ((line + p).length > 118) {
      out.push(line);
      line = `${indent}        ${p}`;
    } else line += p;
  }
  out.push(line + ';');
  return out;
}

/**
 * home() for each homing kind.  `tps` is the ticks-per-unit expression (`TICKS_PER_IN`, or `1` in ticks).  A lift homing
 * up to a top switch adds KG, so a heavy lift still climbs at HOME_VOLTS (gravity alone can need more than 1.5 V).
 */
function homeMethod(
  kind: 'limitSwitch' | 'stall' | 'zeroHere',
  enc: string,
  u: string,
  tps: string,
  switchAtMax: boolean,
  staticGravity: boolean,
  ends: EndWords,
): string[] {
  if (kind === 'zeroHere') {
    return [
      '    /**',
      `     * Finds zero: this mechanism was set up to trust that it rests on its ${ends.stop} when the robot starts, so`,
      '     * the first call sets zero where it is. Returns true once zero is known.',
      '     */',
      '    public boolean home() {',
      '        if (!homed) zeroHere();',
      '        return true;',
      '    }',
    ];
  }
  const out = ['    /**'];
  if (kind === 'limitSwitch') {
    out.push(
      `     * Finds zero: drives ${switchAtMax ? ends.toFar : ends.toZero} slowly until the limit switch reads LIMIT_PRESSED.`,
      '     * update() calls it until it returns true; it returns true at once when zero is already known.',
    );
  } else {
    out.push(
      `     * Finds zero: drives ${ends.toZero} slowly until the encoder stops on the ${ends.stop}. update() calls it until`,
      '     * it returns true; it returns true at once when zero is already known.',
    );
  }
  out.push(
    '     */',
    '    public boolean home() {',
    '        if (homed) return true;',
    '        if (homeFailed) return false;',
    '        double now = KineticCommands.nowS();',
  );
  if (kind === 'limitSwitch') {
    out.push(
      '        if (Double.isNaN(homeStartS)) homeStartS = now;',
      '        if (limitSwitch.getState() == LIMIT_PRESSED) {',
      '            setPower(0);',
      switchAtMax ? '            zeroHere(); // the switch is at the far end: move zero back by the travel' : '            zeroHere();',
    );
    if (switchAtMax) {
      out.push(`            zeroTicks -= (int) Math.round(SWITCH_AT_${u}${tps === '1' ? '' : ` * ${tps}`});`);
    }
    out.push('            return true;', '        }');
  } else {
    out.push(
      '        if (Double.isNaN(homeStartS)) {',
      '            homeStartS = now;',
      '            stillSinceS = now;',
      '        }',
      `        if (Math.abs(${enc}.getVelocity()) > HOME_STALL_TPS) stillSinceS = now;`,
      '        if (now - stillSinceS >= HOME_STALL_S) {',
      '            setPower(0);',
      '            zeroHere();',
      '            return true;',
      '        }',
    );
  }
  out.push(
    '        if (now - homeStartS > HOME_TIMEOUT_S) {',
    '            setPower(0);',
    '            homeFailed = true;',
    '            return false;',
    '        }',
    kind === 'limitSwitch' && switchAtMax
      ? `        setPower(${staticGravity ? '(HOME_VOLTS + KG)' : 'HOME_VOLTS'} / battery());`
      : '        setPower(-HOME_VOLTS / battery());',
    '        return false;',
    '    }',
  );
  return out;
}

function servoClass(name: string, className: string, m: AnyKineticMechanism, values: Record<string, number>): ClassText {
  if (hasServoFeedback(m)) return feedbackServoClass(name, className, m, values);
  const imports = [
    'com.kinetic.KineticTunable',
    'com.kinetic.auto.KineticCommand',
    'com.kinetic.auto.KineticCommands',
    'com.qualcomm.robotcore.hardware.HardwareMap',
    'com.qualcomm.robotcore.hardware.Servo',
  ].sort();
  const n = (k: string) => javaNumber(values[k]);
  const L: string[] = [
    '/**',
    ` * ${name}. Generated by Kinetic Mechanism Setup on @DATE@ (range measured with the range finder).`,
    ' *',
    ' * <p>Call {@code init(hardwareMap)} once, then {@code goTo(...)}; positions are kept inside the range the range finder',
    ' * found, so the servo never pushes against its end stops.',
    ' *',
    ' * <p>Kinetic edits only the values in the constants block when you save from the Mechanisms page.',
    ' */',
    `public class ${className} {`,
    '    // Hardware (name from the Robot Controller configuration)',
    `    public static final String SERVO = ${javaString(m.servo ?? '')};`,
    '    // Range (servo positions, 0 to 1)',
    ...declare('@KineticTunable(whileRunning = false) public static double', [['MIN_POSITION', n('MIN_POSITION')], ['MAX_POSITION', n('MAX_POSITION')]]),
    '    // Seconds a move takes before command(...) finishes (a servo does not report where it is)',
    `    @KineticTunable public static double MOVE_S = ${n('MOVE_S')};`,
    '',
    ...setpointEnum(m, 'positions (0 to 1)'),
    '',
    '    private Servo servo;',
    '    private double movedAtS = Double.NEGATIVE_INFINITY;',
    '',
    '    /** Gets the servo. Call once, in init. */',
    '    public void init(HardwareMap hw) {',
    '        servo = hw.get(Servo.class, SERVO);',
    '    }',
    '',
    '    /** Moves to a named position. */',
    '    public void goTo(Setpoint s) {',
    '        goTo(s.position);',
    '    }',
    '',
    '    /** Moves to a position, kept inside MIN_POSITION to MAX_POSITION. */',
    '    public void goTo(double position) {',
    '        servo.setPosition(Math.max(MIN_POSITION, Math.min(MAX_POSITION, position)));',
    '        movedAtS = KineticCommands.nowS();',
    '    }',
    '',
    '    /** True once MOVE_S has passed since the last goTo. */',
    '    public boolean atTarget() {',
    '        return KineticCommands.nowS() - movedAtS >= MOVE_S;',
    '    }',
    '',
    ...commandMethod(),
    '}',
  ];
  return { imports, lines: L };
}

/**
 * Servo positions with analog position feedback (item 11 S46), checked like a turret: position() is measured from the
 * feedback wire, atTarget() compares it with the target inside TOLERANCE_POSITION, and stuck() says when a move took
 * longer than MOVE_S (blocked, or the feedback is not wired), so an auto command never waits forever.
 */
function feedbackServoClass(name: string, className: string, m: AnyKineticMechanism, values: Record<string, number>): ClassText {
  const imports = [
    'com.kinetic.KineticTunable',
    'com.kinetic.auto.KineticCommand',
    'com.kinetic.auto.KineticCommands',
    'com.qualcomm.robotcore.hardware.AnalogInput',
    'com.qualcomm.robotcore.hardware.HardwareMap',
    'com.qualcomm.robotcore.hardware.Servo',
  ].sort();
  const n = (k: string) => javaNumber(values[k]);
  const tunable = '@KineticTunable(whileRunning = false) public static double';
  const L: string[] = [
    '/**',
    ` * ${name}. Generated by Kinetic Mechanism Setup on @DATE@ (range measured with the range finder; position feedback).`,
    ' *',
    ' * <p>Call {@code init(hardwareMap)} once, then {@code goTo(...)}; positions are kept inside the range the range finder',
    ' * found, so the servo never pushes against its end stops. The feedback wire reports where the servo really is:',
    ' * {@code position()} reads it, and {@code atTarget()} is true when it is within TOLERANCE_POSITION of the target.',
    ' *',
    ' * <p>Kinetic edits only the values in the constants block when you save from the Mechanisms page.',
    ' */',
    `public class ${className} {`,
    '    // Hardware (names from the Robot Controller configuration)',
    `    public static final String SERVO = ${javaString(m.servo ?? '')};`,
    `    public static final String FEEDBACK = ${javaString(m.feedbackInput ?? '')}; // analog input: the position wire`,
    '    // Range (servo positions, 0 to 1)',
    ...declare(tunable, [['MIN_POSITION', n('MIN_POSITION')], ['MAX_POSITION', n('MAX_POSITION')]]),
    '    // Feedback volts at servo positions 0 and 1 (measure them: send each end, then read the volts on the Hardware page)',
    ...declare(tunable, [['VOLTS_AT_0', javaFixed(FEEDBACK_SERVO.voltsAt0)], ['VOLTS_AT_1', javaFixed(FEEDBACK_SERVO.voltsAt1)]]),
    '    // At target within this band (servo positions); a move taking longer than MOVE_S seconds is stuck',
    `    @KineticTunable public static double TOLERANCE_POSITION = ${n('TOLERANCE_POSITION')};`,
    `    @KineticTunable public static double MOVE_S = ${n('MOVE_S')};`,
    '',
    ...setpointEnum(m, 'positions (0 to 1)'),
    '',
    '    private Servo servo;',
    '    private AnalogInput feedback;',
    '    private double target = Double.NaN, movedAtS = Double.NEGATIVE_INFINITY;',
    '',
    '    /** Gets the servo and its feedback input. Call once, in init. */',
    '    public void init(HardwareMap hw) {',
    '        servo = hw.get(Servo.class, SERVO);',
    '        feedback = hw.get(AnalogInput.class, FEEDBACK);',
    '    }',
    '',
    '    /** Moves to a named position. */',
    '    public void goTo(Setpoint s) {',
    '        goTo(s.position);',
    '    }',
    '',
    '    /** Moves to a position, kept inside MIN_POSITION to MAX_POSITION. */',
    '    public void goTo(double position) {',
    '        target = Math.max(MIN_POSITION, Math.min(MAX_POSITION, position));',
    '        servo.setPosition(target);',
    '        movedAtS = KineticCommands.nowS();',
    '    }',
    '',
    '    /** Where the servo is now (0 to 1), measured by the feedback wire. */',
    '    public double position() {',
    '        double span = VOLTS_AT_1 - VOLTS_AT_0;',
    '        if (span == 0) return Double.NaN;',
    '        return (feedback.getVoltage() - VOLTS_AT_0) / span;',
    '    }',
    '',
    '    /** True when the measured position is within TOLERANCE_POSITION of the target. */',
    '    public boolean atTarget() {',
    '        return Math.abs(position() - target) <= TOLERANCE_POSITION;',
    '    }',
    '',
    '    /** True when MOVE_S has passed since the last goTo and it is not at the target (blocked, or no feedback). */',
    '    public boolean stuck() {',
    '        return !atTarget() && KineticCommands.nowS() - movedAtS >= MOVE_S;',
    '    }',
    '',
    ...commandMethod(true),
    '}',
  ];
  return { imports, lines: L };
}

// ------------------------------------------------------------------------------------------------ path A: a missing template class

/** The starter template's mechanism sections (MECHANISM-TOOLS-SPEC §6.2), in the order of RobotConstants.Mechanisms. */
export const TEMPLATE_SECTIONS = ['Lift', 'Arm', 'Flywheel', 'Turret', 'Intake', 'Claw'] as const;
export type TemplateSection = (typeof TEMPLATE_SECTIONS)[number];

/**
 * How a starter-template section names its setpoints: `<NAME>_<suffix>` members of RobotConstants.Mechanisms.<Section>
 * other than the reserved ones (limits, tolerance, geometry), read by the class's Setpoint.<accessor>().  `required`:
 * the setpoints the class itself uses by name (Intake holds after IN, Claw opens and closes).
 */
export interface TemplateSetpointRule {
  suffix: string;
  reserved: readonly string[];
  accessor: string;
  enumDoc: string;
  valueDoc: string;
  required: readonly string[];
}

export const TEMPLATE_SETPOINTS: Record<TemplateSection, TemplateSetpointRule> = {
  Lift: { suffix: 'IN', reserved: ['TICKS_PER_IN', 'MIN_IN', 'MAX_IN', 'TOLERANCE_IN'], accessor: 'inches', enumDoc: 'The named positions', valueDoc: 'This position in inches', required: [] },
  Arm: { suffix: 'DEG', reserved: ['TICKS_PER_DEG', 'MIN_DEG', 'MAX_DEG', 'TOLERANCE_DEG', 'HORIZONTAL_DEG'], accessor: 'degrees', enumDoc: 'The named angles', valueDoc: 'This angle in degrees', required: [] },
  Flywheel: { suffix: 'RPM', reserved: ['MAX_RPM', 'TOLERANCE_RPM'], accessor: 'rpm', enumDoc: 'The named speeds', valueDoc: 'This speed in wheel RPM', required: [] },
  Turret: { suffix: 'DEG', reserved: ['TICKS_PER_DEG', 'MIN_DEG', 'MAX_DEG', 'TOLERANCE_DEG'], accessor: 'degrees', enumDoc: 'The named angles', valueDoc: 'This angle in degrees', required: [] },
  Intake: { suffix: 'POWER', reserved: ['MAX_POWER'], accessor: 'power', enumDoc: 'The named roller powers', valueDoc: 'This roller power from -1 to 1', required: ['IN', 'OUT', 'HOLD'] },
  Claw: { suffix: 'POSITION', reserved: ['MIN_POSITION', 'MAX_POSITION'], accessor: 'position', enumDoc: 'The named positions', valueDoc: 'This servo position from 0 to 1', required: ['OPEN', 'CLOSED'] },
};

/** The setpoint names a section's members hold, in member order (STOW_IN, SCORE_IN → STOW, SCORE). */
export function templateSetpointNames(section: TemplateSection, members: readonly string[]): string[] {
  const rule = TEMPLATE_SETPOINTS[section];
  const end = `_${rule.suffix}`;
  const out: string[] = [];
  for (const k of members) {
    if (!k.endsWith(end) || rule.reserved.includes(k)) continue;
    const n = k.slice(0, -end.length);
    if (/^[A-Z][A-Z0-9_]*$/.test(n) && !out.includes(n)) out.push(n);
  }
  return out;
}

/**
 * The RobotConstants.Hardware constant of a template hardware role (`<Section>.<device>`, TEMPLATE-SPEC C2): the section
 * in capitals, then the device in capitals unless it is the section's only motor or servo ("Lift.left" → LIFT_LEFT,
 * "Arm.motor" → ARM, "Flywheel.follower" → FLYWHEEL_FOLLOWER).  Null for a role with no section.
 */
export function hardwareConstant(role: string): string | null {
  const m = /^([A-Za-z]\w*)\.([A-Za-z]\w*)$/.exec(role);
  if (!m) return null;
  const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
  return m[2] === 'motor' || m[2] === 'servo' ? snake(m[1]) : `${snake(m[1])}_${snake(m[2])}`;
}

export interface TemplateClassInput {
  section: TemplateSection;
  /** RobotConstants.java as the template's map names it (project-relative). */
  constantsFile: string;
  /** The members of RobotConstants.Mechanisms.<Section> the map lists. */
  members: readonly string[];
  /** The roles of the map's `hardware` object. */
  hardwareRoles: readonly string[];
  /** Date in the header comment (YYYY-MM-DD); default today. */
  date?: string;
}

export type TemplateClassResult =
  | { ok: true; className: string; file: string; packageName: string; text: string; needs: string[] }
  | { ok: false; error: string };

function templateSetpointEnum(section: TemplateSection, names: readonly string[]): string {
  const rule = TEMPLATE_SETPOINTS[section];
  const value = (n: string) => `RobotConstants.Mechanisms.${section}.${n}_${rule.suffix}`;
  const L = [
    `    /** ${rule.enumDoc}; each reads its value from {@code RobotConstants.Mechanisms.${section}} when used. */`,
    '    public enum Setpoint {',
    `        ${names.join(', ')};`,
    '',
    `        /** ${rule.valueDoc}, from RobotConstants (tunable live). */`,
    `        public double ${rule.accessor}() {`,
  ];
  if (names.length === 1) {
    L.push(`            return ${value(names[0])};`);
  } else {
    L.push('            switch (this) {');
    for (const n of names.slice(1)) L.push(`                case ${n}:`, `                    return ${value(n)};`);
    L.push(`                case ${names[0]}:`, '                default:', `                    return ${value(names[0])};`, '            }');
  }
  L.push('        }', '    }');
  return L.join('\n');
}

/**
 * Path A, rule 2: the starter template's class for a section whose RobotConstants section exists but whose
 * subsystems/mechanisms/<Section>.java is gone (MECHANISM-TOOLS-SPEC §4.2.2 row A, §4.2.4 template row).  The text is the
 * template's own class (templateClasses.ts), placed next to RobotConstants.java, with the Setpoint enum built from the
 * setpoint members the map lists.  It reads only RobotConstants.Mechanisms.<Section> members the map lists and the
 * Hardware constants of the map's roles; when one is missing, it refuses with one sentence (never a guessed field).
 * `needs`: the helper classes it uses (MechanismBattery, Homing, util/Units), for the caller to check they exist.
 */
export function generateTemplateClass(input: TemplateClassInput): TemplateClassResult {
  const { section } = input;
  const className = section;
  const file = input.constantsFile.replace(/\\/g, '/');
  const root = /\/RobotConstants\.java$/.test(file) ? packageForPath(file) : null;
  if (!root) return { ok: false, error: `The starter template's map does not say where RobotConstants.java is, so Kinetic cannot create ${className}.java.` };
  const dir = file.slice(0, file.lastIndexOf('/'));
  const names = templateSetpointNames(section, input.members);
  const missingSetpoints = TEMPLATE_SETPOINTS[section].required.filter((n) => !names.includes(n));
  if (!names.length || missingSetpoints.length) {
    const what = missingSetpoints.length ? listText(missingSetpoints.map((n) => `${n}_${TEMPLATE_SETPOINTS[section].suffix}`), 'and') : 'named setpoints';
    return { ok: false, error: `RobotConstants.Mechanisms.${section} in the starter template's map has no ${what}, so Kinetic cannot create ${className}.java.` };
  }
  const packageName = `${root}.subsystems.mechanisms`;
  const date = input.date ?? today();
  const header = [
    `// Created by Kinetic Mechanism Setup on ${date} from the starter template's map. Every value it reads is in`,
    `// RobotConstants.Mechanisms.${section}; Kinetic never replaces this file.`,
  ].join('\n');
  const text = TEMPLATE_CLASS_JAVA[section]
    .replace('@PKG@', packageName)
    .replace(/@ROOT@/g, root)
    .replace('@HEADER@', header)
    .replace('@SETPOINTS@', templateSetpointEnum(section, names));
  const have = new Set(input.members);
  const missing: string[] = [];
  for (const m of text.matchAll(/RobotConstants\.Mechanisms\.(\w+)\.(\w+)/g)) {
    const k = m[1] === section ? m[2] : `${m[1]}.${m[2]}`;
    if ((m[1] !== section || !have.has(m[2])) && !missing.includes(k)) missing.push(k);
  }
  const devices = new Set(input.hardwareRoles.filter((r) => r.startsWith(`${section}.`)).map(hardwareConstant));
  for (const m of text.matchAll(/RobotConstants\.Hardware\.(\w+)/g)) {
    const k = `the ${m[1]} device`;
    if (!devices.has(m[1]) && !missing.includes(k)) missing.push(k);
  }
  if (missing.length) {
    return { ok: false, error: `RobotConstants.Mechanisms.${section} in the starter template's map has no ${listText(missing, 'and')}, so Kinetic cannot create ${className}.java.` };
  }
  const needs: string[] = [];
  if (/\bMechanismBattery\b/.test(text)) needs.push(`${dir}/subsystems/mechanisms/MechanismBattery.java`);
  if (/\bnew Homing\(\)/.test(text)) needs.push(`${dir}/subsystems/mechanisms/Homing.java`);
  if (text.includes(`import ${root}.util.Units;`)) needs.push(`${dir}/util/Units.java`);
  return { ok: true, className, file: `${dir}/subsystems/mechanisms/${className}.java`, packageName, text, needs };
}
