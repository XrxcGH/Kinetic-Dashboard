// Flywheel tools (§4.5 "Counted versus fed"):
// tuning/burst.ts on the simulator's known-truth flywheel fixtures (S21: BURST at 5, 20, and 50 ms, the feed jam, MAX
// SPEED, and EXERCISE), then pages/mechanisms/FlywheelTools.tsx bundled with esbuild into a fresh OS temp folder and
// rendered with react-dom/server (the five cards in order, the burst results card, Counted versus fed as icon plus
// words, the suggested band line, the dip calibration labeled as Kinetic design values with its Write to code rows, and
// the hub PIDF card's label), and text checks of the Tune step's mount and the UI audit's visit.  Fixtures are synthetic.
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
  DIP_THRESHOLD_OF_MEDIAN,
  HUB_F_NUMERATOR,
  REFRACTORY_OF_INTERVAL,
  atSpeedBandJava,
  ballDips,
  burstTrace,
  calibrateDips,
  countDips,
  countedVsFed,
  dipValue,
  guessForm,
  hubPidfFromMaxSpeed,
  maxSpeedTps,
  meanRecoveryS,
  median,
  nameScore,
  readBurst,
  readMaxSpeed,
  switchTimes,
  twoTargetSetpoints,
} from '../../src/tuning/burst.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIX = path.join(APP, 'tests', 'fixtures', 'characterize');
const fixture = (file) => JSON.parse(fs.readFileSync(path.join(FIX, file), 'utf8'));
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

const BURSTS = ['flywheel-burst-dt5.json', 'flywheel-burst-dt20.json', 'flywheel-burst-dt50.json'];
const JAM = 'flywheel-burst-feed-jam-dt20.json';

// ------------------------------------------------------------------------------------------------ BURST result

test('readBurst reads every number of the BURST result, and refuses values that are not a burst', () => {
  const f = fixture('flywheel-burst-dt20.json');
  const b = readBurst(f.result.values);
  assert.ok(b);
  assert.equal(b.setpoint, 40);
  assert.equal(b.setpointTps, 1120);
  assert.equal(b.units, 'rev');
  assert.equal(b.fed, 3);
  assert.equal(b.counted, 3);
  assert.equal(b.perBall.length, 3);
  assert.deepEqual(Object.keys(b.perBall[0]).sort(), ['ball', 'dipPct', 'entryTps', 'intervalS', 'minTps', 'recoveryS', 'startS']);
  assert.equal(b.perBall[0].intervalS, null, 'the first ball has no interval');
  for (const key of ['timeToBandS', 'timeToFirstShotS', 'meanDipPct', 'worstDipPct', 'shotsPerSecond', 'firstShotOvershootPct']) {
    assert.ok(Number.isFinite(b[key]), `${key} is read`);
  }
  assert.ok(b.suggestedBand && b.suggestedBand.belowFrac > 0 && b.suggestedBand.aboveFrac > 0 && b.suggestedBand.floor > 0);
  assert.equal(b.shotCounter, 'Launcher/Shots');
  assert.equal(b.counterDelta, null);
  const r = meanRecoveryS(b);
  assert.ok(r > 0.05 && r < 0.2, `mean recovery ${r} s`);
  assert.equal(readBurst(null), null);
  assert.equal(readBurst({ test: 'MAX_SPEED', peakTps: 2840 }), null);
  assert.equal(readBurst({ setpointTps: 0, setpoint: 0 }), null);
});

test('the suggested band is the KineticMechanismControl line a team pastes', () => {
  assert.equal(atSpeedBandJava({ belowFrac: 0.10714285714285714, aboveFrac: 0.03571428571428571, floor: 2.142857142857143 }), '.atSpeedBand(0.107, 0.0357, 2.14)');
});

// ------------------------------------------------------------------------------------------------ samples

test('burstTrace: feeds from aux2 +k, dips from −k, and the end at the spin-down (aux1 phase 4)', () => {
  for (const file of [...BURSTS, JAM]) {
    const f = fixture(file);
    const tr = burstTrace(f);
    assert.ok(tr, file);
    assert.equal(tr.feeds.length, f.result.values.fed, `${file}: one feed mark per piece fed`);
    assert.equal(tr.dipMarks.length, f.result.values.counted, `${file}: one dip mark per dip counted`);
    const ia = f.columns.indexOf('aux1');
    const t0 = f.rows[0][0];
    const spinDown = f.rows.find((r) => r[ia] === 4);
    assert.ok(Math.abs(tr.endS - (spinDown[0] - t0) / 1e9) < 1e-9, `${file}: ends at the spin-down`);
    assert.ok(tr.feeds.every((x) => x < tr.endS));
  }
  const f = fixture('flywheel-burst-dt20.json');
  const iv = f.columns.indexOf('velocity');
  const flipped = burstTrace({ columns: f.columns, rows: f.rows.map((r) => r.map((x, i) => (i === iv ? -x : x))) });
  assert.deepEqual(flipped.v, burstTrace(f).v, 'a reversed encoder reads the same speeds');
  assert.equal(burstTrace({ columns: ['tNanos'], rows: f.rows }), null);
  assert.equal(burstTrace({ columns: null, rows: [] }), null);
});

test("ballDips: one dip per fed piece, near the plant's truth; a jammed feed shows only ripple", () => {
  for (const file of BURSTS) {
    const f = fixture(file);
    const b = readBurst(f.result.values);
    const dips = ballDips(burstTrace(f), b.setpointTps, b.bandFrac);
    assert.equal(dips.length, 3, file);
    assert.ok(dips.every((d) => d.dipped), `${file}: every feed made a dip`);
    const truth = f.truth.dipAtSetpointFrac * 100;
    for (const d of dips) assert.ok(Math.abs(d.dipPct - truth) < 4, `${file}: dip ${d.dipPct.toFixed(1)}% vs truth ${truth.toFixed(1)}% (hub velocity steps)`);
    assert.ok(dips.every((d) => d.recoveryS > 0 && d.recoveryS < 0.3), `${file}: each recovers`);
  }
  const f = fixture(JAM);
  const b = readBurst(f.result.values);
  const dips = ballDips(burstTrace(f), b.setpointTps, b.bandFrac);
  assert.deepEqual(
    dips.map((d) => d.dipped),
    [true, false, false],
  );
  assert.ok(dips[1].dipPct < b.bandFrac * 100 && dips[2].recoveryS === null);
});

test('a flywheel that shoots in reverse has the same dips, time in band, and calibration', () => {
  for (const file of [...BURSTS, JAM]) {
    const f = fixture(file);
    const v = f.result.values;
    const iv = f.columns.indexOf('velocity');
    const b = readBurst(v);
    const trace = burstTrace(f);
    const back = readBurst({ ...v, setpoint: -v.setpoint, setpointTps: -v.setpointTps });
    assert.equal(back?.setpoint, -40, `${file}: a negative shot speed is a burst`);
    const backTrace = burstTrace({ columns: f.columns, rows: f.rows.map((r) => r.map((x, i) => (i === iv ? -x : x))) });
    const dips = ballDips(backTrace, back.setpointTps, back.bandFrac);
    assert.equal(dips.length, 3);
    assert.deepEqual(dips, ballDips(trace, b.setpointTps, b.bandFrac), file);
    assert.deepEqual(calibrateDips(back, backTrace), calibrateDips(b, trace), file);
  }
});

test('countDips with the band as the threshold and no refractory time counts what the robot counted (5 for 3 fed at 5 ms)', () => {
  for (const file of [...BURSTS, JAM]) {
    const f = fixture(file);
    const b = readBurst(f.result.values);
    const raw = countDips(burstTrace(f), b.setpointTps, { thresholdFrac: b.bandFrac, refractoryS: 0, ignoreS: 0 });
    assert.equal(raw.count, b.counted, file);
  }
  assert.equal(readBurst(fixture('flywheel-burst-dt5.json').result.values).counted, 5);
});

// ------------------------------------------------------------------------------------------------ dip calibration

test('dip calibration: half the median dip, 0.7 × the feed interval, and an ignore window that ends before the first feed', () => {
  for (const file of BURSTS) {
    const f = fixture(file);
    const b = readBurst(f.result.values);
    const tr = burstTrace(f);
    const cal = calibrateDips(b, tr);
    assert.ok(cal, file);
    const dips = ballDips(tr, b.setpointTps, b.bandFrac).map((d) => d.dipPct);
    assert.ok(Math.abs(cal.thresholdPct - DIP_THRESHOLD_OF_MEDIAN * median(dips)) <= 0.05 + 1e-9, `${file}: threshold ${cal.thresholdPct}%`);
    assert.equal(cal.thresholdFrac, cal.thresholdPct / 100);
    assert.ok(Math.abs(cal.thresholdTps - cal.thresholdFrac * b.setpointTps) < 1e-9);
    assert.ok(Math.abs(cal.thresholdUnits - cal.thresholdTps / 28) < 1e-9, 'units per second with 28 ticks per turn');
    assert.ok(Math.abs(cal.feedIntervalS - f.params.intervalS) < 0.05, `${file}: feed interval ${cal.feedIntervalS}`);
    assert.ok(Math.abs(cal.refractoryS - REFRACTORY_OF_INTERVAL * cal.feedIntervalS) <= 0.005 + 1e-9);
    assert.ok(cal.ignoreS >= 1.5 * b.timeToBandS - 1e-9 && cal.ignoreS < tr.feeds[0], `${file}: ignore ${cal.ignoreS} s`);
    assert.equal(cal.dipsUsed, 3);
    assert.equal(cal.recount, 3, `${file}: a counter with these values counts every piece`);
  }
});

test('the 5 ms burst the robot counted as 5 dips calibrates to a counter that counts 3, and the jam still counts 1', () => {
  const f5 = fixture('flywheel-burst-dt5.json');
  const b5 = readBurst(f5.result.values);
  assert.equal(b5.counted, 5);
  assert.equal(calibrateDips(b5, burstTrace(f5)).recount, 3);
  const fj = fixture(JAM);
  const cal = calibrateDips(readBurst(fj.result.values), burstTrace(fj));
  assert.equal(cal.dipsUsed, 1, 'only the first feed made a dip');
  assert.equal(cal.fed, 3);
  assert.equal(cal.recount, 1);
});

test('without samples the robot table stands in; no dip at all gives no calibration', () => {
  const b = readBurst(fixture('flywheel-burst-dt20.json').result.values);
  const cal = calibrateDips(b, null);
  assert.ok(cal);
  assert.equal(cal.recount, null);
  assert.equal(cal.feedIntervalS, 1, "the result's intervalS");
  assert.equal(calibrateDips({ ...b, perBall: [] }, null), null);
});

test('Write to code values: each form, whole numbers for integer fields, and a form guessed from the name and units', () => {
  const cal = calibrateDips(readBurst(fixture('flywheel-burst-dt20.json').result.values), burstTrace(fixture('flywheel-burst-dt20.json')));
  assert.equal(dipValue(cal, 'threshold', 'fraction'), cal.thresholdFrac);
  assert.equal(dipValue(cal, 'threshold', 'percent'), cal.thresholdPct);
  assert.equal(dipValue(cal, 'threshold', 'ticksPerS', true), Math.round(cal.thresholdTps));
  assert.equal(dipValue(cal, 'threshold', 'unitsPerS'), Number(cal.thresholdUnits.toPrecision(4)));
  assert.equal(dipValue(cal, 'refractory', 'seconds'), cal.refractoryS);
  assert.equal(dipValue(cal, 'refractory', 'milliseconds', true), Math.round(cal.refractoryS * 1000));
  assert.equal(dipValue(cal, 'ignore', 'milliseconds'), Number((cal.ignoreS * 1000).toPrecision(4)));
  assert.equal(dipValue(cal, 'ignore', 'percent'), null, 'a time has no percent form');
  assert.equal(guessForm('threshold', 'SHOT_DIP_PCT'), 'percent');
  assert.equal(guessForm('threshold', 'DIP_THRESHOLD', 'ticks/s'), 'ticksPerS');
  assert.equal(guessForm('threshold', 'DIP_THRESHOLD'), 'fraction');
  assert.equal(guessForm('refractory', 'REFRACTORY_MS'), 'milliseconds');
  assert.equal(guessForm('ignore', 'SPINUP_IGNORE', 'ms'), 'milliseconds');
  assert.equal(guessForm('ignore', 'SPINUP_IGNORE_S', 's'), 'seconds');
  assert.equal(guessForm('threshold', 'DIP_DROP', 'rev/s'), 'unitsPerS');
  assert.equal(guessForm('threshold', 'DIP_DROP', 'rpm'), 'fraction', 'RPM is not units per second: no units-per-second guess');
  assert.ok(nameScore('threshold', 'DIP_THRESHOLD') > nameScore('threshold', 'THRESHOLD'));
  assert.ok(nameScore('refractory', 'SHOT_REFRACTORY_S') > 0);
  assert.ok(nameScore('ignore', 'SPIN_UP_IGNORE_S') > 0);
  assert.equal(nameScore('ignore', 'FLYWHEEL_KP'), 0);
});

// ------------------------------------------------------------------------------------------------ MAX SPEED and hub PIDF

test('hub PIDF from MAX SPEED: F = 32,767 ÷ the steady ticks/s, P = F/10, I = P/10, D = 0', () => {
  const m = readMaxSpeed(fixture('flywheel-max-speed-dt20.json').result.values);
  assert.ok(m && m.reachedSteady);
  assert.equal(m.power, 1);
  assert.equal(maxSpeedTps(m), 2820, 'the steady speed');
  assert.ok(m.batteryVolts > 12 && m.batteryVolts < 13.1);
  const h = hubPidfFromMaxSpeed(maxSpeedTps(m));
  assert.equal(h.F, HUB_F_NUMERATOR / 2820);
  assert.equal(h.P, h.F / 10);
  assert.equal(h.I, h.P / 10);
  assert.equal(h.D, 0);
  assert.equal(maxSpeedTps({ ...m, reachedSteady: false }), m.peakTps, 'not steady: the peak');
  assert.equal(hubPidfFromMaxSpeed(0), null);
  assert.equal(hubPidfFromMaxSpeed(null), null);
  assert.equal(readMaxSpeed({ peakTps: 0 }), null);
});

// ------------------------------------------------------------------------------------------------ Counted versus fed

test("Counted versus fed follows the robot check's rule: the team's counter decides, else the dips stand in and a match only warns", () => {
  const b20 = readBurst(fixture('flywheel-burst-dt20.json').result.values);
  const w = countedVsFed(b20);
  assert.equal(w.source, 'dips');
  assert.equal(w.level, 'warn');
  assert.match(w.text, /3 counted for 3 fed\. Your own counter was not checked\./);
  assert.equal(countedVsFed(readBurst(fixture(JAM).result.values)).level, 'fail');
  assert.equal(countedVsFed(readBurst(fixture('flywheel-burst-dt5.json').result.values)).level, 'fail');
  const pass = countedVsFed({ ...b20, counterDelta: 3 });
  assert.deepEqual([pass.source, pass.level, pass.counted], ['counter', 'ok', 3]);
  const miss = countedVsFed({ ...b20, counterDelta: 2 });
  assert.equal(miss.level, 'fail');
  assert.match(miss.text, /counted 2 of 3 fed/);
  assert.match(countedVsFed({ ...b20, shotCounter: null }).text, /No shot counter was found/);
});

// ------------------------------------------------------------------------------------------------ two targets

test('two targets: first, second, first, … on one button, and the mean time up and down', () => {
  assert.deepEqual(twoTargetSetpoints(30, 40, 4), [30, 40, 30, 40, 30]);
  assert.equal(twoTargetSetpoints(30, 40, 99).length, 9, 'at most 8 switches');
  assert.equal(twoTargetSetpoints(30, 40, 0).length, 3, 'at least 2 switches');
  const steps = fixture('flywheel-exercise-dt20.json').result.values.steps.map((s) => ({ setpoint: s.setpoint, timeToTarget: s.timeToTargetS, reached: s.reached }));
  const t = switchTimes(steps);
  assert.ok(t.upS > 0 && t.downS > 0);
  assert.equal(t.missed, 0);
  assert.equal(switchTimes([{ setpoint: 1, timeToTarget: 1, reached: true }, { setpoint: 2, timeToTarget: null, reached: false }]).missed, 1);
});

// ------------------------------------------------------------------------------------------------ the tools rendered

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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-flytools-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export * from ${src('src/pages/mechanisms/FlywheelTools.tsx')};`,
        `export { useMechCards, cardKey } from ${src('src/pages/mechanisms/TestCard.tsx')};`,
        `export { useRobot } from ${src('src/robot/store.ts')};`,
        `export { createElement, default as ReactModule } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'flytools.entry.ts',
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

/** The fixtures' launcher as a project holds it (28 ticks per turn, gains rounded from its truth). */
function launcher(extra = {}) {
  const p = fixture('flywheel-burst-dt20.json').params;
  return {
    version: 2,
    type: 'flywheel',
    motors: p.motors,
    limitSwitch: null,
    units: 'rev',
    ticksPerUnit: 28,
    calibration: null,
    limits: null,
    homing: null,
    gains: { kP: 1, kI: 0, kD: 0, kS: 0.326, kV: 0.122, kA: 0, kG: 0, gravity: 'NONE', source: 'fit' },
    profile: null,
    setpoints: [{ name: 'SHOT', value: 40 }],
    physics: { motor: null, motorCount: 1, gearing: 1 },
    output: null,
    feed: 'feeder',
    ...extra,
  };
}

function cardRun(f) {
  return { test: f.test, phase: 'done', ok: true, message: null, values: f.result?.values ?? {}, columns: f.columns, rows: f.rows, fault: null, params: f.params };
}

/** Renders the tools with `open` open; the stores' server snapshots are their current states while it renders. */
function render(k, open = null, robot = {}) {
  M.useMechCards.setState({ open });
  const cards = M.useMechCards.getInitialState();
  const robotInit = M.useRobot.getInitialState();
  const keep = [{ ...cards }, { ...robotInit }];
  Object.assign(cards, M.useMechCards.getState());
  Object.assign(robotInit, M.useRobot.getState(), robot);
  try {
    return M.renderToStaticMarkup(
      M.createElement(M.FlywheelTools, { name: NAME, kinetic: k, session: { directionsConfirmed: false, sweeps: [], setpointsRun: [], applied: {} }, issues: [], onBlocks: true, dispatch: noop, onEndGesture: noop, footer: null }),
    );
  } finally {
    Object.assign(cards, keep[0]);
    Object.assign(robotInit, keep[1]);
  }
}

test('the tools: five one-click cards in order, with the burst blocked until it can run', () => {
  M.useMechCards.setState({ runs: {}, owner: null });
  const html = render(launcher());
  assert.match(html, /data-mech-flytools/);
  assert.match(html, /Flywheel tools/);
  const order = M.FLY_TOOL_CARDS.map((id) => html.indexOf(`data-mech-test="${id}"`));
  assert.ok(order.every((i) => i > 0) && order.every((i, j) => j === 0 || i > order[j - 1]), 'cards in order');
  assert.match(html, /Burst \(dip, recovery, and shot detection\)/);
  assert.match(html, /Counted versus fed/);
  assert.match(html, /Exercise \(the scripted pattern\)/);
  assert.match(html, /Two targets \(near and far shot\)/);
  assert.match(html, /Max speed \(hub PIDF starting point\)/);
  const open = render(launcher(), M.cardKey(NAME, 'ftBurst'));
  assert.match(open, /Run the burst/);
  assert.match(open, /Power limit \(start low\)/);
  assert.match(open, /<legend>Feeder<\/legend>/);
  assert.match(open, /Motor \(feeder\)/);
  const noGains = render(launcher({ gains: { ...launcher().gains, kV: 0, kP: 0 } }), M.cardKey(NAME, 'ftExercise'));
  assert.match(noGains, /Find kV first/);
  const counted = render(launcher(), M.cardKey(NAME, 'ftCounted'));
  assert.match(counted, /Run the burst first/);
});

test('the params: BURST with the feeder, the band, the power limit, and onBlocks; the toggle alternates the two speeds', () => {
  assert.deepEqual(M.feederParam('motor', 'feeder', 0.25), { kind: 'motor', name: 'feeder', power: 1, pulseS: 0.25 });
  assert.deepEqual(M.feederParam('servo', 'gate', 0.3), { kind: 'servo', name: 'gate', pulseS: 0.3 });
  assert.deepEqual(M.feederParam('motor', null, 0.25), { kind: 'hand' });
  assert.deepEqual(M.feederParam('hand', 'feeder', 0.25), { kind: 'hand' });
  assert.equal(M.defaultShotSpeed(launcher()), 40, 'the first named speed');
  assert.ok(M.defaultShotSpeed(launcher({ setpoints: [] })) > 0);
  const tools = read('src/pages/mechanisms/FlywheelTools.tsx');
  assert.match(tools, /bandFrac: v\.bandPct \/ 100/);
  assert.match(tools, /feeder: feederParam\(feeder, k\.feed, v\.pulseS\)/);
  assert.match(tools, /v\.capPct \/ 100/);
  assert.match(tools, /checks: \['countedVsFed'\]/);
  assert.match(tools, /power: Math\.min\(v\.capPct \/ 100, k\.limits\?\.maxPower \?\? 1\)/, "MAX SPEED's power stays within the cap testParams sends");
  assert.match(tools, /setpoints: twoTargetSetpoints\(v\.a, v\.b, v\.switches\)/);
});

test('after a burst: the results card, Counted versus fed as icon plus words, the band line, and the dip calibration', () => {
  const f = fixture('flywheel-burst-dt5.json');
  M.useMechCards.setState({ runs: { [M.cardKey(NAME, 'ftBurst')]: cardRun(f) }, owner: null });
  const html = render(launcher(), M.cardKey(NAME, 'ftBurst'));
  for (const label of ['Time to the at-speed band', 'Time to the first shot', 'Mean dip', 'Worst dip', 'Mean recovery', 'Shots per second', 'First-shot overshoot']) {
    assert.match(html, new RegExp(`<dt>${label}</dt>`), label);
  }
  assert.match(html, /data-ft-balls/);
  assert.equal((html.match(/<tr>/g) ?? []).length >= 6, true, 'a row per dip plus the head');
  assert.match(html, /aria-label="Fail:"/);
  assert.match(html, /<strong>Counted versus fed:<\/strong>[^<]*5 counted for 3 fed/);
  assert.match(html, /Suggested at-speed band/);
  assert.match(html, /\.atSpeedBand\(/);
  assert.match(html, /Copy the line/);
  assert.match(html, /Shot detection \(dip calibration\)/);
  assert.match(html, /Kinetic design values, not sourced/);
  assert.match(html, /Dip threshold/);
  assert.match(html, /Time between shots/);
  assert.match(html, /Ignore shots while it spins up/);
  assert.match(html, /A shot counter with these values counts 3 of 3 fed on this burst\./);
  assert.match(html, /once the robot sends them/, 'no fields yet: how to get them');
  assert.doesNotMatch(html, /data-ft-write/);
});

test("with the team's tunable fields: the best match is offered for each value, and Write to code is ready", () => {
  const f = fixture('flywheel-burst-dt20.json');
  M.useMechCards.setState({ runs: { [M.cardKey(NAME, 'ftBurst')]: cardRun(f) }, owner: null });
  const field = (name, type = 'double', units) => ({ id: `Shooter.${name}`, group: 'Shooter', name, className: 'org.example.Shooter', type, value: 0, defaultValue: 0, saved: false, modified: false, ...(units ? { units } : {}) });
  const tunables = [{ name: 'Shooter', className: 'org.example.Shooter', fields: [field('DIP_THRESHOLD_PCT'), field('REFRACTORY_MS', 'int', 'ms'), field('SPIN_UP_IGNORE_S'), field('FLYWHEEL_KP'), field('LABEL', 'string')] }];
  const html = render(launcher(), M.cardKey(NAME, 'ftBurst'), { tunables });
  assert.match(html, /data-ft-dipcal-write/);
  assert.match(html, /data-ft-write/);
  assert.match(html, /<option value="Shooter\.DIP_THRESHOLD_PCT"[^>]* selected="">/);
  assert.match(html, /<option value="Shooter\.REFRACTORY_MS"[^>]* selected="">/);
  assert.match(html, /<option value="Shooter\.SPIN_UP_IGNORE_S"[^>]* selected="">/);
  assert.doesNotMatch(html, /Shooter\.LABEL/, 'only number fields');
  assert.match(html, /Writes 7\.1</, 'the threshold in percent (from the name)');
  assert.match(html, /Writes 700</, 'the refractory time in whole milliseconds');
  assert.match(html, /Percent of the shot speed/);
  assert.deepEqual(M.bestField(tunables[0].fields, 'refractory'), 'Shooter.REFRACTORY_MS');
  assert.equal(M.bestField([], 'threshold'), '');
  const tools = read('src/pages/mechanisms/FlywheelTools.tsx');
  assert.match(tools, /import \{ useWriteToCode, type CodeChange \} from '\.\.\/\.\.\/tuning\/writeCode'/, 'the existing Write to code path');
  assert.match(tools, /wc\.start\(changes\)/);
});

test('Counted versus fed, the exercise table, the toggle, and the hub PIDF card with its exact label', () => {
  const counted = { test: 'CHECKS', phase: 'done', ok: true, message: null, values: { checks: [{ id: 'countedVsFed', result: 'warn', message: 'Kinetic counted 3 for 3 fed.' }] }, columns: null, rows: [], fault: null, params: null };
  const ex = fixture('flywheel-exercise-dt20.json');
  const max = fixture('flywheel-max-speed-dt20.json');
  const toggle = { ...cardRun(ex), test: 'SETPOINT_RUN' };
  M.useMechCards.setState({
    runs: {
      [M.cardKey(NAME, 'ftCounted')]: counted,
      [M.cardKey(NAME, 'ftExercise')]: cardRun(ex),
      [M.cardKey(NAME, 'ftToggle')]: toggle,
      [M.cardKey(NAME, 'ftMax')]: cardRun(max),
    },
    owner: null,
  });
  const c = render(launcher(), M.cardKey(NAME, 'ftCounted'));
  assert.match(c, /data-mech-checks/);
  assert.match(c, /aria-label="Warning:"/);
  assert.match(c, /<strong>Counted versus fed:<\/strong> Kinetic counted 3 for 3 fed\./);
  const e = render(launcher(), M.cardKey(NAME, 'ftExercise'));
  assert.match(e, /Each step of the pattern/);
  assert.equal((e.match(/<th scope="row"/g) ?? []).length, 7);
  const t = render(launcher(), M.cardKey(NAME, 'ftToggle'));
  assert.match(t, /Up to the faster speed: [\d.]+ s on average\. Down to the slower speed: [\d.]+ s on average\./);
  const h = render(launcher(), M.cardKey(NAME, 'ftMax'));
  assert.match(h, /Hub PIDF starting point \(hub units, not Kinetic volts gains\)/);
  assert.match(h, new RegExp(`<dd class="mono">${String(Number((32767 / 2820).toPrecision(4))).replace('.', '\\.')}</dd>`), 'F');
  assert.match(h, /2820 ticks\/s \(steady\)/);
  assert.match(h, /do not last through a hub power cycle: set them in every OpMode/);
  assert.match(h, /not verified as a formula/);
  assert.match(h, /Kinetic never turns its volts gains into these/);
  assert.doesNotMatch(h, /Measured at \d+% power/, 'full power: no warning');
  M.useMechCards.setState({ runs: { [M.cardKey(NAME, 'ftMax')]: { ...cardRun(max), values: { ...max.result.values, power: 0.4 } } } });
  assert.match(render(launcher(), M.cardKey(NAME, 'ftMax')), /Measured at 40% power, so F comes out too high/);
  M.useMechCards.setState({ runs: {}, open: null, owner: null });
});

// ------------------------------------------------------------------------------------------------ mount and audit

test("the Tune step mounts the tools once, in the flywheel's tune, after the speeds", () => {
  const tune = read('src/pages/mechanisms/TuneStep.tsx');
  assert.equal((tune.match(/<FlywheelTools \{\.\.\.p\} \/>/g) ?? []).length, 1);
  const fly = tune.slice(tune.indexOf('function FlywheelTune('), tune.indexOf('function RampFit('));
  assert.ok(fly.indexOf('<FlywheelTools') > fly.indexOf('<SetpointsCard'), 'after the speeds card');
});

test('the UI audit visits the tools from visitPage on the Mechanisms page, with the hook loading the fixtures', () => {
  const visits = read('scripts/ui-audit/visit-page.mjs');
  const audit = read('scripts/ui-audit/visits/mechanism-tests.mjs');
  assert.match(visits, /if \(p\.id === 'mechanisms'\) await visitFlywheelTools\(page, combo, p\);/);
  assert.match(audit, /async function visitFlywheelTools\(page, combo, p\)/);
  assert.match(audit, /__kineticFlywheelTools\?\.load/);
  for (const file of ['flywheel-burst-dt5.json', 'flywheel-exercise-dt20.json', 'flywheel-max-speed-dt20.json']) assert.ok(audit.includes(file), file);
});
