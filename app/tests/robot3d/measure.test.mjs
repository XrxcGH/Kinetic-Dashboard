// Item 8 S19 (Measurements): field/3d/measure.ts (distance along the floor, bearing from the robot's heading, and
// elevation from a point on the robot to the field's targets), field/3d/measureObjects.ts (the labeled dimension line,
// the manual pose marker and its drag, the view state), and the wiring: the one panels.ts line, the gated audit states,
// the one-call hook for the view, and the panel's own stylesheet. The S3 red-start distance (44.362 in to the sticker
// plate, elevation 38.60 deg) and the shared camera fixture's red start (44.787 in) are reproduced; the rest are generic
// cases with made-up points and areas.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MEASURE_TEXT, NEAREST_KEEP_OUT_ID, NEAREST_TAG_ID, TRACKING_POINT_ID, aimTargets, bearingText, chosenRow, elevationText, inchesText, insidePolygon, measure,
  measureBetween, measureFromPoi, nearestKeepOutTarget, nearestOnOutline, nearestTagTarget, poiAtPose, posePedro,
} from '../../src/field/3d/measure.ts';
import {
  MANUAL_MARKER, MEASURE_NODES, MeasureObjects, dimensionSpec, dragManualPose, floorHit, manualTip, pickManualHandle, useMeasureView,
} from '../../src/field/3d/measureObjects.ts';
import { field3dPreset, fieldScene3d } from '../../src/field/3d/fieldModel.ts';
import { pedroToWorld, WORLD_PER_INCH } from '../../src/field/3d/sceneFrame.ts';
import { DEFAULT_FIELD_PRESET } from '../../src/field/presets/index.ts';
import { pedroHeadingToFrame, pedroPointToFrame } from '../../src/field/routePlan.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8').replace(/\r\n/g, '\n');
const fixture = JSON.parse(read('tests/fixtures/camera/predicted-txty.json'));
const D = Math.PI / 180;

function near(actual, expected, eps, msg = '') {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg} expected ${expected}, got ${actual}`);
}

/** A made-up point of interest (robot inches from the tracking point). */
function poi(id, over = {}) {
  return { id, name: id, type: 'custom', color: '#2f80ed', label: '', xIn: 0, yIn: 0, zIn: 0, yawDeg: 0, pitchDeg: 0, rollDeg: 0, visible: true, notes: '', ...over };
}

const base = { pois: [], fromId: null, fieldSizeIn: 144, aims: [], tags: [], keepOuts: [] };

// ------------------------------------------------------------------------------------------------ readings

test('measureBetween: floor distance, straight line, rise, bearing from the heading, and elevation', () => {
  const r = measureBetween([0, 0, 0], [3, 4, 12], 0);
  near(r.horizontalIn, 5, 1e-12, 'floor');
  near(r.straightIn, 13, 1e-12, 'straight');
  near(r.riseIn, 12, 1e-12, 'rise');
  near(r.bearingDeg, Math.atan2(4, 3) / D, 1e-9, 'bearing');
  near(r.elevationDeg, Math.atan2(12, 5) / D, 1e-9, 'elevation');
  // the bearing is from the robot's heading, counter-clockwise (left) positive, wrapped to (-180, 180]
  near(measureBetween([0, 0, 0], [10, 0, 0], 90 * D).bearingDeg, -90, 1e-9, 'a target ahead of +x is on the right of a robot facing +y');
  near(measureBetween([0, 0, 0], [0, 10, 0], 0).bearingDeg, 90, 1e-9, 'left');
  near(measureBetween([0, 0, 0], [-10, 0, 0], 0).bearingDeg, 180, 1e-9, 'behind is 180, not -180');
  near(measureBetween([0, 0, 0], [-10, -1e-9, 0], 0).bearingDeg, -180, 1e-6, 'just right of behind is near -180 (on the right)');
  // straight above: no bearing, 90 degrees up; below the point: elevation down
  const up = measureBetween([5, 5, 0], [5, 5, 20], 1.2);
  assert.equal(up.bearingDeg, 0);
  near(up.elevationDeg, 90, 1e-12);
  assert.ok(measureBetween([0, 0, 10], [10, 0, 0], 0).elevationDeg < 0, 'a floor point under the camera reads down');
  assert.ok(!Object.is(measureBetween([0, 0, 0], [10, 0, 0], 0).elevationDeg, -0), 'no negative zero');
});

test('the S3 red start: 44.362 in along the floor to the red sticker plate, 38.60 deg up, behind the robot', () => {
  // The plan's camera position (57.924, 13.425, 14.25) at the red start, made here from a generic point 4.425 in behind
  // the tracking point and 14.25 in up, at the simulator's red start pose (57.924, 9, facing the audience wall).
  const S = fieldScene3d(DEFAULT_FIELD_PRESET, 'pedro');
  const plate = S.primitives.find((p) => p.id === 'plate.red1');
  assert.ok(plate && plate.kind === 'plate', 'the field data has the red audience sticker plate');
  const cam = poi('cam', { type: 'camera', xIn: -4.425, zIn: 14.25, yawDeg: 180, pitchDeg: 40 });
  const pose = { x: 57.924, y: 9, headingRad: -90 * D, frame: 'pedro' };
  const at = poiAtPose(cam, pose, S.size);
  near(at[0], 57.924, 1e-9, 'camera x');
  near(at[1], 13.425, 1e-9, 'camera y');
  near(at[2], 14.25, 1e-9, 'camera z');
  const r = measureBetween(at, plate.center, posePedro(pose, S.size).headingRad);
  near(r.horizontalIn, 44.362, 0.001, 'floor distance');
  near(r.elevationDeg, 38.6, 0.005, 'elevation');
  assert.ok(Math.abs(r.bearingDeg) > 179.9, `the plate is behind the robot, got ${r.bearingDeg}`);
  // the same pose given in the FTC frame gives the same numbers
  const [fx, fy] = pedroPointToFrame('ftc', S.size, pose.x, pose.y);
  const ftc = { x: fx, y: fy, headingRad: pedroHeadingToFrame('ftc', pose.headingRad), frame: 'ftc' };
  const r2 = measureBetween(poiAtPose(cam, ftc, S.size), plate.center, posePedro(ftc, S.size).headingRad);
  near(r2.horizontalIn, r.horizontalIn, 1e-9, 'ftc floor distance');
  near(r2.elevationDeg, r.elevationDeg, 1e-9, 'ftc elevation');
  near(Math.abs(r2.bearingDeg), Math.abs(r.bearingDeg), 1e-9, 'ftc bearing');
});

test('the shared camera fixture red start (the simulator demo mount): 44.787 in and 40.06 deg, as the camera model says', () => {
  const c = fixture.cases.find((x) => x.id === 'red-start');
  const m = fixture.mount;
  const cam = poi('cam', { type: 'camera', xIn: m.xIn, yIn: m.yIn, zIn: m.zIn, yawDeg: m.yawDeg, pitchDeg: m.pitchDeg, rollDeg: m.rollDeg });
  const pose = { x: c.robotPose.x, y: c.robotPose.y, headingRad: c.robotPose.headingDeg * D, frame: 'pedro' };
  const at = poiAtPose(cam, pose, 141.348);
  c.expect.cameraIn.forEach((v, i) => near(at[i], v, fixture.toleranceIn, `camera[${i}]`));
  const r = measureBetween(at, c.target, posePedro(pose, 141.348).headingRad);
  near(r.horizontalIn, c.expect.horizontalIn, fixture.toleranceIn, 'floor distance');
  near(r.elevationDeg, c.expect.elevationDeg, fixture.toleranceDeg, 'elevation');
});

// ------------------------------------------------------------------------------------------------ targets

test('aimTargets: the field data’s openings that face up, red then blue, labeled by alliance; none without data', () => {
  assert.deepEqual(aimTargets(undefined), []);
  const preset = field3dPreset(DEFAULT_FIELD_PRESET);
  const fromData = aimTargets(preset);
  const up = preset.cells.filter((c) => c.openingNormal[2] > 0);
  assert.deepEqual(fromData.map((t) => t.id), [...up.filter((c) => c.alliance === 'red'), ...up.filter((c) => c.alliance === 'blue')].map((c) => `aim:${c.id}`));
  for (const t of fromData) {
    const cell = preset.cells.find((c) => `aim:${c.id}` === t.id);
    assert.deepEqual(t.point, [...cell.openingCentroid], 'the opening centroid, unchanged');
    assert.equal(t.kind, 'aim');
    assert.equal(t.note, '', 'the name says it all');
  }
  // the team's own target comes first, because the first row is the one drawn
  assert.deepEqual(aimTargets(preset, 'blue').map((t) => t.id), [...up.filter((c) => c.alliance === 'blue'), ...up.filter((c) => c.alliance === 'red')].map((c) => `aim:${c.id}`));
  // a made-up field: two red openings face up (told apart by the data's ids), one faces down, one blue faces up
  const cell = (id, alliance, nz, at) => ({ id, alliance, openingNormal: [0, 0.5, nz], openingCentroid: at });
  const made = aimTargets({ cells: [cell('a', 'red', 0.5, [1, 2, 3]), cell('b', 'red', 0.4, [4, 5, 6]), cell('c', 'red', -0.5, [7, 8, 9]), cell('d', 'blue', 1, [10, 11, 12])] });
  assert.deepEqual(made.map((t) => [t.id, t.label]), [['aim:a', 'Red aim point a'], ['aim:b', 'Red aim point b'], ['aim:d', 'Blue aim point']]);
  // with the data's sides, two openings of one alliance are named by side, not by id
  const sided = aimTargets({ cells: [{ ...cell('a', 'red', 0.5, [1, 2, 3]), side: 'audience' }, { ...cell('b', 'red', 0.4, [4, 5, 6]), side: 'far' }] });
  assert.deepEqual(sided.map((t) => t.label), ['Red aim point, audience side', 'Red aim point, far side']);
});

test('nearestTagTarget: the nearest tag in a straight line, under one stable id', () => {
  const tag = (id, center) => ({ id, name: `T${id}`, center, normal: [0, 1, 0], widthAxis: [1, 0, 0], sizeIn: 4, source: 'layout' });
  assert.equal(nearestTagTarget([0, 0, 0], []), null);
  const t = nearestTagTarget([0, 0, 10], [tag(7, [30, 0, 10]), tag(3, [0, 20, 10]), tag(9, [NaN, 0, 0])]);
  assert.deepEqual(t, { id: NEAREST_TAG_ID, kind: 'tag', label: 'Tag 3', note: MEASURE_TEXT.nearestTag, point: [0, 20, 10] });
});

test('nearestKeepOutTarget: the nearest point of an outline on the floor, inside or out, a circle exactly', () => {
  const square = { id: 'k1', name: 'Square', poly: [[10, 10], [20, 10], [20, 20], [10, 20]], circle: null };
  assert.equal(insidePolygon(15, 15, square.poly), true);
  assert.equal(insidePolygon(5, 15, square.poly), false);
  assert.deepEqual(nearestOnOutline(5, 15, square.poly), { x: 10, y: 15, d: 5 });
  const out = nearestKeepOutTarget([5, 15, 12], [square]);
  assert.deepEqual(out, { id: NEAREST_KEEP_OUT_ID, kind: 'keepOut', label: 'Square', note: MEASURE_TEXT.nearestEdge, point: [10, 15, 0] });
  const inside = nearestKeepOutTarget([12, 15, 12], [square]);
  assert.deepEqual(inside.point, [10, 15, 0]);
  assert.equal(inside.note, MEASURE_TEXT.insideEdge);
  // a circle: the point on the rim toward the spot; the nearer of two areas wins; a blank name reads "No-go area"
  const ring = { id: 'k2', name: '  ', poly: null, circle: { x: 50, y: 50, r: 10 } };
  const r = nearestKeepOutTarget([70, 50, 0], [square, ring]);
  assert.deepEqual(r.point, [60, 50, 0]);
  assert.equal(r.label, MEASURE_TEXT.keepOut);
  // no usable area
  assert.equal(nearestKeepOutTarget([0, 0, 0], [{ id: 'x', name: 'Bad', poly: [[0, 0], [1, 1]], circle: null }]), null);
});

// ------------------------------------------------------------------------------------------------ the result

test('measure: no pose and no targets say why; rows come in order aim points, nearest tag, nearest edge, other points', () => {
  const none = measure({ ...base, pose: null });
  assert.equal(none.reason, 'noPose');
  assert.equal(none.message, MEASURE_TEXT.noPose);
  assert.equal(none.from, null);
  const empty = measure({ ...base, pose: { x: 72, y: 72, headingRad: 0, frame: 'pedro' } });
  assert.equal(empty.reason, 'noTargets');
  assert.equal(empty.message, MEASURE_TEXT.noTargets);
  assert.deepEqual(empty.from, { id: TRACKING_POINT_ID, label: MEASURE_TEXT.trackingPoint, point: [72, 72, 0] });

  const pois = [poi('front', { label: 'Front', xIn: 6, zIn: 4 }), poi('top', { type: 'intake', xIn: 0, zIn: 18 })];
  const input = {
    ...base,
    pois,
    pose: { x: 72, y: 72, headingRad: 0, frame: 'pedro' },
    aims: [{ id: 'aim:a', kind: 'aim', label: 'Aim', note: '', point: [72, 120, 40] }],
    tags: [{ id: 5, name: 'T5', center: [100, 72, 6], normal: [-1, 0, 0], widthAxis: [0, 1, 0], sizeIn: 4, source: 'layout' }],
    keepOuts: [{ id: 'k', name: 'Box', poly: [[90, 60], [96, 60], [96, 84], [90, 84]], circle: null }],
  };
  const r = measure(input);
  assert.equal(r.reason, null);
  assert.deepEqual(r.from, { id: 'front', label: 'Front', point: [78, 72, 4] }, 'the first point, by its label');
  assert.deepEqual(r.rows.map((x) => x.target.id), ['aim:a', NEAREST_TAG_ID, NEAREST_KEEP_OUT_ID, 'poi:top']);
  const other = r.rows[3];
  assert.equal(other.target.label, 'top');
  assert.equal(other.target.note, 'Intake');
  near(other.reading.horizontalIn, 6, 1e-9, 'the other point is 6 in behind');
  near(Math.abs(other.reading.bearingDeg), 180, 1e-9);
  near(r.rows[2].reading.horizontalIn, 12, 1e-9, 'the box edge is 12 in ahead');
  assert.equal(r.rows[2].reading.bearingDeg, 0);
  // from another point, from the tracking point, and an unknown id falls back to the first point
  assert.equal(measure({ ...input, fromId: 'top' }).from.id, 'top');
  const tp = measure({ ...input, fromId: TRACKING_POINT_ID });
  assert.deepEqual(tp.from.point, [72, 72, 0]);
  assert.deepEqual(tp.rows.slice(-2).map((x) => x.target.id), ['poi:front', 'poi:top'], 'every point is a target from the tracking point');
  assert.equal(measure({ ...input, fromId: 'gone' }).from.id, 'front');
  assert.equal(measureFromPoi([], 'gone'), null);
});

test('measure: the same pose in pedro and in ftc gives the same rows', () => {
  const S = 141.348;
  const pois = [poi('cam', { type: 'camera', xIn: -4, zIn: 12, yawDeg: 180, pitchDeg: 30 }), poi('exit', { xIn: 3, zIn: 14 })];
  const aims = aimTargets(field3dPreset(DEFAULT_FIELD_PRESET));
  const pedro = { x: 40, y: 30, headingRad: 0.7, frame: 'pedro' };
  const [fx, fy] = pedroPointToFrame('ftc', S, pedro.x, pedro.y);
  const ftc = { x: fx, y: fy, headingRad: pedroHeadingToFrame('ftc', pedro.headingRad), frame: 'ftc' };
  const a = measure({ ...base, fieldSizeIn: S, pois, aims, pose: pedro });
  const b = measure({ ...base, fieldSizeIn: S, pois, aims, pose: ftc });
  assert.equal(a.rows.length, b.rows.length);
  a.rows.forEach((row, i) => {
    const o = b.rows[i];
    assert.equal(row.target.id, o.target.id);
    for (const k of ['horizontalIn', 'straightIn', 'riseIn', 'bearingDeg', 'elevationDeg']) near(row.reading[k], o.reading[k], 1e-9, `${row.target.id} ${k}`);
  });
});

test('chosenRow: undefined is the first row, null is none, an id is that row (or none when it is gone)', () => {
  const rows = [{ target: { id: 'a' } }, { target: { id: 'b' } }];
  assert.equal(chosenRow(rows, undefined), rows[0]);
  assert.equal(chosenRow(rows, null), null);
  assert.equal(chosenRow(rows, 'b'), rows[1]);
  assert.equal(chosenRow(rows, 'gone'), null);
  assert.equal(chosenRow([], undefined), null);
});

test('words: tenths, the side of a bearing and an elevation in words, no negative zero', () => {
  assert.equal(inchesText(44.362), '44.4 in');
  assert.equal(inchesText(0.04), '0.0 in');
  assert.equal(inchesText(1.4142135623730952e22), '1.41e+22 in');
  assert.equal(inchesText(1414213562373015.8), '1.41e+15 in');
  assert.equal(bearingText(12.34), '12.3° left');
  assert.equal(bearingText(-4), '4.0° right');
  assert.equal(bearingText(-0.04), '0.0°');
  assert.equal(bearingText(180), '180.0° left');
  assert.equal(elevationText(38.6), '38.6° up');
  assert.equal(elevationText(-12), '12.0° down');
  assert.equal(elevationText(0.04), '0.0°');
});

// ------------------------------------------------------------------------------------------------ objects

test('dimensionSpec: the line, the corner at the point’s height above the target, the middle, in world meters', () => {
  const S = 144;
  const s = dimensionSpec([10, 20, 5], [40, 60, 25], S);
  assert.deepEqual(s.from, pedroToWorld(S, [10, 20, 5]));
  assert.deepEqual(s.to, pedroToWorld(S, [40, 60, 25]));
  assert.deepEqual(s.corner, pedroToWorld(S, [40, 60, 5]));
  assert.deepEqual(s.mid, pedroToWorld(S, [25, 40, 15]));
  assert.equal(dimensionSpec([1, 2, 3], [1, 2, 3], S), null, 'two points that meet draw nothing');
  assert.equal(dimensionSpec([1, NaN, 3], [1, 2, 3], S), null);
});

test('floorHit: a ray down meets the tile top; level or up does not', () => {
  const s = Math.SQRT1_2;
  const hit = floorHit([0.5, 2, 0], [0, -s, s]);
  near(hit[0], 0.5, 1e-12);
  assert.equal(hit[1], 0);
  near(hit[2], 2, 1e-12);
  assert.equal(floorHit([0, 2, 0], [1, 0, 0]), null);
  assert.equal(floorHit([0, 2, 0], [0, 1, 0]), null);
  assert.equal(floorHit([0, -1, 0], [0, -1, 0]), null, 'a camera under the floor looking down');
});

test('the manual pose: the handle turns, the ring moves with the grab offset and stays on the field', () => {
  const pose = { x: 50, y: 50, heading: Math.PI / 2 };
  const [tx, ty] = manualTip(pose);
  near(tx, 50, 1e-9);
  near(ty, 50 + MANUAL_MARKER.tipIn, 1e-9);
  assert.equal(pickManualHandle(pose, [tx + 1, ty]), 'turn');
  assert.equal(pickManualHandle(pose, [55, 48]), 'move');
  assert.equal(pickManualHandle(pose, [90, 90]), null);
  const turned = dragManualPose(pose, 'turn', [60, 50], 144);
  near(turned.heading, 0, 1e-12, 'points at the drag');
  assert.deepEqual([turned.x, turned.y], [50, 50]);
  assert.equal(dragManualPose(pose, 'turn', [50, 50], 144), pose, 'a turn onto the center keeps the heading');
  const moved = dragManualPose(pose, 'move', [72, 61], 144, [2, 1]);
  assert.deepEqual(moved, { x: 70, y: 60, heading: Math.PI / 2 });
  assert.deepEqual(dragManualPose(pose, 'move', [200, -9], 144), { x: 144, y: 0, heading: Math.PI / 2 }, 'clamped to the field');
});

test('MeasureObjects: the rod spans the line, the legs bend at the corner, the marker sits at the pose; hidden when unset', () => {
  const o = new MeasureObjects({ line: '#2f80ed', marker: '#101010' });
  assert.equal(o.root.name, MEASURE_NODES.root);
  const line = o.root.getObjectByName(MEASURE_NODES.line);
  const marker = o.root.getObjectByName(MEASURE_NODES.marker);
  assert.equal(line.visible, false);
  assert.equal(marker.visible, false);
  const S = 144;
  const spec = o.update({ S, line: { from: [10, 10, 0], to: [10, 40, 40] }, manual: { x: 30, y: 20, heading: Math.PI / 2 } });
  assert.equal(line.visible, true);
  assert.equal(marker.visible, true);
  const [rod, , , legs] = line.children;
  near(rod.scale.y, 50 * WORLD_PER_INCH, 1e-9, 'rod length: a 30-40-50 triangle');
  const pos = legs.geometry.getAttribute('position');
  assert.equal(pos.count, 3, 'point, corner, target');
  near(pos.getY(1), 0, 1e-9, 'the corner is at the point’s height (the floor here)');
  assert.deepEqual(spec.corner, pedroToWorld(S, [10, 40, 0]));
  const want = pedroToWorld(S, [30, 20, 0.3]);
  near(marker.position.x, want[0], 1e-9);
  near(marker.position.z, want[2], 1e-9);
  near(marker.rotation.y, Math.PI / 2, 1e-12, 'the heading is a turn about world +y');
  for (const c of [...line.children, ...marker.children]) assert.equal(c.material.depthTest, false, 'drawn over the field');
  o.recolor({ line: '#ff0000', marker: '#00ff00' });
  assert.equal(rod.material.color.getHexString(), 'ff0000');
  assert.equal(marker.children[0].material.color.getHexString(), '00ff00');
  assert.equal(o.update({ S, line: null, manual: null }), null);
  assert.equal(line.visible, false);
  assert.equal(marker.visible, false);
  o.dispose();
});

test('useMeasureView: Manual is seeded once, a row is chosen and hidden by choosing it again', () => {
  const s = useMeasureView.getState();
  s.setMode('manual', { x: 1, y: 2, heading: 0 });
  assert.deepEqual(useMeasureView.getState().manual, { x: 1, y: 2, heading: 0 });
  useMeasureView.getState().setMode('robot');
  useMeasureView.getState().setMode('manual', { x: 9, y: 9, heading: 1 });
  assert.deepEqual(useMeasureView.getState().manual, { x: 1, y: 2, heading: 0 }, 'the manual pose is kept');
  useMeasureView.getState().toggleRow('a', null);
  assert.equal(useMeasureView.getState().selectedId, 'a');
  useMeasureView.getState().toggleRow('a', 'a');
  assert.equal(useMeasureView.getState().selectedId, null, 'the drawn row again hides the line');
  useMeasureView.setState({ fromId: '', mode: 'robot', manual: null, selectedId: undefined });
});

// ------------------------------------------------------------------------------------------------ wiring

test('the panel: one panels.ts line last, gated audit states, the hook for the view, its own stylesheet', () => {
  const panels = read('src/pages/field3d/panels.ts');
  assert.match(panels, /^import MeasurePanel from '\.\/MeasurePanel';$/m);
  const entries = panels.match(/^ {2}\{ id: '[^']+'.*\},$/gm);
  assert.equal(entries.at(-1), "  { id: 'advantageScope', title: 'AdvantageScope', icon: 'folder', component: AdvantageScopePanel },");
  assert.equal(entries.filter((e) => e.includes('MeasurePanel')).length, 1);
  assert.match(read('src/components/icons.tsx'), /^ {2}route: \(/m, 'the icon exists');
  const panel = read('src/pages/field3d/MeasurePanel.tsx');
  assert.match(panel, /if \(!started \|\| !canvasAuditOn\(\)\) return;/);
  assert.match(panel, /addField3dAuditStates\('s19-measure', states\)/);
  for (const n of ['no pose', 'readout', 'manual pose']) assert.ok(panel.includes(`'Measure: ${n}'`), n);
  assert.match(panel, /^export function useMeasureInScene\(scene: Field3dScene \| null, viewRef: RefObject<HTMLDivElement \| null>\): void \{$/m);
  assert.match(panel, /import '\.\/measure\.css';/);
  assert.ok(!/field3d\.css/.test(panel), 'its own stylesheet');
  // the row buttons and the drag hint show only while a view draws the line
  assert.match(panel, /\{bound && <p className="hint">\{MEASURE_PANEL_TEXT\.drag\}<\/p>\}/);
  assert.match(panel, /\{bound \? \(/);
});

test('no season words in the measure files: targets and names come from the field data and the season pack', () => {
  const pack = JSON.parse(read('shared/seasons/ftc-2026-biobuzz.season.json'));
  const words = new Set([pack.name, pack.id, ...pack.elements.map((e) => e.label), ...Object.values(pack.fieldComponents ?? {}).map((c) => c.label)].filter(Boolean));
  for (const w of [...words]) for (const part of String(w).split(/\s+/)) if (part.length >= 4 && part === part.toUpperCase()) words.add(part);
  for (const f of ['src/field/3d/measure.ts', 'src/field/3d/measureObjects.ts', 'src/pages/field3d/MeasurePanel.tsx']) {
    const src = read(f);
    for (const w of words) assert.ok(!src.toLowerCase().includes(String(w).toLowerCase()), `${f} has no "${w}"`);
  }
});
