// Flywheel first-order ID and coast-down.
// The pure module tuning/characterize/flywheelId.ts on the simulator's W7 known-truth flywheel fixtures
// (tests/fixtures/characterize/flywheel-step-first-order-dt20, -max-speed-dt20, and -coast-dt20; synthetic): K, τ, kV, and
// kA from STEP and MAX_SPEED, the kP heuristic, the guards (two samples in the window, a negative slope, volts above kS),
// the steady-speed check, and the coast-down a·v + b·v² with the spin-down readout.  Then pages/mechanisms/FlywheelIdCard.tsx
// bundled with esbuild into a fresh OS temp folder and rendered with react-dom/server inside the Measure automatically
// panel (a flywheel only), and text checks of the panel's mount and the UI audit's visit.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
  COAST_PHASE,
  DRIVE_PHASE,
  KP_ALPHA,
  coastDistanceText,
  coastSpeed,
  crossingTime,
  flywheelCoast,
  flywheelFirstOrder,
  flywheelKp,
  mechanismRuns,
  runPhase,
} from '../../src/tuning/characterize/flywheelId.ts';
import { coastTime } from '../../src/tuning/characterize/quadOrigin.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIX = path.join(APP, 'tests', 'fixtures', 'characterize');
const fixture = (file) => JSON.parse(fs.readFileSync(path.join(FIX, file), 'utf8'));
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

/** A finished card run from a fixture, as the Tune step keeps it (TestCard's CardRun). */
function cardRun(f, ok = true) {
  return {
    test: f.test,
    phase: ok ? 'done' : 'stopped',
    ok,
    message: null,
    values: f.result?.values ?? {},
    columns: f.columns,
    rows: f.rows,
    fault: null,
    params: f.params,
  };
}

const near = (got, want, frac, what) =>
  assert.ok(Math.abs(got - want) <= frac * Math.abs(want), `${what}: ${got} is not within ${Math.round(frac * 100)}% of ${want}`);

/** A synthetic run from [tSeconds, appliedVolts, velocityTps, phase] rows (ticks per unit 1). */
function synth(rows, test = 'STEP') {
  return {
    test,
    ok: true,
    columns: ['tNanos', 'power', 'batteryVolts', 'appliedVolts', 'position', 'velocity', 'aux1', 'aux2'],
    rows: rows.map(([t, v, vel, ph]) => [Math.round(t * 1e9), v / 12, 12, v, 0, vel, ph, v]),
    params: { ticksPerUnit: 1 },
    values: {},
  };
}

// ------------------------------------------------------------------------------------------------ first-order ID

test('STEP: K, τ, kV = 1/K, and kA = τ/K recover the plant (kV within 3%, kA within 5%), at steady speed', () => {
  const f = fixture('flywheel-step-first-order-dt20.json');
  const fo = flywheelFirstOrder(cardRun(f), { tpu: null, kS: f.params.gains.kS });
  assert.equal(fo.ok, true, fo.reason ?? '');
  assert.equal(fo.test, 'STEP');
  near(fo.K, f.truth.firstOrder.K, 0.02, 'K');
  near(fo.tau, f.truth.firstOrder.tauS, 0.05, 'τ');
  near(fo.kV, f.truth.kV, 0.03, 'kV');
  near(fo.kA, f.truth.kA, 0.05, 'kA');
  assert.ok(Math.abs(fo.kV * fo.K - 1) < 1e-12 && Math.abs(fo.kA - fo.tau / fo.K) < 1e-12);
  near(fo.volts, f.params.volts, 0.001, 'volts');
  assert.ok(Math.abs(fo.input - (fo.volts - f.params.gains.kS)) < 1e-12, 'the input is the volts less kS');
  assert.equal(fo.steady, true);
  assert.ok(fo.window.length >= 2 && fo.modelR2 > 0.99);
  // only the spin-up is read: the coast rows after it are left out
  assert.equal(fo.samples, f.rows.filter((r) => r[6] === DRIVE_PHASE).length);
});

test('MAX_SPEED: the same ID from the full-power spin-up (kV within 5%, kA within 10%)', () => {
  const f = fixture('flywheel-max-speed-dt20.json');
  const fo = flywheelFirstOrder(cardRun(f), { tpu: f.params.ticksPerUnit, kS: f.params.gains.kS });
  assert.equal(fo.ok, true, fo.reason ?? '');
  assert.equal(fo.test, 'MAX_SPEED');
  near(fo.kV, f.truth.kV, 0.05, 'kV');
  near(fo.kA, f.truth.kA, 0.1, 'kA');
  assert.equal(fo.steady, true);
});

test("the mechanism's ticks per unit wins over the run's, so the values are in the units its gains are in", () => {
  const f = fixture('flywheel-step-first-order-dt20.json');
  const rev = flywheelFirstOrder(cardRun(f), { tpu: null, kS: f.params.gains.kS });
  const ticks = flywheelFirstOrder(cardRun(f), { tpu: 1, kS: f.params.gains.kS });
  near(ticks.K, rev.K * f.params.ticksPerUnit, 1e-9, 'K in ticks/s per V');
  near(ticks.kV, rev.kV / f.params.ticksPerUnit, 1e-9, 'kV per tick/s');
  near(ticks.tau, rev.tau, 1e-9, 'τ does not change');
  assert.equal(M.mechanismTpu({ units: 'ticks', ticksPerUnit: 28 }), 1);
  assert.equal(M.mechanismTpu({ units: 'rev', ticksPerUnit: 28 }), 28);
  assert.equal(M.mechanismTpu({ units: 'rev', ticksPerUnit: null }), null);
});

test('without kS the input is the whole volts, so kV reads high', () => {
  const f = fixture('flywheel-step-first-order-dt20.json');
  const fo = flywheelFirstOrder(cardRun(f), { tpu: 28, kS: 0 });
  assert.equal(fo.ok, true);
  assert.ok(fo.kV > f.truth.kV * 1.05, `kV ${fo.kV} with kS 0`);
});

test('a step cut short of steady speed is flagged (K reads low, so kV reads high)', () => {
  const f = fixture('flywheel-step-first-order-dt20.json');
  const t0 = f.rows[0][0];
  const short = { ...cardRun(f), rows: f.rows.filter((r) => r[6] === DRIVE_PHASE && r[0] - t0 < 2e9) };
  const fo = flywheelFirstOrder(short, { tpu: 28, kS: f.params.gains.kS });
  assert.equal(fo.ok, true);
  assert.equal(fo.steady, false);
  assert.ok(fo.tailRise > 0.03, `tail rise ${fo.tailRise}`);
  assert.ok(fo.K < f.truth.firstOrder.K);
});

test('kP heuristic: τ·α²/K for α from 1 to 10, NaN outside that or without an ID', () => {
  const f = fixture('flywheel-step-first-order-dt20.json');
  const fo = flywheelFirstOrder(cardRun(f), { tpu: 28, kS: f.params.gains.kS });
  const kP = flywheelKp(fo, KP_ALPHA.default);
  assert.ok(Math.abs(kP - (fo.tau * KP_ALPHA.default ** 2) / fo.K) < 1e-12);
  assert.ok(flywheelKp(fo, 6) > kP, 'a faster speed-up asks for more kP');
  assert.ok(Number.isNaN(flywheelKp(fo, 0.5)) && Number.isNaN(flywheelKp(fo, 11)) && Number.isNaN(flywheelKp(fo, NaN)));
  assert.ok(Number.isNaN(flywheelKp({ ok: false, tau: 1, K: 1 }, 3)));
});

test('guard: fewer than two samples between 10% and 80% of the steady speed is refused', () => {
  // a coarse loop: the speed jumps from 0 to 90% between samples
  const rows = [[0, 4, 0, 1], [0.5, 4, 90, 1]];
  for (let i = 0; i < 20; i++) rows.push([1 + i * 0.05, 4, 100, 1]);
  const fo = flywheelFirstOrder(synth(rows), { tpu: null });
  assert.equal(fo.ok, false);
  assert.equal(fo.code, 'window');
  assert.match(fo.reason, /Fewer than 2 samples between 10% and 80%/);
});

test('guard: a speed that falls inside the window (no negative slope) is refused', () => {
  const rows = [[0, 4, 0, 1], [0.1, 4, 70, 1], [0.2, 4, 50, 1], [0.3, 4, 30, 1], [0.4, 4, 20, 1]];
  for (let i = 0; i < 20; i++) rows.push([0.5 + i * 0.05, 4, 100, 1]);
  const fo = flywheelFirstOrder(synth(rows), { tpu: null });
  assert.equal(fo.ok, false);
  assert.equal(fo.code, 'slope');
});

test('guards: volts not above kS, no ticks per unit, and no spin-up rows are refused with a reason', () => {
  const f = fixture('flywheel-step-first-order-dt20.json');
  const low = flywheelFirstOrder(cardRun(f), { tpu: 28, kS: 5 });
  assert.equal(low.code, 'below-ks');
  assert.match(low.reason, /not above kS/);
  const noTpu = flywheelFirstOrder({ ...cardRun(f), params: {} }, { tpu: null });
  assert.equal(noTpu.code, 'no-samples');
  assert.match(noTpu.reason, /ticks per wheel turn/);
  const coastOnly = flywheelFirstOrder({ ...cardRun(f), rows: f.rows.filter((r) => r[6] === COAST_PHASE) }, { tpu: 28 });
  assert.equal(coastOnly.code, 'no-samples');
});

// ------------------------------------------------------------------------------------------------ coast-down

/** A COAST run of a wheel that slows by a·v + b·v² from v0 (units/s), as raw ticks/s at `tpu` ticks per unit. */
function dragCoast(a, b, v0, tpu = 1, seconds = 12, dt = 0.02) {
  const rows = [];
  for (let t = 0; t <= seconds + 1e-9; t += dt) rows.push([t, 0, coastSpeed(a, b, v0, t) * tpu, COAST_PHASE]);
  return synth(rows, 'COAST');
}

test('COAST: a·v + b·v² through the origin, and a spin-down readout near the model and the measured times', () => {
  const [a, b, v0] = [0.3, 0.004, 100];
  const c = flywheelCoast(dragCoast(a, b, v0), { tpu: null });
  assert.equal(c.ok, true, c.reason ?? '');
  near(c.cutSpeed, v0, 0.001, 'cut speed');
  near(c.a, a, 0.05, 'a');
  near(c.b, b, 0.05, 'b');
  assert.ok(c.n >= 5 && c.n <= c.samples);
  assert.ok(c.speedR2 > 0.95, `speed R² ${c.speedR2}`);
  near(c.modelHalfS, coastTime(a, b, v0, v0 / 2), 0.05, 'time to half speed');
  near(c.modelTenthS, coastTime(a, b, v0, v0 / 10), 0.05, 'time to a tenth');
  assert.ok(c.measuredHalfS != null && c.measuredTenthS != null, 'the run coasted below a tenth');
  near(c.modelHalfS, c.measuredHalfS, 0.05, 'model against measured half');
  near(c.modelTenthS, c.measuredTenthS, 0.1, 'model against measured tenth');
  assert.ok(c.modelTenthUnits > 0);
});

test('COAST: a fitted b at or below 0 (rubbing friction, no drag) is refused with a reason and a next step, not shown', () => {
  // the simulator's plant slows by viscous·v + coulomb (no squared term), so its fit comes out with b below 0
  const f = fixture('flywheel-coast-dt20.json');
  const c = flywheelCoast(cardRun(f), { tpu: null });
  assert.equal(c.ok, false);
  assert.equal(c.code, 'no-drag');
  assert.ok(c.b <= 0, `b ${c.b}`);
  assert.match(c.reason, /came out at or below 0/);
  assert.match(c.reason, /Spin it up faster/);
  const tpu = f.params.ticksPerUnit;
  near(c.cutSpeed, f.result.values.cutTps / tpu, 0.02, 'cut speed (the measured times stay)');
  assert.ok(c.measuredHalfS != null && c.measuredTenthS != null, 'the run coasted below a tenth');
  // a wheel that slows at a steady rate (rubbing friction only): refused the same way
  const rows = [];
  for (let t = 0; t <= 9; t += 0.02) rows.push([t, 0, Math.max(0, 100 - 10 * t), COAST_PHASE]);
  const rub = flywheelCoast(synth(rows, 'COAST'), { tpu: null });
  assert.equal(rub.ok, false);
  assert.equal(rub.code, 'no-drag');
});

test('the spin-down distance reads in turns when the turns per unit are known, else in plain units', () => {
  assert.equal(coastDistanceText(260.7, 'rev', null), 'about 261 turns');
  assert.equal(coastDistanceText(3.42, 'rev', null), 'about 3.4 turns');
  assert.equal(coastDistanceText(1, 'rev', null), 'about 1 turn');
  assert.equal(coastDistanceText(7200, 'deg', null), 'about 20 turns');
  assert.equal(coastDistanceText(56000, 'ticks', 28), 'about 2,000 turns');
  assert.equal(coastDistanceText(56000, 'ticks', null), 'about 56,000 encoder ticks');
  assert.equal(coastDistanceText(52.4, 'in', null), 'about 52 inches');
  assert.equal(coastDistanceText(NaN, 'rev', null), 'an unknown distance');
});

test('coastSpeed inverts coastTime, and crossingTime interpolates between samples', () => {
  for (const [a, b] of [[0.3, 0.002], [0.05, 0], [1e-14, 0.01]]) {
    const t = coastTime(a, b, 40, 20);
    near(coastSpeed(a, b, 40, t), 20, 1e-9, `a ${a}, b ${b}`);
  }
  assert.equal(coastSpeed(0.3, 0, 40, 0), 40);
  assert.equal(crossingTime([0, 1, 2], [10, 6, 2], 4), 1.5);
  assert.equal(crossingTime([0, 1], [10, 8], 4), null);
});

test('coast guards: no coast rows, too few fast samples, and a wheel that speeds up are refused', () => {
  const f = fixture('flywheel-coast-dt20.json');
  const none = flywheelCoast({ ...cardRun(f), rows: f.rows.filter((r) => r[6] === DRIVE_PHASE) }, { tpu: null });
  assert.equal(none.code, 'no-samples');
  const few = flywheelCoast(synth([[0, 0, 100, 2], [0.02, 0, 99, 2], [0.04, 0, 98, 2], [0.06, 0, 1, 2]], 'COAST'), { tpu: null });
  assert.equal(few.code, 'too-few');
  const up = [];
  for (let i = 0; i < 30; i++) up.push([i * 0.02, 0, 50 + i * 2 + (i % 3), 2]);
  const faster = flywheelCoast(synth(up, 'COAST'), { tpu: null });
  assert.equal(faster.ok, false);
  assert.equal(faster.code, 'speeds-up');
});

test('runPhase reads one phase in units/s from its own start; mechanismRuns keeps this mechanism\'s finished runs', () => {
  const f = fixture('flywheel-coast-dt20.json');
  const coast = runPhase(f, COAST_PHASE, 28);
  assert.equal(coast.t[0], 0);
  assert.ok(coast.speed.every((s) => s >= 0));
  assert.equal(runPhase({ columns: ['tNanos'], rows: [] }, 1, 28), null);
  const step = cardRun(fixture('flywheel-step-first-order-dt20.json'));
  const runs = {
    'Launcher:charDynF': step,
    'Launcher:charQs': { ...step, test: 'RAMP' },
    'Launcher:other': { ...step, ok: false },
    'Shooter:charDynF': step,
  };
  assert.deepEqual(mechanismRuns(runs, 'Launcher', ['STEP', 'MAX_SPEED']).map((r) => r.key), ['Launcher:charDynF']);
});

// ------------------------------------------------------------------------------------------------ the card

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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-flyid-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { CharacterizePanel } from ${src('src/pages/mechanisms/CharacterizePanel.tsx')};`,
        `export * from ${src('src/pages/mechanisms/FlywheelIdCard.tsx')};`,
        `export { useMechCards, cardKey } from ${src('src/pages/mechanisms/TestCard.tsx')};`,
        `export { createElement, default as ReactModule } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'flyid.entry.ts',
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
  const use = M.ReactModule.useSyncExternalStore;
  M.ReactModule.useSyncExternalStore = (subscribe, get, server) => use(subscribe, get, server ?? get);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const NAME = 'Launcher';
const noop = () => {};

/** The flywheel the fixtures ran on, as the project holds it. */
function flywheel(gains = {}) {
  const p = fixture('flywheel-step-first-order-dt20.json').params;
  return {
    version: 2,
    type: 'flywheel',
    motors: p.motors,
    limitSwitch: null,
    units: p.units,
    ticksPerUnit: p.ticksPerUnit,
    calibration: null,
    limits: null,
    homing: null,
    gains: { kP: 0, kI: 0, kD: 0, kS: p.gains.kS, kV: 0, kA: 0, kG: 0, gravity: 'NONE', source: 'fit', ...gains },
    profile: null,
    setpoints: [],
    physics: { motor: null, motorCount: 1, gearing: 1 },
    output: null,
  };
}

function render(k, runs, open = null, name = NAME) {
  M.useMechCards.setState({ runs, open, owner: null });
  const init = M.useMechCards.getInitialState();
  const copy = { ...init };
  Object.assign(init, M.useMechCards.getState());
  try {
    return M.renderToStaticMarkup(M.createElement(M.CharacterizePanel, { name, kinetic: k, onBlocks: true, dispatch: noop, blockedReason: null }));
  } finally {
    Object.assign(init, copy);
  }
}

test('a flywheel gets the card under Measure automatically: not run yet, and the one-click COAST card', () => {
  const html = render(flywheel(), {});
  assert.match(html, /data-mech-flyid/);
  assert.match(html, /Flywheel speed-up \(first order\)/);
  assert.match(html, /data-mech-flyid-empty/);
  assert.match(html, /data-mech-test="flyCoast"/);
  assert.match(html, /Spin-down \(coast\)/);
  assert.ok(html.indexOf('data-mech-test="charDynR"') < html.indexOf('data-mech-flyid'), 'after the three panel cards');
  assert.doesNotMatch(html, /data-mech-flyid-coast=/);
  const open = render(flywheel(), {}, M.cardKey(NAME, 'flyCoast'));
  assert.match(open, /Spin up and coast/);
  assert.match(open, /Coast time \(s\)/);
});

test('a lift has no flywheel card', () => {
  const k = { ...flywheel(), type: 'lift', gains: { ...flywheel().gains, gravity: 'STATIC' } };
  assert.doesNotMatch(render(k, {}), /data-mech-flyid/);
});

test('after a step and a coast: the values, verdicts as icon plus words, Use kV and kA, the heuristic kP card, and the spin-down', () => {
  const step = cardRun(fixture('flywheel-step-first-order-dt20.json'));
  // a wheel with drag (b > 0), in ticks/s at the flywheel's 28 ticks per turn
  const coast = dragCoast(0.3, 0.004, 100, 28);
  const html = render(flywheel(), { [M.cardKey(NAME, 'charDynF')]: step, [M.cardKey(NAME, 'flyCoast')]: coast });
  assert.match(html, /From run 2: quick step forward\./);
  assert.match(html, /K \(steady speed per volt\)/);
  assert.match(html, /kV = 1\/K/);
  assert.match(html, /kA = τ\/K/);
  assert.match(html, /V\/\(rev\/s\)/);
  assert.match(html, /role="img" aria-label="Pass:"/);
  assert.match(html, /rose like a first-order system/);
  assert.match(html, /Use kV and kA/);
  assert.match(html, /kP starting point \(heuristic\)/);
  assert.match(html, /not a measured value/);
  assert.match(html, /Heuristic kP: [\d.]+ V\/\(rev\/s\)\./);
  assert.match(html, /Use this kP/);
  assert.match(html, /data-mech-flyid-coast/);
  assert.match(html, /slows to half speed in [\d.]+ s and to a tenth in [\d.]+ s, making about [\d,.]+ turns on the way\. Measured: half speed in [\d.]+ s and a tenth in [\d.]+ s\./);
  assert.doesNotMatch(html, /turning [\d.]+ (rev|ticks)/, 'turns, never "turning N ticks"');
  assert.match(html, /The model follows the measured spin-down: R²/);
});

test('a spin-down whose fit finds no drag shows no values: the reason as a Fail verdict, and the measured times', () => {
  const coast = cardRun(fixture('flywheel-coast-dt20.json'));
  const html = render(flywheel(), { [M.cardKey(NAME, 'flyCoast')]: coast });
  assert.match(html, /data-mech-flyid-coast/);
  assert.doesNotMatch(html, /data-mech-flyid-coast-values/, 'no a and b');
  assert.doesNotMatch(html, /the model says/, 'no model times');
  assert.match(html, /data-mech-flyid-readout="true" data-mech-flyid-measured/, 'the measured times are the readout');
  assert.match(html, /role="img" aria-label="Fail:"/);
  assert.match(html, /No spin-down values: The wheel slowed at an almost steady rate/);
  assert.match(html, /data-mech-flyid-measured/);
  assert.match(html, /Measured from [\d.]+ rev\/s with the power off: half speed in [\d.]+ s and a tenth in [\d.]+ s\./);
});

test('two sources get a picker named "Run to read"; the steady one is the default; values in use read In use', () => {
  const step = cardRun(fixture('flywheel-step-first-order-dt20.json'));
  const max = cardRun(fixture('flywheel-max-speed-dt20.json'));
  const runs = { [M.cardKey(NAME, 'flyMax')]: max, [M.cardKey(NAME, 'charDynF')]: step };
  const { sources, pick } = M.firstOrderSources(runs, NAME, flywheel());
  assert.deepEqual(sources.map((s) => s.label), ['Run 2: quick step forward', 'Max speed run']);
  assert.equal(pick, `${NAME}:charDynF`);
  const fo = sources[0].fo;
  const k = flywheel({ kV: Number(fo.kV.toPrecision(4)), kA: Number(fo.kA.toPrecision(4)) });
  const html = render(k, runs);
  assert.match(html, /<span>Run to read<\/span><select/);
  assert.match(html, /<option value="Launcher:charDynF" selected="">Run 2: quick step forward<\/option>/);
  assert.match(html, /In use/);
});

test('a refused or unsteady run says why in words (Fail or Warning), and nothing is offered to write', () => {
  const f = fixture('flywheel-step-first-order-dt20.json');
  const low = render(flywheel({ kS: 5 }), { [M.cardKey(NAME, 'charDynF')]: cardRun(f) });
  assert.match(low, /role="img" aria-label="Fail:"/);
  assert.match(low, /No values: The run/);
  assert.doesNotMatch(low, /Use kV and kA/);
  assert.doesNotMatch(low, /data-mech-flyid-kp/);
  const t0 = f.rows[0][0];
  const short = { ...cardRun(f), rows: f.rows.filter((r) => r[6] === DRIVE_PHASE && r[0] - t0 < 2e9) };
  const html = render(flywheel(), { [M.cardKey(NAME, 'charDynF')]: short });
  assert.match(html, /role="img" aria-label="Warning:"/);
  assert.match(html, /Not at steady speed yet/);
});

test("the kP button never leaves the setup marked untuned: source 'default' becomes 'fit', any other stays", () => {
  assert.deepEqual(M.heuristicKpGains(0.02, 'default'), { kP: 0.02, source: 'fit' });
  assert.deepEqual(M.heuristicKpGains(0.02, 'tuned'), { kP: 0.02, source: 'tuned' });
  assert.deepEqual(M.heuristicKpGains(0.02, 'holdProbe'), { kP: 0.02, source: 'holdProbe' });
});

test('kS 0 adds a note in words', () => {
  const v = M.firstOrderVerdicts(flywheelFirstOrder(cardRun(fixture('flywheel-step-first-order-dt20.json')), { tpu: 28, kS: 0 }));
  assert.ok(v.some((x) => x.id === 'ks' && x.level === 'info' && /kS is 0/.test(x.text)));
});

// ------------------------------------------------------------------------------------------------ wiring

test('the panel mounts the card once, for a flywheel; the UI audit visits it with the fixtures', () => {
  const panel = read('src/pages/mechanisms/CharacterizePanel.tsx');
  assert.equal((panel.match(/<FlywheelIdCard /g) ?? []).length, 1);
  assert.match(panel, /\{spinning && <FlywheelIdCard /);
  const visits = read('scripts/ui-audit/visit-page.mjs');
  const audit = read('scripts/ui-audit/visits/mechanism-tests.mjs');
  assert.match(audit, /async function visitFlywheelId\(page, combo, p\)/);
  assert.match(visits, /if \(p\.id === 'mechanisms'\) await visitFlywheelId\(page, combo, p\);/);
  for (const f of ['flywheel-step-first-order-dt20.json', 'flywheel-coast-dt20.json']) assert.ok(audit.includes(f), f);
});
