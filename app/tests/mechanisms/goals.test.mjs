// Mechanism goals in autos (MECHANISM-TOOLS-SPEC §4.11; item 10 plan S38): validation, the estimates against the
// simulator's plant physics, the provenance labels, the unreachable cases, and the Issues panel's goal rows.
// Run: npm test.
//
// The plant timing: a small copy of the simulator's plant step (robot/sim/src/com/kinetic/sim/physics: MotorModel's DC
// motor, SimpleMotorPlant's friction step, BatteryModel's sag) runs each fixture with a controller like
// KineticMechanismControl's (profile reference plus feedforward and PD, or full power to a speed band), and the estimate
// must land within 15% of the time the plant takes.  Synthetic values only: the plant constants are the simulator's own
// demo mechanisms, copied below with the file that defines each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseMotorCatalog, motorById, LB_IN2_PER_KG_M2 } from '../../shared/motorCatalog.ts';
import { newMechanism } from '../../src/mechanisms/types.ts';
import { defaultProject, newAuto, newPath } from '../../src/autobuilder/model.ts';
import { generateTrajectory, timeAtT } from '../../src/autobuilder/math/trajectory.ts';
import { buildTimeline } from '../../src/autobuilder/math/timeline.ts';
import {
  ESTIMATE_VOLTS, GOAL_TOLERANCE, PROVENANCE_LABEL, aboutNumber, catalogModel, characterizationModel, checkGoal,
  estimateGoal, firstOrderMoveSeconds, goalNumber, goalRows, goalRuns, goalSeconds, goalUses, profileSecondsToTolerance,
  speedChangeSeconds, trapezoidSeconds,
} from '../../src/mechanisms/goals.ts';

const CATALOG = parseMotorCatalog(JSON.parse(readFileSync(new URL('../../shared/motorCatalog.json', import.meta.url), 'utf8'))).motors;
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const within = (est, truth, frac, what) =>
  assert.ok(Math.abs(est - truth) <= frac * truth, `${what}: estimate ${est.toFixed(3)} s, plant ${truth.toFixed(3)} s (${((100 * (est - truth)) / truth).toFixed(1)}%)`);

// ------------------------------------------------------------------------------------------------ the plant copy

// robot/sim/src/com/kinetic/sim/physics/BatteryModel.java: DEFAULT_OPEN_CIRCUIT_VOLTS, DEFAULT_INTERNAL_OHMS, HUB_WIRE_OHMS
const BATTERY_OPEN_V = 13.0;
const BATTERY_OHMS = 0.03 + 0.02;
const G = 9.80665;

/** MotorModel.java: one catalog row, `count` motors, and `gearing` after the gearbox. */
function motorModel(id, count, gearing) {
  const m = motorById(CATALOG, id);
  const R = m.nominalVolts / m.stallCurrentA;
  const kt = m.stallTorqueNm / m.stallCurrentA;
  const kv = ((m.freeRpm * 2 * Math.PI) / 60) / (m.nominalVolts - m.freeCurrentA * R);
  return {
    count, gearing, R, kt, kv,
    /** SimpleMotorPlant.driveTorque: N·m at the mechanism shaft (no free-current term: that is gearbox friction). */
    torque: (volts, w) => count * gearing * kt * ((volts - (w * gearing) / kv) / R),
    current: (volts, w) => count * ((volts - (w * gearing) / kv) / R),
    /** SimpleMotorPlant.gearboxFriction. */
    gearboxFriction: count * gearing * kt * m.freeCurrentA,
    /** N·m per volt at rest (SimpleMotorPlant.voltsForTorque's divisor). */
    perVolt: (count * gearing * kt) / R,
  };
}

/** SimpleMotorPlant.frictionStep: implicit viscous friction, Coulomb friction that never reverses the motion. */
function frictionStep(w, J, t0, b, fc, h) {
  if (w === 0) {
    if (Math.abs(t0) <= fc) return 0;
    return (h * (t0 - fc * Math.sign(t0))) / (J + h * b);
  }
  const s = Math.sign(w);
  const w2 = (J * w + h * (t0 - fc * s)) / (J + h * b);
  return Math.sign(w2) !== s ? 0 : w2;
}

/**
 * Runs a plant (mechanism-shaft radians) under `control(t, x, v, batteryVolts) → power` until `done(t, x, v)` or 6 s;
 * returns the time.  `ext(x)` is the load torque (gravity), stops clamp the state.
 */
function runPlant({ J, b, fc, motor, ext = () => 0, x0 = 0, lo = -Infinity, hi = Infinity, control, done }) {
  const h = 0.0005;
  let x = x0;
  let w = 0;
  let volts = BATTERY_OPEN_V;
  for (let t = 0; t < 6; t += h) {
    if (done(t, x, w)) return t;
    const power = Math.max(-1, Math.min(1, control(t, x, w, volts)));
    const v = power * volts;
    volts = BATTERY_OPEN_V - Math.abs(motor.current(v, w)) * BATTERY_OHMS;
    w = frictionStep(w, J, motor.torque(v, w) + ext(x), b, fc, h);
    x += w * h;
    if (x < lo) [x, w] = [lo, 0];
    if (x > hi) [x, w] = [hi, 0];
  }
  return Infinity;
}

/** The profile reference of a rest-to-rest move (KineticProfile from rest): position, velocity, acceleration at t. */
function profileRef(d, vm, am, t) {
  const dir = Math.sign(d);
  const D = Math.abs(d);
  const tri = D < (vm * vm) / am;
  const vp = tri ? Math.sqrt(D * am) : vm;
  const ta = vp / am;
  const tc = tri ? 0 : D / vm - vm / am;
  const T = 2 * ta + tc;
  if (t >= T) return [d, 0, 0];
  if (t < ta) return [(dir * am * t * t) / 2, dir * am * t, dir * am];
  if (t < ta + tc) return [dir * ((am * ta * ta) / 2 + vp * (t - ta)), dir * vp, 0];
  const r = T - t;
  return [dir * (D - (am * r * r) / 2), dir * am * r, -dir * am];
}

// ------------------------------------------------------------------------------------------------ the fixtures

// robot/sim/src/com/kinetic/sim/KineticSim.java MechanismRig: LIFT_MASS_KG, SPOOL_RADIUS_M, LIFT_DRY_N,
// LIFT_VISCOUS_NS_PER_M, LIFT_MOTOR (two of them on one spool), and liftCtl's profile(15, 50), maxPower(0.9),
// tolerance(0.5), softLimits(0, LIFT_MAX_IN).  The plant is ElevatorPlant.java (constant gravity, J = m·r²).
const LIFT = { massKg: 2.0, r: 0.019, dryN: 15, viscous: 4, motor: 'gobilda-5203-312', count: 2, profile: [15, 50], maxPower: 0.9, tol: 0.5, maxIn: 26 };
// MechanismRig: ARM_MASS_KG, ARM_COM_M, ARM_CHAIN, ARM_REST_DEG, ARM_TOP_DEG, ARM_DRY_NM, ARM_VISCOUS, ARM_MOTOR, and
// armCtl's profile(120, 300), maxPower(0.8), tolerance(2), softLimits(0, ARM_TOP_DEG − ARM_REST_DEG − 5).  The plant
// is ArmPlant.java (cosine gravity, point-mass J = m·L²).
const ARM = { massKg: 1.2, com: 0.18, chain: 2, restDeg: -45, topDeg: 80, dry: 0.1, viscous: 0.02, motor: 'gobilda-5203-117', profile: [120, 300], maxPower: 0.8, tol: 2 };
// MechanismRig: LAUNCHER_INERTIA, LAUNCHER_VISCOUS, LAUNCHER_MOTOR (a SimpleMotorPlant, the 28-count bare motor).
const LAUNCHER = { J: 2.5e-4, viscous: 1e-5, motor: 'gobilda-5203-6000', counts: 28 };
// MechanismRig (m2-turret): TURRET_MOTOR through TURRET_GEAR, TURRET_INERTIA, TURRET_DRY_NM, TURRET_VISCOUS, and
// turretCtl's maxPower(0.8), tolerance(2) (HandTurret: no stops, no gravity).
const TURRET = { gear: 4, J: 0.03, dry: 0.3, viscous: 0.05, motor: 'gobilda-5203-312', maxPower: 0.8, tol: 2 };

const IN = 0.0254;
const DEG = Math.PI / 180;

/** The lift's truth gains in inches (what "Measure automatically" finds on the simulator). */
function liftTruth() {
  const m = motorModel(LIFT.motor, LIFT.count, 1);
  const J = LIFT.massKg * LIFT.r * LIFT.r;
  const radPerIn = IN / LIFT.r;
  const b = LIFT.viscous * LIFT.r * LIFT.r;
  const fc = LIFT.dryN * LIFT.r + m.gearboxFriction;
  return {
    m, J, b, fc, radPerIn,
    kS: fc / m.perVolt,
    kG: (LIFT.massKg * G * LIFT.r) / m.perVolt,
    kV: (m.gearing / m.kv + b / m.perVolt) * radPerIn,
    kA: (J / m.perVolt) * radPerIn,
  };
}

function liftMechanism(source) {
  const t = liftTruth();
  const k = newMechanism('lift');
  k.units = 'in';
  k.ticksPerUnit = 100;
  k.limits = { min: 0, max: LIFT.maxIn, maxPower: LIFT.maxPower };
  k.profile = { maxVelocity: LIFT.profile[0], maxAcceleration: LIFT.profile[1] };
  k.setpoints = [{ name: 'DOWN', value: 0 }, { name: 'LOW', value: 8 }, { name: 'HIGH', value: 20 }];
  if (source === 'characterization') k.gains = { kP: 2, kI: 0, kD: 0.05, kS: t.kS, kV: t.kV, kA: t.kA, kG: t.kG, gravity: 'STATIC', source: 'fit' };
  else if (source === 'catalog') {
    k.physics = { ...k.physics, motor: LIFT.motor, motorCount: LIFT.count, gearing: 1, spoolDiameterIn: (2 * LIFT.r) / IN, movingMassLb: { value: LIFT.massKg / 0.45359237, source: 'typed' } };
  }
  return k;
}

/** The lift plant runs a profiled move from `fromIn` to `toIn` with the truth feedforward; time to the tolerance. */
function liftPlantSeconds(fromIn, toIn) {
  const t = liftTruth();
  const d = toIn - fromIn;
  return runPlant({
    J: t.J, b: t.b, fc: t.fc, motor: t.m,
    ext: () => -LIFT.massKg * G * LIFT.r,
    x0: fromIn * t.radPerIn, lo: 0, hi: 0.7 / LIFT.r,
    control: (time, x, w, volts) => {
      const [xr, vr, ar] = profileRef(d, LIFT.profile[0], LIFT.profile[1], time);
      const xi = x / t.radPerIn - fromIn;
      const vi = w / t.radPerIn;
      const out = t.kG + t.kS * Math.sign(vr) + t.kV * vr + t.kA * ar + 2 * (xr - xi) + 0.05 * (vr - vi);
      return Math.max(-LIFT.maxPower, Math.min(LIFT.maxPower, out / volts));
    },
    done: (_t, x) => Math.abs(x / t.radPerIn - toIn) <= LIFT.tol,
  });
}

function armTruth() {
  const m = motorModel(ARM.motor, 1, ARM.chain);
  const J = ARM.massKg * ARM.com * ARM.com;
  return { m, J, b: ARM.viscous, fc: ARM.dry + m.gearboxFriction, kS: (ARM.dry + m.gearboxFriction) / m.perVolt, kG: (ARM.massKg * G * ARM.com) / m.perVolt, kV: (m.gearing / m.kv + ARM.viscous / m.perVolt) * DEG, kA: (J / m.perVolt) * DEG };
}

function armMechanism() {
  const t = armTruth();
  const k = newMechanism('arm');
  k.units = 'deg';
  k.ticksPerUnit = 10;
  k.calibration = { zeroTicks: 0, topTicks: 1250, encoderSign: 1, horizontalTicks: -ARM.restDeg * 10, measuredAt: '2026-12-01' };
  k.limits = { min: 0, max: ARM.topDeg - ARM.restDeg - 5, maxPower: ARM.maxPower };
  k.profile = { maxVelocity: ARM.profile[0], maxAcceleration: ARM.profile[1] };
  k.gains = { kP: 0.05, kI: 0, kD: 0.002, kS: t.kS, kV: t.kV, kA: t.kA, kG: t.kG, gravity: 'COSINE', source: 'fit' };
  k.setpoints = [{ name: 'STOW', value: 0 }, { name: 'SCORE', value: 100 }];
  return k;
}

function armPlantSeconds(fromDeg, toDeg) {
  const t = armTruth();
  const d = toDeg - fromDeg;
  const rest = ARM.restDeg * DEG;
  return runPlant({
    J: t.J, b: t.b, fc: t.fc, motor: t.m,
    ext: (x) => -ARM.massKg * G * ARM.com * Math.cos(x),
    x0: rest + fromDeg * DEG, lo: rest, hi: ARM.topDeg * DEG,
    control: (time, x, w, volts) => {
      const [xr, vr, ar] = profileRef(d, ARM.profile[0], ARM.profile[1], time);
      const deg = (x - rest) / DEG - fromDeg;
      const out = t.kG * Math.cos(x) + t.kS * Math.sign(vr) + t.kV * vr + t.kA * ar + 0.05 * (xr - deg) + 0.002 * (vr - w / DEG);
      return Math.max(-ARM.maxPower, Math.min(ARM.maxPower, out / volts));
    },
    done: (_t, x) => Math.abs((x - rest) / DEG - toDeg) <= ARM.tol,
  });
}

function launcherTruth() {
  const m = motorModel(LAUNCHER.motor, 1, 1);
  const ticksPerRad = LAUNCHER.counts / (2 * Math.PI);
  return { m, ticksPerRad, kS: m.gearboxFriction / m.perVolt, kV: (m.gearing / m.kv + LAUNCHER.viscous / m.perVolt) / ticksPerRad, kA: LAUNCHER.J / m.perVolt / ticksPerRad };
}

function launcherMechanism(source) {
  const t = launcherTruth();
  const k = newMechanism('flywheel');
  k.ticksPerUnit = 1;
  k.setpoints = [{ name: 'CLOSE', value: 1200 }, { name: 'FAR', value: 1800 }];
  if (source === 'characterization') k.gains = { kP: 0.01, kI: 0, kD: 0, kS: t.kS, kV: t.kV, kA: t.kA, kG: 0, gravity: 'NONE', source: 'fit' };
  else k.physics = { ...k.physics, motor: LAUNCHER.motor, motorCount: 1, gearing: 1, moiLbIn2: { value: LAUNCHER.J * LB_IN2_PER_KG_M2, source: 'estimated' } };
  return k;
}

/** The launcher at full power (a speed controller saturates far from its target) until it is inside the band. */
function launcherPlantSeconds(fromTicks, toTicks) {
  const t = launcherTruth();
  const dir = Math.sign(toTicks - fromTicks);
  return runPlant({
    J: LAUNCHER.J, b: LAUNCHER.viscous, fc: t.m.gearboxFriction, motor: t.m,
    x0: 0,
    control: () => dir,
    done: (_t, _x, w) => Math.abs(w * t.ticksPerRad - toTicks) <= GOAL_TOLERANCE.velocity.ticks,
    // the plant starts at rest; a start speed is reached first by running up to it (below)
  });
}

function turretTruth() {
  const m = motorModel(TURRET.motor, 1, TURRET.gear);
  return { m, kS: (TURRET.dry + m.gearboxFriction) / m.perVolt, kV: (m.gearing / m.kv + TURRET.viscous / m.perVolt) * DEG, kA: (TURRET.J / m.perVolt) * DEG };
}

function turretMechanism(source) {
  const t = turretTruth();
  const k = newMechanism('turret');
  k.units = 'deg';
  k.limits = { min: -180, max: 180, maxPower: TURRET.maxPower };
  if (source === 'characterization') k.gains = { kP: 0.05, kI: 0, kD: 0.004, kS: t.kS, kV: t.kV, kA: t.kA, kG: 0, gravity: 'NONE', source: 'fit' };
  else k.physics = { ...k.physics, motor: TURRET.motor, motorCount: 1, gearing: TURRET.gear, moiLbIn2: { value: TURRET.J * LB_IN2_PER_KG_M2, source: 'estimated' } };
  return k;
}

/** The turret with no profile: the fastest move the motor allows (full power, then full reverse to stop on the goal). */
function turretPlantSeconds(toDeg) {
  const t = turretTruth();
  const goal = toDeg * DEG;
  return runPlant({
    J: TURRET.J, b: TURRET.viscous, fc: TURRET.dry + t.m.gearboxFriction, motor: t.m,
    control: (_time, x, w, volts) => {
      // brake when the stopping distance at full reverse (motor torque plus back EMF plus friction) reaches the goal
      const brake = Math.abs(t.m.torque(-TURRET.maxPower * volts, w)) + TURRET.dry + t.m.gearboxFriction;
      const stop = (TURRET.J * w * w) / (2 * brake);
      return goal - x > stop ? TURRET.maxPower : -TURRET.maxPower * Math.min(1, Math.abs(w) / 0.5);
    },
    done: (_t, x) => Math.abs(x - goal) <= TURRET.tol * DEG,
  });
}

// ------------------------------------------------------------------------------------------------ project helpers

const mech = (name, kinetic) => ({ name, xIn: 0, yIn: 0, headingDeg: 0, kinetic });
const goalOf = (mechanism, goal, waitAtGoal = true) => ({ mechanismGoal: { mechanism, goal, waitAtGoal } });
const use = (command, t0, node = [0]) => ({ command, node, t0, marker: null });

// ------------------------------------------------------------------------------------------------ timing math

test('the profile time is KineticProfile.timeLeft from rest: a trapezoid, or a triangle on a short move', () => {
  near(trapezoidSeconds(20, 15, 50), 20 / 15 + 15 / 50);
  near(trapezoidSeconds(-20, 15, 50), 20 / 15 + 15 / 50);
  near(trapezoidSeconds(2, 15, 50), 2 * Math.sqrt(2 / 50));
  assert.equal(trapezoidSeconds(0, 15, 50), 0);
  assert.equal(trapezoidSeconds(5, 0, 50), Infinity);
  // until the reference is inside the tolerance: the end of the braking is left out
  near(profileSecondsToTolerance(20, 15, 50, 0.5), 20 / 15 + 15 / 50 - Math.sqrt(2 * 0.5 / 50));
  near(profileSecondsToTolerance(2, 15, 50, 0.5), 2 * Math.sqrt(2 / 50) - Math.sqrt(2 * 0.5 / 50));
  assert.equal(profileSecondsToTolerance(0.4, 15, 50, 0.5), 0);
  // a tolerance wider than the braking distance: the reference is inside it while still cruising
  near(profileSecondsToTolerance(20, 15, 50, 4), 20 / 15 + 15 / 50 - 15 / 50 - (4 - 2.25) / 15);
});

/** The fastest first-order move, stepped: full power until the full-reverse stop lands on the goal. */
function steppedMove(d, vmax, tau) {
  const h = 1e-5;
  let x = 0;
  let v = 0;
  let t = 0;
  let braking = false;
  for (;;) {
    // the stop from v at full reverse: τ·v − vmax·τ·ln((vmax + v)/vmax)
    if (!braking && x + tau * v - vmax * tau * Math.log((vmax + v) / vmax) >= d) braking = true;
    const a = ((braking ? -vmax : vmax) - v) / tau;
    if (braking && v + a * h <= 0) return t + v / -a;
    v += a * h;
    x += v * h;
    t += h;
  }
}

test('the first-order move is full power out and full reverse back, and a speed change ends at the band', () => {
  near(firstOrderMoveSeconds(10, 5, 0), 2);
  for (const [d, vmax, tau] of [[10, 5, 0.2], [1, 5, 0.2], [90, 600, 0.05]]) near(firstOrderMoveSeconds(d, vmax, tau), steppedMove(d, vmax, tau), 2e-3);
  // short moves are constant-acceleration bang-bang (a = vmax/τ), long ones cruise near vmax
  near(firstOrderMoveSeconds(1e-6, 5, 0.2), 2 * Math.sqrt(1e-6 / (5 / 0.2)), 1e-6);
  near(firstOrderMoveSeconds(1000, 5, 0.2), 1000 / 5 + 0.2 * 2 * Math.log(2), 1e-9);
  assert.equal(firstOrderMoveSeconds(10, 0, 0.2), Infinity);
  near(speedChangeSeconds(0, 1000, 2000, 0.1, 50), 0.1 * Math.log(2000 / (2000 - 950)));
  near(speedChangeSeconds(1000, 0, 2000, 0.1, 50), 0.1 * Math.log(3000 / 2050));
  assert.equal(speedChangeSeconds(990, 1000, 2000, 0.1, 50), 0, 'already inside the band');
  assert.equal(speedChangeSeconds(0, 2100, 2000, 0.1, 50), null, 'past the top speed');
  assert.equal(speedChangeSeconds(0, 1000, 2000, null, 50), null, 'no time constant');
});

// ------------------------------------------------------------------------------------------------ estimates vs the plant

test('lift: the profile estimate is within 15% of the plant, from characterization and from catalog', () => {
  const plant = liftPlantSeconds(0, 20);
  assert.ok(Number.isFinite(plant), 'the plant reaches the goal');
  for (const source of ['characterization', 'catalog']) {
    const k = liftMechanism(source);
    const e = estimateGoal(k, { motion: 'position', value: 20, text: '20 in' }, 0, CATALOG);
    assert.equal(e.provenance, source);
    assert.equal(e.label, PROVENANCE_LABEL[source]);
    near(e.seconds, profileSecondsToTolerance(20, ...LIFT.profile, LIFT.tol), 1e-9); // the profile is inside what the lift can do
    within(e.seconds, plant, 0.15, `lift 0 to 20 in (${source})`);
  }
  // a downward move with the same profile
  within(estimateGoal(liftMechanism('characterization'), { motion: 'position', value: 4, text: '4 in' }, 20, CATALOG).seconds, liftPlantSeconds(20, 4), 0.15, 'lift 20 to 4 in');
});

test('arm: the profile estimate is within 15% of the plant (cosine gravity)', () => {
  const k = armMechanism();
  for (const [from, to] of [[0, 90], [90, 20], [10, 50]]) {
    const e = estimateGoal(k, { motion: 'position', value: to, text: `${to} deg` }, from, CATALOG);
    assert.equal(e.provenance, 'characterization');
    within(e.seconds, armPlantSeconds(from, to), 0.15, `arm ${from} to ${to} deg`);
  }
});

test('flywheel: the first-order estimate to the speed band is within 15% of the plant, from both sources', () => {
  for (const source of ['characterization', 'catalog']) {
    const k = launcherMechanism(source);
    for (const target of [1200, 1800, 2400]) {
      const e = estimateGoal(k, { motion: 'velocity', value: target, text: `${target} ticks/s` }, 0, CATALOG);
      assert.equal(e.provenance, source, `${source} ${target}`);
      within(e.seconds, launcherPlantSeconds(0, target), 0.15, `launcher 0 to ${target} ticks/s (${source})`);
    }
  }
});

test('turret with no profile: the full-power estimate is within 15% of the fastest plant move', () => {
  for (const source of ['characterization', 'catalog']) {
    const k = turretMechanism(source);
    for (const to of [90, 170]) {
      const e = estimateGoal(k, { motion: 'position', value: to, text: `${to} deg` }, 0, CATALOG);
      assert.equal(e.provenance, source);
      within(e.seconds, turretPlantSeconds(to), 0.15, `turret 0 to ${to} deg (${source})`);
    }
  }
});

test('the two models agree on the top speed they read from the same truth', () => {
  const c = characterizationModel(launcherMechanism('characterization'));
  const k = catalogModel(launcherMechanism('catalog'), CATALOG);
  assert.ok(Math.abs(c.vmax - k.vmax) / k.vmax < 0.05, `${c.vmax} vs ${k.vmax}`);
  assert.ok(Math.abs(c.tau - k.tau) / k.tau < 0.05, `${c.tau} vs ${k.tau}`);
  // the catalog top speed is the free speed at ESTIMATE_VOLTS (the 6000 RPM motor, 28 counts per turn)
  near(k.vmax, (6000 / 60) * 28 * (ESTIMATE_VOLTS / 12), 1e-6);
});

// ------------------------------------------------------------------------------------------------ provenance

test('provenance: characterization first, then catalog, then a saved profile alone, else no estimate', () => {
  const target = { motion: 'position', value: 20, text: '20 in' };
  assert.equal(estimateGoal(liftMechanism('characterization'), target, 0, CATALOG).label, 'estimate from characterization');
  assert.equal(estimateGoal(liftMechanism('catalog'), target, 0, CATALOG).label, 'estimate from catalog');
  const alone = liftMechanism('none');
  const e = estimateGoal(alone, target, 0, CATALOG);
  assert.equal(e.label, 'estimate from the motion profile');
  near(e.seconds, profileSecondsToTolerance(20, ...LIFT.profile, LIFT.tol));
  alone.profile = null;
  assert.equal(estimateGoal(alone, target, 0, CATALOG), null);
  // the catalog without its table reads nothing
  assert.equal(catalogModel(liftMechanism('catalog'), null), null);
  // a typed motor gives the top speed but no time constant (no torque)
  const typed = launcherMechanism('catalog');
  typed.physics = { ...typed.physics, motor: null, motorOther: { freeRpm: 6000, encoderCountsPerRev: 28, source: 'typed' } };
  const m = catalogModel(typed, CATALOG);
  assert.equal(m.tau, null);
  assert.equal(estimateGoal(typed, { motion: 'velocity', value: 1000, text: '' }, 0, CATALOG), null);
});

test('a profile faster than the mechanism takes as long as the mechanism needs', () => {
  const k = liftMechanism('characterization');
  k.profile = { maxVelocity: 500, maxAcceleration: 5000 };
  const m = characterizationModel(k);
  const e = estimateGoal(k, { motion: 'position', value: 20, text: '' }, 0, CATALOG);
  near(e.seconds, firstOrderMoveSeconds(20, m.vmax, m.tau));
  assert.ok(e.seconds > trapezoidSeconds(20, 500, 5000));
});

// ------------------------------------------------------------------------------------------------ validation

test('validation: the mechanism, its setup, the kind, the preset, and the units', () => {
  const mechs = [mech('Lift', liftMechanism('characterization')), mech('Shooter', launcherMechanism('characterization')), mech('Bare', undefined)];
  const one = (goal) => checkGoal({ mechanism: goal.m, goal: goal.g, waitAtGoal: true }, mechs, 'cmd').problems;
  assert.deepEqual(one({ m: 'Lift', g: { kind: 'preset', preset: 'HIGH' } }), []);
  assert.deepEqual(one({ m: 'Lift', g: { kind: 'position', value: 12, units: 'in' } }), []);
  assert.deepEqual(one({ m: 'Lift', g: { kind: 'position', value: 1200, units: 'ticks' } }), [], '1200 ticks is 12 in');
  assert.deepEqual(one({ m: 'Shooter', g: { kind: 'velocity', value: 1500, units: 'ticks/s' } }), []);

  const missing = one({ m: 'Elevator', g: { kind: 'preset', preset: 'HIGH' } });
  assert.deepEqual(missing.map((p) => [p.kind, p.level]), [['mechanism', 'error']]);
  assert.match(missing[0].message, /“cmd” has a goal for “Elevator”, which is not one of the robot's mechanisms/);
  const bare = one({ m: 'Bare', g: { kind: 'preset', preset: 'HIGH' } });
  assert.deepEqual(bare.map((p) => [p.kind, p.level]), [['setup', 'warning']]);
  assert.match(bare[0].message, /not set up on the Mechanisms page yet/);

  const preset = one({ m: 'Lift', g: { kind: 'preset', preset: 'TOP' } });
  assert.deepEqual(preset.map((p) => p.kind), ['preset']);
  assert.match(preset[0].message, /“Lift” has no preset named “TOP” \(its presets are DOWN, LOW, and HIGH\)/);
  assert.match(one({ m: 'Lift', g: { kind: 'velocity', value: 5 } })[0].message, /“Lift” holds positions \(lift\), so “cmd” cannot give it a speed goal/);
  assert.match(one({ m: 'Shooter', g: { kind: 'position', value: 5 } })[0].message, /“Shooter” holds speeds \(flywheel\), so “cmd” cannot give it a position goal/);
  const units = one({ m: 'Lift', g: { kind: 'position', value: 5, units: 'cm' } });
  assert.deepEqual(units.map((p) => p.kind), ['units']);
  assert.match(units[0].message, /is in “cm”, which “Lift” cannot read: use “in” or “ticks”$/);
});

test('unreachable: outside the soft limits, outside the servo range, or past the top speed', () => {
  const servo = { ...newMechanism('servo'), servo: 'wrist', servoRange: { min: 0.1, max: 0.9 }, setpoints: [{ name: 'OPEN', value: 0.8 }] };
  const mechs = [mech('Lift', liftMechanism('characterization')), mech('Shooter', launcherMechanism('characterization')), mech('Wrist', servo)];
  const run = (command, mechanism, goal) =>
    goalRuns({ namedCommands: { [command]: goalOf(mechanism, goal) }, mechanisms: mechs, uses: [use(command, 0)], autoS: 30, catalog: CATALOG })[0];

  const high = run('up', 'Lift', { kind: 'position', value: 30 });
  assert.ok(high.unreachable);
  assert.match(high.problems[0].message, /“Lift” cannot reach 30 in: its soft limits are 0 to 26 in/);
  assert.equal(high.estimate, null);
  assert.ok(run('down', 'Lift', { kind: 'position', value: -1 }).unreachable);

  const fast = run('spin', 'Shooter', { kind: 'velocity', value: 5000 });
  assert.ok(fast.unreachable);
  assert.deepEqual(fast.problems.map((p) => p.kind), ['speed']);
  assert.match(fast.problems[0].message, /“Shooter” cannot reach 5,000 ticks\/s: its top speed is about \d,\d\d0 ticks\/s \(estimate from characterization\)/);

  const wrist = run('open', 'Wrist', { kind: 'position', value: 0.95 });
  assert.ok(wrist.unreachable);
  assert.match(wrist.problems[0].message, /“Wrist” cannot reach 0\.95: its servo range is 0\.1 to 0\.9/);
  const ok = run('open', 'Wrist', { kind: 'preset', preset: 'OPEN' });
  assert.equal(ok.unreachable, false);
  assert.equal(ok.estimate, null, 'servos have no estimate');
});

test('unreachable: an estimate longer than the AUTO time left (the AUTO length is an input, never a literal)', () => {
  const named = { scoreHigh: goalOf('Lift', { kind: 'preset', preset: 'HIGH' }) };
  const mechanisms = [mech('Lift', liftMechanism('characterization'))];
  const t = profileSecondsToTolerance(20, ...LIFT.profile, LIFT.tol);
  const at = (t0, autoS) => goalRuns({ namedCommands: named, mechanisms, uses: [use('scoreHigh', t0)], autoS, catalog: CATALOG })[0];
  assert.equal(at(10, 30).late, false);
  const late = at(29, 30);
  assert.ok(late.late && late.unreachable);
  near(late.leftS, 1);
  assert.equal(at(29, 40).late, false, 'a longer AUTO leaves time');
  assert.equal(at(29, 0).late, false, 'no AUTO length: no time check');
  assert.ok(t > 1);
});

test('numbers: exact values keep two decimals, approximate ones three significant figures, seconds one decimal', () => {
  assert.equal(goalNumber(1800), '1,800');
  assert.equal(goalNumber(27.256), '27.26');
  assert.equal(aboutNumber(2952.38), '2,950');
  assert.equal(aboutNumber(26.13), '26.1');
  assert.equal(goalSeconds(39.06), '39.1 s');
  assert.equal(goalSeconds(0.456), '0.46 s');
});

test('each goal starts where the previous goal of the same mechanism left it', () => {
  const named = { low: goalOf('Lift', { kind: 'preset', preset: 'LOW' }), high: goalOf('Lift', { kind: 'preset', preset: 'HIGH' }) };
  const runs = goalRuns({ namedCommands: named, mechanisms: [mech('Lift', liftMechanism('characterization'))], uses: [use('low', 0), use('high', 3, [1])], autoS: 30, catalog: CATALOG });
  assert.deepEqual(runs.map((r) => r.from), [0, 8]);
  near(runs[1].estimate.seconds, profileSecondsToTolerance(12, ...LIFT.profile, LIFT.tol));
});

// ------------------------------------------------------------------------------------------------ the Issues rows

test('goal rows: the "command" group, "goal:" ids, the step focus, problems once per command, and a time row per run', () => {
  const named = {
    scoreHigh: goalOf('Lift', { kind: 'preset', preset: 'HIGH' }),
    reach: goalOf('Lift', { kind: 'position', value: 40 }),
    spin: goalOf('Shooter', { kind: 'velocity', value: 1800 }),
    plain: { previewSeconds: 1 },
  };
  const mechanisms = [mech('Lift', liftMechanism('characterization')), mech('Shooter', launcherMechanism('catalog'))];
  const uses = [use('spin', 0, [0]), use('reach', 1, [1]), use('reach', 2, [2]), use('plain', 3, [3]), use('scoreHigh', 29.5, [4, 1])];
  const rows = goalRows({ namedCommands: named, mechanisms, uses, autoS: 30, catalog: CATALOG });
  assert.deepEqual(rows.map((r) => r.id), ['goal:1:limits:0', 'goal:3:time']);
  for (const r of rows) {
    assert.equal(r.group, 'command');
    assert.match(r.id, /^goal:/);
  }
  assert.equal(rows[0].level, 'error');
  assert.deepEqual(rows[0].focus, { timeS: 1, select: { kind: 'command', node: [1] } });
  assert.equal(rows[0].where, 'Step 2 · “reach” at 1 s');
  assert.equal(rows[1].level, 'warning');
  assert.deepEqual(rows[1].focus, { timeS: 29.5, select: { kind: 'command', node: [4, 1] } });
  assert.match(rows[1].message, /^“Lift” cannot reach HIGH \(20 in\) before AUTO ends: it takes about 1\.5 s \(estimate from characterization\), and 0\.5 s of AUTO is left$/);
  // a run that starts after AUTO ends
  const after = goalRows({ namedCommands: named, mechanisms, uses: [use('scoreHigh', 31)], autoS: 30, catalog: CATALOG });
  assert.match(after[0].message, /and it starts after AUTO ends$/);
  // no goals, no rows
  assert.deepEqual(goalRows({ namedCommands: { plain: { previewSeconds: 1 } }, mechanisms, uses, autoS: 30 }), []);
  assert.deepEqual(goalRows({ namedCommands: undefined, mechanisms, uses, autoS: 30 }), []);
});

test('goal uses: named steps and the event markers that run a command (their own name, or the named steps of their tree), in time order', () => {
  const project = defaultProject();
  const path = newPath('Out', project);
  path.eventMarkers = [
    { name: 'spin', t: 0.5, endT: null, command: null },
    { name: 'tree', t: 0.2, endT: null, command: { type: 'named', name: 'scoreHigh' } },
  ];
  const traj = generateTrajectory(path, project);
  const auto = newAuto('Goals');
  auto.command = { type: 'sequential', children: [{ type: 'path', path: 'Out' }, { type: 'named', name: 'scoreHigh' }, { type: 'wait', seconds: 1 }] };
  const tl = buildTimeline(auto, (n) => (n === 'Out' ? traj : null), project);
  const uses = goalUses(tl);
  assert.deepEqual(uses.map((u) => [u.command, u.marker, u.node]), [['scoreHigh', 'tree', [0]], ['spin', 'spin', [0]], ['scoreHigh', null, [1]]]);
  near(uses[0].t0, timeAtT(traj, 0.2));
  near(uses[1].t0, timeAtT(traj, 0.5));
  near(uses[2].t0, traj.totalTimeS);
  // the marker row says which marker of the step runs the command
  const named = { spin: goalOf('Shooter', { kind: 'velocity', value: 9000 }) };
  const rows = goalRows({ namedCommands: named, mechanisms: [mech('Shooter', launcherMechanism('catalog'))], uses, autoS: 30, catalog: CATALOG });
  assert.equal(rows.length, 1);
  assert.match(rows[0].where, /^Step 1 · marker “spin” at [\d.]+ s$/);
  assert.deepEqual(rows[0].focus.select, { kind: 'command', node: [0] });
  // a goal on a named step inside a marker's tree is checked too, and its row names both the marker and the command
  const tree = goalRows({ namedCommands: { scoreHigh: goalOf('Lift', { kind: 'preset', preset: 'TOP' }) }, mechanisms: [mech('Lift', liftMechanism('characterization'))], uses, autoS: 30, catalog: CATALOG });
  assert.deepEqual(tree.map((r) => r.id), ['goal:0:preset:0']);
  assert.match(tree[0].where, /^Step 1 · marker “tree” runs “scoreHigh” at [\d.]+ s$/);
});

test('the tolerances are the ones the generated mechanism code uses (codegen.ts)', () => {
  const src = readFileSync(new URL('../../src/mechanisms/codegen.ts', import.meta.url), 'utf8');
  const read = (name) => {
    const m = src.match(new RegExp(`const ${name}[^=]*=\\s*(\\{[^}]*\\})`));
    assert.ok(m, `${name} not found in codegen.ts`);
    return Function(`return (${m[1]});`)();
  };
  assert.deepEqual(GOAL_TOLERANCE.position, read('POSITION_TOLERANCE'));
  assert.deepEqual(GOAL_TOLERANCE.velocity, read('VELOCITY_TOLERANCE'));
});

test('goals.ts uses LF line endings and no hard-coded AUTO length', () => {
  const src = readFileSync(new URL('../../src/mechanisms/goals.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\r\n/);
  assert.doesNotMatch(src, /\b30 s\b|\bAUTO_S\b|autoSec \?\? 30/);
});
