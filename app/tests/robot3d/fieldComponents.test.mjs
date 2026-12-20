// Tests for field components and the local glTF field (QB-G43, QB-G45, G47 Field/Elements): the sidecar and season
// block parser (src/field/3d/fieldComponents.ts), the frames and the motion math, the G47 topic look-up (any log prefix,
// the metadata role), the shipped season pack's two see-saw components on Kinetic's own field, the driver moving real
// three.js nodes, a hand-written .gltf through officialFieldObject (named nodes kept, the omit pattern, components never
// hidden, the value read through components.ts's reader), and the local import helpers (src/field/3d/officialFieldMesh.ts).
// Synthetic models and values only; no field CAD.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Group, Object3D, Vector3 } from 'three';
import {
  activeFieldComponents, addFieldComponentsDriver, buildFieldRig, fieldComponentMotion, fieldComponentReadout, fieldComponentTopic, foundKey,
  frameToPedroMatrix, loaderNodeName, mat4FromQuaternion, mergeFieldComponents, parseFieldComponentsBlock, parseFieldSidecar, protectedNodes,
  readFieldComponent, seasonFieldComponents, setLocalFieldComponents, setSeasonFieldPack, useFieldComponents, FIELD_COMPONENTS_NODE,
} from '../../src/field/3d/fieldComponents.ts';
import {
  bindOfficialField, gltfToGlb, isGlb, localFieldFileNames, localFieldKind, officialFieldObject, officialFieldState, omitMatcher,
  patchOfficialField, relativeResource, setOfficialFieldOn, sidecarCandidates, OFFICIAL_FIELD_MESSAGES,
} from '../../src/field/3d/officialFieldMesh.ts';
import { setRobotValuesReader } from '../../src/field/3d/components.ts';
import { field3dPreset, fieldScene3d } from '../../src/field/3d/fieldModel.ts';
import { mat4TransformPoint } from '../../shared/robot3dFrames.ts';
import { worldToPedro } from '../../src/field/3d/sceneFrame.ts';
import { framePointToPedro } from '../../src/field/routePlan.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
const PACK = JSON.parse(read('shared/seasons/ftc-2026-biobuzz.season.json'));
const PRESET = field3dPreset('biobuzz-2026');
const S = PRESET.size;
const TOL = 1e-3;

function near(a, b, tol, what) {
  for (let i = 0; i < b.length; i++) assert.ok(Math.abs(a[i] - b[i]) <= tol, `${what}[${i}]: ${a[i]} vs ${b[i]}`);
}

// ------------------------------------------------------------------------------------------------ the parser

test('a block keyed by id: Component keys with field defaults (radians, FTC frame, drawn at 0, label = id)', () => {
  const r = parseFieldComponentsBlock(
    {
      gate: { parts: ['Gate', ' Latch '], pivotIn: [1, 2, 3], axis: [0, 1, 0], min: -1, max: 1, extraKey: 'kept' },
      lift: { label: 'Lift', parts: ['Lift'], kind: 'slide', axis: [0, 0, 2], units: 'mm', scale: -2, offset: 5, drawnAt: 10, frame: 'pedro', topic: ' My/Lift ', parent: 'gate' },
    },
    'sidecar',
  );
  assert.deepEqual(r.errors, []);
  const [gate, lift] = r.list;
  assert.equal(gate.name, 'gate');
  assert.equal(gate.label, 'gate');
  assert.deepEqual(gate.parts, ['Gate', 'Latch']);
  assert.equal(gate.kind, 'rotate');
  assert.equal(gate.units, 'rad');
  assert.equal(gate.frame, 'ftc');
  assert.equal(gate.drawnAt, 0);
  assert.equal(gate.topic, '');
  assert.equal(gate.scale, 1);
  assert.equal(gate.offset, 0);
  assert.equal(gate.min, -1);
  assert.equal(gate.max, 1);
  assert.equal(gate.extraKey, 'kept');
  assert.equal(gate.source, 'sidecar');
  assert.equal(lift.kind, 'slide');
  assert.equal(lift.units, 'mm');
  assert.equal(lift.frame, 'pedro');
  assert.equal(lift.topic, 'My/Lift');
  assert.equal(lift.parent, 'gate');
  assert.equal(lift.label, 'Lift');
  assert.equal(lift.drawnAt, 10);
});

test('the parser leaves out what it cannot use, with a sentence for each problem', () => {
  const r = parseFieldComponentsBlock(
    {
      '1bad': { parts: ['x'] },
      none: { parts: [] },
      flat: { parts: ['x'], axis: [0, 0, 0] },
      units: { parts: ['x'], units: 'in' },
      limits: { parts: ['x'], min: 1, max: 0 },
      notObj: 3,
    },
    'season',
  );
  assert.deepEqual(r.list.map((c) => c.name), ['units', 'limits']);
  assert.equal(r.list[0].units, 'rad', 'a length unit on a turn falls back to radians');
  assert.equal(r.list[1].max, undefined);
  assert.equal(r.errors.length, 6, r.errors.join('\n'));
  for (const e of r.errors) assert.match(e, /\.$/, 'a sentence');
  assert.deepEqual(parseFieldComponentsBlock(undefined, 'season'), { list: [], errors: [] });
  assert.equal(parseFieldComponentsBlock([1], 'season').errors.length, 1);
});

test('the sidecar: format, model units (meters by default), and its fieldComponents block', () => {
  const ok = parseFieldSidecar({ format: 'kinetic.fieldComponents/1', modelUnits: 'in', fieldComponents: { a: { parts: ['A'] } } });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.modelUnits, 'in');
  assert.equal(ok.list[0].source, 'sidecar');
  assert.equal(parseFieldSidecar({ fieldComponents: {} }).modelUnits, 'm');
  assert.equal(parseFieldSidecar({ format: 'x', modelUnits: 'ft' }).errors.length, 2);
  assert.equal(parseFieldSidecar(null).errors.length, 1);
});

test('the schema is documented at the top of fieldComponents.ts with an example that parses', () => {
  const src = read('src/field/3d/fieldComponents.ts');
  const head = src.slice(0, src.indexOf('\nimport '));
  const json = head
    .split('\n')
    .filter((l) => l.startsWith('//   '))
    .map((l) => l.slice(5))
    .join('\n');
  const example = json.slice(json.indexOf('{'), json.indexOf('\n}') + 2);
  const r = parseFieldSidecar(JSON.parse(example));
  assert.deepEqual(r.errors, []);
  assert.equal(r.list.length, 1);
  for (const key of ['parts', 'kind', 'pivotIn', 'axis', 'frame', 'units', 'scale, offset', 'min, max', 'drawnAt', 'topic', 'parent', 'modelUnits']) {
    assert.ok(head.includes(`//   ${key}`) || head.includes(`"${key}"`), key);
  }
});

// ------------------------------------------------------------------------------------------------ frames and motion

test('FTC to Pedro matches routePlan.ts, and a quaternion turns like the right-hand rule', () => {
  const A = frameToPedroMatrix('ftc', S);
  for (const [x, y] of [[0, 0], [10, -20], [-33, 47]]) near(mat4TransformPoint(A, [x, y, 5]), [...framePointToPedro('ftc', S, x, y), 5], TOL, `${x},${y}`);
  near(mat4TransformPoint(frameToPedroMatrix('pedro', S), [1, 2, 3]), [1, 2, 3], TOL, 'pedro');
  const half = Math.SQRT1_2;
  near(mat4TransformPoint(mat4FromQuaternion(half, 0, 0, half), [1, 0, 0]), [0, 1, 0], TOL, '90 degrees about +z');
});

test('the shipped pack: two see-saw components on the BIOBUZZ preset axles, radians, 0.5236 stops, every part on the generic field', () => {
  const r = seasonFieldComponents(PACK, 'biobuzz-2026');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.list.map((c) => c.name), ['hiveRed', 'hiveBlue']);
  assert.deepEqual(seasonFieldComponents(PACK, 'plain').list, [], 'only on the pack\'s own field');
  const ids = new Set(fieldScene3d('biobuzz-2026', 'pedro').primitives.map((p) => p.id));
  const A = frameToPedroMatrix('ftc', S);
  for (const c of r.list) {
    assert.equal(c.kind, 'rotate');
    assert.equal(c.units, 'rad');
    assert.equal(c.min, -0.5236);
    assert.equal(c.max, 0.5236);
    for (const p of c.parts) assert.ok(ids.has(p), `${c.name}: ${p} is a primitive of Kinetic's field`);
    const axle = PRESET.hive.axles.find((a) => (c.name === 'hiveRed' ? a.alliance === 'red' : a.alliance === 'blue'));
    near(mat4TransformPoint(A, c.pivotIn), axle.at, TOL, `${c.name} pivot`);
    near(
      [A[0] * c.axis[0] + A[4] * c.axis[1] + A[8] * c.axis[2], A[1] * c.axis[0] + A[5] * c.axis[1] + A[9] * c.axis[2], c.axis[2]],
      axle.axis,
      TOL,
      `${c.name} axis (red toward blue)`,
    );
  }
  // drawn in the match-start state (G47: hiveRed -0.5236, hiveBlue +0.5236)
  assert.equal(r.list[0].drawnAt, -0.5236);
  assert.equal(r.list[1].drawnAt, 0.5236);
});

test('see-saw motion: the drawn value stands still, 0 is level, the other stop mirrors the drawn cells, limits hold', () => {
  const red = seasonFieldComponents(PACK, 'biobuzz-2026').list[0];
  const cells = Object.fromEntries(PRESET.cells.map((c) => [c.id, c.plate.center]));
  const at = (v) => fieldComponentMotion(red, readFieldComponent(red, v), S);
  near(mat4TransformPoint(at(-0.5236), cells.red1), cells.red1, TOL, 'match start');
  const l1 = mat4TransformPoint(at(0), cells.red1);
  const l2 = mat4TransformPoint(at(0), cells.red2);
  assert.ok(Math.abs(l1[2] - l2[2]) < 0.01, `level: both plates at one height (${l1[2]}, ${l2[2]})`);
  near([l1[0], l1[1] + l2[1]], [cells.red1[0], 2 * PRESET.hive.axles[0].at[1]], 0.01, 'level: mirrored about the axle');
  const up = mat4TransformPoint(at(0.5236), cells.red1);
  assert.ok(Math.abs(up[2] - cells.red2[2]) < 0.01, `the other stop: red1 drops to where red2 was drawn (${up[2]})`);
  near(mat4TransformPoint(at(2), cells.red1), up, TOL, 'held at the upper stop');
  assert.equal(readFieldComponent(red, 2).value.atLimit, 'max');
  near(mat4TransformPoint(fieldComponentMotion(red, { kind: 'none' }, S), cells.red1), cells.red1, TOL, 'no value: as drawn');
  // a Pose3d at the axle agrees with the number: no turn is level (through drawnAt), a turn about the axle matches
  const info = { name: 'Field/Elements/hiveRed', type: 'double[]', writable: false, meta: { struct: 'Pose3d[]', stride: 7, frame: 'ftc' } };
  const asPose = (th) => fieldComponentMotion(red, readFieldComponent(red, [...red.pivotIn, Math.cos(th / 2), 0, Math.sin(th / 2), 0], info), S);
  for (const th of [0, 0.3, -0.5236]) near(mat4TransformPoint(asPose(th), cells.red1), mat4TransformPoint(at(th), cells.red1), TOL, `pose turn ${th}`);
});

test('a Pose3d value: the pivot with no turn stands still; a move or a turn of the pose moves the parts rigidly', () => {
  const [c] = parseFieldComponentsBlock({ door: { parts: ['D'], pivotIn: [10, 20, 5] } }, 'sidecar').list;
  const pivotP = mat4TransformPoint(frameToPedroMatrix('ftc', S), [10, 20, 5]);
  const info = { name: 'Field/Elements/door', type: 'double[]', writable: false, meta: { struct: 'Pose3d[]', stride: 7, frame: 'ftc' } };
  const still = readFieldComponent(c, [10, 20, 5, 1, 0, 0, 0], info);
  assert.equal(still.kind, 'pose');
  near(mat4TransformPoint(fieldComponentMotion(c, still, S), [1, 2, 3]), [1, 2, 3], TOL, 'identity');
  const moved = fieldComponentMotion(c, readFieldComponent(c, [13, 20, 9, 1, 0, 0, 0], info), S);
  near(mat4TransformPoint(moved, pivotP), mat4TransformPoint(frameToPedroMatrix('ftc', S), [13, 20, 9]), TOL, 'the pivot follows the pose');
  // a pose [x, y, heading] (a single Pose3d imported as kind pose): yaw only, the pivot height kept
  const poseInfo = { name: 'Field/Elements/door', type: 'double[]', kind: 'pose', writable: false, meta: { struct: 'Pose3d', frame: 'ftc' } };
  const yaw = fieldComponentMotion(c, readFieldComponent(c, [10, 20, Math.PI / 2], poseInfo), S);
  near(mat4TransformPoint(yaw, pivotP), pivotP, TOL, 'turning about the pivot keeps it');
  assert.equal(readFieldComponent(c, [1, 2, 3]).kind, 'none', 'three numbers with no pose kind are not a pose');
  assert.equal(readFieldComponent(c, 'x').kind, 'none');
  assert.equal(fieldComponentReadout(c, readFieldComponent(c, -0.5236)), '−30.0°');
  const [s] = parseFieldComponentsBlock({ s: { parts: ['S'], kind: 'slide' } }, 'sidecar').list;
  assert.equal(fieldComponentReadout(s, readFieldComponent(s, 2.5)), '2.50 in');
});

test('the G47 topic: its own topic, the fieldComponent role, Field/Elements/<id>, or the shortest one under a log prefix', () => {
  const t = (name, meta) => [name, { name, type: 'double', writable: false, meta }];
  const def = { name: 'gateLeft', topic: '' };
  assert.equal(fieldComponentTopic(def, Object.fromEntries([t('AScope/Field/Elements/gateLeft'), t('A/B/Field/Elements/gateLeft')])), 'AScope/Field/Elements/gateLeft');
  assert.equal(fieldComponentTopic(def, Object.fromEntries([t('AScope/Field/Elements/gateLeft'), t('Field/Elements/gateleft')])), 'Field/Elements/gateleft');
  assert.equal(fieldComponentTopic(def, Object.fromEntries([t('Field/Elements/gateLeft'), t('Other', { role: 'fieldComponent', component: 'GATELEFT' })])), 'Other');
  assert.equal(fieldComponentTopic({ name: 'gateLeft', topic: 'Mine' }, {}), 'Mine');
  assert.equal(fieldComponentTopic(def, Object.fromEntries([t('Field/Elements/gateLeftOld'), t('XField/Elements/gateLeft')])), null);
});

// ------------------------------------------------------------------------------------------------ the store

test('the store: the pack\'s block for its preset, a local sidecar wins by id, one array while unchanged', () => {
  setSeasonFieldPack({ id: 'p', name: 'P', fieldPreset: 'test-preset', fieldComponents: { a: { parts: ['A'] }, b: { parts: ['B'] } } });
  const generic = activeFieldComponents('test-preset', 'generic');
  assert.deepEqual(generic.map((c) => `${c.name}:${c.source}`), ['a:season', 'b:season']);
  assert.equal(activeFieldComponents('test-preset', 'generic'), generic, 'the same array');
  assert.deepEqual(activeFieldComponents('other', 'generic'), []);
  const side = parseFieldSidecar({ fieldComponents: { b: { parts: ['B2'] }, c: { parts: ['C'] } } });
  setLocalFieldComponents('test-preset', { ...side, name: 'field3d.local.json' });
  assert.deepEqual(activeFieldComponents('test-preset', 'local').map((c) => `${c.name}:${c.source}`), ['a:season', 'b:sidecar', 'c:sidecar']);
  assert.deepEqual(activeFieldComponents('test-preset', 'generic').map((c) => c.name), ['a', 'b'], 'the sidecar belongs to the local model only');
  assert.deepEqual(mergeFieldComponents([], side.list).map((c) => c.name), ['b', 'c']);
  setLocalFieldComponents('test-preset', null);
  setSeasonFieldPack(null);
  assert.equal(useFieldComponents.getState().season, null);
});

// ------------------------------------------------------------------------------------------------ the driver

test('the driver moves named nodes (exact or loader-spelled) before they update, and puts them back with no value', () => {
  const root = new Group();
  const part = new Group();
  part.position.set(5, 0, 0);
  root.add(part);
  const door = new Object3D();
  door.name = 'Door_A';
  door.position.set(1, 0, 0);
  part.add(door);
  const [def] = parseFieldComponentsBlock({ door: { parts: ['Door A'], kind: 'slide', axis: [0, 1, 0], frame: 'pedro' } }, 'sidecar').list;
  assert.equal(loaderNodeName('Door A'), 'Door_A');
  let values = { 'Field/Elements/door': 4 };
  const topics = { 'Field/Elements/door': { name: 'Field/Elements/door', type: 'double', writable: false } };
  const list = [def];
  const driver = addFieldComponentsDriver({ root, rootToPedro: frameToPedroMatrix('pedro', S), size: S, components: () => list, read: () => ({ topics, values }), foundKey: 'k|generic' });
  assert.equal(root.children[0], driver, 'first under the root');
  assert.equal(driver.name, FIELD_COMPONENTS_NODE);
  root.updateMatrixWorld(true);
  near(new Vector3().setFromMatrixPosition(door.matrixWorld).toArray(), [6, 4, 0], TOL, 'slid 4 in along +y');
  assert.deepEqual(useFieldComponents.getState().found['k|generic'], { door: true });
  values = {};
  root.updateMatrixWorld(true);
  near(new Vector3().setFromMatrixPosition(door.matrixWorld).toArray(), [6, 0, 0], TOL, 'no value: as drawn');
  values = { 'Field/Elements/door': 2 };
  root.updateMatrixWorld(true);
  near(new Vector3().setFromMatrixPosition(door.matrixWorld).toArray(), [6, 2, 0], TOL, 'a new value');
  driver.release();
  assert.equal(door.matrixAutoUpdate, true, 'the node updates itself again');
  root.updateMatrixWorld(true);
  near(new Vector3().setFromMatrixPosition(door.matrixWorld).toArray(), [6, 0, 0], TOL, 'released: as drawn, and it stays so');
  const rig = buildFieldRig(root, frameToPedroMatrix('pedro', S), parseFieldComponentsBlock({ x: { parts: ['Nope'] } }, 'sidecar').list);
  assert.deepEqual(rig.found, { x: false });
});

// ------------------------------------------------------------------------------------------------ the local glTF field

/** A .gltf with one triangle mesh used by four named nodes: a door with a piece inside, a loose piece, and a frame. */
function sampleGltf(uri) {
  const pos = new Float32Array([0, 0, 0, 0.01, 0, 0, 0, 0.01, 0]);
  const b64 = Buffer.from(pos.buffer).toString('base64');
  return JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0, 1, 2] }],
    nodes: [
      { name: 'Door A', mesh: 0, translation: [0, 0, 0], children: [3] },
      { name: 'Ball_01', mesh: 0 },
      { name: 'Frame', mesh: 0 },
      { name: 'Ball_02', mesh: 0 },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [0.01, 0.01, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36, uri: uri ?? `data:application/octet-stream;base64,${b64}` }],
  });
}

const TRIANGLE = new Uint8Array(new Float32Array([0, 0, 0, 0.01, 0, 0, 0, 0.01, 0]).buffer);

test('a local .gltf keeps its named nodes; the omit pattern hides pieces but never a component or what holds it; the G47 value moves it', async () => {
  const [def] = parseFieldComponentsBlock({ door: { parts: ['Door A'], kind: 'slide', axis: [1, 0, 0], units: 'in' } }, 'sidecar').list;
  const list = [def];
  setRobotValuesReader(() => ({ topics: { 'Log/Field/Elements/door': { name: 'Log/Field/Elements/door', type: 'double', writable: false } }, values: { 'Log/Field/Elements/door': 10 } }));
  try {
    // a .gltf is packed into one GLB at import (here its buffer is a file next to it)
    const glb = await gltfToGlb(sampleGltf('mesh.bin'), '/cad/field.gltf', async (p) => {
      assert.equal(p, '/cad/mesh.bin');
      return TRIANGLE;
    });
    assert.equal(isGlb(glb), true);
    const object = await officialFieldObject(glb, PRESET, S, { omit: ' ball , frame* ', presetId: 'test-local', model: 'local', components: () => list });
    const byName = {};
    object.traverse((o) => {
      if (o.name) byName[o.name] = o;
    });
    assert.equal(byName.Door_A.visible, true, 'the component stays');
    assert.equal(byName.Ball_01.visible, false);
    assert.equal(byName.Ball_02.visible, false, 'a piece inside a component may be omitted');
    assert.equal(byName.Frame.visible, false);
    assert.equal(object.userData.omitted, 3);
    const before = worldToPedro(S, new Vector3().setFromMatrixPosition(byName.Door_A.matrixWorld).toArray());
    object.updateMatrixWorld(true);
    const after = worldToPedro(S, new Vector3().setFromMatrixPosition(byName.Door_A.matrixWorld).toArray());
    // the GLB origin is the field center; ftc +x is Pedro -y
    near(after, [S / 2, S / 2 - 10, 0], 1e-3, 'slid 10 in along FTC +x from the field center');
    assert.ok(before.every(Number.isFinite));
    assert.deepEqual(useFieldComponents.getState().found[foundKey('test-local', 'local')], { door: true });
  } finally {
    setRobotValuesReader(null);
  }
});

test('the omit matcher: comma-separated words anywhere in a name, * for any text, case ignored; empty means none', () => {
  assert.equal(omitMatcher(''), null);
  assert.equal(omitMatcher(' , '), null);
  const m = omitMatcher('ball, piece*red');
  assert.equal(m('Big_BALL_3'), true);
  assert.equal(m('Piece_07_Red'), true);
  assert.equal(m('Piece_07_Blue'), false);
  assert.equal(m('Frame'), false);
  assert.equal(m(''), false);
  assert.equal(omitMatcher('a.b')('axb'), false, 'regex characters are literal');
  assert.equal(omitMatcher('game piece')('Game_Piece_3'), true, 'a space matches the loader\'s underscore');
  const root = new Group();
  const keep = new Object3D();
  keep.name = 'Ball holder';
  root.add(keep);
  assert.equal(protectedNodes(root, [{ parts: ['Ball holder'] }]).has(keep), true);
});

test('local import helpers: kinds, the GLB magic, sidecar names, resources kept inside the model folder', async () => {
  assert.equal(localFieldKind('C:\\f\\Field.GLB'), 'glb');
  assert.equal(localFieldKind('/f/field.gltf'), 'gltf');
  assert.equal(localFieldKind('/f/field.step'), null);
  assert.equal(isGlb(new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 0, 0, 0, 0])), true);
  assert.equal(isGlb(new Uint8Array(12)), false);
  assert.deepEqual(localFieldFileNames('biobuzz-2026'), { glb: 'local-field-biobuzz-2026.glb', json: 'local-field-biobuzz-2026.json' });
  assert.deepEqual(sidecarCandidates('C:\\cad\\view\\Field v2.glb'), ['C:\\cad\\view\\field3d.local.json', 'C:\\cad\\view\\Field v2.field3d.json']);
  assert.equal(relativeResource('bin/a%20b.bin'), 'bin/a b.bin');
  for (const bad of ['../x.bin', 'a/../../x', '/etc/x', 'C:/x.bin', 'http://x/y.bin', 'file:///x']) assert.equal(relativeResource(bad), null, bad);
  const asked = [];
  const glb = await gltfToGlb(
    JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ uri: 'mesh.bin', byteLength: 3 }, { uri: 'data:application/octet-stream;base64,BAUG', byteLength: 3 }],
      bufferViews: [{ buffer: 0, byteLength: 3 }, { buffer: 1, byteOffset: 1, byteLength: 2 }],
      images: [{ uri: 'tex.jpg' }],
    }),
    '/cad/field.gltf',
    async (p) => {
      asked.push(p);
      return new Uint8Array([1, 2, 3]);
    },
  );
  assert.deepEqual(asked, ['/cad/mesh.bin', '/cad/tex.jpg']);
  const dv = new DataView(glb.buffer);
  assert.equal(dv.getUint32(8, true), glb.byteLength, 'the GLB length');
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)));
  const bin = glb.subarray(20 + jsonLen + 8);
  assert.deepEqual(json.buffers, [{ byteLength: 12 }], 'one binary chunk, each part on a 4-byte boundary');
  assert.deepEqual(json.bufferViews.map((v) => [v.buffer, v.byteOffset, v.byteLength]), [[0, 0, 3], [0, 5, 2], [0, 8, 3]]);
  assert.deepEqual([...bin.subarray(5, 7)], [5, 6], 'the data uri buffer, at its view offset');
  assert.deepEqual(json.images, [{ bufferView: 2, mimeType: 'image/jpeg' }]);
  await assert.rejects(gltfToGlb(JSON.stringify({ buffers: [{ uri: '../secret.bin' }] }), '/cad/f.gltf', async () => new Uint8Array()), /outside its folder/);
  await assert.rejects(gltfToGlb('not json', '/cad/f.gltf', async () => new Uint8Array()), /not a glTF model/);
});

test('the binding draws a local model in place of the official import, and its own field with a plain line when it cannot read it', async () => {
  const shown = [];
  const binding = bindOfficialField({ presetId: () => 'biobuzz-2026', size: () => S, onObject: (o) => shown.push(o) });
  const local = { presetId: 'biobuzz-2026', path: path.join(APP, 'no-such-local-field.glb'), kind: 'glb', sourceName: 'x.glb', sourcePath: '', bytes: 1, modified: 1, sidecarPath: '', sidecar: null, omit: '' };
  patchOfficialField('biobuzz-2026', { checked: true, info: { presetId: 'biobuzz-2026', cached: false }, local: { ...local, path: '' } });
  setOfficialFieldOn('biobuzz-2026', true);
  assert.equal(officialFieldState('biobuzz-2026').load, 'idle', 'no path (the audit\'s made-up model): nothing is read');
  patchOfficialField('biobuzz-2026', { local });
  for (let i = 0; i < 50 && officialFieldState('biobuzz-2026').load !== 'error'; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(officialFieldState('biobuzz-2026').message, OFFICIAL_FIELD_MESSAGES.localLoadFailed);
  assert.ok(shown.every((o) => o === null));
  binding.dispose();
  setOfficialFieldOn('biobuzz-2026', false);
  patchOfficialField('biobuzz-2026', { local: null, load: 'idle', message: '' });
});

// ------------------------------------------------------------------------------------------------ rules

test('no season or team words in the code; the season data stays in the pack', () => {
  for (const rel of ['src/field/3d/fieldComponents.ts', 'src/field/3d/officialFieldMesh.ts', 'src/pages/field3d/OfficialFieldDialog.tsx']) {
    const src = read(rel);
    assert.doesNotMatch(src, new RegExp(['hive', 'pollen', 'nectar', 'bio' + 'buzz', '3806' + '3', 'queen ?' + 'bee'].join('|'), 'i'), rel);
  }
  assert.ok(PACK.fieldComponents.hiveRed && PACK.fieldComponents.hiveBlue);
});

test('the local copies sit in a folder the repository ignores, and the dialog takes glb and gltf beside zip and STEP', (t) => {
  const dialog = read('src/pages/field3d/OfficialFieldDialog.tsx');
  assert.match(dialog, /extensions: \['zip', 'step', 'stp', 'glb', 'gltf'\]/);
  const git = spawnSync('git', ['-C', APP, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' });
  if (git.status !== 0) return t.skip('not a git checkout');
  for (const rel of ['app/field-cad/local-field-biobuzz-2026.glb', 'app/field-cad/local-field-biobuzz-2026.json']) {
    const r = spawnSync('git', ['-C', path.resolve(APP, '..'), 'check-ignore', '-q', '--no-index', rel]);
    assert.equal(r.status, 0, `${rel} is ignored`);
  }
});
