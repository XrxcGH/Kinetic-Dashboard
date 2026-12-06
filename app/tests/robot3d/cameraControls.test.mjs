// The 3D view's camera controls (item 8 S11; ROBOT3D-SPEC §3b) on a stand-in canvas and host: keys act only on the
// canvas and never take the app's shortcuts, held keys move the camera and drop on blur, reduced motion jumps while
// motion animates, a manual move leaves a fixed view for Orbit field, saved views round-trip, the robot views wait for a
// pose, and dispose removes every listener and puts the canvas back.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import { CameraControls } from '../../src/field/3d/cameraControls.ts';
import { driverStationEyeWorld, parseSavedView, TRANSITION_MS } from '../../src/field/3d/views.ts';
import { newPoi } from '../../shared/robot3d.ts';

const S = 141.348;
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (tol ${tol})`);
const nearVec = (a, b, tol = 1e-9, msg = '') => a.forEach((v, i) => near(v, b[i], tol, `${msg}[${i}]`));

class FakeCanvas extends EventTarget {
  constructor() {
    super();
    this.attrs = new Map();
    this.style = { touchAction: '' };
    this.clientHeight = 600;
    this.clientWidth = 800;
    this.live = new Map(); // type -> count
    this.captured = new Set();
  }
  addEventListener(type, fn, opts) {
    this.live.set(type, (this.live.get(type) ?? 0) + 1);
    super.addEventListener(type, fn, opts);
  }
  removeEventListener(type, fn, opts) {
    this.live.set(type, (this.live.get(type) ?? 0) - 1);
    super.removeEventListener(type, fn, opts);
  }
  hasAttribute(n) {
    return this.attrs.has(n);
  }
  setAttribute(n, v) {
    this.attrs.set(n, String(v));
  }
  removeAttribute(n) {
    this.attrs.delete(n);
  }
  focus() {}
  setPointerCapture(id) {
    this.captured.add(id);
  }
  releasePointerCapture(id) {
    this.captured.delete(id);
  }
  liveCount() {
    return [...this.live.values()].reduce((a, b) => a + b, 0);
  }
}

function fakeHost() {
  return {
    invalidations: 0,
    cb: null,
    invalidate() {
      this.invalidations++;
    },
    onFrame(cb) {
      this.cb = cb;
      return () => {
        this.cb = null;
      };
    },
  };
}

function ev(type, props = {}) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  return Object.assign(e, props);
}

function setup(extra = {}) {
  const camera = new PerspectiveCamera(50, 1.5, 0.05, 100);
  const element = new FakeCanvas();
  const host = fakeHost();
  let t = 1000;
  const clock = { now: () => t, set: (v) => (t = v) };
  const states = [];
  const controls = new CameraControls({
    camera, element, host, fieldSizeIn: S, reducedMotion: () => true, now: clock.now, onChange: (s) => states.push(s), ...extra,
  });
  return { camera, element, host, controls, clock, states };
}

test('opens on the Orbit field view, focusable, and puts the canvas back on dispose', () => {
  const { element, host, controls, camera, states } = setup();
  assert.equal(controls.state.kind, 'orbitField');
  assert.equal(element.attrs.get('tabindex'), '0');
  assert.equal(element.style.touchAction, 'none');
  assert.ok(element.liveCount() >= 10, 'listeners on the canvas');
  assert.ok(host.cb, 'frame callback');
  assert.equal(states.length, 1);
  assert.ok(camera.position.y > 0 && camera.position.z > 0);
  controls.dispose();
  assert.equal(element.liveCount(), 0, 'every listener removed');
  assert.equal(host.cb, null, 'frame callback removed');
  assert.equal(element.hasAttribute('tabindex'), false);
  assert.equal(element.style.touchAction, '');
  controls.dispose(); // twice is fine
  // After dispose, events do nothing.
  element.dispatchEvent(ev('keydown', { code: 'KeyW' }));
  assert.equal(controls.active, false);
});

test('a canvas with its own tabindex keeps it', () => {
  const camera = new PerspectiveCamera();
  const element = new FakeCanvas();
  element.setAttribute('tabindex', '-1');
  const c = new CameraControls({ camera, element, host: fakeHost(), fieldSizeIn: S });
  c.dispose();
  assert.equal(element.attrs.get('tabindex'), '-1');
});

test('keys: camera letters on the canvas move the camera; shortcuts pass through untouched', () => {
  const { element, controls, host, clock } = setup();
  const before = controls.cameraPose.target;
  // Ctrl+W, Esc, and a digit are the app's: not prevented, not stopped, not held.
  for (const props of [{ code: 'KeyW', ctrlKey: true }, { code: 'Escape' }, { code: 'Digit1' }, { code: 'KeyS', metaKey: true }]) {
    const e = ev('keydown', props);
    let stopped = false;
    e.stopPropagation = () => (stopped = true); // stopped would keep it from the window's shortcut listener
    element.dispatchEvent(e);
    assert.equal(e.defaultPrevented, false, props.code);
    assert.equal(stopped, false, props.code);
    assert.equal(controls.active, false, props.code);
  }
  // A plain W is the camera's.
  const w = ev('keydown', { code: 'KeyW' });
  let stopped = false;
  w.stopPropagation = () => (stopped = true);
  const inv = host.invalidations;
  element.dispatchEvent(w);
  assert.equal(w.defaultPrevented, true);
  assert.equal(stopped, true);
  assert.equal(controls.active, true);
  assert.ok(host.invalidations > inv);
  controls.update(clock.now());
  clock.set(clock.now() + 50);
  controls.update(clock.now());
  const after = controls.cameraPose.target;
  assert.ok(after[2] < before[2] - 1e-3, 'W moved the target away from the audience');
  // Release: no longer active; a key released with Ctrl down still lets go.
  element.dispatchEvent(ev('keydown', { code: 'KeyE' }));
  element.dispatchEvent(ev('keyup', { code: 'KeyW' }));
  element.dispatchEvent(ev('keyup', { code: 'KeyE', ctrlKey: true }));
  assert.equal(controls.active, false);
  controls.dispose();
});

test('held keys drop when the canvas loses the focus', () => {
  const { element, controls } = setup();
  element.dispatchEvent(ev('keydown', { code: 'KeyJ' }));
  assert.equal(controls.active, true);
  element.dispatchEvent(ev('blur'));
  assert.equal(controls.active, false);
  controls.dispose();
});

test('reduced motion: a view change lands at once; with motion it animates over TRANSITION_MS', () => {
  const r = setup();
  r.controls.setView('driverStation', { station: { alliance: 'blue', station: 1 } });
  r.controls.update(r.clock.now());
  nearVec(r.controls.cameraPose.eye, driverStationEyeWorld(S, 'blue', 1), 1e-9, 'reduced');
  assert.equal(r.controls.active, false);
  r.controls.dispose();

  const m = setup({ reducedMotion: () => false });
  const start = m.controls.cameraPose.eye;
  m.controls.setView('driverStation', { station: { alliance: 'blue', station: 1 } });
  assert.equal(m.controls.active, true);
  m.clock.set(m.clock.now() + TRANSITION_MS / 3);
  m.controls.update(m.clock.now());
  const mid = m.controls.cameraPose.eye;
  const goal = driverStationEyeWorld(S, 'blue', 1);
  assert.ok(Math.abs(mid[0] - start[0]) > 1e-3 && Math.abs(mid[0] - goal[0]) > 1e-3, 'between');
  const inv = m.host.invalidations;
  m.controls.update(m.clock.now());
  assert.ok(m.host.invalidations > inv, 'asks for the next frame while animating');
  m.clock.set(m.clock.now() + TRANSITION_MS);
  m.controls.update(m.clock.now());
  nearVec(m.controls.cameraPose.eye, goal, 1e-9, 'done');
  assert.equal(m.controls.active, false);
  m.controls.dispose();
});

test('Top: the red alliance wall is on the left of the screen', () => {
  const { controls, camera, clock } = setup();
  controls.setView('top');
  controls.update(clock.now());
  camera.updateMatrixWorld();
  const red = new Vector3(-1.5, 0, 0).project(camera);
  const blue = new Vector3(1.5, 0, 0).project(camera);
  const far = new Vector3(0, 0, -1.5).project(camera); // away from the audience
  assert.ok(red.x < 0 && blue.x > 0, 'red left, blue right');
  assert.ok(far.y > 0, 'away from the audience is up');
  controls.dispose();
});

test('a manual move in a fixed view continues as Orbit field from where the camera is', () => {
  const { element, controls, clock, states } = setup();
  controls.setView('driverStation', { station: { alliance: 'red', station: 2 } });
  controls.update(clock.now());
  const eye = controls.cameraPose.eye;
  element.dispatchEvent(ev('pointerdown', { button: 2, pointerId: 1, clientX: 100, clientY: 100 }));
  assert.ok(element.captured.has(1));
  element.dispatchEvent(ev('pointermove', { pointerId: 1, clientX: 100, clientY: 100 }));
  assert.equal(controls.state.kind, 'driverStation', 'no move yet');
  element.dispatchEvent(ev('pointermove', { pointerId: 1, clientX: 110, clientY: 100 }));
  assert.equal(controls.state.kind, 'orbitField');
  assert.equal(states.at(-1).kind, 'orbitField', 'the page heard');
  controls.update(clock.now());
  assert.ok(Math.hypot(controls.cameraPose.eye[0] - eye[0], controls.cameraPose.eye[2] - eye[2]) < 0.2, 'no jump');
  element.dispatchEvent(ev('pointerup', { pointerId: 1 }));
  // The context menu is kept off the canvas (right-drag pans), and the wheel zooms without scrolling the page.
  const cm = ev('contextmenu');
  element.dispatchEvent(cm);
  assert.equal(cm.defaultPrevented, true);
  const d0 = Math.hypot(...controls.cameraPose.eye.map((v, i) => v - controls.cameraPose.target[i]));
  const wh = ev('wheel', { deltaY: -200, deltaMode: 0 });
  element.dispatchEvent(wh);
  assert.equal(wh.defaultPrevented, true);
  controls.update(clock.now());
  const d1 = Math.hypot(...controls.cameraPose.eye.map((v, i) => v - controls.cameraPose.target[i]));
  assert.ok(d1 < d0, 'zoomed in');
  controls.dispose();
});

test('robot views wait for a pose; Robot camera uses the POI and its FOV', () => {
  let robot = null;
  const poi = { ...newPoi('cam1', 'camera'), xIn: 6, zIn: 10 };
  poi.camera = { hfovDeg: 54.5, vfovDeg: 42, resolution: [640, 480] };
  const { controls, clock, camera } = setup({ robot: () => robot, pois: () => [poi] });
  const a = controls.setView('follow');
  assert.equal(a.ok, false);
  assert.equal(a.reason, 'needsRobot');
  const stay = controls.cameraPose.eye;
  controls.update(clock.now());
  nearVec(controls.cameraPose.eye, stay, 1e-12, 'the camera stays');
  robot = { pose: { x: 72, y: 72, heading: 0 }, frame: 'pedro' };
  assert.equal(controls.state.availability.ok, true);
  controls.update(clock.now());
  assert.ok(controls.cameraPose.eye[0] < controls.cameraPose.target[0], 'behind a robot facing world +X');
  controls.setView('fixedCamera');
  controls.update(clock.now());
  assert.equal(camera.fov, 42);
  assert.equal(controls.state.fovDeg, 42);
  // Saving and applying a Robot camera view keeps the Set FOV (50), not the POI's 42.
  const cam = controls.captureView('Front camera');
  assert.equal(cam.fovDeg, 50);
  controls.applySavedView(parseSavedView(JSON.stringify(cam)).view);
  assert.equal(controls.state.userFovDeg, 50);
  controls.dispose();
});

test('Set FOV, reset, and saved views round-trip through the parser', () => {
  const { controls, clock, camera } = setup();
  assert.equal(controls.setFov(500), 120);
  controls.update(clock.now());
  assert.equal(camera.fov, 120);
  controls.setFov(65);
  controls.setView('driverStation', { station: { alliance: 'blue', station: 2 } });
  controls.update(clock.now());
  const saved = controls.captureView('Blue far');
  const parsed = parseSavedView(JSON.stringify(saved));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.view.station, { alliance: 'blue', station: 2 });
  controls.reset();
  controls.update(clock.now());
  assert.equal(controls.state.kind, 'orbitField');
  assert.equal(camera.fov, 50);
  controls.applySavedView(parsed.view);
  controls.update(clock.now());
  assert.equal(controls.state.kind, 'driverStation');
  assert.equal(camera.fov, 65);
  nearVec(controls.cameraPose.eye, driverStationEyeWorld(S, 'blue', 2), 1e-9);
  controls.dispose();
});
