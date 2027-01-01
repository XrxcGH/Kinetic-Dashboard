// Suggested gains from kV and kA, checked against WPILib's LinearQuadraticRegulatorTest numbers and against a second way
// of solving the Riccati equation (plain value iteration), with the closed loop simulated.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { positionGains, velocityGains } from '../src/tuning/lqr.ts';

const close = (got, want, tol) => assert.ok(Math.abs(got - want) <= tol, `${got} is not ${want} within ${tol}`);

// Two VEX 775pro motors, as WPILib's DCMotor models them.
const R = 12 / 268;
const KV_MOTOR = (18730 * Math.PI) / 30 / (12 - R * 1.4);
const KT = 1.42 / 268;

test('WPILib elevator: mass 5 kg, drum radius 0.0181864 m, ungeared', () => {
  const r = 0.0181864;
  const got = positionGains({ kV: 1 / (r * KV_MOTOR), kA: (R * r * 5) / KT, maxError: 0.02, maxVelocityError: 0.4, maxVolts: 12, periodS: 0.00505 });
  close(got.kP, 522.15314269, 0.1);
  close(got.kD, 38.20138596, 0.1);
});

test('WPILib single-jointed arm: 4 kg, 0.4 m, geared 100 to 1', () => {
  const J = (4 * 0.4 * 0.4) / 3;
  const got = positionGains({ kV: 100 / KV_MOTOR, kA: (R * J) / (100 * KT), maxError: 0.01745, maxVelocityError: 0.08726, maxVolts: 12, periodS: 0.00505 });
  close(got.kP, 19.16, 0.1);
  close(got.kD, 3.32, 0.1);
});

/** The discrete plant by fine numerical integration, independent of the closed form in the module. */
function step(kV, kA, x, v, volts, T) {
  const n = 4000;
  const h = T / n;
  for (let i = 0; i < n; i++) {
    const mid = v + (h / 2) * ((volts - kV * v) / kA);
    x += h * mid;
    v += h * ((volts - kV * mid) / kA);
  }
  return [x, v];
}

/** K by iterating P = Q + A'PA - A'PB (R + B'PB)^-1 B'PA until it settles (R = 1). */
function iterate(A, B, q) {
  const n = B.length;
  const idx = [...Array(n).keys()];
  let P = idx.map((i) => idx.map((j) => (i === j ? q[i] : 0)));
  let K;
  for (let it = 0; it < 20000; it++) {
    const PA = idx.map((i) => idx.map((j) => idx.reduce((s, k) => s + P[i][k] * A[k][j], 0)));
    const PB = idx.map((i) => idx.reduce((s, k) => s + P[i][k] * B[k], 0));
    const den = 1 + idx.reduce((s, k) => s + B[k] * PB[k], 0);
    const BPA = idx.map((j) => idx.reduce((s, k) => s + B[k] * PA[k][j], 0));
    K = BPA.map((v) => v / den);
    P = idx.map((i) => idx.map((j) => (i === j ? q[i] : 0) + idx.reduce((s, k) => s + A[k][i] * PA[k][j], 0) - BPA[i] * K[j]));
  }
  return K;
}

test('speed loop matches value iteration, and the loop settles', () => {
  const p = { kV: 0.02, kA: 0.004, maxError: 5, maxVolts: 6, periodS: 0.02 };
  const a = step(p.kV, p.kA, 0, 1, 0, p.periodS)[1];
  const b = step(p.kV, p.kA, 0, 0, 1, p.periodS)[1];
  const got = velocityGains(p);
  close(got.kP, iterate([[a]], [b], [(6 / 5) ** 2])[0], 1e-6 * got.kP);
  let v = 100;
  for (let i = 0; i < 100; i++) v = step(p.kV, p.kA, 0, v, -got.kP * v, p.periodS)[1];
  close(v, 0, 1e-6);
});

test('position loop matches value iteration, and the loop settles', () => {
  const p = { kV: 0.3, kA: 0.04, maxError: 0.5, maxVelocityError: 5, maxVolts: 4, periodS: 0.02 };
  const fromX = step(p.kV, p.kA, 1, 0, 0, p.periodS);
  const fromV = step(p.kV, p.kA, 0, 1, 0, p.periodS);
  const fromU = step(p.kV, p.kA, 0, 0, 1, p.periodS);
  const K = iterate([[fromX[0], fromV[0]], [fromX[1], fromV[1]]], fromU, [(4 / 0.5) ** 2, (4 / 5) ** 2]);
  const got = positionGains(p);
  close(got.kP, K[0], 1e-5 * K[0]);
  close(got.kD, K[1], 1e-5 * K[1]);
  let [x, v] = [10, 0];
  for (let i = 0; i < 500; i++) [x, v] = step(p.kV, p.kA, x, v, -got.kP * x - got.kD * v, p.periodS);
  close(x, 0, 1e-6);
});

test('a delay of one period multiplies K by the closed loop once, softens the gains, and stays stable', () => {
  const p = { kV: 0.3, kA: 0.04, maxError: 0.5, maxVelocityError: 5, maxVolts: 4, periodS: 0.02 };
  const now = positionGains(p);
  const late = positionGains({ ...p, delayS: p.periodS });
  const ax = step(p.kV, p.kA, 1, 0, -now.kP, p.periodS);
  const av = step(p.kV, p.kA, 0, 1, -now.kD, p.periodS);
  close(late.kP, now.kP * ax[0] + now.kD * ax[1], 1e-6);
  close(late.kD, now.kP * av[0] + now.kD * av[1], 1e-6);
  assert.ok(late.kP < now.kP);
  let [x, v, px, pv] = [10, 0, 10, 0];
  for (let i = 0; i < 500; i++) {
    const volts = -late.kP * px - late.kD * pv;
    [px, pv] = [x, v];
    [x, v] = step(p.kV, p.kA, x, v, volts, p.periodS);
  }
  close(x, 0, 1e-6);
  // A half-period delay lands between none and one.
  const half = positionGains({ ...p, delayS: p.periodS / 2 });
  assert.ok(half.kP < now.kP && half.kP > late.kP);
  assert.ok(velocityGains({ ...p, delayS: 0.02 }).kP < velocityGains(p).kP);
});

test('values that are not finite or not above zero are refused with a reason', () => {
  const good = { kV: 0.3, kA: 0.04, maxError: 0.5, maxVelocityError: 5, maxVolts: 4, periodS: 0.02 };
  for (const key of Object.keys(good)) {
    for (const bad of [0, -1, NaN, Infinity, undefined]) {
      const got = positionGains({ ...good, [key]: bad });
      assert.equal(got.ok, false, `${key} ${bad}`);
      assert.match(got.reason, /must be a number above zero\.$/);
    }
  }
  assert.equal(velocityGains({ ...good, kA: 0 }).reason, 'kA must be a number above zero.');
  for (const delayS of [-0.01, NaN, Infinity]) assert.equal(velocityGains({ ...good, delayS }).ok, false);
  assert.match(positionGains({ ...good, delayS: 5 }).reason, /delay is too long|too far apart/);
});
