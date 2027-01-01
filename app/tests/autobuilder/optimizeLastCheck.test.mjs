// The checks that stand behind the optimizer's search.  The search leaves the harmful routes out itself, so a missing
// last check shows only when the search's own one is taken away.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkTrajectory } from '../../src/autobuilder/math/collision.ts';
import { flipPath } from '../../src/autobuilder/math/frames.ts';
import { buildTimeline } from '../../src/autobuilder/math/timeline.ts';
import { generateTrajectory } from '../../src/autobuilder/math/trajectory.ts';
import { defaultProject, newPath } from '../../src/autobuilder/model.ts';
import { Affected } from '../../src/autobuilder/optimize/affected.ts';
import { optimize } from '../../src/autobuilder/optimize/optimize.ts';
import { validateSeason } from '../../shared/season.ts';

const season = validateSeason(JSON.parse(readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8'))).pack;
const base = defaultProject();
const project = { ...base, allianceFlip: 'none', keepOut: [], robot: { ...base.robot, lengthIn: 18, widthIn: 10, bumperIn: 0 }, linkedWaypoints: { Shoot: { x: 100, y: 40 } } };
const ALL = { curves: true, waypoints: true, turnTiming: true, heldStretches: false, extraRoomIn: 0 };
const autoOf = (name, children, startingPose = null) => ({ version: 1, name, startingPose, command: { type: 'sequential', children } });
const drive = (path) => ({ type: 'path', path });
const line = (name, [a, b], link) => ({
  ...newPath(name, project),
  waypoints: [
    { anchor: { x: a[0], y: a[1] }, prevControl: null, nextControl: { x: a[0] + (b[0] - a[0]) / 3, y: a[1] + (b[1] - a[1]) / 3 } },
    { anchor: { x: b[0], y: b[1] }, prevControl: { x: b[0] - (b[0] - a[0]) / 3, y: b[1] - (b[1] - a[1]) / 3 }, nextControl: null, ...(link ? { linkedName: link } : {}) },
  ],
  idealStartingState: { velocityIn: 0, rotationDeg: 0 },
  goalEndState: { velocityIn: 0, rotationDeg: 0 },
});

/** A pose that another auto finds its own way to, moved with the search's own check off. */
function unfiltered(p, start, options = ALL) {
  const req = {
    season,
    project: p,
    paths: { Go: line('Go', [[20, 40], [100, 40]], 'Shoot') },
    autos: { 'Go shoot': autoOf('Go shoot', [drive('Go')]), 'Find shoot': autoOf('Find shoot', [{ type: 'pathfind', waypoint: 'Shoot', rotationDeg: 90 }], { ...start, rotationDeg: 90 }) },
    target: { kind: 'auto', name: 'Go shoot' },
    poses: [{ poseId: 'linked:Shoot', radiusIn: 14, heading: { kind: 'keep' } }],
    options,
    budgetMs: 1e9,
  };
  const off = mock.method(Affected.prototype, 'harm', () => ({ lost: [], blocked: [], lostOff: 0, blockedOff: 0 }));
  try {
    return { req, r: optimize(req, { maxEvals: 2500 }) };
  } finally {
    off.mock.restore();
  }
}

test('the whole route is checked again before it is offered', () => {
  const { r } = unfiltered(project, { x: 126, y: 40 }, { ...ALL, curves: false });
  assert.equal(r.poses?.length ?? 0, 0, 'the pose that makes the other auto slower stays');
});

test('the last check looks at each alliance by its own preview', () => {
  // the area is only in the way of the alliance that is not drawn
  const block = { id: 'blk', name: 'Block', shape: { type: 'rect', cx: 144 - 86, cy: 144 - 53, w: 10, h: 12, rotationDeg: 0 }, marginIn: 0, alliance: 'blue', autoOnly: false, enabled: true };
  const p = { ...project, allianceFlip: 'rotate180', keepOut: [block] };
  const { req, r } = unfiltered(p, { x: 20, y: 20 });
  const paths = { ...req.paths, ...Object.fromEntries((r.paths ?? []).map((c) => [c.name, c.path])) };
  const now = r.project ?? p;
  const tl = buildTimeline(r.autos?.['Find shoot'] ?? req.autos['Find shoot'], (n) => generateTrajectory(flipPath(paths[n], now), now), now, 'blue');
  assert.deepEqual(tl.drives.filter((d) => d.pathfind).flatMap((d) => checkTrajectory(d.traj, d.path, now, 'blue')).map((i) => i.message), []);
});

test('an auto that AUTO cuts short is looked at while the search runs', () => {
  const paths = { Home: line('Home', [[60, 30], [14, 104]]) };
  const autos = { Long: autoOf('Long', [drive('Home'), { type: 'wait', seconds: 40 }]) };
  const affected = new Affected({ project, paths, autos }, season, null, []);
  const away = line('Home', [[60, 30], [60, 60]]);
  const harm = affected.harm(new Map([['Home', { path: away, traj: generateTrajectory(away, project) }]]), () => undefined, [], () => {});
  assert.match(harm.lost.join('\n'), /“Long” no longer gets /);
});

/** What the last check says about one auto, from the two previews given by hand. */
function said(was, now, moved) {
  const affected = new Affected({ project, paths: {}, autos: {} }, null, 'A', []);
  const look = ({ totalS = 10, findS = 0, countedS = [] }) => ({
    sides: [{ alliance: 'red', tl: { totalS, issues: [], drives: findS ? [{ pathfind: 'Shoot', path: 'way', node: [0], t0: 0, t1: findS }] : [] }, touches: new Map(), countedS: new Map(countedS) }],
    ends: [],
    parts: [],
  });
  return affected.compare({ name: 'A', was: look(was) }, look(now), moved).blocked;
}

test('a pathfind step that would be counted in a thing for longer is not offered', () => {
  assert.deepEqual(said({ countedS: [['0|red|blk', 0.1]] }, { countedS: [['0|red|blk', 0.2]] }, false), ['A pathfind step of “A” would touch something for longer']);
  assert.deepEqual(said({ countedS: [['0|red|blk', 0.1]] }, { countedS: [['0|red|blk', 0.1]] }, false), []);
});

test('pathfind steps that take longer than the paths save are not offered', () => {
  assert.deepEqual(said({ totalS: 10, findS: 2 }, { totalS: 10, findS: 3 }, true), ['The pathfind steps of “A” would take longer than the paths save']);
  assert.deepEqual(said({ totalS: 10, findS: 2 }, { totalS: 9, findS: 3 }, true), []);
});
