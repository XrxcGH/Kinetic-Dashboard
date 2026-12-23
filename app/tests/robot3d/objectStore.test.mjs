// The 3D Field page's Objects list: app/src/field/3d/objectStore.ts and objectTypes.ts. The list kept
// on this computer and read back, add (and a topic of the wrong shape refused with the type's reason), reorder both
// ways, the eye, delete, Clear all, unknown saved entries dropped, the type check of each topic shape, the topics that
// fit a type, and the label ink in both themes (shared/colorMath.ts). Also the page wiring of amendment W18-e: one
// panels.ts line, the one r3-objects block in Field3dView.tsx, and the panel's audit states. Synthetic topics only.
// Run: npm test
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contrast, parseHex } from '../../shared/colorMath.ts';

const here = dirname(fileURLToPath(import.meta.url));
const APP = join(here, '..', '..');
const read = (rel) => readFileSync(join(APP, rel), 'utf8').replace(/\r\n/g, '\n');

// localStorage stand-in (the store reads it at load and writes it after each change)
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

const S = await import('../../src/field/3d/objectStore.ts');
const T = await import('../../src/field/3d/objectTypes.ts');
const { useObjectStore } = S;
const st = () => useObjectStore.getState();

/** Made-up topics of each shape. */
const TOPICS = {
  'Field/Robot': { name: 'Field/Robot', type: 'double[]', writable: false, kind: 'pose', meta: { frame: 'pedro' } },
  'Field/Vision': { name: 'Field/Vision', type: 'double[]', writable: false, kind: 'pose', meta: { frame: 'ftc', role: 'visionPose' } },
  'Field/Path': { name: 'Field/Path', type: 'double[]', writable: false, kind: 'path' },
  'Field/Auto': { name: 'Field/Auto', type: 'json', writable: false, kind: 'route' },
  'Arm/Parts': { name: 'Arm/Parts', type: 'double[]', writable: false },
  'Arm/Angle': { name: 'Arm/Angle', type: 'double', writable: false },
  'Arm/State': { name: 'Arm/State', type: 'string', writable: false },
  'Arm/Ready': { name: 'Arm/Ready', type: 'boolean', writable: false },
  'Odo/Pose3': { name: 'Odo/Pose3', type: 'double[]', writable: false },
};
const VALUES = {
  'Field/Robot': [72, 72, 0],
  'Field/Vision': [10, 0, 1],
  'Field/Path': [10, 10, 40, 10, 40, 50],
  'Field/Auto': { name: 'Sample route', steps: [{ kind: 'start', pose: [20, 20, 0] }, { kind: 'drive', path: [20, 20, 60, 20, 60, 80] }] },
  'Arm/Parts': [0, 0, 10, 0, 4, 0, 14, 1.57],
  'Arm/Angle': 12.5,
  'Arm/State': 'IDLE',
  'Arm/Ready': true,
  'Odo/Pose3': [30, 40, 0.5],
};
const add = (type, topic, extra = {}) => st().add({ type, topic, info: TOPICS[topic], value: VALUES[topic], ...extra });

beforeEach(() => {
  storage.clear();
  st().clear();
});

// ------------------------------------------------------------------------------------------------ the store

test('add: an object at the end with the topic\'s last name, the next palette color, the type\'s icon, shown', () => {
  const a = add('robot', 'Field/Robot');
  const b = add('trajectory', 'Field/Path');
  assert.ok(a.ok && b.ok);
  assert.deepEqual(st().objects.map((e) => [e.id, e.type, e.topic, e.label, e.icon, e.visible]), [
    ['obj-1', 'robot', 'Field/Robot', 'Robot', 'robot', true],
    ['obj-2', 'trajectory', 'Field/Path', 'Path', 'route', true],
  ]);
  assert.equal(st().objects[0].color, S.OBJECT_PALETTE[0].hex);
  assert.equal(st().objects[1].color, S.OBJECT_PALETTE[1].hex);
  // a component set moves with the last robot object
  const c = add('componentSet', 'Arm/Parts');
  assert.ok(c.ok);
  assert.equal(c.entry.robotId, 'obj-1');
});

test('add: a topic of the wrong shape is refused with the type\'s reason, and the list does not change', () => {
  add('robot', 'Field/Robot');
  const before = st().objects;
  const r = add('robot', 'Field/Auto');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'Field/Auto is a route plan, and a robot needs a pose topic: [x, y, heading], with x and y in inches and the heading in radians.');
  assert.equal(st().objects, before, 'the same list');
  const t = add('trajectory', 'Field/Robot');
  assert.equal(t.ok, false);
  assert.match(t.reason, /^Field\/Robot is a pose, and a trajectory needs a path topic/);
  const c = add('componentSet', 'Arm/Angle');
  assert.equal(c.ok, false);
  assert.match(c.reason, /^Arm\/Angle is one number, and a component set needs a number list with four numbers per part/);
  const gone = st().add({ type: 'ghost', topic: 'Nope/Missing' });
  assert.equal(gone.ok, false);
  assert.match(gone.reason, /^Nope\/Missing is not on the robot now, and a ghost needs a pose topic/);
  const unknown = st().add({ type: 'teapot', topic: 'Field/Robot', info: TOPICS['Field/Robot'], value: VALUES['Field/Robot'] });
  assert.equal(unknown.ok, false);
  assert.equal(st().objects.length, 1);
});

test('persist and reload: every change is kept on this computer and read back the same', () => {
  add('robot', 'Field/Robot');
  add('ghost', 'Field/Vision');
  st().patch('obj-2', { label: 'Camera pose', color: '#112233', icon: 'camera' });
  st().setVisible('obj-1', false);
  const saved = JSON.parse(storage.get(S.OBJECTS_STORAGE_KEY));
  assert.deepEqual(saved.objects.map((e) => e.id), ['obj-1', 'obj-2']);
  assert.equal(saved.objects[1].label, 'Camera pose');
  const kept = st().objects;
  useObjectStore.setState({ objects: [] });
  st().reload();
  assert.deepEqual(st().objects, kept);
  assert.deepEqual(S.loadSavedObjects(), kept);
});

test('reorder both ways: Move up, Move down, drag to a place, and the ends stay put', () => {
  for (const t of ['Field/Robot', 'Field/Vision', 'Odo/Pose3']) add('ghost', t);
  const ids = () => st().objects.map((e) => e.id);
  st().move('obj-3', -1);
  assert.deepEqual(ids(), ['obj-1', 'obj-3', 'obj-2']);
  st().move('obj-1', 1);
  assert.deepEqual(ids(), ['obj-3', 'obj-1', 'obj-2']);
  st().move('obj-3', -1);
  assert.deepEqual(ids(), ['obj-3', 'obj-1', 'obj-2'], 'the first stays first');
  st().move('obj-2', 1);
  assert.deepEqual(ids(), ['obj-3', 'obj-1', 'obj-2'], 'the last stays last');
  st().moveTo('obj-2', 0);
  assert.deepEqual(ids(), ['obj-2', 'obj-3', 'obj-1']);
  st().moveTo('obj-2', 99);
  assert.deepEqual(ids(), ['obj-3', 'obj-1', 'obj-2']);
  assert.deepEqual(S.moveObject(st().objects, 'nope', 1).map((e) => e.id), ids());
  assert.deepEqual(JSON.parse(storage.get(S.OBJECTS_STORAGE_KEY)).objects.map((e) => e.id), ids(), 'the order is kept');
});

test('the eye, color, icon, and label: bad values leave the field as it was', () => {
  add('robot', 'Field/Robot');
  st().setVisible('obj-1', false);
  assert.equal(st().objects[0].visible, false);
  st().setVisible('obj-1', true);
  assert.equal(st().objects[0].visible, true);
  st().patch('obj-1', { color: 'red', icon: 'teapot', label: '   ' });
  assert.deepEqual([st().objects[0].color, st().objects[0].icon, st().objects[0].label], [S.OBJECT_PALETTE[0].hex, 'robot', 'Robot']);
  st().patch('obj-1', { color: '#ABCDEF', icon: 'rocket', label: ' Lead robot ' });
  assert.deepEqual([st().objects[0].color, st().objects[0].icon, st().objects[0].label], ['#abcdef', 'rocket', 'Lead robot']);
  assert.equal(S.objectColorProblem('#12345'), 'Use a color like #2f80ed: a # and six digits or letters a to f.');
  assert.equal(S.objectColorProblem('#a1b2c3'), '');
});

test('delete and Clear all: a component set of a deleted robot moves with the main robot pose', () => {
  add('robot', 'Field/Robot');
  add('componentSet', 'Arm/Parts');
  assert.equal(st().objects[1].robotId, 'obj-1');
  st().patch('obj-2', { robotId: 'obj-2' });
  assert.equal(st().objects[1].robotId, 'obj-1', 'a component set cannot move with itself');
  st().remove('obj-1');
  assert.deepEqual(st().objects.map((e) => [e.id, e.robotId]), [['obj-2', null]]);
  add('ghost', 'Field/Vision');
  st().clear();
  assert.deepEqual(st().objects, []);
  assert.deepEqual(JSON.parse(storage.get(S.OBJECTS_STORAGE_KEY)), { objects: [] });
  assert.equal(add('robot', 'Field/Robot').entry.id, 'obj-1', 'ids start over');
});

test('unknown saved entries are dropped; the rest are checked and get their defaults', () => {
  const list = S.objectsFromSaved({
    objects: [
      { id: 'obj-1', type: 'robot', topic: 'Field/Robot', label: 'Main', color: '#FF0000', icon: 'robot', visible: true, robotId: null },
      { id: 'obj-2', type: 'teapot', topic: 'Field/Robot' },
      { id: 'obj-1', type: 'ghost', topic: 'Field/Vision' },
      { id: 'obj-3', type: 'ghost', topic: '' },
      'not an object',
      null,
      [1, 2],
      { id: 'obj-4', type: 'componentSet', topic: 'Arm/Parts', color: 'blue', icon: 'teapot', robotId: 'obj-9', visible: 0 },
      { id: 'obj-5', type: 'trajectory', topic: 'Field/Path', visible: false },
    ],
  });
  assert.deepEqual(list, [
    { id: 'obj-1', type: 'robot', topic: 'Field/Robot', label: 'Main', color: '#ff0000', icon: 'robot', visible: true, robotId: null },
    { id: 'obj-4', type: 'componentSet', topic: 'Arm/Parts', label: 'Parts', color: S.OBJECT_PALETTE[0].hex, icon: 'grid', visible: true, robotId: null },
    { id: 'obj-5', type: 'trajectory', topic: 'Field/Path', label: 'Path', color: S.OBJECT_PALETTE[0].hex, icon: 'route', visible: false, robotId: null },
  ]);
  assert.deepEqual(S.objectsFromSaved('garbage'), []);
  assert.deepEqual(S.objectsFromSaved(null), []);
  storage.set(S.OBJECTS_STORAGE_KEY, '{not json');
  assert.deepEqual(S.loadSavedObjects(), []);
  st().replace([{ id: 'obj-7', type: 'ghost', topic: 'Odo/Pose3' }, { id: 'x', type: 'nope', topic: 'a' }]);
  assert.deepEqual(st().objects.map((e) => e.id), ['obj-7']);
});

// ------------------------------------------------------------------------------------------------ the type check

test('the type check of each topic shape: which types each one fits', () => {
  const fits = (topic, info = TOPICS[topic], value = VALUES[topic]) =>
    T.OBJECT_TYPE_LIST.filter((t) => T.checkObjectTopic(t.id, topic, info, value).ok).map((t) => t.id);
  assert.deepEqual(fits('Field/Robot'), ['robot', 'ghost', 'heatmap', 'axes'], 'a pose');
  assert.deepEqual(fits('Field/Path'), ['trajectory'], 'a path');
  assert.deepEqual(fits('Field/Auto'), ['trajectory'], 'a route plan object');
  assert.deepEqual(fits('Field/Auto', TOPICS['Field/Auto'], JSON.stringify(VALUES['Field/Auto'])), ['trajectory'], 'a route plan as JSON text');
  assert.deepEqual(fits('Arm/Parts'), ['trajectory', 'componentSet'], 'eight numbers: a path of four points or two parts');
  assert.deepEqual(fits('Odo/Pose3'), ['robot', 'ghost', 'gamePieces', 'heatmap', 'axes', 'trajectory3d'], 'three numbers without a kind read as a pose, one piece, or one point');
  assert.deepEqual(fits('Arm/Angle'), [], 'one number');
  assert.deepEqual(fits('Arm/State'), [], 'text');
  assert.deepEqual(fits('Arm/Ready'), [], 'a true or false value');
  assert.deepEqual(fits('Odo/Six', { name: 'Odo/Six', type: 'double[]', writable: false }, [1, 2, 3, 4, 5, 6]), ['trajectory', 'visionTargets', 'gamePieces', 'trajectory3d'], 'six numbers');
  assert.deepEqual(
    fits('Odo/Empty', { name: 'Odo/Empty', type: 'double[]', writable: false }, undefined),
    ['robot', 'ghost', 'trajectory', 'componentSet', 'visionTargets', 'aprilTags', 'gamePieces', 'heatmap', 'axes', 'trajectory3d'],
    'a number list with no value yet',
  );
  assert.deepEqual(fits('Field/Robot', TOPICS['Field/Robot'], ['x', 2]), [], 'a pose topic whose value is not a pose');
  assert.deepEqual(fits('Field/Draw', { name: 'Field/Draw', type: 'json', writable: false, kind: 'field' }, { ops: [] }), [], 'a field drawing');
  // the reasons name the topic, what it is, and the data the type needs
  assert.equal(
    T.checkObjectTopic('componentSet', 'Arm/State', TOPICS['Arm/State'], 'IDLE').reason,
    'Arm/State is text, and a component set needs a number list with four numbers per part: x forward, y left, and z up in inches from the tracking point, then yaw in radians.',
  );
  assert.equal(T.checkObjectTopic('trajectory', 'Arm/Ready', TOPICS['Arm/Ready'], true).reason, 'Arm/Ready is a true or false value, and a trajectory needs a path topic ([x0, y0, x1, y1, …] in inches) or a route plan.');
  assert.match(T.checkObjectTopic('robot', 'Odo/Six', { name: 'Odo/Six', type: 'double[]', writable: false }, [1, 2, 3, 4, 5, 6]).reason, /^Odo\/Six is a list of 6 numbers, and a robot needs/);
  assert.equal(T.checkObjectTopic('robot', '  ', undefined, undefined).reason, 'Choose a topic first.');
});

test('the readers are the pose and plan layers\' own: readPose, parseRoutePlan, and four numbers per part', async () => {
  const P = await import('../../src/field/3d/poseObjects.ts');
  for (const v of [[1, 2], [1, 2, 3], [1, 2, 3, 4], ['a'], null, [NaN, 1]]) assert.deepEqual(T.poseOf(v), P.readPose(v));
  const route = T.trajectoryPaths(TOPICS['Field/Auto'], VALUES['Field/Auto'], 'pedro');
  assert.deepEqual(route, { paths: [[20, 20, 60, 20, 60, 80]], frame: 'pedro' });
  assert.deepEqual(T.trajectoryPaths(TOPICS['Field/Path'], [1, 2, 3, 4, 5], 'ftc'), { paths: [[1, 2, 3, 4]], frame: 'ftc' }, 'an odd number left out');
  assert.deepEqual(T.trajectoryPaths({ ...TOPICS['Field/Path'], meta: { frame: 'ftc' } }, VALUES['Field/Path'], 'pedro').frame, 'ftc', 'meta.frame wins');
  assert.deepEqual(T.componentPoses([1, 2, 3, 0.5, 4, 5, 6, -1, 9]), [{ x: 1, y: 2, z: 3, yaw: 0.5 }, { x: 4, y: 5, z: 6, yaw: -1 }]);
  assert.deepEqual(T.componentPoses('nope'), []);
  const src = read('src/field/3d/objectTypes.ts');
  assert.match(src, /import \{ readPose \} from '\.\/poseObjects\.ts';/, 'no second pose parser');
  assert.match(src, /parseRoutePlan/);
});

test('the topics that fit: the main pose first for robots and ghosts, then A to Z; a dropped topic gets the first type it fits', () => {
  assert.deepEqual(T.fittingTopics('robot', TOPICS, VALUES), ['Field/Robot', 'Field/Vision', 'Odo/Pose3']);
  assert.deepEqual(T.fittingTopics('trajectory', TOPICS, VALUES), ['Arm/Parts', 'Field/Auto', 'Field/Path']);
  assert.deepEqual(T.fittingTopics('componentSet', TOPICS, VALUES), ['Arm/Parts']);
  assert.deepEqual(T.fittingTopics('teapot', TOPICS, VALUES), []);
  assert.deepEqual(T.firstFittingType('Field/Path', TOPICS['Field/Path'], VALUES['Field/Path']), { type: 'trajectory' });
  assert.deepEqual(T.firstFittingType('Field/Robot', TOPICS['Field/Robot'], VALUES['Field/Robot'], 'ghost'), { type: 'ghost' });
  const none = T.firstFittingType('Arm/State', TOPICS['Arm/State'], 'IDLE');
  assert.equal(none.type, null);
  assert.match(none.reason, /^Arm\/State is text, and no kind of object reads that\./);
});

test('the registry: ten types (S26\'s four, then 8 S27\'s six) with an id, label, icon, and the data each expects, one entry per line', () => {
  assert.deepEqual(T.OBJECT_TYPE_LIST.map((t) => [t.id, t.label, t.icon, t.draw]), [
    ['robot', 'Robot', 'robot', 'robot'],
    ['ghost', 'Ghost', 'box', 'ghost'],
    ['trajectory', 'Trajectory', 'route', 'trajectory'],
    ['componentSet', 'Component set', 'grid', 'components'],
    ['visionTargets', 'Vision target lines', 'camera', 'visionLines'],
    ['aprilTags', 'AprilTags', 'grid', 'aprilTags'],
    ['gamePieces', 'Game pieces', 'record', 'pieces'],
    ['heatmap', 'Heatmap', 'chart', 'heatmap'],
    ['axes', 'Axes', 'globe', 'axes'],
    ['trajectory3d', '3D trajectory', 'rocket', 'arc'],
  ]);
  for (const t of T.OBJECT_TYPE_LIST) {
    assert.ok(t.expects.length > 20 && t.looks.length > 10, t.id);
    assert.ok(T.OBJECT_ICONS.includes(t.icon), t.icon);
  }
  const src = read('src/field/3d/objectTypes.ts');
  const list = src.slice(src.indexOf('export const OBJECT_TYPE_LIST'), src.indexOf('\n];', src.indexOf('export const OBJECT_TYPE_LIST')));
  assert.equal((list.match(/^ {2}\{ id: '/gm) || []).length, T.OBJECT_TYPE_LIST.length, 'one entry per line');
  // registerObjectType adds and replaces
  const extra = { id: 'axesTest', label: 'Axes', icon: 'grid', draw: 'axes', expects: 'A pose topic for the test only.', looks: 'Three lines.', check: () => ({ ok: true }) };
  T.registerObjectType(extra);
  assert.equal(T.objectType('axesTest'), extra);
  T.OBJECT_TYPE_LIST.splice(T.OBJECT_TYPE_LIST.indexOf(extra), 1);
  assert.equal(T.objectType('axesTest'), undefined);
  // every icon is one of components/icons
  const icons = read('src/components/icons.tsx');
  for (const n of T.OBJECT_ICONS) assert.match(icons, new RegExp(`^ {2}${n}: `, 'm'), n);
});

// ------------------------------------------------------------------------------------------------ label ink

test('the label themes are brand.css --panel and --text', () => {
  const css = read('src/styles/brand.css');
  const block = (sel) => {
    const i = css.indexOf(sel);
    return css.slice(i, css.indexOf('}', i));
  };
  const token = (b, name) => new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(b)[1].toLowerCase();
  assert.deepEqual(S.OBJECT_LABEL_THEMES.dark, { bg: token(block(":root[data-theme='dark'] {"), '--panel'), ink: token(block(":root[data-theme='dark'] {"), '--text') });
  assert.deepEqual(S.OBJECT_LABEL_THEMES.light, { bg: token(block(":root[data-theme='light'] {"), '--panel'), ink: token(block(":root[data-theme='light'] {"), '--text') });
});

test('label ink: 4.5:1 or better on the panel in both themes, for every palette color and the extremes', () => {
  const colors = [...S.OBJECT_PALETTE.map((c) => c.hex), '#ffffff', '#000000', '#777777', '#ffff00', '#00ffff', '#1d4ed8'];
  for (const c of colors) {
    const inks = S.objectLabelInks(c);
    for (const theme of ['light', 'dark']) {
      const ink = inks[theme];
      const real = contrast(parseHex(ink.ink), parseHex(S.OBJECT_LABEL_THEMES[theme].bg));
      assert.ok(ink.ok && real >= 4.5, `${c} in ${theme}: ${ink.ink} at ${real.toFixed(2)}:1`);
      assert.ok(Math.abs(real - ink.ratio) < 1e-9);
    }
  }
  assert.equal(new Set(S.OBJECT_PALETTE.map((c) => c.hex)).size, S.OBJECT_PALETTE.length, 'distinct colors');
  for (const c of S.OBJECT_PALETTE) assert.ok(c.name.length > 2, 'every color has a name for screen readers');
});

// ------------------------------------------------------------------------------------------------ wiring (W18-e)

test('the page: one panels.ts line last, one r3-objects block in Field3dView.tsx, its audit states gated, its own stylesheet', () => {
  const panels = read('src/pages/field3d/panels.ts');
  assert.match(panels, /^import ObjectsPanel from '\.\/ObjectsPanel';$/m);
  const entries = panels.match(/^ {2}\{ id: '[^']+'.*\},$/gm);
  assert.equal(entries.at(-1), "  { id: 'advantageScope', title: 'AdvantageScope', icon: 'folder', component: AdvantageScopePanel },");
  const view = read('src/pages/field3d/Field3dView.tsx');
  assert.equal((view.match(/\/\/ --- r3-objects ---/g) || []).length, 1, 'one marked block');
  const block = view.slice(view.indexOf('// --- r3-objects ---'), view.indexOf('// --- end r3-objects ---'));
  assert.match(block, /useObjectsInScene\(scene, viewRef\);/);
  assert.match(view, /^import \{ useObjectsInScene \} from '\.\/ObjectsPanel';$/m);
  // the widget builds the same scene without the list
  assert.doesNotMatch(read('src/widgets/special/Field3dWidget.tsx'), /ObjectsPanel|useObjectsInScene|objectObjects/);
  // layers.ts stays as pinned: the list draws outside the registry
  assert.doesNotMatch(read('src/field/3d/layers.ts'), /'objects'/);
  const panel = read('src/pages/field3d/ObjectsPanel.tsx');
  assert.match(panel, /if \(!started \|\| !canvasAuditOn\(\)\) return;/);
  assert.match(panel, /addField3dAuditStates\('s26-objects', states\)/);
  for (const n of ['empty list', 'robot, ghost, and trajectory', 'help open', 'Clear all confirmation']) assert.ok(panel.includes(`'Objects: ${n}'`), n);
  assert.match(panel, /askConfirm\(\{ title: OBJECTS_TEXT\.clearTitle/);
  assert.match(panel, /import '\.\/objects\.css';/);
  assert.match(panel, /aria-label=\{`Move \$\{e\.label\} up`\}/);
  assert.match(panel, /aria-label=\{`Move \$\{e\.label\} down`\}/);
  assert.match(panel, /aria-label=\{`Delete \$\{e\.label\}`\}/);
  assert.match(panel, /aria-label=\{`Show \$\{e\.label\}`\}/);
  assert.match(panel, /aria-expanded=\{helpOpen\}/);
  // labels are DOM chips placed with labels.ts, the Placer, and readableInk
  assert.match(panel, /import \{ readableInk \} from '\.\.\/\.\.\/field\/fieldInk';/);
  assert.match(panel, /import \{ Placer \} from '\.\.\/\.\.\/field\/placer';/);
  assert.match(panel, /layoutObjectLabels\(this\.list\.labels\(\)/);
  assert.doesNotMatch(panel + read('src/field/3d/objectObjects.ts'), /TextGeometry|CanvasTexture|Sprite\b/);
  // the store is kept through lib/storage.ts
  assert.match(read('src/field/3d/objectStore.ts'), /import \{ readJSON, writeJSON \} from '\.\.\/\.\.\/lib\/storage\.ts';/);
});
