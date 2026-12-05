// Unit tests for the simplifier and the GLB writer (item 8 S6): shared/cad/simplify.ts and shared/cad/glbWrite.ts.
// Worker-free: the r3-mesh fixture cylinder (tests/fixtures/cad/makeMeshes.mjs) simplified to a budget within 8 percent,
// NOSIMPLIFY parts kept, the Original cap, and a GLB round trip through formats/gltf.ts that keeps names, colors, and
// node groups (plain and meshopt compressed).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { cylinder } from '../fixtures/cad/makeMeshes.mjs';
import { docTriangles, makeDoc, makePart, MeshFormatError, partTriangles, prepareMeshDoc, withNormals } from '../../shared/cad/meshDoc.ts';
import { QUALITY_TRIANGLES } from '../../shared/robot3d.ts';
import {
  BUDGET_TOLERANCE,
  checkOriginal,
  DEFAULT_PRESET,
  MAX_TRIES,
  ORIGINAL_MAX_TRIANGLES,
  originalAllowed,
  presetBudget,
  simplifierReady,
  simplifyDoc,
  simplifyPart,
} from '../../shared/cad/simplify.ts';
import { DEFAULT_SCENE, GLB_WARN_BYTES, metersPerUnit, STATIC_GROUP, writeGlb } from '../../shared/cad/glbWrite.ts';
import { parseGltf } from '../../shared/cad/formats/gltf.ts';

const BLUE = [0.2, 0.4, 0.8];
const RED = [0.8, 0.1, 0.1];
const GRAY = [0.5, 0.5, 0.5];

/** A fine cylinder from the r3-mesh fixture: 4 * segments triangles. */
function fineCylinder(segments = 512, center = [0, 0]) {
  return cylinder({ radius: 2, height: 4, segments, center });
}

function part(name, mesh, color = BLUE) {
  return makePart(name, mesh.positions, mesh.indices, { color });
}

function assertColor(actual, expected, eps = 1e-4) {
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(actual[k] - expected[k]) <= eps, `color[${k}] ${actual[k]} vs ${expected[k]}`);
}

function within(triangles, budget) {
  return Math.abs(triangles - budget) / budget < BUDGET_TOLERANCE;
}

/** The node tree of a GLB as { name, children } (scene first), read with glTF Transform. */
async function nodeTree(bytes) {
  await MeshoptDecoder.ready;
  const io = new WebIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const gltf = await io.readBinary(bytes);
  const scene = gltf.getRoot().getDefaultScene();
  const walk = (n) => ({ name: n.getName(), mesh: !!n.getMesh(), children: n.listChildren().map(walk) });
  return { scene: scene.getName(), nodes: scene.listChildren().map(walk), json: gltf };
}

function extensionsUsed(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true))));
  return json.extensionsUsed ?? [];
}

// ------------------------------------------------------------------------------------------------ presets

test('presets: Low 50k, Medium 150k (default), High 400k, Original has no budget and a 2 million cap', () => {
  assert.equal(presetBudget('low'), 50_000);
  assert.equal(presetBudget('medium'), 150_000);
  assert.equal(presetBudget('high'), 400_000);
  assert.equal(presetBudget('original'), null);
  assert.equal(DEFAULT_PRESET, 'medium');
  for (const p of ['low', 'medium', 'high', 'original']) assert.equal(presetBudget(p), QUALITY_TRIANGLES[p]);
  assert.equal(BUDGET_TOLERANCE, 0.08);
  assert.equal(MAX_TRIES, 6);
  assert.equal(ORIGINAL_MAX_TRIANGLES, 2_000_000);
  assert.equal(originalAllowed(2_000_000), true);
  assert.equal(originalAllowed(2_000_001), false);
});

test('Original keeps every triangle and refuses a model above 2 million triangles with "Choose High"', async () => {
  const doc = makeDoc('stl', [part('Chassis', fineCylinder(64))]);
  const r = await simplifyDoc(doc, { preset: 'original' });
  assert.equal(r.doc, doc);
  assert.equal(r.budget, null);
  assert.equal(r.trianglesOut, 256);
  assert.deepEqual(r.tries, []);

  // A part object with 2,000,001 (degenerate) triangles: only the count matters to the cap.
  const huge = { ...doc, parts: [{ ...doc.parts[0], indices: new Uint32Array((ORIGINAL_MAX_TRIANGLES + 1) * 3) }] };
  const refused = (e) => e instanceof MeshFormatError && e.code === 'unsupported' && /Choose High\.$/.test(e.message) && /2 million/.test(e.message);
  assert.throws(() => checkOriginal(huge), refused);
  await assert.rejects(simplifyDoc(huge, { preset: 'original' }), refused);
});

test('a model already within its budget comes back unchanged', async () => {
  const doc = makeDoc('stl', [part('Chassis', fineCylinder(512))]);
  const r = await simplifyDoc(doc); // Medium: 150,000 > 2,048
  assert.equal(r.preset, 'medium');
  assert.equal(r.budget, 150_000);
  assert.equal(r.doc, doc);
  assert.equal(r.ratio, 1);
  assert.equal(r.withinTolerance, true);
});

// ------------------------------------------------------------------------------------------------ budget loop

test('the fixture cylinder simplifies to a budget within 8 percent, in at most six tries', async () => {
  const doc = prepareMeshDoc(makeDoc('stl', [part('Chassis', fineCylinder(512))]), { dropTiny: false }).doc;
  assert.equal(docTriangles(doc), 2048);
  for (const budget of [1000, 500, 200]) {
    const seen = [];
    const r = await simplifyDoc(doc, { budget, onTry: (t) => seen.push(t) });
    assert.ok(within(r.trianglesOut, budget), `budget ${budget}: ${r.trianglesOut} triangles`);
    assert.equal(r.withinTolerance, true);
    assert.equal(docTriangles(r.doc), r.trianglesOut);
    assert.ok(r.tries.length >= 1 && r.tries.length <= MAX_TRIES);
    assert.deepEqual(seen, r.tries);
    assert.equal(r.trianglesIn, 2048);
    assert.ok(r.ratio > 0 && r.ratio < 1);
    // Every vertex is used, and the shape keeps its outline (the rings stay at z = 0 and z = 4, radius 2).
    const p = r.doc.parts[0];
    const used = new Set(p.indices);
    assert.equal(used.size, p.positions.length / 3);
    assert.ok(Math.abs(p.bbox.min[2]) < 1e-6 && Math.abs(p.bbox.max[2] - 4) < 1e-6);
    assert.ok(p.bbox.max[0] > 1.9 && p.bbox.min[0] < -1.9);
  }
  // The input document is not changed.
  assert.equal(docTriangles(doc), 2048);
});

test('NOSIMPLIFY parts are kept exactly and count against the budget; the other parts share the rest', async () => {
  const keep = part('Camera mount NOSIMPLIFY', fineCylinder(128, [10, 0]), RED); // 512 triangles
  const doc = makeDoc('stl', [part('Chassis', fineCylinder(512)), keep, part('Arm', fineCylinder(512, [0, 10]), GRAY)]);
  const r = await simplifyDoc(doc, { budget: 1200 });
  assert.ok(within(r.trianglesOut, 1200), `${r.trianglesOut} triangles`);
  assert.deepEqual(r.kept, ['Camera mount NOSIMPLIFY']);
  const kept = r.doc.parts.find((p) => p.name === 'Camera mount NOSIMPLIFY');
  assert.equal(kept, keep); // the same object: untouched
  assert.equal(partTriangles(kept), 512);
  assert.deepEqual(r.doc.parts.map((p) => p.name), ['Chassis', 'Camera mount NOSIMPLIFY', 'Arm']);
  for (const name of ['Chassis', 'Arm']) assert.ok(partTriangles(r.doc.parts.find((p) => p.name === name)) < 2048);
  // Colors never mix: each part keeps its own.
  assert.deepEqual(r.doc.parts.map((p) => p.color), [BLUE, RED, GRAY]);

  // NOSIMPLIFY parts alone above the budget: nothing is simplified away, and the miss is reported.
  const over = await simplifyDoc(doc, { budget: 400 });
  assert.equal(over.doc, doc);
  assert.equal(over.withinTolerance, false);
  assert.deepEqual(over.removed, []);
  assert.deepEqual(over.tries, []);
});

test('many small parts: the loop corrects the ratio over several tries and lands within 8 percent', async () => {
  const parts = [part('Chassis', fineCylinder(512))];
  for (let i = 0; i < 40; i++) parts.push(part(`Standoff ${i + 1}`, cylinder({ radius: 0.2, height: 0.4, segments: 8, center: [i, 5] }), GRAY));
  const doc = makeDoc('stl', parts);
  assert.equal(docTriangles(doc), 2048 + 40 * 32);
  for (const budget of [800, 600]) {
    const r = await simplifyDoc(doc, { budget });
    assert.ok(r.tries.length > 1 && r.tries.length <= MAX_TRIES, `budget ${budget}: ${r.tries.length} tries`);
    assert.ok(within(r.trianglesOut, budget), `budget ${budget}: ${r.trianglesOut} triangles`);
    assert.equal(r.tries[r.tries.length - 1].triangles, r.trianglesOut);
    assert.equal(r.doc.parts.length, 41);
  }
});

test('an error limit that stops the simplifier ends the loop early and reports the miss', async () => {
  const doc = makeDoc('stl', [part('Chassis', fineCylinder(512))]);
  const r = await simplifyDoc(doc, { budget: 200, error: 1e-4 });
  assert.equal(r.withinTolerance, false);
  assert.ok(r.tries.length < MAX_TRIES);
  assert.ok(r.trianglesOut > 200 && r.trianglesOut < 2048);
});

test('simplifyPart leaves NOSIMPLIFY parts and parts at or under the target alone, and recomputes normals', async () => {
  await simplifierReady();
  const cyl = part('Chassis', fineCylinder(256));
  assert.equal(simplifyPart(cyl, 5000), cyl);
  const flagged = part('Bracket nosimplify', fineCylinder(256));
  assert.equal(simplifyPart(flagged, 10), flagged);
  const withNormals = { ...cyl, normals: new Float32Array(cyl.positions.length) };
  const out = simplifyPart(withNormals, 300);
  assert.ok(partTriangles(out) <= 300);
  assert.equal(out.normals.length, out.positions.length);
  for (let i = 0; i < out.normals.length; i += 3) assert.ok(Math.abs(Math.hypot(out.normals[i], out.normals[i + 1], out.normals[i + 2]) - 1) < 1e-5);
});

// ------------------------------------------------------------------------------------------------ GLB writer

function robotDoc(units = null) {
  return makeDoc(
    'stl',
    [
      part('Left plate', cylinder({ radius: 1, height: 1, segments: 24, center: [-3, 0] }), BLUE),
      part('Right plate', cylinder({ radius: 1, height: 1, segments: 24, center: [3, 0] }), BLUE),
      part('Camera mount NOSIMPLIFY', cylinder({ radius: 0.5, height: 1, segments: 24, center: [0, 3] }), BLUE),
      part('Bumper', cylinder({ radius: 1, height: 0.5, segments: 24, center: [0, -3] }), RED),
      part('Arm', cylinder({ radius: 0.5, height: 2, segments: 24, center: [0, 0] }), GRAY),
    ],
    { units },
  );
}

for (const compress of [false, true]) {
  test(`GLB round trip (${compress ? 'meshopt compressed and quantized' : 'plain'}) keeps names, colors, and node groups`, async () => {
    const doc = robotDoc();
    const out = await writeGlb(doc, { components: ['Arm'], compress });
    assert.equal(out.size, out.bytes.byteLength);
    assert.equal(out.large, false);
    assert.equal(out.compressed, compress);
    assert.equal(out.triangles, docTriangles(doc));
    assert.deepEqual(
      out.nodes.map((n) => [n.name, n.kind, n.sources]),
      [
        ['Color #3366cc', 'static', ['Left plate', 'Right plate']],
        ['Camera mount NOSIMPLIFY', 'static', ['Camera mount NOSIMPLIFY']],
        ['Bumper', 'static', ['Bumper']],
        ['Arm', 'component', ['Arm']],
      ],
    );
    const used = extensionsUsed(out.bytes);
    assert.equal(used.includes('EXT_meshopt_compression'), compress);
    assert.equal(used.includes('KHR_mesh_quantization'), compress);

    // Read back through the app's own reader.
    const back = await parseGltf(out.bytes);
    assert.deepEqual(back.parts.map((p) => p.name), ['Color #3366cc', 'Camera mount NOSIMPLIFY', 'Bumper', 'Arm']);
    assert.deepEqual(back.parts.map((p) => p.noSimplify), [false, true, false, false]);
    assertColor(back.parts[0].color, BLUE);
    assertColor(back.parts[1].color, BLUE);
    assertColor(back.parts[2].color, RED);
    assertColor(back.parts[3].color, GRAY);
    assert.equal(docTriangles(back), docTriangles(doc));
    const eps = compress ? 2e-3 : 1e-6;
    const left = back.parts[0].bbox;
    assert.ok(Math.abs(left.min[0] + 4) < eps && Math.abs(left.max[0] - 4) < eps, 'joined plates span both sides');

    // Node groups: the static parts under one group node, the component at the top level.
    const tree = await nodeTree(out.bytes);
    assert.equal(tree.scene, DEFAULT_SCENE);
    assert.deepEqual(
      tree.nodes.map((n) => [n.name, n.children.map((c) => c.name)]),
      [
        [STATIC_GROUP, ['Color #3366cc', 'Camera mount NOSIMPLIFY', 'Bumper']],
        ['Arm', []],
      ],
    );
    // One material per color.
    assert.equal(tree.json.getRoot().listMaterials().length, 3);
  });
}

test('GLB writer: positions scaled to meters from the document units, normals on request, the 5 MB warning size', async () => {
  assert.equal(metersPerUnit('in'), 0.0254);
  assert.equal(metersPerUnit('mm'), 0.001);
  assert.equal(metersPerUnit('m'), 1);
  assert.equal(metersPerUnit(null), 1);
  assert.equal(GLB_WARN_BYTES, 5 * 1024 * 1024);

  const doc = robotDoc('in');
  const before = doc.parts[0].positions.slice();
  const out = await writeGlb(doc, { compress: false, normals: true });
  assert.deepEqual(doc.parts[0].positions, before, 'the document is not changed');
  assert.deepEqual(out.nodes.map((n) => n.kind), ['static', 'static', 'static', 'static']);
  const back = await parseGltf(out.bytes);
  const bumper = back.parts.find((p) => p.name === 'Bumper').bbox;
  assert.ok(Math.abs(bumper.min[1] - -4 * 0.0254) < 1e-6 && Math.abs(bumper.max[2] - 0.5 * 0.0254) < 1e-6);
  const tree = await nodeTree(out.bytes);
  const prim = tree.json.getRoot().listMeshes()[0].listPrimitives()[0];
  assert.ok(prim.getAttribute('NORMAL'));
  const plain = await nodeTree((await writeGlb(doc, { compress: false })).bytes);
  assert.equal(plain.json.getRoot().listMeshes()[0].listPrimitives()[0].getAttribute('NORMAL'), null);
});

test('GLB writer: when parts carry normals, a joined color node gets normals too (no half flat model)', async () => {
  const doc = withNormals(robotDoc());
  for (const compress of [false, true]) {
    const tree = await nodeTree((await writeGlb(doc, { compress })).bytes);
    const meshes = tree.json.getRoot().listMeshes();
    assert.deepEqual(meshes.map((m) => m.getName()), ['Color #3366cc', 'Camera mount NOSIMPLIFY', 'Bumper', 'Arm']);
    for (const m of meshes) assert.ok(m.listPrimitives()[0].getAttribute('NORMAL'), `${m.getName()} has normals`);
  }
  const none = await nodeTree((await writeGlb(doc, { compress: false, normals: false })).bytes);
  for (const m of none.json.getRoot().listMeshes()) assert.equal(m.listPrimitives()[0].getAttribute('NORMAL'), null);
});

test('simplify then write: a budgeted model with a NOSIMPLIFY part reads back at the simplified count', async () => {
  const doc = makeDoc('stl', [part('Chassis', fineCylinder(512)), part('Sensor NOSIMPLIFY', fineCylinder(64, [6, 0]), RED)]);
  const s = await simplifyDoc(doc, { budget: 800 });
  assert.ok(within(s.trianglesOut, 800));
  const out = await writeGlb(s.doc);
  assert.equal(out.compressed, true);
  const back = await parseGltf(out.bytes);
  assert.equal(docTriangles(back), s.trianglesOut);
  assert.deepEqual(back.parts.map((p) => [p.name, p.noSimplify]), [['Chassis', false], ['Sensor NOSIMPLIFY', true]]);
  assert.equal(partTriangles(back.parts[1]), 256);
});
