// The Auto Builder's AUTO estimate UI: the inputs useAutoEstimate.ts gathers
// from a synthetic project and pack, the chip text with and without measured make rates, the empty states (never a
// zero score), each Rules row's group, text, and focus target, and the held-count line's steps and limit. Generic data
// only: made-up command names, poses, and shot logs.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  NO_ESTIMATE, NO_PACK_TEXT, NO_SCORING_TEXT, NOT_ESTIMATED_TEXT, SHOT_LOG_KEY, autoRulesRows, estimateView, gatherInputs,
  heldAt, heldLine, pureTimelineFor, rulesIssueRows, statShots, zoneTargetPoint,
} from '../../src/autobuilder/useAutoEstimate.ts';
import { heldWalk } from '../../src/autobuilder/math/score.ts';
import { defaultProject, newAuto, newPath } from '../../src/autobuilder/model.ts';
import { validateSeason } from '../../shared/season.ts';

const SRC = new URL('../../src/', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, SRC), 'utf8');
const rawShipped = () => JSON.parse(readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8'));
const shipped = validateSeason(rawShipped()).pack;

/** The shipped pack with edits (a synthetic copy). */
function packWith(edit) {
  const raw = rawShipped();
  edit(raw);
  const v = validateSeason(raw);
  assert.deepEqual(v.errors, []);
  return v.pack;
}

/** A synthetic pack with tip counts set as pack defaults (the team's params override them). */
const counted = packWith((raw) => {
  for (const p of raw.params) p.default = p.id === 'tipThreshold' ? 3 : 2;
});

const NAMED = {
  'Grab Some': { previewSeconds: 1, pieces: { in: 2, element: 'pollen' } },
  'Grab More': { previewSeconds: 1, pieces: { in: 3, element: 'pollen' } },
  'Launch Four': { previewSeconds: 1, pieces: { out: 4, element: 'pollen' }, scores: { achievement: 'hiveTip' } },
  'Launch Held': { previewSeconds: 1, scores: { achievement: 'hiveTip', target: 'loading.own' } },
  Spin: { previewSeconds: 1 },
};

function project(named = NAMED, robot = {}, extra = {}) {
  const p = defaultProject();
  p.namedCommands = named;
  Object.assign(p.robot, robot);
  Object.assign(p, extra);
  return p;
}

const named = (name) => ({ type: 'named', name });
const wait = (seconds) => ({ type: 'wait', seconds });

/** An auto with a fixed start pose and no paths (the robot holds the start pose). */
function poseAuto(children, start = { x: 30, y: 40, rotationDeg: 0 }) {
  const a = newAuto('Test');
  a.startingPose = start;
  a.command = { type: 'sequential', children };
  return a;
}

const source = (auto, proj, extra = {}) => ({
  pack: shipped,
  project: proj,
  auto,
  timelineFor: pureTimelineFor(auto, extra.paths ?? {}, proj),
  alliance: null,
  params: {},
  shotLog: [],
  ...extra,
});

/** A made-up shot log: `hits` scored of `n` rated shots, all at `dist` in (taped). */
const shotLog = (n, hits, dist = null) =>
  Array.from({ length: n }, (_, i) => ({ id: i + 1, time: 1000 + i, rangeIn: null, targetTps: null, tapedIn: dist, result: i < hits ? 'intoCell' : 'miss', note: '' }));

// ------------------------------------------------------------------------------------------------ inputs

test('statShots keeps the statistics fields of each stored shot and skips anything that is not a shot', () => {
  assert.deepEqual(statShots(null), []);
  assert.deepEqual(statShots({ a: 1 }), []);
  assert.deepEqual(statShots([null, 3, [], { result: 'miss', tapedIn: 40, rangeIn: 'x', batteryV: 12.5, legal: false }, {}]), [
    { result: 'miss', tapedIn: 40, rangeIn: null, batteryV: 12.5, legal: false },
    { result: '', tapedIn: null, rangeIn: null, batteryV: null, legal: null },
  ]);
  assert.equal(SHOT_LOG_KEY, 'kinetic.shotSession');
});

test('gatherInputs: the open auto, the alliance shown, the params, the shots, and both alliance timelines', () => {
  assert.equal(gatherInputs(source(null, project())), null);
  const proj = project(NAMED, {}, { allianceFlip: 'mirror' });
  const auto = poseAuto([named('Grab Some')]);
  const calls = [];
  const base = pureTimelineFor(auto, {}, proj);
  const timelineFor = (a) => {
    calls.push(a);
    return base(a);
  };
  const params = { tipThreshold: 7 };
  const g = gatherInputs(source(auto, proj, { timelineFor, params, shotLog: shotLog(3, 2, 40), alliance: 'blue' }));
  assert.equal(proj.defaultAlliance, 'red');
  // the estimate is for the alliance shown; the Rules rows check the drawn alliance first, then the other one
  assert.equal(g.estimate.alliance, 'blue');
  assert.deepEqual(g.rules.timelines.map((t) => t.alliance), ['red', 'blue']);
  assert.equal(g.rules.timelines[1].timeline, g.estimate.timeline);
  assert.deepEqual(calls, [null, 'blue']);
  assert.equal(g.estimate.params, params);
  assert.equal(g.estimate.shots.length, 3);
  assert.equal(g.shots, g.estimate.shots);
  assert.equal(g.rules.auto, auto);
  assert.equal(g.rules.pack, shipped);

  // a project that does not flip checks the drawn alliance only
  const still = project(NAMED, {}, { allianceFlip: 'none' });
  const g2 = gatherInputs(source(auto, still));
  assert.deepEqual(g2.rules.timelines.map((t) => t.alliance), ['red']);
  assert.equal(g2.estimate.alliance, 'red');
});

test('a scoring target that names a field zone is its center; anything else has no distance', () => {
  const pt = zoneTargetPoint(shipped, 'pedro');
  // the red LOADING ZONE: x 0 to 11.573, y 94.584 to 117.274 (Pedro inches)
  const red = pt('loading.own', 'red');
  assert.ok(Math.abs(red.x - 11.573 / 2) < 1e-6 && Math.abs(red.y - (94.584 + 22.69 / 2)) < 1e-6);
  assert.notDeepEqual(pt('loading.own', 'blue'), red);
  assert.equal(pt(null, 'red'), null);
  assert.equal(pt('the hive', 'red'), null);
  assert.equal(zoneTargetPoint(null, 'pedro')('loading.own', 'red'), null);
  assert.equal(zoneTargetPoint(packWith((raw) => delete raw.fieldPreset), 'pedro')('loading.own', 'red'), null);
});

// ------------------------------------------------------------------------------------------------ the chip

test('chip: tips at an assumed 100% with fewer than 10 rated shots, every assumption listed, and the params', () => {
  const proj = project();
  const auto = poseAuto([named('Launch Four')]);
  const v = estimateView(source(auto, proj, { pack: counted, shotLog: shotLog(4, 1) }));
  assert.equal(v.state, 'ready');
  // 4 POLLEN launched: the first tip needs 2, the next 3, so 1 tip
  const tip = v.parts.find((p) => p.id === 'hiveTip');
  assert.deepEqual([tip.status, tip.text, tip.points], ['count', '1, 20 points', 20]);
  assert.match(v.chipText, /^Estimated AUTO: (LEAVE 3 \+ )?1 HIVE TIP 20 = \d+$/);
  assert.ok(v.chipText.endsWith(`= ${v.estimate.total}`));
  assert.ok(v.assumptions.some((a) => a.includes('assumed 100% make rate')));
  assert.ok(v.assumptions.includes('The shot log has 4 rated shots, fewer than the 10 a make rate needs'));
  // both tip counts, with their element
  assert.ok(v.assumptions.some((a) => a.startsWith('POLLEN for the first tip: 2 POLLEN')));
  assert.ok(v.assumptions.some((a) => a.startsWith('POLLEN per tip after the first: 3 POLLEN')));
  assert.deepEqual(v.params.map((p) => [p.id, p.value, p.source]), [
    ['tipThreshold', 3, 'default'],
    ['firstTipLaunches', 2, 'default'],
  ]);
});

test('chip: a measured overall make rate when no distance is known, listed as such', () => {
  const proj = project();
  const auto = poseAuto([named('Launch Four')]);
  // 10 rated shots, 5 scored: 4 launched × 50% = 2 made, enough for the first tip (2)
  const v = estimateView(source(auto, proj, { pack: counted, shotLog: shotLog(10, 5, 40) }));
  assert.equal(v.state, 'ready');
  assert.equal(v.parts.find((p) => p.id === 'hiveTip').text, '1, 20 points');
  assert.ok(v.assumptions.includes('HIVE TIP make rate 50% overall (5 of 10 logged shots)'));
  assert.ok(v.assumptions.includes('A launch with no known distance uses the overall make rate of the shot log'));
  assert.ok(!v.assumptions.some((a) => a.includes('assumed')));

  // 10 shots, 1 scored: 0.4 made, no tip; the measured rate still shows, and no score is made up
  const low = estimateView(source(auto, proj, { pack: counted, shotLog: shotLog(10, 1, 40) }));
  assert.equal(low.parts.find((p) => p.id === 'hiveTip').text, '0, 0 points');
  assert.ok(!/HIVE TIP/.test(low.chipText));
});

test('chip: a launch at a target zone uses the distance bin of that zone when it has 10 shots', () => {
  const proj = project();
  const start = { x: 30, y: 105.929, rotationDeg: 0 };
  const auto = poseAuto([named('Launch Held')], start);
  // the red LOADING ZONE center is at x 5.79: about 24.2 in from the robot, in the 24 to 30 in bin
  const shots = [...shotLog(10, 10, 26), ...shotLog(10, 0, 50)];
  const v = estimateView(source(auto, proj, { pack: counted, shotLog: shots }));
  assert.ok(v.assumptions.includes('HIVE TIP make rate 100% at 24–30 in (10 of 10 logged shots)'), v.assumptions.join('\n'));
  assert.ok(v.assumptions.some((a) => a.includes('sets no pieces out')));
});

test('chip: tip counts that are not set ask for them, and the first-tip fallback is listed', () => {
  const proj = project();
  const auto = poseAuto([named('Launch Four')]);
  const unset = estimateView(source(auto, proj));
  const tip = unset.parts.find((p) => p.id === 'hiveTip');
  assert.equal(tip.status, 'unknown');
  assert.equal(tip.text, 'Set your counts (“POLLEN per tip after the first”) to estimate HIVE TIP');
  assert.deepEqual(unset.params.map((p) => [p.id, p.value, p.source]), [
    ['tipThreshold', null, 'unset'],
    ['firstTipLaunches', null, 'unset'],
  ]);
  // only the threshold set (as the team's param): the first tip uses it, and that is listed
  const one = estimateView(source(auto, proj, { params: { tipThreshold: 4 } }));
  assert.equal(one.parts.find((p) => p.id === 'hiveTip').text, '1, 20 points');
  assert.ok(one.assumptions.some((a) => a.includes('is not set, so it uses 4; the first HIVE TIP may need fewer')));
  assert.equal(one.params.find((p) => p.id === 'tipThreshold').source, 'set');
});

test('chip: time past AUTO is left out, and the chip says so', () => {
  const proj = project();
  // the first launch ends at 29.5 s (in AUTO); the second at 31.5 s (after it)
  const auto = poseAuto([wait(28.5), named('Launch Four'), named('Grab Some'), named('Launch Four')]);
  const v = estimateView(source(auto, proj, { pack: counted }));
  assert.equal(v.estimate.pastAuto, true);
  assert.equal(v.estimate.excludedPieces, 2);
  assert.equal(v.parts.find((p) => p.id === 'hiveTip').text, '1, 20 points');
  assert.ok(v.chipText.endsWith('(time past AUTO left out)'));
  assert.ok(v.assumptions.some((a) => a.startsWith('The auto runs past the') && a.includes('2 pieces put out after it')));
});

test('empty states: no season pack and nothing to score show "No AUTO estimate", never a zero score', () => {
  const proj = project();
  const auto = poseAuto([named('Grab Some')]);
  const none = estimateView(source(auto, proj, { pack: null }));
  assert.equal(none.state, 'noPack');
  assert.equal(none.chipText, NO_ESTIMATE);
  assert.equal(none.emptyText, NO_PACK_TEXT);
  assert.equal(none.estimate, null);
  assert.deepEqual(none.params, []);
  assert.doesNotMatch(none.chipText, /\d/);

  // a pack with no LEAVE, PARK, or field, and an auto that scores nothing
  const bare = packWith((raw) => {
    delete raw.fieldPreset;
    delete raw.importMap;
    raw.achievements = raw.achievements.filter((a) => !['leave', 'park'].includes(a.id));
    raw.rankingPoints = [];
    raw.tiebreakers = [];
  });
  const nothing = estimateView(source(auto, proj, { pack: bare }));
  assert.equal(nothing.state, 'noScoring');
  assert.equal(nothing.chipText, NO_ESTIMATE);
  assert.equal(nothing.emptyText, NO_SCORING_TEXT);
  assert.deepEqual(nothing.parts, []);

  // a field with no zones for this pose (no start pose or path): parts exist, but none can be estimated
  const noPose = newAuto('No pose');
  noPose.command = { type: 'sequential', children: [named('Spin')] };
  const unknown = estimateView(source(noPose, proj));
  assert.equal(unknown.state, 'noScoring');
  assert.equal(unknown.emptyText, NOT_ESTIMATED_TEXT);
  assert.ok(unknown.parts.length && unknown.parts.every((p) => p.status === 'unknown'));
  assert.ok(unknown.parts.some((p) => p.text.includes('no start pose or path')));

  // a path is open: no estimate at all
  assert.equal(estimateView(source(null, proj)), null);
});

test('chip: LEAVE and PARK read as yes or no with their points', () => {
  const proj = project();
  const v = estimateView(source(poseAuto([named('Spin')]), proj));
  const leave = v.parts.find((p) => p.id === 'leave');
  const park = v.parts.find((p) => p.id === 'park');
  assert.deepEqual([leave.status, leave.text, leave.points], ['yes', 'Yes, 3 points', 3]);
  assert.deepEqual([park.status, park.text], ['no', 'No']);
  assert.equal(v.state, 'ready');
  assert.equal(v.chipText, 'Estimated AUTO: LEAVE 3');
});

// ------------------------------------------------------------------------------------------------ Rules rows

test('Rules rows: group "rules", the words of autoRuleRows, and their focus targets', () => {
  const proj = project(NAMED, { preload: 2 });
  const auto = poseAuto([named('Grab More'), wait(30)]);
  const rows = autoRulesRows(source(auto, proj));
  const by = (id) => rows.find((r) => r.id === id);
  assert.ok(rows.every((r) => r.group === 'rules' && r.level === 'warning'));

  const pos = by('rules:possession');
  assert.equal(pos.message, 'Holds 5 pieces after “Grab More”, more than the 4 allowed (risk of G407)');
  assert.equal(pos.where, 'Step 1 · 1 s');
  assert.deepEqual(pos.focus, { timeS: 1, select: { kind: 'command', node: [0] } });

  const pre = by('rules:preload');
  assert.equal(pre.message, 'The robot starts with 2 POLLEN, not the 4 the season preloads (risk of G304)');
  assert.deepEqual(pre.focus, { timeS: 0 });

  const time = by('rules:autoTime');
  assert.match(time.message, /^The auto takes 31 s, longer than the \d+ s AUTO period$/);
  assert.deepEqual(time.focus, { timeS: 30 });
  assert.equal(time.where, undefined);

  // the start pose rows focus the auto's starting pose
  const wall = by('rules:startWall:red');
  assert.equal(wall.message, 'The start pose does not touch the field wall (risk of G304)');
  assert.equal(wall.where, 'Red alliance · Start');
  assert.deepEqual(wall.focus, { timeS: 0, alliance: null, select: { kind: 'startingPose' } });

  // nothing says "legal"
  for (const r of rows) assert.doesNotMatch(r.message, /\blegal\b|\billegal\b/i);
});

test('Rules rows: the start box, the start half, and crossing to the other side, each with its focus', () => {
  const proj = project(NAMED, { widthIn: 18, lengthIn: 18, bumperIn: 1 });
  const path = newPath('Across', proj, { x: 20, y: 40 }, { x: 110, y: 40 });
  const auto = newAuto('Across');
  auto.command = { type: 'sequential', children: [{ type: 'path', path: 'Across' }] };
  const rows = autoRulesRows(source(auto, proj, { paths: { Across: path } }));
  const box = rows.find((r) => r.id === 'rules:startBox');
  assert.equal(box.message, 'The robot is 20 × 20 in with bumpers, larger than the 18 × 18 in start box (risk of R102)');
  assert.deepEqual(box.focus, { timeS: 0 });
  const side = rows.find((r) => r.id === 'rules:autoSide:red');
  assert.equal(side.message, "Crossing to the opponent's side risks G402 (disrupting their AUTO)");
  assert.match(side.where, /^Red alliance · \d/);
  assert.deepEqual(side.focus.select, { kind: 'command', node: [0] });
  assert.equal(side.focus.alliance, null);
  assert.ok(side.focus.timeS > 0);
});

test('rulesIssueRows copies each row without sharing its focus object', () => {
  const src = [{ id: 'rules:x', kind: 'possession', rule: 'G407', level: 'warning', message: 'm', where: 'w', focus: { timeS: 2 } }];
  const out = rulesIssueRows(src);
  assert.deepEqual(out, [{ id: 'rules:x', level: 'warning', group: 'rules', message: 'm', where: 'w', focus: { timeS: 2 } }]);
  assert.notEqual(out[0].focus, src[0].focus);
  assert.equal(autoRulesRows(source(null, project())).length, 0);
});

test('the Issues panel shows the Rules group from autoRuleRows, keeps Timing for paths only, and marks the S55 spot', () => {
  const text = read('autobuilder/panels/IssuesPanel.tsx');
  assert.match(text, /rules: 'Rules'/);
  assert.match(text, /\['project', 'path', 'collision', 'command', 'rules', 'timing'\]/);
  assert.match(text, /autoRulesRows\(/);
  // the auto's own "longer than AUTO" row is gone: autoRuleRows' autoTime row replaces it (never listed twice)
  assert.equal((text.match(/group: 'timing'/g) ?? []).length, 1);
  assert.match(text, /This path takes/);
  assert.match(text, /The envelope row \(autoRuleRows/);
});

// ------------------------------------------------------------------------------------------------ the held line

test('held line: the steps, the limit and its rule, a step above it, and the count at a time', () => {
  const proj = project(NAMED, { preload: 1 });
  const auto = poseAuto([named('Grab Some'), named('Grab More'), named('Launch Four'), wait(1)]);
  const tl = pureTimelineFor(auto, {}, proj)(null);
  const line = heldLine(heldWalk(shipped, proj, tl), tl.totalS);
  assert.deepEqual(line.segments.map((s) => [s.t0, s.t1, s.held, s.over]), [
    [0, 1, 1, false],
    [1, 2, 3, false],
    [2, 3, 6, true],
    [3, 4, 2, false],
  ]);
  assert.equal(line.max, 4);
  assert.equal(line.rule, 'G407');
  assert.equal(line.maxText, 'Limit 4 (G407)');
  assert.equal(line.peak, 6);
  assert.equal(line.yMax, 6);
  assert.equal(line.overAt, 2);
  assert.equal(line.totalS, 4);
  assert.equal(line.summary, 'Pieces held: starts with 1, at most 6; limit 4 (G407); above the limit at 2 s.');
  assert.deepEqual([0, 0.5, 1, 2.5, 3, 9].map((t) => heldAt(line, t)), [1, 1, 3, 6, 2, 2]);
  // the view carries the same line
  assert.deepEqual(estimateView(source(auto, proj)).held, line);
});

test('held line: a command that takes in and puts out at once draws both steps; none when nothing is ever held', () => {
  const proj = project({ Cycle: { previewSeconds: 1, pieces: { in: 2, out: 3 }, scores: { achievement: 'hiveTip' } } });
  const tl = pureTimelineFor(poseAuto([named('Cycle')]), {}, proj)(null);
  const line = heldLine(heldWalk(shipped, proj, tl), tl.totalS);
  // 4 + 2 = 6 (above the limit) at 1 s, then 6 − 3 = 3 at the same time: a 0 s segment
  assert.deepEqual(line.segments.map((s) => [s.t0, s.t1, s.held]), [
    [0, 1, 4],
    [1, 1, 6],
    [1, 1, 3],
  ]);
  assert.equal(line.overAt, 1);
  assert.equal(heldAt(line, 1), 3);

  const empty = project({ Spin: { previewSeconds: 1 } }, { preload: 0 });
  const tl2 = pureTimelineFor(poseAuto([named('Spin')]), {}, empty)(null);
  assert.equal(heldLine(heldWalk(shipped, empty, tl2), tl2.totalS), null);
  // no pack: no limit, so no limit line
  const noPack = heldLine(heldWalk(null, proj, tl), tl.totalS);
  assert.equal(noPack.max, null);
  assert.equal(noPack.maxText, null);
  assert.equal(noPack.summary, 'Pieces held: starts with 0, at most 2.');
});

// ------------------------------------------------------------------------------------------------ the UI files

test('the Timeline mounts the chip next to the AUTO fit chip and draws the held line; the chip is keyboard reachable', () => {
  const tl = read('autobuilder/Timeline.tsx');
  // a step that another one ends early: the class has a style rule, and the tooltip says it in words
  assert.match(tl, /m\.interrupted \? ' ab-tl-cut'/);
  assert.match(tl, /\(cut short\)/);
  assert.match(read('autobuilder/styles/timeline.css'), /\.ab-tl-cut:not\(\.ab-tl-point\) \{[^}]*clip-path: polygon/);
  assert.match(tl, /<EstimateChip est=\{est\} \/>/);
  assert.ok(tl.indexOf('Fits in') < tl.indexOf('<EstimateChip'));
  assert.match(tl, /<HeldStrip /);
  assert.match(tl, /role="img" aria-label=\{line\.summary\}/);
  const chip = read('autobuilder/EstimateChip.tsx');
  assert.match(chip, /aria-haspopup="dialog"/);
  assert.match(chip, /aria-expanded=\{open\}/);
  assert.match(chip, /role="dialog"/);
  assert.match(chip, /ev\.key === 'Escape'/);
  assert.match(chip, /useSeasonParams\(pack\)/);
  // piece counts are whole numbers; a pack's other params (a value model's factor) may be fractions
  assert.match(chip, /const whole = p\.unit === 'pieces'/);
  assert.match(chip, /integer=\{whole\}/);
  // no string says "legal" (rows and the chip say "risk of"); the shot field `legal` is a name, not a word shown
  for (const t of [tl, chip, read('autobuilder/useAutoEstimate.ts')]) assert.doesNotMatch(t, /(['`])[^'`\n]*\blegal\b[^'`\n]*\1/i);
});
