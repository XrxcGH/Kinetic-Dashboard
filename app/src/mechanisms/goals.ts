// Mechanism goals in autos (MECHANISM-TOOLS-SPEC §4.11; item 10 plan S38, T36).  A named command can carry a
// `mechanismGoal` (namedCommands.<name>.mechanismGoal, read by autobuilder/model.ts parseMechanismGoal): the mechanism
// (a robot.mechanisms[] name), its goal (a preset by name, or a position or velocity value), and whether the auto waits
// there.  This module:
//
//   1. validates each goal against the project's mechanisms: the mechanism exists and is set up, the kind fits its type
//      (positions for a lift, arm, turret, or servo; speeds for a flywheel or roller), the preset exists, the units are
//      ones it can read, and the value is inside the soft limits (or the servo range) or below the top speed;
//   2. estimates how long the mechanism takes to get there (inside the generated code's tolerance, GOAL_TOLERANCE):
//      position types from the saved motion profile (the trapezoid KineticProfile.timeLeft() plans from rest), never
//      faster than the mechanism can move, and flywheels and rollers from the first-order model (time to the speed band
//      from the speed before the goal).  Each estimate says where its numbers came from: "estimate from
//      characterization" (the mechanism's measured kS, kV, kA, and kG), "estimate from catalog" (the motor catalog with
//      the typed gearing, spool, mass, or inertia), or "estimate from the motion profile" (a saved profile with nothing
//      to check it against);
//   3. flags a goal "unreachable" when it is outside the limits or past the top speed, or when the estimate is longer
//      than the AUTO time left when the command starts (the AUTO length comes from the season pack, passed in by the
//      caller: never a literal here);
//   4. turns an auto's timeline into the Issues panel's goal rows (group 'command', ids that start with "goal:", each
//      focusing the command's step).
//
// Model notes (Kinetic design choices, stated once):
//  - The mechanism starts the auto at rest at zero (inside the soft limits: clamped to them), and each goal starts from
//    the previous goal of the same mechanism in time order (a goal that is not reached keeps the previous state).
//  - A move with no saved profile is the fastest full-power move of the first-order velocity model
//    (v' = (±vmax − v)/τ): full power out, then full reverse to stop on the goal.
//  - Gravity is taken at its worst (a lift moving up, an arm at its most level point), like the profile check of
//    validate.ts.  Volts: ESTIMATE_VOLTS times the mechanism's maxPower.
//
// Pure and node-loadable (node --test): relative .ts imports, erasable TypeScript, no React, no store, no IPC.
import type { KMechanism, KMechanismGoal, KNamedCommandInfo } from '../../shared/protocol.ts';
import { motorById, rpmToRadPerS, LB_IN2_PER_KG_M2, type CatalogMotor } from '../../shared/motorCatalog.ts';
import { walkCommands } from '../autobuilder/commandTree.ts';
import { timeAtT, type Trajectory } from '../autobuilder/math/trajectory.ts';
import { listText } from '../lib/text.ts';
import {
  MECHANISM_TYPE_LABELS, isPositionType, parseKinetic, toV2, type KineticMechanism, type MechanismType, type MechanismUnits,
} from './types.ts';
import { worstGravityVolts } from './validate.ts';

// ------------------------------------------------------------------------------------------------ constants

/** Volts the estimate drives with at full power: a charged battery under load (a fresh FTC battery reads about 13 V at
 *  rest and sags under load; Kinetic design value). */
export const ESTIMATE_VOLTS = 12.5;
/**
 * A goal is reached inside the tolerance the generated mechanism code gives KineticMechanismControl.tolerance (the
 * same values as mechanisms/codegen.ts POSITION_TOLERANCE and VELOCITY_TOLERANCE; goals.test.mjs checks they match),
 * in the mechanism's units (units/s for a speed).
 */
export const GOAL_TOLERANCE: Record<'position' | 'velocity', Record<MechanismUnits, number>> = {
  position: { in: 0.5, deg: 2, rev: 0.01, ticks: 20 },
  velocity: { in: 1, deg: 10, rev: 0.5, ticks: 40 },
};
/** Rounding room for the limit checks, as a fraction of the value's size (Kinetic design value). */
const LIMIT_EPS = 1e-6;
const LB_TO_KG = 0.45359237;
const IN_TO_M = 0.0254;
const GRAVITY = 9.80665;

// ------------------------------------------------------------------------------------------------ provenance

/** Where an estimate's numbers came from. */
export type GoalProvenance = 'characterization' | 'catalog' | 'profile';

/** The label every estimate carries (MECHANISM-TOOLS-SPEC §4.11's words, plus the saved-profile case). */
export const PROVENANCE_LABEL: Record<GoalProvenance, string> = {
  characterization: 'estimate from characterization',
  catalog: 'estimate from catalog',
  profile: 'estimate from the motion profile',
};

// ------------------------------------------------------------------------------------------------ timing math

/** KineticProfile.timeLeft() from rest to rest: a trapezoid, or a triangle on a short move.  Infinity with no limits. */
export function trapezoidSeconds(distance: number, maxVelocity: number, maxAcceleration: number): number {
  const d = Math.abs(distance);
  if (d === 0) return 0;
  if (!(maxVelocity > 0) || !(maxAcceleration > 0)) return Infinity;
  if (d >= (maxVelocity * maxVelocity) / maxAcceleration) return d / maxVelocity + maxVelocity / maxAcceleration;
  return 2 * Math.sqrt(d / maxAcceleration);
}

/**
 * The fastest move of `distance` for a first-order plant (top speed vmax, time constant τ) with the same volts both
 * ways: full power out, then full reverse to stop on the goal (back EMF helps the braking, so it is shorter than the
 * speed-up).  Speeding up to vp covers vmax·τ·ln(vmax/(vmax − vp)) − τ·vp and braking τ·vp − vmax·τ·ln((vmax + vp)/vmax),
 * so with x = d/(vmax·τ): vp² = vmax²·(1 − e^(−x)) and the time is τ·(x + 2·ln(1 + √(1 − e^(−x)))).  τ = 0 is a move at
 * vmax all the way.  Infinity when vmax is not positive.
 */
export function firstOrderMoveSeconds(distance: number, vmax: number, tau: number): number {
  const d = Math.abs(distance);
  if (d === 0) return 0;
  if (!(vmax > 0)) return Infinity;
  if (!(tau > 0)) return d / vmax;
  const x = d / (vmax * tau);
  return tau * (x + 2 * Math.log(1 + Math.sqrt(-Math.expm1(-x))));
}

/**
 * The profile time until the reference is inside `tolerance` of the goal (where the generated code's atTarget turns
 * true): the trapezoid less the end of its braking.
 */
export function profileSecondsToTolerance(distance: number, maxVelocity: number, maxAcceleration: number, tolerance: number): number {
  const d = Math.abs(distance);
  const tol = Math.max(0, tolerance);
  if (d <= tol) return 0;
  const total = trapezoidSeconds(d, maxVelocity, maxAcceleration);
  if (!Number.isFinite(total)) return total;
  const peak = Math.min(maxVelocity, Math.sqrt(d * maxAcceleration));
  const braking = (peak * peak) / (2 * maxAcceleration);
  if (tol <= braking) return total - Math.sqrt((2 * tol) / maxAcceleration);
  return total - peak / maxAcceleration - (tol - braking) / peak;
}

/**
 * Time for a first-order plant (top speed vmax, time constant τ) driven at full power toward `target` to get inside
 * `band` of it from `from`: v(t) = vA + (from − vA)·e^(−t/τ) with vA = ±vmax toward the target.  Null when the target
 * is past the top speed or its band edge is not below it, or the model has no time constant.
 */
export function speedChangeSeconds(from: number, target: number, vmax: number, tau: number | null, band: number): number | null {
  if (!(vmax > 0) || !(tau != null && tau > 0) || Math.abs(target) > vmax) return null;
  const diff = target - from;
  if (Math.abs(diff) <= band) return 0;
  const dir = Math.sign(diff);
  const vA = dir * vmax;
  const edge = target - dir * band;
  if (dir * (vA - edge) <= 0) return null;
  return tau * Math.log((from - vA) / (edge - vA));
}

// ------------------------------------------------------------------------------------------------ the mechanism model

/** What a mechanism can do, in its own units: top speed (units/s) and time constant (s; null when unknown). */
export interface MotionModel {
  vmax: number;
  tau: number | null;
  provenance: 'characterization' | 'catalog';
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const maxPowerOf = (k: KineticMechanism): number => (k.limits && k.limits.maxPower > 0 ? Math.min(1, k.limits.maxPower) : 1);

/** The model from the mechanism's gains (kV above zero): vmax = (V − kS − worst gravity) / kV, τ = kA / kV. */
export function characterizationModel(k: KineticMechanism): MotionModel | null {
  const g = k.gains;
  if (!(g.kV > 0)) return null;
  const gravity = isPositionType(k.type) ? worstGravityVolts(k) : 0;
  const headroom = ESTIMATE_VOLTS * maxPowerOf(k) - Math.abs(g.kS) - gravity;
  if (!(headroom > 0)) return null;
  return { vmax: headroom / g.kV, tau: g.kA > 0 ? g.kA / g.kV : null, provenance: 'characterization' };
}

/** Mechanism units per radian of the mechanism shaft, or null when the setup does not say. */
function unitsPerRadian(k: KineticMechanism, countsPerOutputRev: number | null): number | null {
  const gearing = k.physics.gearing > 0 ? k.physics.gearing : 1;
  switch (k.units) {
    case 'deg':
      return 180 / Math.PI;
    case 'rev':
      return 1 / (2 * Math.PI);
    case 'in': {
      const dia = k.physics.spoolDiameterIn;
      return k.type === 'lift' && isNum(dia) && dia > 0 ? dia / 2 : null;
    }
    case 'ticks':
      return countsPerOutputRev && countsPerOutputRev > 0 ? (countsPerOutputRev * gearing) / (2 * Math.PI) : null;
  }
  return null;
}

/**
 * The model from the motor catalog (or the typed motor) with the typed gearing and motor count: top speed from the
 * free speed, and τ = J·ω_free / (count·gearing²·T_stall) from the inertia at the mechanism shaft (a lift: its moving
 * mass on the spool; anything else: its typed moment of inertia).  A lift's top speed is cut by the share of the stall
 * torque its weight takes.  Null without a free speed or a way to turn radians into the mechanism's units.
 */
export function catalogModel(k: KineticMechanism, catalog: readonly CatalogMotor[] | null): MotionModel | null {
  const ph = k.physics;
  const motor = ph.motor && catalog ? motorById(catalog as CatalogMotor[], ph.motor) : null;
  const other = !motor && ph.motorOther ? ph.motorOther : null;
  const freeRpm = motor ? motor.freeRpm : other?.freeRpm ?? null;
  if (!isNum(freeRpm) || !(freeRpm > 0)) return null;
  const perRad = unitsPerRadian(k, motor ? motor.encoderCountsPerRev : other?.encoderCountsPerRev ?? null);
  if (perRad == null) return null;
  const gearing = ph.gearing > 0 ? ph.gearing : 1;
  const count = Math.max(1, Math.round(ph.motorCount) || 1);
  const scale = (ESTIMATE_VOLTS * maxPowerOf(k)) / (motor ? motor.nominalVolts : ESTIMATE_VOLTS);
  const wFree = rpmToRadPerS(freeRpm) / gearing; // mechanism shaft, rad/s at nominal volts
  const stall = motor ? motor.stallTorqueNm * count * gearing : null; // N·m at the mechanism shaft, nominal volts
  let inertia: number | null = null;
  let gravityNm = 0;
  if (k.type === 'lift') {
    const mass = ph.movingMassLb.value;
    const dia = ph.spoolDiameterIn;
    if (isNum(mass) && mass > 0 && isNum(dia) && dia > 0) {
      const r = (dia / 2) * IN_TO_M;
      inertia = mass * LB_TO_KG * r * r;
      gravityNm = mass * LB_TO_KG * GRAVITY * r;
    }
  } else if (isNum(ph.moiLbIn2.value) && ph.moiLbIn2.value > 0) {
    inertia = ph.moiLbIn2.value / LB_IN2_PER_KG_M2;
  }
  let share = 1;
  if (stall != null && gravityNm > 0) {
    share = 1 - gravityNm / (stall * scale);
    if (!(share > 0)) return null; // the motors cannot hold the load
  }
  const tau = stall != null && inertia != null ? (inertia * wFree) / stall : null;
  return { vmax: wFree * scale * share * perRad, tau, provenance: 'catalog' };
}

/** The best model: characterization first (the mechanism's own measurement), then the catalog. */
export function motionModel(k: KineticMechanism, catalog: readonly CatalogMotor[] | null): MotionModel | null {
  return characterizationModel(k) ?? catalogModel(k, catalog);
}

// ------------------------------------------------------------------------------------------------ one goal

export type GoalProblemKind = 'mechanism' | 'setup' | 'kind' | 'preset' | 'units' | 'limits' | 'speed' | 'range';

export interface GoalProblem {
  kind: GoalProblemKind;
  level: 'error' | 'warning';
  message: string;
}

/** A goal read against its mechanism: the target in the mechanism's units (units/s for a speed). */
export interface GoalTarget {
  motion: 'position' | 'velocity' | 'servo';
  value: number;
  /** How the goal reads in a sentence: "HIGH (26 in)", "20 in", "1,800 ticks/s". */
  text: string;
}

export interface GoalEstimate {
  seconds: number;
  provenance: GoalProvenance;
  /** PROVENANCE_LABEL of the provenance. */
  label: string;
}

/** The checks of one goal that do not depend on the timeline. */
export interface GoalCheck {
  mechanism: string;
  /** The mechanism's setup, or null when it is missing or not set up. */
  kinetic: KineticMechanism | null;
  target: GoalTarget | null;
  problems: GoalProblem[];
  /** True when a problem means the mechanism can never get there (limits, range, or speed). */
  unreachable: boolean;
}

const q = (s: string): string => `“${s}”`;

/** A number as the rows show it: up to two decimals, thousands separated. */
export function goalNumber(x: number): string {
  return x.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/** An approximate number ("about 2,950"): three significant figures, thousands separated. */
export function aboutNumber(x: number): string {
  return goalNumber(Number(x.toPrecision(3)));
}

/** Seconds as the rows show them (one decimal, two under a second). */
export function goalSeconds(s: number): string {
  return `${s.toLocaleString('en-US', { maximumFractionDigits: s < 1 ? 2 : 1 })} s`;
}

const speedUnits = (units: string): string => `${units}/s`;

/** The goal's value in the mechanism's units (units/s for a speed), or null when its units are not ones it reads. */
function convertUnits(k: KineticMechanism, value: number, units: string | undefined, velocity: boolean): number | null {
  const u = units?.trim();
  if (!u || u === k.units || (velocity && u === speedUnits(k.units))) return value;
  const tpu = k.ticksPerUnit;
  if ((u === 'ticks' || (velocity && u === 'ticks/s')) && isNum(tpu) && tpu > 0) return value / tpu;
  if (velocity && u === 'rpm') {
    if (k.units === 'rev') return value / 60;
    if (k.units === 'deg') return value * 6;
  }
  return null;
}

/** Units the goal may use for this mechanism (for the units problem's sentence). */
function unitChoices(k: KineticMechanism, velocity: boolean): string[] {
  const out = velocity ? [speedUnits(k.units)] : [k.units];
  if (k.units !== 'ticks' && isNum(k.ticksPerUnit) && k.ticksPerUnit > 0) out.push(velocity ? 'ticks/s' : 'ticks');
  if (velocity && (k.units === 'rev' || k.units === 'deg')) out.push('rpm');
  return out;
}

/** What a type's goals are: positions (lift, arm, turret), speeds (flywheel, roller), or servo positions. */
function motionOf(type: MechanismType): GoalTarget['motion'] {
  if (type === 'servo') return 'servo';
  return isPositionType(type) ? 'position' : 'velocity';
}

/** The mechanism's setup from a robot.mechanisms[] entry (version 1 reads as version 2), or null. */
export function kineticOf(m: KMechanism | undefined): KineticMechanism | null {
  if (!m || m.kinetic === undefined || m.kinetic === null) return null;
  const r = parseKinetic(m.kinetic);
  return r.ok ? toV2(r.value) : null;
}

/** Validates one goal against the robot's mechanisms (MECHANISM-TOOLS-SPEC §4.11 (1) and the limit part of (3)). */
export function checkGoal(goal: KMechanismGoal, mechanisms: readonly KMechanism[], command: string): GoalCheck {
  const name = goal.mechanism;
  const out: GoalCheck = { mechanism: name, kinetic: null, target: null, problems: [], unreachable: false };
  const add = (p: GoalProblem) => out.problems.push(p);
  const entry = mechanisms.find((m) => m.name === name);
  if (!entry) {
    add({ kind: 'mechanism', level: 'error', message: `${q(command)} has a goal for ${q(name)}, which is not one of the robot's mechanisms` });
    return out;
  }
  const k = kineticOf(entry);
  if (!k) {
    add({ kind: 'setup', level: 'warning', message: `${q(name)} is not set up on the Mechanisms page yet, so the goal of ${q(command)} is not checked` });
    return out;
  }
  out.kinetic = k;
  const motion = motionOf(k.type);
  const label = MECHANISM_TYPE_LABELS[k.type].toLowerCase();
  const g = goal.goal;
  if (g.kind === 'velocity' && motion !== 'velocity') {
    add({ kind: 'kind', level: 'error', message: `${q(name)} holds positions (${label}), so ${q(command)} cannot give it a speed goal` });
    return out;
  }
  if (g.kind === 'position' && motion === 'velocity') {
    add({ kind: 'kind', level: 'error', message: `${q(name)} holds speeds (${label}), so ${q(command)} cannot give it a position goal` });
    return out;
  }
  const unitText = motion === 'velocity' ? speedUnits(k.units) : motion === 'servo' ? '' : k.units;
  const withUnits = (x: number) => (unitText ? `${goalNumber(x)} ${unitText}` : goalNumber(x));
  let value: number;
  let text: string;
  if (g.kind === 'preset') {
    const sp = k.setpoints.find((s) => s.name === g.preset);
    if (!sp) {
      const names = k.setpoints.map((s) => s.name);
      add({ kind: 'preset', level: 'error', message: `${q(name)} has no preset named ${q(g.preset ?? '')}${names.length ? ` (its presets are ${listText(names)})` : ' (it has no presets yet)'}` });
      return out;
    }
    value = sp.value;
    text = `${sp.name} (${withUnits(sp.value)})`;
  } else {
    const v = motion === 'servo' ? (g.value ?? NaN) : convertUnits(k, g.value ?? NaN, g.units, motion === 'velocity');
    if (v == null || !Number.isFinite(v)) {
      add({ kind: 'units', level: 'error', message: `The goal of ${q(command)} is in ${q(g.units ?? '')}, which ${q(name)} cannot read: use ${listText(unitChoices(k, motion === 'velocity').map(q), 'or')}` });
      return out;
    }
    value = v;
    text = withUnits(v);
  }
  out.target = { motion, value, text };
  const eps = LIMIT_EPS * Math.max(1, Math.abs(value));
  if (motion === 'servo') {
    const r = k.servoRange ?? { min: 0, max: 1 };
    if (value < r.min - eps || value > r.max + eps) {
      add({ kind: 'range', level: 'error', message: `${q(name)} cannot reach ${text}: its servo range is ${goalNumber(r.min)} to ${goalNumber(r.max)}` });
      out.unreachable = true;
    }
  } else if (motion === 'position') {
    const lim = k.limits;
    if (lim && (value < lim.min - eps || value > lim.max + eps)) {
      add({ kind: 'limits', level: 'error', message: `${q(name)} cannot reach ${text}: its soft limits are ${goalNumber(lim.min)} to ${withUnits(lim.max)}` });
      out.unreachable = true;
    }
  }
  return out;
}

/**
 * The estimate of one goal from `from` (the mechanism's position or speed before it), or null when nothing says how
 * fast the mechanism moves.  A speed past the model's top speed has no estimate (checkSpeed flags it).
 */
export function estimateGoal(k: KineticMechanism, target: GoalTarget, from: number, catalog: readonly CatalogMotor[] | null): GoalEstimate | null {
  if (target.motion === 'servo') return null;
  const model = motionModel(k, catalog);
  const est = (seconds: number, provenance: GoalProvenance): GoalEstimate | null =>
    Number.isFinite(seconds) ? { seconds, provenance, label: PROVENANCE_LABEL[provenance] } : null;
  if (target.motion === 'velocity') {
    if (!model || model.tau == null) return null;
    const s = speedChangeSeconds(from, target.value, model.vmax, model.tau, GOAL_TOLERANCE.velocity[k.units]);
    return s == null ? null : est(s, model.provenance);
  }
  const distance = target.value - from;
  const p = k.profile;
  const physical = model ? firstOrderMoveSeconds(distance, model.vmax, model.tau ?? 0) : null;
  if (p && p.maxVelocity > 0 && p.maxAcceleration > 0) {
    const planned = profileSecondsToTolerance(distance, p.maxVelocity, p.maxAcceleration, GOAL_TOLERANCE.position[k.units]);
    // the profile plans the move; a mechanism that cannot keep up with it takes as long as it physically needs
    return model && physical != null ? est(Math.max(planned, physical), model.provenance) : est(planned, 'profile');
  }
  return model && physical != null ? est(physical, model.provenance) : null;
}

/** The top-speed check of a speed goal: a problem when the target is past what the model says the mechanism reaches. */
export function checkSpeed(k: KineticMechanism, target: GoalTarget, catalog: readonly CatalogMotor[] | null, mechanism: string): GoalProblem | null {
  if (target.motion !== 'velocity') return null;
  const model = motionModel(k, catalog);
  if (!model || Math.abs(target.value) <= model.vmax * (1 + LIMIT_EPS)) return null;
  return {
    kind: 'speed',
    level: 'error',
    message: `${q(mechanism)} cannot reach ${target.text}: its top speed is about ${aboutNumber(model.vmax)} ${speedUnits(k.units)} (${PROVENANCE_LABEL[model.provenance]})`,
  };
}

/** Where a mechanism is at the start of the auto: at rest at zero, inside its soft limits. */
function startState(k: KineticMechanism, motion: GoalTarget['motion']): number {
  if (motion !== 'position' || !k.limits) return 0;
  return Math.min(Math.max(0, k.limits.min), k.limits.max);
}

// ------------------------------------------------------------------------------------------------ an auto's goals

/** One run of a named command in an auto: the command, the step that runs it, and when it starts. */
export interface GoalUse {
  command: string;
  node: number[];
  t0: number;
  /** The event marker of a path step that runs it (null for a named command step). */
  marker: string | null;
}

/** The timeline shape goalUses reads (autobuilder/math/timeline.ts AutoTimeline). */
export interface GoalTimeline {
  items: readonly { node: number[]; type: string; label: string; t0: number }[];
  drives: readonly { node: number[]; t0: number; t1: number; traj: Trajectory }[];
}

/**
 * The named-command runs of an auto's timeline in time order: named steps, and the event markers of driven paths (a
 * marker with no command tree runs the command of its own name; one with a tree runs every named command in it, each
 * taken at the marker's time, the earliest it can start).
 */
export function goalUses(tl: GoalTimeline): GoalUse[] {
  const out: GoalUse[] = [];
  for (const it of tl.items) if (it.type === 'named' && it.label) out.push({ command: it.label, node: it.node, t0: it.t0, marker: null });
  for (const d of tl.drives) {
    const markers = d.traj.path?.eventMarkers ?? [];
    for (const m of markers) {
      if (!m.name) continue;
      const t = d.t0 + timeAtT(d.traj, m.t);
      if (t > d.t1 + 1e-9) continue;
      if (m.command === null) {
        out.push({ command: m.name, node: d.node, t0: t, marker: m.name });
        continue;
      }
      walkCommands(m.command, (n) => {
        if (n.type === 'named' && n.name) out.push({ command: n.name, node: d.node, t0: t, marker: m.name });
      });
    }
  }
  return out.sort((a, b) => a.t0 - b.t0);
}

/** One goal row of the Issues panel (IssuesPanel.tsx's IssueRow shape, in the 'command' group). */
export interface GoalRow {
  id: string;
  level: 'error' | 'warning';
  group: 'command';
  message: string;
  where: string;
  focus: { timeS: number; select: { kind: 'command'; node: number[] } };
}

/** One goal run with its checks, estimate, and verdict (what goalRows turns into rows; also for tests). */
export interface GoalRun {
  use: GoalUse;
  check: GoalCheck;
  /** The state before the goal (position, or speed), in the mechanism's units. */
  from: number | null;
  estimate: GoalEstimate | null;
  /** AUTO seconds left when the command starts (null when the season has no AUTO length). */
  leftS: number | null;
  /** Outside the limits or range, past the top speed, or longer than the AUTO time left. */
  unreachable: boolean;
  /** The problems, with the speed check and the AUTO time check added. */
  problems: GoalProblem[];
  late: boolean;
}

export interface GoalRunsInput {
  namedCommands: Record<string, KNamedCommandInfo> | undefined;
  mechanisms: readonly KMechanism[];
  uses: readonly GoalUse[];
  /** The season's AUTO length in seconds (lib/season.ts seasonTiming().autoS); 0 or less skips the time check. */
  autoS: number;
  catalog?: readonly CatalogMotor[] | null;
}

/** Every goal run of an auto in time order, each mechanism's state carried from goal to goal. */
export function goalRuns(input: GoalRunsInput): GoalRun[] {
  const catalog = input.catalog ?? null;
  const state = new Map<string, number>();
  const out: GoalRun[] = [];
  for (const use of input.uses) {
    const goal = input.namedCommands?.[use.command]?.mechanismGoal;
    if (!goal) continue;
    const check = checkGoal(goal, input.mechanisms, use.command);
    const problems = check.problems.slice();
    let unreachable = check.unreachable;
    let from: number | null = null;
    let estimate: GoalEstimate | null = null;
    let late = false;
    const leftS = input.autoS > 0 ? input.autoS - use.t0 : null;
    const k = check.kinetic;
    const target = check.target;
    if (k && target && !unreachable) {
      const speed = checkSpeed(k, target, catalog, check.mechanism);
      if (speed) {
        problems.push(speed);
        unreachable = true;
      } else {
        from = state.get(check.mechanism) ?? startState(k, target.motion);
        estimate = estimateGoal(k, target, from, catalog);
        if (estimate && leftS != null && estimate.seconds > leftS + 1e-9) {
          late = true;
          unreachable = true;
        }
        if (target.motion !== 'servo') state.set(check.mechanism, target.value);
      }
    }
    out.push({ use, check, from, estimate, leftS, unreachable, problems, late });
  }
  return out;
}

/** The step label of a use, as the Issues panel's other command rows say it ("Step 2.1"), with the command. */
function whereOf(use: GoalUse): string {
  const step = use.node.length ? `Step ${use.node.map((n) => n + 1).join('.')}` : 'The auto';
  const what = !use.marker ? q(use.command) : use.marker === use.command ? `marker ${q(use.marker)}` : `marker ${q(use.marker)} runs ${q(use.command)}`;
  return `${step} · ${what} at ${goalSeconds(use.t0)}`;
}

/**
 * The Issues panel's goal rows of an auto (group 'command'): the goal problems once per command (at its first run),
 * and a row for every run that cannot reach its goal before AUTO ends.  Each row focuses the step that runs the command.
 */
export function goalRows(input: GoalRunsInput): GoalRow[] {
  const rows: GoalRow[] = [];
  const reported = new Set<string>();
  goalRuns(input).forEach((run, i) => {
    const { use } = run;
    const focus = { timeS: use.t0, select: { kind: 'command' as const, node: use.node.slice() } };
    const where = whereOf(use);
    if (!reported.has(use.command)) {
      reported.add(use.command);
      run.problems.forEach((p, j) => rows.push({ id: `goal:${i}:${p.kind}:${j}`, level: p.level, group: 'command', message: p.message, where, focus: { ...focus, select: { ...focus.select } } }));
    }
    if (run.late && run.estimate && run.check.target && run.leftS != null) {
      const left = run.leftS > 0 ? `and ${goalSeconds(run.leftS)} of AUTO is left` : 'and it starts after AUTO ends';
      rows.push({
        id: `goal:${i}:time`,
        level: 'warning',
        group: 'command',
        message: `${q(run.check.mechanism)} cannot reach ${run.check.target.text} before AUTO ends: it takes about ${goalSeconds(run.estimate.seconds)} (${run.estimate.label}), ${left}`,
        where,
        focus,
      });
    }
  });
  return rows;
}
