// The optimizer panel (src/autobuilder/optimize/ui): one undo step for all files (store.ts applyBatch), the state from
// Start to Use this route, results thrown away when a file changes, what it remembers, and what it says about poses.
// Run: npm test
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle } from '../fix19/bundle.mjs';

const { mod, cleanup } = await bundle('optimize-panel', [
  `import { createElement } from 'react';`,
  `import { renderToStaticMarkup } from 'react-dom/server';`,
  `export * as ui from './src/autobuilder/optimize/ui/state.ts';`,
  `export * as memory from './src/autobuilder/optimize/ui/memory.ts';`,
  `export * as logic from './src/autobuilder/optimize/ui/panelLogic.ts';`,
  `export { useAutoBuilder } from './src/autobuilder/store.ts';`,
  `export { exampleFiles } from './src/autobuilder/optimize/ui/state.ts';`,
  `export { newPath, defaultProject } from './src/autobuilder/model.ts';`,
  `import { SlowerNote } from './src/autobuilder/optimize/ui/OptimizeButton.tsx';`,
  `import { Result } from './src/autobuilder/optimize/ui/OptimizePanel.tsx';`,
  `export const panel = (result) => renderToStaticMarkup(createElement(Result, { result, target: 'path:A' }));`,
  `export const slower = (path, timeS) => renderToStaticMarkup(createElement(SlowerNote, { path, timeS }));`,
].filter((l) => !/exampleFiles/.test(l)));
after(cleanup);
const { ui, memory, logic, useAutoBuilder, newPath } = mod;

const S = () => useAutoBuilder.getState();
const O = () => ui.useOptimizer.getState();
const doc = (key) => S().files[key].doc;
let clock = 1e6;
Date.now = () => clock;
const later = () => (clock += 1000);

const auto = (name, paths) => ({ version: 1, name, startingPose: null, command: { type: 'sequential', children: paths.map((path) => ({ type: 'path', path })) } });
const moved = (p, x) => ({ ...p, waypoints: p.waypoints.map((w, i) => (i ? w : { ...w, anchor: { ...w.anchor, x: w.anchor.x + x } })) });

/** The fake search: answers with `result` when the test says so. */
let search;
ui.optimizerDeps.start = (req, onProgress) => {
  search = { req, onProgress, canceled: false, finished: false };
  search.done = new Promise((r) => (search.answer = r));
  return { done: search.done, finishNow: () => (search.finished = true), cancel: () => (search.canceled = true) };
};
const answer = async (r) => {
  search.answer(r);
  await search.done;
  await Promise.resolve();
};
const faster = (names) => ({
  status: 'faster', message: '', project: null, autos: {}, poses: [], notes: [],
  paths: names.map((name) => ({ name, before: 3, after: 2.5, path: moved(doc(`path:${name}`), 5), what: ['1 curve'] })),
  autoTimes: [{ name: 'Main', before: 8, after: 7 }],
});

beforeEach(() => {
  ui.closeOptimizer();
  localStorage.clear();
  S().reset();
  const p = S().project;
  for (const n of ['A', 'B', 'C']) S().createPath(n, null, newPath(n, p));
  S().createAuto('Main', null, auto('Main', ['A', 'B']));
  later();
});

// ---------------------------------------------------------------------------------------------- one undo step

test('Undo and Redo in any file of a batch take all of them, also in the auto whose own content stayed', () => {
  const before = Object.fromEntries(['path:A', 'path:B', 'auto:Main'].map((k) => [k, doc(k)]));
  const next = { A: moved(before['path:A'], 5), B: moved(before['path:B'], 5) };
  const project = { ...S().project, linkedWaypoints: { Goal: { x: 1, y: 2, rotationDeg: 0 } } };
  const oldProject = S().project;
  S().applyBatch({ target: 'auto:Main', paths: next, autos: {}, project });
  assert.equal(doc('path:A'), next.A);
  assert.equal(S().project, project);
  for (const key of ['auto:Main', 'path:A', 'path:B', 'project']) {
    S().undo(key);
    for (const k of Object.keys(before)) assert.equal(doc(k), before[k], `${key} undoes ${k}`);
    assert.equal(S().project, oldProject);
    S().redo(key);
    assert.equal(doc('path:A'), next.A, `${key} redoes A`);
    assert.equal(doc('path:B'), next.B, `${key} redoes B`);
    assert.equal(S().project, project);
  }
});

const said = [];
ui.optimizerDeps.notify = (t) => said.push(t);

test('a file edited since holds the whole batch: Undo changes nothing and says what to undo first', () => {
  const [a, b] = [doc('path:A'), doc('path:B')];
  S().applyBatch({ target: 'auto:Main', paths: { A: moved(a, 5), B: moved(b, 5) }, autos: {}, project: null });
  const [a2, b2] = [doc('path:A'), doc('path:B')];
  S().editPath('B', (p) => moved(p, 1));
  const edited = doc('path:B');
  S().undo('path:A');
  assert.equal(doc('path:A'), a2, 'nothing instead of a part');
  assert.equal(doc('path:B'), edited);
  assert.match(said.at(-1), /^Undo changed nothing: “B” was edited since/);
  S().undo('path:B'); // the edit
  assert.equal(doc('path:B'), b2);
  assert.equal(doc('path:A'), a2);
  S().undo('path:A'); // the batch
  assert.equal(doc('path:B'), b);
  assert.equal(doc('path:A'), a);
  assert.match(said.at(-1), /^Undo changed “A” and “B” together/);
  S().editPath('B', (p) => moved(p, 1));
  S().redo('path:A');
  assert.equal(doc('path:A'), a);
  assert.match(said.at(-1), /^Redo changed nothing: “B” was edited since/);
});

test('a path renamed since still goes back with the others, in every order', () => {
  for (const first of ['path:A', 'path:Z', 'auto:Main']) {
    S().reset();
    for (const n of ['A', 'B']) S().createPath(n, null, newPath(n, S().project));
    S().createAuto('Main', null, auto('Main', ['A', 'B']));
    const [a, b] = [doc('path:A'), doc('path:B')];
    S().applyBatch({ target: 'auto:Main', paths: { A: moved(a, 5), B: moved(b, 5) }, autos: {}, project: null });
    S().renameFile('path:B', 'Z');
    S().undo(first);
    assert.equal(doc('path:A'), a);
    assert.deepEqual(doc('path:Z'), { ...b, name: 'Z' });
    S().redo(first);
    assert.equal(doc('path:Z').waypoints[0].anchor.x, b.waypoints[0].anchor.x + 5);
    assert.equal(doc('path:A').waypoints[0].anchor.x, a.waypoints[0].anchor.x + 5);
  }
});

test('Undo never brings the old name of a renamed path or auto back', () => {
  S().editAuto('Main', (x) => ({ ...x, folder: 'New' }));
  S().editPath('A', (p) => moved(p, 1));
  S().renameFile('path:A', 'Z');
  const names = () => doc('auto:Main').command.children.map((c) => c.path);
  assert.deepEqual(names(), ['Z', 'B']);
  S().undo('auto:Main');
  assert.equal(doc('auto:Main').folder, undefined, 'the rename is no step of its own');
  assert.deepEqual(names(), ['Z', 'B']);
  S().redo('auto:Main');
  assert.deepEqual(names(), ['Z', 'B']);
  S().undo('path:Z');
  assert.equal(doc('path:Z').name, 'Z');
  S().renameFile('auto:Main', 'Best');
  S().undo('auto:Best');
  assert.equal(doc('auto:Best').name, 'Best');
});

test('project settings changed since stay, and the linked waypoints go back and forth with the routes', () => {
  const at = (x) => ({ Goal: { x, y: 2 }, Park: { x: 9, y: 9 } });
  S().editProject((p) => ({ ...p, linkedWaypoints: at(1) }));
  const a = doc('path:A');
  S().applyBatch({ target: 'path:A', paths: { A: moved(a, 5) }, autos: {}, project: { ...S().project, linkedWaypoints: at(4) } });
  S().editProject((p) => ({ ...p, batteryScale: 0.5 }));
  S().editProject((p) => ({ ...p, batteryScale: 0.6 }));
  const now = () => [S().project.linkedWaypoints.Goal.x, S().project.batteryScale, doc('path:A') === a];
  S().undo('path:A');
  assert.deepEqual(now(), [1, 0.6, true]);
  S().redo('path:A');
  assert.deepEqual(now(), [4, 0.6, false]);
  S().undo('path:A');
  S().undo('project');
  assert.deepEqual(now(), [1, 0.5, true], 'no step of the project brings the new spot back alone');
  S().redo('path:A');
  S().undo('project');
  assert.equal(S().project.linkedWaypoints.Goal.x, 4);
  assert.notEqual(S().project.batteryScale, 0.5);
  S().undo('project');
  assert.deepEqual(now().slice(0, 1).concat(now()[2]), [1, true]);
});
test('an auto without changes of its own can still step past a split batch', () => {
  S().editAuto('Main', (x) => ({ ...x, folder: 'Old' }));
  const a = doc('path:A');
  S().applyBatch({ target: 'auto:Main', paths: { A: moved(a, 5) }, autos: {}, project: null });
  S().editPath('A', (p) => moved(p, 1));
  const edited = doc('path:A');
  S().undo('auto:Main');
  assert.equal(doc('path:A'), edited);
  assert.equal(doc('auto:Main').folder, 'Old');
  S().undo('auto:Main');
  assert.equal(doc('auto:Main').folder, undefined);
});

test('a batch without a change adds no step, and saving in between does not take a batch apart', () => {
  S().applyBatch({ target: 'path:A', paths: { A: doc('path:A') }, autos: {}, project: null });
  assert.equal(S().files['path:A'].history.past.length, 0);
  const [a, b] = [doc('path:A'), doc('path:B')];
  S().applyBatch({ target: 'path:A', paths: { A: moved(a, 5), B: moved(b, 5) }, autos: {}, project: null });
  S().markSaved('path:B', 'x');
  S().undo('path:A');
  assert.equal(doc('path:B'), b);
});

// ---------------------------------------------------------------------------------------------- the panel's state

test('Start to Use this route: nothing changes before the click, then one step, and the panel is closed', async () => {
  const a = doc('path:A');
  ui.openOptimizer('auto:Main');
  later();
  ui.startSearch([]);
  assert.equal(O().phase, 'running');
  assert.deepEqual(search.req.target, { kind: 'auto', name: 'Main' });
  assert.equal(search.req.budgetMs, 10000, '5 s for each of the two paths');
  search.onProgress({ fraction: 0.5, before: 6, best: 5 });
  assert.equal(O().progress.best, 5);
  const r = faster(['A', 'B']);
  await answer(r);
  assert.equal(O().phase, 'result');
  assert.equal(doc('path:A'), a);
  assert.equal(ui.shownState(S()).files['path:A'].doc, r.paths[0].path, 'the field shows the new route');
  ui.applyResult();
  assert.equal(O().phase, 'result', 'a click right after the buttons changed does not count');
  later();
  ui.applyResult();
  assert.equal(O().phase, 'closed');
  assert.equal(doc('path:A'), r.paths[0].path);
  assert.equal(ui.shownState(S()), S());
  S().undo('auto:Main');
  assert.equal(doc('path:A'), a);
});

test('a change of any file ends the search or the result with a message; saving does not', async () => {
  ui.openOptimizer('path:A');
  later();
  ui.startSearch([]);
  S().markSaved('path:A', 'x');
  S().setRobotSync('path:A', 'same');
  assert.equal(O().phase, 'running');
  S().editPath('C', (p) => moved(p, 1));
  assert.equal(O().phase, 'before');
  assert.equal(search.canceled, true);
  assert.match(O().notice, /changed during the search/);
  const late = search;
  late.answer(faster(['A']));
  await late.done;
  assert.equal(O().phase, 'before', 'a late answer is dropped');
  later();
  ui.startSearch([]);
  await answer(faster(['A']));
  assert.equal(O().phase, 'result');
  S().editProject((p) => ({ ...p, batteryScale: 0.5 }));
  assert.equal(O().phase, 'before');
  assert.match(O().notice, /discarded/);
});

test('closing the panel or opening another file keeps the result until a file changes', async () => {
  const find = async () => {
    ui.openOptimizer('path:A');
    later();
    ui.startSearch([]);
    const r = faster(['A']);
    await answer(r);
    later();
    return r;
  };
  const r = await find();
  ui.closeOptimizer();
  assert.match(said.at(-1), /not used.*Open Optimize on “A”/);
  ui.openOptimizer('path:A');
  assert.equal(O().phase, 'result');
  assert.equal(O().result, r);
  S().setActive('path:B');
  assert.equal(O().phase, 'closed');
  assert.match(said.at(-1), /not used.*Open Optimize on “A”/);
  ui.openOptimizer('path:B');
  assert.equal(O().phase, 'before', 'another file has its own');
  ui.closeOptimizer();
  ui.openOptimizer('path:A');
  assert.equal(O().phase, 'result');
  ui.closeOptimizer();
  S().editPath('C', (p) => moved(p, 1));
  ui.openOptimizer('path:A');
  assert.equal(O().phase, 'before', 'the files are not the same any more');
  ui.closeOptimizer();
  await find();
  ui.backToSettings();
  ui.closeOptimizer();
  ui.openOptimizer('path:A');
  assert.equal(O().phase, 'before', 'Discard is final');
});

test('the result says before the buttons how many things to check', () => {
  const html = (notes) => mod.panel({ ...faster(['A']), notes });
  // the seconds saved are the difference of the two times beside them
  const times = { ...faster(['A']).paths[0], before: 7.344, after: 5.137 };
  assert.match(mod.panel({ ...faster(['A']), paths: [times] }), /5\.14.*was 7\.34 s.*2\.20 s faster/);
  const foot = (h) => h.slice(h.indexOf('ab-opt-foot'));
  assert.match(foot(html(['One.', 'Two.'])), /2 things to check[\s\S]*Use this route/);
  assert.match(foot(html(['One.'])), /1 thing to check/);
  assert.doesNotMatch(html([]), /to check/);
});
test('a route that takes something from a command needs a yes of its own', async () => {
  const lost = ['“intake” in “Main” does not run any more: its group ends before it starts.'];
  const show = async () => {
    ui.openOptimizer('auto:Main');
    later();
    ui.startSearch([]);
    await answer({ ...faster(['A']), lost });
    later();
  };
  await show();
  const old = doc('path:A');
  const html = mod.panel(O().result);
  assert.ok(html.includes(lost[0]) && html.includes('Use the route anyway'), html);
  assert.match(html, /<button[^>]*aria-disabled="true"[^>]*>(?:(?!<\/button>).)*Use this route/);
  ui.applyResult();
  assert.equal(doc('path:A'), old, 'nothing before the yes');
  assert.equal(O().phase, 'result');
  ui.acceptLosses(true);
  ui.backToSettings();
  later();
  ui.startSearch([]);
  await answer({ ...faster(['A']), lost });
  later();
  ui.applyResult();
  assert.equal(doc('path:A'), old, 'the yes was for the other result');
  ui.acceptLosses(true);
  ui.applyResult();
  assert.notEqual(doc('path:A'), old);
});

test('Cancel goes back to the settings, also when the search then answers "Canceled"', async () => {
  ui.openOptimizer('path:A');
  later();
  ui.startSearch([]);
  later();
  ui.backToSettings();
  assert.equal(search.canceled, true);
  await answer({ status: 'none', message: 'Canceled', paths: [], project: null, autos: {}, autoTimes: [], poses: [], notes: [] });
  assert.equal(O().phase, 'before');
  assert.equal(O().result, null);
});

test('another open file, or a deleted one, closes the panel and ends the search', () => {
  ui.openOptimizer('path:A');
  later();
  ui.startSearch([]);
  S().setActive('path:B');
  assert.equal(O().phase, 'closed');
  assert.equal(search.canceled, true);
  ui.openOptimizer('path:B');
  S().removeFile('path:B');
  assert.equal(O().phase, 'closed');
});

test('only allowed poses of this file that can move go into the search', () => {
  ui.openOptimizer('path:A');
  ui.setPose('one', { on: true, radiusIn: 4 });
  ui.setPose('locked', { on: true });
  ui.setPose('other', { on: true });
  later();
  const g = (id, fixedReason = null) => ({ id, label: id, members: [], paths: [], autos: [], at: { x: 0, y: 0, rotationDeg: 0 }, fixedReason });
  ui.startSearch([g('one'), g('locked', 'Waypoint 1 is locked')]);
  assert.deepEqual(search.req.poses, [{ poseId: 'one', radiusIn: 4, heading: { kind: 'keep' } }]);
});

// ---------------------------------------------------------------------------------------------- what it remembers

test('settings are kept for each location, and damaged ones fall back to the defaults', () => {
  const at = (root) => ({ kind: 'project', root });
  const s = memory.defaultSettings();
  s.options.curves = false;
  s.options.extraRoomIn = 99;
  s.poses.p = { on: true, radiusIn: 99, heading: { kind: 'turn', maxDeg: 400 } };
  memory.saveSettings(at('/one'), s);
  const back = memory.loadMemory(at('/one')).settings;
  assert.equal(back.options.curves, false);
  assert.equal(back.options.extraRoomIn, 12);
  assert.deepEqual(back.poses.p, { on: true, radiusIn: 24, heading: { kind: 'turn', maxDeg: 180 } });
  assert.deepEqual(memory.loadMemory(at('/two')).settings, memory.defaultSettings());
  localStorage.setItem('kinetic.ab.optimize./one', '{"settings":{"options":{"curves":3},"poses":[1]},"done":7}');
  assert.deepEqual(memory.loadMemory(at('/one')), { settings: memory.defaultSettings(), done: {} });
  // saved before the extra room was there
  localStorage.setItem('kinetic.ab.optimize./one', '{"settings":{"options":{"curves":false,"waypoints":true,"turnTiming":true,"heldStretches":true},"poses":{}},"done":{}}');
  assert.deepEqual(memory.loadMemory(at('/one')).settings.options, { curves: false, waypoints: true, turnTiming: true, heldStretches: true, extraRoomIn: 2 });
});

test('the extra room is remembered and goes into the search', () => {
  ui.openOptimizer('path:A');
  ui.setOption('extraRoomIn', 3.5);
  ui.closeOptimizer();
  ui.openOptimizer('path:A');
  assert.equal(O().settings.options.extraRoomIn, 3.5);
  later();
  ui.startSearch([]);
  assert.equal(search.req.options.extraRoomIn, 3.5);
});

test('the path panel says how much slower a later edit made an optimized path, with the same limits only', () => {
  const loc = S().location;
  const project = S().project;
  const before = doc('path:A');
  const after = moved(before, 5);
  memory.rememberDone(loc, project, [{ before, after, timeS: 2 }]);
  const edited = moved(after, 3);
  const say = (p, t, pr = project) => memory.slowerThanOptimized(loc, p, pr, t);
  assert.equal(say(edited, 2.04), null);
  assert.ok(Math.abs(say(edited, 2.42) - 0.42) < 1e-9);
  assert.equal(say(before, 2.42), null, 'an Undo is not a slower edit');
  assert.equal(say(edited, 2.42, { ...project, batteryScale: 0.1 }), null);
  assert.equal(say({ ...edited, goalEndState: { ...edited.goalEndState, velocityIn: 5 } }, 2.42), null);
  assert.match(mod.slower(edited, 2.42), /0\.42 s<\/span> slower than optimized/);
  assert.equal(mod.slower(edited, 2.01), '');
});

// ---------------------------------------------------------------------------------------------- words and lists

test('why Optimize is off', () => {
  const p = doc('path:A');
  const paths = { A: p, B: doc('path:B') };
  const sampled = { ...p, source: { tool: 'choreo', file: 'a.traj', sampled: true } };
  const fine = () => null;
  assert.match(logic.optimizeBlock(null, fine), /Open a path or an auto/);
  assert.equal(logic.optimizeBlock({ kind: 'path', path: p }, fine), null);
  assert.match(logic.optimizeBlock({ kind: 'path', path: p }, () => 'too few waypoints'), /cannot be driven yet: too few waypoints/);
  assert.match(logic.optimizeBlock({ kind: 'path', path: sampled }, fine), /read-only/);
  assert.equal(logic.optimizeBlock({ kind: 'auto', auto: auto('M', ['A', 'B']), paths }, fine), null);
  assert.match(logic.optimizeBlock({ kind: 'auto', auto: auto('M', []), paths }, fine), /no path/);
  assert.match(logic.optimizeBlock({ kind: 'auto', auto: auto('M', ['A']), paths: { A: sampled } }, fine), /read-only/);
});

test('the poses of the file come in driving order, with what else changes', () => {
  const g = (id, members, autos = []) => ({ id, label: id, members, paths: [...new Set(members.map((m) => m.path))], autos, at: { x: 0, y: 0, rotationDeg: 0 }, fixedReason: null });
  const groups = [g('end', [{ path: 'B', end: 'end' }]), g('mid', [{ path: 'A', end: 'end' }, { path: 'B', end: 'start' }], ['Main', 'Two']), g('start', [{ path: 'A', end: 'start' }]), g('no', [{ path: 'C', end: 'end' }])];
  const target = { kind: 'auto', name: 'Main' };
  assert.deepEqual(logic.posesOf(groups, target, auto('Main', ['A', 'B'])).map((x) => x.id), ['start', 'mid', 'end']);
  assert.deepEqual(logic.posesOf(groups, { kind: 'path', name: 'B' }).map((x) => x.id), ['mid', 'end']);
  assert.equal(logic.alsoChanges(groups[1], target), 'Also changes paths A and B; auto Two.');
  assert.equal(logic.alsoChanges(groups[0], { kind: 'path', name: 'B' }), null);
});

test('the points to aim at come from the project: the target of a command, and point-towards zones in the project frame', () => {
  const S_ = S().project.fieldSizeIn;
  const project = { ...S().project, frame: 'ftc', namedCommands: { score: { scores: { achievement: 'x', target: 'nowhere' } } } };
  const path = { ...doc('path:A'), frame: 'pedro', pointTowardsZones: [{ name: 'Goal', minT: 0, maxT: 1, x: S_ / 2, y: S_ / 2 }] };
  const pts = logic.aimPoints(project, { A: path }, null);
  assert.equal(pts.length, 1, 'a target that no season names is left out');
  assert.equal(pts[0].label, 'Point of Goal');
  assert.ok(Math.abs(pts[0].x) < 0.01 && Math.abs(pts[0].y) < 0.01);
});
