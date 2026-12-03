// Unit tests for src/tuning/drive/rrFits.ts (Road Runner 1.0 ramp fits, DRIVE-TUNING-SPEC §3.5 and §3.6), on synthetic
// ramps with known kS, kV, lateralInPerTick, track width, and wheel positions. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  angularRampDeadWheels,
  angularRampDriveEncoders,
  appliedVoltage,
  checkSpinAxis,
  deadWheelTrackFactor,
  driveEncoderTrackFactor,
  feedforwardKaFit,
  forwardRampFit,
  lateralAppliedVoltage,
  lateralRampFit,
  rrTrim,
  rrTrimRange,
  rrWheelPositionFields,
} from '../../src/tuning/drive/rrFits.ts';
import { lynxReportedVelocity } from '../../src/tuning/drive/lynx.ts';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}, got ${a} (tol ${tol})`);
const rel = (a, b, frac, msg) => close(a, b, Math.abs(b) * frac, msg);

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * A quasistatic ramp: power = min(rate·t, max), battery `volts` with a small sag, speed (ticks/s) = max(0, (V − kS) / kV)
 * with V = power × battery voltage. Positions are integrated with the trapezoid rule on jittered 8 to 25 ms loops.
 */
function ramp({ kS, kV, rate = 0.1, max = 0.9, dur = 9, seed = 1, noise = 0 }) {
  const r = rng(seed);
  const t = [];
  const volts = [];
  const power = [];
  const speed = [];
  for (let x = 0; x <= dur; x += 0.008 + 0.017 * r()) {
    const p = Math.min(rate * x, max);
    const vb = 12.6 - 0.4 * p;
    t.push(x);
    volts.push(vb);
    power.push(p);
    speed.push(Math.max(0, (p * vb - kS) / kV) * (1 + noise * (r() - 0.5)));
  }
  return { t, volts, power, speed };
}

function integrate(t, v, scale = 1) {
  const pos = [0];
  for (let i = 1; i < t.length; i++) pos.push(pos[i - 1] + ((v[i] + v[i - 1]) / 2) * (t[i] - t[i - 1]) * scale);
  return pos;
}

/** Points with zero commanded motion (the static-friction plateau) are excluded, as a student would box them. */
function plateauMask(res) {
  return res.x.map((x, i) => !(Math.abs(res.x[i]) > 1e-9));
}

test('RR trimming drops the first sample and the last two', () => {
  assert.deepEqual(rrTrimRange(10), [1, 8]);
  assert.deepEqual(rrTrim([0, 1, 2, 3, 4, 5]), [1, 2, 3]);
  assert.deepEqual(rrTrim([0, 1, 2]), []);
});

test('applied voltage: largest motor power, floored at 0, times the battery voltage', () => {
  assert.deepEqual(appliedVoltage([12, 10], [[0.5, -0.2], [0.3, -0.4]]), [6, 0]);
  const lat = lateralAppliedVoltage([12], { frontLeft: [-0.5], backLeft: [0.4], frontRight: [0.3], backRight: [-0.2] });
  assert.deepEqual(lat, [6]);
  assert.deepEqual(lateralAppliedVoltage([12], { frontLeft: [0.5], backLeft: [-0.4], frontRight: [-0.3], backRight: [0.2] }), [0]);
});

test('RAMP_FORWARD recovers kS and kV from two pooled dead wheels with position-derived velocity', () => {
  const kS = 0.9;
  const kV = 0.00045; // V per tick/s
  const { t, volts, power, speed } = ramp({ kS, kV });
  const pos = integrate(t, speed);
  const encs = [{ pos }, { pos: pos.map((p) => p * 1.0) }];
  const powers = [power, power, power, power];
  const first = forwardRampFit({ t, volts }, powers, encs);
  assert.equal(first.x.length, 2 * (t.length - 3), 'pooled and trimmed');
  assert.equal(first.source[0].sample, 1);
  assert.equal(first.source[first.source.length - 1].sample, t.length - 3);
  assert.deepEqual(first.velocitySources, ['position', 'position']);
  const res = forwardRampFit({ t, volts }, powers, encs, { exclude: plateauMask(first) });
  assert.ok(res.ok, res.reason ?? '');
  rel(res.kV, kV, 0.01, 'kV');
  rel(res.kS, kS, 0.03, 'kS');
  assert.ok(res.r2 > 0.999);
});

test('RAMP_FORWARD on wrapped hub velocities equals the closed-form OLS on the repaired data', () => {
  const kS = 1.1;
  const kV = 0.00009; // fast encoder: about 120 000 ticks/s at the top, so the hub's 16-bit value wraps
  const { t, volts, power, speed } = ramp({ kS, kV, seed: 4 });
  const pos = integrate(t, speed).map(Math.round);
  const vel = speed.map(lynxReportedVelocity);
  assert.ok(Math.max(...speed) > 70000, 'wraps at least once');
  const encs = [{ pos, vel, lynx: true }];
  const probe = forwardRampFit({ t, volts }, [power], encs);
  const exclude = plateauMask(probe);
  const res = forwardRampFit({ t, volts }, [power], encs, { exclude });
  assert.ok(res.ok, res.reason ?? '');
  assert.deepEqual(res.velocitySources, ['lynx-repaired']);
  // Independent closed form on the used points.
  const xs = [];
  const ys = [];
  res.x.forEach((x, i) => {
    if (!exclude[i]) {
      xs.push(x);
      ys.push(res.y[i]);
    }
  });
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0;
  let sxx = 0;
  xs.forEach((x, i) => {
    sxy += (x - mx) * (ys[i] - my);
    sxx += (x - mx) ** 2;
  });
  const slope = sxy / sxx;
  rel(res.kV, slope, 1e-9, 'closed-form slope');
  close(res.kS, my - slope * mx, 1e-6, 'closed-form intercept');
  rel(res.kV, kV, 0.01, 'kV truth');
  rel(res.kS, kS, 0.03, 'kS truth');
});

test('RAMP_FORWARD refuses a reversed encoder (kV not positive)', () => {
  const { t, volts, power, speed } = ramp({ kS: 1, kV: 0.0005, seed: 2 });
  const pos = integrate(t, speed, -1);
  const res = forwardRampFit({ t, volts }, [power], [{ pos }]);
  assert.equal(res.ok, false);
  assert.match(res.reason, /encoder directions/);
  assert.ok(Number.isNaN(res.kV) && Number.isNaN(res.kS));
});

test('RAMP_LATERAL recovers lateralInPerTick with kS and kV reused, and suggests excluding the start plateau', () => {
  const kS = 1.0;
  const kV = 0.0005;
  const inPerTick = 0.002;
  const lateralInPerTick = 0.0016;
  const { t, volts, power, speed } = ramp({ kS, kV, seed: 5 });
  // Strafe left: front left −, front right +, back left +, back right −. Perpendicular wheel ticks/s.
  const neg = power.map((p) => -p);
  const powers = { frontLeft: neg, backLeft: power, frontRight: power, backRight: neg };
  const perpVel = speed.map((s) => (s * lateralInPerTick) / inPerTick);
  const perp = { pos: integrate(t, perpVel) };
  const probe = lateralRampFit({ t, volts }, powers, [perp], { kS, kV, inPerTick });
  assert.ok(probe.suggestExclude[0], 'the first points are on the plateau');
  assert.ok(!probe.suggestExclude[probe.suggestExclude.length - 1]);
  const res = lateralRampFit({ t, volts }, powers, [perp], { kS, kV, inPerTick }, { exclude: probe.suggestExclude });
  assert.ok(res.ok, res.reason ?? '');
  rel(res.lateralInPerTick, lateralInPerTick, 0.01, 'lateralInPerTick');
  assert.deepEqual(res.warnings, []);
});

test('RAMP_LATERAL refuses without kS and kV or without a perpendicular encoder, and warns on a reversed strafe wheel', () => {
  const { t, volts, power, speed } = ramp({ kS: 1, kV: 0.0005, seed: 6 });
  const neg = power.map((p) => -p);
  const powers = { frontLeft: neg, backLeft: power, frontRight: power, backRight: neg };
  const perp = { pos: integrate(t, speed, -0.8) };
  assert.match(lateralRampFit({ t, volts }, powers, [perp], { kS: NaN, kV: 0.0005, inPerTick: 0.002 }).reason, /RAMP_FORWARD/);
  assert.match(lateralRampFit({ t, volts }, powers, [], { kS: 1, kV: 0.0005, inPerTick: 0.002 }).reason, /perpendicular/);
  assert.match(lateralRampFit({ t, volts }, powers, [perp], { kS: 1, kV: 0.0005, inPerTick: 0 }).reason, /PUSH_FORWARD/);
  const rev = lateralRampFit({ t, volts }, powers, [perp], { kS: 1, kV: 0.0005, inPerTick: 0.002 });
  assert.equal(rev.ok, false);
  assert.equal(rev.warnings.length, 1);
  assert.match(rev.warnings[0], /strafe encoder direction/);
});

for (const drive of ['mecanum', 'tank']) {
  test(`RAMP_ANGULAR on drive encoders recovers kS, kV, and trackWidthTicks (${drive})`, () => {
    const kS = 0.8;
    const kV = 0.0004;
    const trackWidthTicks = 7000;
    const { t, volts, power, speed } = ramp({ kS, kV, seed: drive === 'tank' ? 8 : 7 });
    // Wheel speed s; mecanum: (vR − vL)·0.5 = s = W·ω; tank: vR − vL = 2s = W·ω.
    const omega = speed.map((s) => (drive === 'mecanum' ? s / trackWidthTicks : (2 * s) / trackWidthTicks));
    const leftPos = integrate(t, speed, -1);
    const rightPos = integrate(t, speed);
    const neg = power.map((p) => -p);
    const inputs = {
      left: [{ power: neg, pos: leftPos }, { power: neg, pos: leftPos }],
      right: [{ power, pos: rightPos }, { power, pos: rightPos }],
      zRate: omega,
      drive,
    };
    const probe = angularRampDriveEncoders({ t, volts }, inputs);
    const res = angularRampDriveEncoders({ t, volts }, inputs, {
      exclude: plateauMask(probe.feedforward),
      trackExclude: plateauMask(probe.trackWidth),
    });
    assert.ok(res.ok, res.reason ?? '');
    rel(res.kV, kV, 0.01, 'kV');
    rel(res.kS, kS, 0.03, 'kS');
    rel(res.trackWidthTicks, trackWidthTicks, 0.01, 'track width');
    // Index-aligned: the track-width point i uses the z rate of the same raw sample.
    const k = 200;
    assert.equal(res.trackWidth.x[k], omega[res.trackWidth.source[k].sample]);
  });
}

test('RAMP_ANGULAR on drive encoders flags a reversed IMU z as a non-positive track width', () => {
  const { t, volts, power, speed } = ramp({ kS: 0.8, kV: 0.0004, seed: 11 });
  const neg = power.map((p) => -p);
  const res = angularRampDriveEncoders(
    { t, volts },
    {
      left: [{ power: neg, pos: integrate(t, speed, -1) }],
      right: [{ power, pos: integrate(t, speed) }],
      zRate: speed.map((s) => -s / 7000),
      drive: 'mecanum',
    },
  );
  assert.equal(res.ok, false);
  assert.match(res.trackWidth.reason, /IMU orientation/);
});

test('RAMP_ANGULAR on dead wheels recovers each wheel position and the track width (mecanum ×1, tank ×2)', () => {
  // RR 1.0 kinematics: a mecanum wheel turns at ω × trackWidth, a tank wheel at ω × trackWidth / 2. RR's tuning page
  // uses ×2 and ×1 on the dead-wheel side; Kinetic follows the kinematics, so both sides agree.
  assert.equal(driveEncoderTrackFactor('mecanum'), 0.5);
  assert.equal(driveEncoderTrackFactor('tank'), 1);
  assert.equal(deadWheelTrackFactor('mecanum'), 1);
  assert.equal(deadWheelTrackFactor('tank'), 2);
  const kS = 0.8;
  const kV = 0.0004;
  const trackWidthTicks = 6500;
  const par0Y = 3200;
  const par1Y = -3100;
  const perpX = -1500;
  const { t, volts, power, speed } = ramp({ kS, kV, seed: 12 });
  const omega = speed.map((s) => s / trackWidthTicks); // mecanum: (V − kS)/kV = W·ω
  const wheel = (k) => ({ pos: integrate(t, omega.map((w) => k * w)) });
  const neg = power.map((p) => -p);
  const inputs = {
    powers: [neg, neg, power, power],
    par: [wheel(par0Y), wheel(par1Y)],
    perp: [wheel(perpX)],
    zRate: omega,
    kS,
    kV,
    drive: 'mecanum',
  };
  const probe = angularRampDeadWheels({ t, volts }, inputs);
  const res = angularRampDeadWheels({ t, volts }, inputs, { trackExclude: plateauMask(probe.trackWidth) });
  assert.ok(res.ok, res.reason ?? '');
  rel(res.par[0].ticks, par0Y, 0.005, 'par0');
  rel(res.par[1].ticks, par1Y, 0.005, 'par1');
  rel(res.perp[0].ticks, perpX, 0.005, 'perp');
  rel(res.trackWidthTicks, trackWidthTicks, 0.01, 'track width');
  const fields = rrWheelPositionFields('threeDeadWheel', res);
  assert.deepEqual(Object.keys(fields).sort(), ['par0YTicks', 'par1YTicks', 'perpXTicks']);
  assert.equal(fields.par0YTicks, res.par[0].ticks);
  const two = rrWheelPositionFields('twoDeadWheel', { par: [res.par[0]], perp: res.perp });
  assert.deepEqual(Object.keys(two).sort(), ['parYTicks', 'perpXTicks']);
  assert.deepEqual(Object.keys(rrWheelPositionFields('pinpoint', { par: [res.par[0]], perp: res.perp })).sort(), [
    'parYTicks',
    'perpXTicks',
  ]);

  const noFf = angularRampDeadWheels({ t, volts }, { ...inputs, kV: 0 });
  assert.equal(noFf.ok, false);
  assert.match(noFf.trackWidth.reason, /RAMP_FORWARD/);
  assert.ok(Number.isFinite(noFf.par[0].ticks), 'wheel positions do not need kS and kV');
});

for (const drive of ['mecanum', 'tank']) {
  test(`RAMP_ANGULAR track width is the same from drive encoders and dead wheels, as RR's kinematics turn (${drive})`, () => {
    // One spin, both sensor paths, the same encoder resolution: a wheel's surface speed is s (ticks/s). RR 1.0 turns a
    // mecanum wheel at ω × W and a tank wheel at ω × W / 2, so ω = s / W (mecanum) or 2s / W (tank).
    const kS = 0.8;
    const kV = 0.0004;
    const W = 6800;
    const { t, volts, power, speed } = ramp({ kS, kV, seed: drive === 'tank' ? 14 : 13 });
    const omega = speed.map((s) => (drive === 'mecanum' ? s / W : (2 * s) / W));
    const neg = power.map((p) => -p);
    const enc = {
      left: [{ power: neg, pos: integrate(t, speed, -1) }],
      right: [{ power, pos: integrate(t, speed) }],
      zRate: omega,
      drive,
    };
    const encProbe = angularRampDriveEncoders({ t, volts }, enc);
    const fromEncoders = angularRampDriveEncoders({ t, volts }, enc, {
      exclude: plateauMask(encProbe.feedforward),
      trackExclude: plateauMask(encProbe.trackWidth),
    });
    const dead = {
      powers: [neg, neg, power, power],
      par: [{ pos: integrate(t, omega.map((w) => 3000 * w)) }],
      perp: [{ pos: integrate(t, omega.map((w) => -1500 * w)) }],
      zRate: omega,
      kS,
      kV,
      drive,
    };
    const deadProbe = angularRampDeadWheels({ t, volts }, dead);
    const fromDeadWheels = angularRampDeadWheels({ t, volts }, dead, { trackExclude: plateauMask(deadProbe.trackWidth) });
    assert.ok(fromEncoders.ok && fromDeadWheels.ok, `${fromEncoders.reason} ${fromDeadWheels.reason}`);
    rel(fromEncoders.trackWidthTicks, W, 0.01, 'drive encoders');
    rel(fromDeadWheels.trackWidthTicks, W, 0.01, 'dead wheels');
    rel(fromDeadWheels.trackWidthTicks, fromEncoders.trackWidthTicks, 0.01, 'dead wheels against drive encoders');
  });
}

test('checkSpinAxis: +z passes, a negative z is "reversed z" in words, another axis names it', () => {
  const up = Array.from({ length: 50 }, (_, i) => i / 10);
  const small = up.map((x) => x * 0.05);
  assert.deepEqual(checkSpinAxis({ x: small, y: small, z: up }), { ok: true, axis: 'z', reversed: false, message: null });
  const rev = checkSpinAxis({ x: small, y: small, z: up.map((x) => -x) });
  assert.equal(rev.ok, false);
  assert.equal(rev.reversed, true);
  assert.match(rev.message, /^Reversed z/);
  const side = checkSpinAxis({ x: up, y: small, z: small });
  assert.equal(side.axis, 'x');
  assert.match(side.message, /\+x axis/);
  assert.match(checkSpinAxis({ x: [0], y: [0], z: [0] }).message, /no rotation/);
});

test('FF_CHECK automatic kA regresses residual voltage on reference acceleration over accel and decel segments', () => {
  const kS = 0.7;
  const kV = 0.012;
  const kA = 0.0025;
  const vRef = [];
  const aRef = [];
  const applied = [];
  const r = rng(13);
  // Trapezoid: accelerate at 40, cruise at 40, decelerate at −40.
  for (let x = 0; x <= 3; x += 0.01) {
    const a = x < 1 ? 40 : x < 2 ? 0 : -40;
    const v = x < 1 ? 40 * x : x < 2 ? 40 : 40 - 40 * (x - 2);
    vRef.push(v);
    aRef.push(a);
    applied.push(kS * Math.sign(v) + kV * v + kA * a + 0.002 * (r() - 0.5));
  }
  const res = feedforwardKaFit({ vRef, aRef, applied, kS, kV });
  assert.ok(res.ok, res.reason ?? '');
  rel(res.kA, kA, 0.05, 'kA');
  assert.equal(res.used.filter(Boolean).length, aRef.filter((a) => a !== 0).length, 'cruise left out');
});
