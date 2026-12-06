// The 3D view's camera views (item 8 S11; ROBOT3D-SPEC §3 "Cameras", §3b; plan C13): driver-station eye points per
// alliance and frame against hand values, the robot views (Follow, Orbit robot, Robot camera with its override) in both
// frames, the Top view, the orbit math, the keys, the saved-view round trip and refusals, and reduced motion in the
// transition.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cameraKeyOf, clampFov, defaultOrbit, driverStationEye, driverStationEyeWorld, driverStationPose, fixedCameraPose,
  followPose, keyMoveOrbit, keyMoveRobotOrbit, makeSavedView, orbitEye, orbitFromEye, orbitFromPose, orbitLook, orbitPan,
  orbitRobotPose, orbitRotate, orbitZoom, parseSavedView, parseSavedViews, pickCameraPoi, resolveStation, savedViewToJson,
  savedViewsToJson, topOrbit, transitionAt, transitionMs, viewAvailability, viewPreset, wheelZoomFactor, CAMERA_KEY_ROWS,
  DEFAULT_FOV_DEG, DISTANCE_MAX, ELEVATION_MAX, FOV_MAX_DEG, FOV_MIN_DEG, SAVED_VIEW_FORMAT, SAVED_VIEWS_FORMAT,
  SAVED_VIEWS_MAX, STATION_LABEL, TRANSITION_MS, VIEW_KINDS, VIEW_PRESETS,
} from '../../src/field/3d/views.ts';
import { pedroHeadingToFrame, pedroPointToFrame } from '../../src/field/routePlan.ts';
import { newPoi } from '../../shared/robot3d.ts';

const S = 141.348; // BIOBUZZ, wall face to wall face (as in sceneFrame.test.mjs)
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (tol ${tol})`);
const nearVec = (a, b, tol = 1e-9, msg = '') => {
  assert.equal(a.length, b.length, `${msg} length`);
  a.forEach((v, i) => near(v, b[i], tol, `${msg}[${i}]`));
};
const DEG = Math.PI / 180;

// --- driver stations ----------------------------------------------------------------------------------------------

// Hand values. The eye stands 30 in behind its alliance wall (red wall Pedro x = 0, blue x = S), 24 in from the wall's
// middle (station 1 toward the audience, Pedro y smaller), 66 in up. S/2 = 70.674.
//   Pedro: red 1 (-30, 46.674, 66), red 2 (-30, 94.674, 66), blue 1 (171.348, 46.674, 66), blue 2 (171.348, 94.674, 66).
//   FTC (S/2 - y, x - S/2): red 1 (24, -100.674), red 2 (-24, -100.674), blue 1 (24, 100.674), blue 2 (-24, 100.674).
//   World: X = (x - 70.674) * 0.0254 = -+2.5571196, Y = 66 * 0.0254 = 1.6764, Z = -(y - 70.674) * 0.0254 = +-0.6096.
const STATIONS = [
  { alliance: 'red', station: 1, pedro: [-30, 46.674, 66], ftc: [24, -100.674, 66], world: [-2.5571196, 1.6764, 0.6096] },
  { alliance: 'red', station: 2, pedro: [-30, 94.674, 66], ftc: [-24, -100.674, 66], world: [-2.5571196, 1.6764, -0.6096] },
  { alliance: 'blue', station: 1, pedro: [171.348, 46.674, 66], ftc: [24, 100.674, 66], world: [2.5571196, 1.6764, 0.6096] },
  { alliance: 'blue', station: 2, pedro: [171.348, 94.674, 66], ftc: [-24, 100.674, 66], world: [2.5571196, 1.6764, -0.6096] },
];

test('driver-station eye points per alliance and frame match the hand values', () => {
  for (const s of STATIONS) {
    const tag = `${s.alliance} ${s.station}`;
    nearVec(driverStationEye('pedro', S, s.alliance, s.station), s.pedro, 1e-9, `${tag} pedro`);
    nearVec(driverStationEye('ftc', S, s.alliance, s.station), s.ftc, 1e-9, `${tag} ftc`);
    nearVec(driverStationEyeWorld(S, s.alliance, s.station), s.world, 1e-9, `${tag} world`);
    // The ftc hand values agree with routePlan's own conversion of the Pedro ones (C13: one conversion only).
    nearVec(pedroPointToFrame('ftc', S, s.pedro[0], s.pedro[1]), s.ftc.slice(0, 2), 1e-9, `${tag} routePlan`);
  }
});

test('driver-station view: looks at the field middle on the tile top; Auto takes the alliance it is given', () => {
  const p = driverStationPose(S, { alliance: 'blue', station: 2 }, 'red', 50);
  nearVec(p.eye, STATIONS[3].world, 1e-9);
  nearVec(p.target, [0, 0, 0], 1e-12);
  nearVec(p.up, [0, 1, 0]);
  assert.equal(p.fovDeg, 50);
  nearVec(driverStationPose(S, { alliance: 'auto', station: 1 }, 'blue', 50).eye, STATIONS[2].world, 1e-9, 'auto blue');
  nearVec(driverStationPose(S, { alliance: 'auto', station: 1 }, 'red', 50).eye, STATIONS[0].world, 1e-9, 'auto red');
  assert.deepEqual(resolveStation({ alliance: 'auto', station: 2 }), { alliance: 'red', station: 2 });
  assert.match(STATION_LABEL[1], /audience/);
});

// --- robot views --------------------------------------------------------------------------------------------------

// The red start pose of verified.md (Pedro 57.924, 9.77, heading -90 deg: facing the audience, world +Z), and the same
// pose in ftc numbers from routePlan.
const RED_START_PEDRO = { x: 57.924, y: 9.77, heading: -Math.PI / 2 };
const [fx, fy] = pedroPointToFrame('ftc', S, RED_START_PEDRO.x, RED_START_PEDRO.y);
const RED_START_FTC = { x: fx, y: fy, heading: pedroHeadingToFrame('ftc', RED_START_PEDRO.heading) };
const ROBOT_WORLD = [-0.32385, 0, 1.5469616];

test('Follow: behind the robot and turning with it, the same in both frames', () => {
  const o = { distance: 1.5, azimuth: 0, elevation: 20 * DEG };
  const a = followPose(S, { pose: RED_START_PEDRO, frame: 'pedro' }, o, 50);
  const b = followPose(S, { pose: RED_START_FTC, frame: 'ftc' }, o, 50);
  nearVec(a.eye, b.eye, 1e-9, 'eye');
  nearVec(a.target, b.target, 1e-9, 'target');
  // Target: 12 in ahead (world +Z), 6 in up. Eye: 1.5 m behind the target along the ground (cos 20) and up (sin 20).
  nearVec(a.target, [ROBOT_WORLD[0], 6 * 0.0254, ROBOT_WORLD[2] + 12 * 0.0254], 1e-9, 'target hand');
  nearVec(a.eye, [ROBOT_WORLD[0], 6 * 0.0254 + 1.5 * Math.sin(20 * DEG), ROBOT_WORLD[2] + 12 * 0.0254 - 1.5 * Math.cos(20 * DEG)], 1e-9, 'eye hand');
});

test('Orbit robot: centered 6 in up on the robot, not turning with it', () => {
  const o = { distance: 2, azimuth: 0, elevation: 0 };
  const p = orbitRobotPose(S, { pose: RED_START_FTC, frame: 'ftc' }, o, 50);
  nearVec(p.target, [ROBOT_WORLD[0], 6 * 0.0254, ROBOT_WORLD[2]], 1e-9);
  nearVec(p.eye, [ROBOT_WORLD[0], 6 * 0.0254, ROBOT_WORLD[2] + 2], 1e-9);
  const turned = orbitRobotPose(S, { pose: { ...RED_START_FTC, heading: RED_START_FTC.heading + 1 }, frame: 'ftc' }, o, 50);
  nearVec(turned.eye, p.eye, 1e-12, 'heading does not move the orbit');
});

test('Robot camera: the camera POI on the robot, its FOV, in both frames; the field override wins', () => {
  const poi = { ...newPoi('cam1', 'camera'), xIn: 6, yIn: 0, zIn: 10, yawDeg: 0, pitchDeg: 0, rollDeg: 0 };
  poi.camera = { hfovDeg: 54.5, vfovDeg: 42, resolution: [640, 480] };
  // Hand: 6 in ahead of the red start pose is Pedro (57.924, 3.77), 10 in up: world (-0.32385, 0.254, 1.6993616), facing +Z.
  for (const robot of [{ pose: RED_START_PEDRO, frame: 'pedro' }, { pose: RED_START_FTC, frame: 'ftc' }]) {
    const p = fixedCameraPose(S, { robot, poi }, 50);
    nearVec(p.eye, [-0.32385, 0.254, 1.6993616], 1e-9, `${robot.frame} eye`);
    nearVec(p.target, [-0.32385, 0.254, 2.6993616], 1e-9, `${robot.frame} look`);
    nearVec(p.up, [0, 1, 0], 1e-9, `${robot.frame} up`);
    assert.equal(p.fovDeg, 42);
  }
  // Pitched down 30 degrees: the look direction drops.
  const down = fixedCameraPose(S, { robot: { pose: RED_START_PEDRO, frame: 'pedro' }, poi: { ...poi, pitchDeg: -30 } }, 50);
  nearVec([down.target[0] - down.eye[0], down.target[1] - down.eye[1], down.target[2] - down.eye[2]], [0, -0.5, Math.cos(30 * DEG)], 1e-9);
  // The override (a turret): ftc (0, 0, 20 in), heading 0 (ftc +x, toward the audience: world +Z), the field center.
  const ov = { pose: { x: 0, y: 0, z: 20, yawDeg: 0, pitchDeg: 0 }, frame: 'ftc' };
  const o1 = fixedCameraPose(S, { robot: { pose: RED_START_PEDRO, frame: 'pedro' }, poi, override: ov }, 50);
  nearVec(o1.eye, [0, 0.508, 0], 1e-9, 'override eye');
  nearVec(o1.target, [0, 0.508, 1], 1e-9, 'override look');
  // The same pose in Pedro numbers.
  const o2 = fixedCameraPose(S, { override: { pose: { x: S / 2, y: S / 2, z: 20, yawDeg: -90, pitchDeg: 0 }, frame: 'pedro' } }, 50);
  nearVec(o2.eye, o1.eye, 1e-9, 'pedro override eye');
  nearVec(o2.target, o1.target, 1e-9, 'pedro override look');
  assert.equal(o2.fovDeg, 50, 'no POI: the set FOV');
  // Rolled 90 degrees: up turns toward the camera's left.
  const rolled = fixedCameraPose(S, { override: { pose: { ...ov.pose, rollDeg: 90 }, frame: 'ftc' } }, 50);
  nearVec(rolled.up, [-1, 0, 0], 1e-9, 'rolled up'); // ftc -y (the camera's left when facing +x) is world -X
  assert.equal(fixedCameraPose(S, { robot: null, poi }, 50), null);
  assert.equal(fixedCameraPose(S, { robot: { pose: RED_START_PEDRO, frame: 'pedro' }, poi: null }, 50), null);
});

test('pickCameraPoi: the named camera, else the first camera POI', () => {
  const pois = [newPoi('i', 'intake'), newPoi('c1', 'camera'), newPoi('c2', 'camera')];
  assert.equal(pickCameraPoi(pois, 'c2').id, 'c2');
  assert.equal(pickCameraPoi(pois, 'gone').id, 'c1');
  assert.equal(pickCameraPoi(pois).id, 'c1');
  assert.equal(pickCameraPoi([newPoi('i', 'intake')]), null);
  assert.equal(pickCameraPoi(null), null);
});

test('availability: robot views need a pose, Robot camera a camera POI or an override', () => {
  assert.equal(viewAvailability('orbitField', { robot: false, camera: false }).ok, true);
  assert.equal(viewAvailability('driverStation', { robot: false, camera: false }).ok, true);
  assert.equal(viewAvailability('follow', { robot: false, camera: false }).reason, 'needsRobot');
  assert.equal(viewAvailability('orbitRobot', { robot: true, camera: false }).ok, true);
  assert.equal(viewAvailability('fixedCamera', { robot: true, camera: false }).reason, 'needsCamera');
  assert.equal(viewAvailability('fixedCamera', { robot: false, camera: false, override: true }).ok, true);
  assert.match(viewAvailability('follow', { robot: false, camera: false }).message, /^This view needs/);
});

// --- orbit and top ------------------------------------------------------------------------------------------------

test('orbit: eye and back, rotate, look in place, pan, zoom, and limits', () => {
  const o = { target: [0.2, 0, -0.1], distance: 3, azimuth: 0.4, elevation: 0.5 };
  const back = orbitFromEye(orbitEye(o), o.target);
  near(back.distance, 3);
  near(back.azimuth, 0.4);
  near(back.elevation, 0.5);
  // az 0, el 0: the camera on the audience side (+Z).
  nearVec(orbitEye({ target: [0, 0, 0], distance: 2, azimuth: 0, elevation: 0 }), [0, 0, 2]);
  // Rotate never drags below the horizon, and stops short of straight down.
  assert.ok(orbitRotate(o, 0, -5).elevation >= DEG * 0.999);
  near(orbitRotate(o, 0, 5).elevation, ELEVATION_MAX);
  // Look keeps the eye where it is.
  nearVec(orbitEye(orbitLook(o, 0.3, -0.2)), orbitEye(o), 1e-9);
  // Pan at az 0: a drag right moves the target to -X; a drag down moves it forward (-Z).
  const p = orbitPan({ ...o, azimuth: 0 }, 10, 0, 50, 600);
  assert.ok(p.target[0] < o.target[0]);
  assert.ok(orbitPan({ ...o, azimuth: 0 }, 0, 10, 50, 600).target[2] < o.target[2]);
  near(orbitZoom(o, 1000).distance, DISTANCE_MAX);
  assert.ok(wheelZoomFactor(100) > 1 && wheelZoomFactor(-100) < 1);
  near(wheelZoomFactor(3, 1), wheelZoomFactor(48, 0));
});

test('default orbit: from behind the audience wall, a little to the red side', () => {
  const e = orbitEye(defaultOrbit(S));
  assert.ok(e[2] > 0 && e[0] < 0 && e[1] > 0);
});

test('Top: straight down, the whole field in view for the aspect', () => {
  const t = topOrbit(S, 50, 1);
  const eye = orbitEye(t);
  near(t.elevation, ELEVATION_MAX);
  assert.ok(eye[1] > 3, 'above');
  near(eye[0], 0, 1e-12);
  assert.ok(eye[2] > 0 && eye[2] < 0.01, 'a hair toward the audience, so screen up is away from it (red wall left)');
  const half = (S / 2) * 0.0254;
  assert.ok(t.distance * Math.tan(25 * DEG) >= half, 'fits vertically');
  // A tall, narrow view backs off to fit across.
  assert.ok(topOrbit(S, 50, 0.5).distance > t.distance);
});

test('orbitFromPose: leaving a fixed view keeps the eye and the look direction', () => {
  const p = driverStationPose(S, { alliance: 'red', station: 1 }, 'red', 50);
  const o = orbitFromPose(p, S);
  nearVec(orbitEye(o), p.eye, 1e-9);
  // It looks at the field middle on the floor, where the driver looked.
  nearVec(o.target, [0, 0, 0], 1e-9);
});

// --- keys ---------------------------------------------------------------------------------------------------------

test('keys: only the ten plain letters; the app keeps every shortcut', () => {
  assert.equal(cameraKeyOf({ code: 'KeyW' }), 'forward');
  assert.equal(cameraKeyOf({ code: 'KeyQ' }), 'down');
  assert.equal(cameraKeyOf({ code: 'KeyE' }), 'up');
  assert.equal(cameraKeyOf({ code: 'KeyJ' }), 'lookLeft');
  assert.equal(cameraKeyOf({ code: 'KeyW', shiftKey: true }), 'forward', 'Shift moves faster');
  assert.equal(cameraKeyOf({ code: '', key: 'l' }), 'lookRight', 'no code: the letter');
  for (const mod of ['ctrlKey', 'metaKey', 'altKey', 'isComposing']) assert.equal(cameraKeyOf({ code: 'KeyS', [mod]: true }), null, mod);
  for (const code of ['Escape', 'Tab', 'Digit1', 'Slash', 'Space', 'Enter', 'Delete', 'ArrowUp', 'KeyT', 'KeyZ']) {
    assert.equal(cameraKeyOf({ code }), null, code);
  }
  assert.ok(CAMERA_KEY_ROWS.length >= 5);
});

test('keys move the orbit field camera and circle the robot views', () => {
  const o = { target: [0, 0, 0], distance: 2, azimuth: 0, elevation: 0.5 };
  const fwd = keyMoveOrbit(o, new Set(['forward']), 0.5);
  assert.ok(fwd.target[2] < 0, 'W at az 0 goes away from the audience');
  assert.ok(keyMoveOrbit(o, new Set(['up']), 0.5).target[1] > 0, 'E goes up');
  assert.ok(keyMoveOrbit(o, new Set(['down']), 0.5).target[1] < 0, 'Q goes down');
  const fast = keyMoveOrbit(o, new Set(['forward']), 0.5, true);
  assert.ok(fast.target[2] < fwd.target[2], 'Shift is faster');
  const look = keyMoveOrbit(o, new Set(['lookLeft']), 0.5);
  nearVec(orbitEye(look), orbitEye(o), 1e-9, 'look in place');
  assert.ok(look.azimuth > 0);
  assert.equal(keyMoveOrbit(o, new Set(), 0.5), o);
  const r = { distance: 2, azimuth: 0, elevation: 0.3 };
  assert.ok(keyMoveRobotOrbit(r, new Set(['forward']), 0.5).distance < 2, 'W zooms in');
  assert.ok(keyMoveRobotOrbit(r, new Set(['right']), 0.5).azimuth > 0, 'D circles');
  // I, J, K, and L turn the view the way they look, in the robot views as in Orbit field: L turns the view right (the
  // azimuth falls in both), and I tilts it up (the camera goes lower).
  assert.ok(keyMoveOrbit(o, new Set(['lookRight']), 0.5).azimuth < 0, 'L in Orbit field');
  assert.ok(keyMoveRobotOrbit(r, new Set(['lookRight']), 0.5).azimuth < 0, 'L in the robot views');
  assert.ok(keyMoveRobotOrbit(r, new Set(['lookUp']), 0.5).elevation < 0.3, 'I in the robot views');
  assert.ok(keyMoveOrbit(o, new Set(['lookUp']), 0.5).elevation < 0.5, 'I in Orbit field');
});

// --- transitions and reduced motion -------------------------------------------------------------------------------

test('reduced motion skips the animation: the view is there at once', () => {
  const a = driverStationPose(S, { alliance: 'red', station: 1 }, 'red', 50);
  const b = driverStationPose(S, { alliance: 'blue', station: 2 }, 'red', 70);
  assert.equal(transitionMs(true), 0);
  assert.equal(transitionMs(false), TRANSITION_MS);
  assert.equal(transitionMs(false, false), 0, 'nothing to animate from');
  const now = transitionAt(a, b, 0, transitionMs(true));
  assert.equal(now.done, true);
  assert.deepEqual(now.pose, b);
  // With motion: the middle lies between, the end is the view.
  const mid = transitionAt(a, b, TRANSITION_MS / 2, TRANSITION_MS);
  assert.equal(mid.done, false);
  near(mid.pose.eye[0], 0, 1e-9, 'halfway across (ease is symmetric)');
  near(mid.pose.fovDeg, 60, 1e-9);
  assert.deepEqual(transitionAt(a, b, TRANSITION_MS, TRANSITION_MS).pose, b);
});

// --- saved views --------------------------------------------------------------------------------------------------

const ORBIT_VIEW = makeSavedView({ name: '  Near the hive  ', kind: 'orbitField', fovDeg: 55, eye: [1, 2, 3], target: [0, 0, 0] });

test('saved view round trip: JSON text and value, every kind', () => {
  assert.equal(ORBIT_VIEW.format, SAVED_VIEW_FORMAT);
  assert.equal(ORBIT_VIEW.name, 'Near the hive');
  const r = parseSavedView(savedViewToJson(ORBIT_VIEW));
  assert.equal(r.ok, true);
  assert.deepEqual(r.view, ORBIT_VIEW);
  const views = [
    ORBIT_VIEW,
    makeSavedView({ name: 'Top', kind: 'top', fovDeg: 50, eye: [0, 8, 0.01], target: [0, 0, 0] }),
    makeSavedView({ name: 'Blue far', kind: 'driverStation', fovDeg: 50, eye: [2.5, 1.7, -0.6], target: [0, 0, 0], station: { alliance: 'blue', station: 2 } }),
    makeSavedView({ name: 'Chase', kind: 'follow', fovDeg: 60, eye: [0, 1, 1], target: [0, 0, 0], orbit: { distance: 1.5, azimuthDeg: 10, elevationDeg: 20 } }),
    makeSavedView({ name: 'Circle', kind: 'orbitRobot', fovDeg: 60, eye: [0, 1, 1], target: [0, 0, 0], orbit: { distance: 2, azimuthDeg: -20, elevationDeg: 30 } }),
    makeSavedView({ name: 'Front camera', kind: 'fixedCamera', fovDeg: 42, eye: [0, 0.3, 1], target: [0, 0.3, 2], poiId: 'cam1' }),
  ];
  for (const v of views) {
    const back = parseSavedView(JSON.parse(savedViewToJson(v)));
    assert.equal(back.ok, true, v.name);
    assert.deepEqual(back.view, v, v.name);
  }
  const list = parseSavedViews(savedViewsToJson(views));
  assert.deepEqual(list.errors, []);
  assert.deepEqual(list.views, views);
  assert.equal(JSON.parse(savedViewsToJson(views)).format, SAVED_VIEWS_FORMAT);
  // A newer minor of the same major still opens; unknown keys are dropped.
  const minor = parseSavedView({ ...ORBIT_VIEW, format: 'kinetic.view3d/1.2', extra: true });
  assert.equal(minor.ok, true);
  assert.equal('extra' in minor.view, false);
});

test('a bad saved view is refused, with the reason in words', () => {
  const bad = [
    ['not JSON', '{'],
    ['an array', [ORBIT_VIEW]],
    ['null', null],
    ['no format', { ...ORBIT_VIEW, format: undefined }],
    ['another format', { ...ORBIT_VIEW, format: 'kinetic.robot3d/1' }],
    ['a newer major', { ...ORBIT_VIEW, format: 'kinetic.view3d/2' }],
  ['major 0', { ...ORBIT_VIEW, format: 'kinetic.view3d/0' }],
    ['no name', { ...ORBIT_VIEW, name: '   ' }],
    ['a long name', { ...ORBIT_VIEW, name: 'x'.repeat(41) }],
    ['an unknown kind', { ...ORBIT_VIEW, kind: 'cinema' }],
    ['a NaN FOV', { ...ORBIT_VIEW, fovDeg: Number.NaN }],
    ['a narrow FOV', { ...ORBIT_VIEW, fovDeg: FOV_MIN_DEG - 1 }],
    ['a wide FOV', { ...ORBIT_VIEW, fovDeg: FOV_MAX_DEG + 1 }],
    ['a string FOV', { ...ORBIT_VIEW, fovDeg: '50' }],
    ['a short eye', { ...ORBIT_VIEW, eye: [1, 2] }],
    ['an infinite target', { ...ORBIT_VIEW, target: [0, Infinity, 0] }],
    ['a far eye', { ...ORBIT_VIEW, eye: [1000, 0, 0] }],
    ['eye on target', { ...ORBIT_VIEW, eye: [0, 0, 0] }],
    ['a robot view without its orbit', { ...ORBIT_VIEW, kind: 'follow' }],
    ['a robot view too far out', { ...ORBIT_VIEW, kind: 'orbitRobot', orbit: { distance: 99, azimuthDeg: 0, elevationDeg: 0 } }],
    ['a station view without a station', { ...ORBIT_VIEW, kind: 'driverStation' }],
    ['station 3', { ...ORBIT_VIEW, kind: 'driverStation', station: { alliance: 'red', station: 3 } }],
    ['a camera id that is not text', { ...ORBIT_VIEW, kind: 'fixedCamera', poiId: 7 }],
  ];
  for (const [what, raw] of bad) {
    const r = parseSavedView(raw);
    assert.equal(r.ok, false, what);
    assert.match(r.error, /^[A-Z].*\.$/, `${what}: a sentence`);
  }
  assert.match(parseSavedView({ ...ORBIT_VIEW, format: 'kinetic.view3d/2' }).error, /newer Kinetic/);
  assert.match(parseSavedView({ ...ORBIT_VIEW, format: 'kinetic.view3d/0' }).error, /not a Kinetic saved view/, 'no major 0');
});

test('saved view list: bad entries and twins are left out with a reason; a bad list gives nothing', () => {
  const twin = { ...ORBIT_VIEW, name: 'near the HIVE' };
  const r = parseSavedViews({ format: SAVED_VIEWS_FORMAT, views: [ORBIT_VIEW, { ...ORBIT_VIEW, fovDeg: 1 }, twin] });
  assert.equal(r.views.length, 1);
  assert.equal(r.errors.length, 2);
  assert.match(r.errors[1], /second one was left out/);
  const many = Array.from({ length: SAVED_VIEWS_MAX + 3 }, (_, i) => ({ ...ORBIT_VIEW, name: `View ${i + 1}` }));
  const capped = parseSavedViews({ format: SAVED_VIEWS_FORMAT, views: many });
  assert.equal(capped.views.length, SAVED_VIEWS_MAX);
  assert.equal(capped.errors.length, 1);
  assert.deepEqual(parseSavedViews({ format: 'kinetic.views3d/9', views: [ORBIT_VIEW] }).views, []);
  assert.deepEqual(parseSavedViews('nope').views, []);
  assert.deepEqual(parseSavedViews({ views: 'x' }).views, []);
});

// --- presets and copy ---------------------------------------------------------------------------------------------

test('presets: one per view kind, sentence-case labels, a sentence for each title', () => {
  assert.deepEqual(VIEW_PRESETS.map((p) => p.id), [...VIEW_KINDS]);
  for (const p of VIEW_PRESETS) {
    assert.match(p.label, /^[A-Z][a-z]+( [a-z]+)*$/, p.label);
    assert.match(p.title, /^[A-Z].*\.$/, p.title);
  }
  assert.equal(viewPreset('top').label, 'Top');
  assert.equal(clampFov(5), FOV_MIN_DEG);
  assert.equal(clampFov(500), FOV_MAX_DEG);
  assert.equal(clampFov(Number.NaN), DEFAULT_FOV_DEG);
});
