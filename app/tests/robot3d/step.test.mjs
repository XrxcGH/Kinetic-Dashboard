// Unit tests for the STEP and IGES reader (item 8 S9): shared/cad/formats/step.ts with the real occt-import-js from
// node_modules (the generated box of tests/robot3d/fixtures/boxStep.mjs: a 4 x 3 x 2 in box colored #2a6fd6) and with
// hand-made occt results (part names from the assembly tree, colors from the B-rep faces, unique names, IGES).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { BOX_COLOR_HEX, boxStep, boxStepBytes } from './fixtures/boxStep.mjs';
import {
  DEFAULT_TESSELLATION,
  isIgesFile,
  isStepFile,
  occtColor,
  occtParams,
  occtResultToDoc,
  parseIges,
  parseStep,
  uniqueNames,
} from '../../shared/cad/formats/step.ts';
import { colorToHex, DEFAULT_COLOR, docBBox, docTriangles, MeshFormatError, srgbToLinear } from '../../shared/cad/meshDoc.ts';

const require = createRequire(import.meta.url);
let occtPromise = null;
/** The real occt-import-js (loaded once; about a second). */
const realOcct = () => (occtPromise ??= require('occt-import-js')());

const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;
const enc = (s) => new TextEncoder().encode(s);

test('the fixture is a STEP file in memory, never a file in the repo', () => {
  const text = boxStep();
  assert.match(text, /^ISO-10303-21;/);
  assert.match(text, /CONVERSION_BASED_UNIT\('INCH'/);
  assert.match(text, /COLOUR_RGB\(/);
  assert.match(text, /END-ISO-10303-21;\n$/);
  assert.ok(isStepFile(boxStepBytes()));
});

test('the box reads as a 4 x 3 x 2 in part named after its product, with its color kept', async () => {
  const doc = parseStep(await realOcct(), boxStepBytes());
  assert.equal(doc.format, 'step');
  assert.equal(doc.units, 'in');
  assert.equal(doc.upAxis, null);
  assert.equal(doc.parts.length, 1);
  const [part] = doc.parts;
  assert.equal(part.name, 'Box');
  assert.equal(colorToHex(part.color), BOX_COLOR_HEX);
  assert.ok(docTriangles(doc) > 0);
  assert.ok(docTriangles(doc) >= 12, 'six faces, two triangles each at least');
  const b = docBBox(doc);
  for (let k = 0; k < 3; k++) assert.ok(near(b.min[k], 0), `min[${k}] = ${b.min[k]}`);
  assert.ok(near(b.max[0], 4) && near(b.max[1], 3) && near(b.max[2], 2), `max = ${b.max}`);
});

test('a millimeter STEP comes back in inches (linearUnit inch)', async () => {
  const doc = parseStep(await realOcct(), boxStepBytes({ unit: 'mm', size: [4, 3, 2] }));
  const b = docBBox(doc);
  assert.ok(near(b.max[0] - b.min[0], 4) && near(b.max[1] - b.min[1], 3) && near(b.max[2] - b.min[2], 2), `${b.min} ${b.max}`);
});

test('a box without a style is the default part color, and a product name carries through', async () => {
  const doc = parseStep(await realOcct(), boxStepBytes({ color: null, name: 'Drive plate' }));
  assert.equal(doc.parts[0].name, 'Drive plate');
  assert.deepEqual(doc.parts[0].color.map((v) => v.toFixed(3)), DEFAULT_COLOR.map((v) => v.toFixed(3)));
});

test('files that are not STEP, and STEP text occt cannot read, are refused with a sentence', async () => {
  const occt = await realOcct();
  assert.throws(() => parseStep(occt, enc('solid nope\nendsolid\n')), (e) => e instanceof MeshFormatError && e.code === 'notThisFormat' && /not a STEP file/.test(e.message));
  assert.throws(
    () => parseStep(occt, enc('ISO-10303-21;\nHEADER;\nthis is not valid\n')),
    (e) => e instanceof MeshFormatError && e.code === 'unreadable' && /could not be read/.test(e.message),
  );
});

test('occt is asked for inches with the convert.mjs triangulation', () => {
  assert.deepEqual(occtParams(), { linearUnit: 'inch', ...DEFAULT_TESSELLATION });
  assert.equal(occtParams({ linearDeflection: 0.01 }).linearDeflection, 0.01);
  let seen = null;
  const fake = {
    ReadStepFile: (content, params) => {
      seen = { content, params };
      return { success: true, root: { name: '', meshes: [0] }, meshes: [tri('Plate')] };
    },
    ReadIgesFile: () => assert.fail('not IGES'),
  };
  parseStep(fake, boxStepBytes());
  assert.equal(seen.params.linearUnit, 'inch');
  assert.ok(seen.content instanceof Uint8Array);
});

/** A one-triangle occt mesh. */
function tri(name, extra = {}) {
  return { name, attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } }, index: { array: [0, 1, 2] }, ...extra };
}

/** A two-triangle quad occt mesh with one B-rep face per triangle. */
function quad(name, faceColors, extra = {}) {
  return {
    name,
    attributes: { position: { array: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0] } },
    index: { array: [0, 1, 2, 0, 2, 3] },
    brep_faces: faceColors.map((color, i) => ({ first: i, last: i, color })),
    ...extra,
  };
}

test('part names come from the assembly tree: the node, then the mesh, then the nearest named parent', () => {
  const result = {
    success: true,
    root: {
      name: '',
      meshes: [],
      children: [
        { name: 'Robot', meshes: [], children: [{ name: '', meshes: [0], children: [] }, { name: 'Intake roller', meshes: [1] }] },
        { name: '', meshes: [2] },
      ],
    },
    meshes: [tri(''), tri('mesh name'), tri('Bracket'), tri('Loose')],
  };
  const doc = occtResultToDoc(result, 'step', { name: 'robot' });
  assert.deepEqual(
    doc.parts.map((p) => p.name),
    ['Robot', 'Intake roller', 'Bracket', 'Loose'],
    'unnamed node under Robot takes Robot; a named node wins over its mesh; a mesh outside the tree still counts',
  );
  const nameless = occtResultToDoc({ success: true, root: { meshes: [0] }, meshes: [tri('')] }, 'step', { name: 'my-file' });
  assert.equal(nameless.parts[0].name, 'my-file');
});

test('a name used twice gets a number so every part can be picked', () => {
  const result = { success: true, root: { meshes: [], children: [0, 1, 2].map((m) => ({ name: 'Wheel', meshes: [m] })) }, meshes: [tri(''), tri(''), tri('')] };
  assert.deepEqual(occtResultToDoc(result, 'step').parts.map((p) => p.name), ['Wheel', 'Wheel 2', 'Wheel 3']);
  const parts = [{ name: 'A' }, { name: 'A 2' }, { name: 'A' }];
  uniqueNames(parts);
  assert.deepEqual(parts.map((p) => p.name), ['A', 'A 2', 'A 3']);
});

test('colors come from the B-rep faces, converted from occt linear values to sRGB', () => {
  const red = [srgbToLinear(200 / 255), srgbToLinear(30 / 255), srgbToLinear(40 / 255)];
  const one = occtResultToDoc({ success: true, root: { meshes: [0] }, meshes: [quad('Panel', [red, red])] }, 'step');
  assert.equal(one.parts.length, 1, 'one color, one part');
  assert.equal(colorToHex(one.parts[0].color), '#c81e28');
  // The mesh color fills faces with no color of their own.
  const meshOnly = occtResultToDoc({ success: true, root: { meshes: [0] }, meshes: [quad('Panel', [null, null], { color: red })] }, 'step');
  assert.equal(colorToHex(meshOnly.parts[0].color), '#c81e28');
  assert.equal(occtColor(null), null);
  assert.equal(occtColor([1, 'x', 0]), null);
});

test('a mesh with faces of two colors splits into one part per color, the larger keeping the name', () => {
  const blue = [0, 0, 1];
  const green = [0, 1, 0];
  const mesh = {
    name: 'Side',
    attributes: { position: { array: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 2, 0, 0] } },
    index: { array: [0, 1, 2, 0, 2, 3, 1, 4, 2] },
    brep_faces: [
      { first: 0, last: 1, color: blue },
      { first: 2, last: 2, color: green },
    ],
  };
  const doc = occtResultToDoc({ success: true, root: { meshes: [0] }, meshes: [mesh] }, 'step');
  assert.deepEqual(doc.parts.map((p) => p.name), ['Side', 'Side #00ff00']);
  assert.deepEqual(doc.parts.map((p) => p.indices.length / 3), [2, 1]);
  assert.equal(doc.parts[1].positions.length, 9, 'a split part keeps only the vertices it uses');
  assert.equal(docTriangles(doc), 3);
});

test('empty meshes are skipped with a warning, and a file with no shapes is refused', () => {
  const empty = { name: 'Sketch', attributes: { position: { array: [] } }, index: { array: [] } };
  const doc = occtResultToDoc({ success: true, root: { meshes: [0, 1] }, meshes: [empty, tri('Part')] }, 'step');
  assert.equal(doc.parts.length, 1);
  assert.match(doc.warnings.join(' '), /no surfaces/);
  assert.throws(() => occtResultToDoc({ success: true, root: { meshes: [0] }, meshes: [empty] }, 'step'), (e) => e instanceof MeshFormatError && e.code === 'empty');
});

test('IGES goes through ReadIgesFile in inches and is checked for its start record', () => {
  const start = `${'Kinetic test'.padEnd(72)}S      1`;
  const iges = enc(`${start}\n${''.padEnd(72)}G      1\n`);
  assert.ok(isIgesFile(iges));
  assert.ok(!isIgesFile(boxStepBytes()));
  let params = null;
  const fake = {
    ReadStepFile: () => assert.fail('not STEP'),
    ReadIgesFile: (_content, p) => {
      params = p;
      return { success: true, root: { meshes: [0] }, meshes: [tri('Gusset')] };
    },
  };
  const doc = parseIges(fake, iges);
  assert.equal(doc.format, 'iges');
  assert.equal(doc.units, 'in');
  assert.equal(params.linearUnit, 'inch');
  assert.equal(doc.parts[0].name, 'Gusset');
  assert.throws(() => parseIges(fake, boxStepBytes()), (e) => e instanceof MeshFormatError && e.code === 'notThisFormat');
  const failing = { ...fake, ReadIgesFile: () => ({ success: false }) };
  assert.throws(() => parseIges(failing, iges), (e) => e instanceof MeshFormatError && e.code === 'unreadable');
});
