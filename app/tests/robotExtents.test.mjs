// A robot box around an off-center rotation point (Kinetic.setRobotExtents, meta.robot {w, l, front, rear, left, right}):
// the meta reader, the drawing math (box center and corners at 0, 90, and 180 degrees, in both field frames), the
// Field widget's robot size sources (fieldConfig.ts), and practice legality's footprint.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
//
// fieldConfig.ts imports the field presets, whose own import of the season field leaves out the .ts extension (Vite
// resolves it; plain Node does not).  So this file adds ".ts" to relative imports Node cannot find (as
// fieldConfig.test.mjs does).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const hook = [
  'export async function resolve(spec, ctx, next) {',
  '  try { return await next(spec, ctx); } catch (e) {',
  "    if (/^[.][.]?[/]/.test(spec) && !/[.][a-z]+$/.test(spec)) return next(spec + '.ts', ctx);",
  '    throw e;',
  '  }',
  '}',
].join('\n');
register('data:text/javascript,' + encodeURIComponent(hook));

const {
  boxCenterAt, centerFromTrackingOffset, extentsOfFootprint, footprintCornersAt, footprintFromExtents, footprintReach,
  frameHeadingToPedro, framePointToPedro, readExtents, robotMarksAt, robotSizeFromMeta,
} = await import('../src/field/routePlan.ts');
const {
  appRobotOf, normalizeRobotExtents, projectFootprint, resolveFieldConfig, robotSizeOf, robotSizeText,
} = await import('../src/widgets/special/fieldConfig.ts');
const { footprintAt, legalityRobotOf, robotForLegality } = await import('../src/practice/legality.ts');

// A made-up example: an 18 x 18 in box whose turning point is 1.5 in behind its center (10.5 in to the front, 7.5 in
// to the rear, 9 in to each side), so the box center is 1.5 in ahead of the pose point.
const EX = { front: 10.5, rear: 7.5, left: 9, right: 9 };
const META = { robot: { w: 18, l: 18, ...EX } };
const AHEAD = (10.5 - 7.5) / 2; // 1.5

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
function assertPts(actual, expected, eps = 1e-9) {
  assert.equal(actual.length, expected.length);
  actual.forEach((p, i) => {
    assert.ok(near(p[0], expected[i][0], eps) && near(p[1], expected[i][1], eps), `point ${i}: ${p} vs ${expected[i]}`);
  });
}

// ------------------------------------------------------------------------------------------------ meta

test('robotSizeFromMeta reads the extents: w and l are their sums, and the box center moves forward', () => {
  const r = robotSizeFromMeta(META);
  assert.ok(near(r.w, 18) && near(r.l, 18));
  assert.ok(near(r.center[0], AHEAD));
  assert.equal(r.center[1], 0);
});

test('robotSizeFromMeta: equal halves have no center; plain {w, l} stays as before', () => {
  assert.deepEqual(robotSizeFromMeta({ robot: { w: 18, l: 16, front: 8, rear: 8, left: 9, right: 9 } }), { w: 18, l: 16 });
  assert.deepEqual(robotSizeFromMeta({ robot: { w: 16.5, l: 17.25 } }), { w: 16.5, l: 17.25 });
  assert.deepEqual(robotSizeFromMeta({ robotW: 13, robotL: 12 }), { w: 13, l: 12 });
});

test('robotSizeFromMeta: bad extents fall back to w and l (what an older app would draw)', () => {
  for (const bad of [{ front: -1 }, { rear: Number.NaN }, { left: '8' }, { front: 0, rear: 0 }, { left: 0, right: 0 }, { right: undefined }]) {
    assert.deepEqual(robotSizeFromMeta({ robot: { w: 17, l: 16, ...EX, ...bad } }), { w: 17, l: 16 }, JSON.stringify(bad));
  }
  assert.equal(readExtents(null), undefined);
  assert.deepEqual(readExtents({ front: 18, rear: 0, left: 9, right: 9 }), { front: 18, rear: 0, left: 9, right: 9 });
});

test('extentsOfFootprint is the inverse of footprintFromExtents', () => {
  const asym = { front: 10, rear: 6, left: 9.5, right: 7.25 };
  const e = extentsOfFootprint(footprintFromExtents(asym));
  for (const k of ['front', 'rear', 'left', 'right']) assert.ok(near(e[k], asym[k]), k);
  assert.deepEqual(extentsOfFootprint({ w: 18, l: 16 }), { front: 8, rear: 8, left: 9, right: 9 });
});

// ------------------------------------------------------------------------------------------------ drawing math

test('corners at 0 degrees: the box reaches 10.5 in forward (+x) and 7.5 in back', () => {
  const fp = footprintFromExtents(EX);
  // front-left, front-right, rear-right, rear-left (left = the robot's +y)
  assertPts(footprintCornersAt(72, 72, 0, fp), [[82.5, 81], [82.5, 63], [64.5, 63], [64.5, 81]]);
  assertPts([boxCenterAt(72, 72, 0, fp.center)], [[72 + AHEAD, 72]]);
});

test('corners at 90 degrees: forward is +y, left is -x', () => {
  const fp = footprintFromExtents(EX);
  assertPts(footprintCornersAt(72, 72, Math.PI / 2, fp), [[63, 82.5], [81, 82.5], [81, 64.5], [63, 64.5]]);
  assertPts([boxCenterAt(72, 72, Math.PI / 2, fp.center)], [[72, 72 + AHEAD]]);
});

test('corners at 180 degrees: the long side points to -x', () => {
  const fp = footprintFromExtents(EX);
  assertPts(footprintCornersAt(72, 72, Math.PI, fp), [[61.5, 63], [61.5, 81], [79.5, 81], [79.5, 63]]);
  assertPts([boxCenterAt(72, 72, Math.PI, fp.center)], [[72 - AHEAD, 72]]);
});

test('corners at 0, 90, and 180 degrees in the ftc frame, drawn in pedro (144 in field)', () => {
  const fp = footprintFromExtents(EX);
  // ftc (0, 0) is pedro (72, 72); ftc heading 0 faces ftc +x, which is pedro -y
  const at = (h) => {
    const [px, py] = framePointToPedro('ftc', 144, 0, 0);
    return footprintCornersAt(px, py, frameHeadingToPedro('ftc', h), fp);
  };
  assertPts(at(0), [[81, 61.5], [63, 61.5], [63, 79.5], [81, 79.5]]);
  // ftc 90 degrees faces ftc +y = pedro +x: the pedro 0-degree box
  assertPts(at(Math.PI / 2), [[82.5, 81], [82.5, 63], [64.5, 63], [64.5, 81]]);
  // ftc 180 degrees faces ftc -x = pedro +y: the pedro 90-degree box
  assertPts(at(Math.PI), [[63, 82.5], [81, 82.5], [81, 64.5], [63, 64.5]]);
  // and the box center, 1.5 in ahead of the pose point along the heading
  assertPts([boxCenterAt(72, 72, frameHeadingToPedro('ftc', 0), fp.center)], [[72, 72 - AHEAD]]);
});

test('a left and right offset moves the box sideways, turning with the heading', () => {
  const fp = footprintFromExtents({ front: 9, rear: 9, left: 10, right: 6 });
  assert.deepEqual(fp.center, [0, 2]);
  assertPts([boxCenterAt(10, 20, 0, fp.center)], [[10, 22]]);
  assertPts([boxCenterAt(10, 20, Math.PI / 2, fp.center)], [[8, 20]]);
  assertPts(footprintCornersAt(0, 0, 0, fp), [[9, 10], [9, -6], [-9, -6], [-9, 10]]);
});

test('a centered box is drawn on the pose, as before', () => {
  assert.deepEqual(boxCenterAt(5, 6, 1.2, undefined), [5, 6]);
  assertPts(footprintCornersAt(0, 0, 0, { w: 18, l: 16 }), [[8, 9], [8, -9], [-8, -9], [-8, 9]]);
});

test('the same box in both frames: an ftc pose drawn in pedro matches its ftc corners converted to pedro', () => {
  const fp = footprintFromExtents({ front: 10, rear: 6, left: 9.5, right: 7.25 });
  const S = 141.348;
  for (const [x, y, h] of [[0, 0, 0], [24, -36, Math.PI / 2], [-50, 12, Math.PI], [10, 10, -2.1]]) {
    const [px, py] = framePointToPedro('ftc', S, x, y);
    const inPedro = footprintCornersAt(px, py, frameHeadingToPedro('ftc', h), fp);
    const fromFtc = footprintCornersAt(x, y, h, fp).map(([cx, cy]) => framePointToPedro('ftc', S, cx, cy));
    assertPts(inPedro, fromFtc);
  }
});

test('footprintReach: the farthest corner from the pose point', () => {
  assert.ok(near(footprintReach({ w: 18, l: 18 }), Math.hypot(9, 9)));
  assert.ok(near(footprintReach(footprintFromExtents(EX)), Math.hypot(10.5, 9)));
});

test('centerFromTrackingOffset: the box center is opposite the tracking point', () => {
  assert.equal(centerFromTrackingOffset({ xIn: 0, yIn: 0 }), undefined);
  assert.equal(centerFromTrackingOffset(undefined), undefined);
  assert.deepEqual(centerFromTrackingOffset({ xIn: -1.5, yIn: 2 }), [1.5, -2]);
});

test('robotMarksAt: an off-center box keeps its dot and heading arrow on the pose point', () => {
  const fp = footprintFromExtents(EX);
  const m = robotMarksAt(72, 72, 0, fp);
  assertPts([m.dot], [[72, 72]]);
  assertPts([m.box], [[72 + AHEAD, 72]]);
  assertPts(m.corners, footprintCornersAt(72, 72, 0, fp));
  // the arrow runs from the pose point to 90% of the 10.5 in to the front edge
  assertPts([m.arrowEnd], [[72 + 10.5 * 0.9, 72]]);
  // turned: the dot stays, the box center and the arrow turn with the heading
  const m90 = robotMarksAt(72, 72, Math.PI / 2, fp);
  assertPts([m90.dot, m90.box, m90.arrowEnd], [[72, 72], [72, 72 + AHEAD], [72, 72 + 10.5 * 0.9]]);
  const m180 = robotMarksAt(72, 72, Math.PI, fp);
  assertPts([m180.dot, m180.box, m180.arrowEnd], [[72, 72], [72 - AHEAD, 72], [72 - 10.5 * 0.9, 72]]);
});

test('robotMarksAt: a centered box is drawn as before (dot at the center, arrow 0.45 of the length)', () => {
  const m = robotMarksAt(10, 20, 0, { w: 18, l: 16 });
  assertPts([m.dot, m.box, m.arrowEnd], [[10, 20], [10, 20], [10 + 8 * 0.9, 20]]);
  assertPts(m.corners, [[18, 29], [18, 11], [2, 11], [2, 29]]);
});

test('robotMarksAt: a pose point on the front edge still shows a heading arrow', () => {
  const m = robotMarksAt(0, 0, 0, footprintFromExtents({ front: 0, rear: 18, left: 9, right: 9 }));
  assertPts([m.dot, m.box], [[0, 0], [-9, 0]]);
  assert.ok(near(m.arrowEnd[0], 18 * 0.25) && near(m.arrowEnd[1], 0));
});

test('robotMarksAt in the ftc frame: drawn in pedro, the dot is the converted pose and the box matches its ftc corners', () => {
  const fp = footprintFromExtents(EX);
  const S = 144;
  for (const [x, y, h] of [[0, 0, 0], [24, -36, Math.PI / 2], [-50, 12, Math.PI]]) {
    const [px, py] = framePointToPedro('ftc', S, x, y);
    const m = robotMarksAt(px, py, frameHeadingToPedro('ftc', h), fp);
    assertPts([m.dot], [[px, py]]);
    assertPts([m.box], [framePointToPedro('ftc', S, ...boxCenterAt(x, y, h, fp.center))]);
    assertPts(m.corners, footprintCornersAt(x, y, h, fp).map(([cx, cy]) => framePointToPedro('ftc', S, cx, cy)));
  }
});

// ------------------------------------------------------------------------------------------------ Field widget sources

const noTopics = { topics: {}, values: {} };

test('robotSizeOf: the robot code\'s extents come with their center; a widget override is centered', () => {
  const st = { topics: { 'Field/Robot': { name: 'Field/Robot', type: 'double[]', writable: false, kind: 'pose', meta: META } }, values: {} };
  const r = robotSizeOf({}, st, ['Field/Robot'], []);
  assert.equal(r.source, 'robot');
  assert.ok(near(r.center[0], AHEAD));
  assert.deepEqual(robotSizeOf({ robotW: 16, robotL: 16 }, st, ['Field/Robot'], []), { w: 16, l: 16, source: 'widget' });
  assert.equal(robotSizeText(r), '18 × 18 in around an off-center turning point, from the robot code');
});

test('projectFootprint: the Auto Builder project\'s robot around its tracking point', () => {
  assert.deepEqual(projectFootprint({ robot: { w: 18, l: 18 }, trackingOffset: { xIn: 1, yIn: 0 } }), { w: 18, l: 18, center: [-1, 0] });
  assert.deepEqual(projectFootprint({ robot: { w: 18, l: 18 } }), { w: 18, l: 18 });
  assert.equal(projectFootprint({ robot: { w: 0, l: 18 } }), undefined);
  assert.equal(projectFootprint(null), undefined);
  const c = resolveFieldConfig({}, {}, projectFootprint({ robot: { w: 18, l: 17 }, trackingOffset: { xIn: 0, yIn: -1.5 } }));
  assert.deepEqual(robotSizeOf(c, noTopics, [], []), { w: 18, l: 17, center: [0, 1.5], source: 'project' });
});

test('the app default robot uses stored extents only while they add up to its size', () => {
  const app = { robotW: 18, robotL: 18 };
  const fp = appRobotOf(app, EX);
  assert.equal(fp.w, 18);
  assert.ok(near(fp.center[0], AHEAD));
  // extents left over from another size are not used
  assert.deepEqual(appRobotOf({ robotW: 17, robotL: 18 }, EX), { w: 17, l: 18 });
  assert.equal(appRobotOf({}, EX), undefined);
  const c = resolveFieldConfig({}, app, null, normalizeRobotExtents(EX));
  assert.equal(robotSizeOf(c, noTopics, [], []).source, 'app');
  assert.ok(robotSizeOf(c, noTopics, [], []).center);
  assert.equal(normalizeRobotExtents(null), undefined);
  assert.equal(normalizeRobotExtents('x'), undefined);
  assert.equal(normalizeRobotExtents({ ...EX, front: -2 }), undefined);
});

// ------------------------------------------------------------------------------------------------ practice legality

const sortPts = (pts) => pts.map((p) => [Math.round(p.x * 1e6) / 1e6, Math.round(p.y * 1e6) / 1e6]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);

test('legality reads the extents: the same corners as the Field widget draws', () => {
  const robot = robotForLegality(META, null, null);
  assert.ok(near(robot.widthIn, 18) && near(robot.lengthIn, 18));
  assert.ok(near(robot.trackingOffset.xIn, -AHEAD));
  const fp = footprintFromExtents(EX);
  for (const deg of [0, 90, 180, -35]) {
    const legal = sortPts(footprintAt(robot, 50, 60, deg));
    const drawn = sortPts(footprintCornersAt(50, 60, (deg * Math.PI) / 180, fp).map(([x, y]) => ({ x, y })));
    assert.deepEqual(legal, drawn, `${deg} degrees`);
  }
});

test('legality: app settings with extents, and a centered meta size as before', () => {
  const r = robotForLegality(null, null, { widthIn: 18, lengthIn: 18, extents: EX });
  assert.ok(near(r.trackingOffset.xIn, -AHEAD));
  assert.deepEqual(robotForLegality(null, null, { widthIn: 17, lengthIn: 18, extents: EX }), { widthIn: 17, lengthIn: 18 });
  assert.deepEqual(robotForLegality({ robot: { w: 14, l: 15 } }, null, null), { widthIn: 14, lengthIn: 15 });
  assert.deepEqual(legalityRobotOf({ w: 10, l: 12, center: [1, -2] }), { widthIn: 10, lengthIn: 12, trackingOffset: { xIn: -1, yIn: 2 } });
});

// ------------------------------------------------------------------------------------------------ drawing call sites

// robotDraw.ts and the Field widget's files draw on a DOM canvas and cannot be loaded under node --test (see fieldScene.test.mjs),
// so their source is read: drawRobot takes its marks from robotMarksAt, and every robot box of the live Field passes
// the footprint's center with the pose point (not a precomputed box center).
const { readFileSync } = await import('node:fs');
const srcText = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('drawRobot draws the box from robotMarksAt and the dot and arrow from the pose point', () => {
  const view = srcText('field/robotDraw.ts');
  const body = view.slice(view.indexOf('export function drawRobot('), view.indexOf('\n}\n', view.indexOf('export function drawRobot(')));
  assert.match(body, /const marks = robotMarksAt\(x, y, h, st\);/);
  assert.match(body, /const \[sx, sy\] = toScreen\(v, x, y\);/);
  assert.match(body, /toScreen\(v, \.\.\.marks\.arrowEnd\)/);
  assert.match(view, /export interface RobotStyle \{[^}]*\n {2}center\?: XY;/);
});

test('the Field widget passes the center with the pose point for every robot box it draws live', () => {
  const widget = ['FieldWidget.tsx', 'fieldFrame.ts', 'fieldRobots.ts', 'fieldMarks.ts'].map((f) => srcText(`widgets/special/${f}`)).join('\n');
  const calls = [...widget.matchAll(/draw(?:Robot|TargetPose)\(ctx, v, [^{]*\{([\s\S]*?)\}\);/g)];
  // the main robot, the other robots, the actual pose, the start ghost, the vision ghost, and the target outline
  assert.equal(calls.length, 6);
  for (const [, opts] of calls) assert.match(opts, /(^|[\s,])center,/, 'passes center');
  assert.doesNotMatch(widget, /boxAt\(/, 'no precomputed box centers on the live path');
});
