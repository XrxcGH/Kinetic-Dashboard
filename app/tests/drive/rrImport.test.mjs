// Unit tests for src/tuning/drive/rrImport.ts (item 10 S42a; DRIVE-TUNING-SPEC §5.4): synthetic Road Runner ramp logs,
// built here from known plant numbers in the shape road-runner-ftc's loggers save (signals of times and values), parse
// into the inputs rrFits.ts takes and give the same fits as the native rrFits tests: the parsed inputs give exactly the
// values of a direct rrFits call on the same arrays, and the plant within the native tolerances (kV 1%, kS 3%,
// lateralInPerTick 1%, track width 1%, wheel positions 0.5%; the lateral and dead-wheel fits take kS and kV from the
// imported forward fit, not the plant, and still meet them).  Also: missing optional fields, the wrong kind, and garbage.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectRrKind, parseRrTuningFile, rrFeedforward, rrFeedInputs } from '../../src/tuning/drive/rrImport.ts';
import {
  angularRampDeadWheels,
  angularRampDriveEncoders,
  checkSpinAxis,
  forwardRampFit,
  lateralRampFit,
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

/** The native tests' quasistatic ramp: power = min(rate·t, max), battery sag, speed = max(0, (V − kS) / kV). */
function ramp({ kS, kV, rate = 0.1, max = 0.9, dur = 9, seed = 1 }) {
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
    speed.push(Math.max(0, (p * vb - kS) / kV));
  }
  return { t, volts, power, speed };
}

function integrate(t, v, scale = 1) {
  const pos = [0];
  for (let i = 1; i < t.length; i++) pos.push(pos[i - 1] + ((v[i] + v[i - 1]) / 2) * (t[i] - t[i - 1]) * scale);
  return pos;
}

const plateauMask = (res) => res.x.map((x) => !(Math.abs(x) > 1e-9));
/** A MutableSignal as RR's logger writes it. */
const sig = (t, values) => ({ times: t.slice(), values: values.slice() });
const json = (o) => JSON.stringify(o, null, 2);

const KS = 0.9;
const KV = 0.00045;
const IN_PER_TICK = 0.002;

/** A forward-ramp file: four motors, two dead wheels on hub ports (velocities reported and repair flags set). */
function forwardFile({ seed = 1, fix = true, kS = KS, kV = KV } = {}) {
  const { t, volts, power, speed } = ramp({ kS, kV, seed });
  const pos = integrate(t, speed).map(Math.round);
  const vel = speed.map(lynxReportedVelocity);
  const o = {
    type: 'MECANUM',
    powers: [0, 1, 2, 3].map(() => sig(t, power)),
    voltages: sig(t, volts),
    forwardEncPositions: [sig(t, pos), sig(t, pos)],
    forwardEncVels: [sig(t, vel), sig(t, vel)],
  };
  if (fix) o.forwardEncFixVels = [true, true];
  return { o, t, volts, power, pos, vel };
}

function fitForward(file) {
  const probe = forwardRampFit(file.log, file.powers, file.encoders);
  return forwardRampFit(file.log, file.powers, file.encoders, { exclude: plateauMask(probe) });
}

test('detects each logger from the fields only it writes', () => {
  assert.equal(detectRrKind({ forwardEncPositions: [] }), 'forward-ramp');
  assert.equal(detectRrKind({ frontLeftPower: {} }), 'lateral-ramp');
  assert.equal(detectRrKind({ perpEncPositions: [] }), 'lateral-ramp');
  assert.equal(detectRrKind({ angVels: [], perpEncPositions: [] }), 'angular-ramp');
  assert.equal(detectRrKind({ type: 'MECANUM' }), null);
});

test('forward ramp: the parsed inputs give the native fit (hub velocities repaired) and the plant kS and kV', () => {
  const { o, t, volts, power, pos, vel } = forwardFile();
  const r = parseRrTuningFile(json(o), 'forward-ramp');
  assert.ok(r.ok, r.error);
  const f = r.file;
  assert.equal(f.kind, 'forward-ramp');
  assert.equal(f.drive, 'mecanum');
  assert.deepEqual(f.notes, []);
  assert.equal(f.powers.length, 4);
  assert.deepEqual(f.encoders[0], { pos, vel, lynx: true });
  const res = fitForward(f);
  const native = (() => {
    const encs = [{ pos, vel, lynx: true }, { pos, vel, lynx: true }];
    const probe = forwardRampFit({ t, volts }, [power, power, power, power], encs);
    return forwardRampFit({ t, volts }, [power, power, power, power], encs, { exclude: plateauMask(probe) });
  })();
  assert.ok(res.ok, res.reason ?? '');
  assert.deepEqual(res.velocitySources, ['lynx-repaired', 'lynx-repaired']);
  assert.equal(res.kS, native.kS);
  assert.equal(res.kV, native.kV);
  rel(res.kV, KV, 0.01, 'kV');
  rel(res.kS, KS, 0.03, 'kS');
});

test('forward ramp without the repair flags falls back to position-derived speeds, with a note', () => {
  const { o } = forwardFile({ seed: 2, fix: false });
  const r = parseRrTuningFile(json(o));
  assert.ok(r.ok, r.error);
  assert.equal(r.file.encoders[0].vel, undefined);
  assert.equal(r.file.notes.length, 1);
  assert.match(r.file.notes[0], /REV hub/);
  const res = fitForward(r.file);
  assert.deepEqual(res.velocitySources, ['position', 'position']);
  rel(res.kV, KV, 0.01, 'kV');
  rel(res.kS, KS, 0.03, 'kS');
});

test('forward ramp tolerates missing optional fields, older power lists, unknown fields, and NaN tokens', () => {
  const { o } = forwardFile({ seed: 3 });
  delete o.type;
  delete o.forwardEncVels;
  o.leftPowers = o.powers.slice(0, 2);
  o.rightPowers = o.powers.slice(2);
  delete o.powers;
  o.someFutureField = { anything: [1, 2, 3] };
  // One series one sample longer than the rest (the logger was stopped mid-loop).
  o.forwardEncPositions[1].values.push(99999);
  o.forwardEncPositions[1].times.push(99);
  // Jackson writes NaN as "NaN"; some writers emit a bare NaN.
  o.voltages.values[5] = 'NaN';
  const text = json(o).replace(/("values": \[\s*)0,/, '$1NaN,');
  assert.match(text, /\[\s*NaN,/, 'a bare NaN token is in the text');
  const r = parseRrTuningFile(text, 'forward-ramp');
  assert.ok(r.ok, r.error);
  const f = r.file;
  assert.equal(f.drive, 'mecanum');
  assert.equal(f.powers.length, 4);
  assert.ok(Number.isNaN(f.log.volts[5]));
  assert.equal(f.encoders[1].pos.length, f.log.t.length, 'cut to the shortest series');
  assert.ok(f.notes.some((n) => /drive type/.test(n)));
  assert.ok(f.notes.some((n) => /extra samples/.test(n)));
  const res = fitForward(f);
  assert.ok(res.ok, res.reason ?? '');
  rel(res.kV, KV, 0.01, 'kV');
  rel(res.kS, KS, 0.03, 'kS');
});

test('lateral ramp: kS and kV are fed from the forward ramp and give the plant lateralInPerTick', () => {
  const lateralInPerTick = 0.0016;
  const { t, volts, power, speed } = ramp({ kS: KS, kV: KV, seed: 5 });
  const neg = power.map((p) => -p);
  const perpVel = speed.map((s) => (s * lateralInPerTick) / IN_PER_TICK);
  const perpPos = integrate(t, perpVel);
  const o = {
    type: 'MECANUM',
    frontLeftPower: sig(t, neg),
    backLeftPower: sig(t, power),
    frontRightPower: sig(t, power),
    backRightPower: sig(t, neg),
    voltages: sig(t, volts),
    perpEncPositions: [sig(t, perpPos)],
    perpEncVels: [sig(t, perpVel)],
    perpEncFixVels: [false],
  };
  const r = parseRrTuningFile(json(o), 'lateral-ramp');
  assert.ok(r.ok, r.error);
  const lat = r.file;
  assert.deepEqual(lat.perpEncoders[0], { pos: perpPos, vel: perpVel, lynx: false });

  const fwd = parseRrTuningFile(json(forwardFile({ seed: 6 }).o), 'forward-ramp');
  const ffFit = fitForward(fwd.file);
  const fed = rrFeedInputs(ffFit, IN_PER_TICK, { lateral: lat });
  assert.deepEqual(fed.lateral, { kS: ffFit.kS, kV: ffFit.kV, inPerTick: IN_PER_TICK });
  assert.equal(fed.deadWheels, null);
  const probe = lateralRampFit(lat.log, lat.powers, lat.perpEncoders, fed.lateral);
  const res = lateralRampFit(lat.log, lat.powers, lat.perpEncoders, fed.lateral, { exclude: probe.suggestExclude });
  assert.ok(res.ok, res.reason ?? '');
  // The same as a direct call with the same kS and kV.
  const powers = { frontLeft: neg, backLeft: power, frontRight: power, backRight: neg };
  const direct = lateralRampFit({ t, volts }, powers, [{ pos: perpPos, vel: perpVel, lynx: false }], fed.lateral, {
    exclude: probe.suggestExclude,
  });
  assert.equal(res.lateralInPerTick, direct.lateralInPerTick);
  rel(res.lateralInPerTick, lateralInPerTick, 0.01, 'lateralInPerTick');

  // Without a forward fit (or a failed one), rrFits refuses in its own words.
  const none = rrFeedInputs(null, IN_PER_TICK, { lateral: lat });
  assert.match(lateralRampFit(lat.log, lat.powers, lat.perpEncoders, none.lateral).reason, /forward ramp/);
  assert.equal(rrFeedforward({ ok: false, kS: NaN, kV: NaN }), null);
  const noPush = rrFeedInputs(ffFit, null, { lateral: lat });
  assert.match(lateralRampFit(lat.log, lat.powers, lat.perpEncoders, noPush.lateral).reason, /forward push/);
});

for (const drive of ['mecanum', 'tank']) {
  test(`angular ramp on drive encoders: the plant kS, kV, and trackWidthTicks (${drive})`, () => {
    const trackWidthTicks = 7000;
    const kS = 0.8;
    const kV = 0.0004;
    const { t, volts, power, speed } = ramp({ kS, kV, seed: drive === 'tank' ? 8 : 7 });
    const omega = speed.map((s) => (drive === 'mecanum' ? s / trackWidthTicks : (2 * s) / trackWidthTicks));
    const leftPos = integrate(t, speed, -1);
    const rightPos = integrate(t, speed);
    const neg = power.map((p) => -p);
    const zero = t.map(() => 0);
    const o = {
      type: drive.toUpperCase(),
      leftPowers: [sig(t, neg), sig(t, neg)],
      rightPowers: [sig(t, power), sig(t, power)],
      voltages: sig(t, volts),
      leftEncPositions: [sig(t, leftPos), sig(t, leftPos)],
      rightEncPositions: [sig(t, rightPos), sig(t, rightPos)],
      parEncPositions: [],
      perpEncPositions: [],
      leftEncVels: [],
      rightEncVels: [],
      parEncVels: [],
      perpEncVels: [],
      leftEncFixVels: [true, true],
      rightEncFixVels: [true, true],
      parEncFixVels: [],
      perpEncFixVels: [],
      angVels: [sig(t, zero), sig(t, zero), sig(t, omega)],
    };
    const r = parseRrTuningFile(json(o), 'angular-ramp');
    assert.ok(r.ok, r.error);
    const a = r.file;
    assert.equal(a.drive, drive);
    assert.equal(a.deadWheels, null);
    assert.ok(checkSpinAxis(a.imuRates).ok);
    const probe = angularRampDriveEncoders(a.log, a.driveEncoders);
    const opts = { exclude: plateauMask(probe.feedforward), trackExclude: plateauMask(probe.trackWidth) };
    const res = angularRampDriveEncoders(a.log, a.driveEncoders, opts);
    assert.ok(res.ok, res.reason ?? '');
    const direct = angularRampDriveEncoders(
      { t, volts },
      {
        left: [{ power: neg, pos: leftPos }, { power: neg, pos: leftPos }],
        right: [{ power, pos: rightPos }, { power, pos: rightPos }],
        zRate: omega,
        drive,
      },
      opts,
    );
    assert.equal(res.kV, direct.kV);
    assert.equal(res.kS, direct.kS);
    assert.equal(res.trackWidthTicks, direct.trackWidthTicks);
    rel(res.kV, kV, 0.01, 'kV');
    rel(res.kS, kS, 0.03, 'kS');
    rel(res.trackWidthTicks, trackWidthTicks, 0.01, 'track width');
  });
}

test('angular ramp on dead wheels: wheel positions, and the track width with kS and kV fed from the forward ramp', () => {
  const trackWidthTicks = 6500;
  const par0Y = 3200;
  const par1Y = -3100;
  const perpX = -1500;
  const { t, volts, power, speed } = ramp({ kS: KS, kV: KV, seed: 12 });
  const omega = speed.map((s) => s / trackWidthTicks);
  const wheel = (k) => sig(t, integrate(t, omega.map((w) => k * w)));
  const neg = power.map((p) => -p);
  const o = {
    type: 'MECANUM',
    leftPowers: [sig(t, neg), sig(t, neg)],
    rightPowers: [sig(t, power), sig(t, power)],
    voltages: sig(t, volts),
    leftEncPositions: [],
    rightEncPositions: [],
    parEncPositions: [wheel(par0Y), wheel(par1Y)],
    perpEncPositions: [wheel(perpX)],
    parEncFixVels: [true, true],
    perpEncFixVels: [true],
    angVels: [sig(t, t.map(() => 0.001)), sig(t, t.map(() => -0.001)), sig(t, omega)],
  };
  const r = parseRrTuningFile(json(o), 'angular-ramp');
  assert.ok(r.ok, r.error);
  const a = r.file;
  assert.equal(a.driveEncoders, null);
  assert.equal(a.deadWheels.powers.length, 4);

  const ffFit = fitForward(parseRrTuningFile(json(forwardFile({ seed: 13 }).o)).file);
  const fed = rrFeedInputs(ffFit, IN_PER_TICK, { angular: a });
  assert.equal(fed.lateral, null);
  assert.equal(fed.deadWheels.kS, ffFit.kS);
  assert.equal(fed.deadWheels.kV, ffFit.kV);
  const probe = angularRampDeadWheels(a.log, fed.deadWheels);
  const res = angularRampDeadWheels(a.log, fed.deadWheels, { trackExclude: plateauMask(probe.trackWidth) });
  assert.ok(res.ok, res.reason ?? '');
  rel(res.par[0].ticks, par0Y, 0.005, 'par0');
  rel(res.par[1].ticks, par1Y, 0.005, 'par1');
  rel(res.perp[0].ticks, perpX, 0.005, 'perp');
  rel(res.trackWidthTicks, trackWidthTicks, 0.01, 'track width');

  const unfed = rrFeedInputs(null, null, { angular: a });
  const noFf = angularRampDeadWheels(a.log, unfed.deadWheels);
  assert.match(noFf.trackWidth.reason, /forward ramp/);
  assert.ok(Number.isFinite(noFf.par[0].ticks), 'wheel positions do not need kS and kV');
});

test('the wrong kind is refused with a sentence naming both', () => {
  const { o } = forwardFile({ seed: 20 });
  const r = parseRrTuningFile(json(o), 'lateral-ramp');
  assert.deepEqual(r, { ok: false, error: 'This file is a forward ramp log, not a lateral ramp log.' });
  const lat = { frontLeftPower: sig([0], [0]), voltages: sig([0], [12]) };
  assert.equal(parseRrTuningFile(json(lat), 'angular-ramp').error, 'This file is a lateral ramp log, not an angular ramp log.');
});

test('garbage and broken files give one plain sentence each', () => {
  const errorOf = (text, kind) => {
    const r = parseRrTuningFile(text, kind);
    assert.equal(r.ok, false, text.slice(0, 40));
    assert.equal(typeof r.error, 'string');
    assert.match(r.error, /^[A-Z][^\n]*\.$/, 'one sentence-cased line ending in a period');
    return r.error;
  };
  assert.match(errorOf('not json at all'), /not valid JSON/);
  assert.match(errorOf(''), /not valid JSON/);
  assert.match(errorOf('[1, 2, 3]'), /not a Road Runner ramp log/);
  assert.match(errorOf('null'), /not a Road Runner ramp log/);
  assert.match(errorOf('{"type": "MECANUM"}'), /not a Road Runner ramp log/);
  assert.match(errorOf('{"accel": []}'), /not a Road Runner ramp log/);

  const { o } = forwardFile({ seed: 21 });
  const without = (k) => {
    const c = structuredClone(o);
    delete c[k];
    return json(c);
  };
  assert.match(errorOf(without('voltages')), /battery voltages/);
  assert.match(errorOf(without('powers')), /motor powers/);
  const noTimes = structuredClone(o);
  noTimes.voltages = noTimes.voltages.values;
  assert.match(errorOf(json(noTimes)), /timestamps/);
  const short = structuredClone(o);
  short.voltages.values = short.voltages.values.slice(0, 3);
  assert.match(errorOf(json(short)), /too few samples/);
  const backward = structuredClone(o);
  backward.voltages.times[10] = -1;
  assert.match(errorOf(json(backward)), /go backward/);
  const gap = structuredClone(o);
  gap.voltages.times[10] = null;
  assert.match(errorOf(json(gap)), /missing timestamp/);
  assert.ok(parseRrTuningFile(`﻿${json(o)}`, 'forward-ramp').ok, 'a leading byte order mark is ignored');
  const noEnc = structuredClone(o);
  noEnc.forwardEncPositions = [];
  assert.match(errorOf(json(noEnc)), /forward encoder/);
  const badEnc = structuredClone(o);
  badEnc.forwardEncPositions = [42];
  assert.match(errorOf(json(badEnc)), /forward encoder/);

  const t = [0, 0.02, 0.04, 0.06, 0.08];
  const flat = t.map(() => 0.1);
  const tankLateral = {
    type: 'TANK',
    frontLeftPower: sig(t, flat),
    backLeftPower: sig(t, flat),
    frontRightPower: sig(t, flat),
    backRightPower: sig(t, flat),
    voltages: sig(t, flat),
    perpEncPositions: [sig(t, flat)],
  };
  assert.match(errorOf(json(tankLateral), 'lateral-ramp'), /mecanum/);
  const oneMissing = { ...tankLateral, type: 'MECANUM' };
  delete oneMissing.backRightPower;
  assert.match(errorOf(json(oneMissing)), /missing a motor power/);
  assert.match(errorOf(json({ ...tankLateral, type: 'MECANUM', perpEncPositions: [] })), /perpendicular encoder/);

  const angular = {
    type: 'MECANUM',
    leftPowers: [sig(t, flat)],
    rightPowers: [sig(t, flat)],
    voltages: sig(t, flat),
    parEncPositions: [sig(t, flat)],
    angVels: [sig(t, flat), sig(t, flat)],
  };
  assert.match(errorOf(json(angular)), /IMU turn rates/);
  const noEncAng = { ...angular, parEncPositions: [], angVels: [sig(t, flat), sig(t, flat), sig(t, flat)] };
  assert.match(errorOf(json(noEncAng)), /no encoder data/);
  const noPowAng = { ...noEncAng, parEncPositions: [sig(t, flat)], leftPowers: [] };
  assert.match(errorOf(json(noPowAng)), /motor powers/);
});
