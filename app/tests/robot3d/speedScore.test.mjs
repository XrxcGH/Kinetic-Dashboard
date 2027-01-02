// 3D Field: components driven by a speed topic (robot/history.ts speedSumAt, field/3d/components.ts componentInput) and
// the match score (field/3d/score.ts, pages/field3d/ScoreControl.tsx). Made-up topics only.
// Run through the lane memory guard (tests/robot3d/speedScore.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROBOT3D_FORMAT, parseRobot3d, robot3dToJson } from '../../shared/robot3d.ts';
import { componentInput, componentModelValue, componentTargetTopic, posedPoi, wrappedValue } from '../../src/field/3d/components.ts';
import { readScore } from '../../src/field/3d/score.ts';
import { clearHistory, endValues, getSeries, latestTime, pushSample, setRunning, speedSumAt } from '../../src/robot/history.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8').replace(/\r\n/g, '\n');
const near = (a, e, what) => assert.ok(Math.abs(a - e) < 1e-9, `${what}: ${a} is about ${e}`);
const at = (t, name = 'Wheel') => speedSumAt(getSeries(name), t);
const feed = (samples, name = 'Wheel') => samples.forEach(([t, v]) => pushSample(name, t, v));
const comp = (extra = {}) => ({ name: 'Wheel', parts: [], kind: 'rotate', pivotIn: [0, 0, 0], axis: [0, 0, 1], topic: 'Wheel', scale: 1, offset: 0, units: 'deg', speed: true, ...extra });
const never = () => assert.fail('a speed component reads the history, not the value');

test('constant and changing speeds add up over time; nothing before the first sample', () => {
  clearHistory();
  feed([[10, 90], [11, 90], [12, -30], [13, 0]]);
  assert.equal(at(9.9), undefined);
  near(at(10), 0, 'first sample');
  near(at(10.5), 45, 'between samples');
  near(at(12), 180, 'two seconds at 90');
  near(at(13), 150, 'then backward');
  near(at(20), 150, 'stopped');
});

test('the value at a time depends only on the samples up to it: a backward seek and a pause give the same value', () => {
  const samples = Array.from({ length: 500 }, (_, i) => [i * 0.02, Math.sin(i / 7) * 40]);
  clearHistory();
  const first = [];
  for (const [t, v] of samples) {
    pushSample('Wheel', t, v);
    first.push(at(t));
  }
  // later samples change nothing earlier, and asking again (a pause) gives the same number
  samples.forEach(([t], i) => assert.equal(at(t), first[i]));
  // a seek back replays the recording from its start into an empty history
  clearHistory();
  feed(samples.slice(0, 201));
  assert.equal(at(latestTime()), first[200]);
  assert.equal(at(latestTime()), first[200]);
});

test('a late sample is summed in its place', () => {
  clearHistory();
  feed([[0, 10], [2, 30], [1, 20], [3, 0]]);
  near(at(3), 60, 'out of order');
});

test('trimming old samples keeps the value', () => {
  clearHistory();
  for (let i = 0; i <= 31000; i++) pushSample('Wheel', i * 0.01, 2);
  assert.ok(getSeries('Wheel').t.length < 31000, 'trimmed');
  near(Math.round(at(latestTime()) * 1e6) / 1e6, 620, 'all of it');
});

test('a steady speed, sent once, holds; a lost link stops it at once', () => {
  clearHistory();
  feed([[0, 10]]);
  feed([[100, 1]], 'Other');
  near(at(latestTime()), 1000, 'held');
  clearHistory();
  feed([[0, 10], [1, 10]]);
  feed([[1.5, 1]], 'Other');
  endValues();
  feed([[3, 10]]);
  near(at(3), 15, 'not counted past the lost link');
  near(at(4), 25, 'counts again');
});

test('a speed counts only while an OpMode runs', () => {
  clearHistory();
  setRunning(false, 0);
  feed([[0, 10]]);
  near(at(5), 0, 'no OpMode');
  setRunning(true, 5);
  near(at(7), 20, 'running, same value');
  feed([[8, 20]]);
  setRunning(true, 8);
  setRunning(false, 6); // told late: nothing already summed changes
  near(at(8), 30, 'up to the end');
  // the last value of the run, sent just after its end, does not turn the part
  feed([[8.1, 50]]);
  near(at(60), 30, 'after the run');
  setRunning(true, 60);
  feed([[61, 0]]);
  near(at(70), 80, 'the next run');
  // the robot restarted its clock
  feed([[1, 5], [3, 0]]);
  near(at(3), 10, 'new clock');
});

test('values that are not finite are left out', () => {
  clearHistory();
  feed([[0, 10], [1, NaN], [2, Infinity], [3, 10]]);
  near(at(3), 30, 'the speed before them holds');
});

test('units, scale, sign, offset, and limits apply to the summed speed', () => {
  clearHistory();
  feed([[0, 2], [3, 0]]);
  assert.equal(componentInput(comp(), never), 6);
  assert.equal(componentInput(comp(), never, 1), 2);
  assert.equal(componentModelValue(comp({ scale: -10, offset: 5 }), 6).value, -55);
  assert.deepEqual(componentModelValue(comp({ max: 4 }), 6), { value: 4, atLimit: 'max' });
  assert.equal(componentInput(comp({ topic: '' }), never), undefined);
  assert.equal(componentInput(comp({ topic: 'Nothing' }), never), undefined);
  assert.equal(componentInput(comp({ speed: undefined }), () => 7), 7);
  // 90 deg/s and pi/2 rad/s move a point on the wheel the same way
  clearHistory();
  feed([[0, 90], [1, 0]]);
  feed([[0, Math.PI / 2], [1, 0]], 'Rad');
  const poi = { xIn: 1, yIn: 0, zIn: 0, yawDeg: 0, pitchDeg: 0, rollDeg: 0, component: 'Wheel' };
  for (const c of [comp(), comp({ topic: 'Rad', units: 'rad' })]) {
    const p = posedPoi(poi, [c], never);
    near(p.xIn, 0, 'x');
    near(p.yIn, 1, 'y');
  }
  near(posedPoi(poi, [comp()], never, 0).xIn, 1, 'at its start');
});

test('the panel reads a turning speed part within half a turn; no target ghost', () => {
  assert.equal(wrappedValue(comp(), 725), 5);
  assert.equal(wrappedValue(comp(), -190), 170);
  assert.equal(wrappedValue(comp({ max: 900 }), 725), 725);
  assert.equal(wrappedValue(comp({ kind: 'slide', units: 'in' }), 725), 725);
  assert.equal(wrappedValue(comp({ speed: undefined }), 725), 725);
  assert.equal(componentTargetTopic(comp({ targetTopic: 'Goal' })), '');
});

test('the speed key round-trips, and a file without it reads as before', () => {
  const file = (c) => ({ format: ROBOT3D_FORMAT, components: [c] });
  const on = parseRobot3d(file(comp()));
  assert.deepEqual(on.errors, []);
  assert.equal(parseRobot3d(robot3dToJson(on.value)).value.components[0].speed, true);
  for (const speed of [undefined, false]) assert.equal('speed' in parseRobot3d(file(comp({ speed }))).value.components[0], false);
  assert.equal(parseRobot3d(file(comp({ speed: 'yes' }))).errors.length, 1);
});

test('the score: two finite numbers, red then blue, else a dash for what is missing', () => {
  assert.deepEqual(readScore([12, 7]), [12, 7]);
  assert.deepEqual(readScore(Float64Array.of(0, -1)), [0, -1]);
  assert.deepEqual(readScore([null, 7]), [null, 7]);
  assert.deepEqual(readScore([NaN, Infinity]), [null, null]);
  assert.deepEqual(readScore(['3', 7]), [null, 7]);
  for (const v of [undefined, null, 5, 'x', [], [5], [1, 2, 3], {}]) assert.deepEqual(readScore(v), [null, null]);
});

test('the editor has the speed switch, and the page has the score with its words and no default topic', () => {
  const editor = read('src/pages/field3d/ComponentEditor.tsx');
  assert.match(editor, /checked=\{!!c\.speed\}/);
  assert.match(editor, /Degrees per second/);
  assert.match(read('src/pages/field3d/componentsView.ts'), /\['speed', 'parent', 'min', 'max'\]/);
  assert.match(read('src/pages/field3d/Field3dView.tsx'), /<ScoreControl \/>/);
  const score = read('src/pages/field3d/ScoreControl.tsx');
  assert.match(score, /readJSON<unknown>\(SCORE_KEY, ''\)/);
  assert.match(score, /writeJSON\(SCORE_KEY/);
  assert.match(score, /FIELD3D_TEXT\.scoreRed/);
  assert.match(score, /FIELD3D_TEXT\.scoreBlue/);
  assert.match(score, /addField3dAuditStates\('s25-score'/);
});
