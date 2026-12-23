// "Show why" of the Model check (triage K12-11; src/tuning/plantBias.ts): an offline fit names the
// gain that looks off, and only the gains the recording can identify. Truth is synthetic: a known plant simulated here
// (the same model as the Model check), with one gain of the checked model off by 10%. No team's data. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkModel, modelVerdict, plantFromGains, stepSpeed } from '../../src/tuning/plant.ts';
import { ALL_AGREE, CANT_TELL, MIN_ARM_ANGLE_DEG, biasLine, plantBias, verdictWithGains } from '../../src/tuning/plantBias.ts';
import { bundle } from '../fix19/bundle.mjs';

/** A small deterministic random source. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Simulates a plant (1 ms substeps of the model) under a volts schedule, sampled every 8 to 14 ms; returns speed for a
 *  velocity plant and position for a position plant, with optional uniform noise. */
function simulate(truth, kind, volts, { seconds = 30, seed = 1, noise = 0, p0 = 0 } = {}) {
  const rand = rng(seed);
  const out = { t: [], measured: [], volts: [] };
  let v = 0;
  let p = p0;
  let ms = 0;
  while (ms < seconds * 1000) {
    const t = ms / 1000;
    const V = volts(t, p, v);
    let y = kind === 'velocity' ? v : p;
    if (noise) y += (rand() - 0.5) * noise;
    out.t.push(t);
    out.measured.push(y);
    out.volts.push(V);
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

/** Piecewise-constant levels: a new random level every 0.3 to 0.8 s, from `pick`. */
function schedule(seed, pick) {
  const rand = rng(seed);
  const times = [];
  const levels = [];
  let t = 0;
  while (t < 200) {
    times.push(t);
    levels.push(pick(rand));
    t += 0.3 + rand() * 0.5;
  }
  return (x) => {
    let i = 0;
    while (i + 1 < times.length && times[i + 1] <= x) i++;
    return levels[i];
  };
}

const FLY = { kS: 0.2, kV: 0.0045, kA: 0.0009 };
const LIFT = { kS: 0.15, kV: 0.12, kA: 0.012, kG: 0.45 };
const ARM = { kS: 0.1, kV: 0.02, kA: 0.002, kG: 0.5 };
const DEG = { horizontal: 0, unitsPerRadian: 180 / Math.PI };

const fly = (g) => plantFromGains('flywheel', g);
const lift = (g) => plantFromGains('lift', g, 'STATIC');
const arm = (g) => plantFromGains('arm', g, 'COSINE', DEG);

/** Random volts both ways (or one way), 2 to 11 V. */
const flyVolts = (seed, oneWay = false) => {
  const lvl = schedule(seed, (r) => (oneWay || r() < 0.5 ? 1 : -1) * (2 + 9 * r()));
  return (t) => lvl(t);
};
/** A PD controller to random setpoints in [lo, hi], with feedforward for gravity, clipped to ±11 V. */
const tracker = (seed, lo, hi, kP, kD, ff) => {
  const sp = schedule(seed, (r) => lo + (hi - lo) * r());
  return (t, p, v) => Math.max(-11, Math.min(11, ff(p) + kP * (sp(t) - p) - kD * v));
};
const liftVolts = (seed) => tracker(seed, 2, 30, 0.9, 0.04, () => 0.45);
const armVolts = (seed, lo, hi) => tracker(seed, lo, hi, 0.12, 0.004, (p) => 0.5 * Math.cos((p * Math.PI) / 180));

const CASES = [
  { name: 'flywheel', kind: 'velocity', gains: FLY, make: fly, volts: flyVolts(7), noise: 4 },
  { name: 'lift', kind: 'position', gains: LIFT, make: lift, volts: liftVolts(11), noise: 0.004 },
  { name: 'arm', kind: 'position', gains: ARM, make: arm, volts: armVolts(13, -40, 75), noise: 0.05 },
];

function off(gains, gain, factor) {
  return { ...gains, [gain]: gains[gain] * factor };
}

for (const c of CASES) {
  const series = simulate(c.make(c.gains), c.kind, c.volts, { seed: 3, noise: c.noise });
  for (const gain of Object.keys(c.gains)) {
    for (const factor of [1.1, 1 / 1.1]) {
      test(`${c.name}: ${gain} ${factor > 1 ? '10% high' : '10% low'} is named within 3 points, and no other gain`, () => {
        const r = plantBias(series, c.kind, c.make(off(c.gains, gain, factor)));
        assert.equal(r.ok, true, r.reason ?? '');
        assert.deepEqual(r.notIdentifiable, [], JSON.stringify(r.notIdentifiable));
        assert.deepEqual(
          r.named.map((b) => b.gain),
          [gain],
          JSON.stringify(r.named),
        );
        const b = r.named[0];
        assert.equal(b.direction, factor > 1 ? 'high' : 'low');
        const want = (factor - 1) * 100;
        assert.ok(Math.abs(b.percent - want) <= 3, `${gain}: ${b.percent.toFixed(2)}% vs ${want.toFixed(2)}%`);
        assert.match(biasLine(b), new RegExp(`^${gain} looks about \\d+% ${b.direction}\\.$`));
      });
    }
  }
  test(`${c.name}: noise only names nothing`, () => {
    for (const seed of [3, 5, 8]) {
      const s = simulate(c.make(c.gains), c.kind, c.volts, { seed, noise: c.noise * 2 });
      const r = plantBias(s, c.kind, c.make(c.gains));
      assert.equal(r.ok, true, r.reason ?? '');
      assert.deepEqual(r.named, [], `seed ${seed}: ${JSON.stringify(r.named)}`);
    }
  });
}

test('a one-direction run never names kS and says how to check it', () => {
  const s = simulate(fly(FLY), 'velocity', flyVolts(21, true), { seed: 4, noise: 4 });
  for (const model of [fly(FLY), fly(off(FLY, 'kS', 1.5)), fly(off(FLY, 'kS', 0.5)), fly(off(FLY, 'kV', 1.1))]) {
    const r = plantBias(s, 'velocity', model);
    assert.equal(r.ok, true, r.reason ?? '');
    assert.ok(!r.named.some((b) => b.gain === 'kS'), JSON.stringify(r.named));
    const ks = r.notIdentifiable.find((x) => x.gain === 'kS');
    assert.ok(ks, 'kS is listed as not identifiable');
    assert.match(ks.reason, /only one way/);
    assert.equal(ks.howToFix, 'Run it in both directions to check kS.');
  }
  // a kV that is off is still found with kS out of the fit
  const r = plantBias(s, 'velocity', fly(off(FLY, 'kV', 1.1)));
  assert.deepEqual(r.named.map((b) => b.gain), ['kV']);
  // a lift that only went up: neither kS nor kG
  const up = simulate(lift(LIFT), 'position', (t) => 0.85 + 0.35 * Math.sin(t * 1.5) ** 2, { seconds: 12, seed: 2, noise: 0.004 });
  const ru = plantBias(up, 'position', lift(off(LIFT, 'kG', 1.1)));
  assert.ok(!ru.named.some((b) => b.gain === 'kS' || b.gain === 'kG'), JSON.stringify(ru.named));
  assert.ok(ru.notIdentifiable.some((x) => x.gain === 'kG' && /both up and down/.test(x.howToFix)));
});

test('one power level cannot tell kV from kA: neither is named, and the partner is said', () => {
  // one spin-up to one level and a steady run: the acceleration is a straight line in the speed, so kV and kA move
  // together (with kS, since it ran one way)
  const s = simulate(fly(FLY), 'velocity', () => 8, { seconds: 20, seed: 9, noise: 4 });
  for (const gain of ['kV', 'kA']) {
    const r = plantBias(s, 'velocity', fly(off(FLY, gain, 1.1)));
    assert.equal(r.ok, true, r.reason ?? '');
    assert.ok(!r.named.some((b) => b.gain === 'kV' || b.gain === 'kA'), JSON.stringify(r.named));
    const x = r.notIdentifiable.find((b) => b.gain === 'kV' || b.gain === 'kA');
    assert.ok(x, JSON.stringify(r.notIdentifiable));
    assert.match(x.reason, /changed together with/);
  }
});

test('an arm with a narrow angle range does not name kG', () => {
  const s = simulate(arm(ARM), 'position', armVolts(17, -6, 6), { seed: 6, noise: 0.05 });
  for (const factor of [1, 1.1, 1 / 1.1, 1.3]) {
    const r = plantBias(s, 'position', arm(off(ARM, 'kG', factor)));
    assert.equal(r.ok, true, r.reason ?? '');
    assert.ok(!r.named.some((b) => b.gain === 'kG'), `factor ${factor}: ${JSON.stringify(r.named)}`);
    const kg = r.notIdentifiable.find((x) => x.gain === 'kG');
    assert.ok(kg, 'kG is listed as not identifiable');
    assert.match(kg.reason, /turned through only \d+ degrees/);
    assert.equal(kg.howToFix, `Swing the arm through at least ${MIN_ARM_ANGLE_DEG} degrees to check kG.`);
  }
});

test('a gain off by more than 5% with an unclear sign is not checked, so it never reads as within 5%', () => {
  const s = simulate(fly(FLY), 'velocity', flyVolts(7), { seconds: 8, seed: 3, noise: 150 });
  const r = plantBias(s, 'velocity', fly(FLY));
  assert.equal(r.ok, true, r.reason ?? '');
  assert.deepEqual(r.named, []);
  const ks = r.notIdentifiable.find((x) => x.gain === 'kS');
  assert.ok(ks, JSON.stringify(r));
  assert.match(ks.reason, /too noisy/);
  assert.equal(ks.howToFix, 'Record a longer run to check kS.');
  assert.ok(!r.agree.includes('kS'));
});

test('too little motion refuses and lists every gain with a fix', () => {
  const s = simulate(fly(FLY), 'velocity', () => 0, { seconds: 3, seed: 1 });
  const r = plantBias(s, 'velocity', fly(FLY));
  assert.equal(r.ok, false);
  assert.deepEqual(r.notIdentifiable.map((x) => x.gain), ['kS', 'kV', 'kA']);
  assert.deepEqual(r.named, []);
  assert.match(r.notIdentifiable[0].howToFix, /longer run/);
});

test('words: a percent when both gains are above zero, else the suggested value', () => {
  assert.equal(biasLine({ gain: 'kV', percent: 8.2, direction: 'high', suggested: 0.1, stdErr: 0 }), 'kV looks about 8% high.');
  assert.equal(biasLine({ gain: 'kS', percent: null, direction: 'low', suggested: 0.2134, stdErr: 0 }), 'kS looks low: the data suggests about 0.21.');
  assert.equal(CANT_TELL, "The data can't tell which gain is off.");
  assert.match(ALL_AGREE, /within 5%/);
});

const verdictOf = (series, kind, model) => {
  const r = checkModel(series, kind, model);
  assert.equal(r.ok, true, r.reason ?? '');
  return { r2: r.r2, v: verdictWithGains(modelVerdict(r.r2), plantBias(series, kind, model)) };
};

test('verdict: a gain far off is a warning that names it, also when R² is good', () => {
  const s = simulate(lift(LIFT), 'position', liftVolts(11), { seed: 3, noise: 0.004 });
  const { r2, v } = verdictOf(s, 'position', lift(off(LIFT, 'kG', 2.35)));
  assert.ok(r2 >= 0.9, `R² alone says it matches: ${r2}`);
  assert.equal(v.level, 'warn');
  assert.equal(v.title, 'kG looks off');
  assert.match(v.detail, /^kG looks about 13\d% high\. /);
});

test('verdict: noisy recordings of the right gains still match', () => {
  for (const c of CASES) {
    for (const seed of [1, 2, 3, 5, 8, 13]) {
      for (const k of [1, 2, 4]) {
        const s = simulate(c.make(c.gains), c.kind, c.volts, { seed, noise: c.noise * k });
        const { v } = verdictOf(s, c.kind, c.make(c.gains));
        assert.equal(v.title, 'The model matches', `${c.name}, seed ${seed}, noise x${k}: ${v.title} ${v.detail}`);
      }
    }
  }
});

test('verdict: a small error is said, and the model still matches', () => {
  for (const c of CASES) {
    const s = simulate(c.make(c.gains), c.kind, c.volts, { seed: 3, noise: c.noise });
    const { v } = verdictOf(s, c.kind, c.make(off(c.gains, 'kS', 1.1)));
    assert.equal(v.level, 'ok');
    assert.match(v.detail, /kS looks about \d+% high\. That changes the motion only a little\.$/);
  }
});

test('verdict: a worse verdict from R² stays as it is', () => {
  const s = simulate(lift(LIFT), 'position', liftVolts(11), { seed: 3, noise: 0.004 });
  const bias = plantBias(s, 'position', lift(off(LIFT, 'kG', 2.35)));
  for (const v of [modelVerdict(0.7), modelVerdict(0.2)]) assert.equal(verdictWithGains(v, bias), v);
});

test('the row says it without opening Show why', async () => {
  const { mod: M, cleanup } = await bundle('model-verdict', [
    `export { ModelCheck } from './src/pages/logs/ModelCheck.tsx';`,
    `export { parseRecording } from './src/pages/logs/recording.ts';`,
    `export { createElement } from 'react';`,
    `export { renderToStaticMarkup } from 'react-dom/server';`,
  ]);
  try {
    const raw = readFileSync(new URL('../fixtures/logs/model-check-recording.jsonl', import.meta.url), 'utf8');
    const html = (text) => M.renderToStaticMarkup(M.createElement(M.ModelCheck, { rec: M.parseRecording('a.jsonl', text) }));
    assert.match(html(raw), /still describe how the mechanism moved\. Too little steady motion to check the gains/, 'a short recording');
    const topics = raw.split('\n').find((l) => l.includes('"t":"topics"'));
    const lt = JSON.parse(topics).lt;
    const s = simulate(lift(LIFT), 'position', liftVolts(11), { seed: 3, noise: 0.004 });
    const recording = (kG) =>
      [topics, ...s.t.map((t, i) => JSON.stringify({ lt: lt + t * 1000, m: { t: 'values', ts: t * 1000, v: { 'Lift/Measured': s.measured[i], 'Lift/AppliedVolts': s.volts[i], ...(i ? {} : { ...Object.fromEntries(Object.entries({ ...LIFT, kG }).map(([g, x]) => [`Lift/${g}`, x])) }) } } }))].join('\n');
    assert.match(html(recording(LIFT.kG)), /The model matches/);
    const off = html(recording(LIFT.kG * 2.35));
    assert.doesNotMatch(off, /The model matches/);
    assert.match(off, /kG looks off/);
    assert.match(off, /kG looks about 1\d\d% high\./);
  } finally {
    cleanup();
  }
});
