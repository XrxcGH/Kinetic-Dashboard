// The path optimizer, what a real robot needs from a new route: the shape stays while a command of the auto runs beside the
// path, the extra room holds at each place, and routes with many waypoints get faster too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { examplePathsAndAutos, EXAMPLE_COMMANDS } from '../../src/autobuilder/examples.ts';
import { footprintPedro, polyPolyDist, shapeToPedro } from '../../src/autobuilder/math/collision.ts';
import { generateTrajectory } from '../../src/autobuilder/math/trajectory.ts';
import { defaultProject, newPath } from '../../src/autobuilder/model.ts';
import { clearanceNotes } from '../../src/autobuilder/optimize/clearance.ts';
import { baseline, excess, makeChecker, measure } from '../../src/autobuilder/optimize/check.ts';
import { optimize } from '../../src/autobuilder/optimize/optimize.ts';
import { poseGroups } from '../../src/autobuilder/optimize/poses.ts';
import { convexParts, overlapDepth } from '../../src/autobuilder/optimize/shapes.ts';

const project = { ...defaultProject(), allianceFlip: 'none', namedCommands: { intake: { previewSeconds: 0 }, spinUp: { previewSeconds: 0.5 }, shoot: { previewSeconds: 1 } } };
const ALL = { curves: true, waypoints: true, turnTiming: true, heldStretches: false, extraRoomIn: 0 };
/** pts: [x, y, prevX, prevY, nextX, nextY]; a handle is given from the anchor. */
const draw = (pts, name = 'Route') => ({
  ...newPath(name, project),
  waypoints: pts.map(([x, y, px, py, nx, ny], i) => ({ anchor: { x, y }, prevControl: i ? { x: x + px, y: y + py } : null, nextControl: i < pts.length - 1 ? { x: x + nx, y: y + ny } : null })),
});
const LEGS = draw([[20, 20, 0, 0, 0, 25], [50, 75, -20, 0, 20, 0], [85, 40, 0, 20, 0, -20], [118, 100, -5, -40, 0, 0]]);
const drive = { type: 'path', path: 'Route' };
const run = (name) => ({ type: 'named', name });
const wait = (seconds) => ({ type: 'wait', seconds });
const group = (type, ...children) => ({ type, children });
const auto = (...children) => ({ version: 1, name: 'Auto', startingPose: null, command: group('sequential', ...children) });
const request = (command, over = {}, options = {}) => ({
  project, paths: { Route: LEGS }, autos: { Auto: auto(command) }, target: { kind: 'path', name: 'Route' }, options: { ...ALL, ...options }, poses: [], budgetMs: 1e9, ...over,
});
/** How many segments from the start keep their exact shape. */
function keptSegments(r) {
  if (r.status !== 'faster') return LEGS.waypoints.length - 1;
  const w = r.paths[0].path.waypoints;
  let k = 0;
  while (k + 1 < w.length && ['anchor', 'nextControl'].every((c) => same(w[k][c], LEGS.waypoints[k][c])) && ['anchor', 'prevControl'].every((c) => same(w[k + 1][c], LEGS.waypoints[k + 1][c]))) k++;
  return k;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

test('a path keeps its shape while a command without a time can run beside it', () => {
  const beside = {
    deadline: group('deadline', drive, run('intake')),
    parallel: group('parallel', drive, run('intake')),
    race: group('race', run('intake'), drive),
    'nested groups': group('parallel', group('sequential', wait(0.1), group('race', drive, wait(9))), group('sequential', run('spinUp'), group('deadline', wait(1), run('intake')), run('intake'))),
    'a pathfind step before it': group('parallel', group('sequential', { type: 'pathfind', waypoint: 'There', rotationDeg: 0 }, drive), run('intake')),
  };
  for (const [what, command] of Object.entries(beside)) {
    const r = optimize(request(command), { maxEvals: 300 });
    assert.equal(r.status, 'none', what);
    assert.ok(r.notes.some((n) => /“Route” keeps its shape(?: while |, because ).*“intake”.* beside it in “Auto”\. “intake” has no preview time/.test(n)), `${what}: ${r.notes}`);
  }
  // before, after, or in another path's group: nothing runs beside it
  for (const command of [group('sequential', run('intake'), drive, run('intake')), group('parallel', drive, wait(1)), group('parallel', drive, group('sequential', wait(60), run('intake')))]) {
    const r = optimize(request(command), { maxEvals: 600 });
    assert.equal(r.status, 'faster');
    assert.deepEqual(r.notes.filter((n) => n.includes('intake')), []);
  }
});

test('commands and paths may have names that JavaScript objects have', () => {
  for (const name of ['__proto__', 'constructor']) {
    const path = { ...LEGS, name };
    const command = group('sequential', group('deadline', { type: 'path', path: name }, run(name)), group('parallel', { type: 'path', path: 'toString' }, run('valueOf')));
    const files = { paths: Object.fromEntries([[name, path]]), autos: Object.fromEntries([[name, auto(command)]]) };
    const go = (target, options) => optimize(request(command, { ...files, target }, options), { maxEvals: 300 });
    for (const kind of ['path', 'auto']) {
      const r = go({ kind, name });
      assert.equal(r.status, 'none', r.message);
      assert.ok(r.notes.some((n) => n.startsWith(`“${name}” keeps its shape while “${name}” runs beside it`)), r.notes.join('\n'));
      assert.equal(go({ kind, name }, { heldStretches: true }).status, 'faster');
    }
  }
});

test('a command with a time holds only the part of the path that it can run beside', () => {
  const T = generateTrajectory(LEGS, project);
  const spin = optimize(request(group('parallel', drive, run('spinUp'))), { maxEvals: 1500 });
  assert.equal(spin.status, 'faster', spin.message);
  assert.equal(keptSegments(spin), 1);
  assert.ok(spin.notes.some((n) => n === '“Route” keeps its shape up to waypoint 2 while “spinUp” runs beside it in “Auto”.'), spin.notes.join('\n'));
  // a later start holds up to a later end, also the way there: a faster one would move the place where the command runs
  const second = T.states[T.sampling.waypointSample[1]].timeS;
  const later = optimize(request(group('parallel', drive, group('sequential', wait(second), run('shoot')))), { maxEvals: 1500 });
  assert.ok(keptSegments(later) >= 2);
  // a race that ends early stops the command
  const cut = optimize(request(group('parallel', drive, group('race', wait(0.3), run('intake')))), { maxEvals: 1500 });
  assert.equal(keptSegments(cut), 1);
});

test('an auto that is not the target holds its path too, and so do its poses', () => {
  const files = request(group('deadline', drive, run('intake')));
  assert.match(poseGroups(files).find((g) => g.id === 'Route/end').fixedReason, /the command “intake” beside it in “Auto”/);
  assert.equal(poseGroups({ ...files, options: { heldStretches: true } }).find((g) => g.id === 'Route/end').fixedReason, null);
});

test('the person can let a path change beside a running command, and a note says how far', () => {
  const r = optimize(request(group('deadline', drive, run('intake')), {}, { heldStretches: true }), { maxEvals: 900 });
  assert.equal(r.status, 'faster');
  assert.ok(r.notes.some((n) => /^“intake” runs beside “Route” in “Auto”, and the route there moved by up to \d+\.\d in\./.test(n)), r.notes.join('\n'));
});

test('a command that a marker starts, without an end, holds nothing, and a note says how far the route moved while it can run', () => {
  const notesFor = (marker, over = {}) => {
    const path = { ...LEGS, eventMarkers: [marker] };
    const r = optimize(request(wait(1), { paths: { Route: path }, ...over }), { maxEvals: 1500 });
    assert.equal(r.status, 'faster', r.message);
    return r.notes.join('\n');
  };
  const moved = (notes) => Number(/while its command can run, the route moved by up to (\d+\.\d) in/.exec(notes)?.[1] ?? 0);
  // nobody knows how long the intake runs: up to the end of the path
  const all = notesFor({ name: 'intake', t: 0, command: null });
  assert.match(all, /^Marker “intake” on “Route”: .*\. To keep the route as drawn there, turn on Zoned for the marker\.$/m);
  assert.ok(moved(all) > 2, all);
  // with a time, only that far
  const short = notesFor({ name: 'spinUp', t: 0, command: null });
  assert.ok(moved(short) < moved(all), short);
  // its own steps: the names in them count, and a wait alone moves nothing
  assert.ok(moved(notesFor({ name: 'm', t: 0, command: group('sequential', wait(0.1), run('intake')) })) > 2);
  assert.equal(moved(notesFor({ name: 'm', t: 0, command: wait(5) })), 0);
  assert.equal(moved(notesFor({ name: 'intake', t: 3, command: null })), 0);
  // an end holds the route
  const zoned = { ...LEGS, eventMarkers: [{ name: 'intake', t: 0, endT: 3, command: null }] };
  assert.equal(optimize(request(wait(1), { paths: { Route: zoned } }), { maxEvals: 300 }).status, 'none');
});

test('in the example auto, the way to the pickup stays as drawn while the intake runs', () => {
  const p = { ...defaultProject(), namedCommands: EXAMPLE_COMMANDS };
  const { paths, autos } = examplePathsAndAutos(p);
  const r = optimize({ project: p, paths: Object.fromEntries(paths.map((x) => [x.name, x])), autos: Object.fromEntries(autos.map((a) => [a.name, a])), target: { kind: 'auto', name: 'Two cycle' }, options: ALL, poses: [], budgetMs: 1e9 }, { maxEvals: 2000 });
  assert.equal(r.status, 'faster');
  assert.ok(!r.paths.some((c) => c.name === 'To pickup'), r.paths.map((c) => c.name).join());
});

test('a route with 8 to 15 waypoints gets faster within the usual budget, also with an area in the way', () => {
  for (const [n, extra] of [[8, 0], [11, 1], [15, 2]]) {
    let seed = n;
    const jitter = () => ((seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5) * 5;
    const at = Array.from({ length: n }, (_, i) => {
      const u = i / (n - 1);
      const inner = i > 0 && i < n - 1;
      return [22 + 95 * u + (inner ? jitter() : 0), 40 + 55 * Math.sin(Math.PI * u) + (inner ? jitter() : 0)];
    });
    const path = draw(at.map(([x, y], i) => {
      const a = at[Math.max(0, i - 1)];
      const b = at[Math.min(n - 1, i + 1)];
      const h = [(b[0] - a[0]) / 6, (b[1] - a[1]) / 6];
      return [x, y, -h[0], -h[1], h[0], h[1]];
    }));
    const areas = { ...project, keepOut: [{ id: 'a', name: 'Area', shape: { type: 'rect', cx: 70, cy: 50, w: 20, h: 40, rotationDeg: 0 }, marginIn: 1, alliance: 'both', autoOnly: false, enabled: true }] };
    const r = optimize(request(drive, { project: areas, paths: { Route: path }, autos: {} }, { extraRoomIn: extra }), { maxEvals: 4000 });
    assert.equal(r.status, 'faster', `${n} waypoints: ${r.message}`);
    assert.ok(r.paths[0].after < 0.85 * r.paths[0].before, `${n} waypoints: ${r.paths[0].before} -> ${r.paths[0].after}`);
  }
});

// a long wall-like area: the drawn route goes along it closely at its left end, and with much room at its right end
const bar = (over = {}) => ({ id: 'bar', name: 'Bar', shape: { type: 'rect', cx: 70, cy: 50, w: 80, h: 10, rotationDeg: 0 }, marginIn: 1, alliance: 'both', autoOnly: false, enabled: true, ...over });
const half = project.robot.widthIn / 2 + project.robot.bumperIn;
/** Straight along y = 55 + margin + half + room, for a room at the left and one at the right end. */
const past = (left, right) => draw([[30, 56 + half + left, 0, 0, 15, 0], [70, 56 + half + left, -10, 0, 10, 0], [110, 56 + half + right, -15, 0, 0, 0]]);

test('extra room is compared place by place: close to an area at one end is no leave to be close at the other', () => {
  const near = { ...project, keepOut: [bar()] };
  const c = makeChecker(near, false, 2);
  const b = baseline(past(0.5, 12), c);
  const e = (p) => excess(b, p, measure(p, c), c);
  assert.equal(e(past(0.5, 12)), 0);
  assert.equal(e(past(0.6, 11)), 0);
  assert.ok(e(past(0.6, 0.6)) > 0, 'close at the right end too');
  assert.ok(e(past(6, 0.6)) > 0, 'close at the right end instead');
  assert.ok(e(past(0.3, 12)) > 0, 'closer at the left end');
});

test('a route that crosses a thin area gets no deeper into it, and a note says that it still touches it', () => {
  const thin = { ...project, keepOut: [bar({ name: 'Thin bar', shape: { type: 'rect', cx: 70, cy: 50, w: 80, h: 0.5, rotationDeg: 0 }, marginIn: 0 })] };
  const c = makeChecker(thin, false);
  const along = (y) => draw([[30, 80, 0, 0, 5, -20], [70, y, -20, 0, 20, 0], [110, 80, -5, -20, 0, 0]]);
  const b = baseline(along(56), c);
  const deeper = along(53);
  assert.ok(excess(b, deeper, measure(deeper, c), c) > 0);
  const notes = (was, now, p = thin) => clearanceNotes([{ name: 'Route', was, now }], p);
  assert.match(notes(along(56), along(54))[0], /still touches “Thin bar”: .* before \d\.\d in, and \d\.\d\d s longer\.$/);
  // what the route touches only at its start is no news, until it does so for longer
  const wall = { ...project, wallMarginIn: 1 };
  const leave = (dy) => draw([[half + 0.5, 60, 0, 0, 20, dy], [80, 100, -20, 0, 0, 0]]);
  assert.deepEqual(notes(leave(0), leave(0), wall), []);
  assert.match(notes(leave(0), leave(30), wall)[0], /still touches the wall: up to 0\.5 in deep with the margin, before 0\.5 in, and \d\.\d\d s longer\.$/);
  const [note, ...more] = notes(along(55), along(56));
  assert.deepEqual(more, []);
  assert.match(note, /^“Route” still touches “Thin bar”: up to \d\.\d in deep with the margin, before \d\.\d in\.$/);
});

test('a note says when the new route passes much closer than the drawn one, also above an inch', () => {
  const near = { ...project, keepOut: [bar()] };
  const note = (was, now) => clearanceNotes([{ name: 'Route', was: past(...was), now: past(...now) }], near);
  assert.match(note([10, 10], [2, 10])[0], /^“Route” now passes “Bar” with 2\.0 in to spare beyond the margin, before 10\.0 in\./);
  assert.deepEqual(note([10, 10], [6, 6]), []);
  assert.deepEqual(note([3, 10], [2, 10]), []);
  // close to it elsewhere already
  assert.equal(note([0.8, 12], [0.8, 1.5]).length, 1);
});

test('the depth of an overlap is the shortest way out, also for shapes that are not convex', () => {
  const rect = (x, y, w, h) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ${b}`);
  near(overlapDepth(rect(0, 0, 18, 18), rect(15, -30, 0.5, 80)), 3);
  near(overlapDepth(rect(0, 0, 18, 18).reverse(), rect(8.75, -30, 0.5, 80)), 9.25);
  assert.equal(overlapDepth(rect(0, 0, 10, 10), rect(11, 0, 5, 5)), 0);
  const L = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 30 }, { x: 0, y: 30 }];
  const area = (p) => Math.abs(p.reduce((s, a, i) => s + a.x * p[(i + 1) % p.length].y - a.y * p[(i + 1) % p.length].x, 0)) / 2;
  for (const poly of [L, [...L].reverse()]) {
    const parts = convexParts(poly);
    near(parts.reduce((s, p) => s + area(p), 0), 500);
    assert.ok(parts.every((p) => overlapDepth(rect(15, 15, 10, 10), p) === 0), 'the notch is free');
  }
  const f = footprintPedro(project.robot, 'pedro', project.fieldSizeIn, 70, 50, 0);
  assert.equal(polyPolyDist(f, shapeToPedro(bar().shape, 'pedro', project.fieldSizeIn).poly), 0);
});
