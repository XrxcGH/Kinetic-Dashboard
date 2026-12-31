// The path optimizer (src/autobuilder/optimize): each rule of a faster route on shapes a team draws.  The budget is a
// number of timed routes, never a time, so a slow computer gives the same result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, newPath, round3 } from '../../src/autobuilder/model.ts';
import { activeKeepOuts, checkTrajectory, footprintPedro, polyPolyDist, shapeToPedro } from '../../src/autobuilder/math/collision.ts';
import { flipPath } from '../../src/autobuilder/math/frames.ts';
import { lintJoins } from '../../src/autobuilder/math/joinLint.ts';
import { generateTrajectory, pointAtT, shortestDeltaDeg } from '../../src/autobuilder/math/trajectory.ts';
import { wheelOverload } from '../../src/autobuilder/math/wheelLoad.ts';
import { clearanceNotes } from '../../src/autobuilder/optimize/clearance.ts';
import { baseline, excess, makeChecker, measure } from '../../src/autobuilder/optimize/check.ts';
import { startOptimize } from '../../src/autobuilder/optimize/client.ts';
import { joinTurnDeg, travelAngle } from '../../src/autobuilder/optimize/held.ts';
import { optimize, optimizeInSlices } from '../../src/autobuilder/optimize/optimize.ts';

// the areas and routes below are placed for a left to right mirror
const project = { ...defaultProject(), allianceFlip: 'mirrorX' };
const ALL = { curves: true, waypoints: true, turnTiming: true, heldStretches: false, extraRoomIn: 0 };
const SLOW = { ...project.defaultConstraints, maxVelIn: 12 };

/** pts: [x, y, prevX, prevY, nextX, nextY, extra]; a handle is given from the anchor. */
function draw(pts, over = {}) {
  return {
    ...newPath('Route', project),
    waypoints: pts.map(([x, y, px, py, nx, ny, extra], i) => ({
      anchor: { x, y },
      prevControl: i === 0 ? null : { x: x + px, y: y + py },
      nextControl: i === pts.length - 1 ? null : { x: x + nx, y: y + ny },
      ...extra,
    })),
    ...over,
  };
}
const faces = (a, b) => ({ idealStartingState: { velocityIn: 0, rotationDeg: a }, goalEndState: { velocityIn: 0, rotationDeg: b } });
const box = (cx, cy, w, h, over = {}) => ({ id: `box-${cx}-${cy}`, name: 'Box', shape: { type: 'rect', cx, cy, w, h, rotationDeg: 0 }, marginIn: 1, alliance: 'both', autoOnly: false, enabled: true, ...over });
const request = (path, p = project, over = {}) => ({ project: p, paths: { Route: path }, autos: {}, target: { kind: 'path', name: 'Route' }, options: ALL, poses: [], budgetMs: 1e9, ...over });
const run = (path, p = project, maxEvals = 1500, over = {}) => optimize(request(path, p, over), { maxEvals });

/** The new path, after a check with the planner and the Issues list's own functions that it is faster and breaks nothing. */
function faster(r, was, p = project) {
  assert.equal(r.status, 'faster', r.message);
  const c = r.paths[0];
  const a = generateTrajectory(was, p);
  const b = generateTrajectory(c.path, p);
  assert.equal(c.before, a.totalTimeS);
  assert.equal(c.after, b.totalTimeS);
  assert.ok(b.totalTimeS <= a.totalTimeS - 0.02, `${a.totalTimeS} -> ${b.totalTimeS}`);
  for (const alliance of p.allianceFlip === 'none' ? [p.defaultAlliance] : ['red', 'blue']) {
    const time = (path) => {
      const t = {};
      for (const i of checkTrajectory(generateTrajectory(alliance === p.defaultAlliance ? path : flipPath(path, p), p), 'Route', p, alliance)) t[i.obstacleId] = (t[i.obstacleId] ?? 0) + i.durationS;
      return t;
    };
    const before = time(was);
    for (const [id, s] of Object.entries(time(c.path))) assert.ok(s <= (before[id] ?? 0) + 1e-9, `${alliance} ${id}: ${before[id]} -> ${s}`);
  }
  const load = wheelOverload(b, p);
  if (load) assert.ok(load.share <= (wheelOverload(a, p)?.share ?? 0) + 1e-9, 'wheels');
  const joins = new Map(lintJoins(a, p).map((j) => [j.waypoint, j.jumpIn]));
  for (const j of lintJoins(b, p)) assert.ok(j.jumpIn <= (joins.get(j.waypoint) ?? 0) + 1e-6, `join ${j.waypoint}`);
  return c.path;
}
const lengthOf = (path) => generateTrajectory(path, project).lengthIn;

const DETOUR = draw([
  [20, 20, 0, 0, 0, 30],
  [70, 90, -30, 0, 30, 0],
  [110, 20, 0, 30, 0, 0],
], faces(0, 90));

test('a needless detour and a slow S-curve get faster, by the planner’s own time (R1)', () => {
  const s = draw([[20, 40, 0, 0, 40, 80], [115, 40, -40, -60, 0, 0]], faces(0, 90));
  const a = faster(run(DETOUR), DETOUR);
  assert.ok(lengthOf(a) < 0.75 * lengthOf(DETOUR));
  assert.deepEqual([a.waypoints[0].anchor, a.waypoints[2].anchor], [DETOUR.waypoints[0].anchor, DETOUR.waypoints[2].anchor]);
  assert.ok(lengthOf(faster(run(s), s)) < 96);
  for (const k of ['globalConstraints', 'useDefaultConstraints', 'idealStartingState', 'goalEndState', 'constraintZones', 'reversed']) assert.deepEqual(a[k], DETOUR[k]);
});

test('a locked waypoint keeps its anchor and both handles (R2)', () => {
  const p = { ...DETOUR, waypoints: DETOUR.waypoints.map((w, i) => (i === 1 ? { ...w, locked: true } : w)) };
  assert.deepEqual(faster(run(p), p).waypoints[1], p.waypoints[1]);
});

const LONG = draw([
  [15, 20, 0, 0, 0, 40],
  [50, 90, -15, 0, 15, 0],
  [85, 90, -12, 8, 12, -8],
  [120, 20, 20, 40, 0, 0],
], faces(0, 0));

test('a stretch with a slow zone, a running command, or an aim zone keeps its shape (R3)', () => {
  const zones = {
    slow: { constraintZones: [{ name: 'Slow', minT: 1.2, maxT: 1.8, constraints: SLOW }] },
    intake: { eventMarkers: [{ name: 'intake', t: 1.1, endT: 1.9, command: null }] },
    aim: { pointTowardsZones: [{ name: 'Aim', minT: 1.3, maxT: 1.7, x: 70, y: 140, offsetDeg: 0 }] },
  };
  for (const [what, zone] of Object.entries(zones)) {
    const p = { ...LONG, ...zone };
    const q = faster(run(p, project, 1200), p);
    assert.deepEqual([q.waypoints[1].anchor, q.waypoints[1].nextControl], [p.waypoints[1].anchor, p.waypoints[1].nextControl], what);
    assert.deepEqual([q.waypoints[2].anchor, q.waypoints[2].prevControl], [p.waypoints[2].anchor, p.waypoints[2].prevControl], what);
    // the free side turns with nothing: only its length may change
    assert.ok(Math.abs(travelAngle(q, 1, 'prev') - travelAngle(p, 1, 'prev')) < 0.001, what);
    assert.ok(Math.abs(travelAngle(q, 2, 'next') - travelAngle(p, 2, 'next')) < 0.001, what);
    const a = generateTrajectory(p, project);
    const b = generateTrajectory(q, project);
    for (const t of [1, 1.5, 2]) {
      const near = (tr) => tr.states.reduce((x, s) => (Math.abs(s.t - t) < Math.abs(x.t - t) ? s : x)).rotationDeg;
      assert.ok(Math.abs(shortestDeltaDeg(near(a), near(b))) < 11, `${what}: the robot turned at ${t}`);
    }
  }
});

test('the option frees a running command’s stretch, but never a slow zone (R3)', () => {
  const free = { options: { ...ALL, heldStretches: true } };
  const intake = { ...LONG, eventMarkers: [{ name: 'intake', t: 1.1, endT: 1.9, command: null }] };
  const slow = { ...LONG, constraintZones: [{ name: 'Slow', minT: 1.2, maxT: 1.8, constraints: SLOW }] };
  assert.notDeepEqual(faster(run(intake, project, 1200, free), intake).waypoints[1].anchor, LONG.waypoints[1].anchor);
  const q = faster(run(slow, project, 1200, free), slow);
  assert.deepEqual([q.waypoints[1].anchor, q.waypoints[1].nextControl, q.waypoints[2].anchor], [LONG.waypoints[1].anchor, LONG.waypoints[1].nextControl, LONG.waypoints[2].anchor]);
});

test('a linked middle waypoint stays, and its curve may change (R4)', () => {
  const p = { ...DETOUR, waypoints: DETOUR.waypoints.map((w, i) => (i === 1 ? { ...w, linkedName: 'Spot' } : w)) };
  assert.deepEqual(faster(run(p), p).waypoints[1].anchor, p.waypoints[1].anchor);
});

test('a smooth join stays smooth, a cusp stays a cusp, and a corner may become smooth (R5)', () => {
  assert.ok(joinTurnDeg(faster(run(DETOUR), DETOUR), 1) < 0.2);
  const cusp = draw([[20, 20, 0, 0, 30, 20], [90, 60, -10, -30, -10, -30], [120, 20, -10, 30, 0, 0]]);
  assert.ok(joinTurnDeg(cusp, 1) > 90);
  assert.ok(joinTurnDeg(faster(run(cusp), cusp), 1) > 90);
  const corner = draw([[20, 20, 0, 0, 20, 0], [80, 20, -20, 0, 0, 20], [80, 100, 0, -20, 0, 0]]);
  const q = faster(run(corner, project, 2500), corner);
  assert.ok(joinTurnDeg(q, 1) < 0.2);
});

test('a tank keeps its headings at both ends, and its rotation targets are left alone (R6)', () => {
  for (const reversed of [false, true]) {
    const p = draw([[20, 20, 0, 0, 0, 40], [110, 90, -10, 60, 0, 0]], { holonomic: false, reversed, rotationTargets: [{ t: 0.5, rotationDeg: 77 }] });
    const q = faster(run(p), p);
    assert.ok(Math.abs(travelAngle(q, 0, 'next') - travelAngle(p, 0, 'next')) < 0.001);
    assert.ok(Math.abs(travelAngle(q, 1, 'prev') - travelAngle(p, 1, 'prev')) < 0.001);
    assert.equal(q.reversed, reversed);
    assert.deepEqual(q.rotationTargets, p.rotationTargets);
  }
});

test('rotation targets keep their angles and order, and stay with a marker or in a held stretch (R7)', () => {
  const targets = [{ t: 0.1, rotationDeg: 100 }, { t: 0.2, rotationDeg: 10 }, { t: 1.5, rotationDeg: 40 }, { t: 2.5, rotationDeg: 120 }];
  const p = { ...LONG, rotationTargets: targets, eventMarkers: [{ name: 'shoot', t: 2.53, command: null }, { name: 'intake', t: 1, endT: 2, command: null }] };
  const q = faster(run(p, project, 8000), p);
  assert.deepEqual(q.rotationTargets.map((r) => r.rotationDeg), targets.map((r) => r.rotationDeg));
  assert.deepEqual(q.rotationTargets.slice(2), targets.slice(2));
  assert.ok(q.rotationTargets[0].t > 0 && q.rotationTargets[0].t < q.rotationTargets[1].t && q.rotationTargets[1].t < 1);
  assert.ok(q.rotationTargets[0].t !== 0.1 || q.rotationTargets[1].t !== 0.2);
});

test('no new contact with an area between the ends, a wall, or an area of the other alliance (R9)', () => {
  const over = draw([[20, 70, 0, 0, 0, 50], [120, 70, 0, 50, 0, 0]]);
  const between = { ...project, keepOut: [box(70, 70, 20, 20)] };
  faster(run(over, between), over, between);
  // the straight way is free for red, and the mirrored one crosses blue's area
  const forBlue = { ...project, keepOut: [box(141.348 - 70, 70, 20, 20, { alliance: 'blue' })] };
  assert.equal(activeKeepOuts(forBlue, 'red').length, 0);
  const q = faster(run(over, forBlue), over, forBlue);
  assert.ok(generateTrajectory(q, forBlue).states.some((s) => Math.abs(s.y - 70) > 15));
  const alone = { ...forBlue, allianceFlip: 'none' };
  assert.ok(faster(run(over, alone), over, alone).waypoints.length === 2);
  const wall = draw([[9, 15, 0, 0, 50, 30], [9, 120, 50, -30, 0, 0]]);
  faster(run(wall), wall);
});

test('a route that already touches something does not go deeper to be out sooner (R9)', () => {
  // the area reaches an inch into the robot at the start, and lies on the straight way
  const p = draw([[20, 60, 0, 0, 0, 70], [120, 60, 0, 70, 0, 0]]);
  const touching = { ...project, keepOut: [box(34, 60, 12, 12, { marginIn: 0 })] };
  const c = makeChecker(touching, false);
  const was = measure(p, c).contacts.get('red|box-34-60');
  assert.ok(was.depthIn > 0);
  const r = run(p, touching);
  const now = measure(faster(r, p, touching), c).contacts.get('red|box-34-60');
  if (now) assert.ok(now.depthIn <= was.depthIn + 0.03 && now.lenIn <= was.lenIn + 0.51, `${was.depthIn} -> ${now.depthIn} in deep`);
});

test('a route that now passes close to an area says so once for both alliances (R9)', () => {
  const p = draw([[20, 70, 0, 0, 0, 60], [120, 70, 0, 60, 0, 0]]);
  const both = { ...project, keepOut: [box(70, 70, 20, 20)] };
  const r = run(p, both);
  faster(r, p, both);
  const said = r.notes.filter((n) => n.includes('“Box”'));
  assert.equal(said.length, 1, r.notes.join('\n'));
  assert.match(said[0], /with 0\.\d in to spare beyond the margin, before \d+\.\d in\. For more room, raise/);
  assert.ok(!said[0].includes('alliance'));
});

/** Least room beyond the margins: [beside the first area, beside the wall], with the drawn alliance. */
function roomOf(path, p) {
  const S = p.fieldSizeIn;
  const area = p.keepOut[0];
  const { poly } = shapeToPedro(area.shape, p.frame, S);
  const out = [Infinity, Infinity];
  for (const s of generateTrajectory(path, p).states) {
    const f = footprintPedro(p.robot, 'pedro', S, s.x, s.y, s.rotationDeg);
    out[0] = Math.min(out[0], polyPolyDist(f, poly) - area.marginIn);
    for (const q of f) out[1] = Math.min(out[1], q.x - p.wallMarginIn, q.y - p.wallMarginIn, S - q.x - p.wallMarginIn, S - q.y - p.wallMarginIn);
  }
  return out;
}
const withRoom = (extraRoomIn) => ({ options: { ...ALL, extraRoomIn } });

test('extra room is kept beside an area and the wall, or as much of it as the drawn route has (R9)', () => {
  const p = draw([[20, 70, 0, 0, 0, 60], [120, 70, 0, 60, 0, 0]]);
  const near = { ...project, keepOut: [box(70, 70, 20, 20)] };
  const drawn = roomOf(p, near);
  const none = run(p, near);
  assert.ok(roomOf(faster(none, p, near), near)[0] < 0.5, 'without it, the route goes up to the margin');
  for (const extra of [2, 6]) {
    const r = run(p, near, 2500, withRoom(extra));
    const now = roomOf(faster(r, p, near), near);
    now.forEach((d, i) => assert.ok(d >= Math.min(extra, drawn[i]) - 0.03, `${extra} in, ${i}: ${drawn[i]} -> ${d}`));
    assert.ok(r.paths[0].after >= none.paths[0].after - 0.005);
    // half the drawn room or less is worth a note, however much was asked for
    assert.deepEqual(r.notes.map((n) => /with (\d\.\d) in to spare/.exec(n)?.[1]), extra === 2 ? ['2.0'] : []);
  }
  // left out, as in an older request: 2 in
  const { extraRoomIn: _, ...old } = ALL;
  assert.deepEqual(run(p, near, 600, { options: old }), run(p, near, 600, withRoom(2)));
});

test('a drawn route closer than the extra room, or one that touches something, can still get faster (R9)', () => {
  const p = draw([[20, 70, 0, 0, 0, 60], [120, 70, 0, 60, 0, 0]]);
  const free = roomOf(p, { ...project, keepOut: [box(70, 70, 20, 20)] })[0];
  // the area grows up to 1 in below the drawn route, and then into it
  for (const left of [1, -1]) {
    const tight = { ...project, keepOut: [box(70, 70 + (free - left) / 2, 20, 20 + free - left)] };
    const was = roomOf(p, tight)[0];
    const now = roomOf(faster(run(p, tight, 2500, withRoom(2)), p, tight), tight)[0];
    assert.ok(now >= Math.min(2, was) - 0.03, `${left}: ${was} -> ${now}`);
  }
});

test('paths that pass one obstacle share one note', () => {
  const p = draw([[20, 70, 0, 0, 0, 60], [120, 70, 0, 60, 0, 0]]);
  const near = { ...project, keepOut: [box(70, 70, 20, 20)] };
  const q = run(p, near).paths[0].path;
  const notes = clearanceNotes([{ name: 'There', was: p, now: q }, { name: 'Back', was: p, now: q }], near);
  assert.equal(notes.length, 1, notes.join('\n'));
  assert.match(notes[0], /^“There” and “Back” now pass “Box” with 0\.\d in .* For more room, raise “Extra room beside obstacles”, or the margins in the project\.$/);
});

test('the wheels are not asked for more than before (R9)', () => {
  const fast = { ...project, defaultConstraints: { ...project.defaultConstraints, maxVelIn: 66, maxAccIn: 200 } };
  const p = draw([[20, 20, 0, 0, 40, 0], [100, 100, 0, -40, 0, 0]]);
  faster(run(p, fast), p, fast);
});

test('the result is rounded, and nothing is offered for a route that is already the fastest (R10)', () => {
  const q = faster(run(DETOUR), DETOUR);
  for (const w of q.waypoints) for (const c of [w.anchor, w.prevControl, w.nextControl]) if (c) assert.deepEqual(c, { x: round3(c.x), y: round3(c.y) });
  const straight = draw([[20, 40, 0, 0, 30, 0], [110, 40, -30, 0, 0, 0]]);
  const none = run(straight);
  assert.equal(none.status, 'none');
  assert.match(none.message, /No faster route/);
  const again = run(q, project, 2500);
  if (again.status === 'faster') assert.ok(again.paths[0].before - again.paths[0].after < 0.1);
});

test('an imported sampled path is never changed, and the reason is given (R11)', () => {
  const r = run({ ...DETOUR, source: { tool: 'choreo', file: 'a.traj', sampled: true } });
  assert.equal(r.status, 'error');
  assert.match(r.message, /imported/);
  assert.equal(run({ ...DETOUR, waypoints: [DETOUR.waypoints[0]] }).status, 'error');
  assert.equal(optimize({ ...request(DETOUR), target: { kind: 'auto', name: 'Gone' } }).status, 'error');
});

test('the same request gives the same route, and Stop answers with the best so far (R12)', async () => {
  assert.deepEqual(run(DETOUR, project, 800), run(DETOUR, project, 800));
  let asked = 0;
  const stopped = optimize(request(DETOUR), { stop: () => ++asked > 200 });
  faster(stopped, DETOUR);
  const seen = [];
  const sliced = await optimizeInSlices(request(DETOUR), { maxEvals: 800, sliceMs: 5, onProgress: (p) => seen.push(p) });
  assert.deepEqual(sliced, run(DETOUR, project, 800));
  assert.ok(seen.length > 0 && seen.every((p, i) => p.fraction >= (seen[i - 1]?.fraction ?? 0) && p.fraction <= 1 && p.best <= p.before));
});

test('without a worker the search runs in the page, and it can be stopped or canceled (R12)', async () => {
  // node has no Worker, as a page whose worker does not load
  let told = 0;
  const first = await new Promise((resolve) => {
    const r = startOptimize(request(DETOUR), (p) => {
      told++;
      if (p.best < p.before) r.finishNow();
    });
    resolve(r.done);
  });
  faster(first, DETOUR);
  assert.ok(told > 0);
  const r = startOptimize(request(DETOUR), () => {});
  r.cancel();
  const canceled = await r.done;
  assert.deepEqual([canceled.status, canceled.message, canceled.paths], ['none', 'Canceled', []]);
});

test('markers keep their place on the path, and one with less time or another place is listed (R13)', () => {
  const p = { ...DETOUR, eventMarkers: [{ name: 'spin up', t: 0.5, command: null }] };
  const r = run(p);
  assert.deepEqual(faster(r, p).eventMarkers, p.eventMarkers);
  assert.ok(r.notes.some((n) => n.includes('spin up') && n.includes('less before the end')), r.notes.join('\n'));
  assert.equal(run(DETOUR).notes.length, 0);
});

test('a path that starts or ends rolling keeps its direction and speed there', () => {
  const p = { ...draw([[20, 20, 0, 0, 0, 40], [110, 90, -10, 60, 0, 0]]), idealStartingState: { velocityIn: 20, rotationDeg: 0 }, goalEndState: { velocityIn: 15, rotationDeg: 0 } };
  const q = faster(run(p), p);
  assert.ok(Math.abs(travelAngle(q, 0, 'next') - travelAngle(p, 0, 'next')) < 0.001);
  assert.ok(Math.abs(travelAngle(q, 1, 'prev') - travelAngle(p, 1, 'prev')) < 0.001);
  const st = generateTrajectory(q, project).states;
  assert.ok(st[0].velIn >= 19.9 && st[st.length - 1].velIn >= 14.9);
});

test('what the planner cannot see between its samples counts as broken', () => {
  const c = makeChecker(project, false);
  const plain = draw([[20, 20, 0, 0, 20, 0], [60, 20, -20, 0, 0, 0]]);
  const wide = draw([[20, 20, 0, 0, 20, 0], [60, 20, -15, 0, 15, 0], [60, 80, 0, -20, 0, 0]]);
  const b = baseline(wide, c);
  // a right-angle bend packed into the last tenth of an inch before the waypoint
  const hidden = draw([[20, 20, 0, 0, 20, 0], [60, 20, 0, -0.05, 0, 20], [60, 80, 0, -20, 0, 0]]);
  assert.ok(excess(b, hidden, measure(hidden, c), c) > 0);
  // a hook in the last half inch before the stop at the end
  const straight = draw([[20, 20, 0, 0, 20, 0], [60, 20, -20, 0, 0, 0]]);
  const hook = draw([[20, 20, 0, 0, 20, 0], [60, 20, 0.6, 0.8, 0, 0]]);
  assert.ok(excess(baseline(straight, c), hook, measure(hook, c), c) > 0);
  // a segment that shrinks to nothing
  const short = draw([[20, 20, 0, 0, 0.1, 0], [21, 20, -0.1, 0, 0.1, 0], [60, 80, 0, -20, 0, 0]]);
  assert.ok(excess(b, short, measure(short, c), c) > 0);
  // a whole turn in one inch next to the end
  const turn = { ...plain, ...faces(0, 90) };
  const squeezed = { ...turn, rotationTargets: [{ t: 0.9, rotationDeg: 0 }] };
  assert.ok(excess(baseline({ ...turn, rotationTargets: [{ t: 0.1, rotationDeg: 0 }] }, c), squeezed, measure(squeezed, c), c) > 0);
  // two handles almost in line: the planner drives a kink of under 2 degrees at full speed
  const kink = draw([[20, 20, 0, 0, 20, 0], [60, 20, -15, 0, 15, 0.45], [60, 80, 0, -20, 0, 0]]);
  assert.ok(excess(b, kink, measure(kink, c), c) > 0);
  // a tank that turns on the spot within the last sample
  const tank = (px, py) => draw([[20, 20, 0, 0, 20, 0], [60, 20, px, py, 0, 0]], { holonomic: false });
  assert.ok(excess(baseline(tank(-20, 0), c), tank(0.05, 1), measure(tank(0.05, 1), c), c) > 0);
  // a small turn in the first tenth of an inch
  const early = (t) => ({ ...plain, ...faces(0, 9), rotationTargets: [{ t, rotationDeg: 5 }] });
  assert.ok(excess(baseline(early(0.3), c), early(0.002), measure(early(0.002), c), c) > 0);
  // the drawn path breaks nothing
  assert.equal(excess(b, wide, b.m, c), 0);
});

test('a thin area that a robot corner crosses between two collision samples is seen', () => {
  const fast = { ...project, allianceFlip: 'none', defaultConstraints: { ...project.defaultConstraints, maxVelIn: 66, maxAccIn: 400 }, keepOut: [box(70, 49.05, 0.2, 0.1, { marginIn: 0 })] };
  const c = makeChecker(fast, false);
  const p = draw([[20, 40, 0, 0, 30, 0], [120, 40, -30, 0, 0, 0]]);
  assert.ok(measure({ ...p, waypoints: p.waypoints.map((w) => ({ ...w, anchor: { ...w.anchor, y: 40.05 }, prevControl: w.prevControl && { ...w.prevControl, y: 40.05 }, nextControl: w.nextControl && { ...w.nextControl, y: 40.05 } })) }, c).contacts.size > 0);
  assert.equal(measure({ ...p, waypoints: p.waypoints.map((w) => ({ ...w, anchor: { ...w.anchor, y: 39 }, prevControl: w.prevControl && { ...w.prevControl, y: 39 }, nextControl: w.nextControl && { ...w.nextControl, y: 39 } })) }, c).contacts.size, 0);
  assert.ok(pointAtT(generateTrajectory(p, fast).sampling, 0.5).x > 20);
});

test('switches that are off leave their part alone, and all off says so', () => {
  const p = { ...DETOUR, rotationTargets: [{ t: 0.4, rotationDeg: 60 }] };
  const only = (k) => run(p, project, 1000, { options: { curves: false, waypoints: false, turnTiming: false, heldStretches: false, ...(k ? { [k]: true } : {}) } });
  const curves = faster(only('curves'), p);
  assert.deepEqual([curves.waypoints.map((w) => w.anchor), curves.rotationTargets], [p.waypoints.map((w) => w.anchor), p.rotationTargets]);
  const moved = faster(only('waypoints'), p);
  const arm = (w) => [w.nextControl.x - w.anchor.x, w.nextControl.y - w.anchor.y].map((v) => v.toFixed(2));
  assert.deepEqual(arm(moved.waypoints[1]), arm(p.waypoints[1]));
  assert.deepEqual([moved.waypoints[0], moved.waypoints[2], moved.rotationTargets], [p.waypoints[0], p.waypoints[2], p.rotationTargets]);
  const none = only(null);
  assert.equal(none.status, 'none');
  assert.match(none.message, /may change/);
});