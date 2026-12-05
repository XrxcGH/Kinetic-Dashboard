/**
 * Wavefront OBJ reader with MTL colors (ROBOT3D-SPEC §1, item 8 S5).
 *
 * One part per object or group (`o`, `g`) and material (`usemtl`); a group name wins over its object's name. Faces with
 * more than three corners are split into a fan; negative (relative) indices work. Texture coordinates, normals, lines,
 * and points are ignored. Colors come from each material's `Kd` in the `.mtl` files the OBJ names (`mtllib`), passed in
 * `resources` by file name; a missing file or material leaves the part gray and adds a warning.
 *
 * OBJ has no units and no up axis (`units` and `upAxis` are null).
 */
import { DEFAULT_COLOR, decodeText, findResource, makeDoc, makePart, MeshFormatError } from '../meshDoc.ts';
import type { BinaryInput, Color3, MeshDoc, MeshPart, ResourceMap } from '../meshDoc.ts';

export interface ObjOptions {
  /** The `.mtl` files (and any others), by the file name the OBJ uses. */
  resources?: ResourceMap;
  /** Part name when the file names no object or group. Default `Model`. */
  name?: string;
}

/** Errors, each followed by the line number and a period. */
const BAD_NUMBER = 'This OBJ file has a vertex that is not a number on line';
const BAD_INDEX = 'This OBJ file uses a vertex that does not exist on line';

/** Warnings, each followed by the file or material names and a period. */
const MISSING_MTL = 'A material file was not found, so its parts are gray:';
const NO_COLOR = 'These materials have no color in the material files, so they are gray:';

/** The material library file names an OBJ asks for, so a picker can ask for them. */
export function objMaterialLibraries(data: BinaryInput | string): string[] {
  const out: string[] = [];
  const re = /^[ \t]*mtllib[ \t]+([^\r\n]+)/gm;
  const text = decodeText(data);
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const name = m[1].trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/** Material name to sRGB `Kd` color, from MTL text (`Kd r` alone is a gray). A material without `Kd` is left out. */
export function parseMtl(data: BinaryInput | string): Map<string, Color3> {
  const colors = new Map<string, Color3>();
  let current: string | null = null;
  for (const raw of decodeText(data).split(/\r?\n/)) {
    const line = raw.trim();
    if (/^newmtl\s/.test(line)) {
      current = line.slice(6).trim();
    } else if (current !== null && /^Kd\s/.test(line)) {
      // Green and blue default to red (MTL spec); `Kd spectral` and `Kd xyz` read as not a number and are skipped.
      const v = line.slice(2).trim().split(/\s+/).slice(0, 3).map(Number);
      const [r, g = r, b = r] = v;
      if (v.every(Number.isFinite)) colors.set(current, [clamp(r), clamp(g), clamp(b)]);
    }
  }
  return colors;
}

function clamp(v: number): number {
  return Math.min(1, Math.max(0, v));
}

interface Bucket {
  name: string;
  material: string;
  /** Triangle corners as global (file-wide) vertex indices. */
  corners: number[];
}

/** Reads an OBJ file. Throws a `MeshFormatError` with a sentence for the import dialog. */
export function parseObj(data: BinaryInput | string, options: ObjOptions = {}): MeshDoc {
  const text = decodeText(data);
  const fallbackName = options.name?.trim() || 'Model';
  const warnings: string[] = [];
  const positions: number[] = [];
  const buckets = new Map<string, Bucket>();
  const libraries: string[] = [];
  let objectName = '';
  let groupName = '';
  let material = '';
  let bucket: Bucket | null = null;

  const current = (): Bucket => {
    if (bucket) return bucket;
    const name = groupName || objectName || fallbackName;
    const key = `${name}\u0000${material}`;
    let b = buckets.get(key);
    if (!b) {
      b = { name, material, corners: [] };
      buckets.set(key, b);
    }
    bucket = b;
    return b;
  };

  const lines = text.split(/\r?\n/);
  for (let ln = 0; ln < lines.length; ln++) {
    const line = lines[ln].trim();
    if (!line || line[0] === '#') continue;
    const space = line.search(/\s/);
    const cmd = space < 0 ? line : line.slice(0, space);
    const rest = space < 0 ? '' : line.slice(space + 1).trim();
    if (cmd === 'v') {
      const v = rest.split(/\s+/);
      const x = Number(v[0]), y = Number(v[1]), z = Number(v[2]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw new MeshFormatError(`${BAD_NUMBER} ${ln + 1}.`, 'badNumber');
      }
      positions.push(x, y, z);
    } else if (cmd === 'f') {
      const count = positions.length / 3;
      const ids: number[] = [];
      for (const token of rest.split(/\s+/)) {
        const raw = parseInt(token, 10);
        const id = raw < 0 ? count + raw : raw - 1;
        if (!Number.isInteger(raw) || raw === 0 || id < 0 || id >= count) {
          throw new MeshFormatError(`${BAD_INDEX} ${ln + 1}.`, 'badIndex');
        }
        ids.push(id);
      }
      const b = current();
      for (let k = 1; k + 1 < ids.length; k++) b.corners.push(ids[0], ids[k], ids[k + 1]);
    } else if (cmd === 'o') {
      objectName = rest;
      groupName = '';
      bucket = null;
    } else if (cmd === 'g') {
      groupName = rest;
      bucket = null;
    } else if (cmd === 'usemtl') {
      material = rest;
      bucket = null;
    } else if (cmd === 'mtllib' && rest && !libraries.includes(rest)) {
      libraries.push(rest);
    }
  }

  // Colors from every material library the file names (a name with spaces may be one file or several).
  const colors = new Map<string, Color3>();
  for (const lib of libraries) {
    const names = findResource(options.resources, lib) !== undefined ? [lib] : lib.split(/\s+/);
    for (const name of names) {
      const file = findResource(options.resources, name);
      if (file === undefined) warnings.push(`${MISSING_MTL} ${name}.`);
      else for (const [k, v] of parseMtl(file)) colors.set(k, v);
    }
  }

  // Part names: an object with several materials gets the material in parentheses.
  const materialsPerName = new Map<string, number>();
  for (const b of buckets.values()) if (b.corners.length) materialsPerName.set(b.name, (materialsPerName.get(b.name) ?? 0) + 1);

  // A missing library already explains its gray parts, so materials are listed only when every library was found.
  const libraryMissing = warnings.length > 0;
  const missing = new Set<string>();
  const parts: MeshPart[] = [];
  for (const b of buckets.values()) {
    if (!b.corners.length) continue;
    // Compact the part's vertices, in first-use order.
    const local = new Map<number, number>();
    const indices = new Uint32Array(b.corners.length);
    const pos: number[] = [];
    for (let i = 0; i < b.corners.length; i++) {
      const g = b.corners[i];
      let l = local.get(g);
      if (l === undefined) {
        l = local.size;
        local.set(g, l);
        pos.push(positions[g * 3], positions[g * 3 + 1], positions[g * 3 + 2]);
      }
      indices[i] = l;
    }
    let color = DEFAULT_COLOR;
    if (b.material) {
      const c = colors.get(b.material);
      if (c) color = c;
      else if (libraries.length && !libraryMissing) missing.add(b.material);
    }
    const name = (materialsPerName.get(b.name) ?? 0) > 1 && b.material ? `${b.name} (${b.material})` : b.name;
    parts.push(makePart(name, Float32Array.from(pos), indices, { color }));
  }
  if (missing.size) warnings.push(`${NO_COLOR} ${[...missing].join(', ')}.`);
  return makeDoc('obj', parts, { warnings });
}
