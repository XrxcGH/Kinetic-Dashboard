// Game value card math (item 10 S57, PRACTICE-MATCH-SPEC §4.13): bursts and cycles on synthetic launch times, the burst
// gap edge, the possession cap, TELEOP-only cycles, points per cycle for each factor form, the projection, each
// sensitivity row, and missing params.  Synthetic numbers only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_BURST_GAP_S, DRILL_BREAK_S, SHOT_LOG_KEY, aboutText, combineCycles, cycleLaunches, defaultValueModel, detectCycles,
  factorValue, gameValue, measure, outlookText, paramSource, parkValue, pieceValue, pointsPerCycle, projectTeleop, readShotLog,
  sensitivity, spreadOf, teleopPoints, teleopWindow, thresholdOutlook, thresholdUnits,
} from '../../src/practice/value.ts';
import { validateSeason } from '../../shared/season.ts';

const packText = readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8');
/** A fresh validated copy of the shipped pack (a test may change it). */
const biobuzz = () => validateSeason(JSON.parse(packText)).pack;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} is not ${b}`);
const at = (...ts) => ts.map((t) => ({ t }));

// ------------------------------------------------------------------------------------------------ cycles

test('bursts and cycles: launches closer than 2 s are one burst; cycles run burst start to burst start', () => {
  assert.equal(DEFAULT_BURST_GAP_S, 2);
  const c = detectCycles(at(0, 1, 1.5, 10, 11, 20.5));
  assert.equal(c.bursts.length, 3);
  assert.deepEqual(c.bursts.map((b) => [b.startS, b.endS, b.launches]), [[0, 1.5, 3], [10, 11, 2], [20.5, 20.5, 1]]);
  assert.deepEqual(c.cycles, [10, 10.5]);
  assert.equal(c.launches, 6);
  near(c.cycleS.median, 10.25);
  assert.equal(c.pieces.median, 2);
});

test('burst gap edge: exactly burstGapS apart starts a new burst; just under joins', () => {
  assert.equal(detectCycles(at(0, 2)).bursts.length, 2);
  assert.equal(detectCycles(at(0, 1.999)).bursts.length, 1);
  assert.equal(detectCycles(at(0, 3), { burstGapS: 3 }).bursts.length, 2);
  assert.equal(detectCycles(at(0, 2.9), { burstGapS: 3 }).bursts.length, 1);
  // A chain of launches each under the gap stays one burst even when it spans more than the gap.
  assert.equal(detectCycles(at(0, 1.5, 3, 4.5)).bursts.length, 1);
});

test('the possession cap: pieces per cycle never exceed the limit, and capped bursts are counted', () => {
  const c = detectCycles(at(0, 0.3, 0.6, 0.9, 1.2, 1.5, 8, 8.4), { possessionMax: 4 });
  assert.equal(c.bursts[0].launches, 6);
  assert.equal(c.bursts[0].pieces, 4);
  assert.equal(c.bursts[0].capped, true);
  assert.equal(c.bursts[1].pieces, 2);
  assert.equal(c.cappedBursts, 1);
  assert.equal(detectCycles(at(0, 0.3, 0.6, 0.9, 1.2), {}).bursts[0].pieces, 5, 'no limit, no cap');
});

test('a launch count (a launchCount step) counts that many launches at once', () => {
  const c = detectCycles([{ t: 40, count: 3 }, { t: 50, count: 2 }, { t: 60, count: 0 }], { possessionMax: 4 });
  assert.deepEqual(c.bursts.map((b) => b.pieces), [3, 2]);
  assert.equal(c.launches, 5);
});

test('TELEOP-only cycles: launches outside the window are left out and counted', () => {
  const win = { startS: 38, endS: 158 };
  const c = detectCycles(at(5, 6, 20, 37.9, 40, 41, 52, 64, 158), { teleop: win });
  assert.deepEqual(c.bursts.map((b) => b.startS), [40, 52, 64]);
  assert.deepEqual(c.cycles, [12, 12]);
  assert.equal(c.outside, 5);
  assert.equal(c.launches, 4);
});

test('groups never share a burst or a cycle; breaks are not cycles', () => {
  const c = detectCycles([{ t: 40, group: 'a' }, { t: 50, group: 'a' }, { t: 41, group: 'b' }, { t: 60, group: 'b' }]);
  assert.equal(c.bursts.length, 4);
  assert.deepEqual(c.cycles.sort((x, y) => x - y), [10, 19]);
  const d = detectCycles(at(0, 10, 20, 20 + DRILL_BREAK_S, 30 + DRILL_BREAK_S), { breakS: DRILL_BREAK_S });
  assert.deepEqual(d.cycles, [10, 10, 10]);
  assert.equal(d.breaks, 1);
  const both = combineCycles(c, d);
  assert.equal(both.cycles.length, 5);
  assert.equal(both.bursts.length, 9);
  assert.equal(both.breaks, 1);
});

test('fewer than two bursts: no cycle time, but pieces per burst', () => {
  const c = detectCycles(at(40, 41));
  assert.equal(c.cycleS, null);
  assert.equal(c.pieces.median, 2);
  assert.equal(detectCycles([]).pieces, null);
});

test('median and spread (the middle half)', () => {
  const s = spreadOf([10, 8, 12, 9]);
  assert.deepEqual([s.n, s.min, s.max], [4, 8, 12]);
  near(s.median, 9.5);
  near(s.p25, 8.75);
  near(s.p75, 10.5);
  assert.equal(spreadOf([]), null);
  assert.equal(spreadOf([7]).median, 7);
});

test('TELEOP window from the pack (after AUTO and the transition) and with no pack', () => {
  assert.deepEqual(teleopWindow(biobuzz()), { startS: 38, endS: 158, seconds: 120 });
  assert.deepEqual(teleopWindow(null), { startS: 30, endS: 150, seconds: 120 });
});

// ------------------------------------------------------------------------------------------------ shot log and measure

test('the shot log key matches the shot session', () => {
  const src = readFileSync(new URL('../../src/pages/shooter/ShotSession.tsx', import.meta.url), 'utf8');
  assert.match(src, new RegExp(`SHOT_SESSION_KEY = '${SHOT_LOG_KEY.replace('.', '\\.')}'`));
});

test('readShotLog skips malformed rows and keeps the fields the card reads', () => {
  const rows = readShotLog([null, 3, { result: 'intoCell' }, { time: 1000, result: 'intoCell', rangeIn: 40, matchId: 'm1', matchS: 45, period: 'teleop', pending: true, legal: false }]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], { time: 1000, result: 'intoCell', tapedIn: null, rangeIn: 40, batteryV: null, legal: false, matchId: 'm1', matchS: 45, period: 'teleop', pending: true });
  assert.deepEqual(readShotLog('nope'), []);
});

test('cycle launches: the robot count wins for its match; drills use clock time', () => {
  const shots = [
    { time: 1_000_000, result: 'intoCell', matchId: 'm1', matchS: 40 },
    { time: 1_002_000, result: 'intoCell', matchId: 'm2', matchS: 50 },
    { time: 2_000_000, result: 'missedHive' },
  ];
  const sets = cycleLaunches(shots, [{ matchId: 'm1', matchS: 41, count: 3 }]);
  assert.deepEqual(sets.match.sort((a, b) => a.t - b.t), [{ t: 41, count: 3, group: 'm1' }, { t: 50, group: 'm2' }]);
  assert.deepEqual(sets.drill, [{ t: 2000, group: 'drill' }]);
});

test('measure: shots made per session and last match, make rate, and TELEOP cycles from a practice match', () => {
  const pack = biobuzz();
  const shots = [];
  // Match m1: bursts of 3 at TELEOP 40, 50, 60 s (two hits, one miss each); one AUTO shot at 10 s that never counts as a cycle.
  shots.push({ time: 1, result: 'intoCell', matchId: 'm1', matchS: 10 });
  for (const start of [40, 50, 60]) {
    shots.push({ time: start * 1000, result: 'intoCell', matchId: 'm1', matchS: start, rangeIn: 40 });
    shots.push({ time: start * 1000 + 500, result: 'intoCell', matchId: 'm1', matchS: start + 0.5, rangeIn: 40 });
    shots.push({ time: start * 1000 + 900, result: 'bouncedOut', matchId: 'm1', matchS: start + 0.9, rangeIn: 50 });
  }
  const m = measure(shots, pack);
  assert.equal(m.made.session, 7);
  assert.equal(m.made.attempts, 10);
  assert.deepEqual(m.made.lastMatch, { id: 'm1', hits: 7, attempts: 10 });
  assert.equal(m.rates.byDistance.length, 2);
  assert.deepEqual(m.cycles.cycles, [10, 10]);
  assert.equal(m.cycles.pieces.median, 3);
  assert.equal(m.cycles.outside, 1);
  assert.deepEqual(m.possession, { rule: 'G407', max: 4, elements: ['pollen', 'nectar'] });
});

// ------------------------------------------------------------------------------------------------ points

test('factor forms: a number, {param}, and {per: param}', () => {
  const pack = biobuzz();
  pack.params.push({ id: 'perCycleBonus', label: 'Bonus factor', unit: 'x', default: null, kind: 'measured' });
  assert.equal(factorValue(pack, 1.5, {}).value, 1.5);
  assert.equal(factorValue(pack, { param: 'perCycleBonus' }, { perCycleBonus: 3 }).value, 3);
  assert.equal(factorValue(pack, { param: 'perCycleBonus' }, { perCycleBonus: null }).value, null);
  near(factorValue(pack, { per: 'tipThreshold' }, { tipThreshold: 5 }).value, 0.2);
  assert.equal(factorValue(pack, { per: 'tipThreshold' }, { tipThreshold: 0 }).value, null);
  assert.equal(factorValue(pack, { per: 'nope' }, {}).unknownParam, 'nope');
});

test('points per piece: BIOBUZZ cellLaunch = 20 ÷ tipThreshold; FLOWER uses its owned points; {param} multiplies', () => {
  const pack = biobuzz();
  const cell = pack.valueModels.find((m) => m.id === 'cellLaunch');
  const pv = pieceValue(pack, cell, { tipThreshold: 5 });
  near(pv.value, 4);
  assert.deepEqual(pv.missing, []);
  const flower = pieceValue(pack, pack.valueModels.find((m) => m.id === 'flowerPlace'), {});
  assert.equal(flower.value, 2);
  assert.equal(teleopPoints(pack.achievements.find((a) => a.id === 'garden')), 1);
  pack.params.push({ id: 'gardenShare', label: 'GARDEN share', unit: 'x', default: null, kind: 'measured' });
  const custom = { id: 'custom', label: 'Custom', perPiece: [{ achievement: 'hiveTip', factor: { param: 'gardenShare' } }] };
  near(pieceValue(pack, custom, { gardenShare: 0.5 }).value, 10);
  assert.equal(pointsPerCycle(3, 0.75, 4), 9);
});

test('missing or unknown params: what to set, never a number', () => {
  const pack = biobuzz();
  const cell = pack.valueModels.find((m) => m.id === 'cellLaunch');
  const pv = pieceValue(pack, cell, { tipThreshold: null });
  assert.equal(pv.value, null);
  assert.deepEqual(pv.missing.map((p) => p.id), ['tipThreshold']);
  const bad = pieceValue(pack, { id: 'bad', label: 'Bad', perPiece: [{ achievement: 'nothing', factor: { per: 'nope' } }] }, {});
  assert.equal(bad.value, null);
  assert.equal(bad.problems.length, 2);
  const est = gameValue({ pack, params: { tipThreshold: null }, makeRate: 0.7, cycleS: 10, pieces: 3 });
  assert.equal(est.projection, null);
  assert.ok(est.needs.some((n) => n.startsWith('Set POLLEN per tip after the first (pieces)')), est.needs.join(' | '));
  assert.deepEqual(est.sensitivity, []);
  assert.ok(est.needs.some((n) => n.includes('it is measured on your field')));
  // A rule param says where in the manual it comes from, never "measured on your field".
  const rulePack = biobuzz();
  rulePack.params.push({ id: 'ruleFactor', label: 'Rule factor', unit: 'x', default: null, kind: 'rule', rule: '10.5.1' });
  assert.equal(paramSource(rulePack.params.at(-1)), 'it comes from the game manual (10.5.1)');
  rulePack.valueModels = [{ id: 'r', label: 'R', perPiece: [{ achievement: 'hiveTip', factor: { param: 'ruleFactor' } }] }];
  const ruleEst = gameValue({ pack: rulePack, params: {}, makeRate: 0.7, cycleS: 10, pieces: 3 });
  assert.ok(ruleEst.needs.includes('Set Rule factor (x): it comes from the game manual (10.5.1), and the estimate needs it.'), ruleEst.needs.join(' | '));
});

test('a pack without valueModels, no pack, and missing inputs each say what to set', () => {
  const pack = biobuzz();
  pack.valueModels = [];
  assert.equal(defaultValueModel(pack), null);
  const est = gameValue({ pack, params: {}, makeRate: 0.7, cycleS: 10, pieces: 3 });
  assert.ok(est.needs.some((n) => n.includes('no value models')));
  assert.equal(est.projection, null);
  const none = gameValue({ pack: null, params: {}, makeRate: 0.7, cycleS: 10, pieces: 3 });
  assert.ok(none.needs[0].startsWith('Pick a season'));
  const empty = gameValue({ pack: biobuzz(), params: { tipThreshold: 5 }, makeRate: null, cycleS: null, pieces: null });
  assert.equal(empty.needs.length, 3);
  assert.equal(empty.projection, null);
});

test('the default value model is the one the shot log feeds (BIOBUZZ: cellLaunch)', () => {
  assert.equal(defaultValueModel(biobuzz()).id, 'cellLaunch');
  assert.equal(defaultValueModel(null), null);
});

// ------------------------------------------------------------------------------------------------ projection and outlook

test('the projection: TELEOP seconds ÷ cycle time × points per cycle', () => {
  const p = projectTeleop({ makeRate: 0.75, cycleS: 10, pieces: 3, pieceValue: 4, teleopS: 120 });
  near(p.perCycle, 9);
  near(p.cycles, 12);
  near(p.made, 27);
  near(p.points, 108);
  assert.equal(projectTeleop({ makeRate: 0.75, cycleS: 0, pieces: 3, pieceValue: 4, teleopS: 120 }), null);
});

test('the whole estimate from the shipped pack, with the tip outlook read from the pack', () => {
  const pack = biobuzz();
  const est = gameValue({ pack, params: { tipThreshold: 5, firstTipLaunches: 2 }, makeRate: 0.75, cycleS: 10, pieces: 3 });
  assert.deepEqual(est.needs, []);
  near(est.projection.points, 108);
  assert.equal(est.teleopS, 120);
  // 27 made pieces: the first tip needs 2, each later one 5: 1 + floor(25 / 5) = 6.
  assert.equal(est.outlook.units, 6);
  assert.equal(est.outlook.firstFallback, false);
  assert.equal(outlookText(est.outlook), 'HIVE TIP count: about 6 in TELEOP. POLLINATOR 1 needs 4, and POLLINATOR 2 needs 7, over the whole match.');
  const champ = thresholdOutlook(pack, est.model, { tipThreshold: 5 }, 27, 'championship');
  assert.equal(champ.firstFallback, true);
  assert.equal(champ.units, 5);
  assert.match(outlookText(champ), /POLLINATOR 1 needs a number to be announced/);
  assert.equal(thresholdUnits(4, 5, 5), 0);
  // Pieces above the possession limit count as the limit.
  const capped = gameValue({ pack, params: { tipThreshold: 5 }, makeRate: 0.75, cycleS: 10, pieces: 6 });
  assert.equal(capped.pieces, 4);
  assert.equal(capped.piecesCapped, true);
});

test('PARK from the pack: end of AUTO and end of match', () => {
  assert.deepEqual(parkValue(biobuzz()), { achievement: 'park', label: 'PARK', points: 10, parts: 'end of AUTO 5 + end of match 5' });
  const pack = biobuzz();
  pack.achievements = pack.achievements.filter((a) => a.id !== 'park');
  assert.equal(parkValue(pack), null);
  assert.equal(parkValue(null), null);
});

// ------------------------------------------------------------------------------------------------ sensitivity

test('sensitivity: each row in points per match', () => {
  const base = { makeRate: 0.75, cycleS: 10, pieces: 3, pieceValue: 4, teleopS: 120 };
  const rows = sensitivity(base, { possession: { rule: 'G407', max: 4 }, park: parkValue(biobuzz()) });
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  near(by.rate.delta, 14.4); // 0.85: 12 cycles × 3 × 0.85 × 4 = 122.4
  near(by.cycle.delta, 12); // 9 s: 13.33 cycles × 9 = 120
  near(by.pieces.delta, 36); // 4 pieces: 12 × 4 × 0.75 × 4 = 144
  assert.equal(by.park.delta, 10);
  assert.equal(by.park.label, '+1 reliable PARK');
  assert.equal(by.rate.note, '75% to 85%.');
});

test('sensitivity edges: 100% make rate, a 1 s cycle, the possession limit, and no PARK', () => {
  const lim = { possession: { rule: 'G407', max: 4 } };
  const by = (b, o = lim) => Object.fromEntries(sensitivity(b, o).map((r) => [r.id, r]));
  const full = by({ makeRate: 1, cycleS: 1, pieces: 4, pieceValue: 4, teleopS: 120 });
  assert.equal(full.rate.delta, null);
  assert.equal(full.cycle.delta, null);
  assert.equal(full.pieces.delta, null);
  assert.match(full.pieces.note, /limit of 4 \(G407\)/);
  assert.equal(full.park, undefined);
  // 3.5 pieces: +1 stops at the limit.
  const half = by({ makeRate: 0.95, cycleS: 10, pieces: 3.5, pieceValue: 4, teleopS: 120 });
  near(half.rate.delta, 12 * 3.5 * 0.05 * 4);
  near(half.pieces.delta, 12 * 0.5 * 0.95 * 4);
});

test('expected-points wording', () => {
  assert.equal(aboutText(6.3), 'about +6 points per match');
  assert.equal(aboutText(1.2), 'about +1 point per match');
  assert.equal(aboutText(0.3), 'less than 1 point per match');
  assert.equal(aboutText(0), 'no change');
  assert.equal(aboutText(null), 'Not available');
});
