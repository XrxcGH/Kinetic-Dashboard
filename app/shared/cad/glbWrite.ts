/**
 * The GLB writer for imported robot models (ROBOT3D-SPEC §1, item 8 C8 and S6).
 *
 * Writes a `MeshDoc` (after `prepareMeshDoc` and `simplifyDoc`) as one binary glTF file:
 *
 * - Scene `Robot` (or `sceneName`) with one group node, `Static parts`, holding the parts that never move: one node per
 *   color (parts of one color joined, `meshDoc.ts` `mergeByColor`, named `Color #rrggbb`; a color used by one part keeps
 *   that part's name), plus every `NOSIMPLIFY` part as its own node under its own name, so the marker survives a read
 *   back and AdvantageScope's convention still holds.
 * - Every component part (`components`: the parts that move, for articulation) as its own node at the scene's top level,
 *   under its own name.
 * - Every component of `componentGroups` (item 8 S24, K12-04) as ONE node at the scene's top level, named after the
 *   component, with its parts joined: one mesh whose parts keep their colors as vertex colors (`COLOR_0`, linear, on a
 *   white material), or with `componentColors: 'perColor'` one primitive per color with that color's material (the
 *   AdvantageScope export, S25). The node's extras carry `kineticComponent` (the name) and `parts`, so the 3D view finds
 *   it whatever the loader does to node names. A part in two components belongs to the first.
 * - One material per color: base color converted from the document's sRGB to glTF's linear values, not metallic,
 *   roughness 0.8 (`fieldcad/tool/glb.mjs`), double-sided so a model with a few flipped triangles shows no holes.
 * - Positions scaled to meters (glTF's unit) from `MeshDoc.units` unless `scale` is given. Normals are written for every
 *   node when any part carries them (or `normals: true`); a node without its own (a joined color, since `mergeByColor`
 *   drops them) gets computed ones, so the model never shades half smooth and half flat.
 * - `compress` (default true, C8): positions quantized (`KHR_mesh_quantization`) and buffers packed with
 *   `EXT_meshopt_compression`; three's `GLTFLoader` with `MeshoptDecoder` reads it. The AdvantageScope export (S25) passes
 *   `compress: false` for a plain GLB.
 *
 * Returns the bytes, their size, and whether the size is above the 5 MB warning (`GLB_WARN_BYTES`). The robot code
 * never reads the GLB; the app shows the size and warns above 5 MB because the file ships inside the robot's app.
 *
 * Pure and runtime-neutral: `WebIO` only (glTF Transform's `NodeIO` pulls in `node:fs`), meshoptimizer's encoder carries
 * its WebAssembly inside its JavaScript, so the same module runs in Node, an Electron utility process, and a browser.
 */
import { Document, Logger, WebIO } from '@gltf-transform/core';
import type { Material, Node } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { quantize } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import type { LengthUnits } from '../robot3d.ts';
import { colorKey, colorSrgbToLinear, colorToHex, computeNormals, mergeByColor, partTriangles } from './meshDoc.ts';
import type { Color3, MeshDoc, MeshPart } from './meshDoc.ts';

/** The GLB size above which the app warns (C8): 5 MB. */
export const GLB_WARN_BYTES = 5 * 1024 * 1024;
/** The name of the group node that holds the parts that never move. */
export const STATIC_GROUP = 'Static parts';
/** The default scene name. */
export const DEFAULT_SCENE = 'Robot';

const METERS_PER: Record<LengthUnits, number> = { m: 1, mm: 0.001, in: 0.0254 };

/** The factor from a document's units to meters (1 when the units are not known yet). */
export function metersPerUnit(units: LengthUnits | null): number {
  return units ? METERS_PER[units] : 1;
}

/** One articulated component for `GlbWriteOptions.componentGroups`: its name and its parts (`MeshPart.name`). */
export interface GlbComponentGroup {
  name: string;
  parts: readonly string[];
}

export interface GlbWriteOptions {
  /** Part names that move (articulated components): each becomes its own top-level node. */
  components?: Iterable<string>;
  /** Components written as one node each, their parts joined (see the file comment). */
  componentGroups?: readonly GlbComponentGroup[];
  /** How a component group keeps its parts' colors: vertex colors (default) or one primitive per color. */
  componentColors?: 'vertex' | 'perColor';
  /** Quantize and meshopt-compress (C8). Default true. */
  compress?: boolean;
  /** Factor applied to every position. Default `metersPerUnit(doc.units)`. */
  scale?: number;
  /** Write vertex normals for every node (computed where a part has none); false never writes them. Default: when any part has them. */
  normals?: boolean;
  /** Default `DEFAULT_SCENE`. */
  sceneName?: string;
}

export type GlbNodeKind = 'static' | 'component';

export interface GlbNodeInfo {
  /** The node's name in the file (the part name a reader sees). */
  name: string;
  kind: GlbNodeKind;
  /** sRGB, from 0 to 1. */
  color: Color3;
  triangles: number;
  noSimplify: boolean;
  /** The document parts this node holds (more than one for a joined color). */
  sources: string[];
}

export interface GlbWriteResult {
  bytes: Uint8Array;
  /** `bytes.byteLength`. */
  size: number;
  /** True above `GLB_WARN_BYTES`. */
  large: boolean;
  triangles: number;
  /** In file order: the static nodes, then the components. */
  nodes: GlbNodeInfo[];
  compressed: boolean;
}

/** Writes the model as a GLB (see the file comment). */
export async function writeGlb(doc: MeshDoc, options: GlbWriteOptions = {}): Promise<GlbWriteResult> {
  const compress = options.compress ?? true;
  const scale = options.scale ?? metersPerUnit(doc.units);
  const components = new Set(options.components ?? []);
  // Decided for the whole model before merging: mergeByColor drops normals from the parts it joins.
  const writeNormals = options.normals ?? doc.parts.some((p) => p.normals !== undefined);
  // Which group each grouped part belongs to (the first group that lists it).
  const groupOf = new Map<string, number>();
  const groups = options.componentGroups ?? [];
  groups.forEach((g, k) => {
    for (const name of g.parts) if (!groupOf.has(name)) groupOf.set(name, k);
  });

  // Static parts of one color join; NOSIMPLIFY parts and components stay whole.
  const grouped = mergeByColor(doc, { keep: [...components, ...groupOf.keys()] });
  const statics: MeshPart[] = [];
  const moving: MeshPart[] = [];
  const members: MeshPart[][] = groups.map(() => []);
  for (const p of grouped.parts) {
    const k = groupOf.get(p.name);
    if (k !== undefined) members[k].push(p);
    else (components.has(p.name) ? moving : statics).push(p);
  }

  const gltf = new Document();
  gltf.setLogger(new Logger(Logger.Verbosity.ERROR));
  const buffer = gltf.createBuffer();
  const scene = gltf.createScene(options.sceneName ?? DEFAULT_SCENE);
  gltf.getRoot().setDefaultScene(scene);
  const materials = new Map<string, Material>();

  const material = (color: Color3): Material => {
    const key = colorKey(color);
    let m = materials.get(key);
    if (!m) {
      const [r, g, b] = colorSrgbToLinear(color);
      m = gltf
        .createMaterial(`Color ${colorToHex(color)}`)
        .setBaseColorFactor([r, g, b, 1])
        .setMetallicFactor(0)
        .setRoughnessFactor(0.8)
        .setDoubleSided(true);
      materials.set(key, m);
    }
    return m;
  };

  const nodeFor = (part: MeshPart): Node => {
    const positions = scaled(part.positions, scale);
    const prim = gltf
      .createPrimitive()
      .setMaterial(material(part.color))
      .setAttribute('POSITION', gltf.createAccessor().setType('VEC3').setArray(positions).setBuffer(buffer))
      .setIndices(gltf.createAccessor().setType('SCALAR').setArray(part.indices).setBuffer(buffer));
    // Uniform scaling leaves unit normals as they are, so the document's (or computed) normals fit the scaled positions.
    const normals = writeNormals ? (part.normals ?? computeNormals(positions, part.indices)) : null;
    if (normals) prim.setAttribute('NORMAL', gltf.createAccessor().setType('VEC3').setArray(normals).setBuffer(buffer));
    return gltf.createNode(part.name).setMesh(gltf.createMesh(part.name).addPrimitive(prim));
  };

  const nodes: GlbNodeInfo[] = [];
  const info = (p: MeshPart, kind: GlbNodeKind): GlbNodeInfo => ({
    name: p.name,
    kind,
    color: [p.color[0], p.color[1], p.color[2]],
    triangles: partTriangles(p),
    noSimplify: p.noSimplify,
    sources: p.sources ? [...p.sources] : [p.name],
  });
  if (statics.length) {
    const group = gltf.createNode(STATIC_GROUP);
    scene.addChild(group);
    for (const p of statics) {
      group.addChild(nodeFor(p));
      nodes.push(info(p, 'static'));
    }
  }
  for (const p of moving) {
    scene.addChild(nodeFor(p));
    nodes.push(info(p, 'component'));
  }
  const perColor = options.componentColors === 'perColor';
  let white: Material | null = null;
  const vertexMaterial = (): Material => {
    white ??= gltf.createMaterial('Vertex colors').setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0).setRoughnessFactor(0.8).setDoubleSided(true);
    return white;
  };
  const primitiveFor = (list: readonly MeshPart[], colors: boolean) => {
    const g = joinGeometry(list, scale, writeNormals, colors);
    const prim = gltf
      .createPrimitive()
      .setMaterial(colors ? vertexMaterial() : material(list[0].color))
      .setAttribute('POSITION', gltf.createAccessor().setType('VEC3').setArray(g.positions).setBuffer(buffer))
      .setIndices(gltf.createAccessor().setType('SCALAR').setArray(g.indices).setBuffer(buffer));
    if (g.normals) prim.setAttribute('NORMAL', gltf.createAccessor().setType('VEC3').setArray(g.normals).setBuffer(buffer));
    if (g.colors) prim.setAttribute('COLOR_0', gltf.createAccessor().setType('VEC3').setArray(g.colors).setBuffer(buffer));
    return prim;
  };
  groups.forEach((g, k) => {
    const list = members[k];
    if (!list.length) return;
    const mesh = gltf.createMesh(g.name);
    if (perColor) {
      const byColor = new Map<string, MeshPart[]>();
      for (const p of list) {
        const key = colorKey(p.color);
        const same = byColor.get(key);
        if (same) same.push(p);
        else byColor.set(key, [p]);
      }
      for (const same of byColor.values()) mesh.addPrimitive(primitiveFor(same, false));
    } else mesh.addPrimitive(primitiveFor(list, true));
    const sources = list.flatMap((p) => p.sources ?? [p.name]);
    scene.addChild(gltf.createNode(g.name).setMesh(mesh).setExtras({ kineticComponent: g.name, parts: sources }));
    let triangles = 0;
    for (const p of list) triangles += partTriangles(p);
    nodes.push({
      name: g.name,
      kind: 'component',
      color: [list[0].color[0], list[0].color[1], list[0].color[2]],
      triangles,
      noSimplify: list.some((p) => p.noSimplify),
      sources,
    });
  });

  const io = new WebIO().setLogger(new Logger(Logger.Verbosity.ERROR));
  if (compress) {
    await MeshoptEncoder.ready;
    gltf
      .createExtension(EXTMeshoptCompression)
      .setRequired(true)
      .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
    await gltf.transform(quantize());
    io.registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  }
  const bytes = await io.writeBinary(gltf);
  let triangles = 0;
  for (const n of nodes) triangles += n.triangles;
  return { bytes, size: bytes.byteLength, large: bytes.byteLength > GLB_WARN_BYTES, triangles, nodes, compressed: compress };
}

/**
 * Several parts as one geometry: positions scaled, indices moved past the parts before, normals (each part's own, or
 * computed) when `normals`, and each vertex's part color in linear values when `colors`.
 */
function joinGeometry(list: readonly MeshPart[], scale: number, normals: boolean, colors: boolean): { positions: Float32Array; indices: Uint32Array; normals: Float32Array | null; colors: Float32Array | null } {
  let nv = 0;
  let ni = 0;
  for (const p of list) {
    nv += p.positions.length;
    ni += p.indices.length;
  }
  const positions = new Float32Array(nv);
  const indices = new Uint32Array(ni);
  const outNormals = normals ? new Float32Array(nv) : null;
  const outColors = colors ? new Float32Array(nv) : null;
  let vo = 0;
  let io = 0;
  for (const p of list) {
    const pos = scaled(p.positions, scale);
    positions.set(pos, vo);
    const base = vo / 3;
    for (let k = 0; k < p.indices.length; k++) indices[io + k] = p.indices[k] + base;
    if (outNormals) outNormals.set(p.normals ?? computeNormals(pos, p.indices), vo);
    if (outColors) {
      const [r, g, b] = colorSrgbToLinear(p.color);
      for (let k = vo; k < vo + p.positions.length; k += 3) {
        outColors[k] = r;
        outColors[k + 1] = g;
        outColors[k + 2] = b;
      }
    }
    vo += p.positions.length;
    io += p.indices.length;
  }
  return { positions, indices, normals: outNormals, colors: outColors };
}

function scaled(positions: Float32Array, scale: number): Float32Array {
  // Always a copy: glTF Transform keeps the array, and the document's parts must not change.
  const out = new Float32Array(positions.length);
  if (scale === 1) out.set(positions);
  else for (let i = 0; i < positions.length; i++) out[i] = positions[i] * scale;
  return out;
}
