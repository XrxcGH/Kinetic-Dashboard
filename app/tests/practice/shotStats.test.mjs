// Shot statistics (7b S9, PRACTICE-MATCH-SPEC §4.10 and §7): makeRates per distance bin and battery band on synthetic
// shots, counts per result word, old shot ids mapped to the generic vocabulary, and penalized hits kept as hits.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_BAND_V, DEFAULT_BIN_IN, makeRates, rateText, resolveResult, shotDistance } from '../../src/practice/shotStats.ts';
import { GENERIC_RESULTS, validateSeason } from '../../shared/season.ts';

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
