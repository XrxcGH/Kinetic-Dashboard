// Kinetic-made mesh fixtures for the CAD format tests (item 8 S5; app/tests/robot3d/meshFormats.test.mjs). Everything is
// generated in memory from a tessellated cylinder, so no CAD file (and never the official field CAD) is checked in:
// ASCII STL, binary STL (with either face color convention), OBJ + MTL, GLB and glTF + .bin (plain, or meshopt
// compressed and quantized like Kinetic's own GLB, item 8 C8), and 3MF (a zip written here, deflate or stored).
//
// Run directly to write the files to a folder for a manual look: node tests/fixtures/cad/makeMeshes.mjs <outDir>
import zlib from 'node:zlib';
import { Document, Logger, WebIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { quantize } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

// ------------------------------------------------------------------------------------------------ geometry

/**
 * A closed cylinder around +Z: base at z0, top at z0 + height, `segments` sides (a multiple of 4 puts vertices on the
 * axes, so the bounding box is exactly ±radius). Indexed, outward-facing triangles.
 * Vertices: 2 * segments + 2 (two rings and two cap centers). Triangles: 4 * segments.
 */
export function cylinder({ radius = 2, height = 4, segments = 24, center = [0, 0], z0 = 0 } = {}) {
  const [cx, cy] = center;
  const pos = [];
  for (const z of [z0, z0 + height]) {
    for (let i = 0; i < segments; i++) {
      const a = (2 * Math.PI * i) / segments;
      // Snap the quarter turns so the box is exact.
      const c = i % (segments / 4) === 0 ? Math.round(Math.cos(a)) : Math.cos(a);
      const s = i % (segments / 4) === 0 ? Math.round(Math.sin(a)) : Math.sin(a);
      pos.push(cx + radius * c, cy + radius * s, z);
    }
  }
  const bottom = 2 * segments, top = bottom + 1;
  pos.push(cx, cy, z0, cx, cy, z0 + height);
  const idx = [];
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    const b0 = i, b1 = j, t0 = segments + i, t1 = segments + j;
    idx.push(b0, b1, t1, b0, t1, t0); // side, counter-clockwise seen from outside
    idx.push(bottom, b1, b0); // bottom cap faces -Z
    idx.push(top, t0, t1); // top cap faces +Z
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

/** Every triangle with its own three vertices (how STL stores a mesh). */
export function soup(mesh) {
  const out = new Float32Array(mesh.indices.length * 3);
  for (let i = 0; i < mesh.indices.length; i++) {
    const v = mesh.indices[i] * 3;
    out[i * 3] = mesh.positions[v];
    out[i * 3 + 1] = mesh.positions[v + 1];
    out[i * 3 + 2] = mesh.positions[v + 2];
  }
  return out;
}

function faceNormal(p, o) {
  const ux = p[o + 3] - p[o], uy = p[o + 4] - p[o + 1], uz = p[o + 5] - p[o + 2];
  const vx = p[o + 6] - p[o], vy = p[o + 7] - p[o + 1], vz = p[o + 8] - p[o + 2];
  const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const len = Math.hypot(...n) || 1;
  return n.map((v) => v / len);
}

// ------------------------------------------------------------------------------------------------ STL

/** ASCII STL with one `solid` per entry: [{ name, mesh }]. */
export function asciiStl(solids) {
  const lines = [];
  for (const { name, mesh } of solids) {
    const p = soup(mesh);
    lines.push(`solid ${name}`);
    for (let o = 0; o < p.length; o += 9) {
      const n = faceNormal(p, o);
      lines.push(`  facet normal ${n.map((v) => v.toExponential(6)).join(' ')}`, '    outer loop');
      for (let k = 0; k < 9; k += 3) lines.push(`      vertex ${p[o + k].toExponential(6)} ${p[o + k + 1].toExponential(6)} ${p[o + k + 2].toExponential(6)}`);
      lines.push('    endloop', '  endfacet');
    }
    lines.push(`endsolid ${name}`);
  }
  return new TextEncoder().encode(lines.join('\n') + '\n');
}

/**
 * Binary STL. `header` (up to 80 characters; default one that starts with "solid", which some CAD programs write) and
 * `attr(faceIndex)` for the 16-bit attribute word of each face (colors).
 */
export function binaryStl(mesh, { header = 'solid Kinetic test cylinder', attr = () => 0, headerBytes = null } = {}) {
  const p = soup(mesh);
  const faces = p.length / 9;
  const buf = new ArrayBuffer(84 + faces * 50);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  if (headerBytes) bytes.set(headerBytes.subarray(0, 80), 0);
  else bytes.set(new TextEncoder().encode(header).subarray(0, 80), 0);
  view.setUint32(80, faces, true);
  for (let f = 0; f < faces; f++) {
    const o = 84 + f * 50;
    const n = faceNormal(p, f * 9);
    for (let k = 0; k < 3; k++) view.setFloat32(o + k * 4, n[k], true);
    for (let k = 0; k < 9; k++) view.setFloat32(o + 12 + k * 4, p[f * 9 + k], true);
    view.setUint16(o + 48, attr(f), true);
  }
  return bytes;
}

/** VisCAM and SolidView face color: bit 15 set, red in bits 10 to 14, green 5 to 9, blue 0 to 4 (each 0 to 31). */
export const solidViewColor = (r, g, b) => 0x8000 | (r << 10) | (g << 5) | b;
/** Materialise Magics face color: bit 15 clear, red in bits 0 to 4, green 5 to 9, blue 10 to 14. */
export const magicsColor = (r, g, b) => r | (g << 5) | (b << 10);
/** A Magics header: `COLOR=` and the default color's red, green, blue, and alpha bytes. */
export function magicsHeader([r, g, b]) {
  const h = new Uint8Array(80);
  h.set(new TextEncoder().encode('Kinetic COLOR='), 0);
  h.set([r, g, b, 255], 14);
  return h;
}

// ------------------------------------------------------------------------------------------------ OBJ and MTL

/**
 * OBJ text: [{ object, group?, material?, mesh, quads?, negative? }]. `quads` writes each side's two triangles as one
 * quad face; `negative` writes relative (negative) indices.
 */
export function objFile(parts, { mtllib = 'model.mtl' } = {}) {
  const lines = ['# Kinetic test model', `mtllib ${mtllib}`];
  let base = 0;
  for (const part of parts) {
    const { mesh } = part;
    lines.push(`o ${part.object}`);
    if (part.group) lines.push(`g ${part.group}`);
    if (part.material) lines.push(`usemtl ${part.material}`);
    const n = mesh.positions.length / 3;
    for (let i = 0; i < n; i++) lines.push(`v ${mesh.positions[i * 3]} ${mesh.positions[i * 3 + 1]} ${mesh.positions[i * 3 + 2]}`);
    lines.push('vn 0 0 1');
    const ref = (v) => (part.negative ? String(v - n) : String(base + v + 1));
    const idx = mesh.indices;
    // The cylinder writes six indices per segment for the side (two triangles sharing an edge), then two caps.
    for (let t = 0; t < idx.length; t += 12) {
      const side = [idx[t], idx[t + 1], idx[t + 2], idx[t + 3], idx[t + 4], idx[t + 5]];
      if (part.quads) lines.push(`f ${ref(side[0])}//1 ${ref(side[1])}//1 ${ref(side[2])}//1 ${ref(side[5])}//1`);
      else lines.push(`f ${ref(side[0])} ${ref(side[1])} ${ref(side[2])}`, `f ${ref(side[3])} ${ref(side[4])} ${ref(side[5])}`);
      lines.push(`f ${ref(idx[t + 6])} ${ref(idx[t + 7])} ${ref(idx[t + 8])}`, `f ${ref(idx[t + 9])}/1 ${ref(idx[t + 10])}/1 ${ref(idx[t + 11])}/1`);
    }
    base += n;
  }
  return new TextEncoder().encode(lines.join('\r\n') + '\r\n');
}

/** MTL text from { materialName: [r, g, b] }. */
export function mtlFile(materials) {
  const lines = ['# Kinetic test materials'];
  for (const [name, [r, g, b]] of Object.entries(materials)) lines.push(`newmtl ${name}`, 'Ka 0 0 0', `Kd ${r} ${g} ${b}`, 'Ks 0.5 0.5 0.5', 'd 1');
  return new TextEncoder().encode(lines.join('\n') + '\n');
}

// ------------------------------------------------------------------------------------------------ glTF

const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

/**
 * A glTF document: nodes [{ name, mesh, color (sRGB 0..1), translation?, scale?, children? }] under one scene. Positions
 * are written as given (meters by glTF's rule).
 */
function gltfDocument(nodes) {
  const doc = new Document().setLogger(new Logger(Logger.Verbosity.WARN));
  const buffer = doc.createBuffer();
  const scene = doc.createScene('Kinetic test scene');
  const build = (spec) => {
    const node = doc.createNode(spec.name);
    if (spec.mesh) {
      const mat = doc.createMaterial(spec.material ?? `${spec.name} material`).setBaseColorFactor([...spec.color.map(toLinear), 1]);
      const prim = doc
        .createPrimitive()
        .setMaterial(mat)
        .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(spec.mesh.positions.slice()).setBuffer(buffer))
        .setIndices(doc.createAccessor().setType('SCALAR').setArray(spec.mesh.indices.slice()).setBuffer(buffer));
      node.setMesh(doc.createMesh(spec.meshName ?? `${spec.name} mesh`).addPrimitive(prim));
    }
    if (spec.translation) node.setTranslation(spec.translation);
    if (spec.scale) node.setScale(spec.scale);
    for (const child of spec.children ?? []) node.addChild(build(child));
    return node;
  };
  for (const spec of nodes) scene.addChild(build(spec));
  doc.getRoot().setDefaultScene(scene);
  return doc;
}

/** GLB bytes. `compress` quantizes and writes EXT_meshopt_compression (Kinetic's own GLB, item 8 C8). */
export async function glb(nodes, { compress = false } = {}) {
  const doc = gltfDocument(nodes);
  const io = new WebIO();
  if (compress) {
    await MeshoptEncoder.ready;
    doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
    await doc.transform(quantize());
    io.registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  }
  return io.writeBinary(doc);
}

/** A `.gltf` JSON file and its resources ({ 'model.bin': bytes }). */
export async function gltfSeparate(nodes, { binName = 'model.bin' } = {}) {
  const doc = gltfDocument(nodes);
  doc.getRoot().listBuffers()[0].setURI(binName);
  const { json, resources } = await new WebIO().writeJSON(doc);
  return { gltf: new TextEncoder().encode(JSON.stringify(json)), resources };
}

// ------------------------------------------------------------------------------------------------ 3MF

/** A zip archive from { name: bytes or text }. `deflate` compresses every entry (else stored). */
export function zip(files, { deflate = true } = {}) {
  const enc = new TextEncoder();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const packed = deflate ? new Uint8Array(zlib.deflateRawSync(data)) : data;
    const nameBytes = enc.encode(name);
    const crc = zlib.crc32(data) >>> 0;
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x800, true);
    lv.setUint16(8, deflate ? 8 : 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, packed.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x800, true);
    cv.setUint16(10, deflate ? 8 : 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, packed.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local, packed);
    centrals.push(central);
    offset += local.length + packed.length;
  }
  const cdSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const all = [...locals, ...centrals, end];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of all) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`;

function meshXml(mesh) {
  const v = [];
  for (let i = 0; i < mesh.positions.length; i += 3) v.push(`<vertex x="${mesh.positions[i]}" y="${mesh.positions[i + 1]}" z="${mesh.positions[i + 2]}" />`);
  const t = [];
  for (let i = 0; i < mesh.indices.length; i += 3) t.push(`<triangle v1="${mesh.indices[i]}" v2="${mesh.indices[i + 1]}" v3="${mesh.indices[i + 2]}" />`);
  return `<mesh><vertices>${v.join('')}</vertices><triangles>${t.join('')}</triangles></mesh>`;
}

/**
 * A 3MF file: one mesh object (the cylinder, `name`, base material `color` as #rrggbb), one assembly object that uses it
 * through a component moved by `componentOffset`, and a build item that places the assembly at `itemOffset`. `unit` is
 * the model unit attribute.
 */
export function threeMf(mesh, { name = 'Cylinder', color = '#3366CC', unit = 'millimeter', componentOffset = [0, 0, 0], itemOffset = [0, 0, 0], deflate = true } = {}) {
  const t = (o) => `1 0 0 0 1 0 0 0 1 ${o[0]} ${o[1]} ${o[2]}`;
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="${unit}" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <!-- Kinetic test model <object id="99"/> inside a comment is ignored -->
  <resources>
    <basematerials id="1"><base name="Blue" displaycolor="${color}FF" /></basematerials>
    <object id="2" type="model" name="${name}" pid="1" pindex="0">${meshXml(mesh)}</object>
    <object id="3" type="model" name="Assembly"><components><component objectid="2" transform="${t(componentOffset)}" /></components></object>
  </resources>
  <build><item objectid="3" transform="${t(itemOffset)}" /></build>
</model>`;
  return zip({ '[Content_Types].xml': CONTENT_TYPES, '_rels/.rels': RELS, '3D/3dmodel.model': model }, { deflate });
}

// ------------------------------------------------------------------------------------------------ CLI

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const out = process.argv[2];
  if (!out) {
    console.error('Usage: node tests/fixtures/cad/makeMeshes.mjs <outDir>');
    process.exit(2);
  }
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.mkdirSync(out, { recursive: true });
  const cyl = cylinder();
  const write = (name, bytes) => fs.writeFileSync(path.join(out, name), bytes);
  write('cylinder-ascii.stl', asciiStl([{ name: 'Cylinder', mesh: cyl }]));
  write('cylinder-binary.stl', binaryStl(cyl));
  write('cylinder.obj', objFile([{ object: 'Cylinder', material: 'Blue', mesh: cyl }]));
  write('model.mtl', mtlFile({ Blue: [0.2, 0.4, 0.8] }));
  write('cylinder.glb', await glb([{ name: 'Cylinder', mesh: cyl, color: [0.2, 0.4, 0.8] }]));
  write('cylinder.3mf', threeMf(cyl));
  console.log(`Wrote the cylinder fixtures to ${out}`);
}
