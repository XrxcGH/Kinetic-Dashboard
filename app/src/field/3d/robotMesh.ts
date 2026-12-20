// The robot in the 3D field (ROBOT3D-SPEC §3, the robot box and model rows; item 8 plan S12, C8, C11): the team's
// imported model when there is one, else a box from the robot configuration.
//
// - Model: the optimized GLB from the import (`shared/cad/glbWrite.ts`: meters, `EXT_meshopt_compression` and
//   `KHR_mesh_quantization`), read with three's `GLTFLoader` and meshoptimizer's pure JavaScript decoder
//   (`meshopt_decoder_reference.js`, see `meshoptDecoder` below: the app's Content-Security-Policy refuses WebAssembly
//   in the renderer, so the package's WebAssembly `MeshoptDecoder` cannot start there). The sidecar's alignment matrix takes model
//   coordinates in its `units` to robot-frame inches, so the model's meters are scaled to those units first
//   (`modelToRobotMatrix`). A GLB that cannot be read falls back to the box with a plain message (`createRobotMesh`).
// - Box: the frame (`FieldProject.frameIn`) plus bumpers on every side (`bumperIn`), centered on the frame center, which
//   sits at -trackingOffset in the robot frame (the pose point is the origin). Bumpers take the alliance color (the
//   --route-red and --route-blue theme tokens through `fieldMesh.ts` `FieldColors`); a triangle on the top marks the
//   front, and every mesh carries its part and alliance in `userData`, so the alliance is never color alone.
// - Robot frame: inches, +X forward, +Y left, +Z up, origin at the pose point on the floor (`sceneFrame.ts`,
//   `shared/robot3dFrames.ts`). The root's matrix is `sceneFrame.poseMatrix` (robot inches to world meters).
// - `dispose()` removes the root and frees every geometry, material, and texture it made (`renderer.ts` disposeObject).
//
// Node-importable: three's DOM-free classes and pure modules only (relative runtime imports carry .ts); the colors come
// in from the caller (`robotColorsFrom(fieldColors())` on screen), and nothing touches the DOM.
import {
  BoxGeometry, BufferGeometry, EdgesGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Mesh,
  MeshStandardMaterial, type Object3D,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
// A type only (erased): importing the WebAssembly decoder's module would start its WebAssembly, which the CSP refuses.
import type { MeshoptDecoder as MeshoptDecoderApi } from 'meshoptimizer/decoder';
// @ts-expect-error meshoptimizer ships no types for its JavaScript decoder (it has the same interface; see meshoptDecoder)
import { MeshoptDecoder as MeshoptDecoderJs } from '../../../node_modules/meshoptimizer/meshopt_decoder_reference.js';
import type { Alignment, Vec3 } from '../../../shared/robot3d.ts';
import { INCHES_PER, mat4Multiply, mat4Scale } from '../../../shared/robot3dFrames.ts';
import { DEFAULT_ROBOT_SIZE_IN } from '../../lib/fieldDefaults.ts';
import type { FieldProject } from '../projectInfo.ts';
import type { FieldColors } from './fieldMesh.ts';
import { disposeObject } from './renderer.ts';
import { poseMatrix, WORLD_PER_INCH, type FieldFrame, type Mat4, type ScenePose } from './sceneFrame.ts';

// ---------------------------------------------------------------------------------------------------------------
// Box dimensions (pure)
// ---------------------------------------------------------------------------------------------------------------

/** Height of the box robot's frame body (in): low enough that the field stays readable behind it. */
export const ROBOT_BOX_HEIGHT_IN = 6;
/** The bumper band (in above the floor). */
export const BUMPER_BOTTOM_IN = 0.5;
export const BUMPER_TOP_IN = 5;
/** The frame body sits this far above the floor (in), on its wheels. */
export const BODY_BOTTOM_IN = 0.5;

/** The robot configuration fields the box reads (all of `FieldProject`'s robot fields). */
export type RobotBoxSource = Pick<FieldProject, 'robot'> & Partial<Pick<FieldProject, 'frameIn' | 'bumperIn' | 'trackingOffset'>>;

export interface RobotBoxDims {
  /** The frame without bumpers (in): w side to side (robot y), l front to back (robot x). */
  frame: { w: number; l: number };
  /** Bumper thickness on every side (in). */
  bumperIn: number;
  /** Frame plus bumpers (in). */
  outer: { w: number; l: number };
  /** The frame center in the robot frame (in): -trackingOffset. */
  center: { x: number; y: number };
  /** Top of the frame body (in above the floor). */
  heightIn: number;
  bumperBottomIn: number;
  bumperTopIn: number;
  /** Where the size came from: the project, or the 18 in default when there is none. */
  source: 'project' | 'default';
}

const pos = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * The box robot's size from the project's robot configuration. `frameIn` and `bumperIn` when the project has them;
 * else `robot` (bumpers included) less `bumperIn` on every side; with no project (or no usable size), an 18 in square
 * frame without bumpers (the FTC maximum, the Field widget's default).
 */
export function robotBoxDims(project?: RobotBoxSource | null, opts: { heightIn?: number; defaultSizeIn?: number } = {}): RobotBoxDims {
  const heightIn = pos(opts.heightIn) ? opts.heightIn : ROBOT_BOX_HEIGHT_IN;
  const def = pos(opts.defaultSizeIn) ? opts.defaultSizeIn : DEFAULT_ROBOT_SIZE_IN;
  let frame = { w: def, l: def };
  let bumperIn = 0;
  let source: RobotBoxDims['source'] = 'default';
  if (project) {
    const b = fin(project.bumperIn) && project.bumperIn > 0 ? project.bumperIn : 0;
    if (project.frameIn && pos(project.frameIn.w) && pos(project.frameIn.l)) {
      frame = { w: project.frameIn.w, l: project.frameIn.l };
      bumperIn = b;
      source = 'project';
    } else if (project.robot && pos(project.robot.w) && pos(project.robot.l)) {
      const w = project.robot.w - 2 * b;
      const l = project.robot.l - 2 * b;
      // bumpers thicker than the robot is wide: draw the outline as the frame
      if (w > 0 && l > 0) {
        frame = { w, l };
        bumperIn = b;
      } else frame = { w: project.robot.w, l: project.robot.l };
      source = 'project';
    }
  }
  const to = project?.trackingOffset;
  const center = to && fin(to.xIn) && fin(to.yIn) ? { x: -to.xIn + 0, y: -to.yIn + 0 } : { x: 0, y: 0 };
  return {
    frame,
    bumperIn,
    outer: { w: frame.w + 2 * bumperIn, l: frame.l + 2 * bumperIn },
    center,
    heightIn,
    bumperBottomIn: BUMPER_BOTTOM_IN,
    bumperTopIn: Math.min(BUMPER_TOP_IN, heightIn),
    source,
  };
}

export type RobotBoxPart = 'frame' | 'bumperFront' | 'bumperBack' | 'bumperLeft' | 'bumperRight';

/** One box of the box robot, in the robot frame (in): center and full size along x (forward), y (left), and z (up). */
export interface RobotBoxPiece {
  part: RobotBoxPart;
  center: Vec3;
  size: Vec3;
}

/**
 * The boxes of the box robot: the frame body, then (with bumpers) the front and back bumpers across the full outer
 * width and the left and right bumpers along the frame, so the corners are covered once.
 */
export function robotBoxPieces(d: RobotBoxDims): RobotBoxPiece[] {
  const { x: cx, y: cy } = d.center;
  const bodyH = Math.max(0.1, d.heightIn - BODY_BOTTOM_IN);
  const out: RobotBoxPiece[] = [{ part: 'frame', center: [cx, cy, BODY_BOTTOM_IN + bodyH / 2], size: [d.frame.l, d.frame.w, bodyH] }];
  const b = d.bumperIn;
  if (b > 0) {
    const h = Math.max(0.1, d.bumperTopIn - d.bumperBottomIn);
    const z = d.bumperBottomIn + h / 2;
    const fx = d.frame.l / 2 + b / 2;
    const sy = d.frame.w / 2 + b / 2;
    out.push(
      { part: 'bumperFront', center: [cx + fx, cy, z], size: [b, d.outer.w, h] },
      { part: 'bumperBack', center: [cx - fx, cy, z], size: [b, d.outer.w, h] },
      { part: 'bumperLeft', center: [cx, cy + sy, z], size: [d.frame.l, b, h] },
      { part: 'bumperRight', center: [cx, cy - sy, z], size: [d.frame.l, b, h] },
    );
  }
  return out;
}

/** The front marker: a flat triangle on the frame's top pointing forward (+X), in the robot frame (in). */
export function frontMarkerPoints(d: RobotBoxDims): [Vec3, Vec3, Vec3] {
  const z = d.heightIn + 0.05;
  const half = Math.min(d.frame.w, d.frame.l) * 0.3;
  const tipX = d.center.x + d.frame.l / 2 - Math.min(1, d.frame.l * 0.05);
  const baseX = tipX - half * 1.4;
  return [
    [tipX, d.center.y, z],
    [baseX, d.center.y + half, z],
    [baseX, d.center.y - half, z],
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// Model placement (pure)
// ---------------------------------------------------------------------------------------------------------------

/**
 * The matrix taking the loaded GLB's coordinates (meters, glTF's unit, as `glbWrite.ts` writes them) to robot-frame
 * inches: meters to the sidecar's `units`, then its alignment matrix. With no alignment, meters to inches (a model built
 * in the robot frame, AdvantageScope style).
 */
export function modelToRobotMatrix(alignment?: Pick<Alignment, 'matrix' | 'units'> | null): Mat4 {
  if (!alignment || !Array.isArray(alignment.matrix) || alignment.matrix.length !== 16 || !alignment.matrix.every(fin)) {
    return mat4Scale(1 / WORLD_PER_INCH);
  }
  const inchesPerUnit = INCHES_PER[alignment.units] ?? 1;
  const unitsPerMeter = 1 / (inchesPerUnit * WORLD_PER_INCH);
  return mat4Multiply(alignment.matrix, mat4Scale(unitsPerMeter));
}

// ---------------------------------------------------------------------------------------------------------------
// Colors (pure)
// ---------------------------------------------------------------------------------------------------------------

export type RobotAlliance = 'red' | 'blue' | null;

export interface RobotColors {
  /** The frame body (--muted) and its outline (--text-2). */
  body: string;
  edge: string;
  /** The front marker (--text). */
  front: string;
  /** Bumpers per alliance (--route-red, --route-blue) and with no alliance (--text-2). */
  red: string;
  blue: string;
  neutral: string;
}

/** The robot's colors from the field's theme colors (`robotColorsFrom(fieldColors())`; recolor on a theme change). */
export function robotColorsFrom(fc: Pick<FieldColors, 'aluminum' | 'structure' | 'neutral' | 'red' | 'blue'>): RobotColors {
  return { body: fc.aluminum, edge: fc.structure, front: fc.neutral, red: fc.red, blue: fc.blue, neutral: fc.structure };
}

/** The bumper color for an alliance. */
export function bumperColor(colors: RobotColors, alliance: RobotAlliance): string {
  return alliance === 'red' ? colors.red : alliance === 'blue' ? colors.blue : colors.neutral;
}

// ---------------------------------------------------------------------------------------------------------------
// The robot (three.js objects; no DOM)
// ---------------------------------------------------------------------------------------------------------------

export type RobotMeshKind = 'model' | 'box';

/** Data on the robot's root and on every box mesh (`object.userData`), for labels and the readouts. */
export interface RobotMeshUserData {
  kind: RobotMeshKind;
  part?: RobotBoxPart | 'front' | 'model';
  alliance: RobotAlliance;
}

export interface RobotMesh {
  /** Add this to the scene. Its matrix is the pose (robot inches to world meters); `setPose` moves it. */
  readonly root: Group;
  readonly kind: RobotMeshKind;
  /** The box size (for a model too: ghosts and the expansion box use it). */
  readonly dims: RobotBoxDims;
  setPose(frame: FieldFrame | undefined, S: number, pose: ScenePose): void;
  /** Bumper color (box only; a model keeps its own colors). */
  setAlliance(alliance: RobotAlliance): void;
  /** Recolors in place (a theme change). */
  setColors(colors: RobotColors): void;
  /** Removes the root from its parent and frees every geometry, material, and texture it made. */
  dispose(): void;
}

function makeRoot(name: string): Group {
  const root = new Group();
  root.name = name;
  root.matrixAutoUpdate = false;
  return root;
}

function placeRoot(root: Group, frame: FieldFrame | undefined, S: number, pose: ScenePose) {
  root.matrix.fromArray(poseMatrix(frame, S, pose));
  root.matrixWorldNeedsUpdate = true;
}

function finishDispose(root: Group) {
  root.removeFromParent();
  disposeObject(root);
  root.clear();
}

/** The box robot from its dimensions: frame body with an outline, bumpers in the alliance color, and the front marker. */
export function buildRobotBox(dims: RobotBoxDims, colors: RobotColors, alliance: RobotAlliance = null): RobotMesh {
  const root = makeRoot('robot3d.box');
  let current = colors;
  let side = alliance;
  root.userData = { kind: 'box', alliance: side } satisfies RobotMeshUserData;

  const bodyMat = new MeshStandardMaterial({ color: colors.body, roughness: 0.75, metalness: 0.1 });
  const bumperMat = new MeshStandardMaterial({ color: bumperColor(colors, side), roughness: 0.9, metalness: 0 });
  const edgeMat = new LineBasicMaterial({ color: colors.edge });
  const frontMat = new MeshStandardMaterial({ color: colors.front, roughness: 0.6, metalness: 0 });
  const bumpers: Mesh[] = [];

  for (const p of robotBoxPieces(dims)) {
    const geo = new BoxGeometry(p.size[0], p.size[1], p.size[2]);
    const isFrame = p.part === 'frame';
    const mesh = new Mesh(geo, isFrame ? bodyMat : bumperMat);
    mesh.name = `robot3d.${p.part}`;
    mesh.position.set(p.center[0], p.center[1], p.center[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { kind: 'box', part: p.part, alliance: isFrame ? null : side } satisfies RobotMeshUserData;
    if (!isFrame) bumpers.push(mesh);
    root.add(mesh);
    if (isFrame) {
      const edges = new LineSegments(new EdgesGeometry(geo), edgeMat);
      edges.name = 'robot3d.frameEdges';
      edges.position.copy(mesh.position);
      root.add(edges);
    }
  }

  const tri = frontMarkerPoints(dims);
  const frontGeo = new BufferGeometry();
  frontGeo.setAttribute('position', new Float32BufferAttribute(tri.flat(), 3));
  frontGeo.setIndex([0, 1, 2]);
  frontGeo.computeVertexNormals();
  const front = new Mesh(frontGeo, frontMat);
  front.name = 'robot3d.front';
  front.userData = { kind: 'box', part: 'front', alliance: null } satisfies RobotMeshUserData;
  root.add(front);

  return {
    root,
    kind: 'box',
    dims,
    setPose(frame, S, pose) {
      placeRoot(root, frame, S, pose);
    },
    setAlliance(a) {
      side = a;
      bumperMat.color.set(bumperColor(current, side));
      root.userData.alliance = side;
      for (const m of bumpers) m.userData.alliance = side;
    },
    setColors(c) {
      current = c;
      bodyMat.color.set(c.body);
      edgeMat.color.set(c.edge);
      frontMat.color.set(c.front);
      bumperMat.color.set(bumperColor(c, side));
    },
    dispose() {
      finishDispose(root);
    },
  };
}

/** An imported robot model: the GLB bytes and how the sidecar placed them. */
export interface RobotModelSource {
  bytes: ArrayBuffer | Uint8Array;
  /** The sidecar's alignment (`robot3d.json`); absent = the GLB is already in the robot frame (meters). */
  alignment?: Pick<Alignment, 'matrix' | 'units'> | null;
  /** Part (node) names to hide, as the file and the sidecar spell them (`PartInfo.hidden`). */
  hidden?: Iterable<string>;
}

/**
 * The meshopt decoder robot GLBs are read with (item 8 C8; S3W14 amendment W14-d): meshoptimizer's own pure JavaScript
 * decoder (`meshopt_decoder_reference.js`, the same package and license, MIT), a drop-in for its WebAssembly
 * `MeshoptDecoder` with the same interface and the same bytes out (`tests/robot3d/demoDecode.test.mjs`,
 * `robotMeshDecode.test.mjs`). The WebAssembly one cannot run in the app: the renderer's Content-Security-Policy has no
 * 'wasm-unsafe-eval' (`scripts/csp.mjs`, pinned by `tests/cspBuild.test.mjs`), and even a guarded attempt logs a CSP
 * violation, so it is never tried. The JavaScript one is slower, which only matters for a model far past the import's
 * triangle budget; it decodes the demo robot in a few milliseconds.
 */
export const meshoptDecoder = MeshoptDecoderJs as typeof MeshoptDecoderApi;

let loader: GLTFLoader | null = null;

async function gltfLoader(): Promise<GLTFLoader> {
  await meshoptDecoder.ready;
  if (!loader) {
    loader = new GLTFLoader();
    loader.setMeshoptDecoder(meshoptDecoder as Parameters<GLTFLoader['setMeshoptDecoder']>[0]);
  }
  return loader;
}

function toArrayBuffer(bytes: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (bytes instanceof ArrayBuffer) return bytes;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/** Reads a robot GLB into a robot mesh (rejects when the bytes are not a readable glTF). */
export async function loadRobotModel(src: RobotModelSource, dims: RobotBoxDims): Promise<RobotMesh> {
  const gltf = await (await gltfLoader()).parseAsync(toArrayBuffer(src.bytes), '');
  const root = makeRoot('robot3d.model');
  root.userData = { kind: 'model', part: 'model', alliance: null } satisfies RobotMeshUserData;
  const model = new Group();
  model.name = 'robot3d.modelFrame';
  model.matrixAutoUpdate = false;
  model.matrix.fromArray(modelToRobotMatrix(src.alignment));
  const hidden = new Set(src.hidden ?? []);
  gltf.scene.traverse((o: Object3D) => {
    // GLTFLoader sanitizes node names ("Lift arm" becomes "Lift_arm") and keeps the file's name in userData.name
    if (hidden.has(o.name) || (typeof o.userData.name === 'string' && hidden.has(o.userData.name))) o.visible = false;
    if ((o as Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  model.add(gltf.scene);
  root.add(model);
  return {
    root,
    kind: 'model',
    dims,
    setPose(frame, S, pose) {
      placeRoot(root, frame, S, pose);
    },
    setAlliance() {
      /* a model keeps its own colors */
    },
    setColors() {
      /* a model keeps its own colors */
    },
    dispose() {
      finishDispose(root);
    },
  };
}

/** Plain messages for the 3D page (sentence case, American English; the copy lint reads these constants). */
export const ROBOT_MESH_MESSAGES = {
  modelUnreadable: 'The robot model could not be read, so the view shows a box the size of the robot configuration.',
} as const;

export interface RobotMeshResult {
  mesh: RobotMesh;
  /** Why the box is shown in place of the model (a message for the page), or null. */
  fallback: string | null;
}

/** The robot: the model when one is given and it reads, else the box from the robot configuration. Never rejects. */
export async function createRobotMesh(opts: {
  model?: RobotModelSource | null;
  dims: RobotBoxDims;
  colors: RobotColors;
  alliance?: RobotAlliance;
}): Promise<RobotMeshResult> {
  if (opts.model) {
    try {
      return { mesh: await loadRobotModel(opts.model, opts.dims), fallback: null };
    } catch {
      return { mesh: buildRobotBox(opts.dims, opts.colors, opts.alliance ?? null), fallback: ROBOT_MESH_MESSAGES.modelUnreadable };
    }
  }
  return { mesh: buildRobotBox(opts.dims, opts.colors, opts.alliance ?? null), fallback: null };
}
