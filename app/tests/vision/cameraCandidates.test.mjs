// Which robot camera the Camera view shows (src/widgets/special/robotCameras.ts, cameraCandidates and cameraHintOf;
// 1.9.13 L15): a chosen camera alone; with none chosen, the camera the marker's tx topic belongs to first (so a
// Limelight readout shows the Limelight, not a webcam), then the team's own cameras before the Limelight.  The
// built-in Limelight/ names count as automatic (no hint).  Bundled with esbuild into a fresh OS temp folder with
// browser stand-ins; nothing is written inside the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function installBrowserStandIns() {
  const anything = () =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : anything()),
      apply: () => anything(),
      construct: () => anything(),
      set: () => true,
    });
  const store = new Map();
  globalThis.window ??= globalThis;
  globalThis.document ??= anything();
  globalThis.localStorage ??= {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  const realInterval = setInterval;
  globalThis.setInterval = (...a) => {
    const t = realInterval(...a);
    t.unref?.();
    return t;
  };
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-camera-candidates-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { cameraCandidates, cameraHintOf } from ${src('src/widgets/special/robotCameras.ts')};`,
        `export { CAMERA_DEFAULTS } from ${src('src/widgets/special/cameraConfig.ts')};`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'camera.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
  });
  installBrowserStandIns();
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const cam = (name) => ({ name, url: `/camera/${name}` });
const names = (list) => list.map((c) => c.name);
const ROBOT = [cam('Limelight'), cam('Webcam'), cam('Arm cam')];

test('no hint: the team cameras first, the Limelight last (as before)', () => {
  assert.deepEqual(names(M.cameraCandidates(ROBOT, '')), ['Webcam', 'Arm cam', 'Limelight']);
  assert.deepEqual(names(M.cameraCandidates(ROBOT, undefined, undefined)), ['Webcam', 'Arm cam', 'Limelight']);
});

test('a chosen camera is shown alone, whatever the hint', () => {
  assert.deepEqual(names(M.cameraCandidates(ROBOT, 'webcam', 'Limelight')), ['Webcam']);
});

test('a hint puts the camera of that name first, and the rest keep their order as fallbacks', () => {
  assert.deepEqual(names(M.cameraCandidates(ROBOT, '', 'Limelight')), ['Limelight', 'Webcam', 'Arm cam']);
  assert.deepEqual(names(M.cameraCandidates(ROBOT, '', 'arm cam')), ['Arm cam', 'Webcam', 'Limelight'], 'any case');
  assert.deepEqual(names(M.cameraCandidates(ROBOT, '', 'Turret')), ['Webcam', 'Arm cam', 'Limelight'], 'no such camera: no change');
  assert.deepEqual(names(M.cameraCandidates(ROBOT, 'Gone', 'Limelight')), ['Limelight', 'Webcam', 'Arm cam'], 'a chosen camera the robot lacks');
});

test('cameraHintOf: the tx topic group, none for the built-in Limelight/ names', () => {
  assert.equal(M.CAMERA_DEFAULTS.txTopic, 'Limelight/tx');
  assert.equal(M.cameraHintOf({}, 'Limelight/tx'), undefined, 'the built-in name follows the shown camera');
  assert.equal(M.cameraHintOf({}, ''), undefined);
  assert.equal(M.cameraHintOf({}, undefined), undefined);
  assert.equal(M.cameraHintOf({}, 'Webcam/tx'), 'Webcam');
  assert.equal(M.cameraHintOf({}, ' Limelight/Shooter/tx '), 'Limelight');
  const topics = { 'Aim/tx': { name: 'Aim/tx', type: 'number', writable: false, meta: { group: 'Arm cam' } } };
  assert.equal(M.cameraHintOf(topics, 'Aim/tx'), 'Arm cam', 'meta.group wins');
});
