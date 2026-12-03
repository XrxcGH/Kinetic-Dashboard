// Unit tests for src/tuning/drive/lynx.ts (REV hub 16-bit velocity overflow repair, DRIVE-TUNING-SPEC §3.5 RAMP_FORWARD).
// Synthetic wrapped data only (no road-runner-ftc test files). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LYNX_REPAIR_STEP,
  encoderVelocity,
  inverseOverflow,
  lynxReportedVelocity,
  positionEstimate,
  quantizeLynxVelocity,
  repairLynxVelocities,
} from '../../src/tuning/drive/lynx.ts';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('reported velocity is quantized to 20 counts/s and wrapped into signed 16 bits', () => {
  assert.equal(quantizeLynxVelocity(1009), 1000);
  assert.equal(quantizeLynxVelocity(1011), 1020);
  assert.equal(lynxReportedVelocity(1000), 1000);
  assert.equal(lynxReportedVelocity(-1000), -1000);
  assert.equal(lynxReportedVelocity(40000), 40000 - 65536);
  assert.equal(lynxReportedVelocity(70000), 70000 - 65536);
  assert.equal(lynxReportedVelocity(-40000), -40000 + 65536);
  for (const v of [0, 20, 32760, -32760, 99980, -120000]) {
    const r = lynxReportedVelocity(v);
    assert.ok(r >= -32768 && r < 32768, `${v} → ${r} in int16`);
  }
});

test('inverseOverflow recovers every multiple of 20 within ±2.5 wraps of a rough estimate', () => {
  const r = rng(7);
  for (let v = -300000; v <= 300000; v += 20 * 97) {
    const reported = lynxReportedVelocity(v);
    const estimate = v + (r() - 0.5) * 0.9 * LYNX_REPAIR_STEP; // within ±147 456 of the truth
    assert.equal(inverseOverflow(reported, estimate), v, `v ${v}`);
  }
});

test('signed and unsigned 16-bit reports repair to the same value', () => {
  const v = 45000;
  const signed = lynxReportedVelocity(v);
  const unsigned = signed & 0xffff;
  assert.equal(inverseOverflow(signed, 44000), v);
  assert.equal(inverseOverflow(unsigned, 44000), v);
});

test('non-finite inputs give NaN, never a number', () => {
  assert.ok(Number.isNaN(inverseOverflow(NaN, 0)));
  assert.ok(Number.isNaN(inverseOverflow(100, NaN)));
});

/** A wheel speeding up to `top` counts/s, sampled with jittered 5 to 30 ms loops; position integrated exactly. */
function wheelRun({ top, dur = 3, seed = 3 }) {
  const r = rng(seed);
  const t = [];
  const pos = [];
  const vel = [];
  const v = (x) => top * (x / dur) ** 2; // a smooth, fast ramp past several wraps
  const p = (x) => (top * x ** 3) / (3 * dur * dur);
  for (let x = 0; x <= dur; x += 0.005 + 0.025 * r()) {
    t.push(x);
    pos.push(Math.round(p(x)));
    vel.push(v(x));
  }
  return { t, pos, vel };
}

test('repairLynxVelocities undoes the wrap on a synthetic ramp past 3 wraps', () => {
  const { t, pos, vel } = wheelRun({ top: 230000 });
  const reported = vel.map(lynxReportedVelocity);
  assert.ok(reported.some((x, i) => Math.abs(x - vel[i]) > 60000), 'the synthetic data really wraps');
  const fixed = repairLynxVelocities(t, pos, reported);
  for (let i = 0; i < t.length; i++) assert.equal(fixed[i], quantizeLynxVelocity(vel[i]), `sample ${i}`);
});

test('positionEstimate is central inside and one-sided at the ends', () => {
  const t = [0, 0.01, 0.03, 0.04];
  const pos = [0, 10, 30, 40];
  const est = positionEstimate(t, pos);
  for (const e of est) assert.ok(Math.abs(e - 1000) < 1e-9, `estimate ${e}`);
  assert.throws(() => positionEstimate([0, 1], [0]), RangeError);
});

test('encoderVelocity picks the repair, the device value, or the position derivative', () => {
  const { t, pos, vel } = wheelRun({ top: 100000, seed: 9 });
  const reported = vel.map(lynxReportedVelocity);
  const hub = encoderVelocity(t, { pos, vel: reported, lynx: true });
  assert.equal(hub.source, 'lynx-repaired');
  assert.equal(hub.vel[hub.vel.length - 1], quantizeLynxVelocity(vel[vel.length - 1]));

  const device = encoderVelocity(t, { pos, vel });
  assert.equal(device.source, 'device');
  assert.deepEqual(device.vel, vel);

  const derived = encoderVelocity(t, { pos });
  assert.equal(derived.source, 'position');
  const mid = Math.floor(t.length / 2);
  assert.ok(Math.abs(derived.vel[mid] - vel[mid]) / vel[mid] < 0.02, 'position derivative near the truth');

  // Pinpoint-style velocities are never "repaired": a value past int16 is kept as is.
  const pinpoint = encoderVelocity(t, { pos, vel, lynx: false });
  assert.equal(pinpoint.vel[pinpoint.vel.length - 1], vel[vel.length - 1]);
  assert.throws(() => encoderVelocity(t, { pos: pos.slice(1) }), RangeError);
});
