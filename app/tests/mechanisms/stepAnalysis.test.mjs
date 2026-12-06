// Remembered stats, Analyze step, Compare runs, the feedforward overlay, and gain marks from the tuner's send path
// (plan item 10 S29; MECHANISM-TOOLS-SPEC §4.6.2-§4.6.4). The UI modules are bundled with esbuild into a fresh OS temp
// folder and run in node: pages/logs/StepAnalysis.tsx (mechanisms with a setpoint and a measured topic, one run per
// step and per OpMode START, the overlay aligned at the step as % of the step, the compare table with its best value in
// words), the Recording viewer's mount line, widgets/special/TunerWidgets.tsx (the stats kept with a Remember set),
// tuning/ResponseGraph.tsx (the RMS and suggestion words), widgets/basic/graphPresets.ts (the overlay series flag), and
// tuning/GainEditor.tsx tuneValue (a `gain` mark once the robot accepts a tunable or gain topic change). Recordings are
// the audit fixture (tests/fixtures/logs/model-check-recording.jsonl) and synthetic series; no team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { parseRecording } from '../../src/pages/logs/recording.ts';
import { PRESET_LINES, hasOverlay, presetOverlay } from '../../src/widgets/basic/graphPresets.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
const FIXTURE = 'tests/fixtures/logs/model-check-recording.jsonl';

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
  globalThis.getComputedStyle ??= () => ({ getPropertyValue: () => '' });
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.dispatchEvent ??= () => true;
  globalThis.requestAnimationFrame ??= (fn) => setTimeout(() => fn(performance.now()), 0);
  globalThis.cancelAnimationFrame ??= (h) => clearTimeout(h);
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  globalThis.WebSocket ??= class {
    static OPEN = 1;
    send() {}
    close() {}
  };
  // the robot store's timers and the toast's dismiss timer must not keep the test process alive
  for (const k of ['setInterval', 'setTimeout']) {
    const real = globalThis[k];
    globalThis[k] = (...a) => {
      const t = real(...a);
      t?.unref?.();
      return t;
    };
  }
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-stepanalysis-'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        // paths relative to resolveDir, so the bundle holds one copy of each store
        `export * from './src/pages/logs/StepAnalysis.tsx';`,
        `export { rememberStats, rememberedLine } from './src/widgets/special/TunerWidgets.tsx';`,
        `export { rmsText, changeText, sig3 } from './src/tuning/ResponseGraph.tsx';`,
        `export { tuneValue } from './src/tuning/GainEditor.tsx';`,
        `export { useRobot } from './src/robot/store';`,
        `export { tuningMarkSource } from './src/robot/events';`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'stepanalysis.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.svg': 'text', '.png': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
    nodePaths: [path.join(APP, 'node_modules')],
  });
  installBrowserStandIns();
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const fixture = () => parseRecording('model-check-recording.jsonl', read(FIXTURE));
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b} (±${tol})`);

/** A first-order response to setpoint steps: y' = (sp − y) / tau, sampled every dt. */
function firstOrder(steps, { tau = 0.2, dt = 0.01, end = 6 } = {}) {
  const sp = { t: [], v: [] };
  const ms = { t: [], v: [] };
  let y = steps[0][1];
  for (let t = 0; t <= end + 1e-9; t += dt) {
    const target = steps.filter(([at]) => at <= t + 1e-9).pop()[1];
    sp.t.push(Number(t.toFixed(4)));
    sp.v.push(target);
    ms.t.push(Number(t.toFixed(4)));
    ms.v.push(y);
    y += ((target - y) / tau) * dt;
  }
  return { sp, ms };
}

/** A recording with the given entries (lt in ms, starting at 1000). */
function rec(entries, durationMs) {
  return { name: 'synthetic.jsonl', entries, appSeries: [], marks: [], badLines: 0, durationMs };
}

// ------------------------------------------------------------------------------------------------ mechanisms and runs

test('mechanisms: every group with a setpoint and a measured topic, sorted, with the measured units', () => {
  const mechs = M.stepMechanisms(M.recordedTopics(fixture()));
  assert.deepEqual(mechs, [
    { name: 'Flywheel', setpoint: 'Flywheel/Setpoint', measured: 'Flywheel/Measured', units: 'ticks/s' },
    { name: 'Lift', setpoint: 'Lift/Setpoint', measured: 'Lift/Measured', units: 'in' },
  ]);
  // a group with only a measured topic (no setpoint) is not a step mechanism
  assert.deepEqual(M.stepMechanisms([{ name: 'Intake/Speed', meta: { role: 'measured', group: 'Intake' } }]), []);
  assert.deepEqual(M.stepMechanisms([{ name: 'Loose', meta: { role: 'setpoint' } }]), []);
  // a profiled KineticMechanismControl: the setpoint is the profile's moving reference, so the goal is what steps
  const profiled = M.stepMechanisms([
    { name: 'Lift/Setpoint', meta: { role: 'setpoint', group: 'Lift', units: 'in' } },
    { name: 'Lift/Goal', meta: { role: 'goal', group: 'Lift', units: 'in' } },
    { name: 'Lift/Measured', meta: { role: 'measured', group: 'Lift', units: 'in' } },
  ]);
  assert.deepEqual(profiled, [{ name: 'Lift', setpoint: 'Lift/Setpoint', goal: 'Lift/Goal', measured: 'Lift/Measured', units: 'in' }]);
});

test('step setpoint column: the goal only in OpMode runs that send it, the setpoint elsewhere', () => {
  const times = [0, 1, 2, 3, 4, 5, 6, 7];
  const sp = [0, 5, 10, 10, 1, 2, 3, 3];
  const goal = [null, null, null, null, 10, null, null, 20];
  // run A (0 to 4) is unprofiled: no goal sample, so its setpoint steps stay; run B (4 to 8) sends a goal
  const runs = [
    { name: 'A', start: 0, end: 4 },
    { name: 'B', start: 4, end: 8 },
  ];
  assert.deepEqual(M.stepSetpointColumn(times, sp, goal, runs), [0, 5, 10, 10, 10, null, null, 20]);
  // no goal topic: the setpoint as it is
  assert.deepEqual(M.stepSetpointColumn(times, sp, null, runs), sp);
  // no OpMode runs: the whole recording is one run, and it has a goal
  assert.deepEqual(M.stepSetpointColumn(times, sp, goal, []), goal);
  // the unprofiled run still finds its steps (0 to 5 to 10) from the merged column
  const merged = M.columnSeries(times, M.stepSetpointColumn(times, sp, goal, runs));
  assert.deepEqual(merged.v.slice(0, 3), [0, 5, 10]);
});

test('column series: nulls and repeated times are dropped', () => {
  assert.deepEqual(M.columnSeries([0, 0.1, 0.1, 0.2, 0.3], [1, null, 5, 2, NaN]), { t: [0, 0.1, 0.2], v: [1, 5, 2] });
});

test('step runs: one per setpoint step of the fixture lift, each window ending at the next step', async () => {
  const { extractSeries } = await import('../../src/pages/logs/recording.ts');
  const r = fixture();
  const d = extractSeries(r, ['Lift/Setpoint', 'Lift/Measured']);
  const sp = M.columnSeries(d.times, d.columns[0]);
  const ms = M.columnSeries(d.times, d.columns[1]);
  const runs = M.stepRuns(sp, ms);
  assert.deepEqual(
    runs.map((x) => [x.metrics.from, x.metrics.to]),
    [
      [0, 12],
      [12, 22],
      [22, 6],
      [6, 16],
    ],
  );
  for (let i = 0; i + 1 < runs.length; i++) assert.equal(runs[i].end, runs[i + 1].at, 'a window ends at the next step');
  for (let i = 0; i + 1 < runs.length; i++) assert.ok(runs[i].metrics.endAt < runs[i + 1].at, 'the sample at the next step belongs to it');
  for (const x of runs) {
    assert.equal(x.kind, 'step');
    assert.equal(x.steps, 1);
    assert.ok(x.metrics.riseTime > 0, 'the lift reaches 90% of each step');
    assert.ok(Number.isFinite(x.rms) && x.rms > 0);
  }
});

test('step runs: the fixture flywheel settles before each next step (the sample at that step is left out)', async () => {
  const { extractSeries } = await import('../../src/pages/logs/recording.ts');
  const d = extractSeries(fixture(), ['Flywheel/Setpoint', 'Flywheel/Measured']);
  const runs = M.stepRuns(M.columnSeries(d.times, d.columns[0]), M.columnSeries(d.times, d.columns[1]));
  assert.deepEqual(
    runs.map((x) => [x.metrics.from, x.metrics.to]),
    [
      [0, 2000],
      [2000, 1200],
      [1200, 0],
    ],
  );
  for (const x of runs) assert.ok(x.metrics.settling5 > 0, `the step at ${x.at.toFixed(2)} s settles to 5%`);
});

test('step runs: an analytic first-order step gives the textbook 10-90% rise (tau ln 9)', () => {
  const tau = 0.2;
  const { sp, ms } = firstOrder(
    [
      [0, 0],
      [1, 10],
    ],
    { tau },
  );
  const runs = M.stepRuns(sp, ms);
  assert.equal(runs.length, 1);
  near(runs[0].metrics.rise1090, tau * Math.log(9), 0.02, '10-90% rise');
  near(runs[0].metrics.overshootPct, 0, 1e-9, 'no overshoot');
  assert.equal(runs[0].metrics.peakTime, null);
  assert.ok(runs[0].metrics.settling2 > runs[0].metrics.settling5);
});

test('step runs: a small wobble of the setpoint is not a step (2% of its range)', () => {
  const sp = { t: [0, 1, 2, 3], v: [0, 0.01, 100, 100.5] };
  const ms = { t: [0, 1, 2, 3], v: [0, 0, 50, 100] };
  near(M.minStepOf(sp), 2.01, 1e-12);
  assert.equal(M.stepRuns(sp, ms).length, 1);
  assert.equal(M.minStepOf({ t: [0, 1], v: [3, 3] }), 1e-9);
});

test('OpMode runs: from START to its stop, a new run, or the end of the recording', () => {
  const runs = M.opModeRuns(fixture());
  assert.equal(runs.length, 1);
  assert.equal(runs[0].name, 'Mechanism Practice');
  near(runs[0].start, 0.01, 1e-9);
  near(runs[0].end, 10.012, 0.01, 'the fixture never stops: the run ends with the recording');

  const st = (lt, name, state) => ({ lt, m: { t: 'opmodeState', name, state, ts: lt } });
  const r = rec(
    [
      { lt: 1000, m: { t: 'hello' } },
      st(1500, 'Lift Test', 'INIT'),
      st(2000, 'Lift Test', 'RUNNING'),
      st(2000, 'Lift Test', 'RUNNING'), // announced again: the same run
      st(5000, '$Stop$Robot$', 'STOPPED'),
      st(6000, 'Lift Test', 'RUNNING'),
      st(9000, 'Other', 'RUNNING'),
    ],
    11000,
  );
  assert.deepEqual(M.opModeRuns(r), [
    { name: 'Lift Test', start: 1, end: 4 },
    { name: 'Lift Test', start: 5, end: 8 },
    { name: 'Other', start: 8, end: 11 },
  ]);
  assert.deepEqual(M.opModeRuns(rec([], 0)), []);
});

test('START runs: the first step of each run and the RMS error over the whole run', () => {
  const { sp, ms } = firstOrder(
    [
      [0, 0],
      [1, 10],
      [3, 0],
      [4, 20],
    ],
    { end: 6 },
  );
  const runs = M.startRuns(
    [
      { name: 'A', start: 0, end: 3 },
      { name: 'B', start: 3, end: 6 },
      { name: 'C', start: 5.5, end: 6 },
    ],
    sp,
    ms,
  );
  assert.deepEqual(
    runs.map((r) => [r.kind, r.name, r.steps, r.metrics && [r.metrics.from, r.metrics.to]]),
    [
      ['start', 'A', 1, [0, 10]],
      ['start', 'B', 2, [10, 0]],
      ['start', 'C', 0, null],
    ],
  );
  near(runs[1].metrics.endAt, 4, 1e-5, 'the first step of B ends at its second step');
  assert.ok(runs.every((r) => Number.isFinite(r.rms)));
});

// ------------------------------------------------------------------------------------------------ overlay and table

test('overlay at the step: seconds from each step, the response as % of its step', () => {
  const { sp, ms } = firstOrder(
    [
      [0, 0],
      [1, 10],
      [3, 30],
    ],
    { end: 5 },
  );
  const runs = M.stepRuns(sp, ms);
  assert.equal(runs.length, 2);
  const o = M.overlayRuns(runs, ms);
  assert.equal(o.columns.length, 2);
  assert.equal(o.times[0], 0);
  assert.equal(o.columns[0][0], 0, '0% where the first step starts');
  near(o.columns[1][0], 0, 1, 'the second step starts near 0% too, though it starts at 10');
  const last = (col) => col.filter((v) => v != null).pop();
  near(last(o.columns[0]), 100, 1, 'the first run ends at about 100%');
  near(last(o.columns[1]), 100, 1, 'the second run too: steps of any size line up');
});

test('overlay at START: the measurement in its own units, at most OVERLAY_MAX_S of each run', () => {
  const ms = { t: [0, 10, 20, 40, 50], v: [1, 2, 3, 4, 5] };
  const o = M.overlayRuns(
    [
      { id: 'a', kind: 'start', at: 0, end: 100, metrics: null, steps: 0, rms: NaN },
      { id: 'b', kind: 'start', at: 10, end: 100, metrics: null, steps: 0, rms: NaN },
    ],
    ms,
  );
  assert.equal(M.OVERLAY_MAX_S, 30);
  assert.deepEqual(o.times, [0, 10, 20, 30]);
  assert.deepEqual(o.columns, [
    [1, 2, 3, null],
    [2, 3, null, 4],
  ]);
});

test('compare table: one row per stat, the lowest value marked best, no best on a tie or a single value', () => {
  const run = (id, m, rms) => ({ id, kind: 'step', at: 0, end: 1, metrics: m, steps: 1, rms });
  const m = (o) => ({ stepAt: 0, from: 0, to: 10, riseTime: 0.4, rise1090: 0.3, deadTime: 0.02, overshootPct: 5, peakTime: 0.6, settling2: 1, settling5: 0.8, itae: 0.5, steadyErr: 0.1, endAt: 2, ...o });
  const rows = M.compareRows([run('a', m({ overshootPct: 12, settling2: null }), 2), run('b', m({ steadyErr: -0.05 }), 1.5), run('c', null, NaN)], 'in');
  assert.deepEqual(
    rows.map((r) => r.key),
    ['rise1090', 'deadTime', 'overshootPct', 'settling5', 'settling2', 'itae', 'steadyErr', 'rms'],
  );
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.equal(by.overshootPct.best, 1);
  assert.deepEqual(by.overshootPct.texts, ['12.0%', '5.0%', '—']);
  assert.equal(by.rise1090.best, null, 'a tie has no best');
  const shown = M.compareRows([run('a', m({ deadTime: 0.0012 }), 1), run('b', m({ deadTime: 0.0004 }), 2)], '');
  assert.equal(shown.find((r) => r.key === 'deadTime').best, null, '"0.00 s" twice is a tie as shown');
  assert.equal(by.settling2.best, null, 'only one run settled to 2%');
  assert.deepEqual(by.settling2.texts, ['not reached', '1.00 s', 'not reached']);
  assert.equal(by.steadyErr.best, 1, 'the smallest size of the steady error');
  assert.deepEqual(by.steadyErr.texts, ['0.1 in', '0.05 in', '—']);
  assert.equal(by.rms.best, 1);
  assert.deepEqual(by.rms.texts, ['2 in', '1.5 in', '—']);
});

test('run labels and the default picks (the first runs, at most 4)', () => {
  const step = { id: 'step-0', kind: 'step', at: 3.241, end: 5, metrics: { from: 12, to: 22 }, steps: 1, rms: 1 };
  assert.equal(M.runLabel(step, 0), 'Step at 3.2 s (12 → 22)');
  assert.equal(M.runLabel({ ...step, kind: 'start', name: 'Lift Test', at: 0 }, 1), 'START 2: Lift Test at 0.0 s');
  const runs = Array.from({ length: 6 }, (_, i) => ({ id: `r${i}` }));
  assert.deepEqual(M.defaultPicks(runs), ['r0', 'r1', 'r2', 'r3']);
  assert.deepEqual(M.defaultPicks(runs.slice(0, 2)), ['r0', 'r1']);
  assert.equal(M.num3(0.012345), '0.0123');
  assert.equal(M.num3(1234.5), '1235');
  assert.equal(M.num3(NaN), '—');
});

// ------------------------------------------------------------------------------------------------ the viewer

test('the viewer: Step response with Analyze step and Compare runs (closed, with aria-expanded), after the Model check', () => {
  const html = M.renderToStaticMarkup(M.createElement(M.StepAnalysis, { rec: fixture() }));
  assert.match(html, /<h3[^>]*>Step response<\/h3>/);
  assert.match(html, /aria-expanded="false"[^>]*>.*Analyze step<\/button>/s);
  assert.match(html, /Compare runs<\/button>/);
  assert.match(html, /<select[^>]*>.*Flywheel.*Lift.*<\/select>/s, 'a picker for the two mechanisms');
  assert.match(html, /3 steps of Flywheel/);
  // a recording without a setpoint shows nothing
  const none = rec([{ lt: 1000, m: { t: 'topics', topics: [{ name: 'X', type: 'double', meta: { role: 'measured', group: 'G' } }] } }], 10);
  assert.equal(M.renderToStaticMarkup(M.createElement(M.StepAnalysis, { rec: none })), '');

  const viewer = read('src/pages/logs/RecordingViewer.tsx');
  assert.match(viewer, /<ModelCheck rec=\{rec\} \/>\s*\n\s*<StepAnalysis rec=\{rec\} \/>/, 'mounted with one line after the Model check');
  const src = read('src/pages/logs/StepAnalysis.tsx');
  assert.match(src, /RecordingPlot/, 'plots through RecordingPlot (the one marker renderer draws its marks)');
  assert.doesNotMatch(src, /marksPlugin|new uPlot/, 'no second marker renderer');
  assert.match(src, /\(best\)/, 'the best value is said in words, not by color alone');
});

// ------------------------------------------------------------------------------------------------ tuner widgets

test('Remember keeps the step stats: finite numbers, 4 significant digits, none without a step', () => {
  assert.equal(M.rememberStats(null), undefined);
  assert.equal(M.rememberStats({ stepAt: null, riseTime: 0.3, dips: 0 }), undefined, 'no step: nothing to compare');
  const st = M.rememberStats({
    stepAt: 12,
    from: 0,
    to: 1200,
    riseTime: 0.123456,
    overshootPct: 4.04444,
    settlingTime: 0.8,
    steadyErr: -3.21,
    steadyErrPct: -0.27,
    dipPct: null,
    dipRecovery: null,
    dips: 2,
    band: 72,
    rise1090: 0.0912,
    deadTime: 0.02,
    peakTime: null,
    settling2: 1.25,
    settling5: 0.91,
    itae: 12.3456,
  });
  assert.deepEqual(st, { riseTime: 0.1235, rise1090: 0.0912, deadTime: 0.02, overshootPct: 4.044, settlingTime: 0.8, settling5: 0.91, settling2: 1.25, steadyErr: -3.21, itae: 12.35, dips: 2 });
  assert.equal(M.rememberedLine(st, 'ticks/s'), 'rise 0.12 s, overshoot 4.0%, settle 0.80 s, error -3.21 ticks/s, ITAE 12');
  assert.equal(M.rememberedLine(undefined, 'in'), '');
  const src = read('src/widgets/special/TunerWidgets.tsx');
  assert.match(src, /stats\?: RememberedStats/, 'GainSet keeps the stats');
  assert.match(src, /onClick=\{\(\) => remember\(true\)\}/, 'the Remember button stores the stats (both tuners)');
  assert.match(src, /aria-expanded=\{open\}/, 'More stats is a disclosure');
});

test('overlay words: RMS error with its bias, the change from now, and three significant digits', () => {
  const e = (rms, mean, n = 10) => ({ n, rms, mean, maxAbs: rms, t: [], error: [] });
  assert.equal(M.rmsText(e(23.456, 5.12), 10, 'ticks/s'), 'RMS error 23.5 ticks/s over the last 10 s, 5.12 ticks/s fast on average');
  assert.equal(M.rmsText(e(150, -120), 5, 'ticks/s'), 'RMS error 150 ticks/s over the last 5 s, 120 ticks/s slow on average');
  assert.equal(M.rmsText(e(2, 0.01), 5), 'RMS error 2.00 over the last 5 s, no bias');
  assert.equal(M.rmsText(e(NaN, NaN, 0), 5), 'No samples to compare in the last 5 s.');
  assert.equal(M.changeText(0.124), '+12% from now');
  assert.equal(M.changeText(-0.08), '−8% from now');
  assert.equal(M.changeText(0.001), 'same as now');
  assert.equal(M.changeText(undefined), '');
  assert.equal(M.sig3(0.0045234), '0.00452');
  const src = read('src/tuning/ResponseGraph.tsx');
  assert.match(src, /Suggest kV and kA/);
  assert.match(src, /suggestFeedforward\(/, 'fits through the shared fitting module (ffOverlay.ts)');
  assert.match(src, /role="status"/, 'the suggestion is announced');
  assert.match(src, /current: overlay\.current\?\.\(\)/, 'the gains in use are read when the user asks, not at the last render');
  assert.match(src, /No applied volts in the last \$\{windowSec\} s/, 'a window without applied volts says so in words');
});

test('graph presets: the overlay series flag marks the flywheel target, measured speed, and applied volts', () => {
  assert.deepEqual(
    PRESET_LINES.flywheelResponse.map((l) => l.overlay),
    ['target', 'measured', 'volts'],
  );
  assert.equal(hasOverlay('flywheelResponse'), true);
  assert.equal(hasOverlay('mechanismResponse'), false, 'a position graph has no speed overlay');
  const t = (name, role, group) => ({ name, type: 'double', writable: false, meta: { role, group } });
  const topics = Object.fromEntries(
    [t('Launcher/Target', 'setpoint', 'Launcher'), t('Launcher/Speed', 'measured', 'Launcher'), t('Launcher/Volts', 'appliedVolts', 'Launcher'), t('Lift/Volts', 'appliedVolts', 'Lift')].map((x) => [x.name, x]),
  );
  assert.deepEqual(presetOverlay('flywheelResponse', topics, 'Launcher'), { target: 'Launcher/Target', measured: 'Launcher/Speed', volts: 'Launcher/Volts' });
  assert.deepEqual(presetOverlay('flywheelResponse', topics, 'Roller'), { target: '', measured: '', volts: '' }, 'never another group');
  assert.equal(presetOverlay('mechanismResponse', topics, 'Launcher'), null);
});

// ------------------------------------------------------------------------------------------------ gain marks

test('gain marks: a tunable or gain topic change the robot accepts is marked once, with its source', async () => {
  const sent = [];
  let accept = true;
  M.useRobot.setState({
    status: 'connected',
    source: 'live',
    tunableById: { 'Shooter.FLYWHEEL_P': { id: 'Shooter.FLYWHEEL_P', name: 'FLYWHEEL_P', type: 'double', value: 0.0004 } },
    values: { 'Flywheel/kV': 0.004 },
    tune: async (id, value) => {
      sent.push(['tune', id, value]);
      return accept ? { ok: true } : { ok: false, error: 'Out of range.' };
    },
    setTopic: async (name, value) => {
      sent.push(['setTopic', name, value]);
      return accept ? { ok: true } : { ok: false, error: 'Out of range.' };
    },
  });
  const before = M.tuningMarkSource().getMarks().length;
  assert.equal(await M.tuneValue('Shooter.FLYWHEEL_P', 0.0006), true);
  assert.equal(await M.tuneValue('topic:Flywheel/kV', 0.005), true);
  // the same value sent again (a restored set) writes no mark
  M.useRobot.setState({ values: { 'Flywheel/kV': 0.005 } });
  assert.equal(await M.tuneValue('topic:Flywheel/kV', 0.005), true);
  // a refused change writes no mark
  accept = false;
  assert.equal(await M.tuneValue('topic:Flywheel/kV', 0.009), false);
  assert.deepEqual(sent, [
    ['tune', 'Shooter.FLYWHEEL_P', 0.0006],
    ['setTopic', 'Flywheel/kV', 0.005],
    ['setTopic', 'Flywheel/kV', 0.005],
    ['setTopic', 'Flywheel/kV', 0.009],
  ]);
  const marks = M.tuningMarkSource().getMarks().slice(before);
  assert.deepEqual(
    marks.map((m) => [m.kind, m.label, m.data.source]),
    [
      ['gain', 'FLYWHEEL_P 0.00040 → 0.00060', 'tunable'],
      ['gain', 'kV 0.0040 → 0.0050', 'topic'],
    ],
  );
  assert.deepEqual(marks[1].data, { source: 'topic', name: 'kV', before: 0.004, after: 0.005 });
});
