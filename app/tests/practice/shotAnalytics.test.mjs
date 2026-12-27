// Shot analytics view and shot map: the pure helpers exported by
// src/pages/shooter/ShotAnalytics.tsx.  Cycle times from a synthetic recording (shot rows and the robot's launch count
// steps of a practice match) match `detectCycles` and the game value card; the shot map uses 12 in squares, or 24 in
// ones on a small field, through practice/shotHeat.ts; pieces stay apart by color; a pack's new result words show with
// no code change.
//
// ShotAnalytics.tsx is React, so it is bundled with esbuild into an OS temp folder with stand-ins for the store, the
// storage, and the UI modules (the pure modules it builds on are the real ones), as in shotSession.test.mjs.  Nothing is
// written inside the repository; fixtures are generic (no team's names).
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { validateSeason } from '../../shared/season.ts';
import { combineCycles, cycleLaunches, detectCycles, measure, teleopWindow, DRILL_BREAK_S } from '../../src/practice/value.ts';
import { heatBins, heatOps } from '../../src/practice/shotHeat.ts';
import { possessionLimit } from '../../src/practice/robotEvents.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const readPack = (rel) => validateSeason(JSON.parse(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'))).pack;
const biobuzz = readPack('../../shared/seasons/ftc-2026-biobuzz.season.json');
const ultimateGoal = readPack('../fixtures/seasons/ftc-2020-ultimategoal.season.json');

const STUBBED = [
  /robot[\\/]store$/,
  /robot[\\/]history$/,
  /robot[\\/]recorder$/,
  /components[\\/]toast$/,
  /components[\\/]Modal$/,
  /components[\\/]pickers$/,
  /components[\\/]Switch$/,
  /components[\\/]panelKit$/,
  /lib[\\/]files$/,
  /lib[\\/]storage$/,
  /lib[\\/]appSettings$/,
  /tuning[\\/]shotTable$/,
  /tuning[\\/]stepResponse$/,
  /field[\\/]projectInfo$/,
  /practice[\\/]RobotEventChips$/,
];
const STUB = `
const none = () => null;
export const useRobot = Object.assign(none, { getState: () => ({ topics: {}, values: {} }) });
export const onRobotMessage = () => () => {};
export const getSeries = () => undefined;
export const addMark = () => true;
export const notify = () => 0;
export const askConfirm = async () => false;
export const NumberInput = none, Switch = none, Empty = none, Icon = none, InlineState = none, Stat = none;
export const fileStamp = () => 'stamp';
export const saveTextFile = async () => null;
export const readLS = (k, v) => v;
export const usePersistentState = (k, v) => [v, () => {}];
export const useFieldAppDefaults = () => [{}, () => {}];
export const useFieldProject = Object.assign(none, { getState: () => ({ project: null }) });
export const requestFieldProject = () => {};
export const sortRows = (rows) => [...rows].sort((a, b) => a.d - b.d);
export const fillOutputs = (rows) => rows;
export const tapeRow = (rows) => ({ rows, index: -1 });
export const liveGoalDistance = (s, t, v = s.values[t]) => (typeof v === 'number' && v > 0 ? v : undefined);
export const rowsToJava = (rows) => rows.map((r) => '{' + r.d.toFixed(1) + ', ' + r.v.toFixed(1) + '}').join(',\\n');
export const useShotTable = () => ({});
export const computeStepStats = () => ({});
export const useRobotReports = Object.assign(() => [], { getState: () => ({ launches: [] }) });
`;

let tmp;
let M;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-shotanalytics-'));
  const bundle = path.join(tmp, 'bundle.cjs');
  await build({
    entryPoints: [path.join(APP, 'src/pages/shooter/ShotAnalytics.tsx')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: bundle,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        name: 'ui-stand-ins',
        setup(b) {
          b.onResolve({ filter: /.*/ }, (args) => (STUBBED.some((re) => re.test(args.path)) ? { path: args.path, namespace: 'stub' } : undefined));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: STUB, loader: 'js' }));
        },
      },
    ],
  });
  M = createRequire(import.meta.url)(bundle);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const T0 = Date.UTC(2026, 11, 2, 15, 0, 0);
/** A stored session row. */
const row = (id, extra = {}) => ({ id, time: T0 + id * 1000, rangeIn: 48, targetTps: 1500, tapedIn: null, result: '', note: '', ...extra });

test('cycle times from a synthetic recording match detectCycles and the game value card', () => {
  // A drill (clock time): bursts at 0 s, 10 s, and 21 s, then a 3 min pause (a break, not a cycle) and one more burst.
  const drill = [0, 0.5, 10, 10.4, 11, 21, 201].map((s, i) => ({ ...row(i + 1), time: T0 + s * 1000, result: i % 2 ? 'miss' : 'score' }));
  // Practice match m1 has only shot rows (match time); match m2 has the robot's launch count steps, which win over its rows.
  const m1 = [40, 41, 52, 60.5, 61, 140].map((s, i) => row(100 + i, { matchId: 'm1', matchS: s, period: 'teleop', pending: true }));
  const m2 = [row(200, { matchId: 'm2', matchS: 45, result: 'score' })];
  const robot = [
    { matchId: 'm2', matchS: 45, count: 2 },
    { matchId: 'm2', matchS: 57, count: 1 },
    { matchId: 'm2', matchS: 66.5, count: 3 },
    { matchId: 'm2', matchS: 20, count: 1 },
  ];
  const shots = [...drill, ...m1, ...m2];
  for (const pack of [null, biobuzz]) {
    const got = M.sessionCycles(shots, pack, robot);
    const sets = cycleLaunches(shots, robot);
    const max = possessionLimit(pack)?.max;
    const want = combineCycles(
      detectCycles(sets.match, { possessionMax: max, teleop: teleopWindow(pack) }),
      detectCycles(sets.drill, { possessionMax: max, breakS: DRILL_BREAK_S }),
    );
    assert.deepEqual(got, want);
    assert.deepEqual(got, measure(shots, pack, robot).cycles, 'the same numbers as the game value card');
  }
  const c = M.sessionCycles(shots, null, robot);
  // drill: 10 and 11 s; m1 (TELEOP 30 to 150 s): 12, 8.5, and 79.5 s (a match has no breaks); m2: 12 and 9.5 s (20 s is
  // in AUTO, so it is left out)
  assert.deepEqual([...c.cycles].sort((a, b) => a - b), [8.5, 9.5, 10, 11, 12, 12, 79.5]);
  assert.equal(c.breaks, 1);
  assert.equal(c.outside, 1, 'the AUTO launch of m2');
  // The burst of 3 launches of m2 is under BIOBUZZ's possession limit, so nothing is capped.
  assert.equal(M.sessionCycles(shots, biobuzz, robot).cappedBursts, 0);
  assert.equal(M.sessionCycles([], null).cycleS, null);
});

test('cycle summary: the spreads, breaks, and launches left out, in words', () => {
  const c = M.sessionCycles([0, 10, 21].map((s, i) => ({ ...row(i + 1), time: T0 + s * 1000 })), null);
  assert.equal(M.cycleSummary(c), 'Cycle time: median of 2 cycles, middle half 10.3–10.8 s. Pieces per burst: median of 3 bursts.');
  assert.equal(M.cycleSummary(M.sessionCycles([row(1)], null)), 'Cycle time needs a second burst of launches. Pieces per burst: median of 1 burst.');
  const withBreak = M.sessionCycles([0, 100].map((s, i) => ({ ...row(i + 1), time: T0 + s * 1000 })), null);
  assert.match(M.cycleSummary(withBreak), /1 pause of a minute or more left out as a break\./);
  const outside = M.sessionCycles([], null, [{ matchId: 'm', matchS: 5, count: 2 }]);
  assert.match(M.cycleSummary(outside), /2 launches of a practice match outside TELEOP left out\./);
  assert.equal(M.percentText({ n: 4, hits: 3, rate: 0.75 }), '75%');
  assert.equal(M.percentText({ n: 0, hits: 0, rate: null }), '—');
});

test('shot map squares: 12 in, or 24 in when a 12 in square is drawn under 40 px', () => {
  assert.equal(M.SHOT_MAP_CELL_IN, 12);
  assert.equal(M.SHOT_MAP_SMALL_CELL_IN, 24);
  assert.equal(M.shotMapCellIn(480, 144), 12, '40 px per square');
  assert.equal(M.shotMapCellIn(479, 144), 24);
  assert.equal(M.shotMapCellIn(1600, 144), 12);
  assert.equal(M.shotMapCellIn(0, 144), 12, 'not drawn yet');
});

test('shot map layer: practice/shotHeat ops in the pedro frame, sized for the field as drawn, binned once per size', () => {
  const shots = [
    row(1, { result: 'score', pose: [30, 30, 0], frame: 'pedro', legal: true }),
    row(2, { result: 'miss', pose: [34, 31, 0], frame: 'pedro' }),
    row(3, { result: 'score', pose: [40, 40, 0], frame: 'pedro' }),
    // the FTC frame: (0, 0) is the field center, so this is pedro (72, 72)
    row(4, { result: 'score', pose: [0, 0, 90], frame: 'ftc' }),
    row(5, { result: '', pose: [10, 10, 0] }),
    row(6, { result: 'score' }),
    row(7, { result: 'miss', pose: [500, 10, 0] }),
  ];
  const layer = M.shotMapLayer(shots, null);
  assert.equal(layer.frame, 'pedro');
  const rows = M.heatShots(shots);
  const big = layer.ops(600, 144);
  assert.deepEqual(big, heatOps(heatBins(rows, { cellIn: 12, fieldIn: 144 })));
  assert.equal(layer.ops(600, 144), big, 'cached for the same size');
  const small = layer.ops(300, 144);
  assert.deepEqual(small, heatOps(heatBins(rows, { cellIn: 24, fieldIn: 144 })));
  // 24 in squares: (30, 30), (34, 31), and (40, 40) share one square, so one "2/3" text.
  assert.deepEqual(small.filter((o) => o.op === 'text').map((o) => o.text), ['2/3', '1/1']);
  assert.deepEqual(big.filter((o) => o.op === 'text').map((o) => o.text), ['1/2', '1/1', '1/1']);
  // Makes and misses are distinct shapes: a filled circle and a cross of two lines.
  assert.ok(small.some((o) => o.op === 'circle' && o.fill));
  assert.equal(small.filter((o) => o.op === 'line').length, 2);
  assert.deepEqual(M.shotMapSummary(shots, null), { placed: 4, noPose: 1, offField: 1 });
  assert.deepEqual(M.shotMapLayer([], null).ops(600, 144), []);
});

test('pieces: red and blue NECTAR stay two rows; POLLEN first in pack order; shots with no piece are counted apart', () => {
  const s = [
    row(1, { result: 'intoCell', piece: 'nectar:blue' }),
    row(2, { result: 'missedHive', piece: 'nectar:red' }),
    row(3, { result: 'intoCell', piece: 'nectar:red' }),
    row(4, { result: 'intoCell', piece: 'pollen' }),
    row(5, { result: 'missedHive' }),
  ];
  const a = M.sessionAnalytics(s, biobuzz);
  assert.deepEqual(a.byPiece.pieces.map((p) => [p.label, p.overall.hits, p.overall.n]), [['POLLEN', 1, 1], ['red NECTAR', 1, 2], ['blue NECTAR', 1, 1]]);
  assert.equal(a.byPiece.noPiece, 1);
});

test('result words: a pack that names short, long, left, and right shows them with no code change; others are unknown', () => {
  const extra = ['short', 'long', 'left', 'right'].map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1), symbol: '✕', tone: 'warn', hit: false }));
  const pack = { ...ultimateGoal, results: [...ultimateGoal.results, ...extra] };
  const s = [row(1, { result: 'high' }), row(2, { result: 'short' }), row(3, { result: 'short' }), row(4, { result: 'right' }), row(5, { result: 'wide' }), row(6)];
  const a = M.sessionAnalytics(s, pack);
  const used = a.all.counts.filter((c) => c.count > 0).map((c) => [c.label, c.count]);
  assert.deepEqual(used, [['High Goal', 1], ['Short', 2], ['Right', 1]]);
  assert.deepEqual([a.all.overall.hits, a.all.overall.n, a.all.unknown, a.all.unrated], [1, 4, 1, 1]);
});
