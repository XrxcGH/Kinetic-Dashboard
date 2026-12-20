// The virtual camera of the 3D Field page (ROBOT3D-SPEC §2 "Camera view"; item 8 plan S21, C5): what a camera point of
// interest on the robot would see on the 3D field, and the field's AprilTags and elements drawn over that camera's live
// feed. Both use the one camera model (`field/cameraModel.ts`) and the Camera check's camera at the robot's pose
// (`cameraCheck.ts` cameraAtPose), so the view, the outlines, and the predicted tx and ty always agree.
//
// - The view: a three.js camera whose world matrix comes from the camera's axes (`cameraAxes`) and whose projection
//   matrix comes from the camera's pinhole intrinsics (`intrinsicsFromCameraSpec`: both fields of view and the
//   resolution, so a camera whose horizontal and vertical FOV do not follow its aspect exactly still projects the same
//   pixel `projectPoint` gives). A plain PerspectiveCamera keeps only a vertical FOV and an aspect, so the matrices are
//   written in each frame (`applyVirtualCamera`), after whatever reset them (a resize sets the aspect again).
// - The outlines: the tags whose face is toward the camera and in front of it, and the edges of the field's boxes (tiles
//   left out), each projected with `projectPoint`, edges cut at a near plane, in the camera's pixels (y down).
//
// Frames: the camera model is in the 3D scene's field frame (pedro inches, z up); the world is `sceneFrame.ts`'s
// (meters, y up, origin at the field center). A three.js camera looks along its -Z with +Y up and +X to the right; the
// camera model's axes are forward, left, and up, so the camera's world matrix has the columns right (-left), up, and
// back (-forward).
//
// Node-loadable: no DOM; the three.js camera is a type only (the page passes a real one); relative runtime imports carry
// .ts; erasable TypeScript only.
import type { PerspectiveCamera } from 'three';
import { cameraAxes, incidenceRad, projectPoint, tagCorners, type CameraIntrinsics, type CameraModel, type PixelPoint, type Vec3 } from '../cameraModel.ts';
import { tagInView, type CheckTag } from './cameraCheck.ts';
import type { Field3dPrimitive } from './fieldModel.ts';
import { pedroDirToWorld, pedroToWorld, type Mat4 } from './sceneFrame.ts';

// ---------------------------------------------------------------------------------------------------------------
// The view's matrices
// ---------------------------------------------------------------------------------------------------------------

/** The near and far planes of the view (meters), the 3D view's own camera's (renderer.ts). */
export const VIRTUAL_NEAR_M = 0.05;
export const VIRTUAL_FAR_M = 100;

/**
 * The OpenGL projection matrix (column-major, three.js `Matrix4.elements` order) of pinhole intrinsics: a point in the
 * camera's view space (x right, y up, looking along -z) lands on the normalized device coordinates whose viewport pixel
 * (y down, the image's size) is the pixel `projectPoint` gives for the same point.
 */
export function projectionFromIntrinsics(k: CameraIntrinsics, near = VIRTUAL_NEAR_M, far = VIRTUAL_FAR_M): Mat4 {
  const { fx, fy, cx, cy, widthPx: w, heightPx: h } = k;
  return [
    (2 * fx) / w, 0, 0, 0,
    0, (2 * fy) / h, 0, 0,
    1 - (2 * cx) / w + 0, (2 * cy) / h - 1 + 0, -(far + near) / (far - near), -1,
    0, 0, (-2 * far * near) / (far - near), 0,
  ];
}

/** The camera's world matrix (column-major; the columns are right, up, back, and the position) in the scene world. */
export function cameraWorldMatrix(camera: CameraModel, fieldSizeIn: number): Mat4 {
  const { forward, left, up } = cameraAxes(camera.pose);
  const r = pedroDirToWorld([-left[0], -left[1], -left[2]], 1);
  const u = pedroDirToWorld(up, 1);
  const b = pedroDirToWorld([-forward[0], -forward[1], -forward[2]], 1);
  const p = pedroToWorld(fieldSizeIn, [camera.pose.x, camera.pose.y, camera.pose.z]);
  return [r[0], r[1], r[2], 0, u[0], u[1], u[2], 0, b[0], b[1], b[2], 0, p[0], p[1], p[2], 1];
}

/** Both matrices of the view for a camera at the robot's pose. */
export interface VirtualCameraMatrices {
  world: Mat4;
  projection: Mat4;
}

export function virtualCameraMatrices(camera: CameraModel, fieldSizeIn: number): VirtualCameraMatrices {
  return { world: cameraWorldMatrix(camera, fieldSizeIn), projection: projectionFromIntrinsics(camera.intrinsics) };
}

/**
 * The pixel (y down) where a world point (meters) lands through the view's matrices, or null when it is behind the
 * camera. The page never needs it (the GPU does this); the tests check it against `cameraModel.ts`.
 */
export function worldToPixel(m: VirtualCameraMatrices, k: Pick<CameraIntrinsics, 'widthPx' | 'heightPx'>, w: readonly number[]): PixelPoint | null {
  const W = m.world;
  const d = [w[0] - W[12], w[1] - W[13], w[2] - W[14]];
  // the world matrix is a rotation and a shift: its inverse rotation is the transpose
  const v = [0, 4, 8].map((c) => W[c] * d[0] + W[c + 1] * d[1] + W[c + 2] * d[2]);
  const P = m.projection;
  const clip = [0, 1, 2, 3].map((r) => P[r] * v[0] + P[4 + r] * v[1] + P[8 + r] * v[2] + P[12 + r]);
  if (!(clip[3] > 1e-9)) return null;
  const nx = clip[0] / clip[3];
  const ny = clip[1] / clip[3];
  return { px: ((nx + 1) / 2) * k.widthPx, py: ((1 - ny) / 2) * k.heightPx };
}

/** Writes the view's matrices into the page's three.js camera (passed in, so this file stays free of three's runtime). */
export function applyVirtualCamera(cam: PerspectiveCamera, m: VirtualCameraMatrices): void {
  // the position, rotation, and scale follow the matrix, so three's own matrix update gives the same matrix back
  cam.matrix.fromArray(m.world);
  cam.matrix.decompose(cam.position, cam.quaternion, cam.scale);
  cam.updateMatrixWorld(true);
  cam.projectionMatrix.fromArray(m.projection);
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
}

// ---------------------------------------------------------------------------------------------------------------
// The outlines over the feed
// ---------------------------------------------------------------------------------------------------------------

/** How far in front of the camera (inches) an edge is cut. */
export const OUTLINE_NEAR_IN = 1;

/** A field edge (pedro inches, z up). */
export type FieldEdge = readonly [Vec3, Vec3];

const BOX_EDGES: readonly (readonly [number, number])[] = [
  [0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7],
];

/**
 * The edges of the field's elements to outline: every box and every prism of the 3D field model except the tiles (the
 * floor's edges add only lines along the walls). Tags are outlined on their own (`overlayMarks`).
 */
export function fieldOutlineEdges(primitives: readonly Field3dPrimitive[]): FieldEdge[] {
  const out: FieldEdge[] = [];
  for (const p of primitives) {
    if (p.part === 'tile') continue;
    if (p.kind === 'box') {
      const c: Vec3[] = [];
      for (let i = 0; i < 8; i++) c.push([i & 1 ? p.max[0] : p.min[0], i & 2 ? p.max[1] : p.min[1], i & 4 ? p.max[2] : p.min[2]]);
      for (const [a, b] of BOX_EDGES) out.push([c[a], c[b]]);
    } else if (p.kind === 'prism') {
      const n = p.points.length;
      for (let i = 0; i < n; i++) {
        const [x0, y0] = p.points[i];
        const [x1, y1] = p.points[(i + 1) % n];
        out.push([[x0, y0, p.z0], [x1, y1, p.z0]], [[x0, y0, p.z1], [x1, y1, p.z1]], [[x0, y0, p.z0], [x0, y0, p.z1]]);
      }
    }
  }
  return out;
}

/** A tag outline in the camera's pixels. */
export interface TagMark {
  id: number;
  /** The four corners, in the SDK order (`tagCorners`). */
  corners: PixelPoint[];
  /** Where the id goes (the center of the square). */
  center: PixelPoint;
  /** The camera can read the tag (inside the image and not edge-on: the Camera check's rule). */
  readable: boolean;
}

/** What to draw over the feed: the tag outlines and the element edges, in the camera's pixels (y down). */
export interface OverlayMarks {
  tags: TagMark[];
  /** Each line as [x1, y1, x2, y2]. */
  lines: [number, number, number, number][];
}

const r1 = (v: number) => Math.round(v * 10) / 10 + 0;

/** A camera-frame segment cut at the near plane (x >= near), or null when it is behind it. */
function clipNear(a: Vec3, b: Vec3, near: number): [Vec3, Vec3] | null {
  if (a[0] < near && b[0] < near) return null;
  if (a[0] >= near && b[0] >= near) return [a, b];
  const t = (near - a[0]) / (b[0] - a[0]);
  const m: Vec3 = [near, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  return a[0] < near ? [m, b] : [a, m];
}

/**
 * The outlines for a camera: the tags in front of it with their face toward it and at least partly in the image, and
 * the element edges with any part in the image. Everything outside the image is left for the drawing to clip.
 */
export function overlayMarks(camera: CameraModel, tags: readonly CheckTag[], edges: readonly FieldEdge[]): OverlayMarks {
  const k = camera.intrinsics;
  const W = k.widthPx, H = k.heightPx;
  const cam: Vec3 = [camera.pose.x, camera.pose.y, camera.pose.z];
  const out: OverlayMarks = { tags: [], lines: [] };
  // `fieldToCamera` with the axes worked out once (it runs for every edge end in every frame)
  const { forward, left, up } = cameraAxes(camera.pose);
  const toCam = (p: readonly number[]): Vec3 => {
    const d0 = p[0] - cam[0], d1 = p[1] - cam[1], d2 = p[2] - cam[2];
    return [
      d0 * forward[0] + d1 * forward[1] + d2 * forward[2],
      d0 * left[0] + d1 * left[1] + d2 * left[2],
      d0 * up[0] + d1 * up[1] + d2 * up[2],
    ];
  };
  for (const tag of tags) {
    if (incidenceRad(cam, tag.center, tag.normal) >= Math.PI / 2) continue;
    const pts: PixelPoint[] = [];
    for (const c of tagCorners({ center: tag.center, normal: tag.normal, widthAxis: tag.widthAxis }, tag.sizeIn)) {
      const pc = toCam(c);
      const p = pc[0] >= OUTLINE_NEAR_IN ? projectPoint(camera, pc) : null;
      if (!p) break;
      pts.push(p);
    }
    if (pts.length < 4) continue;
    const xs = pts.map((p) => p.px), ys = pts.map((p) => p.py);
    if (Math.max(...xs) < 0 || Math.min(...xs) > W || Math.max(...ys) < 0 || Math.min(...ys) > H) continue;
    const center = projectPoint(camera, toCam(tag.center));
    out.tags.push({
      id: tag.id,
      corners: pts.map((p) => ({ px: r1(p.px), py: r1(p.py) })),
      center: center ? { px: r1(center.px), py: r1(center.py) } : { px: r1(xs.reduce((s, v) => s + v, 0) / 4), py: r1(ys.reduce((s, v) => s + v, 0) / 4) },
      readable: tagInView(camera, tag) === '',
    });
  }
  for (const [a, b] of edges) {
    const seg = clipNear(toCam(a), toCam(b), OUTLINE_NEAR_IN);
    if (!seg) continue;
    const p = projectPoint(camera, seg[0]);
    const q = projectPoint(camera, seg[1]);
    if (!p || !q) continue;
    // both ends past the same image edge: nothing of the line shows
    if ((p.px < 0 && q.px < 0) || (p.px > W && q.px > W) || (p.py < 0 && q.py < 0) || (p.py > H && q.py > H)) continue;
    out.lines.push([r1(p.px), r1(p.py), r1(q.px), r1(q.py)]);
  }
  return out;
}
