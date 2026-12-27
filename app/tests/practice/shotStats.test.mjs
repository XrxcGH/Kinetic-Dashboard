// Shot statistics: makeRates per distance bin and battery band on synthetic
// shots, counts per result word, old shot ids mapped to the generic vocabulary, and penalized hits kept as hits.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_BAND_V, DEFAULT_BIN_IN, makeRates, pieceLabel, rateGrid, rateText, ratesByPiece, resolveResult, shotAnalytics, shotDistance } from '../../src/practice/shotStats.ts';
import { GENERIC_RESULTS, missWordsFor, validateSeason } from '../../shared/season.ts';

const biobuzz = validateSeason(JSON.parse(readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8'))).pack;

test('defaults are 6 in bins and 0.5 V bands', () => {
  assert.equal(DEFAULT_BIN_IN, 6);
  assert.equal(DEFAULT_BAND_V, 0.5);
});

test('rates per distance bin and battery band (generic vocabulary)', () => {
  const shots = [
    { result: 'score', rangeIn: 40, batteryV: 12.9 },
    { result: 'score', rangeIn: 41.9, batteryV: 12.6 },
    { result: 'miss', rangeIn: 42, batteryV: 12.5 },
    { result: 'high', rangeIn: 47.99, batteryV: 12.49 },
    { result: 'score', tapedIn: 36, rangeIn: 60, batteryV: 11.8 },
    { result: 'low', rangeIn: 60 },
    { result: '' , rangeIn: 40, batteryV: 13 },
    { rangeIn: 40 },
  ];
  const r = makeRates(shots, { binIn: 6, bandV: 0.5 });
  assert.deepEqual(r.overall, { n: 6, hits: 3, rate: 0.5 });
  assert.equal(r.unrated, 2);
  assert.equal(r.unknown, 0);
  assert.deepEqual(
    r.byDistance.map((b) => [b.label, b.n, b.hits]),
    [['36–42 in', 3, 3], ['42–48 in', 2, 0], ['60–66 in', 1, 0]],
  );
  assert.equal(r.byDistance[0].rate, 1);
  assert.deepEqual(
    r.byBattery.map((b) => [b.label, b.n, b.hits]),
    [['11.5–12.0 V', 1, 1], ['12.0–12.5 V', 1, 0], ['12.5–13.0 V', 3, 2]],
  );
  assert.equal(r.noBattery, 1);
  assert.equal(r.noDistance, 0);
  assert.deepEqual(r.counts.map((c) => [c.id, c.count]), [['score', 3], ['high', 1], ['low', 1], ['miss', 1]]);
  assert.equal(rateText(r.overall), '3 of 6 (50%)');
  assert.equal(rateText(makeRates([]).overall), 'No shots');
});

test('other bin widths and band widths', () => {
  const shots = [{ result: 'score', rangeIn: 25, batteryV: 12.3 }, { result: 'miss', rangeIn: 35, batteryV: 12.26 }];
  const r = makeRates(shots, { binIn: 12, bandV: 0.25 });
  assert.deepEqual(r.byDistance.map((b) => [b.fromIn, b.toIn]), [[24, 36]]);
  assert.deepEqual(r.byBattery.map((b) => b.label), ['12.25–12.50 V']);
  // Bad widths fall back to the defaults.
  assert.deepEqual(makeRates(shots, { binIn: 0, bandV: -1 }).byDistance.map((b) => b.label), ['24–30 in', '30–36 in']);
});

test('with a pack: its words count, old shot ids map to the generic vocabulary, and unknown ids are left out', () => {
  const shots = [
    { result: 'intoCell', rangeIn: 50 },
    { result: 'bouncedOut', rangeIn: 50 },
    { result: 'score', rangeIn: 50 },
    { result: 'miss', rangeIn: 50 },
    { result: 'rubbish', rangeIn: 50 },
  ];
  const r = makeRates(shots, { pack: biobuzz });
  assert.deepEqual(r.overall, { n: 4, hits: 2, rate: 0.5 });
  assert.equal(r.unknown, 1);
  assert.deepEqual(
    r.counts.map((c) => [c.id, c.count, c.generic]),
    [['intoCell', 1, false], ['bouncedOut', 1, false], ['missedHive', 0, false], ['wrongCell', 0, false], ['score', 1, true], ['miss', 1, true]],
  );
  assert.equal(resolveResult('score', biobuzz.results).vocab.hit, true);
  assert.equal(resolveResult('score', GENERIC_RESULTS).generic, false);
  assert.equal(resolveResult('', biobuzz.results), null);
  assert.equal(resolveResult('nope', biobuzz.results), null);
});

test('old stored shots (today\'s record shape) load and count', () => {
  // The shot log's stored record before season packs: result '' | score | high | low | miss, no pose, no battery.
  const old = [
    { id: 1, time: 1, rangeIn: 48.2, targetTps: 1500, tapedIn: 48, result: 'score', note: '' },
    { id: 2, time: 2, rangeIn: 48.4, targetTps: 1500, tapedIn: null, result: 'high', note: '' },
    { id: 3, time: 3, rangeIn: 55, targetTps: 1600, tapedIn: null, result: '', note: '' },
  ];
  const r = makeRates(old, { pack: biobuzz });
  assert.deepEqual(r.overall, { n: 2, hits: 1, rate: 0.5 });
  assert.equal(r.noBattery, 2);
  assert.deepEqual(r.byDistance.map((b) => [b.label, b.n]), [['48–54 in', 2]]);
  assert.equal(shotDistance(old[0]), 48);
  assert.equal(shotDistance(old[1]), 48.4);
  assert.equal(shotDistance({}), null);
  assert.equal(shotDistance({ rangeIn: 0 }), null);
  assert.equal(shotDistance({ tapedIn: 0, rangeIn: 40 }), 40);
});

test('a hit from outside the launch area stays a hit and is counted as penalized', () => {
  const r = makeRates([
    { result: 'score', rangeIn: 30, legal: false },
    { result: 'score', rangeIn: 30, legal: true },
    { result: 'miss', rangeIn: 30, legal: false },
  ]);
  assert.deepEqual(r.overall, { n: 3, hits: 2, rate: 2 / 3 });
  assert.equal(r.penalized, 1);
});

// The distance-by-battery grid, rates per game piece (Queen Bee G6), and the
// one-call analytics bundle, all on top of makeRates.

test('rateGrid crosses the distance bins with the battery bands', () => {
  const shots = [
    { result: 'score', rangeIn: 40, batteryV: 12.9 },
    { result: 'miss', rangeIn: 41, batteryV: 12.6 },
    { result: 'score', rangeIn: 40, batteryV: 12.1 },
    { result: 'score', rangeIn: 50, batteryV: 12.2 },
    { result: 'high', rangeIn: 50, batteryV: 12.3 },
    { result: 'score', rangeIn: 50 }, // no battery: left out
    { result: 'miss', batteryV: 12.4 }, // no distance: left out
    { result: '', rangeIn: 40, batteryV: 12.9 }, // unrated: not counted anywhere
    { result: 'rubbish', rangeIn: 40, batteryV: 12.9 }, // unknown id: not counted anywhere
  ];
  const g = rateGrid(shots, { binIn: 6, bandV: 0.5 });
  assert.deepEqual(g.rows.map((r) => [r.label, r.n, r.hits]), [['36–42 in', 3, 2], ['48–54 in', 2, 1]]);
  assert.deepEqual(g.cols.map((c) => [c.label, c.n, c.hits]), [['12.0–12.5 V', 3, 2], ['12.5–13.0 V', 2, 1]]);
  assert.deepEqual(g.cells, [
    [{ n: 1, hits: 1, rate: 1 }, { n: 2, hits: 1, rate: 0.5 }],
    [{ n: 2, hits: 1, rate: 0.5 }, { n: 0, hits: 0, rate: null }],
  ]);
  assert.equal(g.leftOut, 2);
  // the grid's rows and columns are makeRates' own bins and bands for the same shots
  const both = shots.filter((s) => typeof s.batteryV === 'number' && typeof s.rangeIn === 'number');
  assert.deepEqual(g.rows, makeRates(both, { binIn: 6, bandV: 0.5 }).byDistance);
  assert.deepEqual(g.cols, makeRates(both, { binIn: 6, bandV: 0.5 }).byBattery);
  const empty = rateGrid([]);
  assert.deepEqual([empty.rows, empty.cols, empty.cells, empty.leftOut], [[], [], [], 0]);
});

test('rateGrid uses the taped distance and other widths like makeRates', () => {
  const g = rateGrid([{ result: 'score', tapedIn: 30, rangeIn: 70, batteryV: 12.3 }, { result: 'miss', rangeIn: 35, batteryV: 12.26 }], { binIn: 12, bandV: 0.25 });
  assert.deepEqual(g.rows.map((r) => r.label), ['24–36 in']);
  assert.deepEqual(g.cols.map((c) => c.label), ['12.25–12.50 V']);
  assert.deepEqual(g.cells, [[{ n: 2, hits: 1, rate: 0.5 }]]);
});

test('ratesByPiece: pack element order, owned refs red then blue, others A to Z, and shots with no piece counted apart', () => {
  const shots = [
    { result: 'intoCell', rangeIn: 40, piece: 'nectar:blue' },
    { result: 'bouncedOut', rangeIn: 40, piece: 'nectar:red' },
    { result: 'intoCell', rangeIn: 40, piece: 'nectar:red' },
    { result: 'intoCell', rangeIn: 46, batteryV: 12.7, piece: 'pollen' },
    { result: 'missedHive', rangeIn: 46, piece: ' pollen ' },
    { result: 'intoCell', rangeIn: 46, piece: 'zz-test' },
    { result: 'intoCell', rangeIn: 46, piece: 'ball' },
    { result: 'intoCell', rangeIn: 46, piece: 'zeta:red' },
    { result: 'intoCell', rangeIn: 46, piece: 'apple:blue' },
    { result: '', rangeIn: 46, piece: 'only-pending' },
    { result: 'intoCell', rangeIn: 46 },
    { result: 'missedHive', rangeIn: 46, piece: '' },
    { result: '', rangeIn: 46 },
  ];
  const r = ratesByPiece(shots, { pack: biobuzz });
  assert.deepEqual(
    r.pieces.map((p) => [p.piece, p.label, p.overall.n, p.overall.hits]),
    [
      ['pollen', 'POLLEN', 2, 1],
      ['nectar:red', 'red NECTAR', 2, 1],
      ['nectar:blue', 'blue NECTAR', 1, 1],
      ['apple:blue', 'apple:blue', 1, 1],
      ['ball', 'ball', 1, 1],
      ['zeta:red', 'zeta:red', 1, 1],
      ['zz-test', 'zz-test', 1, 1],
    ],
  );
  assert.equal(r.noPiece, 2);
  // each piece's rates are makeRates on its own shots, with the same options
  const pollen = r.pieces[0];
  assert.deepEqual(pollen.byDistance.map((b) => [b.label, b.n]), [['42–48 in', 2]]);
  assert.equal(pollen.noBattery, 1);
  assert.deepEqual(pollen.counts.find((c) => c.id === 'missedHive').count, 1);
  // no pack: the stored text is the label, A to Z
  assert.deepEqual(ratesByPiece([{ result: 'score', piece: 'purple' }, { result: 'miss', piece: 'green' }]).pieces.map((p) => [p.label, p.overall.n]), [['green', 1], ['purple', 1]]);
  assert.equal(pieceLabel('nectar:red', biobuzz), 'red NECTAR');
  assert.equal(pieceLabel('nectar:red', null), 'nectar:red');
  // a piece the pack does not name keeps its stored text
  assert.equal(pieceLabel('zeta:red', biobuzz), 'zeta:red');
  // no shot names a piece: no rows, so the view can leave the piece column out
  assert.deepEqual(ratesByPiece([{ result: 'score' }]), { pieces: [], noPiece: 1 });
});

test('shotAnalytics bundles the overall rates, the grid, and the per-piece rates', () => {
  const shots = [{ result: 'score', rangeIn: 40, batteryV: 12.6, piece: 'pollen' }, { result: 'miss', rangeIn: 40, batteryV: 12.6 }];
  const a = shotAnalytics(shots, { pack: biobuzz });
  assert.deepEqual(a.all, makeRates(shots, { pack: biobuzz }));
  assert.deepEqual(a.grid, rateGrid(shots, { pack: biobuzz }));
  assert.deepEqual(a.byPiece, ratesByPiece(shots, { pack: biobuzz }));
  assert.deepEqual(a.grid.cells, [[{ n: 2, hits: 1, rate: 0.5 }]]);
});

// The generic misses (Short, Long, Left, and Right) next to any vocabulary (item 11 S28 follow-up).

const OLD_LOG = ['score', 'score', 'high', 'low', 'miss', ''].map((result) => ({ result, rangeIn: 50 }));
const NEW_LOG = ['intoCell', 'missedHive', 'short', 'long', 'left', 'right', 'right'].map((result) => ({ result, rangeIn: 50 }));

test('an old log totals the same: no new word appears in its counts', () => {
  const r = makeRates(OLD_LOG);
  assert.deepEqual(r.overall, { n: 5, hits: 2, rate: 0.4 });
  assert.deepEqual(r.counts.map((c) => [c.id, c.count]), [['score', 2], ['high', 1], ['low', 1], ['miss', 1]]);
  assert.equal(r.unrated, 1);
  assert.equal(r.unknown, 0);
});

test('a new log counts the generic misses as misses, with a pack and without one', () => {
  const r = makeRates(NEW_LOG, { pack: biobuzz });
  assert.deepEqual(r.overall, { n: 7, hits: 1, rate: 1 / 7 });
  assert.equal(r.unknown, 0);
  assert.deepEqual(
    r.counts.filter((c) => c.count).map((c) => [c.label, c.count, c.generic]),
    [['Into CELL', 1, false], ['Missed HIVE', 1, false], ['Short', 1, false], ['Long', 1, false], ['Left', 1, false], ['Right', 2, false]],
  );
  assert.deepEqual(makeRates([{ result: 'score' }, { result: 'short' }]).overall, { n: 2, hits: 1, rate: 0.5 });
});

test('a mixed season is the sum of its old and new logs', () => {
  const r = makeRates([...OLD_LOG, ...NEW_LOG], { pack: biobuzz });
  assert.deepEqual(r.overall, { n: 12, hits: 3, rate: 0.25 });
  assert.equal(r.unknown, 0);
  assert.equal(r.counts.reduce((n, c) => n + c.count, 0), 12);
  assert.deepEqual(r.byDistance.map((b) => [b.n, b.hits]), [[12, 3]]);
});

test('a pack that has its own word for a direction keeps it', () => {
  const own = { id: 'shortShot', label: 'Short', symbol: '✕', tone: 'err', hit: false };
  const hit = { id: 'left', label: 'Left goal', symbol: '✓', tone: 'ok', hit: true };
  assert.deepEqual(missWordsFor(GENERIC_RESULTS).map((r) => r.id), ['short', 'long', 'left', 'right']);
  assert.deepEqual(missWordsFor([own, hit]).map((r) => r.id), ['shortShot', 'long', 'right']);
  assert.equal(resolveResult('left', [own, hit]).vocab.hit, true);
});
