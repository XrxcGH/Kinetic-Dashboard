// Cross-language check of the auto timeline and route plan (AUTO-DESIGN.md 2.16): the TypeScript buildTimeline +
// routePlanFor must reproduce the Java KineticAutoPlan snapshots expected/<auto>.timeline.json (default alliance) and
// expected/<auto>.blue.timeline.json (paths flipped for blue), written by robot/test/com/kinetic/auto/AutoFixtureGen.java.
// Numbers within |a − b| <= 1e-6 · max(1, |b|) (rotations in radians compared modulo 2π); kinds, labels, node paths,
// and list lengths must be equal.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAutoText, parsePathText, parseProjectText } from '../src/autobuilder/model.ts';
import { flipPath, flipsFor } from '../src/autobuilder/math/frames.ts';
import { generateTrajectory } from '../src/autobuilder/math/trajectory.ts';
import { buildTimeline, pathNamesOf, routePlanFor } from '../src/autobuilder/math/timeline.ts';

const here = dirname(fileURLToPath(import.meta.url));
const DIR = join(here, 'fixtures', 'auto');
const EXP = join(DIR, 'expected');
const AUTOS = ['demo'];
const TOL = 1e-6;

const readText = (f) => readFileSync(join(DIR, f), 'utf8');

function near(a, b, what) {
  assert.ok(Number.isFinite(a) && Math.abs(a - b) <= TOL * Math.max(1, Math.abs(b)), `${what}: TS ${a} vs Java ${b}`);
}
function nearRad(a, b, what) {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  assert.ok(Number.isFinite(a) && Math.abs(d) <= TOL * Math.max(1, Math.abs(b)), `${what}: TS ${a} vs Java ${b} (rad)`);
}

function parsed(r) {
  assert.ok(r.ok, r.ok ? '' : r.error);
  return r.value;
}

function timelineFor(name, alliance) {
  const project = parsed(parseProjectText(readText('project.json')));
  const auto = parsed(parseAutoText(readText(`${name}.kauto`), name));
  const flip = flipsFor(project, alliance);
  const trajs = {};
  for (const pn of pathNamesOf(auto)) {
    if (trajs[pn]) continue;
    const path = parsed(parsePathText(readText(`${pn}.kpath`), pn));
    trajs[pn] = generateTrajectory(flip ? flipPath(path, project) : path, project);
  }
  const tl = buildTimeline(auto, (n) => trajs[n] ?? null, project, alliance);
  return { tl, route: routePlanFor(tl, auto, project, alliance, 'pedro') };
}

function compareStep(i, a, b) {
  const w = `step ${i} (${b.kind})`;
  assert.equal(a.kind, b.kind, `${w} kind`);
  assert.equal(a.label, b.label, `${w} label`);
  assert.equal(a.note, b.note, `${w} note`);
  for (const k of ['t0', 't1', 'seconds']) {
    assert.equal(a[k] === undefined, b[k] === undefined, `${w} ${k} present`);
    if (b[k] !== undefined) near(a[k], b[k], `${w} ${k}`);
  }
  assert.equal(a.pose === undefined, b.pose === undefined, `${w} pose present`);
  if (b.pose) {
    near(a.pose[0], b.pose[0], `${w} pose x`);
    near(a.pose[1], b.pose[1], `${w} pose y`);
    nearRad(a.pose[2], b.pose[2], `${w} pose rotation`);
  }
  assert.equal(a.path === undefined, b.path === undefined, `${w} path present`);
  if (b.path) {
    assert.equal(a.path.length, b.path.length, `${w} path length`);
    b.path.forEach((v, j) => near(a.path[j], v, `${w} path[${j}]`));
  }
}

for (const name of AUTOS) {
  for (const [file, alliance] of [[`${name}.timeline.json`, 'red'], [`${name}.blue.timeline.json`, 'blue']]) {
    test(`timeline fixture: ${file}`, (t) => {
      if (!existsSync(join(EXP, file))) {
        t.skip('Java snapshot not generated yet');
        return;
      }
      const exp = JSON.parse(readFileSync(join(EXP, file), 'utf8'));
      assert.equal(exp.alliance, alliance);
      const { tl, route } = timelineFor(name, alliance);
      near(tl.totalS, exp.totalS, 'totalS');
      assert.equal(tl.items.length, exp.items.length, 'item count');
      tl.items.forEach((it, i) => {
        const e = exp.items[i];
        assert.deepEqual(it.node, e.node, `item ${i} node`);
        assert.equal(it.type, e.type, `item ${i} type`);
        assert.equal(it.label, e.label, `item ${i} label`);
        near(it.t0, e.t0, `item ${i} t0`);
        near(it.t1, e.t1, `item ${i} t1`);
      });
      const r = exp.route;
      assert.equal(route.name, r.name);
      assert.equal(route.id, r.id);
      assert.equal(route.frame, r.frame);
      assert.equal(route.alliance, r.alliance);
      near(route.robot.w, r.robot.w, 'robot w');
      near(route.robot.l, r.robot.l, 'robot l');
      near(route.totalSec, r.totalSec, 'totalSec');
      assert.deepEqual(route.steps.map((s) => s.kind), r.steps.map((s) => s.kind), 'step kinds');
      route.steps.forEach((s, i) => compareStep(i, s, r.steps[i]));
    });
  }
}
