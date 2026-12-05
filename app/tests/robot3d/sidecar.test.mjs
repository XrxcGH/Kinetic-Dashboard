// Unit tests for shared/robot3d.ts: the robot3d.json sidecar (format kinetic.robot3d/1): round trip, unknown keys kept at
// every level, bad values listed with their paths (and replaced by defaults), and the camera preset.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CAMERA_PRESETS,
  cameraPreset,
  emptyRobot3d,
  findPoi,
  LIMELIGHT_3A,
  newPoi,
  parseRobot3d,
  POI_TYPES,
  poiLabelText,
  QUALITY_TRIANGLES,
  ROBOT3D_FORMAT,
  robot3dToJson,
  uniquePoiId,
} from '../../shared/robot3d.ts';

/** A full sidecar as the importer would write it. */
function sample() {
  return {
    format: 'kinetic.robot3d/1',
    name: 'Practice robot',
    model: 'robot.glb',
    alignment: {
      matrix: [0.0393700787, 0, 0, 0, 0, 0.0393700787, 0, 0, 0, 0, 0.0393700787, 0, -1.5, 0.25, 0, 1],
      units: 'mm',
      upAxis: 'z',
      forward: [1, 0, 0],
      floorOffsetIn: 0,
    },
    quality: { preset: 'medium', triangles: 149_812, originalTriangles: 2_310_440 },
    parts: [
      { name: 'Chassis', color: '#3a3f44', triangles: 80_000, hidden: false, noSimplify: false },
      { name: 'Camera mount NOSIMPLIFY', color: '#d0d0d0', triangles: 1_200, hidden: false, noSimplify: true },
    ],
    pois: [
      {
        id: 'camera',
        name: 'Camera',
        type: 'camera',
        color: '#2f80ed',
        label: 'Rear camera',
        xIn: -3.655,
        yIn: 0,
        zIn: 14.25,
        yawDeg: 180,
        pitchDeg: 40,
        rollDeg: 0,
        camera: { hfovDeg: 54.5, vfovDeg: 42, resolution: [640, 480], preset: 'limelight3a' },
        visible: true,
        notes: 'Measured from CAD.',
      },
      {
        id: 'intake',
        name: 'Intake',
        type: 'intake',
        color: '#27ae60',
        label: '',
        xIn: 8,
        yIn: 0,
        zIn: 2,
        yawDeg: 0,
        pitchDeg: 0,
        rollDeg: 0,
        direction: [1, 0, -0.2],
        visible: false,
        notes: '',
      },
    ],
    components: [
      { name: 'Turret', parts: ['Turret ring', 'Shooter'], kind: 'rotate', pivotIn: [0, 0, 10], axis: [0, 0, 1], topic: 'Turret/Angle', scale: 1, offset: 0, units: 'deg' },
      { name: 'Lift', parts: ['Stage 1'], kind: 'slide', pivotIn: [0, 0, 4], axis: [0, 0, 1], topic: 'Lift/Position', scale: 1, offset: 0, units: 'in' },
    ],
  };
}

test('a full sidecar parses with no errors and round-trips through the file text', () => {
  const raw = sample();
  const { value, errors } = parseRobot3d(raw);
  assert.deepEqual(errors, []);
  assert.deepEqual(value, raw);
  const text = robot3dToJson(value);
  assert.ok(text.endsWith('}\n'));
  const again = parseRobot3d(text);
  assert.deepEqual(again.errors, []);
  assert.deepEqual(again.value, value);
  assert.equal(robot3dToJson(again.value), text);
});

test('unknown keys are kept at every level', () => {
  const raw = sample();
  raw.futureTop = { a: 1 };
  raw.alignment.futureAlign = 'x';
  raw.quality.futureQuality = [1, 2];
  raw.parts[0].futurePart = true;
  raw.pois[0].futurePoi = 'kept';
  raw.pois[0].camera.distortion = [0.1, -0.02];
  raw.components[1].futureComponent = null;
  const { value, errors } = parseRobot3d(raw);
  assert.deepEqual(errors, []);
  assert.deepEqual(value.futureTop, { a: 1 });
  assert.equal(value.alignment.futureAlign, 'x');
  assert.deepEqual(value.quality.futureQuality, [1, 2]);
  assert.equal(value.parts[0].futurePart, true);
  assert.equal(value.pois[0].futurePoi, 'kept');
  assert.deepEqual(value.pois[0].camera.distortion, [0.1, -0.02]);
  assert.ok('futureComponent' in value.components[1]);
  // And they survive a write and a re-read.
  assert.deepEqual(parseRobot3d(robot3dToJson(value)).value, value);
});

test('bad values are listed with their paths and replaced by defaults; the rest of the file still loads', () => {
  const raw = sample();
  raw.name = 7;
  raw.model = 42;
  raw.alignment.matrix = [1, 0, 0];
  raw.alignment.units = 'cm';
  raw.alignment.forward = [0, 0, 0];
  raw.quality.preset = 'ultra';
  raw.quality.triangles = -5;
  raw.parts[1].color = 'red';
  raw.pois[0].camera.resolution = [640, 'tall'];
  raw.pois[0].camera.hfovDeg = 0;
  raw.pois[0].pitchDeg = 120;
  raw.pois[0].type = 'laser';
  raw.pois[1].xIn = '8';
  raw.pois[1].direction = [0, 0, 0];
  raw.pois[1].visible = 'yes';
  raw.components[0].units = 'in';
  raw.components[1].axis = [0, 1];
  raw.components[1].parts = ['Stage 1', 3];
  const { value, errors } = parseRobot3d(raw);
  const paths = errors.map((e) => e.path);
  assert.deepEqual(paths, [
    'name',
    'model',
    'alignment.matrix',
    'alignment.units',
    'alignment.forward',
    'quality.preset',
    'quality.triangles',
    'parts[1].color',
    'pois[0].type',
    'pois[0].pitchDeg',
    'pois[0].camera.hfovDeg',
    'pois[0].camera.resolution[1]',
    'pois[1].xIn',
    'pois[1].visible',
    'pois[1].direction',
    'components[0].units',
    'components[1].parts[1]',
    'components[1].axis',
  ]);
  for (const e of errors) assert.ok(e.message.length > 0 && /\.$/.test(e.message), `message ends in a period: ${e.message}`);
  // Defaults in place of the bad values; good neighbors kept.
  assert.equal(value.name, '');
  assert.equal(value.model, null);
  assert.deepEqual(value.alignment.matrix, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  assert.equal(value.alignment.units, 'in');
  assert.deepEqual(value.alignment.forward, [1, 0, 0]);
  assert.equal(value.alignment.upAxis, 'z');
  assert.equal(value.quality.preset, 'medium');
  assert.equal(value.quality.triangles, 0);
  assert.equal(value.quality.originalTriangles, 2_310_440);
  assert.equal(value.parts[1].color, '#a0a4a8');
  assert.equal(value.pois[0].type, 'custom');
  assert.equal(value.pois[0].pitchDeg, 0);
  assert.equal(value.pois[0].camera.hfovDeg, LIMELIGHT_3A.hfovDeg);
  assert.deepEqual(value.pois[0].camera.resolution, [640, 480]);
  assert.equal(value.pois[0].zIn, 14.25);
  assert.equal(value.pois[1].xIn, 0);
  assert.equal(value.pois[1].direction, undefined);
  assert.equal(value.pois[1].visible, true);
  assert.equal(value.components[0].units, 'deg');
  assert.deepEqual(value.components[1].axis, [1, 0, 0]);
  assert.deepEqual(value.components[1].parts, ['Stage 1']);
  // The error text names what it found.
  assert.match(errors.find((e) => e.path === 'alignment.units').message, /"cm"/);
  assert.match(errors.find((e) => e.path === 'pois[0].type').message, /camera, intake, shooterExit, sensor, wheel, centerOfMass, or custom/);
});

test('list entries that are not objects are dropped and listed; repeated POI ids are renamed', () => {
  const raw = sample();
  raw.pois = ['oops', raw.pois[0], { ...raw.pois[1], id: 'camera', name: 'Second camera' }, { ...raw.pois[1], xIn: 'far' }];
  raw.parts = 5;
  const { value, errors } = parseRobot3d(raw);
  // The rename is listed where the repeated POI sits, before the errors of later POIs.
  assert.deepEqual(errors.map((e) => e.path), ['parts', 'pois[0]', 'pois[2].id', 'pois[3].xIn']);
  assert.deepEqual(value.parts, []);
  assert.deepEqual(value.pois.map((p) => p.id), ['camera', 'camera-2', 'intake']);
  assert.match(errors[2].message, /renamed "camera-2"/);
  // A rename never takes an id a later POI uses.
  const later = parseRobot3d({ format: ROBOT3D_FORMAT, pois: [newPoi('camera', 'camera'), newPoi('camera', 'camera'), newPoi('camera-2', 'camera')] });
  assert.deepEqual(later.value.pois.map((p) => p.id), ['camera', 'camera-3', 'camera-2']);
  assert.deepEqual(later.errors.map((e) => e.path), ['pois[1].id']);
});

test('missing required POI values are listed; optional ones take defaults silently', () => {
  const { value, errors } = parseRobot3d({ format: ROBOT3D_FORMAT, pois: [{ type: 'camera', camera: {} }] });
  assert.deepEqual(errors.map((e) => e.path), [
    'pois[0].id',
    'pois[0].name',
    'pois[0].xIn',
    'pois[0].yIn',
    'pois[0].zIn',
    'pois[0].camera.hfovDeg',
    'pois[0].camera.vfovDeg',
    'pois[0].camera.resolution',
  ]);
  const poi = value.pois[0];
  assert.equal(poi.id, 'poi-1');
  assert.equal(poi.name, 'poi-1');
  assert.equal(poi.color, '#2f80ed');
  assert.equal(poi.visible, true);
  assert.equal(poi.label, '');
  assert.deepEqual(poi.camera, { hfovDeg: 54.5, vfovDeg: 42, resolution: [640, 480] });
});

test('a minimal file gets every default with no errors', () => {
  const { value, errors } = parseRobot3d({ format: ROBOT3D_FORMAT });
  assert.deepEqual(errors, []);
  assert.deepEqual(value, emptyRobot3d());
});

test('not a robot3d file: value is null with one plain error', () => {
  for (const [raw, path, re] of [
    [null, '', /object/],
    [[1, 2], '', /object/],
    ['{not json', '', /Not valid JSON/],
    [{}, 'format', /Missing/],
    [{ format: 'kinetic.season/1' }, 'format', /kinetic\.robot3d\/1/],
    [{ format: 'kinetic.robot3d/2' }, 'format', /version 2.*Update Kinetic/],
  ]) {
    const r = parseRobot3d(raw);
    assert.equal(r.value, null);
    assert.equal(r.errors.length, 1);
    assert.equal(r.errors[0].path, path);
    assert.match(r.errors[0].message, re);
  }
});

test('the parser never throws on odd input', () => {
  const odd = [undefined, 0, true, 'null', '[]', { format: ROBOT3D_FORMAT, pois: [null, [], 1], components: [{}], alignment: [], quality: 'x' }];
  for (const raw of odd) assert.doesNotThrow(() => parseRobot3d(raw));
  const r = parseRobot3d(odd[odd.length - 1]);
  assert.deepEqual(r.errors.map((e) => e.path), ['alignment', 'quality', 'pois[0]', 'pois[1]', 'pois[2]', 'components[0].name']);
  assert.equal(r.value.components[0].units, 'deg');
});

test('Limelight 3A preset and the helpers', () => {
  assert.deepEqual(LIMELIGHT_3A, { id: 'limelight3a', name: 'Limelight 3A', hfovDeg: 54.5, vfovDeg: 42, resolution: [640, 480] });
  assert.equal(cameraPreset('limelight3a'), LIMELIGHT_3A);
  assert.equal(cameraPreset('nope'), undefined);
  assert.ok(CAMERA_PRESETS.includes(LIMELIGHT_3A));
  assert.equal(QUALITY_TRIANGLES.medium, 150_000);
  const cam = newPoi('camera', 'camera');
  assert.equal(cam.name, 'Camera');
  assert.deepEqual(cam.camera, { hfovDeg: 54.5, vfovDeg: 42, resolution: [640, 480], preset: 'limelight3a' });
  assert.equal(newPoi('x', 'centerOfMass').name, 'Center of mass');
  assert.equal(newPoi('x', 'intake').camera, undefined);
  for (const t of POI_TYPES) assert.deepEqual(parseRobot3d({ format: ROBOT3D_FORMAT, pois: [newPoi('p', t)] }).errors, []);
  assert.equal(uniquePoiId([{ id: 'camera' }, { id: 'camera-2' }], 'camera'), 'camera-3');
  assert.equal(uniquePoiId([], ' '), 'poi');
  const r = parseRobot3d(sample()).value;
  assert.equal(findPoi(r, ' camera ').id, 'camera');
  assert.equal(findPoi(r, 'intake').name, 'Intake');
  assert.equal(findPoi(r, 'missing'), undefined);
  assert.equal(poiLabelText(r.pois[0]), 'Rear camera');
  assert.equal(poiLabelText(r.pois[1]), 'Intake');
});
