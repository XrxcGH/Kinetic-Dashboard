// Unit tests for src/tuning/drive/units.ts (DRIVE-TUNING-SPEC §3.13 units and conversions). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  KG_PER_LB,
  NOMINAL_VOLTS,
  degToRad,
  inToMm,
  inchesToTicks,
  kgToLb,
  lbToKg,
  mmToIn,
  pedroCoastKvToPower,
  powerKaToRr,
  powerKsToRr,
  powerKvToRr,
  powerToVolts,
  radToDeg,
  rr05LateralMultiplier,
  rrKaToPower,
  rrKsToPower,
  rrKvToPower,
  ticksToInches,
  trackWidthInches,
  voltsToPower,
  wrapAngle,
} from '../../src/tuning/drive/units.ts';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}, got ${a} (tol ${tol})`);

test('RR feedforward → Kinetic power units at nominal 12 V and at a measured voltage', () => {
  assert.equal(NOMINAL_VOLTS, 12);
  const inPerTick = 0.002;
  // kV 0.00048 V per tick/s = 0.24 V per in/s = 0.02 power per in/s at 12 V.
  close(rrKvToPower(0.00048, inPerTick), 0.02, 1e-15);
  close(rrKaToPower(0.00012, inPerTick), 0.005, 1e-15);
  close(rrKsToPower(1.2), 0.1, 1e-15);
  close(rrKsToPower(1.25, 12.5), 0.1, 1e-15);
  close(rrKvToPower(0.00048, inPerTick, 13), 0.24 / 13, 1e-15);
});

test('round trips between RR and power units', () => {
  const inPerTick = 0.0019;
  for (const v of [11.2, 12, 13.1]) {
    close(powerKvToRr(rrKvToPower(0.0005, inPerTick, v), inPerTick, v), 0.0005, 1e-15);
    close(powerKaToRr(rrKaToPower(0.0001, inPerTick, v), inPerTick, v), 0.0001, 1e-15);
    close(powerKsToRr(rrKsToPower(0.9, v), v), 0.9, 1e-15);
    close(powerToVolts(voltsToPower(0.3, v), v), 0.3, 1e-15);
  }
});

test('invalid inputs give NaN, never a number to write', () => {
  assert.ok(Number.isNaN(rrKvToPower(0.0005, 0)));
  assert.ok(Number.isNaN(rrKvToPower(0.0005, NaN)));
  assert.ok(Number.isNaN(rrKaToPower(0.0001, 0.002, 0)));
  assert.ok(Number.isNaN(rrKsToPower(1, -12)));
  assert.ok(Number.isNaN(inchesToTicks(10, 0)));
  assert.ok(Number.isNaN(pedroCoastKvToPower(Infinity)));
  assert.ok(Number.isNaN(rr05LateralMultiplier(0.002, 0)));
});

test('Pedro 3 coast kV is already in power units', () => {
  assert.equal(pedroCoastKvToPower(0.0142), 0.0142);
});

test('ticks and inches, track width in inches, RR 0.5 lateral multiplier', () => {
  close(ticksToInches(24000, 0.002), 48, 1e-12);
  close(inchesToTicks(48, 0.002), 24000, 1e-9);
  close(trackWidthInches(7000, 0.002), 14, 1e-12);
  close(rr05LateralMultiplier(0.002, 0.0016), 1.25, 1e-12);
});

test('mass, length, and angle conversions', () => {
  assert.equal(KG_PER_LB, 0.45359237);
  close(lbToKg(30), 13.6077711, 1e-9);
  close(kgToLb(lbToKg(42.5)), 42.5, 1e-12);
  assert.equal(inToMm(1), 25.4);
  close(mmToIn(50.8), 2, 1e-12);
  close(degToRad(180), Math.PI, 1e-15);
  close(radToDeg(Math.PI / 2), 90, 1e-12);
  close(wrapAngle(3 * Math.PI / 2), -Math.PI / 2, 1e-12);
  close(wrapAngle(-Math.PI), Math.PI, 1e-12);
  close(wrapAngle(Math.PI), Math.PI, 1e-12);
  close(wrapAngle(7 * Math.PI), Math.PI, 1e-9);
  assert.ok(Number.isNaN(wrapAngle(NaN)));
});
