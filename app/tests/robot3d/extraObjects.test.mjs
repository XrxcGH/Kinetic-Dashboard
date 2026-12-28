// The further object types of the 3D Field page's Objects list:
// app/src/field/3d/extraObjects.ts and the six types appended to objectTypes.ts. The pure parts (the piece stride rule,
// piece, point, tag, and tag-id parsing, the heatmap bins, the piece model and its season defaults, and the functions
// G47's binding calls), then the drawers through ObjectList.sync: pieces drawn with one instanced mesh in the topic's
// frame (Pedro or FTC) and rebuilt only on a capacity tier change, a 3D trajectory's tube and end ball, vision lines from
// the camera point to the field's tags, AprilTags facing out of the printed face (the Camera check's convention), the
// heatmap texture, and axes. Also the page wiring and the generic-name rule. Synthetic topics and made-up elements only.
// Run: npm test
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const APP = join(here, '..', '..');
const read = (rel) => readFileSync(join(APP, rel), 'utf8').replace(/\r\n/g, '\n');
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (tol ${tol})`);
const nearVec = (a, b, tol = 1e-9, msg = '') => {
  assert.equal(a.length, b.length, `${msg} length`);
  for (let i = 0; i < a.length; i++) near(a[i], b[i], tol, `${msg}[${i}]`);
};

// localStorage stand-in (the piece settings and the Objects list read it at load)
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
  clear: () => storage.clear(),
  key: (i) => [...storage.keys()][i] ?? null,
  get length() {
    return storage.size;
  },
};

const X = await import('../../src/field/3d/extraObjects.ts');
const T = await import('../../src/field/3d/objectTypes.ts');
const O = await import('../../src/field/3d/objectObjects.ts');
const St = await import('../../src/field/3d/objectStore.ts');
const F = await import('../../src/field/3d/sceneFrame.ts');
const { layoutCheckTags } = await import('../../src/field/3d/cameraCheck.ts');
const { quaternionFromFacing } = await import('../../src/field/tagLayouts.ts');

const S = 144;
const k = F.WORLD_PER_INCH;
/** Made-up season elements (not any real game's). */
const ELEMENTS = [
  { id: 'ball', label: 'BALL', diameterIn: 3, colorName: 'yellow' },
  { id: 'cube', label: 'CUBE', colorName: 'alliance color' },
];
const num = (name, meta) => ({ name, type: 'double[]', writable: false, ...(meta ? { meta } : {}) });
const TOPICS = {
  'Field/Robot': { name: 'Field/Robot', type: 'double[]', writable: false, kind: 'pose' },
  'Field/Pieces/ball': num('Field/Pieces/ball'),
  'Field/Pieces/cube/Red': num('Field/Pieces/cube/Red', { frame: 'ftc' }),
  'Field/Shots/Arc': num('Field/Shots/Arc'),
  'Front/tags': num('Front/tags', { role: 'tagIds', group: 'Front' }),
  'Field/Tags': num('Field/Tags', { frame: 'ftc' }),
  'Odo/Pose7': num('Odo/Pose7'),
};
const MAIN = { pose: { x: 72, y: 72, heading: 0 }, frame: 'pedro' };
const input = (values, extra, more = {}) => ({ topics: TOPICS, values, S, frame: 'pedro', main: MAIN, extra, ...more });
const entry = (id, type, topic, more = {}) => ({ id, type, topic, label: `${type} ${id}`, color: St.OBJECT_PALETTE[0].hex, icon: 'record', visible: true, robotId: null, ...more });
/** Instance matrices are Float32: compare them to about a micrometer. */
const F32 = 1e-6;
const col = (arr, at, c) => [arr[at + c * 4], arr[at + c * 4 + 1], arr[at + c * 4 + 2]];
const len = (v) => Math.hypot(v[0], v[1], v[2]);

beforeEach(() => {
  storage.clear();
  X.usePieceSettings.setState({ byId: {} });
});

// ------------------------------------------------------------------------------------------------ the stride rule

test('piece stride: meta.stride, then a struct name, then the length (both multiples: 7 only with unit quaternions)', () => {
  const s = (v, meta) => T.pieceStride(num('P', meta), v);
  assert.equal(s([1, 2, 3, 4, 5, 6, 7], { stride: 3 }), 3, 'meta.stride wins');
  assert.equal(s([1, 2, 3], { stride: 7 }), 7);
  assert.equal(s([], { struct: 'struct:Pose3d[]' }), 7, 'a struct name');
  assert.equal(s([], { struct: 'Translation3d[]' }), 3);
  assert.equal(s([1, 2, 3, 4, 5, 6]), 3, 'a multiple of 3 only');
  assert.equal(s([1, 2, 3, 1, 0, 0, 0]), 7, 'a multiple of 7 only');
  const unitQ = [1, 2, 3, 1, 0, 0, 0, 4, 5, 6, 0.7071068, 0, 0, 0.7071068, 7, 8, 9, 0, 0, 1, 0];
  assert.equal(s(unitQ), 7, '21 numbers with unit quaternions: three oriented pieces');
  assert.equal(s(Array.from({ length: 21 }, (_, i) => i + 1)), 3, '21 numbers without: seven pieces');
  assert.equal(s([]), 3, 'empty: no pieces');
  assert.equal(s([1, 2, 3, 4, 5, 6, 7, 8]), null, 'eight numbers fit neither');
  assert.equal(T.pieceStride(undefined, undefined), 3, 'no value yet');
});

test('readers: pieces (3 and 7), points, tag poses, tag ids, and a 3D pose; a trailing partial item is left out', () => {
  assert.deepEqual(X.parsePieces(num('P'), [1, 2, 3, 4, 5, 6, 9, 9]), { stride: 3, pieces: [{ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }] });
  assert.deepEqual(X.parsePieces(num('P', { stride: 7 }), [1, 2, 3, 1, 0, 0, 0, 5]), { stride: 7, pieces: [{ x: 1, y: 2, z: 3, q: [1, 0, 0, 0] }] });
  assert.deepEqual(X.parsePieces(num('P'), 'nope').pieces, []);
  assert.deepEqual(X.arcPoints([1, 2, 3, 4, 5, 6, 7]), [[1, 2, 3], [4, 5, 6]]);
  assert.deepEqual(X.arcPoints([]), []);
  assert.deepEqual(X.parseTagPoses([7, 1, 2, 3, 1, 0, 0, 0, 9]), [{ id: 7, x: 1, y: 2, z: 3, qw: 1, qx: 0, qy: 0, qz: 0 }]);
  assert.deepEqual(X.visionTagIds([12, 14, 12, 3.5, -1]), [12, 14], 'whole ids once each');
  assert.deepEqual(X.visionTagIds(['5', ' 6 ']), [5, 6], 'digit strings (a string[] tags topic)');
  assert.deepEqual(X.visionTagIds(null), []);
  assert.deepEqual(X.pose3dOf([1, 2, 3, 1, 0, 0, 0]), { x: 1, y: 2, z: 3, q: [1, 0, 0, 0] });
  assert.equal(X.pose3dOf([1, 2, 3]), null);
});

test('the type checks of the six new types, with reasons in words', () => {
  const fit = (type, topic, value, info = num(topic)) => T.checkObjectTopic(type, topic, info, value);
  assert.ok(fit('gamePieces', 'P', [1, 2, 3, 4, 5, 6]).ok);
  assert.ok(fit('gamePieces', 'P', [1, 2, 3, 1, 0, 0, 0]).ok);
  assert.ok(fit('gamePieces', 'P', []).ok, 'no pieces now');
  assert.equal(fit('gamePieces', 'P', [1, 2, 3, 4]).reason, 'P is a list of 4 numbers, and game pieces needs a number list with three numbers per piece (x, y, and z in inches) or seven (x, y, z, then the quaternion w, x, y, and z).');
  assert.ok(fit('trajectory3d', 'A', [0, 0, 0, 1, 1, 1]).ok);
  assert.ok(!fit('trajectory3d', 'A', [0, 0]).ok);
  assert.ok(fit('visionTargets', 'V', [3, 4]).ok);
  assert.ok(fit('visionTargets', 'V', ['3', '4'], { name: 'V', type: 'string[]', writable: false }).ok);
  assert.ok(!fit('visionTargets', 'V', [3.5]).ok, 'ids are whole numbers');
  assert.ok(fit('aprilTags', 'G', [7, 0, 0, 5, 1, 0, 0, 0]).ok);
  assert.ok(!fit('aprilTags', 'G', [7, 0, 0, 5, 2, 0, 0, 0]).ok, 'a quaternion that is not a unit one');
  assert.ok(!fit('aprilTags', 'G', [7.5, 0, 0, 5, 1, 0, 0, 0]).ok, 'a whole id');
  assert.ok(fit('heatmap', 'Field/Robot', [1, 2, 0], TOPICS['Field/Robot']).ok);
  assert.ok(fit('axes', 'Field/Robot', [1, 2, 0], TOPICS['Field/Robot']).ok);
  assert.ok(fit('axes', 'Odo/Pose7', [1, 2, 3, 1, 0, 0, 0]).ok, 'a 3D pose');
  assert.match(fit('axes', 'A', 'IDLE', { name: 'A', type: 'string', writable: false }).reason, /^A is text, and axes needs a pose topic/);
  // a saved list keeps the new types on load (registered in objectTypes.ts itself)
  assert.equal(St.objectsFromSaved([{ id: 'obj-1', type: 'gamePieces', topic: 'Field/Pieces/ball' }, { id: 'obj-2', type: 'trajectory3d', topic: 'Field/Shots/Arc' }]).length, 2);
});

// ------------------------------------------------------------------------------------------------ heatmap bins

test('heatmap bins: Pedro or FTC points into cells over the field, off-field points left out, the busiest cell and its alpha', () => {
  const cell = S / X.HEATMAP_CELLS;
  const pts = [
    { x: 1, y: 1 },
    { x: 2, y: 2 },
    { x: 143, y: 1 },
    { x: -5, y: 10 },
    { x: 150, y: 3 },
  ];
  const b = X.heatmapBins(pts, 'pedro', S);
  assert.equal(b.counts.length, X.HEATMAP_CELLS * X.HEATMAP_CELLS);
  assert.equal(b.counts[0], 2, 'the corner cell (row 0 = Pedro y 0)');
  assert.equal(b.counts[X.HEATMAP_CELLS - 1], 1, 'the far end of row 0');
  assert.equal(b.counts.reduce((a, c) => a + c, 0), 3, 'two points off the field');
  assert.equal(b.max, 2);
  assert.equal(b.hottest, 0);
  // FTC (0, 0) is the field center: Pedro (72, 72)
  const f = X.heatmapBins([{ x: 0, y: 0 }], 'ftc', S);
  const c = Math.floor(72 / cell);
  assert.equal(f.hottest, c * X.HEATMAP_CELLS + c);
  assert.equal(X.heatmapBins([], 'pedro', S).hottest, -1);
  assert.equal(X.heatmapAlpha(0, 5), 0);
  near(X.heatmapAlpha(5, 5), X.HEATMAP_ALPHA.max);
  near(X.heatmapAlpha(1, 4), X.HEATMAP_ALPHA.min + (X.HEATMAP_ALPHA.max - X.HEATMAP_ALPHA.min) * 0.5);
  const px = X.heatmapPixels(b, '#2f80ed');
  assert.deepEqual([...px.slice(0, 4)], [0x2f, 0x80, 0xed, Math.round(255 * X.HEATMAP_ALPHA.max)]);
  assert.equal(px[4 * 5 + 3], 0, 'an empty cell is clear');
});

// ------------------------------------------------------------------------------------------------ piece models

test('the element a topic names, its color, and the piece model: the object\'s, then the settings, then the season, then the default', () => {
  assert.deepEqual(X.pieceRefFromTopic('Field/Pieces/cube/Red', ELEMENTS), { elementId: 'cube', alliance: 'red' });
  assert.deepEqual(X.pieceRefFromTopic('Log/Field/Pieces/BALL', ELEMENTS), { elementId: 'ball', alliance: null }, 'any root, any case');
  assert.deepEqual(X.pieceRefFromTopic('Field/Pieces/widget/Blue', ELEMENTS), { elementId: 'widget', alliance: 'blue' }, 'an id the season does not have is kept');
  assert.deepEqual(X.pieceRefFromTopic('Vision/ball', ELEMENTS), { elementId: 'ball', alliance: null }, 'any part that is an element id');
  assert.deepEqual(X.pieceRefFromTopic('Sim/Things', ELEMENTS), { elementId: null, alliance: null });
  assert.equal(X.elementColor(ELEMENTS[0], null), X.PIECE_COLOR_NAMES.yellow);
  assert.equal(X.elementColor(ELEMENTS[1], 'blue'), X.PIECE_COLOR_NAMES.blue, 'alliance color takes the alliance');
  assert.equal(X.elementColor(ELEMENTS[1], null), null, 'alliance color without an alliance');
  assert.equal(X.elementColor({ colorName: 'bright green' }, null), X.PIECE_COLOR_NAMES.green);
  assert.equal(X.elementColor({ colorName: 'teal' }, null), null);

  const ctx = (pieceSettings = {}) => X.extraObjectContext({ elements: ELEMENTS, pieceSettings });
  const ball = { id: 'obj-1', topic: 'Field/Pieces/ball' };
  assert.deepEqual(X.resolvePieceModel(ball, ctx()), { element: ELEMENTS[0], alliance: null, diameterIn: 3, sizeFrom: 'season' });
  assert.equal(X.resolvePieceModel(ball, ctx({ 'obj-1': { topic: 'Field/Pieces/ball', diameterIn: 5 } })).diameterIn, 5);
  assert.equal(X.resolvePieceModel(ball, ctx({ 'obj-1': { topic: 'Other/Topic', diameterIn: 5 } })).diameterIn, 3, 'settings made for another topic do not apply');
  assert.deepEqual(X.resolvePieceModel(ball, ctx({ 'obj-1': { topic: 'Field/Pieces/ball', elementId: null } })), { element: null, alliance: null, diameterIn: X.DEFAULT_PIECE_DIAMETER_IN, sizeFrom: 'default' });
  assert.equal(X.resolvePieceModel(ball, ctx({ 'obj-1': { topic: 'Field/Pieces/ball', diameterIn: 500 } })).diameterIn, 3, 'a diameter out of range is not used');
  const auto = { id: 'auto:x', topic: 'Sim/Things', piece: { elementId: 'cube', alliance: 'red' } };
  assert.deepEqual(X.resolvePieceModel(auto, ctx()), { element: ELEMENTS[1], alliance: 'red', diameterIn: X.DEFAULT_PIECE_DIAMETER_IN, sizeFrom: 'default' });
  const upper = { id: 'auto:y', topic: 'Field/Pieces/BALL', piece: { elementId: 'BALL', alliance: null } };
  assert.equal(X.resolvePieceModel(upper, ctx()).element, ELEMENTS[0], 'an element id in any case (G47)');
  assert.equal(X.createPieceObject({ topic: 'T', elementId: 'Ball', elements: ELEMENTS }).piece.elementId, 'ball', 'the season id is kept');
  assert.equal(X.pieceDiameterProblem('2.5'), '');
  assert.equal(X.pieceDiameterProblem('0'), 'Use a diameter from 0.25 to 48 inches.');
  assert.equal(X.pieceDiameterProblem(''), 'Use a diameter from 0.25 to 48 inches.');
  assert.deepEqual([0, 64, 65, 512, 513, 99999].map(X.pieceCapacity), [64, 64, 512, 512, 4096, 32768]);
});

test('the piece settings are kept on this computer, per object and topic', () => {
  const st = () => X.usePieceSettings.getState();
  st().set('obj-1', 'Field/Pieces/ball', { diameterIn: 2.5 });
  st().set('obj-1', 'Field/Pieces/ball', { elementId: null });
  assert.deepEqual(st().byId['obj-1'], { topic: 'Field/Pieces/ball', diameterIn: 2.5, elementId: null });
  assert.deepEqual(JSON.parse(storage.get(X.PIECE_SETTINGS_KEY)), st().byId);
  st().set('obj-1', 'Field/Pieces/ball', { diameterIn: null, elementId: undefined });
  assert.deepEqual(st().byId['obj-1'], { topic: 'Field/Pieces/ball' });
  st().set('obj-1', 'Another', { diameterIn: 1 });
  assert.deepEqual(st().byId['obj-1'], { topic: 'Another', diameterIn: 1 }, 'a new topic starts over');
  st().forget('obj-1');
  assert.deepEqual(st().byId, {});
  assert.deepEqual(X.pieceSettingsFromSaved({ a: { topic: 'T', diameterIn: 99, elementId: 'ball' }, b: 'x', c: { diameterIn: 2 } }), { a: { topic: 'T', elementId: 'ball' } });
  assert.deepEqual(X.pieceSettingsFromSaved([1]), {});
});

// ------------------------------------------------------------------------------------------------ G47's functions

test('G47: createPieceObject and createArcObject make objects the list draws without the panel', () => {
  const p = X.createPieceObject({ topic: 'Log/Field/Pieces/cube/Blue', elements: ELEMENTS });
  assert.deepEqual(p, {
    id: 'auto:gamePieces:Log/Field/Pieces/cube/Blue',
    type: 'gamePieces',
    topic: 'Log/Field/Pieces/cube/Blue',
    label: 'CUBE (Blue)',
    color: X.PIECE_COLOR_NAMES.blue,
    icon: 'record',
    visible: true,
    robotId: null,
    piece: { elementId: 'cube', alliance: 'blue' },
  });
  const q = X.createPieceObject({ topic: 'Field/Pieces/ball', elementId: 'ball', alliance: null, elements: ELEMENTS, diameterIn: 6, id: 'p1' });
  assert.equal(q.id, 'p1');
  assert.equal(q.color, X.PIECE_COLOR_NAMES.yellow);
  assert.equal(X.resolvePieceModel(q, X.extraObjectContext({ elements: ELEMENTS })).diameterIn, 6);
  const bare = X.createPieceObject({ topic: 'Field/Pieces/widget/Red' });
  assert.equal(bare.label, 'widget (Red)');
  assert.equal(bare.color, X.DEFAULT_PIECE_COLOR);
  const a = X.createArcObject({ topic: 'Field/Shots/Predicted' });
  assert.deepEqual(a, { id: 'auto:trajectory3d:Field/Shots/Predicted', type: 'trajectory3d', topic: 'Field/Shots/Predicted', label: 'Predicted', color: X.DEFAULT_ARC_COLOR, icon: 'rocket', visible: true, robotId: null });
  assert.equal(X.createArcObject({ topic: 'T', color: '#EB5757' }).color, '#eb5757');
  assert.deepEqual(X.EXTRA_OBJECT_TYPE_IDS.map((id) => T.objectType(id)?.id), [...X.EXTRA_OBJECT_TYPE_IDS], 'every id is a registered type');
  for (const id of X.EXTRA_OBJECT_TYPE_IDS) assert.equal(X.createExtraObject(id, 'A/B').icon, T.objectType(id).icon);
});

// ------------------------------------------------------------------------------------------------ the drawers

test('the drawers are registered for each new type', () => {
  for (const id of X.EXTRA_OBJECT_TYPE_IDS) {
    const draw = T.objectType(id).draw;
    assert.equal(O.OBJECT_DRAWERS[draw], X.EXTRA_OBJECT_DRAWERS[draw], id);
    assert.ok(O.drawerOf({ type: id }), id);
  }
});

test('game pieces: one instanced sphere mesh, centers in the topic\'s frame, the radius from the model; rebuilt only on a tier change', () => {
  const list = new O.ObjectList();
  const extra = X.extraObjectContext({ elements: ELEMENTS });
  const e = [entry('obj-1', 'gamePieces', 'Field/Pieces/ball'), entry('obj-2', 'gamePieces', 'Field/Pieces/cube/Red')];
  list.sync(e, input({ 'Field/Pieces/ball': [72, 72, 1.5, 10, 20, 1.5], 'Field/Pieces/cube/Red': [0, 0, 2] }, extra));
  const ball = list.objectOf('obj-1');
  assert.equal(ball.isInstancedMesh, true);
  assert.equal(ball.count, 2);
  const arr = ball.instanceMatrix.array;
  const r = 1.5 * k;
  nearVec(col(arr, 0, 3), [0, 1.5 * k, 0], F32, 'Pedro (72, 72) is the field center');
  nearVec(col(arr, 16, 3), F.frameToWorld('pedro', S, [10, 20, 1.5]), F32);
  near(len(col(arr, 0, 0)), r, F32, 'the season diameter 3 in');
  // the FTC topic: (0, 0) is the field center too; the default diameter
  const cube = list.objectOf('obj-2');
  nearVec(col(cube.instanceMatrix.array, 0, 3), [0, 2 * k, 0], F32);
  near(len(col(cube.instanceMatrix.array, 0, 0)), (X.DEFAULT_PIECE_DIAMETER_IN / 2) * k, F32);
  // a value within the same tier moves the instances only; past it the mesh is rebuilt larger
  const many = (n) => Array.from({ length: n }, (_, i) => [(i % 12) * 12, Math.floor(i / 12) * 6, 2]).flat();
  list.sync(e, input({ 'Field/Pieces/ball': many(60), 'Field/Pieces/cube/Red': [] }, extra));
  assert.equal(list.objectOf('obj-1'), ball, 'same tier, same mesh');
  assert.equal(list.objectOf('obj-2').visible, false, 'no pieces: hidden');
  let freed = false;
  ball.addEventListener('dispose', () => (freed = true));
  list.sync(e, input({ 'Field/Pieces/ball': many(300), 'Field/Pieces/cube/Red': [] }, extra));
  const big = list.objectOf('obj-1');
  assert.notEqual(big, ball);
  assert.ok(freed, 'the old instanced mesh is freed with its material');
  assert.equal(big.count, 300, 'hundreds of pieces in one draw');
  assert.equal(big.instanceMatrix.count, 512);
  // a quaternion piece is turned: a quarter turn about z takes x to Pedro +y (world -z)
  const h = Math.SQRT1_2;
  list.sync([entry('obj-1', 'gamePieces', 'Field/Pieces/ball')], input({ 'Field/Pieces/ball': [72, 72, 2, h, 0, 0, h] }, extra));
  nearVec(col(list.objectOf('obj-1').instanceMatrix.array, 0, 0), [0, 0, -r], F32);
  // settings change the radius (a rebuild: the size is part of what it is built from)
  const withSize = X.extraObjectContext({ elements: ELEMENTS, pieceSettings: { 'obj-1': { topic: 'Field/Pieces/ball', diameterIn: 8 } } });
  list.sync([entry('obj-1', 'gamePieces', 'Field/Pieces/ball')], input({ 'Field/Pieces/ball': [72, 72, 4] }, withSize));
  near(len(col(list.objectOf('obj-1').instanceMatrix.array, 0, 0)), 4 * k, F32);
  list.dispose();
});

test('a 3D trajectory: a tube through the points and a ball at the last one; one point a ball; an empty list nothing', () => {
  const list = new O.ObjectList();
  const e = [entry('obj-1', 'trajectory3d', 'Field/Shots/Arc')];
  list.sync(e, input({ 'Field/Shots/Arc': [72, 72, 10, 80, 72, 30, 90, 72, 10] }));
  const g = list.objectOf('obj-1');
  assert.deepEqual(g.children.map((c) => c.name), ['field3d.object.obj-1.tube', 'field3d.object.obj-1.end']);
  nearVec(g.children[1].position.toArray(), F.frameToWorld('pedro', S, [90, 72, 10]), 1e-12);
  const label = list.labels()[0];
  near(label.at[1], (10 + X.ARC_END_RADIUS_IN + O.OBJECT_LABEL_LIFT_IN) * k, 1e-12, 'the label over the end ball');
  list.sync(e, input({ 'Field/Shots/Arc': [72, 72, 10, 80, 72, 30, 90, 72, 10] }));
  assert.equal(list.objectOf('obj-1'), g, 'the same points keep the tube');
  list.sync(e, input({ 'Field/Shots/Arc': [72, 72, 10] }));
  assert.deepEqual(list.objectOf('obj-1').children.map((c) => c.name), ['field3d.object.obj-1.end']);
  list.sync(e, input({ 'Field/Shots/Arc': [] }));
  assert.equal(list.objectOf('obj-1').visible, false);
  assert.deepEqual(list.labels(), []);
  list.dispose();
});

test('vision target lines: from the camera point named by the group (else the robot center) to each listed tag the field has', () => {
  const list = new O.ObjectList();
  const extra = X.extraObjectContext({
    cameras: [{ name: 'Back', at: [-5, 0, 8] }, { name: 'Front', at: [5, 0, 10] }],
    tags: [{ id: 7, center: [100, 72, 20] }, { id: 8, center: [72, 100, 20] }],
  });
  const e = [entry('obj-1', 'visionTargets', 'Front/tags')];
  list.sync(e, input({ 'Front/tags': [7, 8, 99] }, extra));
  const m = list.objectOf('obj-1');
  assert.equal(m.count, 2, 'tag 99 is not on the field');
  const start = F.frameToWorld('pedro', S, [77, 72, 10]);
  nearVec(col(m.instanceMatrix.array, 0, 3), start, F32, 'the Front camera on the main pose');
  nearVec(col(m.instanceMatrix.array, 0, 1), F.pedroToWorld(S, [100, 72, 20]).map((v, i) => v - start[i]), F32, 'to tag 7');
  near(len(col(m.instanceMatrix.array, 0, 0)), X.VISION_LINE_RADIUS_IN * k, F32);
  // on a robot object; no camera points: from the robot center
  const r = [entry('obj-0', 'robot', 'Field/Robot'), entry('obj-1', 'visionTargets', 'Front/tags', { robotId: 'obj-0' })];
  list.sync(r, input({ 'Field/Robot': [20, 30, 0], 'Front/tags': [7] }, X.extraObjectContext({ tags: extra.tags })));
  const c = O.DEFAULT_ROBOT_SHAPE;
  nearVec(col(list.objectOf('obj-1').instanceMatrix.array, 0, 3), F.frameToWorld('pedro', S, [20 + (c.min[0] + c.max[0]) / 2, 30, (c.min[2] + c.max[2]) / 2]), F32);
  list.sync(e, input({ 'Front/tags': [] }, extra));
  assert.equal(list.objectOf('obj-1').visible, false, 'no tag in view: nothing drawn');
  assert.equal(X.pickCamera(extra.cameras, 'Other/tags', num('Other/tags')).name, 'Back', 'else the first camera point');
  list.dispose();
});

test('AprilTags: a square facing out of the printed face, as the Camera check reads the same SDK quaternion', () => {
  const list = new O.ObjectList();
  const q = quaternionFromFacing(30, 10);
  const pose = { x: 10, y: -20, z: 6, ...q };
  list.sync([entry('obj-1', 'aprilTags', 'Field/Tags')], input({ 'Field/Tags': [5, pose.x, pose.y, pose.z, q.qw, q.qx, q.qy, q.qz] }, X.extraObjectContext({ tagSizeIn: 3 })));
  const g = list.objectOf('obj-1');
  assert.deepEqual(g.children.map((c) => c.name.split('.').at(-1)), ['backing', 'margin', 'square']);
  const sq = g.children[2];
  assert.equal(sq.count, 1);
  const want = layoutCheckTags({ tags: [{ id: 5, name: 'Tag 5', size: 3, pose }] }, S)[0];
  const n = F.pedroDirToWorld(want.normal, 1);
  const zc = col(sq.instanceMatrix.array, 0, 2);
  nearVec(zc.map((v) => v / len(zc)), n, F32, 'the face normal');
  nearVec(col(sq.instanceMatrix.array, 0, 0).map((v) => v / (3 * k)), F.pedroDirToWorld(want.widthAxis, 1), F32, 'the width axis, 3 in');
  const center = F.pedroToWorld(S, want.center);
  nearVec(col(sq.instanceMatrix.array, 0, 3), center.map((v, i) => v + n[i] * X.TAG_LOOK.stepIn * k), F32, 'just in front of the margin');
  list.dispose();
});

test('a heatmap: the pose history binned into the floor texture in the object\'s color; nothing without history', () => {
  const list = new O.ObjectList();
  const pts = [{ x: 1, y: 1, t: 1 }, { x: 1, y: 1, t: 2 }, { x: 100, y: 50, t: 3 }];
  let trail = pts;
  const extra = X.extraObjectContext({ trail: () => trail });
  const e = [entry('obj-1', 'heatmap', 'Field/Robot')];
  list.sync(e, input({ 'Field/Robot': [100, 50, 0] }, extra));
  const mesh = list.objectOf('obj-1');
  const data = mesh.material.map.image.data;
  assert.equal(data[3], Math.round(255 * X.HEATMAP_ALPHA.max), 'the busiest cell');
  assert.equal(mesh.visible, true);
  near(mesh.position.y, X.HEATMAP_LIFT_IN * k, 1e-12);
  trail = [];
  list.sync(e, input({ 'Field/Robot': [100, 51, 0] }, extra));
  assert.equal(list.objectOf('obj-1'), mesh, 'the texture changes in place');
  assert.equal(mesh.visible, false);
  list.sync(e, input({ 'Field/Robot': [100, 52, 0] }, X.EMPTY_EXTRA_CONTEXT));
  assert.equal(mesh.visible, false, 'no context, no history');
  list.dispose();
});

test('axes: at a pose (the pose layers\' matrix) or a 3D pose, x red, y green, z blue', () => {
  const list = new O.ObjectList();
  const e = [entry('obj-1', 'axes', 'Field/Robot'), entry('obj-2', 'axes', 'Odo/Pose7')];
  list.sync(e, input({ 'Field/Robot': [40, 30, 1], 'Odo/Pose7': [72, 72, 10, 1, 0, 0, 0] }));
  nearVec(list.objectOf('obj-1').matrix.elements, F.poseMatrix('pedro', S, { x: 40, y: 30, heading: 1 }), 1e-12);
  nearVec(list.objectOf('obj-2').matrix.elements, F.poseMatrix('pedro', S, { x: 72, y: 72, heading: 0, z: 10 }), 1e-12, 'an identity quaternion is heading 0');
  assert.deepEqual(list.objectOf('obj-1').children.map((c) => '#' + c.children[0].material.color.getHexString()), [X.AXIS_COLORS.x, X.AXIS_COLORS.y, X.AXIS_COLORS.z]);
  list.dispose();
});

// ------------------------------------------------------------------------------------------------ wiring and rules

const PANEL_FILES = ['ObjectsPanel.tsx', 'ObjectEditor.tsx', 'objectsScene.tsx', 'objectsAudit.ts', 'objectsText.ts'].map((f) => `src/pages/field3d/${f}`);

test('the page wiring: the panel loads the drawers, passes the context, has the piece fields, and its 8 S27 audit states', () => {
  const panel = PANEL_FILES.map(read).join('\n');
  assert.match(panel, /from '\.\.\/\.\.\/field\/3d\/extraObjects';/);
  assert.match(panel, /const input: ExtraSceneInput = \{[^}]*extra \};/);
  assert.match(panel, /addField3dAuditStates\('s27-objects', states\)/);
  for (const n of ['game pieces, 3D trajectory, and more', 'game piece settings']) assert.ok(panel.includes(`'Objects: ${n}'`), n);
  assert.match(panel, /data-obj-piece/);
  assert.match(panel, /data-obj-diameter/);
  assert.match(panel, /<label htmlFor=\{`\$\{id\}-diameter`\}>Diameter \(in\)<\/label>/);
  const src = read('src/field/3d/extraObjects.ts');
  for (const fn of ['createPieceObject', 'createArcObject', 'createExtraObject']) {
    assert.match(src, new RegExp(`^export function ${fn}\\(`, 'm'));
    assert.ok(src.slice(0, src.indexOf('import {')).includes(`\`${fn}(`), `${fn} is documented at the top`);
  }
});

const banned = ['pol' + 'len', 'nec' + 'tar', 'bio' + 'buzz', 'hi' + 've', '380' + '63', 'queen ?' + 'bee'];
test('generic and node-loadable: no season, team, or game names in code; no WebGL text; no DOM', () => {
  for (const f of ['src/field/3d/extraObjects.ts', 'src/field/3d/objectTypes.ts']) {
    const src = read(f);
    assert.doesNotMatch(src, new RegExp(`\\b(${banned.join('|')})\\b`, 'i'), f);
    assert.doesNotMatch(src, /TextGeometry|CanvasTexture|Sprite\b/, f);
    assert.doesNotMatch(src, /\b(document|window)\./, f);
  }
  assert.doesNotMatch(PANEL_FILES.map(read).join('\n'), new RegExp(`\\b(${banned.slice(0, 3).join('|')})\\b`, 'i'));
});
