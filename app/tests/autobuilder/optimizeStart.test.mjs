// The path optimizer and the season's start rules (G304 in BIOBUZZ): a start that breaks none stays that way for both
// alliances, by the Issues list's own rows, and a start that breaks one can still get faster.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, newPath } from '../../src/autobuilder/model.ts';
import { flipPath } from '../../src/autobuilder/math/frames.ts';
import { autoRuleRows } from '../../src/autobuilder/math/score.ts';
import { buildTimeline } from '../../src/autobuilder/math/timeline.ts';
import { generateTrajectory } from '../../src/autobuilder/math/trajectory.ts';
import { optimize } from '../../src/autobuilder/optimize/optimize.ts';
import { readFileSync } from 'node:fs';
import { validateSeason } from '../../shared/season.ts';

const shippedPack = validateSeason(JSON.parse(readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8'))).pack;
const base = defaultProject();
const project = { ...base, allianceFlip: 'rotate180', robot: { ...base.robot, lengthIn: 18, widthIn: 18, bumperIn: 0 } };
const ALL = { curves: true, waypoints: true, turnTiming: true, heldStretches: false, extraRoomIn: 0 };
const way = (x, y, prev, next) => ({ anchor: { x, y }, prevControl: prev && { x: prev[0], y: prev[1] }, nextControl: next && { x: next[0], y: next[1] } });
const route = (x) => ({
  ...newPath('Wall start', project),
  waypoints: [way(x, 60, null, [x + 12, 50]), way(60, 20, [48, 30], null)],
  idealStartingState: { velocityIn: 0, rotationDeg: 0 },
  goalEndState: { velocityIn: 0, rotationDeg: 0 },
});
const auto = (over = {}) => ({ version: 1, name: 'Wall auto', startingPose: null, command: { type: 'sequential', children: [{ type: 'path', path: 'Wall start' }] }, ...over });

/** The Issues list's rows about the start, for both alliances. */
function startRows(p, a) {
  const timelines = ['red', 'blue'].map((alliance) => {
    const drawn = alliance === project.defaultAlliance;
    return { alliance, timeline: buildTimeline(a, () => generateTrajectory(drawn ? p : flipPath(p, project), project), project, drawn ? null : alliance) };
  });
  return autoRuleRows({ pack: shippedPack, project, auto: a, timelines }).filter((r) => r.kind === 'startPose').map((r) => r.id).sort();
}
const run = (p, a, over = {}, start = {}) =>
  optimize(
    {
      project, season: shippedPack, paths: { 'Wall start': p }, autos: { 'Wall auto': a }, target: { kind: 'auto', name: 'Wall auto' }, options: ALL,
      poses: [{ poseId: 'Wall start/start', radiusIn: 8, heading: { kind: 'turn', maxDeg: 30 }, ...start }], budgetMs: 1e9, ...over,
    },
    { maxEvals: 6000 },
  );

for (const [what, a] of [
  ['the path', auto()],
  ['the auto', auto({ startingPose: { x: 9, y: 60, rotationDeg: 0 } })],
])
  test(`a legal start at the wall, set by ${what}, moves along the wall and gets no new warning`, () => {
    const p = route(9);
    assert.deepEqual(startRows(p, a), []);
    const r = run(p, a);
    assert.equal(r.status, 'faster', r.message);
    assert.deepEqual(startRows(r.paths[0].path, r.autos['Wall auto'] ?? a), []);
    assert.equal(r.poses.length, 1, 'the start still moves');
    assert.ok(Math.abs(r.poses[0].to.y - 60) > 1, `along the wall: ${JSON.stringify(r.poses[0].to)}`);
    assert.ok(!r.notes.some((n) => /risk of/.test(n)), r.notes.join('\n'));
  });

test('a path alone keeps the start of the autos that drive it legal, too', () => {
  const r = run(route(9), auto(), { target: { kind: 'path', name: 'Wall start' } });
  assert.equal(r.status, 'faster', r.message);
  assert.deepEqual(startRows(r.paths[0].path, auto()), []);
});

test('a start that had a warning can still move, and gets no other warning', () => {
  const p = route(20);
  const was = startRows(p, auto());
  assert.deepEqual(was, ['rules:startWall:blue', 'rules:startWall:red']);
  const r = run(p, auto());
  assert.equal(r.status, 'faster', r.message);
  assert.equal(r.poses.length, 1);
  assert.ok(startRows(r.paths[0].path, auto()).every((id) => was.includes(id)));
});

test('without a season the start moves freely', () => {
  const r = run(route(9), auto(), { season: null });
  assert.ok(r.poses[0].to.x > 10);
});
