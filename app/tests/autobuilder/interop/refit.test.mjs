// Least-squares Bezier fitting (refit.ts): the fit stays within the stated tolerance on a synthetic S-curve
// (measured here against the fitted curve, independently of the fit's own report), the reported largest deviation is
// the real one, interior anchors keep collinear controls (no corner stops), real corners become anchors, and refitPath
// turns a many-waypoint path into an editable one with its targets, markers, and zones kept in place.
// Run: npm test (node --test; the .ts modules run with type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject } from '../../../src/autobuilder/model.ts';
import { normalizePath } from '../../../src/autobuilder/modelParse.ts';
import { bezierPoint, generateTrajectory, pointAtT, samplePath } from '../../../src/autobuilder/math/trajectory.ts';
import {
  CORNER_TOL_DEG, angleBetweenDeg, closestOnCubic, cornerIndices, fitCurve, fitSegment, refitPath, sampleTangents, waypointsOf,
} from '../../../src/autobuilder/interop/refit.ts';

/** A synthetic S-curve in inches (one sine period across 96 in, 18 in tall), n samples with velocity-like tangents. */
function sCurve(n = 121) {
  const pts = [];
  const vel = [];
  for (let k = 0; k < n; k++) {
    const s = k / (n - 1);
    pts.push({ x: 20 + 96 * s, y: 70 + 18 * Math.sin(2 * Math.PI * s) });
    vel.push({ x: 96, y: 36 * Math.PI * Math.cos(2 * Math.PI * s) });
  }
  return { pts, vel };
}

/** The distance from p to a chain of segments, measured on a dense polyline (independent of closestOnCubic). */
function distToChain(segments, p, steps = 400) {
  let best = Infinity;
  for (const c of segments) {
    let prev = bezierPoint(c, 0);
    for (let i = 1; i <= steps; i++) {
      const q = bezierPoint(c, i / steps);
      const dx = q.x - prev.x;
      const dy = q.y - prev.y;
      const L2 = dx * dx + dy * dy;
      const f = L2 > 0 ? Math.min(1, Math.max(0, ((p.x - prev.x) * dx + (p.y - prev.y) * dy) / L2)) : 0;
      best = Math.min(best, Math.hypot(prev.x + f * dx - p.x, prev.y + f * dy - p.y));
      prev = q;
    }
  }
  return best;
}

/** Largest angle between prevControl→anchor and anchor→nextControl over the interior waypoints. */
function worstKink(wps) {
  let worst = 0;
  for (let i = 1; i < wps.length - 1; i++) {
    const w = wps[i];
    const a = { x: w.anchor.x - w.prevControl.x, y: w.anchor.y - w.prevControl.y };
    const b = { x: w.nextControl.x - w.anchor.x, y: w.nextControl.y - w.anchor.y };
    worst = Math.max(worst, angleBetweenDeg(a, b));
  }
  return worst;
}

test('S-curve: the re-fit stays within the stated tolerance, and the reported deviation is the real one', () => {
  const { pts, vel } = sCurve();
  for (const tol of [1, 0.5, 0.1, 0.02]) {
    const fit = fitCurve(pts, { toleranceIn: tol, tangents: sampleTangents(pts, vel) });
    const measured = Math.max(...pts.map((p) => distToChain(fit.segments, p)));
    assert.ok(measured <= tol + 1e-3, `tolerance ${tol}: a sample is ${measured} in away`);
    assert.ok(Math.abs(measured - fit.maxDeviation) < 2e-3, `tolerance ${tol}: reported ${fit.maxDeviation}, measured ${measured}`);
    assert.ok(fit.maxDeviation <= tol, `tolerance ${tol}: reported ${fit.maxDeviation}`);
    assert.equal(fit.capped, false);
    assert.equal(fit.toleranceUsed, tol);
    assert.equal(fit.anchors[0], 0);
    assert.equal(fit.anchors.at(-1), pts.length - 1);
    assert.equal(fit.anchors.length, fit.segments.length + 1);
    assert.ok(worstKink(waypointsOf(fit.segments)) < 0.01, 'interior controls are collinear');
  }
  const loose = fitCurve(pts, { toleranceIn: 1, tangents: sampleTangents(pts, vel) });
  const tight = fitCurve(pts, { toleranceIn: 0.02, tangents: sampleTangents(pts, vel) });
  assert.ok(loose.segments.length < tight.segments.length, `${loose.segments.length} vs ${tight.segments.length} segments`);
  assert.ok(loose.segments.length <= 4, `an S-curve at 1 in needs few anchors (${loose.segments.length})`);
});

test('t is each sample\'s place on the curve, non-decreasing, from 0 to the segment count', () => {
  const { pts, vel } = sCurve();
  const fit = fitCurve(pts, { toleranceIn: 0.25, tangents: sampleTangents(pts, vel) });
  assert.equal(fit.t[0], 0);
  assert.equal(fit.t.at(-1), fit.segments.length);
  for (let k = 1; k < fit.t.length; k++) assert.ok(fit.t[k] >= fit.t[k - 1]);
  fit.anchors.forEach((a, i) => assert.equal(fit.t[a], i));
  pts.forEach((p, k) => {
    const s = Math.min(fit.segments.length - 1, Math.floor(fit.t[k]));
    const q = bezierPoint(fit.segments[s], fit.t[k] - s);
    assert.ok(Math.hypot(q.x - p.x, q.y - p.y) <= 0.25 + 1e-6, `sample ${k}`);
  });
});

test('greedy keeps anchors on the samples; maxSegments raises the tolerance until it fits', () => {
  const { pts, vel } = sCurve();
  const fit = fitCurve(pts, { toleranceIn: 0.05, method: 'greedy', tangents: sampleTangents(pts, vel) });
  fit.anchors.forEach((a, i) => assert.deepEqual(fit.segments[Math.min(i, fit.segments.length - 1)][i < fit.segments.length ? 0 : 3], pts[a]));
  assert.ok(fit.maxDeviation <= 0.05);
  assert.ok(Math.max(...pts.map((p) => distToChain(fit.segments, p))) <= 0.05 + 1e-3);
  const capped = fitCurve(pts, { toleranceIn: 0.001, method: 'greedy', maxSegments: 3, tangents: sampleTangents(pts, vel) });
  assert.ok(capped.segments.length <= 3);
  assert.ok(capped.toleranceUsed > 0.001);
  assert.ok(capped.maxDeviation <= capped.toleranceUsed);
  const split = fitCurve(pts, { toleranceIn: 0.001, maxSegments: 3, tangents: sampleTangents(pts, vel) });
  assert.equal(split.segments.length, 3);
  assert.equal(split.capped, true);
  assert.equal(split.toleranceUsed, 0.001);
});

test('a straight line is one segment; repeated points share a place; points that do not move are refused', () => {
  const pts = [0, 1, 2, 2, 2, 3, 4, 5].map((x) => ({ x: x * 10, y: 5 }));
  const fit = fitCurve(pts, { toleranceIn: 0.01 });
  assert.equal(fit.segments.length, 1);
  assert.ok(fit.maxDeviation < 1e-9);
  assert.equal(fit.t[2], fit.t[3]);
  assert.equal(fit.t[3], fit.t[4]);
  assert.throws(() => fitCurve([{ x: 1, y: 1 }, { x: 1, y: 1 }], { toleranceIn: 0.1 }), /do not move/);
  assert.throws(() => fitCurve([{ x: 1, y: 1 }], { toleranceIn: 0.1 }), /at least 2/);
});

test('tangents: velocity direction while moving; a stop that turns or reverses is a corner and an anchor', () => {
  // out along +x, stop at (40, 0), then up +y
  const pts = [];
  const vel = [];
  for (let k = 0; k <= 20; k++) {
    const s = k / 20;
    const e = s * s * (3 - 2 * s);
    pts.push({ x: 40 * e, y: 0 });
    vel.push({ x: 6 * s * (1 - s) * 40, y: 0 });
  }
  for (let k = 1; k <= 20; k++) {
    const s = k / 20;
    const e = s * s * (3 - 2 * s);
    pts.push({ x: 40, y: 30 * e });
    vel.push({ x: 0, y: 6 * s * (1 - s) * 30 });
  }
  const tg = sampleTangents(pts, vel);
  assert.deepEqual(tg.dirIn[5], { x: 1, y: 0 });
  assert.deepEqual(tg.dirIn[20], { x: 1, y: 0 }, 'the stop arrives along +x');
  assert.deepEqual(tg.dirOut[20], { x: 0, y: 1 }, 'and leaves along +y');
  assert.deepEqual(cornerIndices(tg), [20]);
  for (const method of ['split', 'greedy']) {
    const fit = fitCurve(pts, { toleranceIn: 0.05, method, tangents: tg });
    assert.ok(fit.anchors.includes(20), `${method}: the corner is an anchor`);
    assert.ok(fit.maxDeviation <= 0.05, `${method}: ${fit.maxDeviation}`);
  }
  // reversing at the stop: back along −x
  const rev = pts.slice(0, 21).concat(pts.slice(21).map((p) => ({ x: 40 - p.y, y: 0 })));
  const rvel = vel.slice(0, 21).concat(vel.slice(21).map((v) => ({ x: -v.y, y: 0 })));
  const rt = sampleTangents(rev, rvel);
  assert.ok(angleBetweenDeg(rt.dirIn[20], rt.dirOut[20]) > 179);
  assert.deepEqual(cornerIndices(rt), [20]);
  // no velocities: the central difference, no corners
  assert.deepEqual(cornerIndices(sampleTangents(pts)), []);
  assert.ok(CORNER_TOL_DEG === 2);
});

test('fitSegment and closestOnCubic', () => {
  // a quarter circle of radius 30: one cubic fits it to about 0.03 % of the radius
  const pts = Array.from({ length: 31 }, (_, k) => {
    const a = (k / 30) * (Math.PI / 2);
    return { x: 30 * Math.cos(a), y: 30 * Math.sin(a) };
  });
  const f = fitSegment(pts, 0, 30, { x: 0, y: 1 }, { x: -1, y: 0 });
  assert.ok(f.err < 0.02, `quarter circle error ${f.err}`);
  const c = f.seg;
  const p = bezierPoint(c, 0.37);
  const near = closestOnCubic(c, { x: p.x * 1.1, y: p.y * 1.1 });
  assert.ok(Math.abs(near.u - 0.37) < 0.02, `u ${near.u}`);
  assert.ok(Math.abs(near.dist - Math.hypot(p.x, p.y) * 0.1) < 0.05);
  assert.deepEqual(closestOnCubic(c, c[0]), { u: 0, dist: 0 });
  // two points: a straight segment with controls at thirds
  const two = fitSegment([{ x: 0, y: 0 }, { x: 9, y: 0 }], 0, 1, { x: 1, y: 0 }, { x: 1, y: 0 });
  assert.deepEqual(two.seg, [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 6, y: 0 }, { x: 9, y: 0 }]);
});

test('waypointsOf: first has no prevControl, last no nextControl, locked when asked, rounded', () => {
  const segs = [
    [{ x: 0, y: 0 }, { x: 1.123456, y: 0 }, { x: 2, y: 1 }, { x: 3, y: 1 }],
    [{ x: 3, y: 1 }, { x: 4, y: 1 }, { x: 5, y: 2 }, { x: 6, y: 2 }],
  ];
  const w = waypointsOf(segs, true, (n) => Math.round(n * 1000) / 1000);
  assert.equal(w.length, 3);
  assert.equal(w[0].prevControl, null);
  assert.equal(w[2].nextControl, null);
  assert.deepEqual(w[0].nextControl, { x: 1.123, y: 0 });
  assert.deepEqual(w[1], { anchor: { x: 3, y: 1 }, prevControl: { x: 2, y: 1 }, nextControl: { x: 4, y: 1 }, locked: true });
  assert.equal(waypointsOf(segs)[1].locked, undefined);
});

/** A many-waypoint, locked path along a circle arc (like a sampled import), with targets, a marker, and zones. */
function sampledArc() {
  const R = 40;
  const N = 24;
  const cx = 70;
  const cy = 30;
  const waypoints = [];
  for (let i = 0; i <= N; i++) {
    const a = -Math.PI / 2 + (i / N) * Math.PI;
    const p = { x: cx + R * Math.cos(a), y: cy + R + R * Math.sin(a) };
    const d = { x: -Math.sin(a), y: Math.cos(a) };
    const L = (R * Math.PI) / N / 3;
    waypoints.push({
      anchor: p,
      prevControl: i === 0 ? null : { x: p.x - d.x * L, y: p.y - d.y * L },
      nextControl: i === N ? null : { x: p.x + d.x * L, y: p.y + d.y * L },
      locked: true,
    });
  }
  waypoints[0].linkedName = 'Start';
  waypoints[5].linkedName = 'Inside';
  const path = {
    version: 1,
    name: 'Arc',
    frame: 'pedro',
    waypoints,
    rotationTargets: [{ t: 6.5, rotationDeg: 45 }, { t: 18, rotationDeg: 90 }],
    eventMarkers: [{ name: 'Grab', t: 12.25, endT: 15, command: null }],
    constraintZones: [{ name: 'Slow', minT: 3, maxT: 9, constraints: { maxVelIn: 20, maxAccIn: 20, maxDecIn: null, maxAngVelDeg: 180, maxAngAccDeg: 360, maxCentripetalIn: null, unlimited: false } }],
    pointTowardsZones: [{ name: 'Aim', minT: 20, maxT: 23, x: 70, y: 70, offsetDeg: 0 }],
    globalConstraints: { maxVelIn: 40, maxAccIn: 40, maxDecIn: null, maxAngVelDeg: 270, maxAngAccDeg: 540, maxCentripetalIn: null, unlimited: false },
    useDefaultConstraints: true,
    idealStartingState: { velocityIn: 0, rotationDeg: 0 },
    goalEndState: { velocityIn: 0, rotationDeg: 180 },
    reversed: false,
    source: { tool: 'choreo', file: 'Arc.traj', sampled: true },
  };
  return path;
}

test('refitPath: fewer, unlocked waypoints within the tolerance; targets, markers, and zones stay in place', () => {
  const path = sampledArc();
  const r = refitPath(path, 0.25);
  const k = r.kpath;
  assert.ok(k.waypoints.length < path.waypoints.length / 3, `${k.waypoints.length} waypoints`);
  assert.ok(k.waypoints.every((w) => w.locked === undefined));
  assert.ok(r.maxDeviationIn <= 0.25);
  assert.equal(r.capped, false);
  assert.deepEqual(k.source, { tool: 'choreo', file: 'Arc.traj', sampled: false });
  assert.equal(path.source.sampled, true, 'the input is not changed');
  assert.equal(k.waypoints[0].linkedName, 'Start');
  assert.deepEqual(r.droppedLinks, ['Inside']);
  const oldS = samplePath(path);
  const newS = samplePath(k);
  const same = (tOld, tNew, what) => {
    const a = pointAtT(oldS, tOld);
    const b = pointAtT(newS, tNew);
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 0.6, `${what}: (${a.x}, ${a.y}) vs (${b.x}, ${b.y})`);
  };
  path.rotationTargets.forEach((rt, i) => same(rt.t, k.rotationTargets[i].t, `rotation target ${i + 1}`));
  assert.equal(k.rotationTargets[0].rotationDeg, 45);
  same(12.25, k.eventMarkers[0].t, 'marker');
  same(15, k.eventMarkers[0].endT, 'marker end');
  same(3, k.constraintZones[0].minT, 'zone min');
  same(9, k.constraintZones[0].maxT, 'zone max');
  same(20, k.pointTowardsZones[0].minT, 'point zone min');
  assert.equal(k.eventMarkers[0].t <= k.eventMarkers[0].endT, true);
  // still a valid, followable path that does not stop at its waypoints
  const { source, ...rest } = k;
  const n = normalizePath(JSON.parse(JSON.stringify(rest)), 'Arc');
  assert.ok(n.ok);
  assert.deepEqual(n.value, rest);
  const traj = generateTrajectory(rest, defaultProject());
  for (const j of traj.sampling.waypointSample.slice(1, -1)) assert.ok(traj.states[j].velIn > 1, `stopped at sample ${j}`);
  assert.equal(source.sampled, false);
});

test('refitPath keeps a path with no source free of one, and caps the waypoints', () => {
  const { source, ...plain } = sampledArc();
  const r = refitPath(plain, 0.0001, 3);
  assert.equal('source' in r.kpath, false);
  assert.equal(r.kpath.waypoints.length, 3);
  assert.equal(r.capped, true);
  assert.ok(r.maxDeviationIn > 0.0001);
  assert.ok(source);
});
