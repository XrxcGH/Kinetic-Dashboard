// "Measure automatically" panel in the Tune step:
// pages/mechanisms/CharacterizePanel.tsx bundled with esbuild into a fresh OS temp folder and run in node.  The panel's
// own helpers on the simulator's known-truth fixtures (the runs it fits, the model per type, the scatter it box-selects
// on, the gains "Use these values" writes, the hold-probe fallback, and the CSV), then the panel rendered with
// react-dom/server (the three one-click cards in order, Reset, the verdicts as icon plus words, the table, and the
// keyboard names), and text checks of the Tune step's embed and the UI audit's visit.  Fixtures are synthetic.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIX = path.join(APP, 'tests', 'fixtures', 'characterize');
const fixture = (file) => JSON.parse(fs.readFileSync(path.join(FIX, file), 'utf8'));
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

function installBrowserStandIns() {
  const anything = () =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : anything()),
      apply: () => anything(),
      construct: () => anything(),
      set: () => true,
    });
  const store = new Map();
  globalThis.window ??= globalThis;
  globalThis.devicePixelRatio ??= 1;
  globalThis.document ??= anything();
  globalThis.localStorage ??= {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.dispatchEvent ??= () => true;
  globalThis.requestAnimationFrame ??= (fn) => setTimeout(() => fn(performance.now()), 0);
  globalThis.cancelAnimationFrame ??= (h) => clearTimeout(h);
  globalThis.WebSocket ??= class {
    static OPEN = 1;
    send() {}
    close() {}
  };
  const realInterval = setInterval;
  globalThis.setInterval = (...a) => {
    const t = realInterval(...a);
    t.unref?.();
    return t;
  };
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-charpanel-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export * from ${src('src/pages/mechanisms/CharacterizePanel.tsx')};`,
        `export { useMechCards, cardKey } from ${src('src/pages/mechanisms/TestCard.tsx')};`,
        `export { createElement, default as ReactModule } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'charpanel.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.svg': 'text' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
  });
  installBrowserStandIns();
  M = createRequire(import.meta.url)(out);
  // lib/canvas.ts's theme-version store has no server snapshot; on the server its client snapshot stands in
  const use = M.ReactModule.useSyncExternalStore;
  M.ReactModule.useSyncExternalStore = (subscribe, get, server) => use(subscribe, get, server ?? get);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ------------------------------------------------------------------------------------------------ fixtures

/** A mechanism as the project holds it, from a fixture's params (calibrated, with soft limits). */
function mechanismFrom(f, gains = {}) {
  const p = f.params;
  const gravity = p.type === 'lift' ? 'STATIC' : p.type === 'arm' ? 'COSINE' : 'NONE';
  return {
    version: 2,
    type: p.type,
    motors: p.motors,
    limitSwitch: p.limitSwitch ?? null,
    units: p.units,
    ticksPerUnit: p.ticksPerUnit,
    calibration: p.calibration ? { horizontalTicks: null, measuredAt: '2026-12-05', ...p.calibration } : null,
    limits: p.limits ? { ...p.limits, maxPower: 1 } : null,
    homing: null,
    gains: { kP: 0, kI: 0, kD: 0, kS: 0, kV: 0, kA: 0, kG: 0, gravity, source: 'default', ...gains },
    profile: null,
    setpoints: [],
    physics: { motor: null, motorCount: 1, gearing: 1 },
    output: null,
  };
}

/** A finished card run from a fixture, as the Tune step keeps it (TestCard's CardRun). */
function cardRun(f, ok = true) {
  return {
    test: f.test,
    phase: ok ? 'done' : 'stopped',
    ok,
    message: ok ? null : 'You released the button, so the test stopped.',
    values: f.result?.values ?? {},
    columns: f.columns,
    rows: f.rows,
    fault: null,
    params: f.params,
  };
}

/** A STEP fixture mirrored into the reverse direction (volts and travel negated), standing in for a reverse step. */
function reversed(f) {
  const iv = f.columns.indexOf('appliedVolts');
  const ip = f.columns.indexOf('position');
  const iw = f.columns.indexOf('velocity');
  const start = f.rows[0][ip];
  const rows = f.rows.map((r) => r.map((x, i) => (i === iv || i === iw ? -x : i === ip ? 2 * start - x + 2000 : x)));
  return { ...f, rows };
}

function liftRuns() {
  const ramp = fixture('lift-ramp-dt20.json');
  const step = fixture('lift-step-dt20.json');
  return { ramp, step, k: mechanismFrom(ramp), runs: [{ card: 'charQs', run: cardRun(ramp) }, { card: 'charDynF', run: cardRun(step) }] };
}

const rel = (a, b) => Math.abs(a - b) / Math.abs(b);

// ------------------------------------------------------------------------------------------------ helpers

test('three powered tests in order: the ramp each way (RAMP), then the step forward and in reverse (STEP)', () => {
  assert.deepEqual(
    M.CHAR_CARDS.map((c) => [c.id, c.test, [...c.parts]]),
    [
      ['charQs', 'RAMP', ['quasistatic-forward', 'quasistatic-reverse']],
      ['charDynF', 'STEP', ['dynamic-forward']],
      ['charDynR', 'STEP', ['dynamic-reverse']],
    ],
  );
  assert.deepEqual([...M.TEST_PARTS], ['quasistatic-forward', 'quasistatic-reverse', 'dynamic-forward', 'dynamic-reverse']);
  for (const part of M.TEST_PARTS) assert.match(M.PART_LABELS[part], /^[A-Z][a-z]+ (forward|reverse)$/);
});

test('the model follows the type and the gravity term', () => {
  const g = (type, gravity) => M.charModel({ type, gains: { gravity } });
  assert.equal(g('lift', 'STATIC'), 'elevator');
  assert.equal(g('lift', 'NONE'), 'simple');
  assert.equal(g('arm', 'COSINE'), 'arm');
  assert.equal(g('arm', 'STATIC'), 'elevator');
  assert.equal(g('turret', 'NONE'), 'simple');
  assert.equal(g('flywheel', 'NONE'), 'simple');
  assert.deepEqual(M.modelGains('simple'), ['kS', 'kV', 'kA']);
  assert.deepEqual(M.modelGains('elevator'), ['kS', 'kV', 'kA', 'kG']);
});

test("a run's samples are read with the params it started with, else the mechanism as it is now", () => {
  const { ramp, k } = liftRuns();
  const fromRun = M.sampleParams({ ...ramp.params, ticksPerUnit: 50 }, k);
  assert.equal(fromRun.ticksPerUnit, 50);
  assert.deepEqual(fromRun.limits, { min: 1, max: 28 });
  const fromK = M.sampleParams(null, k);
  assert.equal(fromK.ticksPerUnit, k.ticksPerUnit);
  assert.equal(fromK.type, 'lift');
  assert.deepEqual(fromK.limits, { min: 1, max: 28 });
  assert.equal(M.sampleParams(null, { ...k, ticksPerUnit: null }), null, 'no ticks per unit: nothing to read');
  assert.equal(M.sampleParams(null, { ...k, units: 'ticks', ticksPerUnit: null }).ticksPerUnit, 1);
});

test('only finished runs are fitted: a run stopped by letting go, or one with no samples, is left out', () => {
  const { ramp, step, k } = liftRuns();
  const recs = M.charRecordings(
    [
      { card: 'charQs', run: cardRun(ramp) },
      { card: 'charDynF', run: cardRun(step, false) },
      { card: 'charDynR', run: { ...cardRun(step), columns: null, rows: [] } },
    ],
    k,
  );
  assert.deepEqual(recs.map((r) => r.id), ['charQs']);
  assert.equal(M.measure([], k), null);
});

test('lift ramp and step: kS, kV, and kG within 5% of the truth, kA within 25% or flagged, and every part reported', () => {
  const { ramp, k, runs } = liftRuns();
  const m = M.measure(M.charRecordings(runs, k), k);
  const t = ramp.truth;
  assert.equal(m.model, 'elevator');
  assert.ok(m.fit.ok, m.fit.reason ?? '');
  assert.equal(m.diag.refusal, null);
  for (const g of ['kS', 'kV', 'kG']) assert.ok(rel(m.fit[g].value, t[g]) < 0.05, `${g} ${m.fit[g].value} vs ${t[g]}`);
  assert.ok(rel(m.fit.kA.value, t.kA) < 0.25 || m.diag.kAUnreliable, `kA ${m.fit.kA.value} vs ${t.kA}`);
  const st = M.partStatus(m.prepared);
  assert.ok(st['quasistatic-forward'].kept > 0 && st['quasistatic-reverse'].kept > 0 && st['dynamic-forward'].kept > 0);
  assert.equal(st['dynamic-reverse'], null, 'not run yet');
  // every verdict is an icon plus words
  assert.ok(m.diag.verdicts.length >= 4);
  for (const v of m.diag.verdicts) {
    assert.ok(['check', 'alert', 'stopSign', 'info'].includes(v.icon), v.id);
    assert.ok(v.text.length > 5, v.id);
  }
});

test('all four parts (a flywheel step mirrored for the reverse) are fitted together', () => {
  const ramp = fixture('flywheel-ramp-dt20.json');
  const step = fixture('flywheel-step-dt20.json');
  const k = mechanismFrom(ramp);
  const runs = [
    { card: 'charQs', run: cardRun(ramp) },
    { card: 'charDynF', run: cardRun(step) },
    { card: 'charDynR', run: cardRun(reversed(step)) },
  ];
  const recs = M.charRecordings(runs, k);
  assert.deepEqual(recs.map((r) => r.id), ['charQs', 'charDynF', 'charDynR']);
  const m = M.measure(recs, k);
  assert.ok(m.fit.ok, m.fit.reason ?? '');
  const st = M.partStatus(m.prepared);
  for (const part of M.TEST_PARTS) assert.ok(st[part]?.kept > 0, part);
  assert.ok(!m.diag.verdicts.some((v) => v.id === 'one-direction'), 'both directions ran');
  for (const g of ['kV']) assert.ok(rel(m.fit[g].value, ramp.truth[g]) < 0.05, `${g} ${m.fit[g].value}`);
});

test('arm and flywheel fit with their own models (arm gravity from the Horizontal mark; flywheel without kG)', () => {
  const armRamp = fixture('arm-ramp-dt20.json');
  const ka = mechanismFrom(armRamp);
  const ma = M.measure(M.charRecordings([{ card: 'charQs', run: cardRun(armRamp) }, { card: 'charDynF', run: cardRun(fixture('arm-step-dt20.json')) }], ka), ka);
  assert.equal(ma.model, 'arm');
  assert.ok(ma.fit.ok, ma.fit.reason ?? '');
  assert.ok(rel(ma.fit.kG.value, armRamp.truth.kG) < 0.1, `arm kG ${ma.fit.kG.value}`);

  const flyRamp = fixture('flywheel-ramp-dt20.json');
  const kf = mechanismFrom(flyRamp);
  const mf = M.measure(M.charRecordings([{ card: 'charQs', run: cardRun(flyRamp) }, { card: 'charDynF', run: cardRun(fixture('flywheel-step-dt20.json')) }], kf), kf);
  assert.equal(mf.model, 'simple');
  assert.ok(mf.fit.ok, mf.fit.reason ?? '');
  assert.ok(rel(mf.fit.kV.value, flyRamp.truth.kV) < 0.05, `flywheel kV ${mf.fit.kV.value} vs ${flyRamp.truth.kV}`);
  const w = M.gainsToWrite(mf);
  assert.equal(w.kG, undefined, 'a flywheel has no kG to write');
  assert.deepEqual(mf.chosen.compare.map((r) => r.gain), ['kS', 'kV', 'kA']);
});

test('the scatter: speed against the volts that went to speed, one line for both directions (intercept about kS, slope about kV)', () => {
  const { ramp, k, runs } = liftRuns();
  const m = M.measure(M.charRecordings(runs, k), k);
  const pts = M.scatterPoints(m.prepared, m.fit);
  assert.equal(pts.x.length, m.fit.rows.length);
  assert.equal(new Set(pts.ids).size, pts.ids.length, 'one id per point');
  assert.ok(pts.x.every((x) => x >= 0));
  // least squares through the quasistatic points
  const qs = pts.ids.map((id, i) => [id, i]).filter(([id]) => id.startsWith('charQs:')).map(([, i]) => i);
  const n = qs.length;
  const mx = qs.reduce((s, i) => s + pts.x[i], 0) / n;
  const my = qs.reduce((s, i) => s + pts.y[i], 0) / n;
  const sxy = qs.reduce((s, i) => s + (pts.x[i] - mx) * (pts.y[i] - my), 0);
  const sxx = qs.reduce((s, i) => s + (pts.x[i] - mx) ** 2, 0);
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  assert.ok(rel(slope, ramp.truth.kV) < 0.1, `slope ${slope}`);
  assert.ok(Math.abs(intercept - ramp.truth.kS) < 0.1, `intercept ${intercept}`);
});

test('box-select: the plot mask becomes an exclusion set of sample ids, and the fit reruns without them', () => {
  const { k, runs } = liftRuns();
  const recs = M.charRecordings(runs, k);
  const m = M.measure(recs, k);
  const pts = M.scatterPoints(m.prepared, m.fit);
  const mask = pts.ids.map((_, i) => i % 3 === 0);
  const ex = M.exclusionFromMask(pts.ids, mask);
  assert.equal(ex.size, mask.filter(Boolean).length);
  const m2 = M.measurePrepared(m.prepared, k, { exclude: ex, positionStep: m.positionStep });
  assert.equal(m2.fit.fit.n, m.fit.fit.n - ex.size);
  assert.ok(m2.fit.ok);
  assert.deepEqual(M.exclusionFromMask(pts.ids, []).size, 0);
});

test('"Use these values" writes kS, kV, kA, and kG from the fit (4 significant figures, source fit) and knows when they are in use', () => {
  const { k, runs } = liftRuns();
  const m = M.measure(M.charRecordings(runs, k), k);
  const w = M.gainsToWrite(m);
  assert.deepEqual(Object.keys(w).sort(), ['kA', 'kG', 'kS', 'kV', 'source']);
  assert.equal(w.source, 'fit');
  for (const g of ['kS', 'kV', 'kA', 'kG']) assert.equal(w[g], Number(m.chosen[g].toPrecision(4)), g);
  assert.equal(M.gainsInUse(k, w), false);
  assert.equal(M.gainsInUse({ gains: { ...k.gains, ...w } }, w), true);
});

test('short travel falls back to the hold probe for kS and kG; no fit and no probe writes nothing; a refused run writes nothing', () => {
  const { k, runs } = liftRuns();
  const m = M.measure(M.charRecordings(runs, k), k);
  const pts = M.scatterPoints(m.prepared, m.fit);
  // keep 20 quasistatic rows only: too little travel for a trusted fit
  const keep = new Set(pts.ids.filter((id) => id.startsWith('charQs:')).slice(40, 60));
  const ex = new Set(pts.ids.filter((id) => !keep.has(id)));
  const hold = { kS: 0.31, kG: 1.12 };
  const short = M.measurePrepared(m.prepared, k, { exclude: ex, hold, positionStep: m.positionStep });
  assert.equal(short.diag.useHoldProbe, true);
  assert.ok(short.diag.verdicts.some((v) => v.id === 'hold-probe'));
  const w = M.gainsToWrite(short);
  assert.equal(w.source, 'holdProbe');
  assert.equal(w.kS, 0.31);
  assert.equal(w.kG, 1.12);
  const row = short.chosen.compare.find((r) => r.gain === 'kG');
  assert.equal(row.holdProbe, 1.12);

  const dead = fixture('lift-ramp-encoder-dead-dt20.json');
  const kd = mechanismFrom(dead);
  const md = M.measure(M.charRecordings([{ card: 'charQs', run: cardRun(dead) }], kd), kd);
  assert.ok(md.diag.refusal, 'a dead encoder is refused');
  assert.equal(M.gainsToWrite(md), null);
  assert.equal(md.diag.verdicts[0].level, 'fail');
});

test('CSV: one line per sample with the run, the part, the values in the mechanism units, and used, excluded, or dropped', () => {
  const { k, runs } = liftRuns();
  const m = M.measure(M.charRecordings(runs, k), k);
  const firstKept = m.fit.rows[0].id;
  const csv = M.characterizationCsv(m.prepared, 'in', new Set([firstKept]));
  const lines = csv.trim().split('\n');
  assert.equal(
    lines[0],
    'run,sample,part,t_s,position_in,velocity_in_per_s,acceleration_in_per_s2,volts,applied_volts,hub_velocity_in_per_s,angle_rad,status',
  );
  const total = m.prepared.reduce((s, p) => s + p.samples.length, 0);
  assert.equal(lines.length, total + 1);
  const cols = lines[0].split(',').length;
  for (const l of lines.slice(1)) assert.equal(l.split(',').length >= cols, true);
  assert.ok(lines.some((l) => l.endsWith(',used')));
  assert.ok(lines.some((l) => l.endsWith(',excluded')));
  assert.ok(lines.some((l) => /,dropped: [A-Z]/.test(l)));
  assert.ok(lines.some((l) => l.startsWith('charDynF,')));
  assert.equal(csv.includes('NaN'), false, 'missing values are empty cells');
});

// ------------------------------------------------------------------------------------------------ rendering

const NAME = 'Lift';
const noop = () => {};

/** Server rendering with the cards store's current state as its snapshot (react-dom/server reads the initial state). */
function render(k, open = null) {
  M.useMechCards.setState({ open });
  const init = M.useMechCards.getInitialState();
  const copy = { ...init };
  Object.assign(init, M.useMechCards.getState());
  try {
    return M.renderToStaticMarkup(M.createElement(M.CharacterizePanel, { name: NAME, kinetic: k, onBlocks: true, dispatch: noop, blockedReason: null }));
  } finally {
    Object.assign(init, copy);
  }
}

test('before any run: the head card, the four parts not run yet, and the three cards in order, without Reset or values', () => {
  const { k } = liftRuns();
  M.useMechCards.setState({ runs: {}, owner: null });
  const html = render(k);
  assert.match(html, /Measure automatically/);
  assert.match(html, /kS, kV, kA, and kG/);
  const order = ['charQs', 'charDynF', 'charDynR'].map((id) => html.indexOf(`data-mech-test="${id}"`));
  assert.ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2], 'cards in order');
  assert.equal((html.match(/Not run yet/g) ?? []).length >= 4, true);
  assert.match(html, /Run 1 of 3: slow ramp each way \(quasistatic\)/);
  assert.match(html, /Run 2 of 3: quick step up \(dynamic\)/);
  assert.match(html, /Run 3 of 3: quick step down \(dynamic\)/);
  assert.doesNotMatch(html, /data-mech-char-reset/);
  assert.doesNotMatch(html, /data-mech-char-result/);
  // the robot waits up to 20 s after each run for A: the time names both, and how to skip the wait
  assert.match(read('src/pages/mechanisms/CharacterizePanel.tsx'), /About 30 seconds when you press A on the gamepad after each run.*about 90 seconds in all/);
});

test('an open card waits for the one before it and starts with one click', () => {
  const { k } = liftRuns();
  M.useMechCards.setState({ runs: {}, owner: null });
  const html = render(k, M.cardKey(NAME, 'charDynF'));
  assert.match(html, /Run the slow ramp first\./);
  assert.match(html, /Quick step up/);
});

test('after runs: Reset, the parts used, the scatter with E and I, verdicts as icon plus words, the table, Use these values, and Export CSV', () => {
  const { ramp, step, k } = liftRuns();
  M.useMechCards.setState({
    runs: { [M.cardKey(NAME, 'charQs')]: cardRun(ramp), [M.cardKey(NAME, 'charDynF')]: cardRun(step) },
    owner: null,
  });
  const html = render(k, M.cardKey(NAME, 'charQs'));
  assert.match(html, /data-mech-char-reset/);
  assert.match(html, /Done in this run\. Reset to run it again\./, 'a finished test is refused until Reset');
  assert.match(html, /Quasistatic forward: \d+ of \d+ samples used/);
  assert.match(html, /Dynamic reverse: Not run yet/);
  assert.match(html, /aria-keyshortcuts="E I"/);
  assert.match(html, /press E to exclude or I to include/);
  assert.match(html, /role="img" aria-label="(Pass|Warning|Fail|Note):"/);
  assert.match(html, /<caption class="mx-table-caption">Fitted values<\/caption>/, 'no hold probe yet: no hold-probe column');
  assert.doesNotMatch(html, /<th scope="col">Hold probe<\/th>/);
  assert.match(html, /data-mech-char-use/);
  assert.match(html, /Use these values<\/button>/);
  assert.match(html, /Export CSV/);
  assert.match(html, /LiftMechanism\.java/);
  // with the project's hold-probe values, the table compares them with the fit
  const held = render({ ...k, gains: { ...k.gains, kS: 0.3, kG: 1.1, source: 'holdProbe' } });
  assert.match(held, /<caption class="mx-table-caption">Hold probe and fit<\/caption>/);
  assert.match(held, /<th scope="col">Hold probe<\/th>/);
  assert.match(held, /<th scope="col">Difference<\/th>/);
  M.useMechCards.setState({ runs: {}, open: null, owner: null });
});

test('a flywheel (no gravity term) measures kS, kV, and kA, steps forward and in reverse, and never mentions gravity', () => {
  const ramp = fixture('flywheel-ramp-dt20.json');
  const step = fixture('flywheel-step-dt20.json');
  const k = mechanismFrom(ramp);
  M.useMechCards.setState({
    runs: { [M.cardKey(NAME, 'charQs')]: cardRun(ramp), [M.cardKey(NAME, 'charDynF')]: cardRun(step) },
    owner: null,
  });
  const html = render(k, M.cardKey(NAME, 'charDynR'));
  assert.match(html, /measure kS, kV, and kA together/);
  assert.match(html, /Run 3 of 3: quick step in reverse \(dynamic\)/);
  assert.match(html, /Quick step in reverse/);
  assert.doesNotMatch(html, /gravity/i);
  assert.match(html, /<h3 id="[^"]+" tabindex="-1" class="mx-card-title">Measure automatically/, 'Reset can move the focus to the title');
  M.useMechCards.setState({ runs: {}, open: null, owner: null });
});

// ------------------------------------------------------------------------------------------------ wiring

test('the Tune step embeds the panel for a lift, arm, turret, and flywheel, with the step gate', () => {
  const tune = read('src/pages/mechanisms/TuneStep.tsx');
  assert.match(tune, /import \{ CharacterizePanel \} from '\.\/CharacterizePanel';/);
  const uses = tune.match(/<CharacterizePanel\b[\s\S]*?\/>/g) ?? [];
  assert.equal(uses.length, 2, 'PositionTune (lift, arm, turret) and FlywheelTune');
  assert.match(uses[0], /blockedReason=\{noCal \?\? needsHorizontal\}/);
  assert.match(uses[1], /Type the encoder ticks per wheel turn first\./);
  const position = tune.slice(tune.indexOf('function PositionTune'), tune.indexOf('function DirectionChoice'));
  assert.ok(position.indexOf('<CharacterizePanel') < position.indexOf('<LiveGains'), 'before the live gains');
  const roller = tune.slice(tune.indexOf('function RollerTune'));
  assert.doesNotMatch(roller, /<CharacterizePanel\b/, 'a roller and a servo are not measured');
});

test('the panel sends the robot tests through testParams and writes gains through setGains', () => {
  const src = read('src/pages/mechanisms/CharacterizePanel.tsx');
  assert.match(src, /testParams\(name, k, \{ voltsPerS: v\.voltsPerS, reverse: true \}\)/);
  assert.match(src, /direction: 1 \}\)/);
  assert.match(src, /direction: -1 \}\)/);
  assert.match(src, /dispatch\(\{ type: 'setGains', name, at: nowIso\(\), gains: write \}\)/);
  assert.equal((src.match(/\bpowered\b/g) ?? []).length >= 3, true, 'every test is powered (hold-to-run)');
  assert.doesNotMatch(src, /addEventListener\(['"]keydown/, 'no global key handler: E and I belong to the plot');
});

test('the UI audit visits the panel from visitPage on the Mechanisms page', () => {
  const visits = read('scripts/ui-audit/visit-page.mjs');
  const audit = read('scripts/ui-audit/visits/mechanism-tests.mjs');
  assert.match(audit, /async function visitCharacterize\(page, combo, p\)/);
  assert.match(visits, /if \(p\.id === 'mechanisms'\) await visitCharacterize\(page, combo, p\);/);
  assert.match(audit, /__kineticCharacterize/);
});
