// The 3D field's meshes and lights (ROBOT3D-SPEC §3; item 8 plan S10, C6, C15). Built from `fieldModel.ts`'s primitive
// list (Kinetic's own field data), never from the official field CAD (§3c): tiles with their seams, the perimeter (rails
// and polycarbonate), the HIVE, its cells, the sticker plates, the AprilTags, the floor tape, and the flower pipes.
//
// - Geometry is built in the scene's own frame (inches, z up) inside `field`, a group whose matrix is
//   `sceneFrame.frameToWorldMatrix`, so a 'pedro' or an 'ftc' scene lands on the same physical field in the world.
// - Colors and lights read the app theme (lib/theme.ts tokens; the alliance colors are the --route-red and --route-blue
//   tokens of field/routeDraw.ts, which reach 3:1 on the field surfaces in both themes). `setColors(fieldColors())`
//   recolors in place on a theme change (`watchFieldColors`); nothing is rebuilt.
// - AprilTags are a square with a black border and the id number (C15), not a detectable pattern, kept upright.
// - HIVE cells are see-through volumes with solid alliance-colored edges: the data give each cell's axis-aligned bounds
//   (the real cell is tilted 30 degrees), and the sticker plates and tags sit inside those bounds, so they show through.
// - Alliance is never color alone: every mesh carries its primitive id, part, and alliance in `userData` for labels.
//
// Not pure (three.js, the document for theme tokens and tag textures); `fieldModel.ts` and `sceneFrame.ts` are the pure
// halves and carry the tests.
import {
  AmbientLight, BoxGeometry, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DirectionalLight, DoubleSide,
  EdgesGeometry, ExtrudeGeometry, Float32BufferAttribute, Group, HemisphereLight, LineBasicMaterial, LineSegments, Matrix4, Mesh,
  MeshStandardMaterial, PlaneGeometry, Quaternion, Shape, SRGBColorSpace, Vector2, Vector3, type Object3D,
} from 'three';
import { over, parseHex, toHex } from '../../../shared/colorMath.ts';
import { cssVar, seriesColors, useTheme, type ThemeName } from '../../lib/theme';
import { paletteFrom, type TokenReader } from '../../lib/canvas';
import { routeColors } from '../routeDraw';
import type { FieldFrame } from '../routePlan';
import {
  fieldScene3d, type Alliance3d, type Box3d, type Cylinder3d, type Field3dMaterial, type Field3dOptions, type Field3dPart,
  type Field3dPrimitive, type Field3dScene, type Plate3d, type Prism3d, type Tag3d,
} from './fieldModel';
import { frameToWorldMatrix } from './sceneFrame';
import { activeFieldComponents, addFieldComponentsDriver, foundKey, frameToPedroMatrix } from './fieldComponents';
import { disposeObject, type RenderProfile, type ShadowQuality } from './renderer';

// ---------------------------------------------------------------------------------------------------------------
// Theme colors
// ---------------------------------------------------------------------------------------------------------------

export interface FieldColors {
  theme: ThemeName;
  /** Scene background (--field-bg), for `FieldRenderer.setBackground`. */
  background: string;
  /** Tile top (--field-tile) and tile seams (--field-line). */
  tile: string;
  tileLine: string;
  /** Perimeter rails (--muted) and the polycarbonate panels (--border-strong, see-through). */
  aluminum: string;
  polycarbonate: string;
  polycarbonateOpacity: number;
  /** HIVE cells are drawn as see-through volumes (their data are axis-aligned bounds of tilted cells) with solid edges. */
  cellOpacity: number;
  /** HIVE bars (--text-2) and the flower pipes (the apricot series color). */
  structure: string;
  pipe: string;
  /** Alliance colors (--route-red, --route-blue) and tape with no alliance (--text). */
  red: string;
  blue: string;
  neutral: string;
  /** Lights: white sky light, the hemisphere ground color (--border-strong), and the three intensities. */
  sky: string;
  ground: string;
  ambientIntensity: number;
  hemiIntensity: number;
  keyIntensity: number;
}

/**
 * A token color three.js can take: it ignores the alpha of an rgba() color (and warns), so a translucent rule (the dark
 * --border-strong, Stone at 60%) is laid over `base` first.  Any other color is returned as it is.
 */
function opaqueOver(color: string, base: string): string {
  const m = /^rgba\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)[\s,/]+([\d.]+)\s*\)$/i.exec(color.trim());
  const b = parseHex(base);
  return m && b ? toHex(over([+m[1], +m[2], +m[3]], +m[4], b)) : color;
}

/** The field colors from any token source (`cssVar` on screen) in `theme`. */
export function fieldColorsFrom(read: TokenReader, theme: ThemeName): FieldColors {
  const series = seriesColors(theme);
  const P = paletteFrom(read, series);
  const RC = routeColors(P, read, theme);
  const dark = theme === 'dark';
  return {
    theme,
    background: P.fieldBg,
    tile: P.fieldTile,
    tileLine: P.fieldLine,
    aluminum: P.muted,
    polycarbonate: opaqueOver(P.borderStrong, P.fieldBg),
    polycarbonateOpacity: dark ? 0.22 : 0.3,
    cellOpacity: dark ? 0.3 : 0.36,
    structure: P.text2,
    pipe: series[6 % series.length] ?? P.warn,
    red: RC.red,
    blue: RC.blue,
    neutral: P.text,
    // Diffuse light is albedo / pi times the irradiance, so the three intensities on a lit top face add up to about pi
    // (the color reads as itself); faces away from the key light fall to about half, which shows the shapes.
    sky: '#ffffff',
    ground: opaqueOver(P.borderStrong, P.fieldBg), // --border-strong: the light bounced up from the floor onto faces that point down
    ambientIntensity: 0.4,
    hemiIntensity: dark ? 1.2 : 1.3,
    keyIntensity: dark ? 2.0 : 2.1,
  };
}

/** The field colors of the document's current theme. Call it when building and on every theme change. */
export function fieldColors(): FieldColors {
  return fieldColorsFrom(cssVar, useTheme.getState().theme);
}

/** Calls `cb(fieldColors())` after every theme change. Returns the unsubscribe. */
export function watchFieldColors(cb: (colors: FieldColors) => void): () => void {
  return useTheme.subscribe((s, prev) => {
    if (s.theme !== prev.theme) cb(fieldColors());
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The mesh
// ---------------------------------------------------------------------------------------------------------------

/** A part of the field that can be shown or hidden (`seams` = the tile seam lines). */
export type FieldMeshPart = Field3dPart | 'seams';

export interface FieldMeshOptions {
  /** Colors to build with (default: `fieldColors()`). */
  colors?: FieldColors;
  /** Shadow quality to start with (default 'off'; `applyProfile` follows the renderer's mode). */
  shadows?: ShadowQuality;
}

export interface FieldMesh {
  /** Add this to the renderer's scene: it holds `field` and `lights`. */
  readonly root: Group;
  /** The field geometry, in the scene's frame (inches) under the frame-to-world matrix. */
  readonly field: Group;
  /** The lights, in world coordinates. */
  readonly lights: Group;
  readonly scene: Field3dScene;
  readonly colors: FieldColors;
  /** Recolors materials, seams, and lights in place (a theme change). */
  setColors(colors: FieldColors): void;
  /** Turns shadows on or off and sets the key light's shadow map size. */
  setShadows(quality: ShadowQuality, mapSize?: number): void;
  /** Follows a render profile (`FieldRenderer.onProfile(mesh.applyProfile)`). */
  applyProfile(profile: RenderProfile): void;
  setPartVisible(part: FieldMeshPart, on: boolean): void;
  /** The mesh of a primitive id (for example `cell.red1`, `tag.34`), or undefined. */
  object(id: string): Object3D | undefined;
  /** Removes the root from its parent and frees every geometry, material, and texture it made. */
  dispose(): void;
}

/** Data on every field mesh (`object.userData`). */
export interface FieldMeshUserData {
  primitiveId: string;
  part: Field3dPart;
  alliance: Alliance3d | null;
  /** Tags: the tag id and the note shown wherever the tag's pose matters. */
  tagId?: number;
  note?: string;
}

/** Height (inches) of the tape, tag, and seam overlays above the surface they sit on (with a polygon offset as well). */
const LIFT_IN = 0.03;
const UP = new Vector3(0, 0, 1);
const Y_AXIS = new Vector3(0, 1, 0);

/** The meshes and lights of a field preset in `frame` (see `fieldScene3d`). */
export function createFieldMesh(presetId: string | undefined, frame: FieldFrame = 'pedro', opts: FieldMeshOptions & Field3dOptions = {}): FieldMesh {
  return buildFieldMesh(fieldScene3d(presetId, frame, opts), opts);
}

/** The meshes and lights of a field scene from `fieldScene3d`. */
export function buildFieldMesh(scene: Field3dScene, opts: FieldMeshOptions = {}): FieldMesh {
  let colors = opts.colors ?? fieldColors();
  const root = new Group();
  root.name = 'field3d';
  const field = new Group();
  field.name = 'field3d.geometry';
  field.matrixAutoUpdate = false;
  field.matrix.fromArray(frameToWorldMatrix(scene.frame, scene.size));
  root.add(field);
  // QB-G43: the season's field components move these primitives by their ids (first child, so it runs before them)
  addFieldComponentsDriver({
    root: field,
    rootToPedro: frameToPedroMatrix(scene.frame, scene.size),
    size: scene.size,
    components: () => activeFieldComponents(scene.presetId, 'generic'),
    foundKey: foundKey(scene.presetId, 'generic'),
  });

  const partGroups = new Map<FieldMeshPart, Group>();
  const groupFor = (part: FieldMeshPart): Group => {
    let g = partGroups.get(part);
    if (!g) {
      g = new Group();
      g.name = `field3d.${part}`;
      partGroups.set(part, g);
      field.add(g);
    }
    return g;
  };

  // --- materials (shared by key, recolored in place) ---
  const materials = new Map<string, MeshStandardMaterial>();
  const materialColor = (m: Field3dMaterial, alliance: Alliance3d | null): string => {
    const ally = alliance === 'red' ? colors.red : alliance === 'blue' ? colors.blue : null;
    switch (m) {
      case 'tile':
        return colors.tile;
      case 'aluminum':
        return colors.aluminum;
      case 'polycarbonate':
        return colors.polycarbonate;
      case 'structure':
        return colors.structure;
      case 'pipe':
        return colors.pipe;
      case 'cell':
      case 'sticker':
        return ally ?? colors.structure;
      case 'tape':
        return ally ?? colors.neutral;
      case 'tag':
        return '#ffffff';
    }
  };
  const materialFor = (m: Field3dMaterial, alliance: Alliance3d | null): MeshStandardMaterial => {
    const key = `${m}|${alliance ?? ''}`;
    let mat = materials.get(key);
    if (mat) return mat;
    mat = new MeshStandardMaterial({ color: new Color(materialColor(m, alliance)), roughness: 0.85, metalness: 0 });
    if (m === 'aluminum') {
      mat.roughness = 0.55;
      mat.metalness = 0.15;
    } else if (m === 'polycarbonate') {
      mat.transparent = true;
      mat.opacity = colors.polycarbonateOpacity;
      mat.depthWrite = false;
      mat.side = DoubleSide;
      mat.roughness = 0.2;
    } else if (m === 'tape') {
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -2;
      mat.polygonOffsetUnits = -2;
    } else if (m === 'cell') {
      mat.transparent = true;
      mat.opacity = colors.cellOpacity;
      mat.depthWrite = false;
      mat.roughness = 0.7;
    }
    materials.set(key, mat);
    return mat;
  };

  // Cell edges, one material per alliance.
  const edgeMaterials = new Map<string, LineBasicMaterial>();
  const edgeColor = (alliance: Alliance3d | null) => (alliance === 'red' ? colors.red : alliance === 'blue' ? colors.blue : colors.structure);
  const edgeMaterialFor = (alliance: Alliance3d | null): LineBasicMaterial => {
    const key = alliance ?? '';
    let mat = edgeMaterials.get(key);
    if (!mat) {
      mat = new LineBasicMaterial({ color: new Color(edgeColor(alliance)) });
      edgeMaterials.set(key, mat);
    }
    return mat;
  };

  // --- primitives ---
  const byId = new Map<string, Object3D>();
  const place = (obj: Mesh, p: Field3dPrimitive, extra: Partial<FieldMeshUserData> = {}) => {
    obj.name = p.id;
    const data: FieldMeshUserData = { primitiveId: p.id, part: p.part, alliance: p.alliance, ...extra };
    obj.userData = data;
    const flat = p.part === 'tile' || p.part === 'tape' || p.part === 'tag';
    // See-through parts (polycarbonate, the cells' bounds) cast no shadow.
    obj.castShadow = !flat && p.material !== 'polycarbonate' && p.material !== 'cell';
    obj.receiveShadow = p.material !== 'polycarbonate';
    groupFor(p.part).add(obj);
    byId.set(p.id, obj);
  };

  let tileTopZ = 0;
  let tileMin: [number, number] | null = null;
  let tileMax: [number, number] | null = null;
  let stickerThickness = 0;
  for (const p of scene.primitives) if (p.kind === 'plate' && p.part === 'plate') stickerThickness = Math.max(stickerThickness, p.thicknessIn);

  for (const p of scene.primitives) {
    switch (p.kind) {
      case 'box': {
        const m = boxMesh(p, materialFor(p.material, p.alliance));
        if (p.material === 'cell') m.add(new LineSegments(new EdgesGeometry(m.geometry), edgeMaterialFor(p.alliance)));
        place(m, p);
        if (p.part === 'tile') {
          tileTopZ = p.max[2];
          tileMin = [p.min[0], p.min[1]];
          tileMax = [p.max[0], p.max[1]];
        }
        break;
      }
      case 'prism':
        place(prismMesh(p, materialFor(p.material, p.alliance)), p);
        break;
      case 'cylinder':
        place(cylinderMesh(p, materialFor(p.material, p.alliance)), p);
        break;
      case 'plate':
        place(plateMesh(p, materialFor(p.material, p.alliance)), p);
        break;
      case 'tag':
        place(tagMesh(p, stickerThickness), p, { tagId: p.tagId, note: p.note });
        break;
    }
  }

  // --- tile seams ---
  const seamMaterial = new LineBasicMaterial({ color: new Color(colors.tileLine) });
  if (tileMin && tileMax && scene.tileSeams.length > 0) {
    const z = tileTopZ + LIFT_IN;
    const pts: number[] = [];
    for (const s of scene.tileSeams) {
      if (s > tileMin[0] && s < tileMax[0]) pts.push(s, tileMin[1], z, s, tileMax[1], z);
      if (s > tileMin[1] && s < tileMax[1]) pts.push(tileMin[0], s, z, tileMax[0], s, z);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pts, 3));
    const seams = new LineSegments(g, seamMaterial);
    seams.name = 'field3d.seams.lines';
    groupFor('seams').add(seams);
  } else {
    seamMaterial.dispose();
  }

  // --- lights (world coordinates, meters) ---
  const lights = new Group();
  lights.name = 'field3d.lights';
  const ambient = new AmbientLight(new Color(colors.sky), colors.ambientIntensity);
  const hemi = new HemisphereLight(new Color(colors.sky), new Color(colors.ground), colors.hemiIntensity);
  const key = new DirectionalLight(new Color(colors.sky), colors.keyIntensity);
  // Above and behind the audience wall on the red side, about 55 degrees up, so walls and HIVE faces shade differently.
  key.position.set(-1.8, 4.2, 2.6);
  key.target.position.set(0, 0, 0);
  const half = (scene.size / 2) * 0.0254 + 0.3;
  const sc = key.shadow.camera;
  sc.left = -half;
  sc.right = half;
  sc.top = half;
  sc.bottom = -half;
  sc.near = 0.5;
  sc.far = 12;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  lights.add(ambient, hemi, key, key.target);
  root.add(lights);

  const mesh: FieldMesh = {
    root,
    field,
    lights,
    scene,
    get colors() {
      return colors;
    },
    setColors(next) {
      colors = next;
      for (const [k, mat] of materials) {
        const [m, a] = k.split('|') as [Field3dMaterial, string];
        mat.color.set(materialColor(m, a === 'red' || a === 'blue' ? a : null));
        if (m === 'polycarbonate') mat.opacity = next.polycarbonateOpacity;
        if (m === 'cell') mat.opacity = next.cellOpacity;
      }
      for (const [a, mat] of edgeMaterials) mat.color.set(edgeColor(a === 'red' || a === 'blue' ? a : null));
      seamMaterial.color.set(next.tileLine);
      ambient.color.set(next.sky);
      ambient.intensity = next.ambientIntensity;
      hemi.color.set(next.sky);
      hemi.groundColor.set(next.ground);
      hemi.intensity = next.hemiIntensity;
      key.color.set(next.sky);
      key.intensity = next.keyIntensity;
    },
    setShadows(quality, mapSize) {
      const on = quality !== 'off';
      key.castShadow = on;
      const size = mapSize && mapSize > 0 ? mapSize : quality === 'soft' ? 2048 : 1024;
      if (on && (key.shadow.mapSize.x !== size || key.shadow.mapSize.y !== size)) {
        key.shadow.mapSize.set(size, size);
        // A new size needs a new shadow map.
        key.shadow.map?.dispose();
        key.shadow.map = null;
      }
      key.shadow.radius = quality === 'soft' ? 3 : 1;
    },
    applyProfile(profile) {
      mesh.setShadows(profile.shadows, profile.shadowMapSize);
    },
    setPartVisible(part, on) {
      const g = partGroups.get(part);
      if (g) g.visible = on;
    },
    object(id) {
      return byId.get(id);
    },
    dispose() {
      root.removeFromParent();
      key.shadow.map?.dispose();
      key.shadow.dispose();
      disposeObject(root);
      for (const mat of materials.values()) mat.dispose();
      for (const mat of edgeMaterials.values()) mat.dispose();
      seamMaterial.dispose();
      materials.clear();
      edgeMaterials.clear();
      byId.clear();
    },
  };
  mesh.setShadows(opts.shadows ?? 'off');
  return mesh;
}

// ---------------------------------------------------------------------------------------------------------------
// Primitive builders (frame inches, z up)
// ---------------------------------------------------------------------------------------------------------------

function v3(a: readonly number[]): Vector3 {
  return new Vector3(a[0], a[1], a[2]);
}

function boxMesh(p: Box3d, mat: MeshStandardMaterial): Mesh {
  const dx = Math.max(1e-3, p.max[0] - p.min[0]);
  const dy = Math.max(1e-3, p.max[1] - p.min[1]);
  const dz = Math.max(1e-3, p.max[2] - p.min[2]);
  const m = new Mesh(new BoxGeometry(dx, dy, dz), mat);
  m.position.set((p.min[0] + p.max[0]) / 2, (p.min[1] + p.max[1]) / 2, (p.min[2] + p.max[2]) / 2);
  return m;
}

function prismMesh(p: Prism3d, mat: MeshStandardMaterial): Mesh {
  const shape = new Shape(p.points.map(([x, y]) => new Vector2(x, y)));
  const depth = Math.max(1e-3, p.z1 - p.z0);
  const g = new ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, p.z0);
  return new Mesh(g, mat);
}

function cylinderMesh(p: Cylinder3d, mat: MeshStandardMaterial): Mesh {
  const axis = v3(p.axis);
  if (axis.lengthSq() === 0) axis.copy(UP);
  axis.normalize();
  const m = new Mesh(new CylinderGeometry(p.r, p.r, Math.max(1e-3, p.length), 20), mat);
  m.quaternion.copy(new Quaternion().setFromUnitVectors(Y_AXIS, axis));
  m.position.copy(v3(p.base).addScaledVector(axis, p.length / 2));
  return m;
}

/** A rotation whose local x is `xAxis` and local z is `normal` (made orthogonal), as a quaternion. */
function basisQuaternion(xAxis: Vector3, normal: Vector3): Quaternion {
  const z = normal.clone().normalize();
  let x = xAxis.clone().addScaledVector(z, -xAxis.dot(z));
  if (x.lengthSq() < 1e-12) x = Math.abs(z.z) < 0.9 ? new Vector3().crossVectors(UP, z) : new Vector3(1, 0, 0);
  x.normalize();
  const y = new Vector3().crossVectors(z, x);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
}

function plateMesh(p: Plate3d, mat: MeshStandardMaterial): Mesh {
  const n = v3(p.normal);
  const q = basisQuaternion(v3(p.widthAxis), n);
  const w = Math.max(1e-3, p.widthIn);
  const h = Math.max(1e-3, p.heightIn);
  const flat = !(p.thicknessIn > 0);
  const m = new Mesh(flat ? new PlaneGeometry(w, h) : new BoxGeometry(w, h, p.thicknessIn), mat);
  m.quaternion.copy(q);
  m.position.copy(v3(p.center));
  if (flat) m.position.addScaledVector(n.normalize(), LIFT_IN);
  return m;
}

/**
 * A tag (C15): a square on the sticker's face, a little in front of it, with a white margin, a black border, and the id.
 * The texture is kept upright (its top toward +z) whichever way the sticker's width axis runs, so the number reads.
 */
function tagMesh(p: Tag3d, stickerThickness: number): Mesh {
  const n = v3(p.normal).normalize();
  // Local y = world up flattened onto the tag's face; on a face-up tag, fall back to the width axis.
  let up = UP.clone().addScaledVector(n, -UP.dot(n));
  let q: Quaternion;
  if (up.lengthSq() > 1e-6) {
    up.normalize();
    const x = new Vector3().crossVectors(up, n);
    q = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, up, n));
  } else {
    up = v3(p.widthAxis);
    q = basisQuaternion(up, n);
  }
  // A little self-light, so a tag facing down (most HIVE stickers do) still reads black on white.
  const map = tagTexture(p.tagId);
  const mat = new MeshStandardMaterial({ map, emissive: new Color('#ffffff'), emissiveMap: map, emissiveIntensity: 0.45, roughness: 0.9, metalness: 0 });
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -4;
  mat.polygonOffsetUnits = -4;
  const side = Math.max(1e-3, p.sizeIn);
  const m = new Mesh(new PlaneGeometry(side, side), mat);
  m.quaternion.copy(q);
  m.position.copy(v3(p.center)).addScaledVector(n, stickerThickness / 2 + LIFT_IN);
  return m;
}

/** A 128 px tag image: white margin (1/10), black border (1/10), white inside, the id in black. */
function tagTexture(id: number): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const px = 128;
  const c = document.createElement('canvas');
  c.width = px;
  c.height = px;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const u = px / 10;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = '#000000';
  ctx.fillRect(u, u, px - 2 * u, px - 2 * u);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(2 * u, 2 * u, px - 4 * u, px - 4 * u);
  ctx.fillStyle = '#000000';
  const text = String(id);
  const inner = px - 4 * u;
  let size = Math.floor(inner * 0.62);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const font = (s: number) => `700 ${s}px system-ui, sans-serif`;
  ctx.font = font(size);
  while (size > 10 && ctx.measureText(text).width > inner * 0.86) {
    size -= 2;
    ctx.font = font(size);
  }
  ctx.fillText(text, px / 2, px / 2 + size * 0.04);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
