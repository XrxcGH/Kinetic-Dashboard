// Scoring engine tests (7b S4, PRACTICE-MATCH-SPEC §4.8 and §7): hand-computed matches for BIOBUZZ, DECODE, and
// Ultimate Goal with the inline packs of ./packs.mjs (synthetic). Every expected number below is worked out by hand in
// the comment next to it, from the pack's values only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSeason } from '../../shared/season.ts';
import {
  assignPeriod, counterDeltas, evalMetric, flowerOwner, reserveAt, scoreMatch, sessionAverages, unlockAtS,
} from '../../src/practice/score.ts';
import { biobuzzPack, decodePack, ultimateGoalPack } from './packs.mjs';

function load(raw) {
  const v = validateSeason(raw);
  assert.deepEqual(v.errors, []);
  return v.pack;
}
const BIOBUZZ = load(biobuzzPack());
const DECODE = load(decodePack());
const UG = load(ultimateGoalPack());

// ------------------------------------------------------------------------------------------------ BIOBUZZ

test('BIOBUZZ FLOWER owner: the top-most NECTAR decides, whoever placed it', () => {
  assert.equal(flowerOwner(['nectar:red', 'pollen', 'nectar:blue', 'nectar:red'], BIOBUZZ), 'red');
  assert.equal(flowerOwner(['nectar:red', 'nectar:blue', 'pollen', 'pollen'], BIOBUZZ), 'blue');
  assert.equal(flowerOwner(['pollen', 'pollen'], BIOBUZZ), null);
  assert.equal(flowerOwner([], BIOBUZZ.achievements[4]), null);
  assert.equal(flowerOwner(['nectar:blue'], BIOBUZZ.achievements[4].stack), 'blue');
});

test('BIOBUZZ FLOWER points: 2 per element in an owned FLOWER plus the bottom NECTAR bonus', () => {
  const stacks = [
    ['nectar:red', 'pollen', 'pollen', 'nectar:blue', 'nectar:red'], // red owns: 5 x 2 = 10, bottom red NECTAR +5 = 15
    ['pollen', 'nectar:red', 'nectar:blue'], // blue owns: 3 x 2 = 6, bottom POLLEN, no bonus
    ['pollen', 'pollen'], // nobody owns it
    ['nectar:blue', 'nectar:red'], // red owns: 2 x 2 = 4, bottom NECTAR is blue, no bonus for red
  ];
  const red = scoreMatch(BIOBUZZ, { values: { flower: { teleop: stacks } } }, { alliance: 'red' });
  assert.deepEqual(red.byAchievement.flower.teleop, { count: 2, points: 19 });
  assert.equal(red.teleop, 19);
  assert.equal(red.auto, 0);
  const blue = scoreMatch(BIOBUZZ, { values: { flower: { teleop: stacks } } }, { alliance: 'blue' });
  assert.deepEqual(blue.byAchievement.flower.teleop, { count: 1, points: 6 });
  // Only the pack's 4 FLOWERS count.
  const extra = scoreMatch(BIOBUZZ, { values: { flower: { teleop: [...stacks, ['nectar:red']] } } }, { alliance: 'red' });
  assert.equal(extra.byAchievement.flower.points, 19);
});

test('BIOBUZZ periods: tips before TELEOP start count as AUTO, including in the transition', () => {
  assert.deepEqual(assignPeriod(BIOBUZZ, 10, 'hiveTip'), { kind: 'auto', periodId: 'auto', scoresAs: 'auto', penalized: false });
  assert.deepEqual(assignPeriod(BIOBUZZ, 30, 'hiveTip'), { kind: 'transition', periodId: 'transition', scoresAs: 'auto', penalized: false });
  assert.deepEqual(assignPeriod(BIOBUZZ, 37.9, 'hiveTip'), { kind: 'transition', periodId: 'transition', scoresAs: 'auto', penalized: false });
  assert.deepEqual(assignPeriod(BIOBUZZ, 38, 'hiveTip'), { kind: 'teleop', periodId: 'teleop', scoresAs: 'teleop', penalized: false });
  // No autoCutoff: a transition change counts toward TELEOP and is flagged.
  assert.deepEqual(assignPeriod(BIOBUZZ, 33, 'garden'), { kind: 'transition', periodId: 'transition', scoresAs: 'teleop', penalized: true });
  assert.deepEqual(assignPeriod(BIOBUZZ, 158, 'hiveTip'), { kind: 'teleop', periodId: 'teleop', scoresAs: 'teleop', penalized: false });
  assert.equal(assignPeriod(BIOBUZZ, 158.5).kind, 'after');
  assert.equal(assignPeriod(BIOBUZZ, -1).kind, 'pre');
  // No pack: today's 30 s AUTO and 120 s TELEOP with no transition.
  assert.equal(assignPeriod(null, 29.9).scoresAs, 'auto');
  assert.equal(assignPeriod(null, 30).scoresAs, 'teleop');

  // Tips at 10 s (AUTO), 33 s (transition, AUTO), 38 s and 100 s (TELEOP): 2 x 20 AUTO + 2 x 20 TELEOP.
  const tips = [10, 33, 38, 100].map((matchS) => ({ matchS, achievement: 'hiveTip', delta: 1, source: 'you' }));
  const r = scoreMatch(BIOBUZZ, { events: tips });
  assert.deepEqual(r.byAchievement.hiveTip.auto, { count: 2, points: 40 });
  assert.deepEqual(r.byAchievement.hiveTip.teleop, { count: 2, points: 40 });
  assert.equal(r.auto, 40);
  assert.equal(r.teleop, 40);
  assert.equal(evalMetric(BIOBUZZ, r, 'count:hiveTip'), 4);
  assert.equal(evalMetric(BIOBUZZ, r, 'count:hiveTip@auto'), 2);
  assert.equal(evalMetric(BIOBUZZ, r, 'points:hiveTip@teleop'), 40);
});

test('BIOBUZZ events: undo, out-of-match times, and unknown achievements', () => {
  const r = scoreMatch(BIOBUZZ, {
    events: [
      { matchS: 50, achievement: 'hiveTip', delta: 1 },
      { matchS: 51, achievement: 'hiveTip', delta: 1 },
      { matchS: 52, achievement: 'hiveTip', delta: -1 }, // undo
      { matchS: 170, achievement: 'hiveTip', delta: 1 }, // after the end
      { matchS: 60, achievement: 'beeDance', delta: 1 },
    ],
  });
  assert.equal(r.byAchievement.hiveTip.count, 1);
  assert.equal(r.notes.length, 2);
});

test('BIOBUZZ SWARM from LEAVE + PARK: met with two robots, not with one', () => {
  // Two robots: LEAVE 2 x 3 = 6, AUTO PARK 2 x 5 = 10, total 16 >= 16.
  const two = scoreMatch(BIOBUZZ, { values: { leave: { auto: [true, true] }, park: { auto: [true, true] } } }, { robots: 2 });
  assert.equal(evalMetric(BIOBUZZ, two, 'points:leave+park'), 16);
  const swarm = two.rp.find((x) => x.id === 'swarm');
  assert.deepEqual(swarm, { id: 'swarm', label: 'SWARM', rp: 1, metric: 'points:leave+park', value: 16, threshold: 16, tba: false, met: true });
  assert.equal(two.auto, 16);
  // Solo: our robot only. LEAVE 3 + AUTO PARK 5 + TELEOP PARK 5 = 13 < 16; the partner's entries are not counted.
  const solo = scoreMatch(
    BIOBUZZ,
    { values: { leave: { auto: [true, true] }, park: { auto: [true, true], teleop: [true, true] } } },
    { robots: 1 },
  );
  assert.equal(solo.noFouls, 13);
  assert.equal(solo.rp.find((x) => x.id === 'swarm').met, false);
});

test('BIOBUZZ POLLINATOR thresholds by event tier; championship is TBA', () => {
  const tips = (n) => ({ values: { hiveTip: { teleop: n } } });
  const four = scoreMatch(BIOBUZZ, tips(4));
  assert.deepEqual(four.rp.filter((x) => x.id.startsWith('pollinator')).map((x) => [x.id, x.value, x.threshold, x.met]), [
    ['pollinator1', 4, 4, true],
    ['pollinator2', 4, 7, false],
  ]);
  assert.equal(four.rankingScore, 1);
  const seven = scoreMatch(BIOBUZZ, tips(7), { eventTier: 'regional' });
  assert.deepEqual(seven.rp.filter((x) => x.metric).map((x) => x.met), [false, true, true]);
  assert.equal(seven.rankingScore, 2);
  const champ = scoreMatch(BIOBUZZ, tips(7), { eventTier: 'championship' });
  for (const r of champ.rp.filter((x) => x.metric)) {
    assert.equal(r.tba, true);
    assert.equal(r.threshold, null);
    assert.equal(r.met, null);
  }
  assert.equal(champ.rankingScore, 0);
  // WIN and TIE are not available in a solo match unless an outcome is given.
  assert.deepEqual(four.rp.filter((x) => !x.metric).map((x) => x.met), [null, null]);
  const won = scoreMatch(BIOBUZZ, tips(4), { outcome: 'win' });
  assert.deepEqual(won.rp.filter((x) => !x.metric).map((x) => x.met), [true, false]);
  assert.equal(won.rankingScore, 4); // POLLINATOR 1 + WIN 3
  assert.equal(evalMetric(BIOBUZZ, won, 'rankingScore'), 4);
});

test('BIOBUZZ reserve counter (G426, derived)', () => {
  // Start: nothing may be entered; all 5 staged; Ref Tablet minimum out of play max(0, 5 - 0) = 5.
  assert.deepEqual(reserveAt(BIOBUZZ, 0, 0, 158), { mayEnter: 0, stillStaged: 5, minOutOfPlay: 5, allowed: 0, allIn: false });
  // After the first own tip: 1 may enter; minimum out of play 4.
  assert.deepEqual(reserveAt(BIOBUZZ, 1, 0, 140), { mayEnter: 1, stillStaged: 5, minOutOfPlay: 4, allowed: 1, allIn: false });
  // Capped at the 5 staged: 7 tips, 2 entered → 3 more; minimum out of play max(0, 5 - 7) = 0.
  assert.deepEqual(reserveAt(BIOBUZZ, 7, 2, 100), { mayEnter: 3, stillStaged: 3, minOutOfPlay: 0, allowed: 5, allIn: false });
  // 61 s left: still one per tip. 60 s left: every remaining staged NECTAR, minus entries; minimum 0.
  assert.deepEqual(reserveAt(BIOBUZZ, 1, 1, 61), { mayEnter: 0, stillStaged: 4, minOutOfPlay: 4, allowed: 1, allIn: false });
  assert.deepEqual(reserveAt(BIOBUZZ, 1, 1, 60), { mayEnter: 4, stillStaged: 4, minOutOfPlay: 0, allowed: 5, allIn: true });
  // Entered more than allowed: nothing more may enter, never negative.
  assert.equal(reserveAt(BIOBUZZ, 0, 2, 120).mayEnter, 0);
  assert.equal(reserveAt(BIOBUZZ, 0, 9, 10).stillStaged, 0);
  assert.equal(reserveAt(DECODE, 3, 0, 60), null);
  // `allAt.phase` counts inside that period: 60 s left in TELEOP is 60 s left in the match here.
  const phased = biobuzzPack();
  phased.staging.reserve.allAt = { remainingS: 60, phase: 'teleop' };
  assert.equal(reserveAt(load(phased), 0, 0, 60).allIn, true);
});

test('BIOBUZZ gauge: final CELL occupancy x 2, never applied live', () => {
  const gauges = [
    { achievement: 'cellLeftover', matchS: 150, value: 3 },
    { achievement: 'cellLeftover', matchS: 100, value: 2 },
  ];
  const live = scoreMatch(BIOBUZZ, { gauges });
  assert.deepEqual(live.byAchievement.cellLeftover.teleop, { count: 0, points: 0 });
  const review = scoreMatch(BIOBUZZ, { gauges }, { final: true });
  assert.deepEqual(review.byAchievement.cellLeftover.teleop, { count: 3, points: 6 }); // last reading 3 x 2
  // The user's at-rest entry wins over the gauge.
  const edited = scoreMatch(BIOBUZZ, { gauges, values: { cellLeftover: { teleop: 1 } } }, { final: true });
  assert.equal(edited.byAchievement.cellLeftover.points, 2);
  // A gauge on a live achievement is not an at-rest count.
  const tipsGauge = scoreMatch(BIOBUZZ, { gauges: [{ achievement: 'hiveTip', matchS: 150, value: 5 }] }, { final: true });
  assert.equal(tipsGauge.byAchievement.hiveTip.count, 0);
});

test('BIOBUZZ robot scoreCount: a decrease is ignored', () => {
  const samples = [
    { achievement: 'hiveTip', matchS: 40, value: 1 },
    { achievement: 'hiveTip', matchS: 50, value: 2 },
    { achievement: 'hiveTip', matchS: 60, value: 1 }, // decrease: ignored
    { achievement: 'hiveTip', matchS: 70, value: 2 }, // back to the high mark: nothing new
    { achievement: 'hiveTip', matchS: 80, value: 3 }, // +1
  ];
  const d = counterDeltas(samples);
  assert.deepEqual(d.events.map((e) => [e.matchS, e.delta, e.source]), [[40, 1, 'robot'], [50, 1, 'robot'], [80, 1, 'robot']]);
  assert.equal(d.decreases, 1);
  const r = scoreMatch(BIOBUZZ, { robotCounts: samples });
  assert.deepEqual(r.byAchievement.hiveTip.teleop, { count: 3, points: 60 });
  assert.equal(r.ignoredDecreases, 1);
  assert.equal(r.notes.length, 1);
  // A jump of 2 between samples counts as 2; a sample in AUTO counts as AUTO.
  const jump = scoreMatch(BIOBUZZ, { robotCounts: [{ achievement: 'hiveTip', matchS: 20, value: 2 }] });
  assert.deepEqual(jump.byAchievement.hiveTip.auto, { count: 2, points: 40 });
  assert.equal(counterDeltas(samples, 'simulator').events[0].source, 'simulator');
});

test('BIOBUZZ fouls: committed are shown apart, received add to the total', () => {
  // TELEOP: 2 tips = 40, GARDEN 3 = 3. Committed MINOR + MAJOR = 25 to the opponent. Received MAJOR = 20.
  const r = scoreMatch(BIOBUZZ, {
    values: { hiveTip: { teleop: 2 }, garden: { teleop: 3 } },
    fouls: { committed: { minor: 1, major: 1 }, received: { major: 1 } },
  });
  assert.equal(r.noFouls, 43);
  assert.equal(r.foulsCommitted, 25);
  assert.equal(r.foulsReceived, 20);
  assert.equal(r.total, 63);
  assert.equal(evalMetric(BIOBUZZ, r, 'points:total'), 63);
  assert.equal(evalMetric(BIOBUZZ, r, 'points:foulsCommitted'), 25);
});

test('unlock: counter changes before an unlock are not counted', () => {
  const raw = biobuzzPack();
  raw.achievements[5].unlock = { phase: 'teleop', remainingS: 60 }; // GARDEN unlocks at match time 98 s
  const pack = load(raw);
  assert.equal(unlockAtS(pack, pack.achievements[5]), 98);
  assert.equal(unlockAtS(pack, pack.achievements[2]), null);
  const r = scoreMatch(pack, { events: [{ matchS: 90, achievement: 'garden', delta: 1 }, { matchS: 98, achievement: 'garden', delta: 1 }] });
  assert.equal(r.byAchievement.garden.count, 1);
  assert.match(r.notes[0], /before it unlocks/);
  // Undoing an uncounted tap before the unlock takes nothing away from a later counted one.
  const undo = scoreMatch(pack, {
    events: [
      { matchS: 90, achievement: 'garden', delta: 1 },
      { matchS: 91, achievement: 'garden', delta: -1 },
      { matchS: 100, achievement: 'garden', delta: 1 },
    ],
  });
  assert.equal(undo.byAchievement.garden.count, 1);
  assert.equal(undo.notes.length, 1);
});

test('counter events for an achievement that is not a counter are noted, not counted', () => {
  // A robot chip or a mistyped event aimed at LEAVE (a toggle) changes nothing and says so once.
  const r = scoreMatch(BIOBUZZ, { events: [10, 12].map((matchS) => ({ matchS, achievement: 'leave', delta: 1 })) });
  assert.equal(r.byAchievement.leave.count, 0);
  assert.equal(r.auto, 0);
  assert.equal(r.notes.length, 1);
  assert.match(r.notes[0], /LEAVE is not a counter/);
});

test('BIOBUZZ full match, hand-computed', () => {
  // AUTO: LEAVE 3, AUTO PARK 5, 1 tip 20 = 28. TELEOP: 2 tips 40, CELL leftovers 2 x 2 = 4, GARDEN 5, one owned FLOWER
  // [nectar:red, pollen, nectar:red] = 3 x 2 + 5 = 11, TELEOP PARK 5 = 65. Total 93; POLLINATOR 1 not met (3 tips).
  const r = scoreMatch(
    BIOBUZZ,
    {
      values: {
        leave: { auto: [true] },
        park: { auto: [true], teleop: [true] },
        cellLeftover: { teleop: 2 },
        garden: { teleop: 5 },
        flower: { teleop: [['nectar:red', 'pollen', 'nectar:red'], [], [], []] },
      },
      events: [12, 80, 120].map((matchS) => ({ matchS, achievement: 'hiveTip', delta: 1 })),
    },
    { robots: 1 },
  );
  assert.equal(r.auto, 28);
  assert.equal(r.teleop, 65);
  assert.equal(r.total, 93);
  assert.equal(r.rankingScore, 0);
  assert.deepEqual(r.metrics, {
    'points:leave+park': 13,
    'count:hiveTip': 3,
    rankingScore: 0,
    'avg:points:noFouls': 93,
    'avg:count:hiveTip': 3,
    'avg:points:auto': 28,
    random: null,
  });
});

test('tiebreak averages follow the pack order', () => {
  const m1 = scoreMatch(BIOBUZZ, { values: { leave: { auto: [true] }, hiveTip: { auto: 1, teleop: 3 } } }); // auto 23, teleop 60, 4 tips, RS 1
  const m2 = scoreMatch(BIOBUZZ, { values: { hiveTip: { teleop: 1 }, garden: { teleop: 4 } } }); // auto 0, teleop 24, 1 tip, RS 0
  assert.deepEqual(sessionAverages(BIOBUZZ, [m1, m2]), [
    { metric: 'rankingScore', value: 0.5 },
    { metric: 'avg:points:noFouls', value: 53.5 },
    { metric: 'avg:count:hiveTip', value: 2.5 },
    { metric: 'avg:points:auto', value: 11.5 },
    { metric: 'random', value: null },
  ]);
  assert.deepEqual(sessionAverages(BIOBUZZ, []).map((x) => x.value), [null, null, null, null, null]);
});

// ------------------------------------------------------------------------------------------------ DECODE

test('DECODE BASE levels and the alliance bonus', () => {
  // Both robots fully in BASE: 10 + 10 + bonus 10 = 30.
  const both = scoreMatch(DECODE, { values: { base: { teleop: ['full', 'full'] } } }, { robots: 2 });
  assert.deepEqual(both.byAchievement.base.teleop, { count: 2, points: 30 });
  // One full, one partial: 10 + 5, no bonus.
  const mixed = scoreMatch(DECODE, { values: { base: { teleop: ['full', 'partial'] } } }, { robots: 2 });
  assert.equal(mixed.byAchievement.base.points, 15);
  // Solo: only our robot counts and the bonus needs both robots.
  const solo = scoreMatch(DECODE, { values: { base: { teleop: ['full', 'full'] } } }, { robots: 1 });
  assert.equal(solo.byAchievement.base.points, 10);
  const none = scoreMatch(DECODE, { values: { base: { teleop: [null, 'unknown'] } } }, { robots: 2 });
  assert.deepEqual(none.byAchievement.base.teleop, { count: 0, points: 0 });
});

test('DECODE PATTERN against the chosen MOTIF', () => {
  // MOTIF GPP repeats GPP GPP GPP. Slots G P P | G G P | P P P match at 0,1,2,3,5,7,8 = 7 x 2 = 14.
  const slots = ['green', 'purple', 'purple', 'green', 'green', 'purple', 'purple', 'purple', 'purple'];
  const r = scoreMatch(DECODE, { values: { pattern: { teleop: slots } }, matchSetup: { motif: 'GPP' } });
  assert.deepEqual(r.byAchievement.pattern.teleop, { count: 7, points: 14 });
  // Same slots against PPG (PPG PPG PPG): matches at 1, 6, and 7 = 3 x 2 = 6.
  const ppg = scoreMatch(DECODE, { values: { pattern: { teleop: slots } }, matchSetup: { motif: 'PPG' } });
  assert.equal(ppg.byAchievement.pattern.points, 6);
  // No MOTIF picked: nothing scored, and a note asks for it.
  const unset = scoreMatch(DECODE, { values: { pattern: { teleop: slots } } });
  assert.equal(unset.byAchievement.pattern.points, 0);
  assert.match(unset.notes[0], /Pick the MOTIF/);
  // Empty slots (null) never match.
  const gaps = scoreMatch(DECODE, { values: { pattern: { auto: ['green', null, 'purple'] } }, matchSetup: { motif: 'GPP' } });
  assert.deepEqual(gaps.byAchievement.pattern.auto, { count: 2, points: 4 });
});

test('DECODE ranking points by tier from a full match', () => {
  // LEAVE both 6; BASE both full 30 → MOVEMENT 36 (default 16 met, regional 21 met).
  // CLASSIFIED 6 AUTO + 30 TELEOP, OVERFLOW 2 TELEOP → GOAL count 38 (default 36 met, regional 42 not, championship 67 not).
  // PATTERN AUTO 3 matches (6) + TELEOP 7 matches (14) = 20 (default 18 met, regional 22 not).
  const inputs = {
    values: {
      leave: { auto: [true, true] },
      base: { teleop: ['full', 'full'] },
      classified: { auto: 6, teleop: 30 },
      overflow: { teleop: 2 },
      pattern: {
        auto: ['green', 'purple', 'purple'],
        teleop: ['green', 'purple', 'purple', 'green', 'green', 'purple', 'purple', 'purple', 'purple'],
      },
    },
    matchSetup: { motif: 'GPP' },
  };
  const def = scoreMatch(DECODE, inputs, { robots: 2 });
  assert.deepEqual(def.rp.filter((x) => x.metric).map((x) => [x.id, x.value, x.met]), [
    ['movement', 36, true],
    ['goal', 38, true],
    ['patternRp', 20, true],
  ]);
  assert.equal(def.rankingScore, 3);
  // AUTO: LEAVE 6 + CLASSIFIED 18 + PATTERN 6 = 30. TELEOP: CLASSIFIED 90 + OVERFLOW 2 + PATTERN 14 + BASE 30 = 136.
  assert.equal(def.auto, 30);
  assert.equal(def.teleop, 136);
  const reg = scoreMatch(DECODE, inputs, { robots: 2, eventTier: 'regional' });
  assert.deepEqual(reg.rp.filter((x) => x.metric).map((x) => x.met), [true, false, false]);
  const champ = scoreMatch(DECODE, inputs, { robots: 2, eventTier: 'championship' });
  assert.deepEqual(champ.rp.filter((x) => x.metric).map((x) => [x.threshold, x.met]), [[21, true], [67, false], [22, false]]);
});

test('DECODE launch rule that does not score: points dropped, MAJOR per piece to the opponent (schema test values)', () => {
  const r = scoreMatch(DECODE, {
    events: [
      { matchS: 50, achievement: 'classified', delta: 1, legal: false },
      { matchS: 55, achievement: 'classified', delta: 1, legal: true },
      { matchS: 60, achievement: 'classified', delta: 1, legal: null },
    ],
  });
  assert.equal(r.byAchievement.classified.count, 2);
  assert.deepEqual(r.penalized, [{ achievement: 'classified', rule: 'G416', foul: 'major', pieces: 1, scored: false, foulPoints: 15 }]);
  assert.equal(r.foulsCommitted, 15);

  // Undo of that illegal launch: the foul goes away and the legal count stays 2 (it never held the dropped piece).
  const undone = scoreMatch(DECODE, {
    events: [
      { matchS: 50, achievement: 'classified', delta: 1, legal: false },
      { matchS: 51, achievement: 'classified', delta: -1, legal: false },
      { matchS: 55, achievement: 'classified', delta: 1, legal: true },
      { matchS: 60, achievement: 'classified', delta: 1, legal: true },
    ],
  });
  assert.equal(undone.byAchievement.classified.count, 2);
  assert.deepEqual(undone.penalized, []);
  assert.equal(undone.foulsCommitted, 0);
});

// ------------------------------------------------------------------------------------------------ Ultimate Goal

test('Ultimate Goal: scored but penalized (points kept, MAJOR 30 per ring to the opponent)', () => {
  // TELEOP: 2 High from outside the Launch Zone = 2 x 6 = 12 kept; 1 Mid legal = 4; 1 Low from outside = 2 (Low is
  // legal anywhere). AUTO: 1 High legal = 12. GS12 MAJOR 30 x 2 rings = 60 to the opponent.
  const r = scoreMatch(UG, {
    events: [
      { matchS: 20, achievement: 'high', delta: 1, legal: true, source: 'shot' },
      { matchS: 50, achievement: 'high', delta: 1, legal: false, source: 'shot' },
      { matchS: 52, achievement: 'high', delta: 1, legal: false, source: 'shot' },
      { matchS: 60, achievement: 'mid', delta: 1, legal: true, source: 'shot' },
      { matchS: 70, achievement: 'low', delta: 1, legal: false, source: 'shot' },
    ],
  });
  assert.equal(r.auto, 12);
  assert.equal(r.teleop, 18);
  assert.equal(r.noFouls, 30);
  assert.equal(r.total, 30);
  assert.deepEqual(r.penalized, [{ achievement: 'high', rule: 'GS12', foul: 'major', pieces: 2, scored: true, foulPoints: 60 }]);
  assert.equal(r.foulsCommitted, 60);
});

test('Ultimate Goal: Power Shot (GS13) and a per-match launch rule', () => {
  const raw = ultimateGoalPack();
  raw.launch.rules[1].illegal.unit = 'match';
  const pack = load(raw);
  // 3 Power Shots in AUTO from outside: 3 x 15 = 45 kept, one MAJOR 30 for the match.
  const r = scoreMatch(pack, { events: [5, 6, 7].map((matchS) => ({ matchS, achievement: 'powerShot', delta: 1, legal: false })) });
  assert.equal(r.auto, 45);
  assert.deepEqual(r.penalized, [{ achievement: 'powerShot', rule: 'GS13', foul: 'major', pieces: 3, scored: true, foulPoints: 30 }]);
});

test('Ultimate Goal full match with levels and no metric ranking points', () => {
  // AUTO: Wobble delivered 15, Launch Line 5, 3 High 36 = 56. TELEOP: 4 High 24, Wobble Goal in the Drop Zone 20, 2 rings
  // on it 10 = 54. Total 110. Win 2 RP when the outcome is given.
  const r = scoreMatch(
    UG,
    {
      values: {
        wobbleDelivered: { auto: 1 },
        navigate: { auto: [true] },
        high: { auto: 3, teleop: 4 },
        wobbleEnd: { teleop: ['dropZone'] },
        ringsOnWobble: { teleop: 2 },
      },
    },
    { robots: 1, outcome: 'win' },
  );
  assert.equal(r.auto, 56);
  assert.equal(r.teleop, 54);
  assert.equal(r.total, 110);
  assert.equal(r.rankingScore, 2);
  assert.deepEqual(sessionAverages(UG, [r]), [
    { metric: 'rankingScore', value: 2 },
    { metric: 'avg:points:auto', value: 56 },
    { metric: 'random', value: null },
  ]);
});

test('evalMetric: unknown ids and bad metrics give null', () => {
  const r = scoreMatch(BIOBUZZ, {});
  assert.equal(evalMetric(BIOBUZZ, r, 'count:beeDance'), null);
  assert.equal(evalMetric(BIOBUZZ, r, 'not a metric'), null);
  assert.equal(evalMetric(BIOBUZZ, r, 'random'), null);
  assert.equal(evalMetric(BIOBUZZ, r, 'points:total'), 0);
});
