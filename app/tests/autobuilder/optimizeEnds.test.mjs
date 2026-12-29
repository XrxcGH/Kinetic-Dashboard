// The path optimizer and what a new route does to the autos besides their paths: the points for where the robot ends, the
// pathfind steps to a pose that moved, the autos that get slower, and the room beside the wall of a start that slid.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkTrajectory } from '../../src/autobuilder/math/collision.ts';
import { flipPath } from '../../src/autobuilder/math/frames.ts';
import { autoEstimate } from '../../src/autobuilder/math/score.ts';
import { buildTimeline } from '../../src/autobuilder/math/timeline.ts';
import { generateTrajectory } from '../../src/autobuilder/math/trajectory.ts';
import { defaultProject, newPath } from '../../src/autobuilder/model.ts';
import { clearanceNotes } from '../../src/autobuilder/optimize/clearance.ts';
import { optimize } from '../../src/autobuilder/optimize/optimize.ts';
import { validateSeason } from '../../shared/season.ts';

const raw = () => JSON.parse(readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8'));
const season = validateSeason(raw()).pack;
const base = defaultProject();
const project = { ...base, allianceFlip: 'rotate180', keepOut: [], robot: { ...base.robot, lengthIn: 16, widthIn: 16, bumperIn: 0 } };
const ALL = { curves: true, waypoints: true, turnTiming: true, heldStretches: false, extraRoomIn: 0 };
const drive = (path) => ({ type: 'path', path });
const autoOf = (name, children, startingPose = null) => ({ version: 1, name, startingPose, command: { type: 'sequential', children } });
/** From pts[0] to pts[1], straight, the ends linked or not. */
const line = (name, [a, b], turns = [0, 0], links = []) => ({
  ...newPath(name, project),
  waypoints: [
    { anchor: { x: a[0], y: a[1] }, prevControl: null, nextControl: { x: a[0] + (b[0] - a[0]) / 3, y: a[1] + (b[1] - a[1]) / 3 }, ...(links[0] ? { linkedName: links[0] } : {}) },
    { anchor: { x: b[0], y: b[1] }, prevControl: { x: b[0] - (b[0] - a[0]) / 3, y: b[1] - (b[1] - a[1]) / 3 }, nextControl: null, ...(links[1] ? { linkedName: links[1] } : {}) },
  ],
  idealStartingState: { velocityIn: 0, rotationDeg: turns[0] },
  goalEndState: { velocityIn: 0, rotationDeg: turns[1] },
});
const sides = (p) => (p.allianceFlip === 'none' ? [p.defaultAlliance] : ['red', 'blue']);
const timeline = (auto, paths, p, alliance) => buildTimeline(auto, (n) => (paths[n] ? generateTrajectory(alliance === p.defaultAlliance ? paths[n] : flipPath(paths[n], p), p) : null), p, alliance);
/** The points of an auto on each alliance, as the chip shows them. */
const points = (auto, paths, p, pack = season) =>
  Object.fromEntries(sides(p).map((alliance) => [alliance, Object.fromEntries(autoEstimate({ pack, project: p, timeline: timeline(auto, paths, p, alliance), alliance }).parts.map((x) => [x.id, x.points]))]));
const now = (req, r) => ({ project: r.project ?? req.project, paths: { ...req.paths, ...Object.fromEntries(r.paths.map((c) => [c.name, c.path])) }, autos: { ...req.autos, ...r.autos } });
const move = (poseId, radiusIn, heading = { kind: 'keep' }) => ({ poseId, radiusIn, heading });
const solve = (req, maxEvals = 2500) => optimize({ season, options: ALL, budgetMs: 1e9, ...req }, { maxEvals });

// ------------------------------------------------------------------------------------------------ points

test('a parking pose stays where it counts, on both alliances and in every auto that ends there', () => {
  // the zone reaches to x = 11.6 and y = 94.6, and the drawn robot is well inside
  const req = {
    project,
    paths: { Home: line('Home', [[60, 30], [14, 104]]), Far: line('Far', [[100, 100], [60, 30]]) },
    autos: { Park: autoOf('Park', [drive('Home')]), Long: autoOf('Long', [drive('Far'), drive('Home')]) },
    target: { kind: 'auto', name: 'Park' },
    poses: [move('Home/end', 24)],
  };
  const r = solve(req);
  assert.equal(r.status, 'faster', r.message);
  assert.equal(r.lost, undefined);
  assert.equal(r.poses.length, 1, 'the pose still moves');
  const f = now(req, r);
  for (const name of ['Park', 'Long']) for (const p of Object.values(points(f.autos[name], f.paths, f.project))) assert.deepEqual(p, { leave: 3, park: 5 }, name);
});

test('when only a route with fewer points is faster, the result names them, by the season’s own words and numbers', () => {
  const pack = raw();
  const park = pack.achievements.find((a) => a.id === 'park');
  park.label = 'HOME';
  park.points.auto = 7;
  const own = validateSeason(pack).pack;
  // the robot reaches just over a corner of the zone, so every nearer place is out of it
  const auto = autoOf('Pass', [drive('Go')]);
  const req = { season: own, project, paths: { Go: line('Go', [[40, 60], [19.4, 86.8]]) }, autos: { Pass: auto }, target: { kind: 'auto', name: 'Pass' }, poses: [move('Go/end', 6)], options: { ...ALL, curves: false } };
  assert.equal(points(auto, req.paths, project, own).red.park, 7);
  const r = solve(req);
  assert.equal(r.status, 'faster', r.message);
  assert.deepEqual(r.lost, ['“Pass” no longer gets HOME, 7 points: the robot is at another place when the auto ends.']);
  const f = now(req, r);
  assert.equal(points(f.autos.Pass, f.paths, f.project, own).blue.park, 0);
  // without a season there are no points to keep
  assert.equal(solve({ ...req, season: null }).lost, undefined);
});
// ------------------------------------------------------------------------------------------------ pathfind steps

const small = { ...project, allianceFlip: 'none', robot: { ...project.robot, lengthIn: 18, widthIn: 10 }, linkedWaypoints: { Shoot: { x: 100, y: 40 } } };
const block = { id: 'blk', name: 'Block', shape: { type: 'rect', cx: 86, cy: 53, w: 10, h: 12, rotationDeg: 0 }, marginIn: 0, alliance: 'both', autoOnly: false, enabled: true };
const find = (start) => autoOf('Find shoot', [{ type: 'pathfind', waypoint: 'Shoot', rotationDeg: 90 }], { ...start, rotationDeg: 90 });
const shoot = (p, start) => ({
  project: p,
  paths: { Go: line('Go', [[20, 40], [100, 40]], [0, 0], [null, 'Shoot']) },
  autos: { 'Go shoot': autoOf('Go shoot', [drive('Go')]), 'Find shoot': find(start) },
  target: { kind: 'auto', name: 'Go shoot' },
  poses: [move('linked:Shoot', 14)],
});
const touching = (auto, paths, p) => sides(p).flatMap((a) => timeline(auto, paths, p, a).drives.filter((d) => d.pathfind).flatMap((d) => checkTrajectory(d.traj, d.path, p, a)));

for (const flip of ['none', 'rotate180'])
  test(`a moved pose never puts the pathfind step of another auto into a no-go area (${flip})`, () => {
    // with a flip, the area is only in the way of the other alliance
    const p = { ...small, allianceFlip: flip, keepOut: [flip === 'none' ? block : { ...block, alliance: 'blue', shape: { ...block.shape, cx: small.fieldSizeIn - 86, cy: small.fieldSizeIn - 53 } }] };
    const req = shoot(p, { x: 20, y: 20 });
    assert.deepEqual(touching(req.autos['Find shoot'], req.paths, p), []);
    const r = solve(req);
    assert.equal(r.status, 'faster', r.message);
    const f = now(req, r);
    assert.deepEqual(touching(f.autos['Find shoot'], f.paths, f.project).map((i) => i.message), []);
    assert.ok(r.poses.length === 1, 'a place beside the area is still found');
  });

test('when another auto would get slower, “No faster route was found” names it', () => {
  const req = shoot(small, { x: 126, y: 40 });
  const r = solve({ ...req, options: { ...ALL, curves: false } });
  assert.equal(r.status, 'none');
  assert.equal(r.message, 'No faster route was found. “Find shoot” would get slower, so “Shoot” stayed in place.');
  assert.equal(r.blocked, true);
  const { 'Go shoot': go } = req.autos;
  const alone = solve({ ...req, autos: { 'Go shoot': go }, options: { ...ALL, curves: false } });
  assert.equal(alone.status, 'faster');
});

// ------------------------------------------------------------------------------------------------ the wall

test('a start that slid along the wall has no less room, so there is no note about the wall', () => {
  const from = (y, gap) => line('Off', [[8 + gap, y], [30, 110]]);
  const said = (a, b) => clearanceNotes([{ name: 'Off', was: a, now: b }], { ...project, wallMarginIn: 0 }).join('\n');
  assert.equal(said(from(60, 0.1), from(66, 0.24)), '');
  assert.equal(said(from(60, 0.1), from(48, 0.1)), '');
  // from a place with more room to the wall, it is news
  assert.match(said(from(60, 3), from(66, 0.24)), /^“Off” now passes the wall with 0\.2 in to spare beyond the margin, before 3\.0 in\./);
});
