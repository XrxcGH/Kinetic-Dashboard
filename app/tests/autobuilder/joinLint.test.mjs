// Path smoothing (R23; K12-07, trimmed): the join lint, the one-handle "Smooth join" fix, the curvature strip's data,
// and the UI mounts (Issues panel rows and action, the Timeline strip).  Generic made-up paths only.
// Run: npm test   (node --test; the .ts modules run with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { defaultProject, newPath } from '../../src/autobuilder/model.ts';
import { bezierDeriv, bezierDeriv2, generateTrajectory, segmentControls, splitBezier } from '../../src/autobuilder/math/trajectory.ts';
import {
  JOIN_JUMP_FRACTION, curvatureAt, curvatureLine, joinGeometry, joinIssueText, lintJoins, sidewaysLimitAt, smoothJoinFix,
} from '../../src/autobuilder/math/joinLint.ts';
import { smoothJoin } from '../../src/autobuilder/pathEdit.ts';

const SRC = new URL('../../src/', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, SRC), 'utf8');

const project = defaultProject();

/** A path that drives through waypoint 2 (index 1) without a tangent break; `first` sets how the curve comes in. */
function pathWith(first, patch = {}) {
  return {
    ...newPath('Smooth', project),
    waypoints: [
      first,
      { anchor: { x: 50, y: 5 }, prevControl: { x: 35, y: 3.5 }, nextControl: { x: 60, y: 6 } },
      { anchor: { x: 70, y: 30 }, prevControl: { x: 70, y: 20 }, nextControl: null },
    ],
    ...patch,
  };
}
/** Left turn in, a tighter left turn out (one handle length can match them). */
const sameSide = () => pathWith({ anchor: { x: 0, y: 12 }, prevControl: null, nextControl: { x: 20, y: 10 } });
/** Right turn in, left turn out (no handle length can match them). */
const flips = () => pathWith({ anchor: { x: 0, y: -8 }, prevControl: null, nextControl: { x: 20, y: -8 } });

/** Signed curvature of a cubic segment at u (the trajectory's formula). */
function curvature(c, u) {
  const d1 = bezierDeriv(c, u);
  const d2 = bezierDeriv2(c, u);
  const m = Math.hypot(d1.x, d1.y);
  return (d1.x * d2.y - d1.y * d2.x) / (m * m * m);
}

test('joinGeometry: both curvatures match the Bezier curvature at the end and start of the segments', () => {
  for (const p of [sameSide(), flips()]) {
    const g = joinGeometry(p, 1);
    assert.ok(g);
    assert.ok(Math.abs(g.curvIn - curvature(segmentControls(p, 0), 1)) < 1e-9);
    assert.ok(Math.abs(g.curvOut - curvature(segmentControls(p, 1), 0)) < 1e-9);
    assert.ok(g.turnDeg < 1e-6);
  }
  // the ends and a waypoint with a missing handle have no join
  assert.equal(joinGeometry(sameSide(), 0), null);
  assert.equal(joinGeometry(sameSide(), 2), null);
  const p = sameSide();
  p.waypoints[1] = { ...p.waypoints[1], prevControl: null };
  assert.equal(joinGeometry(p, 1), null);
});

test('lint: a smooth join whose sideways acceleration jumps is listed, with its speed, jump, limit, and fix', () => {
  const p = sameSide();
  const tr = generateTrajectory(p, project);
  const rows = lintJoins(tr, project);
  assert.equal(rows.length, 1);
  const [r] = rows;
  assert.equal(r.waypoint, 1);
  const st = tr.states[tr.sampling.waypointSample[1]];
  assert.equal(r.speedIn, st.velIn);
  assert.equal(r.timeS, st.timeS);
  assert.ok(Math.abs(r.jumpIn - st.velIn * st.velIn * Math.abs(r.curvIn - r.curvOut)) < 1e-9);
  assert.equal(r.limitIn, project.defaultConstraints.maxCentripetalIn ?? project.defaultConstraints.maxAccIn);
  assert.ok(r.jumpIn >= JOIN_JUMP_FRACTION * r.limitIn);
  assert.deepEqual(Object.keys(r.fix ?? {}).sort(), ['handle', 'lengthIn']);
  assert.equal(joinIssueText(r), `The curve changes suddenly at waypoint 2, so sideways acceleration jumps by ${Math.round(r.jumpIn)} in/s²`);
});

test('Smooth join: one handle length changes, its direction stays, the curvatures match, and the lint clears', () => {
  const p = sameSide();
  const fix = smoothJoinFix(p, 1);
  assert.ok(fix);
  const q = smoothJoin(p, 1);
  assert.notEqual(q, p);
  const [w0, w1] = [p.waypoints[1], q.waypoints[1]];
  assert.deepEqual(w1.anchor, w0.anchor);
  const other = fix.handle === 'prev' ? 'nextControl' : 'prevControl';
  const mine = fix.handle === 'prev' ? 'prevControl' : 'nextControl';
  assert.deepEqual(w1[other], w0[other], 'the other handle is untouched');
  assert.notDeepEqual(w1[mine], w0[mine]);
  // rounded to 3 decimals (editor rule)
  for (const v of [w1[mine].x, w1[mine].y]) assert.equal(v, Math.round(v * 1000) / 1000);
  // every other waypoint is the same object
  assert.equal(q.waypoints[0], p.waypoints[0]);
  assert.equal(q.waypoints[2], p.waypoints[2]);
  const g = joinGeometry(q, 1);
  assert.ok(g.turnDeg < 0.01, 'still smooth (G1)');
  assert.ok(Math.abs(g.curvIn - g.curvOut) <= 1e-3 * Math.abs(g.curvOut), 'curvature matches (G2)');
  assert.deepEqual(lintJoins(generateTrajectory(q, project), project), []);
});

test('Smooth join: no change when no handle length can fix the join, at a corner, or on a locked waypoint', () => {
  // the curve bends the other way on one side: listed, but with no fix
  const f = flips();
  const rows = lintJoins(generateTrajectory(f, project), project);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].fix, null);
  assert.equal(smoothJoin(f, 1), f);
  // a corner: the robot stops there, so it is never listed
  const c = sameSide();
  c.waypoints[1] = { ...c.waypoints[1], nextControl: { x: 55, y: 15 } };
  assert.ok(joinGeometry(c, 1).turnDeg > 2);
  assert.deepEqual(lintJoins(generateTrajectory(c, project), project), []);
  assert.equal(smoothJoinFix(c, 1), null);
  // locked
  const l = sameSide();
  l.waypoints[1] = { ...l.waypoints[1], locked: true };
  assert.equal(smoothJoinFix(l, 1), null);
  assert.equal(smoothJoin(l, 1), l);
  assert.equal(lintJoins(generateTrajectory(l, project), project)[0].fix, null);
  // the ends have no join
  const e = sameSide();
  assert.equal(smoothJoin(e, 0), e);
  assert.equal(smoothJoin(e, 2), e);
});

/** Made-up paths over a range of shapes: every interior waypoint is smooth (G1), with random handle lengths. */
function randomPaths(count) {
  let seed = 7;
  const rnd = (lo, hi) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return lo + ((hi - lo) * seed) / 2147483648;
  };
  return Array.from({ length: count }, () => {
    const n = 3 + Math.floor(rnd(0, 3));
    const waypoints = Array.from({ length: n }, (_, i) => {
      const anchor = { x: 12 + i * 24 + rnd(-6, 6), y: 70 + rnd(-40, 40) };
      const h = rnd(-1.2, 1.2);
      const at = (d) => ({ x: anchor.x + Math.cos(h) * d, y: anchor.y + Math.sin(h) * d });
      return { anchor, prevControl: i === 0 ? null : at(-rnd(3, 16)), nextControl: i === n - 1 ? null : at(rnd(3, 16)) };
    });
    return { ...newPath('Random', project), waypoints };
  });
}

test('Smooth join never moves an anchor, an end pose, or a locked waypoint, on a range of paths', () => {
  let changed = 0;
  for (const p of randomPaths(200)) {
    const before = structuredClone(p);
    const lockedAt = 1;
    const locked = { ...p, waypoints: p.waypoints.map((w, i) => (i === lockedAt ? { ...w, locked: true } : w)) };
    for (const start of [p, locked]) {
      let q = start;
      for (let j = 0; j < q.waypoints.length; j++) q = smoothJoin(q, j);
      if (q !== start) changed++;
      assert.deepEqual(q.waypoints.map((w) => w.anchor), start.waypoints.map((w) => w.anchor));
      const last = start.waypoints.length - 1;
      assert.equal(q.waypoints[0], start.waypoints[0], 'the first waypoint and its handle stay, so the start heading stays');
      assert.equal(q.waypoints[last], start.waypoints[last], 'the last waypoint and its handle stay, so the end heading stays');
      assert.equal(q.idealStartingState, start.idealStartingState);
      assert.equal(q.goalEndState, start.goalEndState);
      if (start === locked) assert.equal(q.waypoints[lockedAt], start.waypoints[lockedAt]);
    }
    assert.deepEqual(p, before, 'the input is not mutated');
  }
  assert.ok(changed > 50, `only ${changed} paths had a join to smooth`);
});

test('Smooth join leaves straight and already smooth paths unchanged (the same object, so no undo step)', () => {
  const wp = (x, y, prev, next) => ({ anchor: { x, y }, prevControl: prev && { x: prev[0], y: prev[1] }, nextControl: next && { x: next[0], y: next[1] } });
  const make = (...waypoints) => ({ ...newPath('Same', project), waypoints });
  // straight, with uneven handles; and diagonal, with the editor's 3-decimal rounding
  const straight = make(wp(10, 20, null, [20, 20]), wp(50, 20, [30, 20], [55, 20]), wp(100, 20, [70, 20], null));
  const diagonal = make(wp(0, 0, null, [7.071, 7.072]), wp(33.333, 33.334, [25.001, 25], [41.667, 41.667]), wp(80, 80.001, [70, 70], null));
  // one cubic split in two: the same curve on both sides of the join
  const [l, r] = splitBezier([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 60, y: 20 }, { x: 60, y: 50 }], 0.4);
  const split = {
    ...newPath('Same', project),
    waypoints: [
      { anchor: l[0], prevControl: null, nextControl: l[1] },
      { anchor: l[3], prevControl: l[2], nextControl: r[1] },
      { anchor: r[3], prevControl: r[2], nextControl: null },
    ],
  };
  for (const p of [straight, diagonal, split]) {
    assert.deepEqual(lintJoins(generateTrajectory(p, project), project), []);
    assert.equal(smoothJoin(p, 1), p);
  }
  // smoothing twice changes nothing the second time
  let smoothed = 0;
  for (const p of [sameSide(), ...randomPaths(200)]) {
    const q = smoothJoin(p, 1);
    if (q !== p) smoothed++;
    if (q !== p) assert.equal(smoothJoin(q, 1), q);
  }
  assert.ok(smoothed > 20);
});

test('Smooth join is one undo step in the editor store, and redo brings it back', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kinetic-smooth-'));
  try {
    const outfile = path.join(dir, 'store.mjs');
    await build({
      entryPoints: [fileURLToPath(new URL('autobuilder/store.ts', SRC))],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'node',
      logLevel: 'silent',
      alias: { '@shared': fileURLToPath(new URL('../../shared', import.meta.url)) },
    });
    const { useAutoBuilder } = await import(pathToFileURL(outfile).href);
    const s = () => useAutoBuilder.getState();
    const p = sameSide();
    const key = s().createPath('Smooth', null, p);
    const entry = () => s().files[key];
    const steps = entry().history.past.length;
    const before = entry().doc;
    s().editPath('Smooth', (d) => smoothJoin(d, 1));
    const after = entry().doc;
    assert.notDeepEqual(after, before);
    assert.equal(entry().history.past.length, steps + 1);
    // already smooth now: no new undo step
    s().editPath('Smooth', (d) => smoothJoin(d, 1));
    assert.equal(entry().history.past.length, steps + 1);
    s().undo(key);
    assert.deepEqual(entry().doc, before);
    s().redo(key);
    assert.deepEqual(entry().doc, after);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('lint: a slow join is not listed (the jump is too small to feel)', () => {
  const slow = { ...project.defaultConstraints, maxVelIn: 5 };
  const p = { ...sameSide(), useDefaultConstraints: false, globalConstraints: slow };
  assert.deepEqual(lintJoins(generateTrajectory(p, project), project), []);
});

test('sideways limit: the constraint zone at t wins, unlimited reads as the unlimited cap', () => {
  const zone = { name: 'Slow', minT: 0.5, maxT: 1.5, constraints: { ...project.defaultConstraints, maxCentripetalIn: 12 } };
  const p = { ...sameSide(), constraintZones: [zone] };
  assert.equal(sidewaysLimitAt(p, project, 1), 12);
  assert.equal(sidewaysLimitAt(p, project, 0.2), project.defaultConstraints.maxAccIn);
});

test('curvature strip data: one point per state, the peak, the tightest radius, the limit, and the summary', () => {
  const p = sameSide();
  const tr = generateTrajectory(p, project);
  const joins = lintJoins(tr, project);
  const line = curvatureLine(tr, project, joins);
  assert.equal(line.points.length, tr.states.length);
  assert.equal(line.totalS, tr.totalTimeS);
  for (const [i, pt] of line.points.entries()) {
    const s = tr.states[i];
    assert.equal(pt.lateralIn, s.velIn * s.velIn * Math.abs(s.curvature));
  }
  assert.equal(line.limitIn, project.defaultConstraints.maxAccIn);
  assert.equal(line.unlimited, false);
  assert.ok(line.peakLateralIn <= line.limitIn + 1e-6, 'the trajectory keeps within the sideways limit');
  assert.ok(line.yMax >= line.limitIn);
  assert.ok(line.minRadiusIn > 0);
  assert.match(line.summary, /^Sideways acceleration peaks at \d+ in\/s² at \d+\.\d\d s, within the \d+ in\/s² limit\. The tightest turn has a \d+ in radius\. The curve changes suddenly at waypoint 2\.$/);
  assert.equal(curvatureAt(line, 0), line.points[0]);
  assert.equal(curvatureAt(line, 1e9), line.points[line.points.length - 1]);
  // a straight path, unlimited constraints: no radius, no limit line
  const straight = { ...newPath('Line', project), useDefaultConstraints: false, globalConstraints: { ...project.defaultConstraints, unlimited: true } };
  const s = curvatureLine(generateTrajectory(straight, project), project);
  assert.equal(s.minRadiusIn, null);
  assert.equal(s.unlimited, true);
  assert.equal(s.limitIn, null);
  assert.match(s.summary, /The path is straight\.$/);
});

test('UI: the Issues panel lists join rows with a Smooth join button; the Timeline mounts the strip for paths', () => {
  const ip = read('autobuilder/panels/IssuesPanel.tsx');
  assert.match(ip, /pathJoinIssues\(path, project\)/);
  assert.match(ip, /editPath\(name, \(p\) => smoothJoin\(p, waypoint\)/);
  assert.match(ip, />\s*Smooth join\s*</);
  assert.match(ip, /aria-label=\{`Smooth join at waypoint \$\{r\.action\.waypoint \+ 1\}`\}/);
  // the fix is a separate button next to the row (never a button inside a button)
  assert.ok(ip.indexOf('className="btn small ab-issue-act"') > ip.indexOf('</button>'));
  const tl = read('autobuilder/Timeline.tsx');
  assert.match(tl, /sched\?\.kind === 'path' && activeFile\?\.kind === 'path' && total > 0 && <CurvatureStrip /);
  const cs = read('autobuilder/CurvatureStrip.tsx');
  assert.match(cs, /role="img" aria-label=\{line\.summary\}/);
  assert.match(cs, /Sudden change at waypoint/);
});
