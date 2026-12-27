// The 3D Field page reads robot GLBs (EXT_meshopt_compression) with meshoptimizer's pure JavaScript decoder
// (meshopt_decoder_reference.js), because the app's Content-Security-Policy refuses WebAssembly in the renderer
// (tests/cspBuild.test.mjs: no 'wasm-unsafe-eval'), so the WebAssembly MeshoptDecoder cannot start there.
// This checks that the JavaScript decoder gives the same bytes as the WebAssembly one for every compressed buffer view
// of the demo robot (app/src/assets/robot3d/demo-robot.glb), and that the page imports it.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptDecoder as Wasm } from 'meshoptimizer/decoder';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { MeshoptDecoder: Js } = await import(new URL('../../node_modules/meshoptimizer/meshopt_decoder_reference.js', import.meta.url).href);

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

test('the JavaScript meshopt decoder matches the WebAssembly one on the demo robot', async () => {
  await Wasm.ready;
  const { json, bin } = readGlb(new Uint8Array(fs.readFileSync(path.join(APP, 'src', 'assets', 'robot3d', 'demo-robot.glb'))));
  const views = (json.bufferViews ?? []).filter((v) => v.extensions?.EXT_meshopt_compression);
  assert.ok(views.length > 0, 'the demo robot is meshopt-compressed');
  for (const v of views) {
    const e = v.extensions.EXT_meshopt_compression;
    const src = bin.subarray(e.byteOffset ?? 0, (e.byteOffset ?? 0) + e.byteLength);
    const a = new Uint8Array(e.count * e.byteStride);
    const b = new Uint8Array(e.count * e.byteStride);
    Wasm.decodeGltfBuffer(a, e.count, e.byteStride, src, e.mode, e.filter);
    Js.decodeGltfBuffer(b, e.count, e.byteStride, src, e.mode, e.filter ?? 'NONE');
    assert.deepEqual(b, a, `${e.mode} ${e.filter ?? 'NONE'} x${e.count}`);
  }
});

test('robot models load with the JavaScript decoder, and the 3D Field view has no decoder of its own', () => {
  const mesh = fs.readFileSync(path.join(APP, 'src', 'field', '3d', 'robotMesh.ts'), 'utf8');
  assert.match(mesh, /node_modules\/meshoptimizer\/meshopt_decoder_reference\.js/);
  assert.match(mesh, /setMeshoptDecoder\(meshoptDecoder/);
  const view = ['Field3dView.tsx', 'Field3dScene.ts'].map((f) => fs.readFileSync(path.join(APP, 'src', 'pages', 'field3d', f), 'utf8')).join('\n');
  assert.doesNotMatch(view, /meshoptimizer/, 'the view reads models through robotMesh.ts');
});
