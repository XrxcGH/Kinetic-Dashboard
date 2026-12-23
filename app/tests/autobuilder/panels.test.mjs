// Auto Builder panels: number parsing and steppers, constraint presets and cap warnings, keep-out shape changes,
// mirrors, frame changes, and command-tree moves (keyboard and drag targets agree with pathEdit.moveCommand).
// Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  capWarnings, changeProjectFrame, changeShapeType, formatNumber, insertionPoint, keyboardMove, matchingPreset, mirrorKeepOut,
  nodeSpans, parseNumberText, patchRobot, pathAfterMove, removeKeepOut, robotWarnings, stepperRoom, STEPPER_ROOMS, stepValue,
  typedToRestore,
  updateKeepOut,
} from '../../src/autobuilder/panels/logic.ts';
import { nodeAtPath } from '../../src/autobuilder/commandTree.ts';
import { flipShape } from '../../src/autobuilder/canvas/geometry.ts';
import { constraintPreset, defaultProject, motorWheelSpeedIn, physicalLimits } from '../../src/autobuilder/model.ts';
import { moveCommand } from '../../src/autobuilder/pathEdit.ts';
import { keepOutsForProject } from '../../src/autobuilder/presets.ts';

test('number fields: parse, ranges, messages, formatting, steppers', () => {
  assert.deepEqual(parseNumberText(' 12.5 ', {}), { ok: true, value: 12.5 });
  assert.deepEqual(parseNumberText('1,5', {}), { ok: true, value: 1.5 });
  assert.equal(parseNumberText('1,000', {}).ok, false, 'may be 1 or 1000');
  assert.deepEqual(parseNumberText('2,5 in', {}, 'in'), { ok: true, value: 2.5 });
  assert.deepEqual(parseNumberText('', { optional: true }), { ok: true, value: null });
  assert.equal(parseNumberText('', {}).ok, false);
  assert.equal(parseNumberText('12abc', {}).ok, false);
  assert.equal(parseNumberText('-', {}).ok, false);
  assert.deepEqual(parseNumberText('0', { min: 0, minExclusive: true }), { ok: false, error: 'Enter a number greater than 0' });
  assert.deepEqual(parseNumberText('200', { min: -180, max: 180 }), { ok: false, error: 'Enter a number from -180 to 180' });
  assert.deepEqual(parseNumberText('2.5', { min: 1, integer: true }), { ok: false, error: 'Enter a whole number of at least 1' });
  assert.equal(formatNumber(-0.0001, 2), '0');
  assert.equal(formatNumber(66.8792, 1), '66.9');
  assert.equal(formatNumber(40, 2), '40');
  assert.equal(formatNumber(null), '');
  assert.equal(stepValue(40.3, 1, 1, {}), 41);
  assert.equal(stepValue(0.2, -1, 0.1, { min: 0 }), 0.1);
  assert.equal(stepValue(0, -1, 1, { min: 0 }), 0);
  assert.equal(stepValue(179, 1, 15, { min: -180, max: 180 }), 180);
  assert.equal(stepValue(1, -1, 1, { min: 0, minExclusive: true }), 0.1);
  assert.equal(stepValue(null, 1, 1, { min: 5 }), 6);
});

test('number fields: a refused entry takes back the prefix that typing committed', () => {
  assert.equal(typedToRestore({ from: 90, to: 50 }, 50, 2), 90, '500 in a box up to 180 left 50');
  assert.equal(typedToRestore({ from: null, to: 5 }, 5, 2), null, 'an optional box goes back to empty');
  assert.equal(typedToRestore({ from: 90, to: 50 }, 50.0000001, 2), 90, 'a frame conversion may add float noise');
  assert.equal(typedToRestore(null, 50, 2), undefined, 'nothing was committed');
  assert.equal(typedToRestore({ from: 90, to: 50 }, 90, 2), undefined, 'already undone');
  assert.equal(typedToRestore({ from: 90, to: 50 }, 12, 2), undefined, 'the box shows another path now');
});

test('number fields: the step buttons show only where the longest value, the unit, and both buttons fit', () => {
  // a waypoint's X ("-70.674" in the FTC frame): sign, three digits, three decimals, "in", and 50 px of buttons
  const xy = stepperRoom({ unit: 'in', decimals: 3 });
  assert.ok(xy !== null && xy >= 62 + 8 * 7.8 + 16, `X and Y need room for 8 characters (got ${xy})`);
  // a bounded field needs less: 0 to 99 with 2 decimals ("99.99") and "in/s"
  assert.equal(stepperRoom({ unit: 'in/s', decimals: 2, min: 0, max: 99 }), 128);
  // every answer is one of the rooms that panels.css has a container rule for, or null (never fits)
  for (const o of [{ decimals: 0 }, { unit: '°', decimals: 1, min: -180, max: 180 }, { unit: 'lb·in²', decimals: 5 }, { unit: 'a very long unit', decimals: 9 }]) {
    const r = stepperRoom(o);
    assert.ok(r === null || STEPPER_ROOMS.includes(r), JSON.stringify(o));
  }
  assert.equal(stepperRoom({ unit: 'a very long unit', decimals: 9 }), null);
  const css = readFileSync(new URL('../../src/autobuilder/panels/panels.css', import.meta.url), 'utf8');
  for (const r of STEPPER_ROOMS.slice(1)) assert.match(css, new RegExp(String.raw`@container \(width < ${r}px\) \{\s*\.ab-num-steps\.room-${r} \{\s*display: none;`));
  assert.match(css, /@container \(width < 120px\) \{\s*\.ab-num-steps \{\s*display: none;/);
  assert.match(css, /\.ab-num-steps\.room-none \{\s*display: none;/);
});

test('constraints: presets are recognized and caps warn above the wheel speed', () => {
  const project = defaultProject();
  const presets = { gentle: constraintPreset('gentle', project), normal: constraintPreset('normal', project), aggressive: constraintPreset('aggressive', project) };
  assert.equal(matchingPreset(presets.normal, presets), 'normal');
  assert.equal(matchingPreset({ ...presets.normal, maxAccIn: 61 }, presets), null);
  assert.equal(matchingPreset({ ...presets.gentle, maxDecIn: 20 }, presets), null);
  assert.equal(matchingPreset({ ...presets.gentle, unlimited: true }, presets), 'unlimited');
  const phys = physicalLimits(project);
  const w = capWarnings({ ...project.defaultConstraints, maxVelIn: 100, maxAngVelDeg: 9999 }, phys);
  assert.equal(w.velocity, 'Max velocity is limited to 66.9 in/s by the wheel speed');
  assert.match(w.angular, /^Max angular velocity is limited to \d+°\/s by the wheel speed$/);
  assert.deepEqual(capWarnings(project.defaultConstraints, phys), { velocity: null, angular: null });
  assert.deepEqual(capWarnings({ ...project.defaultConstraints, maxVelIn: 500, unlimited: true }, phys), { velocity: null, angular: null });
});

test('robot: the motor recomputes the wheel speed; geometry warnings', () => {
  const r = defaultProject().robot;
  const r2 = patchRobot(r, { wheelDiameterIn: 3.78 });
  assert.equal(r2.maxWheelSpeedIn, motorWheelSpeedIn(312, 1, 3.78));
  const r3 = patchRobot({ ...r, motor: null }, { wheelDiameterIn: 3.78, maxWheelSpeedIn: 50 });
  assert.equal(r3.maxWheelSpeedIn, 50);
  assert.deepEqual(robotWarnings(r), []);
  assert.deepEqual(robotWarnings({ ...r, trackWidthIn: 20, bumperIn: 1 }), ['The track width is wider than the frame', 'The robot is larger than the 18 in starting size']);
});

test('keep-outs: shape type changes keep the center and size', () => {
  const rect = { type: 'rect', cx: 10, cy: 20, w: 8, h: 4, rotationDeg: 0 };
  assert.deepEqual(changeShapeType(rect, 'circle'), { type: 'circle', cx: 10, cy: 20, r: 4 });
  const poly = changeShapeType(rect, 'polygon');
  assert.deepEqual(poly.points, [{ x: 14, y: 22 }, { x: 6, y: 22 }, { x: 6, y: 18 }, { x: 14, y: 18 }]);
  assert.deepEqual(changeShapeType(poly, 'rect'), rect);
  assert.equal(changeShapeType({ type: 'circle', cx: 0, cy: 0, r: 2 }, 'polygon').points.length, 8);
});

test('keep-outs: mirror follows the original; removing the original unlinks it', () => {
  let p = defaultProject();
  p = { ...p, keepOut: keepOutsForProject('biobuzz-2026', 'pedro', p.fieldSizeIn) };
  const half = p.keepOut.find((k) => k.id === 'preset-blue-half');
  const m = mirrorKeepOut(p, { ...half, alliance: 'red', shape: { type: 'rect', cx: 20, cy: 30, w: 10, h: 6, rotationDeg: 30 } });
  assert.equal(m.alliance, 'blue');
  assert.equal(m.mirrorOf, 'preset-blue-half');
  assert.deepEqual(m.shape, { type: 'rect', cx: 121.348, cy: 30, w: 10, h: 6, rotationDeg: 150 });
  p = { ...p, keepOut: [...p.keepOut, m] };
  const moved = updateKeepOut(p, 'preset-blue-half', { shape: { type: 'circle', cx: 10, cy: 10, r: 3 }, marginIn: 2, name: 'Renamed' });
  const mm = moved.keepOut.find((k) => k.id === m.id);
  assert.deepEqual(mm.shape, { type: 'circle', cx: 131.348, cy: 10, r: 3 });
  assert.equal(mm.marginIn, 2);
  assert.notEqual(mm.name, 'Renamed');
  assert.equal(updateKeepOut(moved, 'preset-blue-half', { marginIn: 2 }), moved);
  const removed = removeKeepOut(moved, 'preset-blue-half');
  assert.equal(removed.keepOut.find((k) => k.id === m.id).mirrorOf, undefined);
  assert.equal(mirrorKeepOut({ ...p, allianceFlip: 'none' }, half), null);
  assert.deepEqual(flipShape({ type: 'polygon', points: [{ x: 1, y: 2 }, { x: 3, y: 4 }, { x: 5, y: 1 }] }, 'rotate180', 'pedro', 10).points, [
    { x: 9, y: 8 },
    { x: 7, y: 6 },
    { x: 5, y: 9 },
  ]);
});

test('project frame change converts keep-outs and linked waypoints (round trip)', () => {
  let p = defaultProject();
  p = { ...p, keepOut: keepOutsForProject('biobuzz-2026', 'pedro', p.fieldSizeIn), linkedWaypoints: { score: { x: 30, y: 100 } } };
  const ftc = changeProjectFrame(p, 'ftc');
  assert.equal(ftc.frame, 'ftc');
  const r3 = (v) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x)));
  assert.deepEqual(ftc.keepOut, r3(keepOutsForProject('biobuzz-2026', 'ftc', p.fieldSizeIn)));
  const back = changeProjectFrame(ftc, 'pedro');
  assert.deepEqual(back.linkedWaypoints, p.linkedWaypoints);
  assert.deepEqual(back.keepOut, p.keepOut);
  assert.equal(changeProjectFrame(p, 'pedro'), p);
});

const tree = () => ({
  type: 'sequential',
  children: [
    { type: 'path', path: 'a' },
    { type: 'parallel', children: [{ type: 'path', path: 'b' }, { type: 'named', name: 'intake' }] },
    { type: 'wait', seconds: 1 },
    { type: 'deadline', children: [] },
  ],
});

test('command tree: keyboard moves land where pathAfterMove says', () => {
  const root = tree();
  const cases = [
    [[0], 'down'],
    [[2], 'up'],
    [[1, 0], 'up'],
    [[1, 1], 'down'],
    [[0], 'in'],
    [[2], 'in'],
    [[1, 1], 'out'],
    [[3], 'down'],
    [[0], 'up'],
  ];
  for (const [from, key] of cases) {
    const t = keyboardMove(root, from, key);
    if (!t) continue;
    const dest = pathAfterMove(root, from, t.toParent, t.toIndex);
    const next = moveCommand(root, from, t.toParent, t.toIndex);
    assert.notEqual(next, root, `${from} ${key}`);
    assert.deepEqual(nodeAtPath(next, dest), nodeAtPath(root, from), `${from} ${key}`);
  }
  assert.equal(keyboardMove(root, [0], 'up'), null);
  assert.equal(keyboardMove(root, [3], 'down'), null);
  assert.equal(keyboardMove(root, [0], 'in'), null);
  assert.deepEqual(keyboardMove(root, [2], 'in'), { toParent: [1], toIndex: 2 });
  assert.deepEqual(keyboardMove(root, [1, 0], 'up'), { toParent: [], toIndex: 1 });
  // drops into the node's own subtree are refused, as moveCommand does
  assert.equal(pathAfterMove(root, [1], [1], 0), null);
  assert.equal(pathAfterMove(root, [0], [], 1), null);
  // a move into a later sibling group shifts the parent index
  assert.deepEqual(pathAfterMove(root, [0], [3], 0), [2, 0]);
  assert.deepEqual(nodeAtPath(moveCommand(root, [0], [3], 0), [2, 0]), { type: 'path', path: 'a' });
});

test('command tree: insertion point and node spans', () => {
  const root = tree();
  assert.deepEqual(insertionPoint(root, null), { parent: [], index: 4 });
  assert.deepEqual(insertionPoint(root, [1]), { parent: [1], index: 2 });
  assert.deepEqual(insertionPoint(root, [1, 0]), { parent: [1], index: 1 });
  assert.deepEqual(insertionPoint(root, [9]), { parent: [], index: 4 });
  const spans = nodeSpans([
    { node: [0], t0: 0, t1: 2 },
    { node: [1, 0], t0: 2, t1: 5 },
    { node: [1, 1], t0: 2, t1: 3 },
  ]);
  assert.deepEqual(spans.get('1'), { t0: 2, t1: 5 });
  assert.deepEqual(spans.get(''), { t0: 0, t1: 5 });
});
