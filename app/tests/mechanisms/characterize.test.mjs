// "Measure automatically" math (plan item 10 S22; MECHANISM-TOOLS-SPEC §4.4.2-§4.4.5): the SysId-style preprocessing
// with Kinetic's FTC changes (tuning/characterize/preprocess.ts), the lift and arm mapping (mechanismFit.ts), and the
// diagnostics and plain-language verdicts (diagnostics.ts). Truth recovery runs on the simulator's known-truth fixtures
// (tests/fixtures/characterize: RAMP at dt 5, 20, and 50 ms, noise, battery sag, low resolution, hub velocity, a wrapped
// hub velocity, backlash, and STEP), refused runs (a dead or reversed encoder, a run that did not finish) get a plain
// message, the mapping is exact on noise-free synthetic rows, and both derivatives agree on uniform dt.
// Fixtures are synthetic (no team's data). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { uniformCentralDifference, centralDifference } from '../../src/tuning/characterize/derivative.ts';
import {
  allSamples,
  boxSelect,
  medianFilter,
  movingAverage,
  noiseFloor,
  preprocess,
  preprocessRecording,
  recordingFromTestSamples,
  unitsPerRadian,
  DROP_TEXT,
} from '../../src/tuning/characterize/preprocess.ts';
import { feedforwardVolts, fitMechanism, modelAcceleration, modelFor } from '../../src/tuning/characterize/mechanismFit.ts';
import {
  chooseGains,
  diagnose,
  hubCrossCheck,
  simulateVelocity,
  REFUSE_DEAD,
  REFUSE_REVERSED,
  VERDICT_ICON,
} from '../../src/tuning/characterize/diagnostics.ts';

const DIR = fileURLToPath(new URL('../fixtures/characterize/', import.meta.url));
const INDEX = JSON.parse(readFileSync(join(DIR, 'characterize-index.json'), 'utf8'));
const load = (file) => ({ ...JSON.parse(readFileSync(join(DIR, file), 'utf8')), file });
const relErr = (a, b) => Math.abs(a - b) / Math.abs(b);
const pct = (x) => `${(100 * x).toFixed(1)}%`;

/** Preprocess, fit, and diagnose fixtures of one mechanism as the panel will. */
function measure(files, prepOpts = {}, fitOpts = {}) {
  const fs = files.map(load);
  const f0 = fs[0];
  const positionStep = 1 / f0.params.ticksPerUnit;
  const recs = fs.map((f) => recordingFromTestSamples(f.file, f.test, f, f.params));
  const prepared = preprocess(recs, { positionStep, ...prepOpts });
  const fit = fitMechanism(prepared, modelFor(f0.params.type), fitOpts);
  const diag = diagnose(prepared, fit, {
    units: f0.params.units,
    positionStep,
    results: fs.map((f) => ({ ...f.result, test: f.test })),
  });
  return { fs, f0, recs, prepared, fit, diag, truth: f0.truth };
}

function describe(r) {
  const { fit, truth, diag } = r;
  if (diag.refusal) return `refused: ${diag.refusal.reason}`;
  if (!fit.ok) return `fit refused: ${fit.reason}`;
  const g = (k) => `${k} ${fit[k].value.toPrecision(3)} (truth ${Number(truth[k] ?? 0).toPrecision(3)}, ${pct(relErr(fit[k].value, truth[k] || 1e-9))})`;
  return [g('kS'), g('kV'), g('kA'), g('kG'), `kA flagged ${diag.kAUnreliable}`, `${fit.fit.n} rows`].join(', ');
}

// ------------------------------------------------------------------------------------------- truth recovery

const REFUSED = new Set(['lift-ramp-encoder-dead-dt20.json', 'lift-ramp-reversed-encoder-dt20.json']);
/** kS tolerance: 5% (§7), except the three harder fixtures the item 7a fixture test also allows more for (the noise
 *  fixture's random force dithers the friction; the arm at a 50 ms loop reaches speed inside one loop; backlash). */
const KS_TOL = { 'lift-ramp-noise-dt20.json': 0.2, 'arm-ramp-dt50.json': 0.1, 'arm-ramp-backlash-dt20.json': 0.1 };

const ramps = INDEX.fixtures.filter((e) => e.test === 'RAMP' && !REFUSED.has(e.file));

test('the sweep covers dt 5, 20, and 50 ms, noise, sag, low resolution, hub velocity, and a reversed encoder', () => {
  const files = new Set(INDEX.fixtures.map((e) => e.file));
  for (const f of [
    'lift-ramp-dt5.json',
    'lift-ramp-dt20.json',
    'lift-ramp-dt50.json',
    'lift-ramp-noise-dt20.json',
    'lift-ramp-sag-dt20.json',
    'lift-ramp-lowres-dt20.json',
    'lift-ramp-hub-dt20.json',
    'lift-ramp-reversed-encoder-dt20.json',
    'arm-ramp-dt5.json',
    'arm-step-dt20.json',
    'flywheel-step-dt20.json',
  ]) {
    assert.ok(files.has(f), f);
  }
});

for (const e of ramps) {
  test(`RAMP ${e.file}: kV and kG within 5%, kS within its tolerance, kA within 25% or flagged`, () => {
    const r = measure([e.file]);
    const msg = describe(r);
    assert.equal(r.fit.ok, true, msg);
    assert.equal(r.diag.refusal, null, msg);
    assert.equal(r.diag.usable, true, msg);
    assert.ok(relErr(r.fit.kV.value, r.truth.kV) <= 0.05, msg);
    assert.ok(relErr(r.fit.kS.value, r.truth.kS) <= (KS_TOL[e.file] ?? 0.05), msg);
    if (r.f0.mechanism !== 'flywheel') assert.ok(relErr(r.fit.kG.value, r.truth.kG) <= 0.05, msg);
    else assert.equal(r.fit.kG.value, 0);
    assert.ok(r.diag.kAUnreliable || relErr(r.fit.kA.value, r.truth.kA) <= 0.25, msg);
    // the kA verdict says so whenever kA is flagged
    const kAv = r.diag.verdicts.find((v) => v.gain === 'kA');
    assert.ok(kAv, msg);
    assert.equal(kAv.level === 'ok', !r.diag.kAUnreliable, `${kAv.text}; ${msg}`);
  });
}

test('RAMP and STEP together keep every gain within 5% and kA within 25% or flagged (dt 20 ms)', () => {
  for (const m of ['lift', 'arm', 'flywheel']) {
    const r = measure([`${m}-ramp-dt20.json`, `${m}-step-dt20.json`]);
    const msg = `${m}: ${describe(r)}`;
    assert.equal(r.fit.ok, true, msg);
    assert.ok(relErr(r.fit.kV.value, r.truth.kV) <= 0.05, msg);
    assert.ok(relErr(r.fit.kS.value, r.truth.kS) <= 0.05, msg);
    if (m !== 'flywheel') assert.ok(relErr(r.fit.kG.value, r.truth.kG) <= 0.05, msg);
    assert.ok(r.diag.kAUnreliable || relErr(r.fit.kA.value, r.truth.kA) <= 0.25, msg);
    // the STEP's dynamic part is trimmed SysId's way and still reaches the fit
    const dyn = r.prepared[1].parts.find((p) => p.part === 'dynamic-forward');
    assert.ok(dyn && dyn.trim && dyn.kept >= 1, `${m}: ${JSON.stringify(dyn)}`);
  }
});

test('a flywheel, slow enough for the velocity window, gets every gain within 5% and kA trusted', () => {
  for (const file of ['flywheel-ramp-dt5.json', 'flywheel-ramp-dt20.json', 'flywheel-ramp-dt50.json']) {
    const r = measure([file]);
    const msg = `${file}: ${describe(r)}`;
    assert.equal(r.diag.kAUnreliable, false, msg);
    assert.ok(relErr(r.fit.kA.value, r.truth.kA) <= 0.05, msg);
  }
});

test('the arm is fitted against the angle from horizontal: the gravity offset is near zero', () => {
  for (const file of ['arm-ramp-dt5.json', 'arm-ramp-dt20.json']) {
    const r = measure([file]);
    assert.ok(Math.abs((r.fit.offsetRad * 180) / Math.PI) < 3, `${file}: offset ${r.fit.offsetRad}`);
    assert.equal(r.diag.verdicts.some((v) => v.id === 'arm-offset'), false);
  }
});

test('the replayed velocity matches each fixture (simulated-velocity R² at least 0.95)', () => {
  for (const e of ramps) {
    const r = measure([e.file]);
    assert.ok(r.diag.simulated && r.diag.simulated.r2 >= 0.95, `${e.file}: ${r.diag.simulated?.r2}`);
    assert.ok(r.diag.simulated.n > 20, `${e.file}: ${r.diag.simulated.n} rows`);
  }
});

test('a wrong model replays worse than the fitted one', () => {
  const r = measure(['flywheel-ramp-dt20.json']);
  const good = simulateVelocity(r.prepared, r.fit).r2;
  const bad = simulateVelocity(r.prepared, { ...r.fit, coef: { ...r.fit.coef, beta: r.fit.coef.beta * 0.7 } }).r2;
  assert.ok(bad < good - 0.02, `good ${good}, bad ${bad}`);
});

test('the low-resolution encoder flags kA', () => {
  const r = measure(['lift-ramp-lowres-dt20.json']);
  assert.equal(r.diag.kAUnreliable, true);
  assert.equal(r.diag.verdicts.find((x) => x.gain === 'kA').level, 'warn');
});

test('a weak acceleration fit gives the spec verdict "kA unreliable: acceleration R² …"', () => {
  const g = { kS: 0.21, kV: 0.37, kA: 0.042, kG: 0.93 };
  const p = syntheticRows('elevator', g);
  // a large deterministic disturbance on the acceleration (a loose belt): R² falls under 0.5
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  for (const s of p[0].samples) s.acceleration += 4000 * rnd();
  const fit = fitMechanism(p, 'elevator');
  assert.ok(fit.ok && fit.fit.r2 < 0.5, `R² ${fit.fit.r2}`);
  const d = diagnose(p, fit, { skipSimulation: true });
  const v = d.verdicts.find((x) => x.id === 'kA-unreliable');
  assert.ok(v, JSON.stringify(d.verdicts));
  assert.match(v.text, /^kA unreliable: acceleration R² 0\.\d\d( and uncertain by \d+%)?\. Check for a loose belt or string\.$/);
  assert.equal(v.icon, 'alert');
  assert.equal(d.kAUnreliable, true);
});

// ------------------------------------------------------------------------------------------- refused, fallback

test('a dead encoder is refused with a plain message', () => {
  const r = measure(['lift-ramp-encoder-dead-dt20.json']);
  assert.equal(r.diag.refusal.code, 'dead-encoder');
  assert.equal(r.diag.verdicts[0].text, REFUSE_DEAD);
  assert.equal(r.diag.verdicts[0].icon, 'stopSign');
  assert.equal(r.diag.usable, false);
});

test('a reversed encoder is refused with a plain message', () => {
  const r = measure(['lift-ramp-reversed-encoder-dt20.json']);
  assert.equal(r.diag.refusal.code, 'reversed-encoder');
  assert.equal(r.diag.verdicts[0].text, REFUSE_REVERSED);
  assert.equal(r.diag.usable, false);
});

test('a run that did not finish is refused with its own message', () => {
  const f = load('lift-ramp-dt20.json');
  const rec = recordingFromTestSamples(f.file, 'RAMP', f, f.params);
  const prepared = preprocess([rec], { positionStep: 1 / f.params.ticksPerUnit });
  const fit = fitMechanism(prepared, 'elevator');
  const d = diagnose(prepared, fit, { results: [{ ok: false, test: 'RAMP', message: 'Stopped: the battery is under 12 V.' }] });
  assert.equal(d.refusal.code, 'not-finished');
  assert.equal(d.verdicts[0].text, 'The RAMP run did not finish: Stopped: the battery is under 12 V.');
});

test('one direction cannot separate kS from kG: refused, the hold-probe values are used, and the table compares', () => {
  const r = measure(['lift-step-dt20.json']);
  assert.equal(r.fit.ok, false);
  assert.equal(r.fit.code, 'insufficient');
  assert.equal(r.diag.useHoldProbe, true);
  assert.ok(r.diag.verdicts.some((v) => v.id === 'hold-probe'));
  assert.ok(r.diag.verdicts.some((v) => v.id === 'one-direction'));
  const hp = load('lift-hold-probe-dt20.json').result.values;
  const chosen = chooseGains(r.fit, r.diag, { kS: hp.kS, kG: hp.kG });
  assert.equal(chosen.source, 'holdProbe');
  assert.equal(chosen.kS, hp.kS);
  assert.equal(chosen.kG, hp.kG);
  assert.equal(chosen.kV, 0);
});

test('hold probe against the fit: the table lists each gain and the difference', () => {
  const r = measure(['lift-ramp-dt20.json', 'lift-step-dt20.json']);
  const hp = load('lift-hold-probe-dt20.json').result.values;
  const chosen = chooseGains(r.fit, r.diag, { kS: hp.kS, kG: hp.kG });
  assert.equal(chosen.source, 'fit');
  assert.deepEqual(chosen.compare.map((c) => c.gain), ['kS', 'kV', 'kA', 'kG']);
  const kG = chosen.compare.find((c) => c.gain === 'kG');
  assert.ok(Math.abs(kG.difference) < 0.1, JSON.stringify(kG));
  assert.equal(chosen.compare.find((c) => c.gain === 'kV').holdProbe, null);
  // a simple mechanism has no kG row
  const fly = measure(['flywheel-ramp-dt20.json']);
  assert.deepEqual(chooseGains(fly.fit, fly.diag, null).compare.map((c) => c.gain), ['kS', 'kV', 'kA']);
});

test('short travel falls back to the hold-probe values', () => {
  const r = measure(['lift-ramp-dt20.json']);
  // keep only the first 20 fitted rows of each direction by excluding the rest
  const ids = r.fit.rows.map((s) => s.id);
  const keep = new Set([...r.fit.rows.filter((s) => s.part === 'quasistatic-forward').slice(0, 12), ...r.fit.rows.filter((s) => s.part === 'quasistatic-reverse').slice(0, 12)].map((s) => s.id));
  const exclude = new Set(ids.filter((id) => !keep.has(id)));
  const fit = fitMechanism(r.prepared, 'elevator', { exclude });
  const d = diagnose(r.prepared, fit, { positionStep: 1 / r.f0.params.ticksPerUnit });
  assert.equal(d.useHoldProbe, true, JSON.stringify(d.verdicts));
  const v = d.verdicts.find((x) => x.id === 'hold-probe');
  assert.ok(v);
  assert.match(v.text, /at least 30 needed/);
  const chosen = chooseGains(fit, d, { kS: 0.31, kG: 1.12 });
  assert.equal(chosen.source, 'holdProbe');
  assert.equal(chosen.kG, 1.12);
});

// ------------------------------------------------------------------------------------------- exact mapping

/** Noise-free rows straight from the model a = (V − kS·sgn v − kV·v − gravity) / kA. */
function syntheticRows(model, g) {
  const rows = [];
  let k = 0;
  for (const dir of [1, -1]) {
    for (let i = 0; i < 40; i++) {
      const v = dir * (1 + i * 0.7 + (i % 3) * 0.4);
      const V = dir * (0.5 + 0.11 * i) + (i % 5) * 0.2;
      const th = -0.6 + 0.04 * i + (dir < 0 ? 0.3 : 0);
      let grav = 0;
      if (model === 'elevator') grav = g.kG;
      if (model === 'arm') grav = g.kG * Math.cos(th + g.offset);
      const a = (V - g.kS * Math.sign(v) - g.kV * v - grav) / g.kA;
      rows.push({ id: `syn:${k}`, recording: 'syn', index: k++, part: dir > 0 ? 'quasistatic-forward' : 'quasistatic-reverse', t: k * 0.02, position: 0, velocity: v, windowVelocity: v, acceleration: a, volts: V, appliedVolts: V, hubVelocity: NaN, angleRad: th, drop: null });
    }
  }
  return [{ id: 'syn', samples: rows, parts: [], windowS: 0.05 }];
}

test('the mapping is exact on noise-free rows: kA = 1/β, kV = −α/β, kS = −γ/β, kG = −δ/β (lift)', () => {
  const g = { kS: 0.21, kV: 0.37, kA: 0.042, kG: 0.93 };
  const fit = fitMechanism(syntheticRows('elevator', g), 'elevator');
  assert.equal(fit.ok, true, fit.reason);
  for (const k of ['kS', 'kV', 'kA', 'kG']) assert.ok(Math.abs(fit[k].value - g[k]) < 1e-9 * Math.max(1, g[k]), `${k} ${fit[k].value}`);
  assert.ok(Math.abs(1 / fit.coef.beta - g.kA) < 1e-12);
  // the model and the feedforward invert each other
  const a = modelAcceleration(fit, 3, 4.5);
  assert.ok(Math.abs(feedforwardVolts(fit, 3, a) - 4.5) < 1e-9);
});

test('the arm mapping is exact: kG = hypot(δ, ε)/β with offset atan2(ε, −δ)', () => {
  const g = { kS: 0.15, kV: 0.05, kA: 0.003, kG: 1.2, offset: 0.25 };
  const fit = fitMechanism(syntheticRows('arm', g), 'arm');
  assert.equal(fit.ok, true, fit.reason);
  for (const k of ['kS', 'kV', 'kA', 'kG']) assert.ok(Math.abs(fit[k].value - g[k]) < 1e-9, `${k} ${fit[k].value}`);
  assert.ok(Math.abs(fit.offsetRad - g.offset) < 1e-9, `offset ${fit.offsetRad}`);
  assert.ok(Math.abs(fit.kG.value - Math.hypot(fit.coef.delta, fit.coef.epsilon) / fit.coef.beta) < 1e-12);
  assert.ok(Math.abs(fit.offsetRad - Math.atan2(fit.coef.epsilon, -fit.coef.delta)) < 1e-12);
  const a = modelAcceleration(fit, -20, 2, 0.4);
  assert.ok(Math.abs(feedforwardVolts(fit, -20, a, 0.4) - 2) < 1e-9);
  // an offset over 5° gets a calibration verdict
  const d = diagnose(syntheticRows('arm', g), fit, { skipSimulation: true });
  assert.ok(d.verdicts.some((v) => v.id === 'arm-offset' && /below the calibrated horizontal/.test(v.text)), JSON.stringify(d.verdicts));
});

test('a simple mechanism has no gravity term and no intercept', () => {
  const g = { kS: 0.12, kV: 0.11, kA: 0.02 };
  const fit = fitMechanism(syntheticRows('simple', g), 'simple');
  assert.equal(fit.ok, true);
  assert.equal(fit.fit.params, 3);
  assert.equal(fit.kG.value, 0);
  for (const k of ['kS', 'kV', 'kA']) assert.ok(Math.abs(fit[k].value - g[k]) < 1e-9, k);
  assert.equal(modelFor('flywheel'), 'simple');
  assert.equal(modelFor('turret'), 'simple');
  assert.equal(modelFor('lift'), 'elevator');
  assert.equal(modelFor('arm'), 'arm');
});

test('a reversed sign gives invalid gains with a reason', () => {
  const g = { kS: 0.21, kV: 0.37, kA: 0.042, kG: 0.93 };
  const p = syntheticRows('elevator', g);
  for (const s of p[0].samples) s.acceleration = -s.acceleration;
  const fit = fitMechanism(p, 'elevator');
  assert.equal(fit.kA.valid, false);
  assert.match(fit.kA.problem, /encoder direction/);
  const d = diagnose(p, fit, { skipSimulation: true });
  assert.equal(d.usable, false);
  assert.ok(d.verdicts.some((v) => v.id === 'kA-invalid' && v.level === 'fail'));
  assert.equal(
    d.verdicts.find((v) => v.id === 'kA-invalid').text,
    'kA unreliable: more volts gave less acceleration. Check the encoder direction.',
  );
  for (const v of d.verdicts.filter((x) => x.id.endsWith('-invalid'))) {
    assert.match(v.text, /^k[SVAG] unreliable: [a-z][^:]*\.$/, v.text);
  }
});

test('a simple mechanism on short travel falls back to the hold-probe kS only (it has no kG)', () => {
  const r = measure(['flywheel-ramp-dt20.json']);
  const keep = new Set(r.fit.rows.slice(0, 20).map((s) => s.id));
  const exclude = new Set(r.fit.rows.map((s) => s.id).filter((id) => !keep.has(id)));
  const fit = fitMechanism(r.prepared, 'simple', { exclude });
  const d = diagnose(r.prepared, fit, { positionStep: 1 / r.f0.params.ticksPerUnit, skipSimulation: true });
  assert.equal(d.useHoldProbe, true);
  assert.match(d.verdicts.find((v) => v.id === 'hold-probe').text, /hold-probe values are used for kS\.$/);
  const chosen = chooseGains(fit, d, { kS: 0.2, kG: 0.5 });
  assert.equal(chosen.source, 'holdProbe');
  assert.equal(chosen.kS, 0.2);
  assert.equal(chosen.kG, 0);
});

// ------------------------------------------------------------------------------------------- preprocessing parts

test('both derivatives agree on uniform dt (the central option against the SysId-style uniform difference)', () => {
  const f = load('lift-ramp-uniform-dt5.json');
  assert.equal(f.jitter, 0);
  const rec = recordingFromTestSamples(f.file, 'RAMP', f, f.params);
  const p = preprocessRecording(rec, { accel: 'central' });
  const t = p.samples.map((s) => s.t);
  const v = p.samples.map((s) => s.windowVelocity);
  const uni = uniformCentralDifference(t, v);
  const non = centralDifference(t, v);
  let compared = 0;
  for (let i = 1; i < t.length - 1; i++) {
    if (!Number.isFinite(uni[i]) || !Number.isFinite(p.samples[i].acceleration)) continue;
    assert.ok(Math.abs(p.samples[i].acceleration - uni[i]) <= 1e-6 * Math.max(1, Math.abs(uni[i])), `row ${i}`);
    assert.equal(p.samples[i].acceleration, non[i]);
    compared++;
  }
  assert.ok(compared > t.length * 0.9, `${compared} of ${t.length}`);
});

test('the central-difference option also recovers kV and kG on the ideal lift', () => {
  const r = measure(['lift-ramp-dt20.json'], { accel: 'central' });
  assert.ok(relErr(r.fit.kV.value, r.truth.kV) <= 0.05, describe(r));
  assert.ok(relErr(r.fit.kG.value, r.truth.kG) <= 0.05, describe(r));
});

test('noise floor: RMS deviation from the 9-sample moving average', () => {
  const line = Array.from({ length: 50 }, (_, i) => 2 + 0.5 * i);
  assert.deepEqual(movingAverage(line, 9), line);
  assert.equal(noiseFloor(line, 9), 0);
  // alternating ±σ on a line: deviation from a 9-sample average is σ·(1 − 1/9) away from the ends (odd count)
  const sigma = 0.3;
  const noisy = line.map((x, i) => x + (i % 2 ? sigma : -sigma));
  const floor = noiseFloor(noisy, 9);
  assert.ok(floor > 0.8 * sigma && floor <= sigma, `floor ${floor}`);
  assert.ok(Number.isNaN(noiseFloor([1, 2, 3], 9)));
});

test('median filter removes a one-sample spike and keeps a step', () => {
  const x = [1, 1, 1, 9, 1, 1, 5, 5, 5, 5];
  const m = medianFilter(x, 3);
  assert.equal(m[3], 1);
  assert.equal(m[7], 5);
  assert.deepEqual(medianFilter(x, 1), x);
});

test('the dynamic part is trimmed from the acceleration peak to 90% of top speed', () => {
  // a first-order step, 5 ms loop, fine position: v = 10·(1 − e^(−t/0.3))
  const n = 400;
  const t = Array.from({ length: n }, (_, i) => i * 0.005);
  const tau = 0.3;
  const pos = t.map((x) => 10 * (x - tau * (1 - Math.exp(-x / tau))));
  const volts = t.map(() => 6);
  const part = t.map(() => 'dynamic-forward');
  const p = preprocessRecording({ id: 'step', t, position: pos, volts, part });
  const sum = p.parts.find((s) => s.part === 'dynamic-forward');
  assert.ok(sum.trim, JSON.stringify(sum));
  assert.ok(sum.trim.start < 0.1, `start ${sum.trim.start}`);
  const kept = p.samples.filter((s) => !s.drop);
  for (const s of kept) assert.ok(Math.abs(s.velocity) <= 0.9 * sum.topSpeed + 1e-9);
  assert.ok(p.samples.some((s) => s.drop === 'past-90-percent-speed'));
  assert.ok(p.samples.some((s) => s.drop === 'before-peak-acceleration'));
  // a minimum step time keeps samples past 90% too
  const long = preprocessRecording({ id: 'step', t, position: pos, volts, part }, { minStepTimeS: 1.5 });
  assert.ok(long.parts[0].trim.end > 1.4, JSON.stringify(long.parts[0].trim));
});

test('quasistatic rows with zero volts or a velocity under the floor are dropped, and each drop says why', () => {
  const r = measure(['lift-ramp-dt20.json']);
  const all = allSamples(r.prepared);
  const reasons = new Set(all.map((s) => s.drop).filter(Boolean));
  for (const why of ['below-noise-floor', 'edge', 'no-window']) assert.ok(reasons.has(why), `${why} in ${[...reasons]}`);
  for (const why of reasons) assert.match(DROP_TEXT[why], /^[A-Z].*\.$/);
  for (const part of r.prepared[0].parts) assert.ok(part.velocityFloor > 0, JSON.stringify(part));
  // the floor is never under one position step per window
  const step = 1 / r.f0.params.ticksPerUnit;
  for (const part of r.prepared[0].parts) assert.ok(part.velocityFloor >= step / r.prepared[0].windowS - 1e-12);
});

test('the coasts can be left out of the fit', () => {
  const f = load('flywheel-ramp-dt20.json');
  const withC = recordingFromTestSamples(f.file, 'RAMP', f, f.params);
  const without = recordingFromTestSamples(f.file, 'RAMP', f, f.params, { coasts: false });
  assert.ok(Array.from(withC.part).includes('coast-forward'));
  assert.equal(Array.from(without.part).some((p) => p && p.startsWith('coast')), false);
  const p = preprocessRecording(without, { positionStep: 1 / 28 });
  assert.ok(p.samples.some((s) => s.drop === 'no-part'));
});

test('an arm recording gets its angle from the horizontal calibration in radians', () => {
  const f = load('arm-ramp-dt20.json');
  const rec = recordingFromTestSamples(f.file, 'RAMP', f, f.params);
  const i = 50;
  const ticks = f.rows[i][f.columns.indexOf('position')];
  const expected = ((ticks - f.params.calibration.horizontalTicks) / f.params.ticksPerUnit) * (Math.PI / 180);
  assert.ok(Math.abs(rec.angleRad[i] - expected) < 1e-12);
  assert.equal(unitsPerRadian('rad'), 1);
  assert.ok(Math.abs(unitsPerRadian('deg') - 180 / Math.PI) < 1e-12);
  assert.ok(Math.abs(unitsPerRadian('rev') - 1 / (2 * Math.PI)) < 1e-12);
});

test('the hub velocity is only a cross-check: a wrapped hub is noted, the fit still recovers the truth', () => {
  const wrap = measure(['flywheel-ramp-wrap-dt20.json']);
  assert.ok(wrap.diag.hub.disagree > 0.2, JSON.stringify(wrap.diag.hub));
  assert.ok(wrap.diag.verdicts.some((v) => v.id === 'hub-velocity' && v.level === 'info'));
  assert.ok(relErr(wrap.fit.kV.value, wrap.truth.kV) <= 0.05);
  const ideal = measure(['flywheel-ramp-dt20.json']);
  assert.ok(hubCrossCheck(ideal.prepared, 1 / 28).disagree < 0.2);
  assert.equal(ideal.diag.verdicts.some((v) => v.id === 'hub-velocity'), false);
});

// ------------------------------------------------------------------------------------------- exclusion sets

test('box select excludes and includes by sample id, and the ids survive a rerun', () => {
  const r = measure(['flywheel-ramp-dt20.json']);
  const samples = allSamples(r.prepared);
  const x = (s) => s.velocity;
  const y = (s) => s.acceleration;
  const box = { x0: 0, y0: -1e9, x1: 20, y1: 1e9 };
  const ex = boxSelect(new Set(), samples, x, y, box, 'exclude');
  assert.ok(ex.size > 0);
  for (const id of ex) {
    const s = samples.find((q) => q.id === id);
    assert.equal(s.drop, null);
    assert.ok(s.velocity >= 0 && s.velocity <= 20);
  }
  const fit = fitMechanism(r.prepared, 'simple', { exclude: ex });
  assert.equal(fit.fit.n, r.fit.fit.n - ex.size);
  assert.equal(fit.excluded.filter(Boolean).length, ex.size);
  // the same ids again after a rerun of the preprocessing
  const again = preprocess(r.recs, { positionStep: 1 / 28 });
  assert.equal(fitMechanism(again, 'simple', { exclude: ex }).fit.n, fit.fit.n);
  // include brings them back
  const back = boxSelect(ex, samples, x, y, box, 'include');
  assert.equal(back.size, 0);
});

// ------------------------------------------------------------------------------------------- copy

test('verdicts follow the copy rules and carry an icon id for every level', () => {
  const runs = [
    ...ramps.map((e) => [e.file]),
    ['lift-ramp-encoder-dead-dt20.json'],
    ['lift-ramp-reversed-encoder-dt20.json'],
    ['lift-step-dt20.json'],
    ['lift-ramp-dt20.json', 'lift-step-dt20.json'],
  ];
  const BRITISH = /\b(colour|behaviour|analyse|centre|metre|calibre|organis|recognis|favour)/i;
  const seen = new Set();
  for (const files of runs) {
    for (const v of measure(files).diag.verdicts) {
      seen.add(v.level);
      assert.equal(v.icon, VERDICT_ICON[v.level]);
      assert.match(v.text, /^([A-Z]|k[SVAG] )/, v.text);
      assert.match(v.text, /\.$/, v.text);
      assert.doesNotMatch(v.text, /!|\s{2}|\bNaN\b|undefined/, v.text);
      assert.doesNotMatch(v.text, BRITISH, v.text);
    }
  }
  for (const l of ['ok', 'warn', 'fail', 'info']) assert.ok(seen.has(l), `no ${l} verdict seen`);
  assert.deepEqual(VERDICT_ICON, { ok: 'check', warn: 'alert', fail: 'stopSign', info: 'info' });
});
