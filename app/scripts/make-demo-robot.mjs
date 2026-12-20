// The Kinetic demo robot (item 8 S8, ROBOT3D-SPEC §1 and §2): a robot model Kinetic makes itself, so a team without CAD
// (and the UI audit) still sees a model in the 3D field. Generic shapes only (no team's geometry, no season's robot):
// a chassis (two side rails and a deck plate), four wheels, a bumper ring, an intake roller, a turret with a shooter
// barrel, and a camera block with its lens.
//
// Outputs (byte-for-byte the same on every run, so the generated files can be checked in and tested):
// - demo-robot.glb: written by shared/cad/glbWrite.ts `writeGlb` (meters, positions quantized with
//   KHR_mesh_quantization and buffers packed with EXT_meshopt_compression, item 8 C8). Static parts sit under the
//   `Static parts` group, one node per part (each part has its own color, so every node keeps its part name); the
//   turret and the shooter are components (their own top-level nodes) so articulation can turn them later.
// - demo-robot3d.json: the sidecar (shared/robot3d.ts, format kinetic.robot3d/1, written with `robot3dToJson`): the part
//   list from the GLB, the Turret component (not bound to a topic), and four POIs: Camera (the Limelight 3A preset from
//   CAMERA_PRESETS), Intake, Shooter exit, and Center of mass.
//
// One camera mount: the simulator's demo robot camera (robot/sim/src/com/kinetic/sim/DemoConstants.java, class Vision:
// CAMERA_FORWARD_IN, CAMERA_LEFT_IN, CAMERA_HEIGHT_IN, CAMERA_YAW_DEG, CAMERA_PITCH_UP_DEG, and
// CAMERA_RESULTS_ROLLED_180) is read here, so the Camera POI (the lens) and the camera block sit exactly where the
// simulator's camera is, and the 3D page's view cone and Camera check agree with what the simulator's Limelight sees.
// The block stands on a small bracket from the deck, clear of the turret. Change the mount in DemoConstants.java, then
// rerun this script (tests/robot3d/demo.test.mjs fails until the files match).
//
// The model is built in the robot frame (shared/robot3dFrames.ts): inches, +X forward, +Y left, +Z up, the origin at
// the tracking point on the floor, which here is the frame center. So the sidecar's alignment is the identity with
// units `in` (src/field/3d/robotMesh.ts `modelToRobotMatrix` scales the GLB's meters back to inches first). The frame
// is 16 x 16 in, and the 1 in bumpers make it 18 x 18 in overall; the lowest point (the wheels) is the floor.
//
// Run from app/ (Node 22.18+ runs the .ts modules directly):
//   node scripts/make-demo-robot.mjs              writes src/assets/robot3d/ and the test copies in tests/fixtures/robot3d/
//   node scripts/make-demo-robot.mjs --out <dir>  writes the two files to <dir> only (tests/robot3d/demo.test.mjs)
//
// App code does not import these files yet: the Robot 3D page (item 8 S14) decides how they are bundled.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { colorToHex, makeDoc, makePart } from '../shared/cad/meshDoc.ts';
import { writeGlb } from '../shared/cad/glbWrite.ts';
import {
  cameraFromPreset,
  cameraPreset,
  emptyRobot3d,
  newPoi,
  robot3dToJson,
} from '../shared/robot3d.ts';
import { mat4Chain, mat4FromYawPitchRoll, mat4Identity, mat4TransformPoint, mat4Translation } from '../shared/robot3dFrames.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEMO_CONSTANTS = path.join(APP, '..', 'robot', 'sim', 'src', 'com', 'kinetic', 'sim', 'DemoConstants.java');
export const ASSET_DIR = path.join(APP, 'src', 'assets', 'robot3d');
export const FIXTURE_DIR = path.join(APP, 'tests', 'fixtures', 'robot3d');
export const GLB_NAME = 'demo-robot.glb';
export const SIDECAR_NAME = 'demo-robot3d.json';
export const DEMO_NAME = 'Kinetic demo robot';

const DEG = Math.PI / 180;

// ------------------------------------------------------------------------------------------------ dimensions (inches)

const FRAME = 16; // frame length and width
const BUMPER = 1; // bumper thickness; the robot is FRAME + 2 * BUMPER = 18 in overall
const RAIL = { width: 1, z0: 1, z1: 4.5 };
const DECK = { z0: 4, z1: 4.5 };
const WHEEL = { radius: 2, width: 1.25, x: 5.5, y: 6.25, segments: 32 };
const BUMPER_Z = { z0: 0.75, z1: 3.25 };
const ROLLER = { radius: 1, x: 7, z: 1.25, halfLength: 5.5, segments: 24 };
const TURRET = { x: -2, y: 0, ringRadius: 3.5, ringTop: 5.25, body: [5, 5, 3.5], segments: 32 };
const BARREL = { radius: 1.25, length: 7, startZ: 7.5, pitchDeg: 25, segments: 24 };
const CAMERA = { size: [1.2, 3.2, 2], lensRadius: 0.5, lensDepth: 0.25, segments: 20 };
// The camera bracket: a post from the deck beside the turret (outside the circle its body sweeps) and an arm under the
// camera block. Its side offset is from the camera, to the robot's right.
const BRACKET = { width: 0.6, sideIn: 4, armDepth: 0.5 };
const CENTER_OF_MASS = [-0.75, 0, 4];

// sRGB colors, one per part (so `mergeByColor` keeps every part under its own name).
const COLORS = {
  Chassis: [0.29, 0.314, 0.345],
  Wheels: [0.133, 0.141, 0.157],
  Bumpers: [0.357, 0.42, 0.51],
  'Intake roller': [0.18, 0.49, 0.31],
  Turret: [0.788, 0.8, 0.82],
  Shooter: [0.69, 0.314, 0.227],
  Camera: [0.188, 0.204, 0.227],
  'Camera lens': [0.114, 0.306, 0.847],
};

/** The parts that move: their own top-level nodes in the GLB, and the sidecar's Turret component. */
const TURRET_PARTS = ['Turret', 'Shooter'];

// ------------------------------------------------------------------------------------------------ geometry

/** Collects triangles for one part. Faces have their own vertices, so computed normals keep boxes and caps flat. */
class PartBuilder {
  constructor() {
    this.positions = [];
    this.indices = [];
  }

  vertex(p) {
    this.positions.push(p[0], p[1], p[2]);
    return this.positions.length / 3 - 1;
  }

  tri(a, b, c) {
    this.indices.push(a, b, c);
  }

  /** A box of `size` centered at the local origin, placed by the 4 x 4 matrix `m`. Triangles face outward. */
  box(m, size) {
    const h = [size[0] / 2, size[1] / 2, size[2] / 2];
    for (let k = 0; k < 3; k++) {
      // Tangent axes a, b with e_a x e_b = e_k, so (-,-), (+,-), (+,+), (-,+) runs counter-clockwise seen from +e_k.
      const a = (k + 1) % 3;
      const b = (k + 2) % 3;
      for (const s of [1, -1]) {
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([ua, ub]) => {
          const p = [0, 0, 0];
          p[k] = s * h[k];
          p[a] = ua * h[a];
          p[b] = ub * h[b];
          return this.vertex(mat4TransformPoint(m, p));
        });
        if (s < 0) corners.reverse();
        this.tri(corners[0], corners[1], corners[2]);
        this.tri(corners[0], corners[2], corners[3]);
      }
    }
  }

  /** A closed cylinder from `p0` to `p1`. The side's vertices are shared (smooth); the caps have their own (flat). */
  cylinder(p0, p1, radius, segments) {
    const axis = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const len = Math.hypot(axis[0], axis[1], axis[2]);
    const w = axis.map((v) => v / len);
    // u is perpendicular to w; v = w x u, so u x v = w (right-handed).
    const helper = Math.abs(w[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const u = normalize(cross(helper, w));
    const v = cross(w, u);
    const at = (t, ang) => {
      const c = Math.cos(ang) * radius;
      const s = Math.sin(ang) * radius;
      return [0, 1, 2].map((i) => p0[i] + u[i] * c + v[i] * s + w[i] * t);
    };
    const angle = (i) => (2 * Math.PI * i) / segments;
    const bottom = [];
    const top = [];
    for (let i = 0; i < segments; i++) {
      bottom.push(this.vertex(at(0, angle(i))));
      top.push(this.vertex(at(len, angle(i))));
    }
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % segments;
      this.tri(bottom[i], bottom[j], top[j]);
      this.tri(bottom[i], top[j], top[i]);
    }
    const bottomCenter = this.vertex(p0);
    const topCenter = this.vertex(p1);
    const bottomRing = [];
    const topRing = [];
    for (let i = 0; i < segments; i++) {
      bottomRing.push(this.vertex(at(0, angle(i))));
      topRing.push(this.vertex(at(len, angle(i))));
    }
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % segments;
      this.tri(topCenter, topRing[i], topRing[j]);
      this.tri(bottomCenter, bottomRing[j], bottomRing[i]);
    }
  }

  part(name) {
    return makePart(name, Float32Array.from(this.positions), Uint32Array.from(this.indices), { color: COLORS[name], noSimplify: false });
  }
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(a) {
  const n = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / n, a[1] / n, a[2] / n];
}

const at = (x, y, z) => mat4Translation(x, y, z);

/** A point `distance` along the direction of `pitchDeg` (up positive, yaw 0) from `from`. */
function along(from, pitchDeg, distance) {
  return [from[0] + Math.cos(pitchDeg * DEG) * distance, from[1], from[2] + Math.sin(pitchDeg * DEG) * distance];
}

/** Rounded to a thousandth of an inch, for the sidecar. */
const r3 = (v) => Math.round(v * 1000) / 1000 + 0;

// ------------------------------------------------------------------------------------------------ the robot

/**
 * The simulator's demo camera mount from DemoConstants.java (class Vision), as a POI pose in the robot frame (inches,
 * degrees; +Y left, as CAMERA_LEFT_IN is): the lens position, yaw, pitch up, and roll 180 when the camera is mounted
 * upside down (CAMERA_RESULTS_ROLLED_180). Throws when a value is missing, so a renamed constant cannot pass silently.
 */
export function demoCameraMount(javaText = fs.readFileSync(DEMO_CONSTANTS, 'utf8')) {
  const at0 = javaText.indexOf('public static final class Vision');
  if (at0 < 0) throw new Error('DemoConstants.java has no class Vision');
  const v = javaText.slice(at0);
  const num = (name) => {
    const m = new RegExp(`\\b${name} = (-?[\\d.]+);`).exec(v);
    if (!m) throw new Error(`DemoConstants.Vision has no ${name}`);
    return Number(m[1]);
  };
  const rolled = /\bCAMERA_RESULTS_ROLLED_180 = (true|false);/.exec(v);
  if (!rolled) throw new Error('DemoConstants.Vision has no CAMERA_RESULTS_ROLLED_180');
  return {
    xIn: num('CAMERA_FORWARD_IN'),
    yIn: num('CAMERA_LEFT_IN'),
    zIn: num('CAMERA_HEIGHT_IN'),
    yawDeg: num('CAMERA_YAW_DEG'),
    pitchDeg: num('CAMERA_PITCH_UP_DEG'),
    rollDeg: rolled[1] === 'true' ? 180 : 0,
  };
}

/**
 * The camera block's placement (behind the lens along the optical axis, turned by the mount's yaw, pitch, and roll),
 * its lens (back and front centers; the front center is the mount), and its lowest point.
 */
function cameraGeometry(mount = demoCameraMount()) {
  const turn = mat4FromYawPitchRoll(mount.yawDeg, mount.pitchDeg, mount.rollDeg);
  const lensFront = [mount.xIn, mount.yIn, mount.zIn];
  const back = CAMERA.lensDepth + CAMERA.size[0] / 2;
  const axis = mat4TransformPoint(turn, [1, 0, 0]);
  const center = [0, 1, 2].map((i) => lensFront[i] - axis[i] * back);
  const m = mat4Chain(at(...center), turn);
  const lensBack = mat4TransformPoint(m, [CAMERA.size[0] / 2, 0, 0]);
  let bottom = null;
  for (const sx of [1, -1]) {
    for (const sy of [1, -1]) {
      for (const sz of [1, -1]) {
        const p = mat4TransformPoint(m, [sx * CAMERA.size[0] / 2, sy * CAMERA.size[1] / 2, sz * CAMERA.size[2] / 2]);
        if (!bottom || p[2] < bottom[2]) bottom = p;
      }
    }
  }
  return { m, center, lensBack, lensFront, bottom };
}

function barrelGeometry() {
  const start = [TURRET.x, TURRET.y, BARREL.startZ];
  return { start, end: along(start, BARREL.pitchDeg, BARREL.length) };
}

/** The demo robot's parts, in the robot frame (inches). */
export function demoParts() {
  const parts = [];

  const chassis = new PartBuilder();
  const railZ = (RAIL.z0 + RAIL.z1) / 2;
  const railY = FRAME / 2 - RAIL.width / 2;
  for (const s of [1, -1]) chassis.box(at(0, s * railY, railZ), [FRAME, RAIL.width, RAIL.z1 - RAIL.z0]);
  chassis.box(at(0, 0, (DECK.z0 + DECK.z1) / 2), [FRAME, FRAME - 2 * RAIL.width, DECK.z1 - DECK.z0]);
  parts.push(chassis.part('Chassis'));

  const wheels = new PartBuilder();
  for (const sx of [1, -1]) {
    for (const sy of [1, -1]) {
      const y0 = sy * (WHEEL.y - WHEEL.width / 2);
      const y1 = sy * (WHEEL.y + WHEEL.width / 2);
      // Ordered so the cylinder's own axis runs outward either side; the caps face out either way.
      wheels.cylinder([sx * WHEEL.x, y0, WHEEL.radius], [sx * WHEEL.x, y1, WHEEL.radius], WHEEL.radius, WHEEL.segments);
    }
  }
  parts.push(wheels.part('Wheels'));

  const bumpers = new PartBuilder();
  const bz = (BUMPER_Z.z0 + BUMPER_Z.z1) / 2;
  const bh = BUMPER_Z.z1 - BUMPER_Z.z0;
  const edge = FRAME / 2 + BUMPER / 2;
  for (const s of [1, -1]) {
    bumpers.box(at(s * edge, 0, bz), [BUMPER, FRAME + 2 * BUMPER, bh]); // front and back, full width
    bumpers.box(at(0, s * edge, bz), [FRAME, BUMPER, bh]); // left and right, between them
  }
  parts.push(bumpers.part('Bumpers'));

  const roller = new PartBuilder();
  roller.cylinder([ROLLER.x, -ROLLER.halfLength, ROLLER.z], [ROLLER.x, ROLLER.halfLength, ROLLER.z], ROLLER.radius, ROLLER.segments);
  parts.push(roller.part('Intake roller'));

  const turret = new PartBuilder();
  turret.cylinder([TURRET.x, TURRET.y, DECK.z1], [TURRET.x, TURRET.y, TURRET.ringTop], TURRET.ringRadius, TURRET.segments);
  turret.box(at(TURRET.x, TURRET.y, TURRET.ringTop + TURRET.body[2] / 2), TURRET.body);
  parts.push(turret.part('Turret'));

  const shooter = new PartBuilder();
  const barrel = barrelGeometry();
  shooter.cylinder(barrel.start, barrel.end, BARREL.radius, BARREL.segments);
  parts.push(shooter.part('Shooter'));

  const camera = new PartBuilder();
  const cam = cameraGeometry();
  camera.box(cam.m, CAMERA.size);
  // the bracket: an arm under the block's lowest point out to the robot's right, and a post down to the deck
  const bw = BRACKET.width;
  const armTop = cam.bottom[2] + 0.05;
  const armX = cam.bottom[0];
  const sideY = cam.center[1] - BRACKET.sideIn;
  const armY0 = sideY - bw / 2;
  const armY1 = cam.center[1];
  camera.box(at(armX, (armY0 + armY1) / 2, armTop - BRACKET.armDepth / 2), [bw, armY1 - armY0, BRACKET.armDepth]);
  const postTop = armTop - BRACKET.armDepth;
  camera.box(at(armX, sideY, (DECK.z1 + postTop) / 2), [bw, bw, postTop - DECK.z1]);
  parts.push(camera.part('Camera'));

  const lens = new PartBuilder();
  lens.cylinder(cam.lensBack, cam.lensFront, CAMERA.lensRadius, CAMERA.segments);
  parts.push(lens.part('Camera lens'));

  return parts;
}

/** The four POIs, placed on the geometry above (robot frame, inches, degrees). */
export function demoPois() {
  const camera = newPoi('camera', 'camera');
  const mount = demoCameraMount();
  Object.assign(camera, {
    xIn: r3(mount.xIn), yIn: r3(mount.yIn), zIn: r3(mount.zIn), yawDeg: r3(mount.yawDeg), pitchDeg: r3(mount.pitchDeg), rollDeg: r3(mount.rollDeg),
  });
  camera.camera = cameraFromPreset(cameraPreset('limelight3a'));

  const intake = newPoi('intake', 'intake');
  Object.assign(intake, { xIn: r3(ROLLER.x + ROLLER.radius), yIn: 0, zIn: r3(ROLLER.z) });

  const shooter = newPoi('shooter-exit', 'shooterExit');
  const end = barrelGeometry().end;
  Object.assign(shooter, { xIn: r3(end[0]), yIn: r3(end[1]), zIn: r3(end[2]), pitchDeg: BARREL.pitchDeg });

  const com = newPoi('center-of-mass', 'centerOfMass');
  Object.assign(com, { xIn: CENTER_OF_MASS[0], yIn: CENTER_OF_MASS[1], zIn: CENTER_OF_MASS[2] });

  return [camera, intake, shooter, com];
}

/** Builds the GLB and its sidecar in memory. */
export async function buildDemoRobot() {
  const doc = makeDoc('gltf', demoParts(), { units: 'in', upAxis: 'z' });
  const result = await writeGlb(doc, { components: TURRET_PARTS, normals: true });

  const sidecar = emptyRobot3d(DEMO_NAME);
  sidecar.model = GLB_NAME;
  sidecar.alignment = { matrix: mat4Identity(), units: 'in', upAxis: 'z', forward: [1, 0, 0], floorOffsetIn: 0 };
  sidecar.quality = { preset: 'medium', triangles: result.triangles, originalTriangles: result.triangles };
  sidecar.parts = result.nodes.map((n) => ({
    name: n.name,
    color: colorToHex(n.color),
    triangles: n.triangles,
    hidden: false,
    noSimplify: n.noSimplify,
  }));
  sidecar.pois = demoPois();
  sidecar.components = [
    {
      name: 'Turret',
      parts: [...TURRET_PARTS],
      kind: 'rotate',
      pivotIn: [TURRET.x, TURRET.y, DECK.z1],
      axis: [0, 0, 1],
      topic: '',
      scale: 1,
      offset: 0,
      units: 'deg',
    },
  ];
  return { glb: result.bytes, json: robot3dToJson(sidecar), sidecar, result };
}

/** Writes the two files into `dir` (made if missing). */
export async function writeDemoRobot(dir) {
  const { glb, json, result } = await buildDemoRobot();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, GLB_NAME), glb);
  fs.writeFileSync(path.join(dir, SIDECAR_NAME), json);
  return result;
}

async function main(argv) {
  const i = argv.indexOf('--out');
  const dirs = i >= 0 ? [path.resolve(argv[i + 1] ?? '')] : [ASSET_DIR, FIXTURE_DIR];
  if (i >= 0 && !argv[i + 1]) {
    console.error('Usage: node scripts/make-demo-robot.mjs [--out <dir>]');
    process.exit(2);
  }
  for (const dir of dirs) {
    const result = await writeDemoRobot(dir);
    console.log(`[demo-robot] ${path.relative(process.cwd(), dir) || '.'}: ${GLB_NAME} ${result.size} bytes, ${result.triangles} triangles; ${SIDECAR_NAME}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main(process.argv.slice(2));
}
