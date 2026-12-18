// Sim match tests (item 10 plan S53, PRACTICE-MATCH-SPEC §4.12): the start rule, a real robot never in Sim match, the
// simulator's increments with the source "simulator", the end-of-AUTO snapshot through the Auto Builder estimate's one
// judge, the gauge never applied live and its Review prefill, and the label text.  The shipped BIOBUZZ pack and its
// field preset give the zones; every pose and count below is made up.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { seasonTiming, validateSeason } from '../../shared/season.ts';
import {
  autoEndSnapshot, effectiveMatchSource, endsAuto, gaugeAchievements, gaugeValues, judgeProject, poseInProjectFrame,
  poseJudgedLabels, prefillChanges, reviewPrefill, simLabel, simMatchAvailable, simTipCounts, snapshotText, startsSimMatch,
} from '../../src/practice/simMatch.ts';
import { poseAchievementParts } from '../../src/autobuilder/math/score.ts';
import { convertPoint, convertRotation } from '../../src/autobuilder/math/frames.ts';
import { shapePolygon } from '../../src/autobuilder/math/collision.ts';
import { resolveZone } from '../../src/field/presets/index.ts';
import { applyChange, emptyDoc, scoreSheet } from '../../src/practice/match.ts';

const SRC = new URL('../../src/', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, SRC), 'utf8');
const PACK = (() => {
  const v = validateSeason(JSON.parse(readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8')));
  assert.deepEqual(v.errors, []);
  return v.pack;
})();
const TIMING = seasonTiming(PACK);
const SIM = { sim: true, competition: false };
const REAL = { sim: false, competition: false };

/** The middle of a zone of the pack's field (Pedro inches). */
function zoneMiddle(id, alliance) {
  const z = resolveZone(PACK.fieldPreset, id, alliance, 'pedro');
  assert.ok(z, `the preset has ${id}`);
  const poly = shapePolygon(z.shape) ?? [{ x: z.shape.cx, y: z.shape.cy }];
  return { x: poly.reduce((s, p) => s + p.x, 0) / poly.length, y: poly.reduce((s, p) => s + p.y, 0) / poly.length };
}

// ------------------------------------------------------------------------------------------------ the mode

test('Sim match is offered only for the simulator with competition mode off; a real robot is never in it', () => {
  assert.equal(simMatchAvailable(SIM), true);
  assert.equal(simMatchAvailable(REAL), false);
  assert.equal(simMatchAvailable({ sim: true, competition: true }), false, 'competition mode reads nothing from the robot');
  assert.equal(effectiveMatchSource('sim', SIM), 'sim');
  assert.equal(effectiveMatchSource('sim', REAL), 'manual', 'a chosen Sim match does not apply to a real robot');
  assert.equal(effectiveMatchSource('sim', { sim: true, competition: true }), 'manual');
  assert.equal(effectiveMatchSource('manual', SIM), 'manual');
});

test("the start rule: the simulator's autonomous START (a robot start) starts a sim match; a manual Start does not", () => {
  const robotStart = { type: 'start', lt: 0, matchId: 'practice-1', source: 'robot', opMode: 'Route Chooser Auto' };
  assert.equal(startsSimMatch(robotStart, 'sim', SIM), true);
  assert.equal(startsSimMatch({ ...robotStart, source: 'manual', opMode: null }, 'sim', SIM), false);
  assert.equal(startsSimMatch(robotStart, 'manual', SIM), false);
  assert.equal(startsSimMatch(robotStart, 'sim', REAL), false, 'a real robot never starts a sim match');
  assert.equal(startsSimMatch({ type: 'end', lt: 0, aborted: false, matchS: 1 }, 'sim', SIM), false);
});

test('the end of AUTO is the phase after the last AUTO period of the pack (no AUTO length written in the code)', () => {
  const periods = TIMING.periods;
  const after = periods.findIndex((p, i) => i > 0 && p.kind !== 'auto' && periods[i - 1].kind === 'auto');
  assert.ok(after > 0, 'the pack has an AUTO period followed by another');
  const phase = (index) => ({ type: 'phase', lt: 0, phase: periods[index].kind, period: periods[index], index });
  assert.equal(endsAuto(phase(after), periods), true);
  assert.equal(endsAuto(phase(0), periods), false);
  for (let i = after + 1; i < periods.length; i++) assert.equal(endsAuto(phase(i), periods), false, periods[i].id);
  assert.equal(endsAuto({ type: 'end', lt: 0, aborted: true, matchS: 3 }, periods), false, 'an abort during AUTO is no snapshot');
  const src = read('practice/simMatch.ts');
  for (const re of [/\bAUTO_MS\b/, /\bAUTO_S\b/, /\bAUTO_PERIOD_S\b/, /\b30 s\b/, /\b30 seconds\b/]) assert.doesNotMatch(src, re);
});

// ------------------------------------------------------------------------------------------------ the pose and the judge

test("the simulator's pose goes into the project's frame through frames.ts", () => {
  const pedro = judgeProject({ w: 18, l: 18 }).project;
  assert.deepEqual(poseInProjectFrame([30, 40, Math.PI / 2], 'pedro', pedro), { x: 30, y: 40, rotationDeg: 90 });
  const ftcProject = { ...pedro, frame: 'ftc' };
  const p = poseInProjectFrame([30, 40, 0], 'pedro', ftcProject);
  const want = convertPoint('pedro', 'ftc', pedro.fieldSizeIn, 30, 40);
  assert.deepEqual(p, { x: want.x, y: want.y, rotationDeg: convertRotation('pedro', 'ftc', 0) });
  for (const bad of [null, [1, 2], [1, 'a', 3], [NaN, 0, 0], 'pose']) assert.equal(poseInProjectFrame(bad, 'pedro', pedro), null);
});

test('the robot outline: the project robot (frame plus bumpers), the published size, or the 18 × 18 in default', () => {
  const none = judgeProject(null);
  assert.equal(none.robotKnown, false);
  assert.equal(none.project.robot.widthIn, 18);
  const framed = judgeProject({ w: 17, l: 16, frameIn: { w: 15, l: 14 }, bumperIn: 1, trackingOffset: { xIn: 2, yIn: 0 } }, 144);
  assert.equal(framed.robotKnown, true);
  assert.equal(framed.project.fieldSizeIn, 144);
  assert.deepEqual([framed.project.robot.widthIn, framed.project.robot.lengthIn, framed.project.robot.bumperIn], [15, 14, 1]);
  assert.deepEqual(framed.project.robot.trackingOffset, { xIn: 2, yIn: 0 });
  const plain = judgeProject({ w: 16, l: 17 });
  assert.deepEqual([plain.project.robot.widthIn, plain.project.robot.lengthIn, plain.project.robot.bumperIn], [16, 17, 0]);
});

test('the end-of-AUTO snapshot is the Auto Builder estimate\'s judge on the pose, set as AUTO switches for our robot', () => {
  const { project } = judgeProject({ w: 16, l: 16 });
  const loading = zoneMiddle('loading.own', 'red');
  const inLoading = { x: loading.x, y: loading.y, rotationDeg: 0 };
  const snap = autoEndSnapshot(PACK, project, inLoading, 'red');
  assert.deepEqual(snap.parts, poseAchievementParts(PACK, project, inLoading, 'red'), 'one judge, the same result');
  const park = snap.parts.find((p) => p.id === 'park');
  assert.equal(park.met, true, 'the middle of the own loading zone is PARK');
  assert.deepEqual(
    snap.changes,
    snap.parts.filter((p) => p.met !== null).map((p) => ({ kind: 'toggle', achievement: p.id, period: 'auto', robot: 0, on: p.met })),
  );

  const middle = autoEndSnapshot(PACK, project, { x: project.fieldSizeIn / 2, y: project.fieldSizeIn / 2, rotationDeg: 0 }, 'red');
  assert.equal(middle.parts.find((p) => p.id === 'leave').met, true, 'off the wall in the middle of the field');
  const atWall = autoEndSnapshot(PACK, project, { x: 8, y: project.fieldSizeIn / 2, rotationDeg: 0 }, 'red');
  assert.equal(atWall.parts.find((p) => p.id === 'leave').met, false, 'touching the wall is no LEAVE');

  const unknown = autoEndSnapshot(PACK, project, null, 'red', false);
  assert.deepEqual(unknown.changes, [], 'no pose, no switch changes');
  assert.equal(unknown.defaultRobot, true);
  assert.equal(
    snapshotText(unknown),
    "From the simulator's pose at the end of AUTO: LEAVE not judged (the simulator sent no robot pose) and PARK not judged (the simulator sent no robot pose). The robot size is not known, so an 18 × 18 in outline was used.",
    "no pose: the reason names the simulator, not an auto's planned path",
  );
  assert.deepEqual(poseJudgedLabels(PACK), snap.parts.map((p) => p.label), 'the labels come from the judge');
  const noPose = { ...PACK, achievements: PACK.achievements.filter((a) => a.id !== 'leave' && a.id !== 'park') };
  assert.deepEqual(poseJudgedLabels(noPose), [], 'a pack without LEAVE or PARK has nothing judged from the pose');
  assert.equal(snapshotText(autoEndSnapshot(noPose, project, inLoading, 'red')), 'These rules have nothing to judge from the pose at the end of AUTO.');
  assert.match(snapshotText(middle), /^From the simulator's pose at the end of AUTO: LEAVE yes and PARK (yes|no)\.$/);
});

test('one judge: simMatch.ts calls score.ts poseAchievementParts and keeps no copy; autoEstimate calls it too', () => {
  const sim = read('practice/simMatch.ts');
  assert.match(sim, /import \{ poseAchievementParts, type EstimatePart \} from '\.\.\/autobuilder\/math\/score\.ts';/);
  for (const name of ['footprintAt', 'zoneFor', 'insideClear', 'overlaps', 'footprintPedro', 'polyPolyDist']) assert.ok(!sim.includes(name), `no ${name} in simMatch.ts`);
  assert.match(sim, /import \{ convertPoint, convertRotation \} from '\.\.\/autobuilder\/math\/frames\.ts';/);
  const score = read('autobuilder/math/score.ts');
  assert.match(score, /export function poseAchievementParts\(/);
  const est = score.slice(score.indexOf('export function autoEstimate('));
  assert.match(est, /const poseParts = poseAchievementParts\(pack, project, pose, alliance\);/);
});

// ------------------------------------------------------------------------------------------------ the sheet

test('simulator changes land on the sheet with the source "simulator" and score like any change', () => {
  const ctx = (matchS) => ({ pack: PACK, matchS, mode: 'solo', source: 'simulator' });
  let doc = emptyDoc();
  // a tip the simulator counted during TELEOP (RobotEventChips applies it this way)
  const teleop = TIMING.periods.find((p) => p.kind === 'teleop');
  doc = applyChange(doc, { kind: 'counter', achievement: 'hiveTip', delta: 1, atS: teleop.startS + 1 }, ctx(teleop.startS + 1));
  assert.equal(doc.sheet.events.at(-1).source, 'simulator');
  // the end-of-AUTO snapshot
  const { project } = judgeProject({ w: 16, l: 16 });
  const loading = zoneMiddle('loading.own', 'red');
  const snap = autoEndSnapshot(PACK, project, { x: loading.x, y: loading.y, rotationDeg: 0 }, 'red');
  for (const c of snap.changes) doc = applyChange(doc, c, ctx(teleop.startS - 1));
  const res = scoreSheet(PACK, doc.sheet, { alliance: 'red', mode: 'solo', eventTier: 'default', matchSetup: {}, final: false });
  assert.equal(res.byAchievement.park.auto.points, PACK.achievements.find((a) => a.id === 'park').points.auto);
  assert.equal(res.byAchievement.hiveTip.teleop.count, 1);
});

test('a gauge is never applied live; at the end its last value fills the at-rest count in the Review', () => {
  const gauges = { cellLeftover: 3.4, notInThePack: 9, hiveTip: 2 };
  assert.deepEqual(reviewPrefill(PACK, gauges, 'running'), [], 'nothing while the match runs');
  assert.deepEqual(reviewPrefill(PACK, gauges, 'ready'), []);
  const prefill = reviewPrefill(PACK, gauges, 'ended');
  const cell = prefill.find((p) => p.achievement === 'cellLeftover');
  assert.deepEqual(cell, { achievement: 'cellLeftover', label: 'CELL leftovers', period: 'teleop', value: 3 });
  assert.ok(!prefill.some((p) => p.achievement === 'notInThePack'), 'unknown achievements are left out');

  let doc = emptyDoc();
  const changes = prefillChanges([cell], doc.sheet);
  assert.deepEqual(changes, [{ kind: 'set', achievement: 'cellLeftover', period: 'teleop', value: 3 }]);
  for (const c of changes) doc = applyChange(doc, c, { pack: PACK, matchS: TIMING.totalS, mode: 'solo', source: 'simulator' });
  assert.deepEqual(prefillChanges([cell], doc.sheet), [], 'a count that already equals it is left alone');
  const res = scoreSheet(PACK, doc.sheet, { alliance: 'red', mode: 'solo', eventTier: 'default', matchSetup: {}, final: true });
  assert.equal(res.byAchievement.cellLeftover.teleop.points, 3 * PACK.achievements.find((a) => a.id === 'cellLeftover').points.teleop);
});

test("the gauges are read from the robot's number topics with meta achievement and no count role", () => {
  const topics = {
    'Sim/Score/CellCount': { name: 'Sim/Score/CellCount', type: 'double', writable: false, meta: { achievement: 'cellLeftover' } },
    'Sim/Score/Tips': { name: 'Sim/Score/Tips', type: 'double', writable: false, meta: { role: 'scoreCount', achievement: 'hiveTip' } },
    'Drive/Speed': { name: 'Drive/Speed', type: 'double', writable: false },
  };
  assert.deepEqual(gaugeValues(topics, { 'Sim/Score/CellCount': 4, 'Sim/Score/Tips': 2, 'Drive/Speed': 9 }), { cellLeftover: 4 });
  assert.deepEqual(gaugeValues(topics, { 'Sim/Score/CellCount': 'x' }), {});
  assert.deepEqual(gaugeAchievements(topics), ['cellLeftover'], 'the scoreCount topic is no gauge');
  assert.deepEqual(gaugeAchievements({}), [], 'a simulator without gauges (no --season) fills nothing in');
});

// ------------------------------------------------------------------------------------------------ labels

test('labels: "simulated, demo model (tip counts: F, then N)" from the simulator\'s tip topic', () => {
  const tips = (meta) => ({ 'Sim/Score/Tips': { name: 'Sim/Score/Tips', type: 'double', writable: false, meta: { role: 'scoreCount', achievement: 'hiveTip', ...meta } } });
  const both = simTipCounts(PACK, tips({ firstTipLaunches: 5, tipThreshold: 10 }));
  assert.deepEqual(both, { achievement: 'hiveTip', first: 5, then: 10 });
  assert.equal(simLabel(both), 'simulated, demo model (tip counts: 5, then 10)');
  assert.equal(simLabel(simTipCounts(PACK, tips({ tipThreshold: 8 }))), 'simulated, demo model (tip counts: 8, then 8)', 'no first count: the threshold');
  assert.equal(simLabel(simTipCounts(PACK, tips({}))), 'simulated, demo model');
  assert.equal(simLabel(simTipCounts(null, tips({ tipThreshold: 8 }))), 'simulated, demo model');
  assert.equal(simLabel(simTipCounts(PACK, {})), 'simulated, demo model');
  for (const text of [simLabel(both), snapshotText(autoEndSnapshot(PACK, judgeProject(null).project, null, 'red'))]) assert.doesNotMatch(text, /\blegal\b|\baccura/i);
});

// ------------------------------------------------------------------------------------------------ the page and the store

test('the page offers Sim match only for the simulator, and the store keeps manual scoring as the default', () => {
  const page = read('pages/PracticePage.tsx');
  assert.match(page, /const simOffered = simMatchAvailable\(simLink\);/);
  assert.match(page, /\{simOffered && \(\s*<Switch/);
  assert.match(page, /if \(startsSimMatch\(ev, m\.source, link\)\) setSimMatchId\(ev\.matchId\);/);
  assert.match(page, /effectiveMatchSource\(m\.source, link\) !== 'sim'\) return;/);
  assert.match(page, /applyMatchChange\(c, 'simulator'\)/);
  const store = read('practice/matchStore.ts');
  assert.match(store, /\n {2}source: 'manual',\n/);
  assert.match(store, /export function applyMatchChange\(change: MatchChange, source: EventSource = 'you'\): boolean \{/);
  assert.match(read('practice/Scorer.tsx'), /sim = null,/);
});
