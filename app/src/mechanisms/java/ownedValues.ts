// The values Kinetic owns in the team's code: the generated class's constants, and the same values for the team's own
// fields and library calls (path C).
import type { TargetEdit, TargetShape, TunableChange } from '../../../shared/ipc.ts';
import { ftclibTarget } from '../../../electron/lib/ftclibPatterns.ts';
import type { PathCForm } from '../pathC.ts';
import { hasServoFeedback, isPositionType, ticksToUnits, travelUnits } from '../types.ts';
import type { AnyKineticMechanism } from '../types.ts';
import { javaNumber } from './javaText.ts';
import { FEEDBACK_SERVO, gainConst, gainOrder, isVelocityType, POSITION_TOLERANCE, SERVO_MOVE_S, UNIT_SUFFIX, VELOCITY_TOLERANCE } from './mechanismShape.ts';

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

/**
 * Where a path C form is in the team's code: the file, the class chain, the variable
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
 * PIDFController values go through the FTCLib and SolversLib patterns (ftclibTarget); the feedforward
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
