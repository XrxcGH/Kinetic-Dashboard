// The Kinetic demo robot (item 8 S8): app/scripts/make-demo-robot.mjs and its generated files, src/assets/robot3d/
// demo-robot.glb and demo-robot3d.json, with their copies in tests/fixtures/robot3d/.
// Checks: the GLB parses through shared/cad/formats/gltf.ts and the sidecar through shared/robot3d.ts with no errors,
// the parts match, the triangle count is inside the Medium budget, every POI sits inside the model's bounding box, the
// GLB is under 200 KB (and git reads it as binary), the Camera POI is the simulator's demo camera mount
// (DemoConstants.Vision), and the generator is deterministic and up to date: run into a temp folder, it writes the same
// bytes as the checked-in files.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseGltf } from '../../shared/cad/formats/gltf.ts';
import { docBBox, docTriangles } from '../../shared/cad/meshDoc.ts';
import { DEFAULT_SCENE, STATIC_GROUP } from '../../shared/cad/glbWrite.ts';
import { LIMELIGHT_3A, POI_TYPE_LABEL, QUALITY_TRIANGLES, parseRobot3d } from '../../shared/robot3d.ts';
import { INCHES_PER, mat4Multiply, mat4Scale, mat4TransformPoint } from '../../shared/robot3dFrames.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = path.join(APP, 'scripts', 'make-demo-robot.mjs');
const ASSETS = path.join(APP, 'src', 'assets', 'robot3d');
const FIXTURES = path.join(APP, 'tests', 'fixtures', 'robot3d');
const GLB = 'demo-robot.glb';
const SIDECAR = 'demo-robot3d.json';
const MAX_BYTES = 200 * 1024;
/** Quantized positions land within a few thousandths of an inch of the built ones. */
const TOLERANCE_IN = 0.01;

const glbBytes = fs.readFileSync(path.join(FIXTURES, GLB));
const sidecarText = fs.readFileSync(path.join(FIXTURES, SIDECAR), 'utf8');

function readSidecar() {
  const { value, errors } = parseRobot3d(sidecarText);
  assert.deepEqual(errors, [], 'the sidecar parses with no errors');
  assert.ok(value);
  return value;
}

/** The GLB's bounding box in robot-frame inches: meters to the sidecar's units, then its alignment matrix. */
function robotBBox(doc, alignment) {
  const unitsPerMeter = INCHES_PER.m / INCHES_PER[alignment.units];
  const m = mat4Multiply(alignment.matrix, mat4Scale(unitsPerMeter));
  const b = docBBox(doc);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const x of [b.min[0], b.max[0]]) {
    for (const y of [b.min[1], b.max[1]]) {
      for (const z of [b.min[2], b.max[2]]) {
        const p = mat4TransformPoint(m, [x, y, z]);
        for (let i = 0; i < 3; i++) {
          min[i] = Math.min(min[i], p[i]);
          max[i] = Math.max(max[i], p[i]);
        }
      }
    }
  }
  return { min, max };
}

test('the test copies match the generated assets byte for byte', () => {
  for (const name of [GLB, SIDECAR]) {
    assert.ok(fs.readFileSync(path.join(ASSETS, name)).equals(fs.readFileSync(path.join(FIXTURES, name))), `${name} copy matches`);
  }
});

test('the generator is deterministic and the checked-in files are up to date', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-demo-robot-'));
  try {
    for (const run of ['first', 'second']) {
      const r = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', SCRIPT, '--out', tmp], {
        cwd: APP,
        encoding: 'utf8',
      });
      assert.equal(r.status, 0, `${run} run exits 0: ${r.stderr}`);
      for (const name of [GLB, SIDECAR]) {
        const made = fs.readFileSync(path.join(tmp, name));
        assert.ok(made.equals(fs.readFileSync(path.join(ASSETS, name))), `${run} run writes the same ${name} (rerun the script and commit)`);
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('the GLB is small, binary to git, and compressed like Kinetic\'s own GLBs (C8)', () => {
  assert.ok(glbBytes.byteLength < MAX_BYTES, `${glbBytes.byteLength} bytes is under 200 KB`);
  // git's text=auto calls a file binary when its first 8000 bytes hold a NUL, so no line-ending conversion touches it.
  assert.ok(glbBytes.subarray(0, 8000).includes(0), 'the GLB has a NUL byte early (git sees it as binary)');
  assert.equal(glbBytes.readUInt32LE(0), 0x46546c67, 'GLB magic');
  const jsonLength = glbBytes.readUInt32LE(12);
  const json = JSON.parse(glbBytes.subarray(20, 20 + jsonLength).toString('utf8'));
  assert.ok(json.extensionsUsed.includes('EXT_meshopt_compression'), 'meshopt compressed');
  assert.ok(json.extensionsUsed.includes('KHR_mesh_quantization'), 'quantized');
  assert.equal(json.scenes[json.scene].name, DEFAULT_SCENE);
});

test('the sidecar is LF text with a final newline', () => {
  assert.ok(!sidecarText.includes('\r'), 'no CR');
  assert.ok(sidecarText.endsWith('}\n'));
});

test('the GLB parses, and its parts and triangles match the sidecar', async () => {
  const doc = await parseGltf(glbBytes);
  const sidecar = readSidecar();
  assert.equal(sidecar.model, GLB);
  assert.deepEqual(
    doc.parts.map((p) => p.name),
    sidecar.parts.map((p) => p.name),
    'one GLB part per sidecar part, in the same order',
  );
  for (const name of ['Chassis', 'Wheels', 'Bumpers', 'Turret', 'Shooter', 'Camera']) {
    assert.ok(doc.parts.some((p) => p.name === name), `has ${name}`);
  }
  const triangles = docTriangles(doc);
  assert.equal(triangles, sidecar.quality.triangles);
  assert.equal(sidecar.parts.reduce((n, p) => n + p.triangles, 0), triangles);
  assert.equal(sidecar.quality.preset, 'medium');
  assert.ok(triangles > 0 && triangles <= QUALITY_TRIANGLES.medium, `${triangles} triangles is inside the Medium budget`);
});

test('the turret and shooter are components; the rest sit under the static group', async () => {
  const sidecar = readSidecar();
  const [turret] = sidecar.components;
  assert.equal(sidecar.components.length, 1);
  assert.equal(turret.name, 'Turret');
  assert.equal(turret.kind, 'rotate');
  assert.deepEqual(turret.axis, [0, 0, 1]);
  assert.equal(turret.topic, '', 'not bound to a topic (generic)');
  const partNames = new Set(sidecar.parts.map((p) => p.name));
  for (const p of turret.parts) assert.ok(partNames.has(p), `component part ${p} is in the part list`);

  const jsonLength = glbBytes.readUInt32LE(12);
  const json = JSON.parse(glbBytes.subarray(20, 20 + jsonLength).toString('utf8'));
  const top = json.scenes[json.scene].nodes.map((i) => json.nodes[i].name);
  assert.deepEqual(top, [STATIC_GROUP, ...turret.parts]);
});

test('the model stands on the floor at the robot origin and is 18 x 18 in overall', async () => {
  const doc = await parseGltf(glbBytes);
  const sidecar = readSidecar();
  assert.equal(sidecar.alignment.units, 'in');
  const b = robotBBox(doc, sidecar.alignment);
  const near = (a, e, what) => assert.ok(Math.abs(a - e) < TOLERANCE_IN, `${what}: ${a} is about ${e}`);
  near(b.min[2], 0, 'lowest point is the floor');
  near(b.min[0], -9, 'back');
  near(b.max[0], 9, 'front');
  near(b.min[1], -9, 'right');
  near(b.max[1], 9, 'left');
  assert.ok(b.max[2] > 6 && b.max[2] < 18, `height ${b.max[2]} in fits the 18 in cube`);
});

test('the POIs are Camera (Limelight 3A), Intake, Shooter exit, and Center of mass, all inside the bounding box', async () => {
  const doc = await parseGltf(glbBytes);
  const sidecar = readSidecar();
  const b = robotBBox(doc, sidecar.alignment);
  assert.deepEqual(
    sidecar.pois.map((p) => [p.name, p.type]),
    [
      [POI_TYPE_LABEL.camera, 'camera'],
      [POI_TYPE_LABEL.intake, 'intake'],
      [POI_TYPE_LABEL.shooterExit, 'shooterExit'],
      [POI_TYPE_LABEL.centerOfMass, 'centerOfMass'],
    ],
  );
  for (const poi of sidecar.pois) {
    const p = [poi.xIn, poi.yIn, poi.zIn];
    for (let i = 0; i < 3; i++) {
      assert.ok(p[i] >= b.min[i] - TOLERANCE_IN && p[i] <= b.max[i] + TOLERANCE_IN, `${poi.name} axis ${'xyz'[i]} ${p[i]} is inside [${b.min[i]}, ${b.max[i]}]`);
    }
  }
  const camera = sidecar.pois[0];
  assert.deepEqual(camera.camera, {
    hfovDeg: LIMELIGHT_3A.hfovDeg,
    vfovDeg: LIMELIGHT_3A.vfovDeg,
    resolution: LIMELIGHT_3A.resolution,
    preset: LIMELIGHT_3A.id,
  });
  // one camera mount: the Camera POI is the simulator's demo camera (DemoConstants.Vision), read from the Java source
  const java = fs.readFileSync(path.join(APP, '..', 'robot', 'sim', 'src', 'com', 'kinetic', 'sim', 'DemoConstants.java'), 'utf8');
  const v = java.slice(java.indexOf('public static final class Vision'));
  const javaNum = (name) => Number(new RegExp(`\\b${name} = (-?[\\d.]+);`).exec(v)?.[1]);
  const rolled = /\bCAMERA_RESULTS_ROLLED_180 = (true|false);/.exec(v)?.[1];
  assert.deepEqual(
    [camera.xIn, camera.yIn, camera.zIn, camera.yawDeg, camera.pitchDeg, camera.rollDeg],
    [javaNum('CAMERA_FORWARD_IN'), javaNum('CAMERA_LEFT_IN'), javaNum('CAMERA_HEIGHT_IN'), javaNum('CAMERA_YAW_DEG'), javaNum('CAMERA_PITCH_UP_DEG'), rolled === 'true' ? 180 : 0],
    'the Camera POI is DemoConstants.Vision (rerun scripts/make-demo-robot.mjs after changing it)',
  );
});
