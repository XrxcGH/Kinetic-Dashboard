// Plan objects of the 3D field: src/field/3d/{planObjects, shotArc}.ts. Route
// ribbons from samples in both frames (straight and mitered), approximate steps dashed, keep-out extrusion (a rectangle,
// a circle, and a concave outline, either winding) with the 2D rules, the shot arc's endpoints for a known speed, no arc
// without a shooter-exit POI, an aim point, an alliance, a speed, or a pose, the DOM label layout through a placer, and
// the LayerImpl values for the registry ids 'trajectories' and 'keepOuts'. Synthetic fixtures only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import {
  extrudePolygon, hasKeepOuts, hasTrajectories, KEEP_OUT_FLOOR_IN, keepOutPolygon, keepOutSceneFor, keepOutsLayer, keepOutVolumeSpecs, KEEP_OUT_HEIGHT_IN,
  KEEP_OUT_OPACITY, labelCandidates, pathToPedro, placePlanLabels, PLAN_LABEL_PRIO, PLAN_LAYER_IMPLS, planColorsFrom, planLabels,
  planLayerLabels, polygonArea, polygonCentroid, ribbonArrowHead, RIBBON_DEFAULTS, RIBBON_DONE_OPACITY, RIBBON_OPACITY, ribbonVertices,
  routeName, routeRibbonSpecs, trajectoriesLayer, updateKeepOuts, updateTrajectories,
} from '../../src/field/3d/planObjects.ts';
import {
  aimPointFor, allianceAimPoints, buildShotArcObject, dashPolyline, flywheelSpeed, poiLaunchAngleDeg, SHOT_ARC_LABEL, SHOT_ARC_MESSAGES, SHOT_SPEED_TOPICS,
  shooterExitPedro, shooterExitPoi, shotArcColorsFrom, shotArcSpec,
} from '../../src/field/3d/shotArc.ts';
import { LAYER_IDS, LayerRegistry } from '../../src/field/3d/layers.ts';
import { field3dPreset } from '../../src/field/3d/fieldModel.ts';
import { pedroToWorld, WORLD_PER_INCH } from '../../src/field/3d/sceneFrame.ts';
import { pedroHeadingToFrame, pedroPointToFrame, parseRoutePlan } from '../../src/field/routePlan.ts';
import { keepOutLabel } from '../../src/field/projectInfo.ts';
import { MODEL_DEFAULTS, solveSpeed, tpsFor } from '../../src/tuning/trajectory.ts';
import { newPoi } from '../../shared/robot3d.ts';

const S = 141.348;
const F32 = 1e-6; // float32 positions, in meters
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (tol ${tol})`);
const nearVec = (a, b, tol = 1e-9, msg = '') => {
  assert.equal(a.length, b.length, `${msg} length`);
  for (let i = 0; i < a.length; i++) near(a[i], b[i], tol, `${msg}[${i}]`);
};
const vert = (positions, i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
/** A Pedro path [x, y, ...] in the FTC frame. */
const toFtc = (path) => {
  const out = [];
  for (let i = 0; i < path.length; i += 2) out.push(...pedroPointToFrame('ftc', S, path[i], path[i + 1]));
  return out;
};
const COLORS = planColorsFrom({ text: '#f0f0f3', stop: '#e5484d', muted: '#8b8d98', accent: '#3e63dd', warn: '#f5a524' }, { error: '#ff9b3d' });

// ---------------------------------------------------------------------------------------------------------------
// Ribbons
// ---------------------------------------------------------------------------------------------------------------

test('a straight ribbon: left and right of travel, half the width out, lifted, in the world', () => {
  const r = ribbonVertices([10, 20, 40, 20], 'pedro', S);
  const h = RIBBON_DEFAULTS.widthIn / 2;
  const z = RIBBON_DEFAULTS.liftIn;
  assert.deepEqual(r.pedro, [10, 20 + h, 10, 20 - h, 40, 20 + h, 40, 20 - h]);
  assert.equal(r.positions.length, 4 * 3);
  nearVec(vert(r.positions, 0), pedroToWorld(S, [10, 20 + h, z]), F32, 'left start');
  nearVec(vert(r.positions, 3), pedroToWorld(S, [40, 20 - h, z]), F32, 'right end');
  assert.deepEqual(r.indices, [0, 1, 2, 1, 3, 2]);
  near(vert(r.positions, 0)[1], z * WORLD_PER_INCH, F32, 'world y is the lift');
});

test('the same samples in the FTC frame give the same world vertices', () => {
  const pedro = [12, 30, 40, 30, 60, 55, 90, 50, 110, 80];
  const a = ribbonVertices(pedro, 'pedro', S);
  const b = ribbonVertices(toFtc(pedro), 'ftc', S);
  assert.equal(a.positions.length, 5 * 2 * 3);
  nearVec(Array.from(b.positions), Array.from(a.positions), F32, 'world');
  nearVec(b.pedro, a.pedro, 1e-9, 'pedro');
  assert.equal(a.indices.length, 4 * 6);
  nearVec(pathToPedro(toFtc(pedro), 'ftc', S), pedro, 1e-9, 'pathToPedro');
});

test('a corner is mitered so both edges stay half a width out; a hairpin is capped', () => {
  const h = RIBBON_DEFAULTS.widthIn / 2;
  const r = ribbonVertices([0, 0, 10, 0, 10, 10], 'pedro', S);
  // left turn: the left side is inside the corner
  nearVec(r.pedro.slice(4, 8), [10 - h, h, 10 + h, -h], 1e-9, 'corner');
  const hp = ribbonVertices([0, 0, 10, 0, 0, 0.5], 'pedro', S);
  const [lx, ly] = hp.pedro.slice(4, 6);
  assert.ok(Math.hypot(lx - 10, ly) <= h * RIBBON_DEFAULTS.miterLimit + 1e-9, 'hairpin offset capped');
  // repeated samples are dropped; fewer than two points draw nothing
  assert.equal(ribbonVertices([5, 5, 5, 5, 20, 5], 'pedro', S).positions.length, 4 * 3);
  assert.equal(ribbonVertices([5, 5, 5, 5], 'pedro', S).indices.length, 0);
});

test('the arrowhead points along the last segment, tip at the last sample', () => {
  const a = ribbonArrowHead([0, 10, 30, 10], 'pedro', S);
  assert.ok(a);
  const z = RIBBON_DEFAULTS.liftIn + 0.05;
  nearVec(vert(a, 0), pedroToWorld(S, [30, 10, z]), F32, 'tip');
  const base = vert(a, 1);
  assert.ok(base[0] < vert(a, 0)[0], 'base behind the tip (world x grows with Pedro x)');
  const b = ribbonArrowHead(toFtc([0, 10, 30, 10]), 'ftc', S);
  nearVec(Array.from(b), Array.from(a), F32, 'same in FTC');
  assert.equal(ribbonArrowHead([1, 1], 'pedro', S), null);
});

const PLAN = {
  name: 'Close side',
  frame: 'pedro',
  steps: [
    { kind: 'start', pose: [20, 20, 0], label: 'Start' },
    { kind: 'drive', path: [20, 20, 50, 20, 50, 50] },
    { kind: 'drive', path: [50, 50, 80, 50], nominal: true },
    { kind: 'drive', path: [80, 50, 80, 90], error: true },
    { kind: 'score', pose: [80, 90, 0], target: [60, 60], count: 2 },
  ],
};

test('route ribbons: one per drive step, done faded, approximate dashed, flagged with an error band', () => {
  const plan = parseRoutePlan(PLAN);
  assert.ok(plan);
  const specs = routeRibbonSpecs([{ topic: 'Auto/Route', plan, frame: 'pedro', ink: '#3e63dd', current: 2 }], S);
  assert.equal(specs.length, 3);
  assert.deepEqual(specs.map((s) => s.stepIndex), [1, 2, 3]);
  assert.deepEqual(specs.map((s) => s.state), ['done', 'current', 'upcoming']);
  assert.deepEqual(specs.map((s) => s.opacity), [RIBBON_DONE_OPACITY, RIBBON_OPACITY, RIBBON_OPACITY]);
  assert.equal(specs[0].pieces.length, 1);
  // 30 in at 10 on, 6 off: dashes at 0-10 and 16-26
  assert.equal(specs[1].pieces.length, 2);
  assert.ok(specs[1].nominal);
  assert.equal(specs[0].errorBand, null);
  assert.ok(specs[2].errorBand && specs[2].error);
  assert.ok(specs.every((s) => s.arrow && s.color === '#3e63dd'));
  // the same plan in the FTC frame lands on the same field
  const ftc = parseRoutePlan({ ...PLAN, frame: 'ftc', steps: PLAN.steps.map((s) => (s.path ? { ...s, path: toFtc(s.path) } : s)) });
  const b = routeRibbonSpecs([{ topic: 'Auto/Route', plan: ftc, frame: 'ftc', ink: '#3e63dd' }], S);
  nearVec(Array.from(b[0].pieces[0].positions), Array.from(specs[0].pieces[0].positions), F32, 'ftc ribbon');
});

test('dashes run on across corners', () => {
  assert.deepEqual(dashPolyline([0, 0, 10, 0, 10, 10], 2, 4, 2), [[0, 0, 4, 0], [6, 0, 10, 0], [10, 2, 10, 6], [10, 8, 10, 10]]);
  // a dash that spans the corner stays one polyline through it
  assert.deepEqual(dashPolyline([0, 0, 5, 0, 5, 5], 2, 3, 1), [[0, 0, 3, 0], [4, 0, 5, 0, 5, 2], [5, 3, 5, 5]]);
  assert.deepEqual(dashPolyline([0, 0, 0, 0, 0, 1], 3, 4, 2), [[0, 0, 0, 0, 0, 1]]);
  assert.deepEqual(dashPolyline([1, 2], 2, 4, 2), []);
});

// ---------------------------------------------------------------------------------------------------------------
// No-go volumes
// ---------------------------------------------------------------------------------------------------------------

const triArea = (p, [a, b, c]) => Math.abs((p[b][0] - p[a][0]) * (p[c][1] - p[a][1]) - (p[c][0] - p[a][0]) * (p[b][1] - p[a][1])) / 2;
function inside(poly, x, y) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

test('a rectangle extrudes to a closed volume with top and bottom outlines', () => {
  const rect = [[10, 10], [30, 10], [30, 20], [10, 20]];
  const e = extrudePolygon(rect, 0, 8, S);
  assert.equal(e.positions.length, (4 * 2 + 4 * 4) * 3);
  assert.equal(e.capTriangles.length, 2);
  assert.equal(e.indices.length, 2 * 2 * 3 + 4 * 6);
  near(e.capTriangles.reduce((s, t) => s + triArea(rect, t), 0), 200, 1e-9, 'cap area');
  nearVec(vert(e.positions, 4), pedroToWorld(S, [10, 10, 8]), F32, 'top corner');
  assert.equal(e.topEdge.length, 5 * 3);
  nearVec(vert(e.topEdge, 4), vert(e.topEdge, 0), 0, 'top edge closed');
  near(vert(e.topEdge, 2)[1], 8 * WORLD_PER_INCH, F32, 'top edge height');
  near(vert(e.bottomEdge, 1)[1], 0, F32, 'bottom edge on the tiles');
});

test('a concave outline gets no triangle outside it, in either winding', () => {
  // an L: 40 x 40 with a 20 x 20 notch
  const L = [[0, 0], [40, 0], [40, 20], [20, 20], [20, 40], [0, 40]];
  for (const poly of [L, [...L].reverse()]) {
    const e = extrudePolygon(poly, 0, 6, S);
    assert.equal(e.capTriangles.length, poly.length - 2);
    near(e.capTriangles.reduce((s, t) => s + triArea(poly, t), 0), Math.abs(polygonArea(poly)), 1e-9, 'cap area');
    for (const t of e.capTriangles) {
      const cx = (poly[t[0]][0] + poly[t[1]][0] + poly[t[2]][0]) / 3;
      const cy = (poly[t[0]][1] + poly[t[1]][1] + poly[t[2]][1]) / 3;
      assert.ok(inside(poly, cx, cy), `triangle ${t} inside the L`);
    }
    // one wall quad per side
    assert.equal(e.indices.length, (poly.length - 2) * 2 * 3 + poly.length * 6);
  }
  near(polygonArea(L), 1200, 1e-9);
  nearVec(polygonCentroid([[0, 0], [10, 0], [10, 10], [0, 10]]), [5, 5], 1e-9);
});

const AREAS = [
  { id: 'a', name: 'Center structure', poly: [[60, 60], [80, 60], [80, 80], [60, 80]], circle: null, marginIn: 2, alliance: 'both', autoOnly: false, enabled: true },
  { id: 'b', name: 'Blue side', poly: [[100, 10], [130, 10], [130, 40], [110, 25]], circle: null, marginIn: 0, alliance: 'blue', autoOnly: false, enabled: true },
  { id: 'c', name: 'Post', poly: null, circle: { x: 30, y: 100, r: 5 }, marginIn: 1, alliance: 'both', autoOnly: true, enabled: true },
  { id: 'd', name: 'Off area', poly: [[0, 0], [5, 0], [5, 5]], circle: null, marginIn: 0, alliance: 'both', autoOnly: false, enabled: false },
];

test('keep-out volumes follow the 2D rules: off areas skipped, applies now = stop color, labels in words', () => {
  const scene = { areas: AREAS, alliance: 'red', autoNow: false };
  const specs = keepOutVolumeSpecs(scene, S, COLORS);
  assert.deepEqual(specs.map((s) => s.id), ['a', 'b', 'c']);
  assert.deepEqual(specs.map((s) => s.active), [true, false, false]);
  assert.deepEqual(specs.map((s) => s.color), [COLORS.keepOut, COLORS.keepOutOff, COLORS.keepOutOff]);
  assert.deepEqual(specs.map((s) => s.opacity), [KEEP_OUT_OPACITY.active, KEEP_OUT_OPACITY.inactive, KEEP_OUT_OPACITY.inactive]);
  assert.deepEqual(specs.map((s) => s.label), AREAS.slice(0, 3).map(keepOutLabel));
  assert.equal(specs[1].label, 'Blue side · blue only');
  assert.equal(specs[2].polygon.length, 24, 'a circle becomes 24 sides');
  nearVec(specs[0].labelAt, pedroToWorld(S, [70, 70, KEEP_OUT_HEIGHT_IN]), 1e-9, 'label over the centroid');
  // the floor sits just over the tiles (and the field tape), so the floor outline does not fight them
  near(vert(specs[0].volume.bottomEdge, 0)[1], KEEP_OUT_FLOOR_IN * WORLD_PER_INCH, F32, 'floor lift');
  assert.ok(KEEP_OUT_FLOOR_IN > 0.03 && KEEP_OUT_FLOOR_IN < RIBBON_DEFAULTS.liftIn * 0.6, 'over the tape, under the error band');
  // AUTO on: the AUTO-only post applies
  assert.equal(keepOutVolumeSpecs({ ...scene, autoNow: true }, S, COLORS)[2].active, true);
  assert.equal(keepOutPolygon({ poly: [[0, 0], [1, 1]], circle: null }), null);
  assert.deepEqual(keepOutPolygon({ poly: [[0, 0], [4, 0], [4, 4], [0, 0]], circle: null }), [[0, 0], [4, 0], [4, 4]]);
});

test('keepOutSceneFor: none without a project or for another field size', () => {
  const project = { keepOuts: AREAS, fieldSizeIn: S };
  assert.deepEqual(keepOutSceneFor(project, S + 0.4, 'blue', true), { areas: AREAS, alliance: 'blue', autoNow: true });
  assert.equal(keepOutSceneFor({ ...project, fieldSizeIn: 144 }, S, 'red', true), null);
  assert.equal(keepOutSceneFor(null, S, 'red', true), null);
});

// ---------------------------------------------------------------------------------------------------------------
// Shot arc
// ---------------------------------------------------------------------------------------------------------------

const EXIT = { ...newPoi('exit1', 'shooterExit', 'Shooter exit'), xIn: 4, yIn: -2, zIn: 10, pitchDeg: 0 };
const MODEL = { drag: false, efficiency: 0.5, launchAngleDeg: 60 };

function shotInput(over = {}) {
  return {
    pose: { x: 30, y: 30, heading: Math.PI / 2 },
    frame: 'pedro',
    S,
    pois: [newPoi('cam', 'camera', 'Camera'), EXIT],
    presetId: 'biobuzz-2026',
    alliance: 'red',
    topics: {},
    values: {},
    model: MODEL,
    ...over,
  };
}

test('the aim point is the alliance cell whose opening faces up, from the preset data', () => {
  const preset = field3dPreset('biobuzz-2026');
  assert.ok(preset);
  assert.deepEqual(allianceAimPoints(preset, 'red').map((a) => a.cellId), ['red1']);
  assert.deepEqual(allianceAimPoints(preset, 'blue').map((a) => a.cellId), ['blue2']);
  const red1 = preset.cells.find((c) => c.id === 'red1');
  assert.deepEqual(aimPointFor(preset, 'red', [30, 30, 10]).pedro, [...red1.openingCentroid]);
  assert.equal(aimPointFor(preset, 'red', [0, 0], 'blue1').cellId, 'blue1', 'a cell asked for');
  // another season's data without such a cell, and no data at all: no aim point (said, not guessed)
  assert.equal(aimPointFor({ ...preset, cells: preset.cells.map((c) => ({ ...c, openingNormal: [0, 1, 0] })) }, 'red', [0, 0]), undefined);
  assert.equal(aimPointFor(undefined, 'red', [0, 0]), undefined);
  assert.equal(field3dPreset('plain'), undefined);
});

test('the shooter exit is placed at the robot pose; the first visible shooter-exit POI wins', () => {
  // heading pi/2: robot forward = Pedro +y, robot left = Pedro -x
  nearVec(shooterExitPedro(EXIT, 'pedro', S, { x: 30, y: 30, heading: Math.PI / 2 }), [32, 34, 10], 1e-9);
  const hidden = { ...EXIT, id: 'h', name: 'Upper exit', visible: false };
  assert.equal(shooterExitPoi([hidden, EXIT]).id, 'exit1');
  assert.equal(shooterExitPoi([hidden, EXIT], 'h').id, 'h', 'asked for by id');
  assert.equal(shooterExitPoi([hidden, EXIT], 'upper EXIT').id, 'h', 'asked for by name');
  assert.equal(shooterExitPoi([newPoi('c', 'camera')]), undefined);
});

test('the flywheel speed: the topic picked, else measured, else setpoint', () => {
  assert.deepEqual(flywheelSpeed({}, { [SHOT_SPEED_TOPICS.actual]: 1500, [SHOT_SPEED_TOPICS.target]: 1600 }), { topic: SHOT_SPEED_TOPICS.actual, tps: 1500 });
  assert.deepEqual(flywheelSpeed({}, { [SHOT_SPEED_TOPICS.target]: 1600 }), { topic: SHOT_SPEED_TOPICS.target, tps: 1600 });
  assert.deepEqual(flywheelSpeed({}, { 'Launcher/rpm': 900 }, 'Launcher/rpm'), { topic: 'Launcher/rpm', tps: 900 });
  assert.equal(flywheelSpeed({}, { [SHOT_SPEED_TOPICS.actual]: 0 }), null);
  // an encoder that counts backward: the speed is its size
  assert.deepEqual(flywheelSpeed({}, { [SHOT_SPEED_TOPICS.actual]: -1500 }), { topic: SHOT_SPEED_TOPICS.actual, tps: 1500 });
  // by role: a 'measured' topic in the shooter's group
  const topics = { 'Launcher/Rpm': { name: 'Launcher/Rpm', type: 'double', meta: { role: 'measured', group: 'Launcher' } } };
  const r = flywheelSpeed(topics, { 'Launcher/Rpm': 1234 });
  assert.ok(r && r.tps === 1234);
});

test('arc endpoints for a known speed: through the aim point, starting at the shooter exit', () => {
  const exitP = [32, 34, 10];
  const aim = field3dPreset('biobuzz-2026').cells.find((c) => c.id === 'red1').openingCentroid;
  const d = Math.hypot(aim[0] - exitP[0], aim[1] - exitP[1]);
  const m = { ...MODEL_DEFAULTS, ...MODEL, exitHeightIn: exitP[2], targetHeightIn: aim[2] };
  const v = solveSpeed(m, d);
  assert.ok(Number.isFinite(v));
  const tps = tpsFor(m, v);
  const res = shotArcSpec(shotInput({ values: { [SHOT_SPEED_TOPICS.actual]: tps } }));
  assert.ok(res.ok, res.message);
  const a = res.arc;
  assert.equal(a.cellId, 'red1');
  assert.equal(a.speedTopic, SHOT_SPEED_TOPICS.actual);
  near(a.tps, tps, 1e-9);
  near(a.speedInS, v, 1e-6, 'exit speed');
  near(a.launchAngleDeg, 60, 0, 'the model angle (the POI pitch is 0)');
  nearVec(a.exit, exitP, 1e-9, 'exit');
  nearVec(a.points.slice(0, 3), exitP, 1e-9, 'first point');
  nearVec(a.aim, [...aim], 1e-9, 'aim');
  near(a.distanceIn, d, 1e-9);
  near(a.bearing, Math.atan2(aim[1] - exitP[1], aim[0] - exitP[0]), 1e-12, 'bearing');
  nearVec(a.atTarget.slice(0, 2), aim.slice(0, 2), 1e-9, 'at the target distance, on the bearing');
  near(a.atTarget[2], aim[2], 0.15, 'at the aim height (within the simulation step)');
  assert.ok(a.hit);
  assert.equal(a.label, SHOT_ARC_LABEL.hit);
  assert.ok(a.end[2] <= 0 || Math.hypot(a.end[0] - exitP[0], a.end[1] - exitP[1]) >= d * 1.6 + 30 - 1, 'ends at the floor or the end of the simulation');
  // every point is on the vertical plane through the exit and the aim point
  for (let i = 0; i < a.points.length; i += 3) {
    const cross = (a.points[i] - exitP[0]) * (aim[1] - exitP[1]) - (a.points[i + 1] - exitP[1]) * (aim[0] - exitP[0]);
    near(cross / d, 0, 1e-6, `point ${i / 3} on the bearing`);
  }
  nearVec(Array.from(a.world.slice(0, 3)), pedroToWorld(S, exitP), F32, 'world start');
  nearVec(a.aimWorld, pedroToWorld(S, [...aim]), 1e-9, 'aim in the world');
  // a POI pitched up sets the launch angle
  const pitched = shotArcSpec(shotInput({ pois: [{ ...EXIT, pitchDeg: 45 }], values: { [SHOT_SPEED_TOPICS.actual]: tps } }));
  assert.ok(pitched.ok && pitched.arc.launchAngleDeg === 45);
  // an explicit direction wins over the pitch; one that does not point up leaves the model's angle
  near(poiLaunchAngleDeg({ ...EXIT, pitchDeg: 10, direction: [1, 0, 1] }), 45, 1e-9, 'direction');
  assert.equal(poiLaunchAngleDeg({ ...EXIT, pitchDeg: 30, direction: [1, 0, -0.2] }), null);
  assert.equal(poiLaunchAngleDeg({ ...EXIT, pitchDeg: -5 }), null);
  // too slow: it misses, said in the label
  const slow = shotArcSpec(shotInput({ values: { [SHOT_SPEED_TOPICS.actual]: tps * 0.6 } }));
  assert.ok(slow.ok && !slow.arc.hit && slow.arc.label === SHOT_ARC_LABEL.miss);
});

test('the same shot in the FTC frame lands in the same place', () => {
  const values = { [SHOT_SPEED_TOPICS.target]: 1500 };
  const a = shotArcSpec(shotInput({ values }));
  const [fx, fy] = pedroPointToFrame('ftc', S, 30, 30);
  const b = shotArcSpec(shotInput({ values, frame: 'ftc', pose: { x: fx, y: fy, heading: pedroHeadingToFrame('ftc', Math.PI / 2) } }));
  assert.ok(a.ok && b.ok);
  nearVec(Array.from(b.arc.world), Array.from(a.arc.world), F32, 'world');
  nearVec(b.arc.aim.slice(0, 2), pedroPointToFrame('ftc', S, a.arc.aim[0], a.arc.aim[1]), 1e-9, 'aim in FTC');
  near(b.arc.bearing, pedroHeadingToFrame('ftc', a.arc.bearing), 1e-12, 'bearing in FTC');
});

test('no arc without a shooter-exit POI, an aim point, an alliance, a speed, or a pose', () => {
  const values = { [SHOT_SPEED_TOPICS.actual]: 1500 };
  const cases = [
    [{ pois: [newPoi('cam', 'camera')], values }, 'noShooterExit'],
    [{ pois: [], values }, 'noShooterExit'],
    [{ presetId: 'plain', values }, 'noAimPoint'],
    [{ presetId: 'some-other-season', values }, 'noAimPoint'],
    [{ alliance: null, values }, 'noAlliance'],
    [{ values: {} }, 'noSpeed'],
    [{ pose: null, values }, 'noPose'],
  ];
  // the shooter exit right under the aim point (the exit is 2 in right and 4 in ahead of the pose at heading pi/2)
  const red1 = field3dPreset('biobuzz-2026').cells.find((c) => c.id === 'red1').openingCentroid;
  cases.push([{ pose: { x: red1[0] - 2, y: red1[1] - 4, heading: Math.PI / 2 }, values }, 'tooClose']);
  for (const [over, reason] of cases) {
    const r = shotArcSpec(shotInput(over));
    assert.equal(r.ok, false, reason);
    assert.equal(r.reason, reason);
    assert.equal(r.message, SHOT_ARC_MESSAGES[reason]);
  }
});

test('the arc object: a solid tube when it goes in, dashed when it misses, and the aim marker', () => {
  const colors = shotArcColorsFrom({ accent: '#3e63dd', warn: '#f5a524' });
  const hit = shotArcSpec(shotInput({ values: { [SHOT_SPEED_TOPICS.actual]: 1500 } }));
  assert.ok(hit.ok);
  const g = buildShotArcObject({ ...hit.arc, hit: true, label: SHOT_ARC_LABEL.hit }, colors);
  assert.equal(g.children.filter((c) => c.name.startsWith('field3d.shotArc.dash')).length, 1);
  assert.ok(g.getObjectByName('field3d.shotArc.aim'));
  assert.equal(g.userData.label, SHOT_ARC_LABEL.hit);
  const miss = buildShotArcObject({ ...hit.arc, hit: false, label: SHOT_ARC_LABEL.miss }, colors);
  assert.ok(miss.children.filter((c) => c.name.startsWith('field3d.shotArc.dash')).length > 1, 'dashed');
  assert.equal(miss.getObjectByName('field3d.shotArc.aim').material.color.getHexString(), 'f5a524');
});

// ---------------------------------------------------------------------------------------------------------------
// Labels and layers
// ---------------------------------------------------------------------------------------------------------------

function planInput(over = {}) {
  return {
    S,
    routes: [{ topic: 'Auto/Route', plan: parseRoutePlan(PLAN), frame: 'pedro', ink: '#3e63dd', current: 2 }],
    keepOuts: { areas: AREAS, alliance: 'red', autoNow: false },
    shot: shotInput({ values: { [SHOT_SPEED_TOPICS.actual]: 1500 } }),
    colors: COLORS,
    ...over,
  };
}

test('plan labels: route name, current step, each no-go area, and the shot arc, with priorities', () => {
  const labels = planLabels(planInput());
  assert.deepEqual(labels.map((l) => l.kind), ['route', 'step', 'keepOut', 'keepOut', 'keepOut', 'shot']);
  assert.deepEqual(labels.filter((l) => l.kind === 'keepOut').map((l) => l.color), [COLORS.keepOutLabel, COLORS.keepOutOff, COLORS.keepOutOff], 'never the stop color, which reads as Red');
  assert.equal(labels[0].text, 'Close side');
  assert.match(labels[1].text, /^Step 3 · /);
  assert.deepEqual(labels.map((l) => l.prio), ['route', 'step', 'keepOut', 'keepOut', 'keepOut', 'shot'].map((k) => PLAN_LABEL_PRIO[k]));
  assert.equal(routeName({ topic: 'Auto/Left', plan: { steps: [] } }), 'Left');
});

test('placePlanLabels lays out through the placer with readableInk, and skips labels behind the camera', () => {
  const asked = [];
  const placer = {
    label(s) {
      asked.push(s);
      const [x, y] = s.cands[0];
      s.draw({ x, y, w: s.w, h: s.h }, false);
    },
  };
  const inks = [];
  const labels = [
    { id: 'a', kind: 'keepOut', text: 'Post', at: [0, 0, 0], color: '#e5484d', prio: 35 },
    { id: 'b', kind: 'route', text: 'Close side', at: [0, 0, 5], color: '#3e63dd', prio: 50 },
  ];
  const placed = placePlanLabels(labels, {
    placer,
    readableInk: (c, bg, ink) => (inks.push([c, bg, ink]), `ink(${c})`),
    project: (w) => (w[2] > 1 ? null : [100, 80]),
    measure: (t) => ({ w: t.length * 7, h: 16 }),
    bg: '#111111',
    ink: '#eeeeee',
  });
  assert.equal(asked.length, 1, 'the one behind the camera is left out');
  assert.equal(asked[0].prio, 35);
  assert.equal(asked[0].group, 'field3d:keepOut');
  assert.deepEqual(asked[0].cands, labelCandidates(100, 80, 28, 16));
  assert.deepEqual(inks, [['#e5484d', '#111111', '#eeeeee']]);
  assert.deepEqual(placed, [{ id: 'a', kind: 'keepOut', text: 'Post', x: 86, y: 58, w: 28, h: 16, ink: 'ink(#e5484d)', bg: '#111111', border: '#e5484d' }]);
});

test('the LayerImpl values for the registry ids trajectories and keepOuts', () => {
  assert.deepEqual(Object.keys(PLAN_LAYER_IMPLS), ['trajectories', 'keepOuts']);
  for (const id of Object.keys(PLAN_LAYER_IMPLS)) assert.ok(LAYER_IDS.includes(id), id);
  assert.equal(PLAN_LAYER_IMPLS.trajectories, trajectoriesLayer);
  assert.equal(PLAN_LAYER_IMPLS.keepOuts, keepOutsLayer);

  // nothing to draw yet: the builders return null and the registry asks again
  const empty = planInput({ routes: [], keepOuts: null, shot: null });
  assert.equal(hasTrajectories(empty), false);
  assert.equal(hasKeepOuts(empty), false);
  const reg = new LayerRegistry({ plan: empty }, { impls: PLAN_LAYER_IMPLS });
  assert.equal(reg.isAvailable('trajectories'), true);
  assert.equal(reg.object('trajectories'), null);
  assert.equal(reg.object('keepOuts'), null);

  // data arrives: both build
  assert.equal(reg.update({ plan: planInput() }), true);
  const traj = reg.object('trajectories');
  const ko = reg.object('keepOuts');
  assert.ok(traj && ko);
  assert.equal(traj.userData.layerId, 'trajectories');
  assert.equal(ko.userData.layerId, 'keepOuts');
  assert.ok(traj.getObjectByName('field3d.ribbons').children.length >= 3);
  assert.ok(traj.getObjectByName('field3d.shotArc'));
  assert.equal(ko.children.length, 3, 'three enabled areas');
  assert.ok(ko.getObjectByName('field3d.keepOut.a.floor'), 'an area that applies is outlined on the floor');
  assert.equal(ko.getObjectByName('field3d.keepOut.b.floor'), undefined, 'one that does not is not');
  assert.equal(ko.getObjectByName('field3d.keepOut.a.top').material.isLineDashedMaterial, true, 'dashed top edge');
  assert.deepEqual(planLayerLabels(ko).map((l) => l.id), ['keepOut:a', 'keepOut:b', 'keepOut:c']);
  assert.deepEqual(planLayerLabels(traj).map((l) => l.kind), ['route', 'step', 'shot']);

  // the same inputs again: nothing changes; a new step does
  assert.equal(updateTrajectories(traj, planInput()), false, 'parseRoutePlan caches the plan, so the key holds');
  assert.equal(updateKeepOuts(ko, planInput({ keepOuts: { areas: AREAS, alliance: 'red', autoNow: false } })), false);
  // a fractional progress value within the same step changes nothing
  assert.equal(updateTrajectories(traj, { ...planInput(), routes: [{ ...planInput().routes[0], current: 2.5 }] }), false);
  assert.equal(updateTrajectories(traj, { ...planInput(), routes: [{ ...planInput().routes[0], current: 3 }] }), true);

  reg.dispose();
  assert.equal(traj.parent, null);
  assert.equal(ko.parent, null);
});

test('a group updated with empty inputs keeps nothing', () => {
  const g = new Group();
  updateTrajectories(g, planInput());
  assert.ok(g.getObjectByName('field3d.ribbons').children.length > 0);
  assert.equal(updateTrajectories(g, planInput({ routes: [], shot: null })), true);
  assert.equal(g.getObjectByName('field3d.ribbons').children.length, 0);
  assert.equal(g.getObjectByName('field3d.shot').children.length, 0);
});
