// Feedforward overlay math (plan item 10 S28; MECHANISM-TOOLS-SPEC §4.6.3): the RMS velocity error over a window, and
// "Suggest kV and kA" from the visible data through the shared fitting path, which recovers the simulator fixtures'
// known truth (tests/fixtures/characterize, synthetic) from position, or from a lagging hub velocity when no position is
// logged. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { suggestFeedforward, velocityError, windowRecording } from '../../src/tuning/ffOverlay.ts';
import { REFUSE_DEAD } from '../../src/tuning/characterize/diagnostics.ts';

const DIR = fileURLToPath(new URL('../fixtures/characterize/', import.meta.url));
const relErr = (a, b) => Math.abs(a - b) / Math.abs(b);

/** A fixture as the series the overlay reads: position and hub velocity in units, applied volts, all step-held. */
function series(file) {
  const f = JSON.parse(readFileSync(join(DIR, file), 'utf8'));
  const col = (n) => f.rows.map((r) => r[f.columns.indexOf(n)]);
  const t = col('tNanos').map((x) => x / 1e9);
  const tpu = f.params.ticksPerUnit;
  const s = {
    f,
    t,
    position: { t, v: col('position').map((p) => p / tpu) },
    velocity: { t, v: col('velocity').map((p) => p / tpu) },
    volts: { t, v: col('appliedVolts') },
    window: { from: t[0], to: t[t.length - 1] },
    positionStep: 1 / tpu,
    units: f.params.units,
  };
  if (f.params.type === 'arm') {
    const h = f.params.calibration.horizontalTicks / tpu;
    s.angleRad = { t, v: s.position.v.map((p) => ((p - h) * Math.PI) / 180) };
  }
  return s;
}

const MODEL = { flywheel: 'simple', lift: 'elevator', arm: 'arm' };

function suggest(file, extra = {}) {
  const s = series(file);
  const r = suggestFeedforward({
    velocity: s.velocity,
    volts: s.volts,
    position: s.position,
    angleRad: s.angleRad,
    window: s.window,
    model: MODEL[s.f.mechanism],
    positionStep: s.positionStep,
    units: s.units,
    ...extra,
  });
  const msg = r.gains
    ? Object.entries(r.gains).map(([k, v]) => `${k} ${v.toPrecision(3)} (truth ${s.f.truth[k]})`).join(', ') + `, kA flagged ${r.kAUnreliable}`
    : `refused: ${r.reason}`;
  return { r, s, truth: s.f.truth, msg };
}

// ------------------------------------------------------------------------------------------- RMS velocity error

test('RMS velocity error against a step-held target over the window', () => {
  const target = { t: [0, 1, 2], v: [100, 200, 300] };
  const measured = { t: [0.5, 1.5, 2.5, 3.5], v: [103, 196, 303, 290] };
  const e = velocityError(target, measured, { from: 0, to: 3 });
  assert.equal(e.n, 3);
  assert.deepEqual(e.error, [3, -4, 3]);
  assert.ok(Math.abs(e.rms - Math.sqrt((9 + 16 + 9) / 3)) < 1e-12);
  assert.ok(Math.abs(e.mean - 2 / 3) < 1e-12);
  assert.equal(e.maxAbs, 4);
  assert.deepEqual(e.t, [0.5, 1.5, 2.5]);
  // samples before the first target are skipped; an empty window is NaN
  const early = velocityError({ t: [1], v: [5] }, { t: [0, 2], v: [1, 6] }, { from: 0, to: 3 });
  assert.equal(early.n, 1);
  assert.ok(Number.isNaN(velocityError(target, measured, { from: 10, to: 11 }).rms));
  assert.equal(velocityError(undefined, measured, { from: 0, to: 3 }).n, 0);
});

// ------------------------------------------------------------------------------------------- suggest kV and kA

test('a flywheel from position: kS, kV, and kA within 5%, kA trusted', () => {
  for (const file of ['flywheel-ramp-dt5.json', 'flywheel-ramp-dt20.json']) {
    const { r, truth, msg } = suggest(file);
    assert.equal(r.ok, true, `${file}: ${msg}`);
    assert.equal(r.kAUnreliable, false, `${file}: ${msg}`);
    for (const k of ['kS', 'kV', 'kA']) assert.ok(relErr(r.gains[k], truth[k]) <= 0.05, `${file} ${k}: ${msg}`);
    assert.equal(r.gains.kG, 0);
  }
});

test('a lift and an arm from position: kS, kV, and kG within 5%, kA within 25% or flagged', () => {
  for (const file of ['lift-ramp-dt20.json', 'arm-ramp-dt20.json']) {
    const { r, truth, msg } = suggest(file);
    assert.equal(r.ok, true, `${file}: ${msg}`);
    for (const k of ['kS', 'kV', 'kG']) assert.ok(relErr(r.gains[k], truth[k]) <= 0.05, `${file} ${k}: ${msg}`);
    assert.ok(r.kAUnreliable || relErr(r.gains.kA, truth.kA) <= 0.25, `${file}: ${msg}`);
    assert.ok(r.verdicts.some((v) => v.gain === 'kA'));
  }
});

test('without a position, the hub velocity shifted back by half its window still gives kV within 5% and kA within 10%', () => {
  for (const file of ['flywheel-ramp-dt5.json', 'flywheel-ramp-dt20.json', 'flywheel-step-dt20.json']) {
    const { r, truth, msg } = suggest(file, { position: undefined, velocityLagS: 0.025 });
    assert.equal(r.ok, true, `${file}: ${msg}`);
    assert.ok(relErr(r.gains.kV, truth.kV) <= 0.05, `${file}: ${msg}`);
    assert.ok(relErr(r.gains.kA, truth.kA) <= 0.1, `${file}: ${msg}`);
  }
});

test('only samples inside the window are fitted; the change from the current gains is reported', () => {
  const s = series('flywheel-ramp-dt20.json');
  const window = { from: s.t[20], to: s.t[150] };
  const rec = windowRecording({ velocity: s.velocity, volts: s.volts, position: s.position, window, model: 'simple' });
  rec.t.forEach((x, i) => assert.equal(rec.part[i] !== null, x >= window.from && x <= window.to, `sample ${i}`));
  const { r } = suggest('flywheel-ramp-dt20.json', { window, current: { kV: 0.1, kA: 0, kS: 0.15 } });
  for (const row of r.fit.rows) assert.ok(row.t >= window.from && row.t <= window.to);
  assert.ok(Math.abs(r.change.kV - (r.gains.kV - 0.1) / 0.1) < 1e-12);
  assert.equal(r.change.kA, undefined, 'no change against a current value of 0');
});

test('an encoder that did not move is refused with the plain message', () => {
  const { r } = suggest('lift-ramp-encoder-dead-dt20.json');
  assert.equal(r.ok, false);
  assert.equal(r.reason, REFUSE_DEAD);
  assert.equal(r.gains, null);
});
