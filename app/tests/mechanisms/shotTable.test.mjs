// The shot table model: extra output columns interpolated like
// velocityAt, per-row battery volts and evidence from the shot log (practice/shotStats.ts), the setup tag and stale rows,
// the advisory linear and quadratic fits with residuals and leave-one-out error, the battery-spread warning (threshold
// stated), and the InterpLUT export that keeps every lookup strictly inside the first and last rows. The model is
// tuning/shotFit.ts (pure, imported directly). tuning/shotTable.ts, which re-exports it, uses React and the robot store,
// so it is bundled with esbuild into an OS temp folder with stand-ins for the store, discovery, toast, storage, and
// shooter topics, to check that velocityAt and inRange are unchanged and the model is reachable from there.
// Generic test data (no team's numbers). Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
  BATTERY_SPREAD_V,
  FIT_NOTE,
  batterySpread,
  columnAt,
  compareShotFits,
  fitAt,
  fitShotCurve,
  hasSetup,
  javaDouble,
  lutExport,
  markStale,
  outputCount,
  outputsAt,
  parseTableValue,
  rowBattery,
  rowEvidence,
  rowSetupStatus,
  staleText,
  tableValue,
} from '../../src/tuning/shotFit.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUBBED = [/robot[\\/]store$/, /robot[\\/]discover$/, /components[\\/]toast$/, /lib[\\/]storage$/, /[\\/]shooterTopics$/];
const STUB = `
export const useRobot = Object.assign(() => null, { getState: () => ({ topics: {}, values: {}, tunableById: {} }) });
export const findShotTable = () => undefined;
export const notify = () => 0;
export const readJSON = (k, d) => d;
export const writeJSON = () => {};
export const useShooterTopic = (name) => ({ name });
`;

let tmp;
let T;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-shottable-'));
  const bundle = path.join(tmp, 'bundle.cjs');
  await build({
    entryPoints: [path.join(APP, 'src/tuning/shotTable.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: bundle,
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        name: 'stand-ins',
        setup(b) {
          b.onResolve({ filter: /.*/ }, (args) => (STUBBED.some((re) => re.test(args.path)) ? { path: args.path, namespace: 'stub' } : undefined));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: STUB, loader: 'js' }));
        },
      },
    ],
  });
  T = createRequire(import.meta.url)(bundle);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const ROWS = [
  { d: 24, v: 1000, out: [0.2] },
  { d: 36, v: 1150, out: [0.35] },
  { d: 48, v: 1300, out: [0.4] },
];

// ------------------------------------------------------------------------------------------- runtime unchanged

test('a goal distance of 0 is no distance: not shown, not marked, and not recorded', () => {
  assert.equal(T.goalDistance(0), undefined);
  assert.equal(T.goalDistance(-1), undefined);
  assert.equal(T.goalDistance(NaN), undefined);
  assert.equal(T.goalDistance(undefined), undefined);
  assert.equal(T.goalDistance(36.5), 36.5);
  const widget = ['ShotTableWidget.tsx', 'ShotTableParts.tsx', 'ShotChart.tsx'].map((f) => fs.readFileSync(path.join(APP, 'src/widgets/special', f), 'utf8')).join('\n');
  assert.equal((widget.match(/(?:noTarget \? undefined : goalDistance\(rangeRaw\)|= liveGoalDistance\((?:robot, t|state, config)\.rangeTopic\))/g) ?? []).length, 3);
  assert.match(fs.readFileSync(path.join(APP, 'src/tuning/shotTable.ts'), 'utf8'), /const d = liveGoalDistance\(st, config\.rangeTopic\);/);
  assert.match(fs.readFileSync(path.join(APP, 'src/pages/shooter/useLaunchRows.ts'), 'utf8'), /liveGoalDistance\(useRobot\.getState\(\), config\.rangeTopic\) \?\? null/);
});

test('the last distance of a camera without a target is no distance; a distance from the robot position still is', () => {
  const role = (r, group) => ({ meta: { role: r, group } });
  const topics = {
    'Front/dist': role('targetRange', 'Front'), 'Front/seen': role('visionValid', 'Front'),
    'Back/valid': role('visionValid', 'Back'), 'Limelight/rangeIn': {}, 'Limelight/valid': {},
    'Shooter/RangeIn': role('targetRange', 'Shooter'),
  };
  for (const name in topics) topics[name].name = name;
  const values = { 'Front/dist': 40, 'Front/seen': true, 'Back/valid': false, 'Limelight/rangeIn': 50, 'Limelight/valid': 0, 'Shooter/RangeIn': 60, plain: 70 };
  const at = (t, v = {}) => T.liveGoalDistance({ topics, values: { ...values, ...v } }, t);
  assert.equal(at('Front/dist'), 40);
  assert.equal(at('Front/dist', { 'Front/seen': false }), undefined);
  assert.equal(at('Limelight/rangeIn'), undefined, 'older names without roles');
  assert.equal(at('Limelight/rangeIn', { 'Limelight/valid': true }), 50);
  const own = { 'Limelight/rangeIn': topics['Limelight/rangeIn'], 'Limelight/tv': { name: 'Limelight/tv' } };
  const seen = (tv) => T.liveGoalDistance({ topics: own, values: { 'Limelight/rangeIn': 50, 'Limelight/tv': tv } }, 'Limelight/rangeIn');
  assert.equal(seen(0), undefined, "the Limelight's own name for it");
  assert.equal(seen(1), 50);
  assert.equal(at('Shooter/RangeIn'), 60);
  assert.equal(at('plain'), 70);
});

test('velocityAt and inRange are unchanged, and the model is re-exported from shotTable.ts', () => {
  const rows = ROWS.map(({ d, v }) => ({ d, v }));
  assert.equal(T.velocityAt(rows, 20), 1000);
  assert.equal(T.velocityAt(rows, 24), 1000);
  assert.equal(T.velocityAt(rows, 30), 1075);
  assert.equal(T.velocityAt(rows, 42), 1225);
  assert.equal(T.velocityAt(rows, 60), 1300);
  assert.ok(Number.isNaN(T.velocityAt([], 10)));
  assert.equal(T.inRange(rows, 24), true);
  assert.equal(T.inRange(rows, 48), true);
  assert.equal(T.inRange(rows, 23.9), false);
  assert.equal(T.inRange(rows, 25, 2), false);
  assert.equal(T.inRange([], 30), false);
  for (const name of ['columnAt', 'outputsAt', 'rowEvidence', 'markStale', 'fitShotCurve', 'batterySpread', 'lutExport']) {
    assert.equal(typeof T[name], 'function', `${name} from shotTable.ts`);
  }
});

test('the speed column interpolates exactly like velocityAt', () => {
  for (let d = 20; d <= 55; d += 0.37) assert.equal(columnAt(ROWS, d), T.velocityAt(ROWS, d), `at ${d}`);
});

// ------------------------------------------------------------------------------------------- columns

test('extra output columns parse, interpolate like the speed, and go back to the robot value', () => {
  const rows = parseTableValue([[24, 1000, 0.2], [36, 1150, 0.35], [48, 1300, 0.4]]);
  assert.deepEqual(rows, ROWS);
  assert.equal(outputCount(rows), 1);
  const at = outputsAt(rows, 30);
  assert.equal(at.v, 1075);
  assert.ok(Math.abs(at.out[0] - 0.275) < 1e-12);
  assert.equal(outputsAt(rows, 10).out[0], 0.2);
  assert.equal(outputsAt(rows, 90).out[0], 0.4);
  assert.deepEqual(tableValue(rows), [[24, 1000, 0.2], [36, 1150, 0.35], [48, 1300, 0.4]]);
  // a two-column table stays two columns; a short row is padded with NaN so the editor flags it
  assert.deepEqual(tableValue(parseTableValue([[24, 1000], [36, 1150]])), [[24, 1000], [36, 1150]]);
  const ragged = tableValue([{ d: 24, v: 1000, out: [0.2, 7] }, { d: 36, v: 1150 }]);
  assert.equal(ragged[1].length, 4);
  assert.ok(Number.isNaN(ragged[1][2]));
  assert.deepEqual(parseTableValue('junk'), []);
  assert.ok(Number.isNaN(parseTableValue([null])[0].d));
});

// ------------------------------------------------------------------------------------------- evidence and battery

test('evidence: each rated shot counts for its nearest row within 3 in, with the median battery', () => {
  const shots = [
    { result: 'score', tapedIn: 25, batteryV: 12.9 },
    { result: 'miss', rangeIn: 23, batteryV: 12.7 },
    { result: 'score', tapedIn: 24.5, rangeIn: 47, batteryV: 12.5 }, // the taped distance wins
    { result: 'score', tapedIn: 35, batteryV: 13.1 },
    { result: 'high', tapedIn: 38.4, batteryV: 13.0 }, // within 3 in of 36
    { result: 'score', tapedIn: 52 }, // beyond 3 in of the last row
    { result: '', tapedIn: 24 }, // no result yet
    { result: 'score' }, // no distance
  ];
  const ev = rowEvidence(ROWS, shots);
  assert.deepEqual(ev.map((e) => [e.n, e.hits]), [[3, 2], [2, 1], [0, 0]]);
  assert.ok(Math.abs(ev[0].rate - 2 / 3) < 1e-12);
  assert.equal(ev[0].batteryV, 12.7);
  assert.equal(ev[1].batteryV, 13.05);
  assert.equal(ev[2].rate, null);
  assert.equal(ev[2].batteryV, null);
  // a result id in neither vocabulary is left out of the counts and of the battery median alike
  const odd = rowEvidence(ROWS, [...shots, { result: 'no-such-result', tapedIn: 24, batteryV: 9.0 }, { result: 'no-such-result', tapedIn: 24, batteryV: 9.1 }]);
  assert.deepEqual([odd[0].n, odd[0].batteryV], [3, 12.7]);
  // a wider reach takes the far shot too
  assert.equal(rowEvidence(ROWS, shots, { withinIn: 10 })[2].n, 1);
  // a shot within reach of two rows counts for the nearer one (2.4 in from 40, 2.6 in from 45)
  const pair = rowEvidence([{ d: 40, v: 1 }, { d: 45, v: 2 }], [{ result: 'score', tapedIn: 42.4 }]);
  assert.deepEqual(pair.map((e) => e.n), [1, 0]);
  // the row's own captured volts win over the evidence
  assert.equal(rowBattery({ d: 30, v: 1, batteryV: 13.4 }, ev[0]), 13.4);
  assert.equal(rowBattery({ d: 30, v: 1 }, ev[0]), 12.7);
  assert.equal(rowBattery({ d: 30, v: 1 }, null), null);
});

test('battery spread warns over two 0.5 V bands and states the threshold', () => {
  assert.equal(BATTERY_SPREAD_V, 1);
  const wide = batterySpread([{ d: 30, v: 1, batteryV: 12.1 }, { d: 40, v: 2, batteryV: 13.4 }, { d: 50, v: 3 }]);
  assert.equal(wide.n, 2);
  assert.equal(wide.warn, true);
  assert.ok(Math.abs(wide.spread - 1.3) < 1e-9);
  assert.equal(
    wide.text,
    'Rows were captured between 12.1 V and 13.4 V, a 1.3 V spread (Kinetic warns over 1.0 V). Check the rows from the lowest battery again on a charged one.',
  );
  const narrow = batterySpread([{ d: 30, v: 1, batteryV: 12.6 }, { d: 40, v: 2, batteryV: 13.6 }]);
  assert.equal(narrow.warn, false, 'exactly 1.0 V does not warn');
  assert.equal(narrow.text, null);
  // evidence fills in rows with no captured volts
  const fromEvidence = batterySpread([{ d: 30, v: 1 }, { d: 40, v: 2, batteryV: 13.5 }], [{ n: 3, hits: 2, rate: 0.67, batteryV: 12.2 }, null]);
  assert.equal(fromEvidence.warn, true);
  assert.equal(batterySpread([{ d: 30, v: 1, batteryV: 12 }]).spread, null);
});

// ------------------------------------------------------------------------------------------- setup and stale rows

test('a setup change marks rows stale; untagged rows say so; no current setup marks nothing', () => {
  const rows = [
    { d: 30, v: 1, setup: { compression: '1.5 in', wheel: 'Gray 72A', hood: 'low' } },
    { d: 40, v: 2, setup: { compression: '1.5 in', wheel: 'black 60A', hood: 'high' } },
    { d: 50, v: 3, setup: { wheel: ' gray  72a ' } },
    { d: 60, v: 4 },
  ];
  const current = { compression: '1.5 in', wheel: 'gray 72A', hood: 'low' };
  const st = markStale(rows, current);
  assert.deepEqual(st.map((s) => s.status), ['current', 'stale', 'current', 'untagged']);
  assert.deepEqual(st[1].changed, ['wheel', 'hood']);
  assert.equal(staleText(st[1]), 'Captured with a different wheel and hood. Check this row again.');
  assert.equal(staleText(st[0]), null);
  const all = rowSetupStatus({ d: 1, v: 1, setup: { compression: 'a', wheel: 'b', hood: 'c' } }, { compression: 'x', wheel: 'y', hood: 'z' });
  assert.equal(staleText(all), 'Captured with a different compression, wheel, and hood. Check this row again.');
  assert.deepEqual(markStale(rows, null).map((s) => s.status), ['current', 'current', 'current', 'current']);
  assert.deepEqual(markStale(rows, { wheel: '  ' }).map((s) => s.status), ['current', 'current', 'current', 'current']);
  assert.equal(hasSetup({ hood: ' ' }), false);
  assert.equal(hasSetup({ hood: 'mid' }), true);
});

// ------------------------------------------------------------------------------------------- fits

test('an exact line: zero residuals and zero leave-one-out error, coefficients in table units', () => {
  const rows = [24, 36, 48, 60, 72].map((d) => ({ d, v: 800 + 9.5 * d }));
  const f = fitShotCurve(rows, 1);
  assert.equal(f.ok, true, f.reason);
  assert.ok(Math.abs(f.coef[0] - 800) < 1e-6 && Math.abs(f.coef[1] - 9.5) < 1e-9 && f.coef[2] === 0, JSON.stringify(f.coef));
  for (const r of f.residuals) assert.ok(Math.abs(r) < 1e-6);
  assert.ok(f.loo.rmse < 1e-6);
  assert.ok(Math.abs(fitAt(f, 50) - 1275) < 1e-6);
});

test('a curved table: the quadratic predicts unseen rows better (leave-one-out), and recovers the curve', () => {
  const truth = (d) => 600 + 12 * d + 0.08 * d * d;
  const rows = [24, 33, 42, 51, 60, 69].map((d) => ({ d, v: truth(d) }));
  const { linear, quadratic, better } = compareShotFits(rows);
  assert.equal(better, 2);
  assert.ok(quadratic.loo.rmse < 1e-6, `${quadratic.loo.rmse}`);
  assert.ok(linear.loo.rmse > 5, `${linear.loo.rmse}`);
  assert.ok(Math.abs(quadratic.coef[2] - 0.08) < 1e-9 && Math.abs(quadratic.coef[1] - 12) < 1e-6 && Math.abs(quadratic.coef[0] - 600) < 1e-4);
  assert.equal(linear.loo.errors.length, rows.length);
  // leave-one-out errors are bigger than the in-sample residuals for the line
  const res = Math.sqrt(linear.residuals.reduce((s, e) => s + e * e, 0) / rows.length);
  assert.ok(linear.loo.rmse > res);
});

test('a noisy straight table: the line wins on leave-one-out error', () => {
  const noise = [6, -9, 4, 11, -7, -3, 8];
  const rows = [24, 30, 36, 42, 48, 54, 60].map((d, i) => ({ d, v: 900 + 8 * d + noise[i] }));
  const c = compareShotFits(rows);
  assert.equal(c.better, 1, `line ${c.linear.loo.rmse}, curve ${c.quadratic.loo.rmse}`);
});

test('fits need enough rows to judge them, fit any output column, and skip missing values', () => {
  const two = [{ d: 24, v: 1000 }, { d: 36, v: 1150 }];
  const f = fitShotCurve(two, 1);
  assert.equal(f.ok, false);
  assert.equal(f.reason, 'A line needs at least 3 rows to judge it; the table has 2.');
  assert.equal(fitShotCurve([...two, { d: 50, v: 1260 }], 2).reason, 'A curve needs at least 4 rows to judge it; the table has 3.');
  const three = fitShotCurve([...two, { d: 50, v: 1260 }], 1);
  assert.equal(three.ok, true);
  assert.equal(three.loo, null, 'leave-one-out needs one more row');
  const hood = fitShotCurve(
    [
      { d: 30, v: 1, out: [0.2] },
      { d: 40, v: 2, out: [0.3] },
      { d: 50, v: 3, out: [0.4] },
      { d: 60, v: 4, out: [0.5] },
      { d: 70, v: NaN, out: [NaN] },
    ],
    1,
    0,
  );
  assert.ok(Math.abs(hood.coef[1] - 0.01) < 1e-12);
  assert.ok(Number.isNaN(hood.residuals[4]));
  assert.match(FIT_NOTE, /only a guide/);
});

// ------------------------------------------------------------------------------------------- InterpLUT export

test('LUT export: one lut.add per row, sorted, and every lookup strictly inside the first and last rows', () => {
  const e = lutExport([ROWS[2], ROWS[0], ROWS[1]]);
  assert.equal(e.ok, true, e.reason);
  assert.deepEqual(e.lines, ['lut.add(24.0, 1000.0);', 'lut.add(36.0, 1150.0);', 'lut.add(48.0, 1300.0);']);
  assert.equal(e.java, 'lut.add(24.0, 1000.0);\nlut.add(36.0, 1150.0);\nlut.add(48.0, 1300.0);\nlut.createLUT();');
  assert.ok(e.queryMin > 24 && e.queryMax < 48, `${e.queryMin} to ${e.queryMax}`);
  assert.equal(e.getJava, 'lut.get(Math.max(24.01, Math.min(47.99, distanceIn)))');
  assert.equal(e.note, 'InterpLUT refuses a distance at or beyond its first and last rows, so clamp each lookup to 24.01 to 47.99 in, strictly inside them.');
  // an output column, and names of the caller's choosing
  const hood = lutExport(ROWS, { column: 0, variable: 'hoodLut', distance: 'range' });
  assert.deepEqual(hood.lines, ['hoodLut.add(24.0, 0.2);', 'hoodLut.add(36.0, 0.35);', 'hoodLut.add(48.0, 0.4);']);
  assert.match(hood.getJava, /^hoodLut\.get\(Math\.max\(24\.01, Math\.min\(47\.99, range\)\)\)$/);
});

test('LUT export keeps the margin inside rows that are very close together, and refuses a bad table', () => {
  const close = lutExport([{ d: 30, v: 1 }, { d: 30.02, v: 2 }, { d: 40, v: 3 }]);
  assert.ok(close.queryMin > 30 && close.queryMin < 30.02, `${close.queryMin}`);
  assert.ok(Math.abs(close.queryMin - 30.005) < 1e-9);
  assert.equal(lutExport([{ d: 30, v: 1 }]).reason, 'An InterpLUT needs at least two rows.');
  assert.equal(lutExport([{ d: 30, v: 1 }, { d: 30, v: 2 }]).reason, 'Two rows are at 30.0 in. Keep one of them.');
  assert.equal(lutExport([{ d: 30, v: 1 }, { d: 40, v: NaN }]).reason, 'Row 2 (by distance) is missing a value.');
  // rows that differ only past the 4 decimals written to Java would be one InterpLUT key: refused, not exported twice
  assert.equal(lutExport([{ d: 30, v: 1 }, { d: 30.00002, v: 2 }, { d: 40, v: 3 }]).reason, 'Two rows are at 30.0 in. Keep one of them.');
  // the clamp is measured from the distances as written, so it stays inside them
  const rounded = lutExport([{ d: 30.00004, v: 1 }, { d: 30.0003, v: 2 }, { d: 39.99996, v: 3 }]);
  assert.equal(rounded.ok, true, rounded.reason);
  assert.ok(rounded.queryMin > 30 && rounded.queryMin < 30.0003 && rounded.queryMax < 40, `${rounded.queryMin} ${rounded.queryMax}`);
  assert.match(rounded.java, /^lut\.add\(30\.0, 1\.0\);\nlut\.add\(30\.0003, 2\.0\);\nlut\.add\(40\.0, 3\.0\);/);
  assert.equal(javaDouble(1200), '1200.0');
  assert.equal(javaDouble(0.35), '0.35');
  assert.equal(javaDouble(1 / 3), '0.3333');
});

test('model texts follow the copy rules', () => {
  const texts = [
    FIT_NOTE,
    batterySpread([{ d: 1, v: 1, batteryV: 11.9 }, { d: 2, v: 1, batteryV: 13.5 }]).text,
    staleText({ status: 'stale', changed: ['wheel'] }),
    fitShotCurve([{ d: 1, v: 1 }], 2).reason,
    lutExport(ROWS).note,
    lutExport([]).reason,
  ];
  for (const t of texts) {
    assert.match(t, /^[A-Z].*\.$/, t);
    assert.doesNotMatch(t, /!|\s{2}/, t);
  }
});
