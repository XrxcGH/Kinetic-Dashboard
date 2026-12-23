// The 3D Field page's points of interest (item 8 plan S17): app/src/field/3d/poiStore.ts. Add, edit, delete, undo,
// updatePoi (for the camera-pose helper, VISION V21), the checks that refuse a bad value, the localStorage round trip
// per robot model, the robot3d.json export read back by shared/robot3d.ts's parser with the same POIs (and in the shape
// of robot/test/fixtures/robot3d/robot3d.json, which KineticRobot's tests read), the export paths against
// KineticRobot.java's constants, and the label ink in the light and dark themes with the real field/fieldView.ts
// readableInk (taken from the file's text, since fieldView.ts cannot load in node; the labels.test.mjs way). Also the
// POI audit states (auditStates.ts, run with its types stripped) and the one registry line in panels.ts.
// Run: npm test
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contrast, parseHex } from '../../shared/colorMath.ts';
import { LIMELIGHT_3A, POI_TYPES, parseRobot3d } from '../../shared/robot3d.ts';

const here = dirname(fileURLToPath(import.meta.url));
const APP = join(here, '..', '..');
const REPO = join(APP, '..');
const read = (rel) => readFileSync(join(APP, rel), 'utf8').replace(/\r\n/g, '\n');

// localStorage stand-in (the store reads it when a model loads and writes it after each change)
const storage = new Map();
let failWrites = false;
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => {
    if (failWrites) throw new Error('QuotaExceededError');
    storage.set(k, String(v));
  },
  removeItem: (k) => storage.delete(k),
  clear: () => storage.clear(),
  key: (i) => [...storage.keys()][i] ?? null,
  get length() {
    return storage.size;
  },
};

const S = await import('../../src/field/3d/poiStore.ts');
const { usePoiStore } = S;
const st = () => usePoiStore.getState();
const DEMO = JSON.parse(read('src/assets/robot3d/demo-robot3d.json'));
const DEMO_POIS = parseRobot3d(DEMO).value.pois;

let n = 0;
/** A fresh model (a new key each time, so the store reloads) with empty storage. */
function freshModel(seed) {
  storage.clear();
  failWrites = false;
  st().loadModel({ kind: 'model', name: `Test model ${++n}` }, `Test model ${n}`, seed);
}

beforeEach(() => freshModel());

test('add: a new POI at the tracking point with a free name and id, selected; camera POIs get the Limelight 3A preset', () => {
  const a = st().add('camera');
  const b = st().add('camera');
  const c = st().add('centerOfMass');
  assert.deepEqual(
    st().pois.map((p) => [p.id, p.name, p.type]),
    [
      ['camera', 'Camera', 'camera'],
      ['camera-2', 'Camera 2', 'camera'],
      ['center-of-mass', 'Center of mass', 'centerOfMass'],
    ],
  );
  assert.equal(st().selectedId, c.id);
  assert.deepEqual([a.xIn, a.yIn, a.zIn, a.yawDeg, a.pitchDeg, a.rollDeg], [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(b.camera, { hfovDeg: 54.5, vfovDeg: 42, resolution: [640, 480], preset: 'limelight3a' });
  assert.equal(c.camera, undefined);
  for (const t of POI_TYPES) assert.ok(st().add(t).type === t);
});

test('edit, delete, and undo; typing in one field is one undo step', () => {
  const p = st().add('intake');
  const len = st().past.length;
  for (const v of [1, 12, 12.5]) assert.equal(st().edit(p.id, { xIn: v }, 'xIn').ok, true);
  assert.equal(st().pois[0].xIn, 12.5);
  assert.equal(st().past.length, len + 1, 'three keystrokes in X are one step');
  st().edit(p.id, { zIn: 3 }, 'zIn');
  assert.equal(st().past.length, len + 2, 'another field is another step');
  assert.equal(st().edit(p.id, { name: 'Front intake', notes: 'Roller center' }).ok, true);

  assert.equal(st().remove(p.id), true);
  assert.equal(st().pois.length, 0);
  assert.equal(st().selectedId, null);
  assert.equal(st().remove('nope'), false);

  assert.equal(st().undo(), true, 'undo the delete');
  assert.equal(st().pois[0].name, 'Front intake');
  assert.equal(st().selectedId, p.id, 'the editor reopens on it');
  st().undo(); // the rename
  assert.equal(st().pois[0].name, 'Intake');
  st().undo(); // Z
  assert.equal(st().pois[0].zIn, 0);
  st().undo(); // all of X
  assert.equal(st().pois[0].xIn, 0);
  st().undo(); // the add
  assert.equal(st().pois.length, 0);
  assert.equal(st().undo(), false, 'nothing left to undo');
});

test('edit refuses bad values in words and changes nothing', () => {
  const cam = st().add('camera');
  st().add('intake');
  const before = JSON.stringify(st().pois);
  const cases = [
    [{ name: '  ' }, 'name', /Enter a name/],
    [{ name: 'intake' }, 'name', /Another point is named "intake"/],
    [{ pitchDeg: 95 }, 'pitchDeg', /Pitch must be from -90 to 90 degrees/],
    [{ xIn: Number.NaN }, 'xIn', /X needs a number/],
    [{ yIn: 1e6 }, 'yIn', /from -10000 to 10000/],
    [{ color: 'blue' }, 'color', /Use a color like #2f80ed/],
    [{ camera: { hfovDeg: 180 } }, 'camera.hfovDeg', /more than 0 and less than 180 degrees/],
    [{ camera: { vfovDeg: 0 } }, 'camera.vfovDeg', /more than 0 and less than 180 degrees/],
    [{ camera: { resolution: [640.5, 480] } }, 'camera.width', /whole number of pixels/],
    [{ camera: { resolution: [640, 0] } }, 'camera.height', /whole number of pixels/],
    [{ direction: [0, 0, 0] }, 'direction', /not all 0/],
  ];
  for (const [patch, field, re] of cases) {
    const r = st().edit(cam.id, patch);
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.equal(r.problems[0].field, field);
    assert.match(r.problems[0].message, re);
  }
  assert.equal(JSON.stringify(st().pois), before);
  assert.equal(st().edit('gone', { xIn: 1 }).ok, false);
  // a POI keeps its own name (case changes are fine)
  assert.equal(st().edit(cam.id, { name: 'CAMERA' }).ok, true);
});

test('number text: parsed or a message in words', () => {
  assert.deepEqual(S.parsePoiNumber(' -7.25 ', 'xIn'), { value: -7.25 });
  assert.deepEqual(S.parsePoiNumber('+.5', 'yawDeg'), { value: 0.5 });
  // a decimal comma is a point ("7,5" is not 75), and a comma that may separate thousands is refused in words
  assert.deepEqual(S.parsePoiNumber('7,5', 'zIn'), { value: 7.5 });
  assert.match(S.parsePoiNumber('1,000', 'zIn').error, /^Z needs a number, like 7\.5, not "1,000"\.$/);
  assert.match(S.parsePoiNumber('', 'xIn').error, /^X needs a number, like 7\.5\.$/);
  assert.match(S.parsePoiNumber('abc', 'camera.hfovDeg').error, /^Horizontal field of view needs a number, like 7\.5, not "abc"\.$/);
  assert.equal(S.poiNumberProblem('pitchDeg', -90), '');
  assert.match(S.poiNumberProblem('pitchDeg', -90.5), /upside-down/);
});

test('type and camera: a camera gets the preset, another type drops it, and a changed value drops the preset id', () => {
  const p = st().add('sensor');
  st().edit(p.id, { type: 'camera' });
  assert.deepEqual(st().pois[0].camera, { hfovDeg: LIMELIGHT_3A.hfovDeg, vfovDeg: LIMELIGHT_3A.vfovDeg, resolution: [640, 480], preset: 'limelight3a' });
  st().edit(p.id, { camera: { hfovDeg: 70 } });
  assert.deepEqual(st().pois[0].camera, { hfovDeg: 70, vfovDeg: 42, resolution: [640, 480] }, 'custom values: no preset id');
  st().edit(p.id, { camera: { hfovDeg: 54.5 } });
  assert.equal(st().pois[0].camera.preset, undefined, 'the id comes back only by choosing the preset');
  st().edit(p.id, { type: 'wheel' });
  assert.equal(st().pois[0].camera, undefined);
  st().undo();
  assert.equal(st().pois[0].camera.hfovDeg, 54.5, 'undo restores the camera fields');
});

test('a typed yaw or pitch replaces an explicit direction (the numbers are the direction); roll and position keep it', () => {
  const p = st().add('sensor');
  assert.equal(st().edit(p.id, { direction: [0, 1, 0] }).ok, true);
  st().edit(p.id, { rollDeg: 90, xIn: 2 });
  assert.deepEqual(st().pois[0].direction, [0, 1, 0]);
  st().edit(p.id, { yawDeg: 45 }, 'yawDeg');
  assert.equal(st().pois[0].direction, undefined);
  assert.equal(st().pois[0].yawDeg, 45);
  st().edit(p.id, { pitchDeg: 10, direction: [1, 0, 1] });
  assert.deepEqual(st().pois[0].direction, [1, 0, 1], 'a patch that sets both keeps its own direction');
  st().edit(p.id, { pitchDeg: 20 });
  assert.equal(st().pois[0].direction, undefined);
});

test('updatePoi (VISION V21): by name, case-insensitive, or by id; the same checks; one undo step', () => {
  freshModel(DEMO_POIS);
  const r = st().updatePoi('camera', { xIn: 6.5, zIn: 7.25, pitchDeg: 18, camera: { hfovDeg: 55 } });
  assert.deepEqual(r, { ok: true, problems: [] });
  const cam = st().pois.find((p) => p.id === 'camera');
  assert.deepEqual([cam.xIn, cam.zIn, cam.pitchDeg, cam.camera.hfovDeg, cam.camera.preset], [6.5, 7.25, 18, 55, undefined]);
  assert.equal(st().updatePoi('shooter-exit', { yawDeg: 3 }).ok, true, 'by id');
  assert.equal(st().pois.find((p) => p.id === 'shooter-exit').yawDeg, 3);
  const bad = st().updatePoi('Camera', { pitchDeg: 120 });
  assert.equal(bad.ok, false);
  assert.match(bad.problems[0].message, /Pitch/);
  const none = st().updatePoi('Limelight', { xIn: 1 });
  assert.deepEqual(none.problems, [{ field: 'name', message: 'No point is named "Limelight".' }]);
  st().undo();
  st().undo();
  assert.deepEqual(st().pois, DEMO_POIS, 'two updates, two undo steps');
});

test('localStorage: each model keeps its own POIs; the demo robot starts from its robot3d.json', () => {
  storage.clear();
  st().loadModel({ kind: 'demo', name: 'Demo robot' }, DEMO.name, DEMO_POIS);
  assert.equal(st().modelKey, 'demo');
  assert.deepEqual(st().pois, DEMO_POIS, 'seeded from the demo robot');
  assert.notEqual(st().pois[0], DEMO_POIS[0], 'a copy, not the seed itself');
  assert.equal(storage.size, 0, 'nothing written until a change');
  st().updatePoi('Intake', { xIn: 9 });
  assert.ok(storage.has('kinetic.robot3d.pois.demo'));

  st().loadModel({ kind: 'box', name: '' }, '');
  assert.equal(st().modelKey, 'box');
  assert.deepEqual(st().pois, []);
  st().add('wheel');
  st().loadModel({ kind: 'model', name: ' Arm bot ' }, 'Arm bot');
  assert.equal(st().modelKey, 'model:Arm bot');
  st().add('sensor');
  assert.ok(storage.has('kinetic.robot3d.pois.model:Arm bot'));

  st().loadModel({ kind: 'demo', name: 'Demo robot' }, DEMO.name, DEMO_POIS);
  assert.equal(st().pois.find((p) => p.name === 'Intake').xIn, 9, 'the edit came back from storage');
  assert.equal(st().past.length, 0, 'undo starts over per model');
  assert.deepEqual(
    st().pois.map((p) => p.id),
    DEMO_POIS.map((p) => p.id),
  );
  st().loadModel({ kind: 'box', name: '' }, '');
  assert.deepEqual(
    st().pois.map((p) => p.type),
    ['wheel'],
  );
  // the stored text is a robot3d file the parser reads, unknown keys kept
  const text = storage.get('kinetic.robot3d.pois.box');
  assert.equal(JSON.parse(text).format, 'kinetic.robot3d/1');
  const withExtra = JSON.parse(text);
  withExtra.pois[0].future = { a: 1 };
  storage.set('kinetic.robot3d.pois.model:Extra', JSON.stringify(withExtra));
  st().loadModel({ kind: 'model', name: 'Extra' }, 'Extra');
  assert.deepEqual(st().pois[0].future, { a: 1 });
  // a value that is not a robot3d file reads as no stored POIs (the seed, if any)
  storage.set('kinetic.robot3d.pois.model:Broken', '{not json');
  st().loadModel({ kind: 'model', name: 'Broken' }, 'Broken', DEMO_POIS.slice(0, 1));
  assert.deepEqual(
    st().pois.map((p) => p.id),
    ['camera'],
  );
});

test('a failed save keeps the change and says so in words', () => {
  failWrites = true;
  st().add('custom');
  assert.equal(st().pois.length, 1);
  assert.match(st().saveError, /Not saved on this computer.*Export robot3d\.json/);
  failWrites = false;
  st().add('custom');
  assert.equal(st().saveError, '');
});

test('export: a kinetic.robot3d/1 file that parseRobot3d reads back with the same POIs, in the fixture shape', () => {
  freshModel(DEMO_POIS);
  st().add('sensor');
  st().edit(st().selectedId, { name: 'Distance sensor', yIn: -4.5, label: 'Dist', notes: 'Left side' });
  const text = S.exportRobot3dText(DEMO.name, st().pois);
  assert.ok(text.endsWith('}\n'));
  assert.ok(!text.includes('\r'), 'LF line endings');
  const back = parseRobot3d(text);
  assert.deepEqual(back.errors, []);
  assert.deepEqual(back.value.pois, st().pois, 'the same POIs');
  assert.equal(back.value.name, DEMO.name);
  assert.equal(back.value.model, null, 'a POIs-only file (no model file next to it)');

  // the same keys as the fixture KineticRobot's tests read, and the same POI keys for a camera and for other types
  const fixture = JSON.parse(readFileSync(join(REPO, 'robot', 'test', 'fixtures', 'robot3d', 'robot3d.json'), 'utf8'));
  const out = JSON.parse(text);
  assert.deepEqual(Object.keys(out).sort(), Object.keys(fixture).sort());
  const fixCam = fixture.pois.find((p) => p.type === 'camera');
  const outCam = out.pois.find((p) => p.type === 'camera');
  assert.deepEqual(Object.keys(outCam).sort(), Object.keys(fixCam).sort());
  assert.deepEqual(Object.keys(outCam.camera).sort(), Object.keys(fixCam.camera).sort());
  const fixOther = fixture.pois.find((p) => p.type !== 'camera' && !p.direction);
  for (const p of out.pois.filter((x) => x.type !== 'camera')) assert.deepEqual(Object.keys(p).sort(), Object.keys(fixOther).sort(), p.name);
});

test('the export paths match KineticRobot.java (ASSET_PATH, STORAGE_SUBDIR, FILE_NAME)', () => {
  const java = readFileSync(join(REPO, 'robot', 'src', 'com', 'kinetic', 'KineticRobot.java'), 'utf8');
  const fileName = /String FILE_NAME = "([^"]+)"/.exec(java)[1];
  const asset = /String ASSET_PATH = "([^"]+)" \+ FILE_NAME/.exec(java)[1] + fileName;
  const sub = /String STORAGE_SUBDIR = "([^"]+)"/.exec(java)[1];
  assert.equal(S.ROBOT3D_FILE_NAME, fileName);
  assert.equal(S.ROBOT3D_ASSET_PATH, asset);
  assert.equal(S.ROBOT3D_STORAGE_SUBDIR, sub);
  assert.equal(S.POI_EXPORT_PLACES.project, `TeamCode/src/main/assets/${asset}`);
  assert.equal(S.POI_EXPORT_PLACES.robot, `/sdcard/FIRST/kinetic/${sub}/${fileName}`);
  // the robot's Kinetic folder is the one the Tunables page and server.json name
  assert.match(readFileSync(join(REPO, 'robot', 'src', 'com', 'kinetic', 'core', 'ServerConfig.java'), 'utf8'), /\/sdcard\/FIRST\/kinetic\//);
});

// ------------------------------------------------------------------------------------------------ label ink

const VIEW = read('src/field/fieldView.ts');
function loadReadableInk() {
  const a = VIEW.indexOf('export function rgbOf(');
  const b = VIEW.indexOf('// ----', a);
  assert.ok(a >= 0 && b > a, 'fieldView.ts has rgbOf and readableInk');
  const js = stripTypeScriptTypes(VIEW.slice(a, b)).replace(/^export /gm, '');
  return new Function(`${js}\nreturn readableInk;`)();
}

test('the label themes are brand.css --panel and --text', () => {
  const css = read('src/styles/brand.css');
  const block = (sel) => {
    const i = css.indexOf(sel);
    return css.slice(i, css.indexOf('}', i));
  };
  const token = (b, name) => new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(b)[1].toLowerCase();
  const dark = block(":root[data-theme='dark'] {");
  const light = block(":root[data-theme='light'] {");
  assert.deepEqual(S.POI_LABEL_THEMES.dark, { bg: token(dark, '--panel'), ink: token(dark, '--text') });
  assert.deepEqual(S.POI_LABEL_THEMES.light, { bg: token(light, '--panel'), ink: token(light, '--text') });
});

test('label ink: readable (4.5:1) on the panel in both themes, for every palette color and the extremes', () => {
  const readableInk = loadReadableInk();
  const colors = [...S.POI_PALETTE.map((c) => c.hex), '#ffffff', '#000000', '#777777', '#ffff00', '#00ffff', '#1d4ed8'];
  for (const c of colors) {
    const inks = S.poiLabelInks(c, readableInk);
    for (const t of ['light', 'dark']) {
      const ink = inks[t];
      assert.equal(ink.ok, true, `${c} on ${t}: ${ink.ink} ${ink.ratio.toFixed(2)}:1`);
      const rgb = /rgb\((\d+),(\d+),(\d+)\)/.exec(ink.ink).slice(1).map(Number);
      assert.ok(contrast(rgb, parseHex(S.POI_LABEL_THEMES[t].bg)) >= 4.5, `${c} on ${t}`);
    }
  }
  // a light color is darkened on the light theme and kept on the dark one; a dark color the other way round
  const yellow = S.poiLabelInks('#f2c94c', readableInk);
  assert.notEqual(yellow.light.ink, 'rgb(242,201,76)');
  assert.equal(yellow.dark.ink, 'rgb(242,201,76)');
  const navy = S.poiLabelInks('#1d2b6b', readableInk);
  assert.equal(navy.light.ink, 'rgb(29,43,107)');
  assert.notEqual(navy.dark.ink, 'rgb(29,43,107)');
  // a custom theme panel (poiLabelInk takes any panel and text color)
  const custom = S.poiLabelInk('#2f80ed', '#203040', '#ffffff', readableInk);
  assert.equal(custom.ok, true);
  // a theme whose own text color does not reach 4.5:1 on its panel is reported (the panel then says "hard to read")
  const weak = S.poiLabelInk('#2f80ed', '#2f80ed', '#ffffff', readableInk);
  assert.equal(weak.ok, false);
  assert.ok(weak.ratio < 4.5);
  assert.equal(S.POI_PALETTE.length, new Set(S.POI_PALETTE.map((c) => c.hex)).size, 'palette colors are distinct');
});

// ------------------------------------------------------------------------------------------------ audit states and panel

test('auditStates.ts: the POI states list after the view states, only while the UI audit runs', async () => {
  const src = read('src/pages/field3d/auditStates.ts');
  const js = stripTypeScriptTypes(src.replace(/^import .*$/m, '').replace(/^export /gm, ''));
  const load = (on) => new Function('canvasAuditOn', `${js}\nreturn { addField3dAuditStates, addPoiAuditStates, POI_AUDIT_STATES };`)(() => on);
  const g = globalThis;
  delete g.__kinetic3d;
  g.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
  const calls = [];
  const hooks = {
    showDemo: async () => calls.push('demo'),
    allLayers: () => calls.push('layers'),
    select: (id) => calls.push(`select ${id}`),
    firstOf: (t) => (t === 'camera' ? 'camera' : 'intake'),
    scrollTo: (part) => calls.push(`scroll ${part}`),
  };
  const off = load(false);
  off.addPoiAuditStates(hooks);
  await Promise.resolve();
  assert.equal(g.__kinetic3d, undefined, 'nothing outside the audit');

  const on = load(true);
  const undoPoi = on.addPoiAuditStates(hooks); // the panel's effect runs before the view's (child first)
  const undoView = on.addField3dAuditStates('s14', [{ name: 'Box robot', enter() {} }]);
  await Promise.resolve();
  assert.deepEqual(g.__kinetic3d.listStates(), ['Box robot', ...on.POI_AUDIT_STATES]);
  assert.equal(await g.__kinetic3d.enter('Points of interest: camera point'), true);
  assert.deepEqual(calls, ['demo', 'layers', 'select camera', 'scroll camera']);
  calls.length = 0;
  assert.equal(await g.__kinetic3d.enter('Points of interest: list'), true);
  assert.deepEqual(calls, ['demo', 'layers', 'select null', 'scroll panel']);
  undoPoi();
  assert.deepEqual(g.__kinetic3d.listStates(), ['Box robot']);
  undoView();
  assert.equal(g.__kinetic3d, undefined);
  // unregistered before the microtask: never added
  const early = on.addPoiAuditStates(hooks);
  early();
  await Promise.resolve();
  assert.equal(g.__kinetic3d, undefined);
});

test('panels.ts registers the Points of interest panel once, after Layers; the panel states the robot frame', () => {
  const src = read('src/pages/field3d/panels.ts');
  assert.match(src, /^import PoiPanel from '\.\/PoiPanel';$/m);
  const entries = src.match(/^ {2}\{ id: '[^']+'.*\},$/gm);
  assert.deepEqual(entries.slice(0, 2), [
    "  { id: 'layers', title: 'Layers', icon: 'eye', component: LayersPanel },",
    "  { id: 'poi', title: 'Points of interest', icon: 'list', component: PoiPanel },",
  ]);
  const panel = read('src/pages/field3d/PoiPanel.tsx');
  assert.ok(panel.includes("frame: 'Inches from the tracking point: +X forward, +Y left, +Z up.'"));
  assert.ok(!/field3d\.css/.test(panel), 'the panel has its own stylesheet');
  assert.match(panel, /import '\.\/poi\.css';/);
});
