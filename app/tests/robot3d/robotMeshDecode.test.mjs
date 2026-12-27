// Robot GLBs are read by src/field/3d/robotMesh.ts with meshoptimizer's pure JavaScript decoder
// (meshopt_decoder_reference.js; S3W14 amendment W14-d), because the app's Content-Security-Policy refuses WebAssembly in
// the renderer (tests/cspBuild.test.mjs: no 'wasm-unsafe-eval'). This checks that:
//   - the demo robot (app/src/assets/robot3d/demo-robot.glb, meshopt compressed) decodes through robotMesh.ts's own path
//     (loadRobotModel and createRobotMesh, GLTFLoader with robotMesh's decoder) into the triangle count the reference
//     decoder gives when it decodes the GLB's index buffers directly, with every index inside its vertex range;
//   - loading robotMesh.ts and reading the model never compiles or instantiates WebAssembly (what the CSP refuses);
//   - the 3D Field view no longer keeps its own copy of the reader (readRobotModel) or any decoder import.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitMs } from '../helpers/limits.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

// Count every WebAssembly start from here on (robotMesh.ts is imported after this, so its module load counts too). Node's
// own TypeScript type stripper (amaro, node:internal) compiles WebAssembly to load a .ts file; that is not the app's.
const wasmCalls = [];
const note = (name) => {
  const stack = new Error().stack ?? '';
  const caller = stack.split(/\r?\n/).slice(3).find((l) => l.includes(' at ')) ?? '';
  if (!caller.includes('node:internal')) wasmCalls.push(`${name} ${caller.trim()}`);
};
for (const name of ['compile', 'instantiate', 'compileStreaming', 'instantiateStreaming']) {
  const orig = WebAssembly[name];
  if (typeof orig !== 'function') continue;
  WebAssembly[name] = function (...args) {
    note(name);
    return orig.apply(this, args);
  };
}
const OrigModule = WebAssembly.Module;
WebAssembly.Module = function (...args) {
  note('Module');
  return new OrigModule(...args);
};

const RM = await import('../../src/field/3d/robotMesh.ts');
const { MeshoptDecoder: Ref } = await import(new URL('../../node_modules/meshoptimizer/meshopt_decoder_reference.js', import.meta.url).href);

/** The JSON and BIN chunks of a GLB. */
function readGlb(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  assert.equal(dv.getUint32(0, true), 0x46546c67, 'glTF magic');
  let off = 12;
  let json = null;
  let bin = null;
  while (off < buf.byteLength) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(Buffer.from(data).toString('utf8'));
    else if (type === 0x004e4942) bin = data;
    off += 8 + len;
  }
  return { json, bin };
}

const DEMO = new Uint8Array(fs.readFileSync(path.join(APP, 'src', 'assets', 'robot3d', 'demo-robot.glb')));
const COLORS = { body: '#888888', edge: '#444444', front: '#ffffff', red: '#cc0000', blue: '#0000cc', neutral: '#444444' };

/** Triangles of the demo robot as the reference decoder gives them: each TRIANGLES primitive's decoded index buffer. */
function referenceTriangles() {
  const { json, bin } = readGlb(DEMO);
  let triangles = 0;
  let decodedViews = 0;
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives) {
      assert.ok(prim.mode === undefined || prim.mode === 4, 'every demo primitive is a triangle list');
      const vertexCount = json.accessors[prim.attributes.POSITION].count;
      if (prim.indices === undefined) {
        triangles += vertexCount / 3;
        continue;
      }
      const acc = json.accessors[prim.indices];
      const view = json.bufferViews[acc.bufferView];
      const e = view.extensions?.EXT_meshopt_compression;
      const size = acc.componentType === 5125 ? 4 : acc.componentType === 5123 ? 2 : 1;
      let bytes;
      if (e) {
        bytes = new Uint8Array(e.count * e.byteStride);
        Ref.decodeGltfBuffer(bytes, e.count, e.byteStride, bin.subarray(e.byteOffset ?? 0, (e.byteOffset ?? 0) + e.byteLength), e.mode, e.filter);
        decodedViews++;
      } else bytes = bin.slice(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
      const start = acc.byteOffset ?? 0;
      const ints = size === 4 ? new Uint32Array(bytes.buffer, start, acc.count) : size === 2 ? new Uint16Array(bytes.buffer, start, acc.count) : new Uint8Array(bytes.buffer, start, acc.count);
      for (const i of ints) assert.ok(i < vertexCount, `index ${i} inside ${vertexCount} vertices`);
      assert.equal(acc.count % 3, 0);
      triangles += acc.count / 3;
    }
  }
  assert.ok(decodedViews > 0, 'the demo robot has meshopt-compressed index buffers');
  return triangles;
}

/** Triangles in a loaded robot (every mesh under the root, drawn or not). */
function meshTriangles(root) {
  let triangles = 0;
  let meshes = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    meshes++;
    const g = o.geometry;
    triangles += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
    // positions decode through the quantization and filters into real numbers (a wrong decoder gives NaN or garbage)
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) assert.ok(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i)), 'finite positions');
    if (g.index) {
      const n = g.getAttribute('position').count;
      for (let i = 0; i < g.index.count; i++) assert.ok(g.index.getX(i) < n, 'index inside the vertex range');
    }
  });
  return { triangles, meshes };
}

test('robotMesh.ts reads meshopt GLBs with the JavaScript reference decoder, never WebAssembly', () => {
  assert.equal(RM.meshoptDecoder, Ref, 'the decoder is meshoptimizer\'s reference (pure JavaScript) decoder');
  assert.equal(RM.meshoptDecoder.supported, true);
  const src = read('src/field/3d/robotMesh.ts');
  assert.match(src, /from '\.\.\/\.\.\/\.\.\/node_modules\/meshoptimizer\/meshopt_decoder_reference\.js';/);
  assert.doesNotMatch(src, /^import \{[^}]*\} from 'meshoptimizer\/decoder';/m, 'no runtime import of the WebAssembly decoder');
  assert.match(src, /^import type \{ MeshoptDecoder as MeshoptDecoderApi \} from 'meshoptimizer\/decoder';/m, 'its type only (erased)');
  assert.match(src, /loader\.setMeshoptDecoder\(meshoptDecoder as /);
});

test('the demo robot decodes through robotMesh.ts with the triangle count the reference decoder gives', async () => {
  const expected = referenceTriangles();
  assert.ok(expected > 100, `the demo robot has real geometry (${expected} triangles)`);
  const sidecar = JSON.parse(read('src/assets/robot3d/demo-robot3d.json'));
  const dims = RM.robotBoxDims(null);
  const t0 = performance.now();
  const robot = await RM.loadRobotModel({ bytes: DEMO, alignment: sidecar.alignment }, dims);
  const ms = performance.now() - t0;
  assert.equal(robot.kind, 'model');
  const got = meshTriangles(robot.root);
  assert.ok(got.meshes > 0);
  assert.equal(got.triangles, expected);
  // the placed model has a real size: a few inches to a few feet on every axis (robot-frame inches)
  robot.root.updateMatrixWorld(true);
  const { Box3 } = await import('three');
  const size = new Box3().setFromObject(robot.root).getSize(new (await import('three')).Vector3());
  for (const v of [size.x, size.y, size.z]) assert.ok(Number.isFinite(v) && v > 1 && v < 60, `model size ${size.x.toFixed(1)} x ${size.y.toFixed(1)} x ${size.z.toFixed(1)} in`);
  // the file comment's claim: a few milliseconds for the demo robot (a generous bound for a loaded test machine)
  assert.ok(ms < limitMs(2000), `decoded in ${ms.toFixed(1)} ms`);
  robot.dispose();

  // the page's path: createRobotMesh gives the model, not the box fallback
  const res = await RM.createRobotMesh({ model: { bytes: DEMO, alignment: sidecar.alignment }, dims, colors: COLORS });
  assert.equal(res.fallback, null);
  assert.equal(res.mesh.kind, 'model');
  assert.equal(meshTriangles(res.mesh.root).triangles, expected);
  res.mesh.dispose();
  assert.deepEqual(wasmCalls, [], 'no WebAssembly was compiled or instantiated');
});

test('the 3D Field view reads robots through robotMesh.ts and keeps no decoder of its own', () => {
  const view = ['Field3dView.tsx', 'Field3dScene.ts'].map((f) => read(`src/pages/field3d/${f}`)).join('\n');
  assert.doesNotMatch(view, /readRobotModel/);
  assert.doesNotMatch(view, /meshoptimizer/);
  assert.doesNotMatch(view, /GLTFLoader/);
  assert.match(view, /createRobotMesh\(\{/);
  assert.match(view, /import \{[^}]*\bcreateRobotMesh\b[^}]*\} from '\.\.\/\.\.\/field\/3d\/robotMesh';/);
});
