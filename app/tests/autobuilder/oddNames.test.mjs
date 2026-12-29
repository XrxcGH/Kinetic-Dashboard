// Names in the files that JavaScript objects already have ("__proto__", "constructor"): a step with one is a missing
// path, waypoint, or command, like any other, for the inspector, the optimizer, and the estimate.
// Run: npm test
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle } from '../fix19/bundle.mjs';

const { mod, cleanup } = await bundle('odd-names', [
  `export { defaultProject, newPath } from './src/autobuilder/model.ts';`,
  `export { parseDocText, parseProjectText } from './src/autobuilder/modelParse.ts';`,
  `export { serializeProject } from './src/autobuilder/modelSerialize.ts';`,
  `export { autoIssues, autoTimeline } from './src/autobuilder/derived.ts';`,
  `export { optimize } from './src/autobuilder/optimize/optimize.ts';`,
  `export { poseGroups } from './src/autobuilder/optimize/poses.ts';`,
  `export { optimizeBlock } from './src/autobuilder/optimize/ui/panelLogic.ts';`,
  `export { planForAuto } from './src/autobuilder/exportRoutes.ts';`,
  `export { pureTimelineFor } from './src/autobuilder/useAutoEstimate.ts';`,
  `export { setLinked } from './src/autobuilder/pathEdit.ts';`,
]);
after(cleanup);
const { defaultProject, newPath, parseDocText, parseProjectText, serializeProject, autoIssues, autoTimeline, optimize, poseGroups, optimizeBlock, planForAuto, pureTimelineFor, setLinked } = mod;

const project = defaultProject();
const P1 = newPath('P1', project);
const text = (name) =>
  `{"version":1,"startingPose":{"x":10,"y":10,"rotationDeg":0},"command":{"type":"sequential","children":[{"type":"path","path":"${name}"},{"type":"pathfind","waypoint":"${name}","rotationDeg":0},{"type":"named","name":"${name}"},{"type":"path","path":"P1"}]}}`;

for (const name of ['__proto__', 'constructor', 'hasOwnProperty', 'toString'])
  test(`a step named ${name}`, () => {
    const r = parseDocText('auto', text(name), 'Odd');
    assert.ok(r.ok);
    const auto = r.value;
    const paths = { P1 };
    const tl = autoTimeline(auto, paths, project);
    assert.deepEqual(tl.drives.map((d) => d.path), ['P1']);
    assert.ok(Number.isFinite(tl.totalS));
    assert.equal(pureTimelineFor(auto, paths, project)('red').drives.length, 1);
    assert.ok(autoIssues(auto, paths, project, null).commands.some((i) => i.message.includes(name)));
    assert.ok(poseGroups({ project, paths, autos: { Odd: auto }, options: { heldStretches: false } }).length);
    assert.equal(optimizeBlock({ kind: 'auto', auto, paths }, () => null), null);
    assert.ok(planForAuto(auto, paths, project, 'red'));
    assert.equal(setLinked(P1, 0, name, project).waypoints[0].linkedName, name);
    const options = { curves: true, waypoints: true, turnTiming: true, heldStretches: false, extraRoomIn: 0 };
    for (const target of [{ kind: 'auto', name: 'Odd' }, { kind: 'path', name: 'P1' }])
      assert.notEqual(optimize({ project, paths, autos: { Odd: auto }, target, options, poses: [], budgetMs: 1e9 }, { maxEvals: 200 }).status, 'error');
  });

test('an auto and a path named constructor are ordinary files for the optimizer', () => {
  const p = { ...P1, name: 'constructor', waypoints: P1.waypoints.map((w, i) => (i ? w : { ...w, nextControl: { x: w.anchor.x, y: w.anchor.y + 40 } })) };
  const auto = { version: 1, name: 'constructor', startingPose: null, command: { type: 'sequential', children: [{ type: 'path', path: 'constructor' }] } };
  const r = optimize(
    { project, paths: { constructor: p }, autos: { constructor: auto }, target: { kind: 'auto', name: 'constructor' }, options: { curves: true, waypoints: true, turnTiming: true, heldStretches: false, extraRoomIn: 0 }, poses: [], budgetMs: 1e9 },
    { maxEvals: 3000 },
  );
  assert.equal(r.status, 'faster', r.message);
  assert.deepEqual(r.autoTimes.map((a) => a.name), ['constructor']);
});

test('a linked waypoint named __proto__ stays in the project file', () => {
  const file = serializeProject(project).replace(/"linkedWaypoints": \{\}/, '"linkedWaypoints": { "__proto__": { "x": 1, "y": 2 } }');
  const r = parseProjectText(file);
  assert.ok(r.ok);
  assert.deepEqual(Object.keys(r.value.linkedWaypoints), ['__proto__']);
  assert.match(serializeProject(r.value), /"__proto__"/);
});