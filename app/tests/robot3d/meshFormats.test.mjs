// Unit tests for the mesh document and the mesh formats (item 8 S5): shared/cad/meshDoc.ts and shared/cad/formats/
// {stl, obj, gltf, threemf}.ts. Every fixture is Kinetic-made and generated here (tests/fixtures/cad/makeMeshes.mjs, a
// tessellated cylinder): counts, bounding boxes, colors, weld, tiny-part drop, merge by color, and the NOSIMPLIFY flag.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import {
  asciiStl,
  binaryStl,
  cylinder,
  glb,
  gltfSeparate,
  magicsColor,
  magicsHeader,
  mtlFile,
  objFile,
  solidViewColor,
  threeMf,
  zip,
} from '../fixtures/cad/makeMeshes.mjs';
import {
  bboxDiagonal,
  colorFromHex,
  colorLinearToSrgb,
  colorSrgbToLinear,
  colorToHex,
  computeNormals,
  DEFAULT_COLOR,
  docBBox,
  docTriangles,
  docVertices,
  dropTinyParts,
  findResource,
  isNoSimplifyName,
  makeDoc,
  makePart,
  mergeByColor,
  MeshFormatError,
  partInfos,
  prepareMeshDoc,
  weldDoc,
  weldPart,
} from '../../shared/cad/meshDoc.ts';
import { isBinaryStl, parseStl } from '../../shared/cad/formats/stl.ts';
import { objMaterialLibraries, parseMtl, parseObj } from '../../shared/cad/formats/obj.ts';
import { gltfExternalFiles, isGlb, parseGltf } from '../../shared/cad/formats/gltf.ts';
import { isZip, parse3mf } from '../../shared/cad/formats/threemf.ts';

const SEG = 24;
const CYL = cylinder({ radius: 2, height: 4, segments: SEG });
const TRIS = 4 * SEG; // 2 per side segment + 1 per cap segment on each cap
const WELDED_VERTS = 2 * SEG + 2;
const BLUE = [0.2, 0.4, 0.8];
const RED = [0.8, 0.1, 0.1];

/** Box equality within `eps`. */
function assertBox(box, min, max, eps = 1e-5) {
  for (let k = 0; k < 3; k++) {
    assert.ok(Math.abs(box.min[k] - min[k]) <= eps, `min[${k}] ${box.min[k]} vs ${min[k]}`);
    assert.ok(Math.abs(box.max[k] - max[k]) <= eps, `max[${k}] ${box.max[k]} vs ${max[k]}`);
  }
}

function assertColor(actual, expected, eps = 1 / 255) {
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(actual[k] - expected[k]) <= eps, `color[${k}] ${actual[k]} vs ${expected[k]}`);
}

/** Every triangle of a closed mesh faces out: the signed volume is positive (and equals the solid's volume). */
function signedVolume(part) {
  const p = part.positions, x = part.indices;
  let v = 0;
  for (let i = 0; i < x.length; i += 3) {
    const a = x[i] * 3, b = x[i + 1] * 3, c = x[i + 2] * 3;
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}
// A 24-gon prism of circumradius 2 and height 4: area = 12 r^2 sin(15 deg) ... = (n/2) r^2 sin(2 pi / n).
const CYL_VOLUME = (SEG / 2) * 4 * Math.sin((2 * Math.PI) / SEG) * 4;

// ------------------------------------------------------------------------------------------------ STL

test('ASCII STL: one solid, counts, box, name, and the soup welds to the indexed cylinder', () => {
  const doc = parseStl(asciiStl([{ name: 'Intake roller', mesh: CYL }]));
  assert.equal(doc.format, 'stl');
  assert.equal(doc.units, null);
  assert.equal(doc.upAxis, null);
  assert.equal(doc.parts.length, 1);
  const part = doc.parts[0];
  assert.equal(part.name, 'Intake roller');
  assert.equal(docTriangles(doc), TRIS);
  assert.equal(docVertices(doc), TRIS * 3);
  assertBox(part.bbox, [-2, -2, 0], [2, 2, 4]);
  assert.deepEqual(part.color, DEFAULT_COLOR);
  const welded = weldPart(part);
  assert.equal(welded.positions.length / 3, WELDED_VERTS);
  assert.equal(welded.indices.length / 3, TRIS);
  assert.ok(Math.abs(signedVolume(welded) - CYL_VOLUME) < 1e-3, 'faces still point out after the weld');
});

test('ASCII STL: several solids become named parts; an unnamed solid takes the file name', () => {
  const screw = cylinder({ radius: 0.1, height: 0.3, segments: 8, center: [5, 5] });
  const text = new TextDecoder().decode(asciiStl([{ name: 'Chassis', mesh: CYL }, { name: '', mesh: screw }]));
  const doc = parseStl(new TextEncoder().encode(text.replace('solid \n', 'solid\n')), { name: 'robot' });
  assert.deepEqual(doc.parts.map((p) => p.name), ['Chassis', 'robot 2']);
  assert.equal(doc.parts[1].indices.length / 3, 32);
  assertBox(docBBox(doc), [-2, -2, 0], [5.1, 5.1, 4]);
});

test('ASCII STL: a loop with four vertices is split into two triangles', () => {
  const quad = `solid quad
facet normal 0 0 1
outer loop
vertex 0 0 0
vertex 1 0 0
vertex 1 1 0
vertex 0 1 0
endloop
endfacet
endsolid quad`;
  const doc = parseStl(new TextEncoder().encode(quad));
  assert.equal(docTriangles(doc), 2);
  assert.equal(weldPart(doc.parts[0]).positions.length / 3, 4);
  // Some editors save ASCII STL with a UTF-8 byte order mark.
  const bom = parseStl(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(quad)]));
  assert.equal(docTriangles(bom), 2);
  assert.equal(bom.parts[0].name, 'quad');
});

test('binary STL: counts and box, even with a header that starts with "solid"', () => {
  const bytes = binaryStl(CYL);
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 5)), 'solid');
  assert.equal(isBinaryStl(bytes), true);
  assert.equal(isBinaryStl(asciiStl([{ name: 'x', mesh: CYL }])), false);
  const doc = parseStl(bytes.buffer, { name: 'Cylinder' });
  assert.equal(doc.parts.length, 1);
  assert.equal(doc.parts[0].name, 'Cylinder');
  assert.equal(docTriangles(doc), TRIS);
  assertBox(doc.parts[0].bbox, [-2, -2, 0], [2, 2, 4]);
  assert.equal(weldDoc(doc).parts[0].positions.length / 3, WELDED_VERTS);
  assert.deepEqual(doc.warnings, []);
});

test('binary STL: SolidView face colors split the model into one part per color', () => {
  // Caps (every third triangle from index 2 in each group of 4) red, sides blue.
  const bytes = binaryStl(CYL, { attr: (f) => (f % 4 >= 2 ? solidViewColor(31, 0, 0) : solidViewColor(0, 0, 31)) });
  const doc = parseStl(bytes, { name: 'Wheel' });
  assert.equal(doc.parts.length, 2);
  assert.deepEqual(doc.parts.map((p) => colorToHex(p.color)), ['#0000ff', '#ff0000']);
  assert.deepEqual(doc.parts.map((p) => p.name), ['Wheel #0000ff', 'Wheel #ff0000']);
  assert.deepEqual(doc.parts.map((p) => p.indices.length / 3), [2 * SEG, 2 * SEG]);
});

test('binary STL: Materialise Magics colors (COLOR= header default, red in the low bits)', () => {
  const bytes = binaryStl(CYL, {
    headerBytes: magicsHeader([0, 255, 0]),
    attr: (f) => (f === 0 ? magicsColor(31, 0, 0) : 0x8000), // face 0 red, the rest use the header color
  });
  const doc = parseStl(bytes);
  assert.deepEqual(doc.parts.map((p) => colorToHex(p.color)), ['#ff0000', '#00ff00']);
  assert.deepEqual(doc.parts.map((p) => p.indices.length / 3), [1, TRIS - 1]);
});

test('STL refusals: not an STL, no triangles, bad numbers, and extra bytes are only a warning', () => {
  const code = (fn) => {
    try {
      fn();
    } catch (err) {
      assert.ok(err instanceof MeshFormatError);
      assert.match(err.message, /^[A-Z][^!]*\.$/);
      return err.code;
    }
    return 'no error';
  };
  assert.equal(code(() => parseStl(new TextEncoder().encode('hello there'))), 'notThisFormat');
  assert.equal(code(() => parseStl(new TextEncoder().encode('solid empty\nendsolid empty\n'))), 'empty');
  assert.equal(code(() => parseStl(new TextEncoder().encode('solid e\nfacet normal 0 0 1\nendfacet\nendsolid e\n'))), 'empty');
  assert.equal(code(() => parseStl(new TextEncoder().encode('solid s\nfacet\nouter loop\nvertex 0 0 x\nendloop\nendfacet\nendsolid s'))), 'badNumber');
  const padded = new Uint8Array(binaryStl(CYL).length + 7);
  padded.set(binaryStl(CYL, { header: 'binary' }));
  const doc = parseStl(padded);
  assert.equal(docTriangles(doc), TRIS);
  assert.equal(doc.warnings.length, 1);
});

// ------------------------------------------------------------------------------------------------ OBJ

test('OBJ + MTL: parts per object and material, Kd colors, quads, negative indices, and the box', () => {
  const small = cylinder({ radius: 1, height: 2, segments: SEG, center: [10, 0], z0: 1 });
  const obj = objFile([
    { object: 'Drivetrain', material: 'Blue', mesh: CYL, quads: true },
    { object: 'Turret', material: 'Red', mesh: small, negative: true },
  ]);
  assert.deepEqual(objMaterialLibraries(obj), ['model.mtl']);
  const doc = parseObj(obj, { resources: { 'C:/robot/export/model.mtl': mtlFile({ Blue: BLUE, Red: RED }) } });
  assert.equal(doc.format, 'obj');
  assert.deepEqual(doc.parts.map((p) => p.name), ['Drivetrain', 'Turret']);
  assertColor(doc.parts[0].color, BLUE, 1e-9);
  assertColor(doc.parts[1].color, RED, 1e-9);
  for (const p of doc.parts) {
    assert.equal(p.indices.length / 3, TRIS);
    assert.equal(p.positions.length / 3, WELDED_VERTS, 'OBJ parts are already indexed and compacted');
  }
  assertBox(doc.parts[1].bbox, [9, -1, 1], [11, 1, 3]);
  assertBox(docBBox(doc), [-2, -2, 0], [11, 2, 4]);
  assert.ok(signedVolume(doc.parts[0]) > 0);
  assert.deepEqual(doc.warnings, []);
});

test('OBJ: groups win over objects; one object with two materials names both; a missing MTL warns and stays gray', () => {
  const obj = objFile([
    { object: 'Arm', group: 'Arm plate', material: 'Blue', mesh: CYL },
    { object: 'Arm', group: 'Arm plate', material: 'Red', mesh: CYL },
  ]);
  const doc = parseObj(obj);
  assert.deepEqual(doc.parts.map((p) => p.name), ['Arm plate (Blue)', 'Arm plate (Red)']);
  assert.deepEqual(doc.parts[0].color, DEFAULT_COLOR);
  assert.equal(doc.warnings.length, 1);
  assert.match(doc.warnings[0], /model\.mtl/);
  assert.deepEqual([...parseMtl('newmtl A\nKd 1 0.5 0\nnewmtl B\nKa 1 1 1\n')], [['A', [1, 0.5, 0]]]);
  // `Kd r` alone is a gray; spectral colors are skipped.
  assert.deepEqual([...parseMtl('newmtl G\nKd 0.25\nnewmtl S\nKd spectral wood.rfl\n')], [['G', [0.25, 0.25, 0.25]]]);
});

test('OBJ refusals: a face that points past the vertices, and a file with no faces', () => {
  assert.throws(() => parseObj('v 0 0 0\nv 1 0 0\nf 1 2 3\n'), (e) => e instanceof MeshFormatError && e.code === 'badIndex' && /on line 3\.$/.test(e.message));
  assert.throws(() => parseObj('v 0 0 0\n'), (e) => e instanceof MeshFormatError && e.code === 'empty');
  assert.throws(() => parseObj('v 0 zero 0\n'), (e) => e instanceof MeshFormatError && e.code === 'badNumber');
});

// ------------------------------------------------------------------------------------------------ glTF

test('GLB: node names, sRGB colors back from linear, transforms, NOSIMPLIFY from a node or a parent, meters and Y up', async () => {
  const bytes = await glb([
    { name: 'Chassis', mesh: CYL, color: BLUE },
    { name: 'Camera mount NOSIMPLIFY', mesh: CYL, color: RED, translation: [10, 0, 0] },
    {
      name: 'Turret nosimplify',
      translation: [0, 20, 0],
      children: [{ name: 'Turret plate', mesh: CYL, color: RED, scale: [0.5, 0.5, 0.5] }],
    },
  ]);
  assert.equal(isGlb(bytes), true);
  assert.equal(isZip(bytes), false);
  const doc = await parseGltf(bytes);
  assert.equal(doc.format, 'gltf');
  assert.equal(doc.units, 'm');
  assert.equal(doc.upAxis, 'y');
  assert.deepEqual(doc.parts.map((p) => p.name), ['Chassis', 'Camera mount NOSIMPLIFY', 'Turret plate']);
  assert.deepEqual(doc.parts.map((p) => p.noSimplify), [false, true, true]);
  assertColor(doc.parts[0].color, BLUE, 1e-4);
  assertColor(doc.parts[1].color, RED, 1e-4);
  assertBox(doc.parts[0].bbox, [-2, -2, 0], [2, 2, 4]);
  assertBox(doc.parts[1].bbox, [8, -2, 0], [12, 2, 4]);
  assertBox(doc.parts[2].bbox, [-1, 19, 0], [1, 21, 2]);
  assert.equal(docTriangles(doc), 3 * TRIS);
  assert.equal(doc.parts[0].positions.length / 3, WELDED_VERTS);
});

test('GLB: a mirrored node keeps its triangles facing out', async () => {
  const doc = await parseGltf(await glb([{ name: 'Left side', mesh: CYL, color: BLUE, scale: [-1, 1, 1] }]));
  assert.ok(signedVolume(doc.parts[0]) > 0);
  assert.ok(Math.abs(signedVolume(doc.parts[0]) - CYL_VOLUME) < 1e-3);
});

test('GLB with meshopt compression and quantized positions (Kinetic C8 output) reads back within quantization error', async () => {
  const bytes = await glb([{ name: 'Robot', mesh: CYL, color: BLUE, translation: [0.5, 0, 0] }], { compress: true });
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true))));
  assert.ok(json.extensionsUsed.includes('EXT_meshopt_compression'));
  assert.ok(json.extensionsUsed.includes('KHR_mesh_quantization'));
  const doc = await parseGltf(bytes);
  assert.equal(docTriangles(doc), TRIS);
  assertBox(doc.parts[0].bbox, [-1.5, -2, 0], [2.5, 2, 4], 2e-3);
  assertColor(doc.parts[0].color, BLUE, 1e-4);
});

test('glTF + .bin: resources by file name; a missing .bin asks for it; external file list for the picker', async () => {
  const { gltf, resources } = await gltfSeparate([{ name: 'Arm', mesh: CYL, color: RED }], { binName: 'arm%20data.bin' });
  assert.deepEqual(gltfExternalFiles(gltf), ['arm%20data.bin']);
  const doc = await parseGltf(gltf, { resources: { 'arm data.bin': resources['arm%20data.bin'] } });
  assert.equal(docTriangles(doc), TRIS);
  assertColor(doc.parts[0].color, RED, 1e-4);
  await assert.rejects(parseGltf(gltf), (e) => e instanceof MeshFormatError && e.code === 'missingResource' && /arm%20data\.bin/.test(e.message));
});

test('glTF refusals: not glTF, glTF 1.0, and Draco compression', async () => {
  await assert.rejects(parseGltf('not json'), (e) => e.code === 'notThisFormat');
  await assert.rejects(parseGltf(JSON.stringify({ asset: { version: '1.0' } })), (e) => e.code === 'unsupported');
  await assert.rejects(
    parseGltf(JSON.stringify({ asset: { version: '2.0' }, extensionsUsed: ['KHR_draco_mesh_compression'] })),
    (e) => e.code === 'unsupported' && /Draco/.test(e.message),
  );
  await assert.rejects(parseGltf(JSON.stringify({ asset: { version: '2.0' } })), (e) => e.code === 'empty');
  // A version 1 GLB header (glTF 1.0 binary).
  const v1 = (await glb([{ name: 'Old', mesh: CYL, color: BLUE }])).slice();
  new DataView(v1.buffer).setUint32(4, 1, true);
  await assert.rejects(parseGltf(v1), (e) => e.code === 'unsupported');
  const cut = await glb([{ name: 'Cut', mesh: CYL, color: BLUE }]);
  await assert.rejects(parseGltf(cut.subarray(0, cut.length - 100)), (e) => e.code === 'truncated');
});

// ------------------------------------------------------------------------------------------------ 3MF

test('3MF: units, base material color, component and build transforms, Z up (deflate and stored zips)', async () => {
  for (const deflate of [true, false]) {
    const bytes = threeMf(CYL, { color: '#3366CC', componentOffset: [10, 0, 0], itemOffset: [0, 5, 1], deflate });
    assert.equal(isZip(bytes), true);
    const doc = await parse3mf(bytes);
    assert.equal(doc.format, '3mf');
    assert.equal(doc.units, 'mm');
    assert.equal(doc.upAxis, 'z');
    assert.equal(doc.parts.length, 1, 'the comment and the assembly object add no parts');
    assert.equal(doc.parts[0].name, 'Cylinder');
    assert.equal(colorToHex(doc.parts[0].color), '#3366cc');
    assert.equal(docTriangles(doc), TRIS);
    assertBox(doc.parts[0].bbox, [8, 3, 1], [12, 7, 5]);
  }
});

test('3MF: centimeters convert to millimeters, inches stay inches; a non-zip is refused', async () => {
  const cm = await parse3mf(threeMf(CYL, { unit: 'centimeter' }));
  assert.equal(cm.units, 'mm');
  assertBox(cm.parts[0].bbox, [-20, -20, 0], [20, 20, 40], 1e-4);
  const inch = await parse3mf(threeMf(CYL, { unit: 'inch' }));
  assert.equal(inch.units, 'in');
  assertBox(inch.parts[0].bbox, [-2, -2, 0], [2, 2, 4]);
  await assert.rejects(parse3mf(new TextEncoder().encode('solid x')), (e) => e.code === 'notThisFormat');
});

test('3MF: per-triangle color groups split a part, and a component in another model file (slicer projects) is read', async () => {
  const tri = (i) => `<vertex x="${i}" y="0" z="0" /><vertex x="${i + 1}" y="0" z="0" /><vertex x="${i}" y="1" z="0" />`;
  const ns = 'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"';
  const prod = 'xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"';
  const part = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" ${ns}>
  <resources>
    <m:colorgroup id="5" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">
      <m:color color="#FF0000" /><m:color color="#00FF00FF" />
    </m:colorgroup>
    <object id="1" type="model" name="Bracket" pid="5" pindex="0">
      <mesh><vertices>${tri(0)}${tri(10)}${tri(20)}</vertices><triangles>
        <triangle v1="0" v2="1" v3="2" /><triangle v1="3" v2="4" v3="5" pid="5" p1="1" /><triangle v1="6" v2="7" v3="8" />
      </triangles></mesh>
    </object>
    <object id="9" type="support" name="Support"><mesh><vertices>${tri(0)}</vertices><triangles><triangle v1="0" v2="1" v3="2" /></triangles></mesh></object>
  </resources>
</model>`;
  const root = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" ${ns} ${prod}>
  <resources>
    <object id="2" type="model"><components>
      <component p:path="/3D/Objects/bracket.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 3" />
      <component p:path="/3D/Objects/bracket.model" objectid="9" />
    </components></object>
  </resources>
  <build><item objectid="2" /></build>
</model>`;
  const rels = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="r0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;
  const doc = await parse3mf(zip({ '_rels/.rels': rels, '3D/3dmodel.model': root, '3D/Objects/bracket.model': part }));
  assert.deepEqual(doc.parts.map((p) => p.name), ['Bracket #ff0000', 'Bracket #00ff00']);
  assert.deepEqual(doc.parts.map((p) => p.indices.length / 3), [2, 1], 'the support object adds nothing');
  assertBox(docBBox(doc), [0, 0, 3], [21, 1, 3]);
});

// ------------------------------------------------------------------------------------------------ mesh document

/** A document of named cylinder parts: [name, color, radius, center]. */
function docOf(specs) {
  return makeDoc(
    'stl',
    specs.map(([name, color, radius, center]) => {
      const m = cylinder({ radius, height: radius * 2, segments: 8, center });
      return makePart(name, m.positions, m.indices, { color });
    }),
  );
}

test('tiny-part drop: below 2 percent of the model diagonal goes, NOSIMPLIFY stays, the toggle keeps all', () => {
  const doc = docOf([
    ['Chassis', BLUE, 9, [0, 0]],
    ['Screw 1', RED, 0.1, [3, 3]],
    ['Screw 2 NOSIMPLIFY', RED, 0.1, [4, 4]],
    ['Servo horn', RED, 0.4, [5, 5]],
  ]);
  const diag = bboxDiagonal(docBBox(doc));
  const r = dropTinyParts(doc);
  assert.ok(Math.abs(r.threshold - 0.02 * diag) < 1e-9);
  assert.deepEqual(r.dropped, ['Screw 1']);
  assert.equal(r.droppedTriangles, 32);
  assert.deepEqual(r.doc.parts.map((p) => p.name), ['Chassis', 'Screw 2 NOSIMPLIFY', 'Servo horn']);
  assert.deepEqual(dropTinyParts(doc, { size: 2 }).dropped, ['Screw 1', 'Servo horn']);
  assert.equal(prepareMeshDoc(doc, { dropTiny: false, merge: false }).doc.parts.length, 4);
  // A threshold that would leave only NOSIMPLIFY parts keeps the model whole.
  const allTiny = dropTinyParts(doc, { size: 100 });
  assert.equal(allTiny.doc.parts.length, 4);
  assert.deepEqual(allTiny.dropped, []);
});

test('merge by color: one part per color with sources; NOSIMPLIFY and kept names stay separate', () => {
  const doc = docOf([
    ['Plate A', BLUE, 1, [0, 0]],
    ['Arm NOSIMPLIFY', BLUE, 1, [5, 0]],
    ['Plate B', BLUE, 1, [10, 0]],
    ['Wheel', RED, 1, [0, 10]],
    ['Turret', BLUE, 1, [0, 20]],
    ['Wheel 2', RED, 1, [10, 10]],
  ]);
  const merged = mergeByColor(doc, { keep: ['Turret'] });
  assert.deepEqual(merged.parts.map((p) => p.name), ['Color #3366cc', 'Arm NOSIMPLIFY', 'Color #cc1a1a', 'Turret']);
  assert.deepEqual(merged.parts[0].sources, ['Plate A', 'Plate B']);
  assert.deepEqual(merged.parts[2].sources, ['Wheel', 'Wheel 2']);
  assert.equal(merged.parts[0].indices.length, 2 * doc.parts[0].indices.length);
  assertBox(merged.parts[0].bbox, [-1, -1, 0], [11, 1, 2]);
  assert.equal(docTriangles(merged), docTriangles(doc));
  // The merged indices point at the second part's own vertices.
  const p = merged.parts[0];
  let maxX = -Infinity;
  for (let i = doc.parts[0].indices.length; i < p.indices.length; i++) maxX = Math.max(maxX, p.positions[p.indices[i] * 3]);
  assert.ok(Math.abs(maxX - 11) < 1e-6);
  assert.deepEqual(partInfos(merged)[1], { name: 'Arm NOSIMPLIFY', color: '#3366cc', triangles: 32, hidden: false, noSimplify: true });
});

test('weld: exact by default, a tolerance joins near vertices, and collapsed triangles are dropped', () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0.0004, 0, 0, 0.0004, 0.0004, 0, 1, 1, 1]);
  const part = makePart('Patch', positions);
  assert.equal(part.indices.length / 3, 3);
  const exact = weldPart(part, 0);
  assert.equal(exact.positions.length / 3, 7);
  assert.equal(exact.indices.length / 3, 3);
  const loose = weldPart(part, 0.001);
  assert.equal(loose.positions.length / 3, 5, 'the two near-origin vertices join the origin');
  assert.equal(loose.indices.length / 3, 2, 'the triangle that collapsed is gone');
});

test('normals: unit length, side normals point out, caps point along Z', () => {
  const n = computeNormals(CYL.positions, CYL.indices);
  for (let v = 0; v < n.length; v += 3) assert.ok(Math.abs(Math.hypot(n[v], n[v + 1], n[v + 2]) - 1) < 1e-5);
  const bottomCenter = 2 * SEG, topCenter = bottomCenter + 1;
  assert.deepEqual([...n.subarray(bottomCenter * 3, bottomCenter * 3 + 3)].map((v) => Math.round(v)), [0, 0, -1]);
  assert.deepEqual([...n.subarray(topCenter * 3, topCenter * 3 + 3)].map((v) => Math.round(v)), [0, 0, 1]);
  // Vertex 0 sits at +X: its normal leans out (+X) and down (the bottom cap).
  assert.ok(n[0] > 0.5 && n[2] < 0);
});

test('prepareMeshDoc: drop, merge, weld, and counts before and after (the STL pipeline)', () => {
  const screw = cylinder({ radius: 0.03, height: 0.1, segments: 8, center: [1, 1], z0: 4 });
  const doc = parseStl(asciiStl([
    { name: 'Side A', mesh: CYL },
    { name: 'Side B', mesh: cylinder({ radius: 2, height: 4, segments: SEG, center: [6, 0] }) },
    { name: 'Screw', mesh: screw },
  ]));
  const { doc: out, stats } = prepareMeshDoc(doc, { normals: true });
  assert.deepEqual(stats.dropped, ['Screw']);
  assert.equal(stats.partsIn, 3);
  assert.equal(stats.partsOut, 1);
  assert.equal(stats.trianglesIn, 2 * TRIS + 32);
  assert.equal(stats.trianglesOut, 2 * TRIS);
  assert.equal(stats.verticesIn, (2 * TRIS + 32) * 3);
  assert.equal(stats.verticesOut, 2 * WELDED_VERTS);
  assert.deepEqual(out.parts[0].sources, ['Side A', 'Side B']);
  assert.equal(out.parts[0].normals.length, out.parts[0].positions.length);
});

test('colors, names, and resources: hex and linear round trips, NOSIMPLIFY in any case, file lookup by base name', () => {
  assert.equal(colorToHex(colorFromHex('#3A3F44')), '#3a3f44');
  assertColor(colorLinearToSrgb(colorSrgbToLinear(BLUE)), BLUE, 1e-9);
  assert.ok(colorSrgbToLinear([0.5, 0.5, 0.5])[0] < 0.22);
  assert.equal(isNoSimplifyName('Camera NOSIMPLIFY'), true);
  assert.equal(isNoSimplifyName('camera_nosimplify'), true);
  assert.equal(isNoSimplifyName('Camera'), false);
  const res = { 'parts/Model.MTL': 'a', 'other.bin': 'b' };
  assert.equal(findResource(res, 'model.mtl'), 'a');
  assert.equal(findResource(res, './other.bin'), 'b');
  assert.equal(findResource(res, 'none.bin'), undefined);
  assert.throws(() => makePart('Bad', new Float32Array(9), new Uint32Array([0, 1, 3])), (e) => e.code === 'badIndex');
});

test('shared/cad stays runtime-neutral: no Node built-ins, no Buffer, no fs, no DOM globals', () => {
  const dirs = ['../../shared/cad/', '../../shared/cad/formats/'];
  for (const dir of dirs) {
    const url = new URL(dir, import.meta.url);
    for (const file of readdirSync(url).filter((f) => f.endsWith('.ts'))) {
      const src = readFileSync(new URL(file, url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
      assert.doesNotMatch(
        src,
        /(?:from|import\()\s*['"](?:node:[^'"]*|fs|path|zlib|buffer|os|crypto)['"]|require\(|\bBuffer\b|\bdocument\.|\bwindow\.|DOMParser/,
        `${dir}${file}`,
      );
    }
  }
});
