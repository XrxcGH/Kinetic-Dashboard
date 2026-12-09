// Auto estimate and Rules rows (item 10 S50, PRACTICE-MATCH-SPEC §4.11): the held-count walk with "fill", LEAVE and
// PARK edges, assumed versus measured make rates, both tip counts as measured, time past AUTO, and each Rules row on
// synthetic projects. Generic data only: made-up command names, poses, and shot logs.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CROSS_EPS_IN, LEAVE_EPS_IN, MIN_RATE_SHOTS, autoEstimate, autoRuleRows, estimateText, heldWalk, launchRate, namedRuns,
  possessionLimit, thresholdUnits,
} from '../../src/autobuilder/math/score.ts';
import { buildTimeline } from '../../src/autobuilder/math/timeline.ts';
import { generateTrajectory, timeAtT } from '../../src/autobuilder/math/trajectory.ts';
import { convertPoint, convertRotation, flipPath } from '../../src/autobuilder/math/frames.ts';
import { defaultProject, newAuto, newPath } from '../../src/autobuilder/model.ts';
import { makeRates } from '../../src/practice/shotStats.ts';
import { scoreMatch } from '../../src/practice/score.ts';
import { validateSeason } from '../../shared/season.ts';

const S = 141.348;
const MID = S / 2;
const readPack = (rel) => {
  const v = validateSeason(JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8')));
  assert.deepEqual(v.errors, []);
  return v.pack;
};
const rawShipped = () => JSON.parse(readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8'));
const shipped = readPack('../../shared/seasons/ftc-2026-biobuzz.season.json');
const decode = readPack('../fixtures/seasons/ftc-2025-decode.season.json');

/** The shipped pack with edits (a synthetic copy). */
function packWith(edit) {
  const raw = rawShipped();
  edit(raw);
  const v = validateSeason(raw);
  assert.deepEqual(v.errors, []);
  return v.pack;
}

/** A project with made-up named commands. */
function project(named = {}, robot = {}) {
  const p = defaultProject();
  p.namedCommands = named;
  Object.assign(p.robot, robot);
  return p;
}

const NAMED = {
  'Intake Fill': { previewSeconds: 1, pieces: { in: 'fill' } },
  'Grab Two': { previewSeconds: 1, pieces: { in: 2, element: 'pollen' } },
  'Launch All': { previewSeconds: 1, pieces: { out: 4 }, scores: { achievement: 'hiveTip' } },
  'Launch Two': { previewSeconds: 1, pieces: { out: 2 }, scores: { achievement: 'hiveTip' } },
  'Launch Held': { previewSeconds: 1, scores: { achievement: 'hiveTip' } },
};

const named = (name) => ({ type: 'named', name });
const wait = (seconds) => ({ type: 'wait', seconds });

/** An auto with a fixed start pose and no paths (the robot holds the start pose). */
function poseAuto(children, start = { x: 9, y: 40, rotationDeg: 0 }) {
  const a = newAuto('Test');
  a.startingPose = start;
  a.command = { type: 'sequential', children };
  return a;
}

const timeline = (auto, proj, paths = {}, alliance = null) =>
  buildTimeline(
    auto,
    (n) => {
      if (!paths[n]) return null;
      const flip = alliance && alliance !== proj.defaultAlliance && proj.allianceFlip !== 'none';
      return generateTrajectory(flip ? flipPath(paths[n], proj) : paths[n], proj);
    },
    proj,
    alliance,
  );

// ------------------------------------------------------------------------------------------------ held count

test('held walk: the pack preload, fill up to the possession limit, out, and the step line', () => {
  const proj = project(NAMED);
  const auto = poseAuto([named('Launch All'), named('Intake Fill'), named('Launch Two'), named('Intake Fill')]);
  const w = heldWalk(shipped, proj, timeline(auto, proj));
  assert.equal(w.start, 4);
  assert.equal(w.startSource, 'pack');
  assert.equal(w.packPreload, 4);
  assert.deepEqual(w.limit, { max: 4, rule: 'G407' });
  assert.deepEqual(
    w.events.map((e) => [e.name, e.timeS, e.inCount, e.outCount, e.held]),
    [
      ['Launch All', 1, 0, 4, 0],
      ['Intake Fill', 2, 4, 0, 4],
      ['Launch Two', 3, 0, 2, 2],
      ['Intake Fill', 4, 2, 0, 4],
    ],
  );
  assert.deepEqual(w.steps, [
    { timeS: 0, held: 4 },
    { timeS: 1, held: 0 },
    { timeS: 2, held: 4 },
    { timeS: 3, held: 2 },
    { timeS: 4, held: 4 },
  ]);
  assert.equal(w.over, null);
  assert.equal(w.events[1].fill, true);
});

test('held walk: robot.preload overrides the pack, a count above the limit is found, and out never goes below zero', () => {
  const proj = project(NAMED, { preload: 2 });
  const auto = poseAuto([named('Grab Two'), named('Grab Two'), named('Launch All'), named('Launch All')]);
  const w = heldWalk(shipped, proj, timeline(auto, proj));
  assert.equal(w.start, 2);
  assert.equal(w.startSource, 'robot');
  assert.deepEqual(w.events.map((e) => e.held), [4, 6, 2, 0]);
  assert.equal(w.over.held, 6);
  assert.equal(w.over.timeS, 2);
  assert.equal(w.over.event.name, 'Grab Two');
  // the second launch puts out 4 but holds 2
  assert.equal(w.events[3].outCount, 2);
  assert.ok(w.notes.some((n) => n.includes('“Launch All” puts out 4 pieces but holds 2')));
});

test('held walk: a scoring command with no out puts out everything held (listed); fill with no limit adds nothing', () => {
  const proj = project(NAMED);
  const auto = poseAuto([named('Launch Held')]);
  const w = heldWalk(shipped, proj, timeline(auto, proj));
  assert.equal(w.events[0].outCount, 4);
  assert.ok(w.notes.some((n) => n.includes('sets no pieces out')));

  const noLimit = packWith((raw) => {
    raw.rules = raw.rules.filter((r) => r.id !== 'G407');
  });
  const w2 = heldWalk(noLimit, proj, timeline(poseAuto([named('Launch All'), named('Intake Fill')]), proj));
  assert.equal(w2.limit, null);
  assert.equal(w2.events[1].inCount, 0);
  assert.ok(w2.notes.some((n) => n.includes('no possession limit')));
});

test('held walk: no pack starts at 0; unknown and plain commands are skipped; "__proto__" is never read', () => {
  const proj = project({ ...NAMED, Plain: { previewSeconds: 1 } });
  const auto = poseAuto([named('Plain'), named('Missing'), named('__proto__'), named('Grab Two')]);
  const w = heldWalk(null, proj, timeline(auto, proj));
  assert.equal(w.start, 0);
  assert.equal(w.startSource, 'none');
  assert.equal(w.limit, null);
  assert.deepEqual(w.events.map((e) => e.name), ['Grab Two']);
  // a command really named "__proto__" (an own key, as JSON.parse makes it) is read like any other
  const own = project(JSON.parse('{"__proto__": {"previewSeconds": 1, "pieces": {"in": 1}}}'));
  const w2 = heldWalk(null, own, timeline(poseAuto([named('__proto__'), named('toString')]), own));
  assert.deepEqual(w2.events.map((e) => [e.name, e.held]), [['__proto__', 1]]);
});

test('named runs include the named commands of path event markers, at the marker time', () => {
  const proj = project(NAMED);
  const path = newPath('Drive', proj, { x: 20, y: 40 }, { x: 50, y: 40 });
  path.eventMarkers = [
    { name: 'Intake Fill', t: 0.5, command: null },
    { name: 'Combo', t: 1, command: { type: 'sequential', children: [named('Launch Two'), named('Grab Two')] } },
  ];
  const auto = newAuto('Marker auto');
  auto.command = { type: 'sequential', children: [{ type: 'path', path: 'Drive' }] };
  const tl = timeline(auto, proj, { Drive: path });
  const runs = namedRuns(tl, proj);
  assert.deepEqual(runs.map((r) => [r.name, r.marker]), [
    ['Intake Fill', 'Intake Fill'],
    ['Launch Two', 'Combo'],
    ['Grab Two', 'Combo'],
  ]);
  assert.ok(runs[0].timeS > 0 && runs[0].timeS < runs[1].timeS);
  assert.equal(runs[2].timeS - runs[1].timeS, 1);
  // a marker with no command runs the named command of its name: its pieces apply at that command's end, like a step
  const d = tl.drives[0];
  assert.ok(Math.abs(runs[0].timeS - (d.t0 + timeAtT(d.traj, 0.5) + 1)) < 1e-9);
  assert.ok(Math.abs(runs[1].timeS - (d.t0 + timeAtT(d.traj, 1) + 1)) < 1e-9);
  assert.deepEqual(runs[0].node, [0]);
});

// ------------------------------------------------------------------------------------------------ LEAVE and PARK

const estimateAt = (start, extra = {}) => {
  const proj = project(NAMED, extra.robot);
  const auto = poseAuto(extra.children ?? [], start);
  return autoEstimate({ pack: extra.pack ?? shipped, project: proj, timeline: timeline(auto, proj), alliance: 'red', ...extra.input });
};
const part = (e, id) => e.parts.find((p) => p.id === id);

test('LEAVE: more than 0.25 in from the perimeter counts; touching or within 0.25 in does not', () => {
  // an 18 in square robot at heading 0: its left edge is at x − 9
  const off = estimateAt({ x: 9 + LEAVE_EPS_IN + 0.05, y: 40, rotationDeg: 0 });
  assert.equal(part(off, 'leave').met, true);
  assert.equal(part(off, 'leave').points, 3);
  const near = estimateAt({ x: 9 + LEAVE_EPS_IN - 0.05, y: 40, rotationDeg: 0 });
  assert.equal(part(near, 'leave').met, false);
  assert.equal(part(near, 'leave').points, 0);
  const touching = estimateAt({ x: 9, y: 40, rotationDeg: 0 });
  assert.equal(part(touching, 'leave').met, false);
  // bumpers count: 2 in bumpers move the edge out
  const bump = estimateAt({ x: 9 + 1, y: 40, rotationDeg: 0 }, { robot: { bumperIn: 2 } });
  assert.equal(part(bump, 'leave').met, false);
});

test('PARK: overlapping or touching the own loading zone counts; a gap does not; the other alliance zone does not', () => {
  // red loading zone: x 0 to 11.573, y 94.584 to 117.274 (Pedro)
  const edge = 11.573;
  const touch = estimateAt({ x: edge + 9, y: 105, rotationDeg: 0 });
  assert.equal(part(touch, 'park').met, true);
  assert.equal(part(touch, 'park').points, 5);
  assert.equal(part(touch, 'leave').met, true);
  assert.equal(touch.total, 8);
  assert.equal(estimateText(touch), 'Estimated AUTO: LEAVE 3 + PARK 5 = 8');
  const gap = estimateAt({ x: edge + 9.1, y: 105, rotationDeg: 0 });
  assert.equal(part(gap, 'park').met, false);
  // the blue zone (x 129.775 and up, y 24.074 to 46.764) is not own for red
  const blue = estimateAt({ x: 129.775 - 8, y: 35, rotationDeg: 0 });
  assert.equal(part(blue, 'park').met, false);
});

test('LEAVE and PARK are judged at min(auto length, AUTO), from the pack points, with the pose assumption listed', () => {
  const proj = project(NAMED);
  // drives off the wall into the loading zone's column, then waits past AUTO
  const path = newPath('Drive', proj, { x: 40, y: 105 }, { x: 20.573, y: 105 });
  const auto = newAuto('Late');
  auto.command = { type: 'sequential', children: [{ type: 'path', path: 'Drive' }, wait(40)] };
  const tl = timeline(auto, proj, { Drive: path });
  const pack = packWith((raw) => {
    raw.achievements.find((a) => a.id === 'park').points.auto = 7;
  });
  const e = autoEstimate({ pack, project: proj, timeline: tl, alliance: 'red' });
  assert.equal(e.autoS, 30);
  assert.equal(e.evalS, 30);
  assert.equal(e.pastAuto, true);
  assert.equal(part(e, 'park').met, true);
  assert.equal(part(e, 'park').points, 7, 'points come from the pack');
  assert.ok(e.assumptions.some((a) => a.id === 'pose' && a.text.includes('LEAVE and PARK')));
  assert.ok(e.assumptions.some((a) => a.id === 'pastAuto'));
  assert.match(estimateText(e), /time past AUTO left out/);
});

test('LEAVE and PARK read the footprint in the project frame (an FTC-frame project matches the Pedro one)', () => {
  const pedro = { x: 11.573 + 9, y: 105, rotationDeg: 0 };
  const q = convertPoint('pedro', 'ftc', S, pedro.x, pedro.y);
  const proj = project(NAMED);
  proj.frame = 'ftc';
  const auto = poseAuto([], { x: q.x, y: q.y, rotationDeg: convertRotation('pedro', 'ftc', 0) });
  const e = autoEstimate({ pack: shipped, project: proj, timeline: timeline(auto, proj), alliance: 'red' });
  assert.equal(part(e, 'leave').met, true);
  assert.equal(part(e, 'park').met, true);
  assert.equal(e.total, 8);
});

test('the estimate total matches the Practice scoring engine for the same AUTO results', () => {
  const e = estimateAt({ x: 11.573 + 9, y: 105, rotationDeg: 0 }, {
    children: [named('Launch All'), named('Intake Fill'), named('Launch All')],
    input: { params: { tipThreshold: 2, firstTipLaunches: 3 } },
  });
  const values = {};
  for (const p of e.parts) {
    if (p.kind === 'pose') values[p.id] = { auto: p.met === true };
    else values[p.id] = { auto: p.count ?? 0 };
  }
  assert.equal(scoreMatch(shipped, { values }).auto, e.total);
  assert.equal(e.total, 3 + 5 + 60);
});

test('no pose or no zones: LEAVE and PARK are not estimated; no pack: no estimate', () => {
  const proj = project(NAMED);
  const auto = newAuto('Empty');
  const e = autoEstimate({ pack: shipped, project: proj, timeline: timeline(auto, proj), alliance: 'red' });
  assert.equal(part(e, 'leave').met, null);
  assert.ok(part(e, 'leave').reason);
  assert.equal(autoEstimate({ pack: null, project: proj, timeline: timeline(auto, proj), alliance: 'red' }), null);
  // DECODE names no field preset: its LEAVE has no zone to judge
  const d = autoEstimate({ pack: decode, project: proj, timeline: timeline(poseAuto([]), proj), alliance: 'red' });
  assert.equal(part(d, 'leave').met, null);
  assert.match(part(d, 'leave').reason, /no perimeter zone/);
  assert.equal(part(d, 'park'), undefined);
});

// ------------------------------------------------------------------------------------------------ tips and rates

test('threshold units: the first needs the first count, each later one the threshold', () => {
  assert.equal(thresholdUnits(0, 3, 2), 0);
  assert.equal(thresholdUnits(2, 3, 2), 0);
  assert.equal(thresholdUnits(3, 3, 2), 1);
  assert.equal(thresholdUnits(4, 3, 2), 1);
  assert.equal(thresholdUnits(5, 3, 2), 2);
  assert.equal(thresholdUnits(8, 3, 2), 3);
  assert.equal(thresholdUnits(8, 0, 2), 0);
});

const OFF_WALL = { x: 30, y: 40, rotationDeg: 0 };

test('tips: both tip counts used as measured, never derived from each other; points from the pack', () => {
  const e = estimateAt(OFF_WALL, {
    children: [named('Launch All'), named('Intake Fill'), named('Launch All')],
    input: { params: { tipThreshold: 2, firstTipLaunches: 3 } },
  });
  const tip = part(e, 'hiveTip');
  // 8 made pieces: the first tip at 3, then one per 2 more: 3 tips
  assert.equal(tip.count, 3);
  assert.equal(tip.points, 60);
  assert.ok(e.assumptions.some((a) => a.text === 'POLLEN for the first tip: 3 POLLEN, measured'));
  assert.ok(e.assumptions.some((a) => a.text === 'POLLEN per tip after the first: 2 POLLEN, measured'));
  assert.deepEqual(e.params.map((p) => [p.id, p.value, p.source]), [
    ['tipThreshold', 2, 'set'],
    ['firstTipLaunches', 3, 'set'],
  ]);
  assert.equal(estimateText(e), 'Estimated AUTO: LEAVE 3 + 3 HIVE TIP 60 = 63');

  const ten = packWith((raw) => {
    raw.achievements.find((a) => a.id === 'hiveTip').points.auto = 10;
  });
  const e2 = estimateAt(OFF_WALL, { pack: ten, children: [named('Launch All')], input: { params: { tipThreshold: 2, firstTipLaunches: 4 } } });
  assert.equal(part(e2, 'hiveTip').count, 1);
  assert.equal(part(e2, 'hiveTip').points, 10);
});

test('tips: an unset first count falls back to the threshold (listed); an unset threshold asks for the counts', () => {
  const e = estimateAt(OFF_WALL, { children: [named('Launch All')], input: { params: { tipThreshold: 2 } } });
  assert.equal(part(e, 'hiveTip').count, 2);
  assert.ok(e.assumptions.some((a) => a.text.includes('is not set') && a.text.includes('may need fewer')));
  const none = estimateAt(OFF_WALL, { children: [named('Launch All')] });
  const tip = part(none, 'hiveTip');
  assert.equal(tip.count, null);
  assert.equal(tip.points, 0);
  assert.match(tip.reason, /^Set your counts/);
  assert.equal(none.total, 3);
  assert.deepEqual(none.params.map((p) => p.source), ['unset', 'unset']);
  // merged params (getSeasonParams fills in the pack defaults): a value equal to the default reads as the default
  const withDefault = packWith((raw) => {
    raw.params.find((p) => p.id === 'tipThreshold').default = 3;
  });
  const d = estimateAt(OFF_WALL, { pack: withDefault, children: [named('Launch All')], input: { params: { tipThreshold: 3, firstTipLaunches: 2 } } });
  assert.deepEqual(d.params.map((p) => [p.id, p.source]), [['tipThreshold', 'default'], ['firstTipLaunches', 'set']]);
  const missing = estimateAt(OFF_WALL, { pack: withDefault, children: [named('Launch All')], input: { params: {} } });
  assert.deepEqual(missing.params.map((p) => [p.id, p.value, p.source]), [['tipThreshold', 3, 'default'], ['firstTipLaunches', null, 'unset']]);
});

const shots = (n, hits, tapedIn) => Array.from({ length: n }, (_, i) => ({ result: i < hits ? 'intoCell' : 'missedHive', tapedIn }));

test('make rates: a distance bin with at least 10 shots is measured; fewer is an assumed 100%', () => {
  const rates = makeRates(shots(10, 7, 40), { pack: shipped });
  assert.deepEqual(
    (({ rate, source, binLabel, shots: n }) => ({ rate, source, binLabel, n }))(launchRate(rates, 40)),
    { rate: 0.7, source: 'bin', binLabel: '36–42 in', n: 10 },
  );
  const thin = makeRates(shots(MIN_RATE_SHOTS - 1, 7, 40), { pack: shipped });
  assert.equal(launchRate(thin, 40).source, 'assumed');
  assert.equal(launchRate(thin, 40).rate, 1);
  // another distance has no shots: assumed even with a full bin elsewhere
  assert.equal(launchRate(rates, 60).source, 'assumed');
  // no distance: the overall rate when it has enough shots
  assert.equal(launchRate(rates, null).source, 'overall');
  assert.equal(launchRate(null, null).source, 'assumed');
});

test('make rates in the estimate: measured at the target distance versus assumed', () => {
  const target = (t, alliance) => (alliance === 'red' ? { x: OFF_WALL.x + 40, y: OFF_WALL.y } : null);
  const base = { children: [named('Launch All')], input: { params: { tipThreshold: 2, firstTipLaunches: 2 }, targetPoint: target } };
  // measured: 4 launched at 70% = 2.8 made, 2 whole: 1 tip
  const m = estimateAt(OFF_WALL, { ...base, input: { ...base.input, shots: shots(10, 7, 40) } });
  assert.equal(part(m, 'hiveTip').count, 1);
  assert.ok(m.assumptions.some((a) => a.text === 'HIVE TIP make rate 70% at 36–42 in (7 of 10 logged shots)'));
  // assumed: 9 shots are too few, so 4 made: 2 tips
  const a = estimateAt(OFF_WALL, { ...base, input: { ...base.input, shots: shots(9, 7, 40) } });
  assert.equal(part(a, 'hiveTip').count, 2);
  assert.ok(a.assumptions.some((x) => x.text.startsWith('4 pieces for HIVE TIP at an assumed 100% make rate')));
});

test('time past AUTO: pieces put out after AUTO are left out and the estimate says so', () => {
  const e = estimateAt(OFF_WALL, {
    children: [wait(25), named('Launch Two'), wait(10), named('Launch Two')],
    input: { params: { tipThreshold: 2, firstTipLaunches: 2 } },
  });
  assert.equal(e.pastAuto, true);
  assert.equal(e.excludedPieces, 2);
  assert.equal(part(e, 'hiveTip').count, 1);
  const past = e.assumptions.find((a) => a.id === 'pastAuto');
  assert.match(past.text, /past the 30 s AUTO period/);
  assert.match(past.text, /2 pieces put out after it/);
  // the held line still covers the whole auto
  assert.deepEqual(e.held.steps.map((s) => s.held), [4, 2, 0]);
});

test('a command that scores a toggle or a missing achievement adds no points and is listed', () => {
  const proj = project({ 'Park Cmd': { previewSeconds: 1, pieces: { out: 1 }, scores: { achievement: 'park' } }, 'Odd Cmd': { previewSeconds: 1, pieces: { out: 1 }, scores: { achievement: 'notInPack' } } });
  const e = autoEstimate({ pack: shipped, project: proj, timeline: timeline(poseAuto([named('Park Cmd'), named('Odd Cmd')], OFF_WALL), proj), alliance: 'red' });
  assert.equal(e.parts.filter((p) => p.kind === 'pieces').length, 0);
  assert.ok(e.assumptions.some((a) => a.id === 'skip:park'));
  assert.ok(e.assumptions.some((a) => a.id === 'skip:notInPack'));
});

test('estimate and Rules text never call anything legal', () => {
  const e = estimateAt({ x: 100, y: 40, rotationDeg: 0 }, { children: [named('Grab Two'), wait(40)], robot: { preload: 1, widthIn: 20 } });
  const proj = project(NAMED, { preload: 1, widthIn: 20 });
  const auto = poseAuto([named('Grab Two'), named('Grab Two'), wait(40)], { x: 100, y: 40, rotationDeg: 0 });
  const rows = autoRuleRows({ pack: shipped, project: proj, auto, timelines: [{ alliance: 'red', timeline: timeline(auto, proj) }] });
  const all = [...e.assumptions.map((a) => a.text), ...e.parts.map((p) => p.reason ?? ''), ...rows.map((r) => r.message)].join('\n');
  assert.doesNotMatch(all, /\blegal\b/i);
});

// ------------------------------------------------------------------------------------------------ Rules rows

const rowsFor = (proj, auto, paths = {}, pack = shipped) => {
  const timelines = [{ alliance: proj.defaultAlliance, timeline: timeline(auto, proj, paths, proj.defaultAlliance) }];
  if (proj.allianceFlip !== 'none') {
    const other = proj.defaultAlliance === 'red' ? 'blue' : 'red';
    timelines.push({ alliance: other, timeline: timeline(auto, proj, paths, other) });
  }
  return autoRuleRows({ pack, project: proj, auto, timelines });
};
const kinds = (rows) => rows.map((r) => r.id);

test('Rules: a clean start and a short auto have no rows', () => {
  const proj = project(NAMED);
  proj.allianceFlip = 'none';
  const rows = rowsFor(proj, poseAuto([named('Launch All')], { x: 9, y: 40, rotationDeg: 0 }));
  assert.deepEqual(rows, []);
});

test('Rules G407: the held count above the possession limit, with the command focus', () => {
  const proj = project(NAMED);
  proj.allianceFlip = 'none';
  const auto = poseAuto([named('Launch Two'), named('Grab Two'), named('Grab Two')], { x: 9, y: 40, rotationDeg: 0 });
  const [row] = rowsFor(proj, auto);
  assert.equal(row.kind, 'possession');
  assert.equal(row.rule, 'G407');
  assert.equal(row.level, 'warning');
  assert.equal(row.message, 'Holds 6 pieces after “Grab Two”, more than the 4 allowed (risk of G407)');
  assert.equal(row.where, 'Step 3 · 3 s');
  assert.deepEqual(row.focus, { timeS: 3, select: { kind: 'command', node: [2] } });
  // another season's possession rule id comes from its pack (DECODE: max 3, its own rule id)
  const proj2 = project(NAMED, { preload: 3 });
  proj2.allianceFlip = 'none';
  const d = rowsFor(proj2, poseAuto([named('Grab Two')]), {}, decode);
  const lim = possessionLimit(decode);
  assert.equal(d[0].rule, lim.rule);
  assert.match(d[0].message, new RegExp(`more than the ${lim.max} allowed \\(risk of ${lim.rule}\\)`));
});

test('Rules G304: robot.preload other than the pack preload', () => {
  const proj = project(NAMED, { preload: 3 });
  proj.allianceFlip = 'none';
  const rows = rowsFor(proj, poseAuto([], { x: 9, y: 40, rotationDeg: 0 }));
  assert.deepEqual(kinds(rows), ['rules:preload']);
  assert.equal(rows[0].message, 'The robot starts with 3 POLLEN, not the 4 the season preloads (risk of G304)');
  assert.deepEqual(rows[0].focus, { timeS: 0 });
  // the same count as the pack is fine
  const same = project(NAMED, { preload: 4 });
  same.allianceFlip = 'none';
  assert.deepEqual(rowsFor(same, poseAuto([], { x: 9, y: 40, rotationDeg: 0 })), []);
});

test('Rules G402: the footprint crossing into the opponent half during AUTO, not merely touching the line', () => {
  const proj = project(NAMED);
  proj.allianceFlip = 'none';
  const cross = newPath('Cross', proj, { x: 9, y: 40 }, { x: 90, y: 40 });
  const auto = newAuto('Cross auto');
  auto.command = { type: 'sequential', children: [{ type: 'path', path: 'Cross' }] };
  const rows = rowsFor(proj, auto, { Cross: cross });
  const row = rows.find((r) => r.kind === 'autoSide');
  assert.ok(row);
  assert.equal(row.rule, 'G402');
  assert.equal(row.message, "Crossing to the opponent's side risks G402 (disrupting their AUTO)");
  assert.match(row.where, /^Red alliance · /);
  assert.ok(row.focus.timeS > 0);
  assert.equal(row.focus.alliance, null);
  assert.deepEqual(row.focus.select, { kind: 'command', node: [0] });

  // stopping with the front edge on the center line (within the 0.25 in) is not a crossing
  const stop = newPath('Stop', proj, { x: 9, y: 40 }, { x: MID - 9 + CROSS_EPS_IN / 2, y: 40 });
  const auto2 = newAuto('Stop auto');
  auto2.command = { type: 'sequential', children: [{ type: 'path', path: 'Stop' }] };
  assert.equal(rowsFor(proj, auto2, { Stop: stop }).filter((r) => r.kind === 'autoSide').length, 0);
});

test('Rules G402 is judged for AUTO only: a crossing after AUTO has no row', () => {
  const proj = project(NAMED);
  proj.allianceFlip = 'none';
  const cross = newPath('Cross', proj, { x: 9, y: 40 }, { x: 90, y: 40 });
  const auto = newAuto('Late cross');
  auto.startingPose = { x: 9, y: 40, rotationDeg: 0 };
  auto.command = { type: 'sequential', children: [wait(31), { type: 'path', path: 'Cross' }] };
  const rows = rowsFor(proj, auto, { Cross: cross });
  assert.deepEqual(kinds(rows), ['rules:autoTime']);
});

test('Rules start pose (G304): off your half, not touching the wall, and in the loading zone', () => {
  const proj = project(NAMED);
  proj.allianceFlip = 'none';
  // on the blue half, away from every wall (holding there all AUTO is also a crossing)
  const far = rowsFor(proj, poseAuto([], { x: 100, y: 70, rotationDeg: 0 }));
  assert.deepEqual(kinds(far), ['rules:autoSide:red', 'rules:startHalf:red', 'rules:startWall:red']);
  assert.equal(far[1].message, 'The start pose is not on your half (risk of G304)');
  assert.equal(far[2].message, 'The start pose does not touch the field wall (risk of G304)');
  assert.deepEqual(far[1].focus, { timeS: 0, alliance: null, select: { kind: 'startingPose' } });
  assert.equal(far[1].where, 'Red alliance · Start');
  // in the red loading zone, touching the wall
  const load = rowsFor(proj, poseAuto([], { x: 9, y: 105, rotationDeg: 0 }));
  assert.deepEqual(kinds(load), ['rules:startLoading:red']);
  assert.equal(load[0].message, 'The start pose is in the Red LOADING ZONE (risk of G304)');
  // touching the wall within 0.25 in counts as touching
  assert.deepEqual(rowsFor(proj, poseAuto([], { x: 9 + LEAVE_EPS_IN / 2, y: 40, rotationDeg: 0 })), []);
  assert.deepEqual(kinds(rowsFor(proj, poseAuto([], { x: 9 + LEAVE_EPS_IN * 2, y: 40, rotationDeg: 0 }))), ['rules:startWall:red']);
});

test('Rules start pose for both alliances: the flipped start is checked against the blue half', () => {
  const proj = project(NAMED);
  proj.allianceFlip = 'mirrorX';
  const rows = rowsFor(proj, poseAuto([], { x: 9, y: 70, rotationDeg: 0 }));
  assert.deepEqual(rows, [], 'the mirrored start is on the blue half, touching the blue wall');
  // mirrored, a start in the red loading zone's rows lands in the blue one
  const load = rowsFor(proj, poseAuto([], { x: 9, y: 105, rotationDeg: 0 }));
  assert.deepEqual(kinds(load), ['rules:startLoading:red']);
  const off = rowsFor(proj, poseAuto([], { x: 100, y: 70, rotationDeg: 0 }));
  // red starts on blue's half; mirrored, blue starts on red's half
  assert.deepEqual(kinds(off).filter((k) => k.startsWith('rules:startHalf')), ['rules:startHalf:red', 'rules:startHalf:blue']);
  const blue = off.find((r) => r.id === 'rules:startHalf:blue');
  assert.equal(blue.focus.alliance, 'blue');
  assert.match(blue.where, /^Blue alliance/);
  // a path start (no starting pose) focuses the first drive; with neither, the focus has no select key
  const pathStart = project(NAMED);
  pathStart.allianceFlip = 'none';
  const drive = newPath('Far', pathStart, { x: 100, y: 70 }, { x: 110, y: 70 });
  const auto = newAuto('Path start');
  auto.command = { type: 'sequential', children: [{ type: 'path', path: 'Far' }] };
  const viaPath = rowsFor(pathStart, auto, { Far: drive }).find((r) => r.id === 'rules:startHalf:red');
  assert.deepEqual(viaPath.focus, { timeS: 0, alliance: null, select: { kind: 'command', node: [0] } });
  const held = rowsFor(pathStart, poseAuto([], { x: 100, y: 70, rotationDeg: 0 })).find((r) => r.kind === 'autoSide');
  assert.equal('select' in held.focus, false);
});

test('Rules R102: a robot larger than the start box, with bumpers, either way round', () => {
  const big = project(NAMED, { widthIn: 16, lengthIn: 16, bumperIn: 1.5 });
  big.allianceFlip = 'none';
  const rows = rowsFor(big, poseAuto([], { x: 9.5, y: 40, rotationDeg: 0 }));
  assert.deepEqual(kinds(rows), ['rules:startBox']);
  assert.equal(rows[0].rule, 'R102');
  assert.equal(rows[0].message, 'The robot is 19 × 19 in with bumpers, larger than the 18 × 18 in start box (risk of R102)');
  const fits = project(NAMED, { widthIn: 15, lengthIn: 18, bumperIn: 0 });
  fits.allianceFlip = 'none';
  assert.deepEqual(rowsFor(fits, poseAuto([], { x: 9, y: 40, rotationDeg: 0 })), []);
  // a season whose start box allows 18 x 24 accepts the 18 x 24 robot in either orientation
  const wide = packWith((raw) => {
    raw.rules.find((r) => r.id === 'R102').check.in = [24, 18, 18];
  });
  const long = project(NAMED, { widthIn: 18, lengthIn: 24 });
  long.allianceFlip = 'none';
  assert.equal(rowsFor(long, poseAuto([], { x: 12, y: 40, rotationDeg: 0 }), {}, wide).filter((r) => r.kind === 'startBox').length, 0);
});

test('Rules: an auto longer than AUTO, from the pack AUTO period (and the 30 s default with no pack)', () => {
  const proj = project(NAMED);
  proj.allianceFlip = 'none';
  const auto = poseAuto([wait(31)], { x: 9, y: 40, rotationDeg: 0 });
  const rows = rowsFor(proj, auto);
  assert.deepEqual(kinds(rows), ['rules:autoTime']);
  assert.equal(rows[0].rule, null);
  assert.equal(rows[0].message, 'The auto takes 31 s, longer than the 30 s AUTO period');
  assert.deepEqual(rows[0].focus, { timeS: 30 });
  const short = packWith((raw) => {
    raw.periods[0].seconds = 20;
  });
  const r2 = rowsFor(proj, poseAuto([wait(25)], { x: 9, y: 40, rotationDeg: 0 }), {}, short);
  assert.equal(r2[0].message, 'The auto takes 25 s, longer than the 20 s AUTO period');
  // no pack: only the timing row, from the default 30 s
  const none = rowsFor(project(NAMED, { preload: 1, widthIn: 30 }), poseAuto([named('Grab Two'), named('Grab Two'), named('Grab Two'), wait(31)], { x: 100, y: 70, rotationDeg: 0 }), {}, null);
  assert.deepEqual(kinds(none), ['rules:autoTime']);
});

test('Rules rows come in the spec order and every row has a focus target', () => {
  const proj = project(NAMED, { preload: 3, widthIn: 20 });
  proj.allianceFlip = 'none';
  const auto = poseAuto([named('Grab Two'), wait(40)], { x: 100, y: 70, rotationDeg: 0 });
  const rows = rowsFor(proj, auto);
  assert.deepEqual(rows.map((r) => r.kind), ['possession', 'preload', 'autoSide', 'startPose', 'startPose', 'startBox', 'autoTime']);
  for (const r of rows) {
    assert.equal(r.level, 'warning');
    assert.ok(r.focus && typeof r.focus.timeS === 'number', r.id);
  }
});
