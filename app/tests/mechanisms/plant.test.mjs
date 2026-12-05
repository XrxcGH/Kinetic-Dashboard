// The Model check of the Recording viewer (plan item 10 S27; MECHANISM-TOOLS-SPEC §4.4.6; src/tuning/plant.ts): velocity
// plants replay the recorded volts through the measured model, position and gravity plants predict one step ahead, R²
// leaves out Wi-Fi gaps (the link lost and back, slow laptop link round trips, stretches with no samples) and never
// bridges them, and a fall in R² across sessions with the same gains says "Something changed". Truth is synthetic: a
// known plant simulated here, and the two fixture recordings (tests/fixtures/logs/model-check-*.jsonl: the same gains,
// then a day later the same mechanisms with more friction). No team's data. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACTIVE_VOLTS,
  MAX_SAMPLE_GAP_S,
  PREDICT_STEP_S,
  R2_DROP,
  SOMETHING_CHANGED,
  addSession,
  alignSeries,
  asProjectMechanism,
  checkModel,
  earlierSessions,
  gainsKey,
  gravityVolts,
  inGap,
  linkGaps,
  mergeGaps,
  modelVerdict,
  plantFromGains,
  plantFromProject,
  plantKind,
  plantProblem,
  r2Text,
  recordedMechanisms,
  sampleGaps,
  segments,
  speedUnits,
  stepSpeed,
} from '../../src/tuning/plant.ts';
import { extractSeries, parseRecording } from '../../src/pages/logs/recording.ts';
import { MISSED_PONG_MS } from '../../src/robot/linkStats.ts';

const FIXTURES = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'fixtures', 'logs');

/** A small deterministic random source. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Simulates a plant (1 ms substeps of the same model) under a volts schedule; samples every 8 to 14 ms. Returns the
 *  series the check reads: speed for a velocity plant, position for a position plant. */
function simulate(truth, kind, volts, { seconds = 6, seed = 1, noise = 0, quantum = 0, drop = null } = {}) {
  const rand = rng(seed);
  const out = { t: [], measured: [], volts: [] };
  let v = 0;
  let p = 0;
  let ms = 0;
  while (ms < seconds * 1000) {
    const t = ms / 1000;
    const V = volts(t, p, v);
    let y = kind === 'velocity' ? v : p;
    if (noise) y += (rand() - 0.5) * noise;
    if (quantum) y = Math.round(y / quantum) * quantum;
    if (!drop || !(t >= drop[0] && t < drop[1])) {
      out.t.push(t);
      out.measured.push(y);
      out.volts.push(V);
    }
    const dt = 8 + Math.floor(rand() * 7);
    for (let k = 0; k < dt; k++) {
      const next = stepSpeed(truth, v, V, p, 0.001);
      p += ((v + next) / 2) * 0.001;
      v = next;
    }
    ms += dt;
  }
  return out;
}

const FLY = plantFromGains('flywheel', { kS: 0.2, kV: 0.0045, kA: 0.0009 });
const LIFT = plantFromGains('lift', { kS: 0.15, kV: 0.12, kA: 0.012, kG: 0.45 });
const flyVolts = (t) => (t < 0.5 ? 0 : t < 2.5 ? 9 : t < 4 ? 5.5 : 0);
const liftVolts = (t, p, v) => {
  const sp = t < 0.5 ? 0 : t < 2.5 ? 12 : t < 4.5 ? 4 : 18;
  return Math.max(-10, Math.min(10, 0.45 + 0.9 * (sp - p) - 0.06 * v));
};

// ------------------------------------------------------------------------------------------------- model math

test('plant kinds: spinning types replay, positional types predict, servos are not checked', () => {
  assert.equal(plantKind('flywheel'), 'velocity');
  assert.equal(plantKind('roller'), 'velocity');
  for (const t of ['lift', 'arm', 'turret']) assert.equal(plantKind(t), 'position');
  assert.equal(plantKind('servo'), null);
  assert.equal(plantKind('intake', 'ticks/s'), 'velocity');
  assert.equal(plantKind('intake', 'rpm'), 'velocity');
  assert.equal(plantKind(null, 'in'), 'position');
});

test('models from gains: the gravity kind or the type picks the model; a project arm gets its angle', () => {
  assert.equal(plantFromGains('lift', { kS: 1, kV: 1, kA: 1, kG: 1 }).model, 'elevator');
  assert.equal(plantFromGains('lift', { kS: 1, kV: 1, kA: 1, kG: 1 }, 'NONE').kG, 0);
  assert.equal(plantFromGains('arm', { kV: 1, kA: 1 }).model, 'arm');
  assert.equal(plantFromGains('flywheel', { kV: 1, kA: 1, kG: 3 }).kG, 0);
  const arm = plantFromProject({
    type: 'arm',
    units: 'deg',
    ticksPerUnit: 10,
    calibration: { zeroTicks: 0, encoderSign: 1, horizontalTicks: 900 },
    gains: { kS: 0.1, kV: 0.02, kA: 0.002, kG: 0.5, gravity: 'COSINE' },
  });
  assert.equal(arm.model, 'arm');
  assert.equal(arm.horizontal, 90);
  assert.ok(Math.abs(arm.unitsPerRadian - 180 / Math.PI) < 1e-9);
  assert.ok(Math.abs(gravityVolts(arm, 90) - 0.5) < 1e-12, 'horizontal: all of kG');
  assert.ok(Math.abs(gravityVolts(arm, 180)) < 1e-12, 'straight up: none');
  // revolutions are an angle too; ticks are not (codegen writes no horizontal for them), so kG at every angle
  const armRev = plantFromProject({
    type: 'arm',
    units: 'rev',
    ticksPerUnit: 1000,
    calibration: { zeroTicks: 0, encoderSign: 1, horizontalTicks: 250 },
    gains: { kS: 0.1, kV: 0.02, kA: 0.002, kG: 0.5, gravity: 'COSINE' },
  });
  assert.ok(Math.abs(armRev.unitsPerRadian - 1 / (2 * Math.PI)) < 1e-12);
  assert.ok(Math.abs(gravityVolts(armRev, 0.5)) < 1e-12, 'a quarter turn past horizontal: none');
  const armTicks = plantFromProject({
    type: 'arm',
    units: 'ticks',
    ticksPerUnit: 1,
    calibration: { zeroTicks: 0, encoderSign: 1, horizontalTicks: 900 },
    gains: { kS: 0.1, kV: 0.02, kA: 0.002, kG: 0.5, gravity: 'COSINE' },
  });
  assert.equal(armTicks.horizontal, undefined);
  assert.equal(gravityVolts(armTicks, 2000), 0.5);
  // without the Horizontal mark, kG at every angle (as the robot's KineticGains does before cosineZero)
  assert.equal(gravityVolts(plantFromGains('arm', { kV: 1, kA: 1, kG: 0.5 }), 180), 0.5);
});

test('project entries: readable gains only', () => {
  assert.equal(asProjectMechanism(null), null);
  assert.equal(asProjectMechanism({ type: 'lift' }), null);
  const e = asProjectMechanism({ type: 'lift', units: 'in', ticksPerUnit: 112.4, calibration: null, gains: { kS: 0.1, kV: 'x', kA: 0.01, kG: 0.5, gravity: 'STATIC', source: 'fit' } });
  assert.equal(e.gains.kV, 0);
  assert.equal(e.gains.source, 'fit');
  assert.match(plantProblem(plantFromProject(e)), /kV above zero/);
});

test('the model needs kV and kA above zero', () => {
  assert.equal(plantProblem(LIFT), null);
  assert.match(plantProblem(plantFromGains('lift', { kS: 0.1, kG: 0.4 })), /kV and kA above zero.*Measure automatically/);
  assert.match(plantProblem(plantFromGains('lift', { kV: 0.1 })), /kA above zero/);
  const r = checkModel({ t: [0, 1], measured: [0, 0], volts: [0, 0] }, 'position', plantFromGains('lift', { kV: 0.1 }));
  assert.equal(r.ok, false);
  assert.equal(r.code, 'no-model');
});

test('stepping: exact linear part, static friction holds and stops without reversing', () => {
  const m = plantFromGains('roller', { kS: 0.5, kV: 0.1, kA: 0.05 });
  // within kS from rest: stays at rest
  assert.equal(stepSpeed(m, 0, 0.4, 0, 0.02), 0);
  // steady state: (V − kS) / kV
  let v = 0;
  for (let i = 0; i < 2000; i++) v = stepSpeed(m, v, 5.5, 0, 0.01);
  assert.ok(Math.abs(v - 50) < 1e-6, `steady speed ${v}`);
  // coasting to a stop: never reverses
  for (let i = 0; i < 500; i++) v = stepSpeed(m, v, 0, 0, 0.01);
  assert.equal(v, 0);
  // one exact step equals many small steps
  const big = stepSpeed(m, 10, 3, 0, 0.1);
  let small = 10;
  for (let i = 0; i < 1000; i++) small = stepSpeed(m, small, 3, 0, 0.0001);
  assert.ok(Math.abs(big - small) < 1e-3, `${big} vs ${small}`);
  // a lift holds against gravity within kS of kG
  assert.equal(stepSpeed(LIFT, 0, 0.5, 0, 0.02), 0);
});

// ------------------------------------------------------------------------------------------------- series and gaps

test('aligning: each measured sample with the newest volts at or before it', () => {
  const s = alignSeries([0, 0.01, 0.02, 0.03, 0.04], [5, null, 6, 7, null], [null, 1, null, 2, 3]);
  assert.deepEqual(s, { t: [0.02, 0.03], measured: [6, 7], volts: [1, 2] });
});

test('Wi-Fi gaps: link lost to back (or the end), and slow round trips', () => {
  const marks = [
    { t: 2, data: { event: 'linkLost' } },
    { t: 3.5, data: { event: 'linkBack', downMs: 1500 } },
    { t: 4, data: { event: 'fault' } },
    { t: 7, data: { event: 'linkBack', downMs: 500 } },
    { t: 9, data: { event: 'linkLost' } },
  ];
  const latency = { t: [1, 5, 6], ms: [8, MISSED_PONG_MS, 40] };
  const gaps = linkGaps({ marks, latency, endS: 10 });
  // the slow round trip (3 to 5 s) overlaps the first lost link (2 to 3.5 s): merged, the first reason kept
  assert.deepEqual(
    gaps.map((g) => [g.start, g.end, g.why]),
    [
      [2, 5, 'link'],
      [6.5, 7, 'link'],
      [9, 10, 'link'],
    ],
  );
  assert.equal(inGap(gaps, 4.5), true);
  assert.equal(inGap(gaps, 5.5), false);
  assert.deepEqual(mergeGaps([{ start: 2, end: 1, why: 'link' }]), []);
  assert.deepEqual(sampleGaps([0, 0.1, 0.2, 0.2 + MAX_SAMPLE_GAP_S + 0.01]).length, 1);
});

test('segments: split at gaps and at stretches with no samples, never across them', () => {
  const t = [0, 0.01, 0.02, 0.03, 0.5, 0.51, 0.52, 1, 1.01];
  assert.deepEqual(segments(t, []), [[0, 3], [4, 6], [7, 8]]);
  assert.deepEqual(segments(t, [{ start: 0.505, end: 0.515, why: 'link' }]), [[0, 3], [4, 4], [6, 6], [7, 8]]);
  // a gap between two samples that are close in time still splits
  assert.deepEqual(segments([0, 0.01, 0.02, 0.03], [{ start: 0.012, end: 0.018, why: 'latency' }]), [[0, 1], [2, 3]]);
});

// ------------------------------------------------------------------------------------------------- the check

test('velocity plant: the true model replays the run (R² near 1); a wrong kV does not', () => {
  const s = simulate(FLY, 'velocity', flyVolts, { noise: 20 });
  const good = checkModel(s, 'velocity', FLY);
  assert.equal(good.ok, true, good.reason);
  assert.ok(good.r2 > 0.98, `R² ${good.r2}`);
  assert.equal(good.segments, 1);
  assert.ok(good.n > 300);
  const wrong = checkModel(s, 'velocity', { ...FLY, kV: FLY.kV * 1.5 });
  assert.ok(good.r2 - wrong.r2 > 0.2, `wrong kV R² ${wrong.r2}`);
});

test('position plant: one step ahead with the true model (R² near 1); a wrong kV or kG falls', () => {
  const s = simulate(LIFT, 'position', liftVolts, { quantum: 0.02 });
  const good = checkModel(s, 'position', LIFT);
  assert.equal(good.ok, true, good.reason);
  assert.ok(good.r2 > 0.97, `R² ${good.r2}`);
  // each prediction lands one step after its start
  const k = good.model.findIndex(Number.isFinite);
  assert.ok(good.t[k] - good.t[0] >= PREDICT_STEP_S - 1e-9);
  const wrongKv = checkModel(s, 'position', { ...LIFT, kV: LIFT.kV * 2 });
  const wrongKg = checkModel(s, 'position', { ...LIFT, kG: 0 });
  assert.ok(good.r2 - wrongKv.r2 > 0.05, `wrong kV R² ${wrongKv.r2}`);
  assert.ok(good.r2 > wrongKg.r2, `no kG R² ${wrongKg.r2}`);
});

test('an arm with its angle: the cosine model predicts better than a constant kG', () => {
  const truth = plantFromGains('arm', { kS: 0.1, kV: 0.02, kA: 0.002, kG: 0.8 }, 'COSINE', { horizontal: 0, unitsPerRadian: 180 / Math.PI });
  const volts = (t, p, v) => {
    const sp = t < 0.5 ? 0 : t < 2.5 ? 80 : t < 4.5 ? 20 : 120;
    return Math.max(-8, Math.min(8, 0.8 * Math.cos((p * Math.PI) / 180) + 0.08 * (sp - p) - 0.004 * v));
  };
  const s = simulate(truth, 'position', volts, { quantum: 0.1 });
  const good = checkModel(s, 'position', truth);
  const flat = checkModel(s, 'position', { ...truth, horizontal: null });
  assert.ok(good.r2 > 0.95, `R² ${good.r2}`);
  assert.ok(good.r2 > flat.r2, `${good.r2} vs constant kG ${flat.r2}`);
});

test('Wi-Fi gaps are left out and never bridged', () => {
  // the link drops for 1.5 s while the volts change; the laptop sees no samples then
  const s = simulate(FLY, 'velocity', flyVolts, { drop: [1.5, 3] });
  const gaps = linkGaps({ marks: [{ t: 1.5, data: { event: 'linkLost' } }, { t: 3, data: { event: 'linkBack', downMs: 1500 } }], endS: 6 });
  const r = checkModel(s, 'velocity', FLY, { gaps });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.r2 > 0.99, `R² ${r.r2}`);
  assert.equal(r.segments, 2);
  assert.ok(Math.abs(r.gapSeconds - 1.5) < 0.05, `gap ${r.gapSeconds}`);
  // nothing compared inside the gap, and the replay starts again from the measured speed after it
  r.t.forEach((t, i) => assert.ok(!(r.used[i] && t > 1.5 && t < 3)));
  const after = r.t.findIndex((t) => t >= 3);
  assert.equal(r.model[after], r.speed[after]);
  // samples the laptop did get inside a slow round trip are left out too
  const full = simulate(FLY, 'velocity', flyVolts);
  const slow = checkModel(full, 'velocity', FLY, { gaps: linkGaps({ latency: { t: [3], ms: [MISSED_PONG_MS + 500] }, endS: 6 }) });
  assert.ok(slow.gapSamples > 100, `${slow.gapSamples} samples in the gap`);
  full.t.forEach((t, i) => assert.ok(!(slow.used[i] && t > 0.5 && t < 3)));
});

test('only samples while the mechanism did something count, and too few are refused', () => {
  // a lift that sits still with no volts: nothing to compare
  const still = { t: [], measured: [], volts: [] };
  for (let i = 0; i < 500; i++) {
    still.t.push(i * 0.01);
    still.measured.push(0);
    still.volts.push(0);
  }
  const r = checkModel(still, 'position', LIFT);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'too-few');
  assert.match(r.reason, /Too few samples while the mechanism moved: 0 of the 30/);
  assert.ok(ACTIVE_VOLTS > 0);
});

// ------------------------------------------------------------------------------------------------- sessions

test('verdicts: matches, loose, does not match, and Something changed across sessions with the same gains', () => {
  assert.equal(modelVerdict(0.95).level, 'ok');
  assert.equal(modelVerdict(0.7).level, 'warn');
  assert.equal(modelVerdict(0.2).level, 'fail');
  const key = gainsKey(LIFT);
  const earlier = [
    { id: 'b', startedAt: 2, r2: 0.97, gains: key },
    { id: 'a', startedAt: 1, r2: 0.99, gains: key },
  ];
  const v = modelVerdict(0.97 - R2_DROP, earlier);
  assert.equal(v.changed, true);
  assert.equal(v.title, SOMETHING_CHANGED);
  assert.match(v.title, /^Something changed: re-run .Measure automatically.$/);
  assert.match(v.detail, /fell from 0\.98 .* to 0\.87/);
  assert.equal(modelVerdict(0.93, earlier).changed, false);
  assert.equal(r2Text(-0.4), 'below 0');
  assert.equal(r2Text(NaN), 'not available');
});

test('session history: same recording replaced, other gains not compared, oldest dropped', () => {
  const k1 = gainsKey(LIFT);
  const k2 = gainsKey({ ...LIFT, kV: 0.2 });
  assert.notEqual(k1, k2);
  assert.equal(gainsKey({ ...LIFT, kV: 0.12000001 }), k1, 'rounded to 4 significant digits');
  let h = [];
  h = addSession(h, { id: 'x', startedAt: 10, r2: 0.9, gains: k1 });
  h = addSession(h, { id: 'x', startedAt: 10, r2: 0.95, gains: k1 });
  h = addSession(h, { id: 'w', startedAt: 5, r2: 0.99, gains: k1 });
  h = addSession(h, { id: 'v', startedAt: 7, r2: 0.98, gains: k2 });
  assert.deepEqual(h.map((s) => s.id), ['w', 'v', 'x']);
  const cur = { id: 'y', startedAt: 20, gains: k1 };
  assert.deepEqual(earlierSessions(h, cur).map((s) => s.id), ['x', 'w']);
  assert.deepEqual(earlierSessions(h, { ...cur, startedAt: 6 }).map((s) => s.id), ['w']);
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, startedAt: i, r2: 0.9, gains: k1 })).reduce((acc, s) => addSession(acc, s, 20), []);
  assert.equal(many.length, 20);
  assert.equal(many[0].id, 's10');
});

// ------------------------------------------------------------------------------------------------- recordings

test('recorded mechanisms: groups with measured and applied volts, with their gains and type', () => {
  const topics = [
    { name: 'Lift/Setpoint', meta: { role: 'setpoint', group: 'Lift', units: 'in', mech: { type: 'lift', units: 'in' } } },
    { name: 'Lift/Measured', meta: { role: 'measured', group: 'Lift', units: 'in' } },
    { name: 'Lift/AppliedVolts', meta: { role: 'appliedVolts', group: 'Lift', units: 'V' } },
    { name: 'Lift/kV', meta: { role: 'gain', group: 'Lift', gain: 'kV' } },
    { name: 'Lift/kP', meta: { role: 'gain', group: 'Lift', gain: 'kP' } },
    { name: 'Intake/Measured', meta: { role: 'measured', group: 'Intake', units: 'ticks/s' } },
    { name: 'Intake/AppliedVolts', meta: { role: 'appliedVolts', group: 'Intake' } },
    { name: 'Claw/Measured', meta: { role: 'measured', group: 'Claw', mech: { type: 'servo' } } },
    { name: 'Claw/AppliedVolts', meta: { role: 'appliedVolts', group: 'Claw' } },
    { name: 'Arm/Measured', meta: { role: 'measured', group: 'Arm' } },
    { name: 'Robot/Battery', meta: { units: 'V' } },
  ];
  const m = recordedMechanisms(topics);
  assert.deepEqual(m.map((x) => [x.name, x.kind, x.type]), [
    ['Intake', 'velocity', null],
    ['Lift', 'position', 'lift'],
  ]);
  assert.deepEqual(m[1].gainTopics, { kV: 'Lift/kV' });
  assert.equal(speedUnits('in', 'position'), 'in/s');
  assert.equal(speedUnits('ticks/s', 'velocity'), 'ticks/s');
});

/** The viewer's pipeline over a fixture recording (ModelCheck.tsx does the same with the project's gains first). */
function checkFixture(file) {
  const rec = parseRecording(file, readFileSync(join(FIXTURES, file), 'utf8'));
  assert.equal(rec.badLines, 0);
  const infos = new Map();
  for (const { m } of rec.entries) if (m.t === 'topics' || m.t === 'announce') for (const t of m.topics) infos.set(t.name, t);
  const gaps = linkGaps({ marks: rec.marks, endS: rec.durationMs / 1000 });
  const out = {};
  for (const mech of recordedMechanisms([...infos.values()])) {
    const names = Object.keys(mech.gainTopics);
    const d = extractSeries(rec, [mech.measured, mech.volts, ...names.map((g) => mech.gainTopics[g])]);
    const gains = {};
    names.forEach((g, i) => {
      for (const v of d.columns[2 + i]) if (v != null) gains[g] = v;
    });
    const model = plantFromGains(mech.type, gains);
    out[mech.name] = { mech, model, gaps, result: checkModel(alignSeries(d.times, d.columns[0], d.columns[1]), mech.kind, model, { gaps }) };
  }
  return out;
}

test('fixture recordings: the model matches, then a day later it changed (same gains), Wi-Fi gap left out', () => {
  const day1 = checkFixture('model-check-recording.jsonl');
  const day2 = checkFixture('model-check-changed.jsonl');
  assert.deepEqual(Object.keys(day1), ['Flywheel', 'Lift']);
  assert.equal(day1.Flywheel.mech.kind, 'velocity');
  assert.equal(day1.Lift.mech.kind, 'position');
  assert.equal(day1.Lift.model.model, 'elevator');
  for (const name of ['Flywheel', 'Lift']) {
    const a = day1[name];
    const b = day2[name];
    assert.equal(a.result.ok, true, a.result.reason);
    assert.equal(b.result.ok, true, b.result.reason);
    assert.ok(a.result.r2 >= 0.95, `${name} day 1 R² ${a.result.r2}`);
    assert.deepEqual(a.gaps.map((g) => [g.start, g.end]), [[6, 7.4]]);
    assert.equal(a.result.segments, 2);
    assert.equal(gainsKey(a.model), gainsKey(b.model));
    const earlier = [{ id: 'day1', startedAt: 1, r2: a.result.r2, gains: gainsKey(a.model) }];
    const v = modelVerdict(b.result.r2, earlierSessions(earlier, { id: 'day2', startedAt: 2, gains: gainsKey(b.model) }));
    assert.equal(v.changed, true, `${name}: ${a.result.r2} then ${b.result.r2}`);
    assert.equal(modelVerdict(a.result.r2).level, 'ok');
  }
});
