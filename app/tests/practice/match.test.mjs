// Practice match sheet tests (7b S6, PRACTICE-MATCH-SPEC §4.7): the scorer's groups for BIOBUZZ and the DECODE fixture,
// live counters landing in their period (the transition counts as AUTO for HIVE TIP), never below zero, Undo, per-robot
// switches in Solo and Two robots, FLOWER stacks with owner and bottom bonus in words, fouls on both sides, the G426
// reserve counter, the G410 unlock, the tip assist, ranking point rows, and the totals summary.  Every expected number is
// worked out from the pack in the comment next to it.  BIOBUZZ timing: AUTO 0-30 s, transition 30-38 s, TELEOP 38-158 s.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSeason } from '../../shared/season.ts';
import {
  applyChange, cap, counterInPeriod, emptyDoc, isLocked, listWords, outcomeRpNote, periodLabelAt, reserveView, robotNames, rpRows,
  scoreSheet, scorerGroups, stackWords, tipAssist, totalsSummary, undoChange, undoLabel, unlockReason, UNDO_LIMIT,
} from '../../src/practice/match.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = (rel) => {
  const v = validateSeason(JSON.parse(fs.readFileSync(path.join(APP, rel), 'utf8')));
  assert.deepEqual(v.errors, []);
  return v.pack;
};
const BIOBUZZ = load('shared/seasons/ftc-2026-biobuzz.season.json');
const DECODE = load('tests/fixtures/seasons/ftc-2025-decode.season.json');

const opts = (o = {}) => ({ alliance: 'red', mode: 'solo', eventTier: 'default', matchSetup: {}, final: false, ...o });
/** Applies changes in order, each at its own match time ([change, matchS]). */
function play(pack, steps, mode = 'solo', doc = emptyDoc()) {
  for (const [change, matchS, source] of steps) doc = applyChange(doc, change, { pack, matchS, mode, source });
  return doc;
}
const ids = (items) => items.map((i) => `${i.achievement.id}:${i.period}`);

test('BIOBUZZ groups: end of AUTO, during the match, and at the end', () => {
  const g = scorerGroups(BIOBUZZ);
  assert.deepEqual(ids(g.endOfAuto), ['leave:auto', 'park:auto']);
  assert.deepEqual(ids(g.live), ['hiveTip:teleop', 'flower:teleop']);
  assert.deepEqual(ids(g.atEnd), ['park:teleop', 'cellLeftover:teleop', 'garden:teleop']);
});

test('DECODE groups: levels and the pattern go where their assessment says', () => {
  const g = scorerGroups(DECODE);
  assert.deepEqual(ids(g.endOfAuto), ['leave:auto', 'pattern:auto']);
  assert.deepEqual(ids(g.live), ['classified:teleop', 'overflow:teleop']);
  assert.deepEqual(ids(g.atEnd), ['depot:teleop', 'pattern:teleop', 'base:teleop']);
});

test('a live counter lands in the period it happens; the transition counts as AUTO for HIVE TIP', () => {
  const tip = { kind: 'counter', achievement: 'hiveTip', delta: 1 };
  let doc = play(BIOBUZZ, [[tip, null]]);
  assert.equal(doc.sheet.log.length, 0, 'before the start a live tap does nothing');
  doc = play(BIOBUZZ, [[tip, 10], [tip, 34], [tip, 50]], 'solo', doc);
  const r = scoreSheet(BIOBUZZ, doc.sheet, opts());
  // AUTO: the tips at 10 s and 34 s (autoCutoff teleopStart) = 2 x 20 = 40; TELEOP: 1 x 20 = 20.
  assert.equal(r.byAchievement.hiveTip.auto.count, 2);
  assert.equal(r.byAchievement.hiveTip.teleop.count, 1);
  assert.equal(r.auto, 40);
  assert.equal(r.teleop, 20);
  assert.deepEqual(doc.sheet.log.map((e) => [e.period, e.change]), [['AUTO', '+1 (AUTO)'], ['Transition', '+1 (AUTO)'], ['TELEOP', '+1 (TELEOP)']]);
  assert.equal(counterInPeriod(BIOBUZZ, doc.sheet, 'hiveTip', 'auto'), 2);
});

test('a counter never goes below zero in its period, and Undo restores the sheet before the change', () => {
  const minus = { kind: 'counter', achievement: 'hiveTip', delta: -1 };
  let doc = play(BIOBUZZ, [[{ kind: 'counter', achievement: 'hiveTip', delta: 1 }, 10]]);
  const same = applyChange(doc, minus, { pack: BIOBUZZ, matchS: 50, mode: 'solo' });
  assert.equal(same, doc, 'no TELEOP tips to take away');
  doc = applyChange(doc, minus, { pack: BIOBUZZ, matchS: 20, mode: 'solo' });
  assert.equal(scoreSheet(BIOBUZZ, doc.sheet, opts()).total, 0);
  assert.equal(undoLabel(doc), 'HIVE TIP −1 (AUTO)');
  doc = undoChange(doc);
  assert.equal(scoreSheet(BIOBUZZ, doc.sheet, opts()).total, 20);
  assert.equal(doc.sheet.log.length, 1, 'the log line went with it');
  doc = undoChange(undoChange(doc));
  assert.equal(doc.sheet.log.length, 0);
  assert.equal(undoChange(doc), doc, 'nothing left to undo');
});

test('review corrections put a count in AUTO or TELEOP whatever the time', () => {
  const doc = play(BIOBUZZ, [[{ kind: 'counter', achievement: 'hiveTip', delta: 1, period: 'auto' }, 158], [{ kind: 'counter', achievement: 'hiveTip', delta: 2, period: 'teleop' }, 158]]);
  const r = scoreSheet(BIOBUZZ, doc.sheet, opts({ final: true }));
  assert.equal(r.byAchievement.hiveTip.auto.count, 1);
  assert.equal(r.byAchievement.hiveTip.teleop.count, 2);
});

test('switches per robot: Solo counts our robot, Two robots counts both', () => {
  assert.deepEqual(robotNames(BIOBUZZ, 'solo'), ['Our robot']);
  assert.deepEqual(robotNames(BIOBUZZ, 'two'), ['Robot 1', 'Robot 2']);
  const leave = (robot) => ({ kind: 'toggle', achievement: 'leave', period: 'auto', robot, on: true });
  const solo = play(BIOBUZZ, [[leave(0), 30], [leave(1), 30]]);
  assert.equal(solo.sheet.log.length, 1, 'Solo has no second robot');
  assert.equal(scoreSheet(BIOBUZZ, solo.sheet, opts()).auto, 3);
  const two = play(BIOBUZZ, [[leave(0), 30], [leave(1), 30], [{ kind: 'toggle', achievement: 'park', period: 'teleop', robot: 1, on: true }, 158]], 'two');
  const r = scoreSheet(BIOBUZZ, two.sheet, opts({ mode: 'two' }));
  // LEAVE 2 x 3 = 6 in AUTO; TELEOP PARK 1 x 5 = 5.
  assert.equal(r.auto, 6);
  assert.equal(r.teleop, 5);
  assert.equal(two.sheet.log[2].what, 'PARK (TELEOP)');
  assert.equal(two.sheet.log[2].change, 'Robot 2: yes');
});

test('FLOWER stacks: owner, points, and the bottom bonus in words', () => {
  const add = (stack, ref) => [{ kind: 'stackAdd', achievement: 'flower', stack, ref }, 110];
  const doc = play(BIOBUZZ, [add(0, 'nectar:red'), add(0, 'pollen'), add(0, 'nectar:red'), add(1, 'pollen'), add(1, 'nectar:blue'), add(2, 'nectar:red'), [{ kind: 'stackPop', achievement: 'flower', stack: 2 }, 111]]);
  const r = scoreSheet(BIOBUZZ, doc.sheet, opts());
  // Red ALLIANCE: red NECTAR, POLLEN, red NECTAR = owned by red: 3 x 2 + bottom red NECTAR bonus 5 = 11.
  // Blue ALLIANCE: owned by blue (not us) = 0.  Audience: emptied again = 0.
  assert.equal(r.byAchievement.flower.teleop.points, 11);
  const stacks = doc.sheet.values.flower.teleop;
  const flower = BIOBUZZ.achievements.find((a) => a.id === 'flower');
  assert.deepEqual(stackWords(BIOBUZZ, flower, stacks[0], 'red'), { owner: 'Owner: Red (us)', bonus: 'Bottom NECTAR bonus: +5 (a reading of the manual)', mine: true });
  assert.deepEqual(stackWords(BIOBUZZ, flower, stacks[1], 'red'), { owner: 'Owner: Blue', bonus: 'No bottom NECTAR bonus', mine: false });
  assert.equal(stackWords(BIOBUZZ, flower, [], 'red').owner, 'No owner (no NECTAR)');
  assert.equal(doc.sheet.log.at(-1).change, 'Audience: removed red NECTAR');
  assert.equal(doc.sheet.log[0].change, 'Red ALLIANCE: + red NECTAR');
});

test('FLOWER is locked until 1:00 left in TELEOP (G410), and open in the review', () => {
  const flower = BIOBUZZ.achievements.find((a) => a.id === 'flower');
  assert.equal(unlockReason(BIOBUZZ, flower), 'FLOWER unlocks at 1:00 left in TELEOP (G410)');
  assert.equal(isLocked(BIOBUZZ, flower, { status: 'ready', matchS: null }), true);
  assert.equal(isLocked(BIOBUZZ, flower, { status: 'running', matchS: 97.9 }), true, '158 - 60 = 98 s');
  assert.equal(isLocked(BIOBUZZ, flower, { status: 'running', matchS: 98 }), false);
  assert.equal(isLocked(BIOBUZZ, flower, { status: 'ended', matchS: 50 }), false, 'an aborted match can still be reviewed');
});

test('fouls: ours go to the opponent, theirs add to our total', () => {
  const doc = play(BIOBUZZ, [[{ kind: 'foul', side: 'committed', foul: 'major', delta: 1, rule: 'G410' }, 60], [{ kind: 'foul', side: 'received', foul: 'minor', delta: 2 }, 61], [{ kind: 'foul', side: 'received', foul: 'minor', delta: -5 }, 62]], 'two');
  const r = scoreSheet(BIOBUZZ, doc.sheet, opts({ mode: 'two' }));
  // Received: 2 then minus 5, kept at 0.  Committed: 1 MAJOR = 20, shown apart from the total.
  assert.equal(r.foulsReceived, 0);
  assert.equal(r.foulsCommitted, 20);
  assert.equal(r.total, 0);
  assert.equal(doc.sheet.log[0].change, '+1 MAJOR (G410)');
  assert.equal(doc.sheet.log[0].what, 'Fouls we committed');
});

test('G426 reserve: none at the start, one per own tip, all from 1:00 left, and a risk line when over', () => {
  const tip = { kind: 'counter', achievement: 'hiveTip', delta: 1 };
  const enter = { kind: 'reserve', delta: 1 };
  let doc = emptyDoc();
  let r = scoreSheet(BIOBUZZ, doc.sheet, opts());
  let v = reserveView(BIOBUZZ, doc.sheet, r, { status: 'ready', matchS: null });
  assert.deepEqual([v.mayEnter, v.stillStaged, v.minOutOfPlay, v.allIn], [0, 5, 5, false]);
  doc = play(BIOBUZZ, [[tip, 20], [tip, 70], [enter, 71], [enter, 72], [enter, 73]]);
  r = scoreSheet(BIOBUZZ, doc.sheet, opts());
  // 2 tips at 100 s left (matchS 58 of 158): allowed 2, entered 3.
  v = reserveView(BIOBUZZ, doc.sheet, r, { status: 'running', matchS: 58 });
  assert.deepEqual([v.mayEnter, v.stillStaged, v.minOutOfPlay, v.allowed], [0, 2, 3, 2]);
  assert.equal(v.risk, 'risk of G426 (MINOR per NECTAR or element)');
  // 60 s left (matchS 98): every staged NECTAR may be entered: 5 - 3 = 2.
  v = reserveView(BIOBUZZ, doc.sheet, r, { status: 'running', matchS: 98 });
  assert.deepEqual([v.mayEnter, v.minOutOfPlay, v.allIn, v.risk], [2, 0, true, null]);
  assert.equal(doc.sheet.log.at(-1).what, 'NECTAR entered (G426)');
});

test('tip assist: launches into the CELL since the last tip, against the measured counts', () => {
  const tip = { kind: 'counter', achievement: 'hiveTip', delta: 1 };
  const feeds = { a: { matchS: 5, achievement: 'hiveTip' }, b: { matchS: 8, achievement: 'hiveTip' }, c: { matchS: 12, achievement: 'hiveTip' } };
  let doc = emptyDoc();
  let r = scoreSheet(BIOBUZZ, doc.sheet, opts());
  let t = tipAssist(BIOBUZZ, doc.sheet, feeds, { tipThreshold: null, firstTipLaunches: null }, r);
  assert.equal(t.need, null, 'unset params: the card asks for them');
  assert.equal(t.param.id, 'firstTipLaunches');
  assert.equal(t.text, 'Launched into CELL since the start: 3');
  t = tipAssist(BIOBUZZ, doc.sheet, feeds, { tipThreshold: 6, firstTipLaunches: 8 }, r);
  assert.equal(t.text, 'Launched into CELL since the start: 3 of 8 (your measured count)');
  doc = play(BIOBUZZ, [[tip, 10]]);
  r = scoreSheet(BIOBUZZ, doc.sheet, opts());
  t = tipAssist(BIOBUZZ, doc.sheet, feeds, { tipThreshold: 6, firstTipLaunches: 8 }, r);
  assert.equal(t.text, 'Launched into CELL since the last tip: 1 of 6 (your measured count)');
  assert.equal(t.param.id, 'tipThreshold');
  assert.equal(tipAssist(DECODE, doc.sheet, feeds, {}, r), null, 'no shot-log word feeds a DECODE achievement');
});

test('ranking point rows: SWARM notes the partner in Solo; WIN and TIE need an opponent', () => {
  const doc = play(BIOBUZZ, [[{ kind: 'toggle', achievement: 'leave', period: 'auto', robot: 0, on: true }, 30], [{ kind: 'toggle', achievement: 'park', period: 'auto', robot: 0, on: true }, 30], ...Array.from({ length: 4 }, (_, i) => [{ kind: 'counter', achievement: 'hiveTip', delta: 1 }, 40 + i])]);
  const r = scoreSheet(BIOBUZZ, doc.sheet, opts());
  const rows = rpRows(BIOBUZZ, r, 'solo');
  assert.deepEqual(rows.map((x) => [x.id, x.text, x.status, x.note]), [
    ['swarm', '8 of 16', 'not met yet', 'Partner robot not counted'],
    ['pollinator1', '4 of 4', 'met', null],
    ['pollinator2', '4 of 7', 'not met yet', null],
  ]);
  assert.equal(rows[0].share, 0.5);
  const champ = rpRows(BIOBUZZ, scoreSheet(BIOBUZZ, doc.sheet, opts({ eventTier: 'championship' })), 'two');
  assert.deepEqual(champ.map((x) => [x.status, x.text, x.note]), [['TBA', '8 (threshold TBA)', null], ['TBA', '4 (threshold TBA)', null], ['TBA', '4 (threshold TBA)', null]]);
  assert.equal(outcomeRpNote(BIOBUZZ), 'WIN and TIE need an opponent, so a solo practice match does not count them.');
});

test('lists use the Oxford comma; alliance ids show capitalized', () => {
  assert.equal(listWords([]), '');
  assert.equal(listWords(['MOTIF']), 'MOTIF');
  assert.equal(listWords(['MOTIF', 'GOAL']), 'MOTIF and GOAL');
  assert.equal(listWords(['LEAVE', 'AUTO PARK', 'PATTERN']), 'LEAVE, AUTO PARK, and PATTERN');
  assert.equal(cap('red'), 'Red');
  assert.equal(cap('blue'), 'Blue');
});

test('the totals summary and period labels', () => {
  assert.equal(totalsSummary({ total: 48, auto: 28, teleop: 20, foulsReceived: 0, foulsCommitted: 0 }), 'Total 48 points: AUTO 28, TELEOP 20, fouls credited to us 0.');
  assert.equal(totalsSummary({ total: 1, auto: 1, teleop: 0, foulsReceived: 0, foulsCommitted: 20 }), 'Total 1 point: AUTO 1, TELEOP 0, fouls credited to us 0. Fouls we gave away: 20.');
  const timing = { totalS: 158, periods: [{ label: 'AUTO', startS: 0 }, { label: 'Transition', startS: 30 }, { label: 'TELEOP', startS: 38 }] };
  assert.equal(periodLabelAt(timing, null), null);
  assert.equal(periodLabelAt(timing, 31), 'Transition');
  assert.equal(periodLabelAt(timing, 158), 'TELEOP');
  assert.equal(periodLabelAt(timing, 200), null);
});

test('the undo history keeps the newest changes only', () => {
  let doc = emptyDoc();
  for (let i = 0; i < UNDO_LIMIT + 5; i++) doc = applyChange(doc, { kind: 'counter', achievement: 'hiveTip', delta: 1 }, { pack: BIOBUZZ, matchS: 50, mode: 'solo' });
  assert.equal(doc.history.length, UNDO_LIMIT);
  assert.equal(doc.sheet.log.length, UNDO_LIMIT + 5);
});
