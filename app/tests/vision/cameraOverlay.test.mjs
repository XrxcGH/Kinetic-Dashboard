// Unit tests for the Camera widget's overlays (src/components/cameraOverlay.tsx; VISION-TOOLS-SPEC §4.3, item 7c plan
// S16): the uniform scale and letterbox offsets at several aspect ratios, color-blob box rotation, tag outlines projected
// from det/ poses against the shared camera model (field/cameraModel.ts) and against the simulator's own pinhole camera
// (a port of SimCamera.observe), the stale rule, and toggles that are off drawing nothing.  It also holds 7c S12's
// acceptance in unit form: with the sim's camera numbers (Limelight 3A estimate, 640 x 480 at 54.5 x 42 degrees, streamed
// at 320 x 240), the `pinhole` tx/ty mapping lands within 2 px of the projected tag center (`linear` is reported, not
// required: V2(g) decides the default).
// cameraOverlay.tsx holds JSX, so it is bundled with esbuild into a fresh OS temp folder first (as the diag tests do);
// nothing is written inside the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { intrinsicsFromFov, projectTagCorners, txTyToPixel } from '../../src/field/cameraModel.ts';
import { tagLayout } from '../../src/field/tagLayouts.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const D = Math.PI / 180;

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-overlay-'));
  const out = path.join(tmp, 'cameraOverlay.mjs');
  await build({
    entryPoints: [path.join(APP, 'src/components/cameraOverlay.tsx')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: out,
    jsx: 'automatic',
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    logLevel: 'error',
  });
  M = await import(pathToFileURL(out).href);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b} (tol ${tol})`);

// ---- a port of the simulator's camera (robot/sim/.../SimCamera.java: setPose, observe, Tag) -----------------------

function simCamera(w, h, hfovDeg, vfovDeg) {
  const fx = w / 2 / Math.tan((hfovDeg * D) / 2);
  const fy = h / 2 / Math.tan((vfovDeg * D) / 2);
  return { w, h, fx, fy, cx: w / 2, cy: h / 2, pos: [0, 0, 0], fwd: [1, 0, 0], right: [0, -1, 0], up: [0, 0, 1] };
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function setPose(cam, x, y, z, yaw, pitchUp, rolled180) {
  cam.pos = [x, y, z];
  const cyw = Math.cos(yaw), syw = Math.sin(yaw), cp = Math.cos(pitchUp), sp = Math.sin(pitchUp);
  cam.fwd = [cyw * cp, syw * cp, sp];
  const s = rolled180 ? -1 : 1;
  cam.right = [s * syw, -s * cyw, 0];
  const r = cam.right, f = cam.fwd;
  cam.up = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
}
function simTag(id, x, y, z, nx, ny, nz, size) {
  const len = Math.hypot(nx, ny, nz);
  const n = [nx / len, ny / len, nz / len];
  const rl = Math.hypot(-n[1], n[0]);
  const right = rl > 1e-9 ? [-n[1] / rl, n[0] / rl, 0] : [n[2] > 0 ? 1 : -1, 0, 0];
  const up = [n[1] * right[2] - n[2] * right[1], n[2] * right[0] - n[0] * right[2], n[0] * right[1] - n[1] * right[0]];
  return { id, size, c: [x, y, z], n, right, up };
}
function corner(t, k) {
  const h = t.size / 2;
  const su = k === 0 || k === 3 ? -h : h;
  const sv = k < 2 ? h : -h;
  return [0, 1, 2].map((i) => t.c[i] + su * t.right[i] + sv * t.up[i]);
}
/** SimCamera.observe without noise: the det/ entry the sim publishes (ftcPose axes) and the image corners (TL, TR, BR, BL). */
function observe(cam, t) {
  const d = [0, 1, 2].map((i) => t.c[i] - cam.pos[i]);
  const x = dot(d, cam.right), y = dot(d, cam.fwd), z = dot(d, cam.up);
  const nx = dot(t.n, cam.right), ny = dot(t.n, cam.fwd), nz = dot(t.n, cam.up);
  const det = {
    id: t.id,
    x,
    y,
    z,
    yaw: Math.atan2(nx, -ny) / D,
    pitch: Math.atan2(nz, Math.hypot(nx, ny)) / D,
    roll: Math.atan2(dot(t.right, cam.up), dot(t.right, cam.right)) / D,
  };
  const corners = [0, 1, 2, 3].map((k) => {
    const p = corner(t, k);
    const q = [0, 1, 2].map((i) => p[i] - cam.pos[i]);
    const xc = dot(q, cam.right), yc = dot(q, cam.fwd), zc = dot(q, cam.up);
    return [cam.cx + (cam.fx * xc) / yc, cam.cy - (cam.fy * zc) / yc];
  });
  return { det, corners, txDeg: Math.atan2(x, y) / D, tyDeg: Math.atan2(z, y) / D };
}

/** The Limelight 3A estimate the sim uses (SimCamera.limelight3A): 640 x 480 at 54.5 x 42 degrees. */
const LL = { w: 640, h: 480, hfov: 54.5, vfov: 42 };
/** The fake Limelight stream FakeCamera draws (320 x 240). */
const STREAM = { w: 320, h: 240 };
const origin = { x: 0, y: 0, z: 0, yawRad: 0, pitchRad: 0, rollRad: 0 };
const modelCamera = (w, h, hfov = LL.hfov, vfov = LL.vfov) => ({ pose: origin, intrinsics: intrinsicsFromFov(hfov * D, vfov * D, w, h) });

/** A few sim scenes: camera poses (the sim's is pitched up 40 degrees and rolled 180) and tags in view. */
function scenes() {
  const out = [];
  const add = (label, pose, tag) => {
    const cam = simCamera(LL.w, LL.h, LL.hfov, LL.vfov);
    setPose(cam, ...pose);
    out.push({ label, cam, tag, obs: observe(cam, tag) });
  };
  // straight on, centered
  add('head-on', [0, 0, 10, 0, 0, false], simTag(20, 60, 0, 10, -1, 0, 0, 6.5));
  // off-axis right and above, the tag turned 30 degrees
  add('off-axis', [0, 0, 10, 0, 0, false], simTag(24, 50, -14, 18, -Math.cos(30 * D), Math.sin(30 * D), 0, 6.5));
  // the demo robot's camera: 12 in up, pitched up 30 degrees, upside down; a tag facing down and outward
  add('sim robot, rolled 180', [0, 0, 12, Math.PI / 2, 30 * D, true], simTag(34, 6, 40, 40, 0, -0.5, -0.866, 3.25));
  // near the left edge, yawed camera
  add('near the edge', [10, 5, 12, 20 * D, 5 * D, false], simTag(11, 70, 40, 16, -1, -0.3, 0.1, 4));
  return out;
}

// ---- scale ----------------------------------------------------------------------------------------------------------

test('fitImage: one uniform scale and centered letterbox offsets at several aspect ratios', () => {
  const cases = [
    [640, 480, 320, 240, 0.5, 0, 0], // same aspect
    [640, 480, 400, 200, 200 / 480, (400 - 640 * (200 / 480)) / 2, 0], // wider picture: bars left and right
    [640, 360, 300, 300, 300 / 640, 0, (300 - 360 * (300 / 640)) / 2], // 16:9 in a square: bars top and bottom
    [480, 640, 640, 480, 480 / 640, (640 - 480 * 0.75) / 2, 0], // portrait image in a landscape picture
    [320, 240, 1280, 960, 4, 0, 0], // scaled up
  ];
  for (const [iw, ih, dw, dh, scale, ox, oy] of cases) {
    const f = M.fitImage(iw, ih, dw, dh);
    near(f.scale, scale, 1e-12, `scale ${iw}x${ih} in ${dw}x${dh}`);
    near(f.ox, ox, 1e-9, 'ox');
    near(f.oy, oy, 1e-9, 'oy');
    // the image fills one direction exactly and is centered in the other
    const [x0, y0] = M.toDrawn(f, 0, 0);
    const [x1, y1] = M.toDrawn(f, iw, ih);
    assert.ok(Math.abs(x1 - x0 - dw) < 1e-9 || Math.abs(y1 - y0 - dh) < 1e-9, 'fills one side');
    near(x0 + x1, dw, 1e-9, 'centered x');
    near(y0 + y1, dh, 1e-9, 'centered y');
    near((x1 - x0) / iw, (y1 - y0) / ih, 1e-12, 'uniform');
  }
  assert.equal(M.fitImage(0, 480, 320, 240), null);
  assert.equal(M.fitImage(640, 480, 320, NaN), null);
  assert.equal(M.fitImage(640, 480, -1, 240), null);
});

test('boxes: OpenCV RotatedRect corners, rotated about the center (y down), scaled with the picture', () => {
  const b = { cx: 100, cy: 50, w: 40, h: 20, angleDeg: 0 };
  assert.deepEqual(
    M.boxCorners(b).map((p) => [p.px, p.py]),
    [
      [80, 40],
      [120, 40],
      [120, 60],
      [80, 60],
    ],
  );
  // 90 degrees: the width runs down the image
  const q = M.boxCorners({ ...b, angleDeg: 90 }).map((p) => [Math.round(p.px * 1e6) / 1e6, Math.round(p.py * 1e6) / 1e6]);
  assert.deepEqual(q, [
    [110, 30],
    [110, 70],
    [90, 70],
    [90, 30],
  ]);
  // 30 degrees: OpenCV's points() formula, the area, and the centroid
  const a = 30 * D;
  const c = M.boxCorners({ ...b, angleDeg: 30 });
  const bb = Math.cos(a) * 0.5, aa = Math.sin(a) * 0.5;
  const p0 = [b.cx - aa * b.h - bb * b.w, b.cy + bb * b.h - aa * b.w];
  const p1 = [b.cx + aa * b.h - bb * b.w, b.cy - bb * b.h - aa * b.w];
  const opencv = [p0, p1, [2 * b.cx - p0[0], 2 * b.cy - p0[1]], [2 * b.cx - p1[0], 2 * b.cy - p1[1]]];
  for (const o of opencv) assert.ok(c.some((p) => Math.hypot(p.px - o[0], p.py - o[1]) < 1e-9), `OpenCV corner ${o}`);
  let area = 0;
  for (let k = 0; k < 4; k++) area += c[k].px * c[(k + 1) % 4].py - c[(k + 1) % 4].px * c[k].py;
  near(Math.abs(area) / 2, b.w * b.h, 1e-9, 'area');
  near(c.reduce((s, p) => s + p.px, 0) / 4, b.cx, 1e-9, 'centroid x');
  // through buildOverlay: 640 x 480 image boxes on a 400 x 200 picture land scaled and letterboxed
  const values = { 'Blobs/box/cx': [320], 'Blobs/box/cy': [240], 'Blobs/box/w': [64], 'Blobs/box/h': [48], 'Blobs/box/angle': [0] };
  const shapes = M.buildOverlay({
    ...baseInput(),
    drawW: 400,
    drawH: 200,
    imageW: 640,
    imageH: 480,
    boxes: M.readBoxes(values, 'Blobs'),
  });
  const box = shapes.find((s) => s.kind === 'box');
  const f = M.fitImage(640, 480, 400, 200);
  near(box.pts[0][0], f.ox + 288 * f.scale, 1e-9, 'box left');
  near(box.pts[2][1], f.oy + 264 * f.scale, 1e-9, 'box bottom');
  near(box.pts[2][0] - box.pts[0][0], 64 * f.scale, 1e-9, 'uniform width');
  near(box.pts[2][1] - box.pts[0][1], 48 * f.scale, 1e-9, 'uniform height');
});

function baseInput() {
  return {
    drawW: 320,
    drawH: 240,
    streamW: 320,
    streamH: 240,
    hfovDeg: LL.hfov,
    vfovDeg: LL.vfov,
    toggles: { crosshair: true, tags: true, boxes: true, roi: true },
    detections: [],
    boxes: [],
    fresh: true,
    tagSize: () => undefined,
    roi: { x: 25, y: 25, w: 50, h: 50 },
  };
}

// ---- projected outlines -------------------------------------------------------------------------------------------

test('detections: the parallel det/ arrays, entries that are not numbers skipped, and the frame told from the numbers', () => {
  const values = {
    'Cam/det/id': [20, 24, null, 7],
    'Cam/det/x': [1, 2, 3, null],
    'Cam/det/y': [40, -3, 4, 5],
    'Cam/det/z': [2, 50, 6, 7],
    'Cam/det/yaw': [0, 5],
  };
  const d = M.readDetections(values, 'Cam');
  assert.deepEqual(
    d.map((x) => [x.id, x.x, x.y, x.z]),
    [
      [20, 1, 40, 2],
      [24, 2, -3, 50],
    ],
  );
  assert.ok(Number.isNaN(d[0].pitch) && d[1].yaw === 5);
  assert.equal(M.detectionFrame(d[0]), 'ftcPose'); // the sim: y forward
  assert.equal(M.detectionFrame(d[1]), 'rawPose'); // KineticAdapters.aprilTags: z forward, y down
  assert.equal(M.detectionFrame({ y: -5, z: -2 }), null);
  assert.deepEqual(M.readDetections({}, 'Cam'), []);
  assert.deepEqual(M.readBoxes({ 'Cam/box/cx': [1] }, 'Cam'), []);
});

test('tag outlines: a det/ pose projects onto the sim camera\'s own corners and matches cameraModel.projectTagCorners', () => {
  for (const s of scenes()) {
    const camera = modelCamera(LL.w, LL.h);
    const pts = M.tagOutline(camera, s.obs.det, s.tag.size);
    assert.ok(pts, `${s.label}: projects`);
    // SimCamera's order is TL, TR, BR, BL; the camera model's (SDK) order is BL, BR, TR, TL
    const order = [3, 2, 1, 0];
    s.obs.corners.forEach((c, k) => {
      const p = pts[order[k]];
      near(p.px, c[0], 1e-6, `${s.label} corner ${k} u`);
      near(p.py, c[1], 1e-6, `${s.label} corner ${k} v`);
    });
    // the same as projectTagCorners on the TagPose it builds (camera at the origin)
    const pose = M.detectionTagPose(s.obs.det);
    const direct = projectTagCorners(camera, pose, s.tag.size);
    direct.forEach((p, i) => {
      near(p.px, pts[i].px, 1e-9);
      near(p.py, pts[i].py, 1e-9);
    });
    // the rawPose axes of the same detection (x right, y down, z forward) give the same outline
    const raw = { ...s.obs.det, y: -s.obs.det.z, z: s.obs.det.y };
    const rawPts = M.tagOutline(camera, raw, s.tag.size);
    rawPts.forEach((p, i) => near(Math.hypot(p.px - pts[i].px, p.py - pts[i].py), 0, 1e-9, `${s.label} rawPose`));
  }
});

test('tag outlines in the overlay: scaled to the 320 x 240 stream, a center mark without a known size, labels inside', () => {
  const s = scenes()[1];
  const shapes = M.buildOverlay({ ...baseInput(), imageW: LL.w, imageH: LL.h, detections: [s.obs.det], tagSize: (id) => (id === 24 ? 6.5 : undefined) });
  const tag = shapes.find((x) => x.kind === 'tag');
  const id = shapes.find((x) => x.kind === 'label');
  assert.equal(id.text, '24');
  s.obs.corners.forEach((c, k) => {
    const p = tag.pts[[3, 2, 1, 0][k]];
    near(p[0], c[0] / 2, 1e-6, 'u in the stream');
    near(p[1], c[1] / 2, 1e-6, 'v in the stream');
  });
  assert.ok(id.lx >= 4 && id.lx <= 320 && id.ly >= 15 && id.ly <= 240, 'label inside the picture');
  // unknown size: a center mark at the projected center, and the id
  const mark = M.buildOverlay({ ...baseInput(), imageW: LL.w, imageH: LL.h, detections: [s.obs.det] }).find((x) => x.kind === 'tag');
  assert.equal(mark.pts, null);
  const camera = modelCamera(LL.w, LL.h);
  const c = M.tagCenter(camera, s.obs.det);
  near(mark.cx, c.px / 2, 1e-9);
  near(mark.cy, c.py / 2, 1e-9);
  // no angles: a center mark too
  const noAngles = { ...s.obs.det, yaw: NaN };
  assert.equal(M.buildOverlay({ ...baseInput(), detections: [noAngles], tagSize: () => 6.5 }).find((x) => x.kind === 'tag').pts, null);
  // a tag near the top edge puts its id under it
  const top = M.buildOverlay({ ...baseInput(), detections: [{ id: 3, x: 0, y: 30, z: 11.4, yaw: 0, pitch: 0, roll: 0 }], tagSize: () => 2 });
  const t = top.find((x) => x.kind === 'tag');
  assert.ok(top.find((x) => x.kind === 'label').ly > Math.max(...t.pts.map((p) => p[1])), 'below the tag');
});

/** The box a label's text covers (12 px mono at `charW` per character, halo included), as the overlay reserves it. */
const textBox = (text, lx, ly, charW = 7.3) => [lx, ly - 12, lx + text.length * charW + 4, ly + 3];
const overlaps = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

test('tag ids never overlap each other or the tx/ty readout: close tags share one label', () => {
  // the sim's demo cluster: four 3.25 in tags 4.5 in apart, far away, so their outlines nearly touch
  const cam = simCamera(LL.w, LL.h, LL.hfov, LL.vfov);
  setPose(cam, 0, 0, 10, 0, 0, false);
  const dets = [34, 35, 36, 37].map((id, i) => observe(cam, simTag(id, 110, (i % 2 ? -1 : 1) * 2.25, 10 + (i < 2 ? 2.25 : -2.25), -1, 0, 0, 3.25)).det);
  const marker = { txDeg: 0.4, tyDeg: 0.5 };
  for (const [w, h] of [
    [180, 135],
    [320, 240],
    [640, 480],
  ]) {
    const shapes = M.buildOverlay({ ...baseInput(), drawW: w, drawH: h, imageW: LL.w, imageH: LL.h, detections: dets, tagSize: () => 3.25, marker, toggles: { crosshair: true, tags: true, boxes: true, roi: false } });
    const labels = shapes.filter((x) => x.kind === 'label');
    assert.ok(labels.length >= 1, `${w}x${h}: labeled`);
    const boxes = labels.map((l) => textBox(l.text, l.lx, l.ly));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlaps(boxes[i], boxes[j]), `${w}x${h}: labels ${labels[i].text} and ${labels[j].text}`);
    const m = M.markerReadout(marker.txDeg, marker.tyDeg, LL.hfov, LL.vfov, w, h, 7.3);
    const mBox = [m.lx, m.by - 12, m.lx + m.w, m.by - 12 + m.blockH];
    for (const [i, b] of boxes.entries()) {
      assert.ok(!overlaps(b, mBox), `${w}x${h}: ${labels[i].text} over the readout`);
      assert.ok(b[0] >= 0 && b[2] <= w && b[1] >= 0 && b[3] <= h, `${w}x${h}: ${labels[i].text} inside`);
    }
    // every id is shown, alone or in a shared label
    const shown = labels.flatMap((l) => l.text.split(', ').map(Number)).sort();
    assert.deepEqual(shown, [34, 35, 36, 37], `${w}x${h}: ids`);
  }
  // far apart, each tag keeps its own label
  const apart = [20, 24].map((id, i) => observe(cam, simTag(id, 60, i ? -18 : 18, 10, -1, 0, 0, 6.5)).det);
  const solo = M.buildOverlay({ ...baseInput(), imageW: LL.w, imageH: LL.h, detections: apart, tagSize: () => 6.5 }).filter((x) => x.kind === 'label');
  assert.deepEqual(solo.map((l) => l.text).sort(), ['20', '24']);
});

test('the ROI label, the tag ids, and the tx/ty readout never overlap, wherever the marker and the region are', () => {
  // the sim's demo cluster near the picture's center, as the audit's "every overlay on" state shows it
  const cam = simCamera(LL.w, LL.h, LL.hfov, LL.vfov);
  setPose(cam, 0, 0, 10, 0, 0, false);
  const dets = [34, 35, 36, 37].map((id, i) => observe(cam, simTag(id, 110, (i % 2 ? -1 : 1) * 2.25, 10 + (i < 2 ? 2.25 : -2.25), -1, 0, 0, 3.25)).det);
  const rois = [
    { x: 25, y: 25, w: 50, h: 50 },
    { x: 30, y: 20, w: 40, h: 30 },
    { x: 0, y: 0, w: 100, h: 100 },
    { x: 60, y: 60, w: 30, h: 30 },
  ];
  let checked = 0;
  for (const [w, h] of [
    [190, 142],
    [320, 240],
  ]) {
    for (const roi of rois) {
      for (let tx = -25; tx <= 25; tx += 5) {
        for (let ty = -20; ty <= 20; ty += 5) {
          const marker = { txDeg: tx + 0.2, tyDeg: ty + 0.5 };
          const shapes = M.buildOverlay({ ...baseInput(), drawW: w, drawH: h, imageW: LL.w, imageH: LL.h, detections: dets, tagSize: () => 3.25, marker, roi });
          const r = shapes.find((x) => x.kind === 'roi');
          assert.ok(r, 'the region is drawn');
          const m = M.markerReadout(marker.txDeg, marker.tyDeg, LL.hfov, LL.vfov, w, h, 7.3);
          const boxes = [];
          if (m) boxes.push({ what: 'readout', box: [m.lx, m.by - 12, m.lx + m.w, m.by - 12 + m.blockH] }, { what: 'ring', box: [m.x - 12, m.y - 12, m.x + 12, m.y + 12] });
          if (r.label) boxes.push({ what: 'ROI', box: textBox(r.label, r.lx, r.ly) });
          for (const l of shapes.filter((x) => x.kind === 'label')) boxes.push({ what: `tag ${l.text}`, box: textBox(l.text, l.lx, l.ly) });
          for (let i = 0; i < boxes.length; i++)
            for (let j = i + 1; j < boxes.length; j++) {
              if (boxes[i].what === 'readout' && boxes[j].what === 'ring') continue; // the marker's own parts
              assert.ok(!overlaps(boxes[i].box, boxes[j].box), `${w}x${h} roi ${JSON.stringify(roi)} tx ${tx} ty ${ty}: ${boxes[i].what} over ${boxes[j].what}`);
            }
          if (r.label) {
            const b = textBox(r.label, r.lx, r.ly);
            assert.ok(b[0] >= 0 && b[2] <= w && b[1] >= 0 && b[3] <= h, 'the ROI label is inside the picture');
            checked++;
          }
        }
      }
    }
  }
  assert.ok(checked > 300, `the ROI label finds a place almost always (${checked})`);
  // with no marker, the label stays inside the region's top-left corner, as before
  const plain = M.buildOverlay({ ...baseInput(), toggles: { crosshair: true, tags: false, boxes: false, roi: true } }).find((x) => x.kind === 'roi');
  assert.equal(plain.label, 'ROI');
  assert.ok(plain.lx >= plain.x && plain.lx < plain.x + 10 && plain.ly > plain.y && plain.ly < plain.y + 20, 'inside the top-left corner');
});

test('7c S12 acceptance (unit form): with the sim camera, pinhole tx/ty lands within 2 px of the projected tag center', (t) => {
  // The marker is placed on the drawn stream (320 x 240) with the widget's FOV (54.5 x 42, the sim's); the outline's
  // center is the det/ pose projected at 640 x 480 and scaled by one half.
  const marker = modelCamera(STREAM.w, STREAM.h);
  const image = modelCamera(LL.w, LL.h);
  const fit = M.fitImage(LL.w, LL.h, STREAM.w, STREAM.h);
  const report = [];
  for (const s of scenes()) {
    const c = M.tagCenter(image, s.obs.det);
    const [cx, cy] = M.toDrawn(fit, c.px, c.py);
    const pin = txTyToPixel(marker, s.obs.txDeg, s.obs.tyDeg, 'pinhole');
    const lin = txTyToPixel(marker, s.obs.txDeg, s.obs.tyDeg, 'linear');
    const ePin = Math.hypot(pin.px - cx, pin.py - cy);
    const eLin = Math.hypot(lin.px - cx, lin.py - cy);
    assert.ok(ePin <= 2, `${s.label}: pinhole off by ${ePin.toFixed(3)} px`);
    report.push(`${s.label}: tx ${s.obs.txDeg.toFixed(2)}, ty ${s.obs.tyDeg.toFixed(2)}, pinhole ${ePin.toFixed(3)} px, linear ${eLin.toFixed(2)} px`);
  }
  assert.equal(report.length, 4);
  t.diagnostic(report.join('; '));
});

// ---- stale rule and toggles ---------------------------------------------------------------------------------------

test('stale rule: hidden while valid is false or the data is 1 s old; shown with no robot clock', () => {
  assert.deepEqual(M.overlayFreshness(false, 20, [1000], 1100), { show: false, reason: 'noTarget' });
  assert.equal(M.overlayFreshness(0, 20, [1000], 1100).show, false);
  assert.deepEqual(M.overlayFreshness(true, 20, [1000], 1100), { show: true, ageMs: 120 });
  // the capture age counts: 30 ms old at capture plus 980 ms since it arrived
  assert.deepEqual(M.overlayFreshness(true, 30, [1000], 1980), { show: false, reason: 'old', ageMs: 1010 });
  // the newest arrival counts (captureAgeMs may be unchanged and so not sent again while the arrays still change)
  assert.equal(M.overlayFreshness(true, 20, [100, 1900, undefined], 2000).show, true);
  // no captureAgeMs: the arrival alone
  assert.equal(M.overlayFreshness(undefined, undefined, [1000], 1999).show, true);
  assert.equal(M.overlayFreshness(undefined, undefined, [1000], 2000).show, false);
  assert.equal(M.OVERLAY_STALE_MS, 1000);
  // unknown age: no robot clock, or nothing arrived yet
  assert.deepEqual(M.overlayFreshness(true, 20, [1000], 0), { show: true });
  assert.deepEqual(M.overlayFreshness(true, 20, [], 5000), { show: true });
  // stale data draws no tags or boxes, but the crosshair and the ROI stay
  const det = scenes()[0].obs.det;
  const box = { cx: 10, cy: 10, w: 4, h: 4, angleDeg: 0 };
  const stale = M.buildOverlay({ ...baseInput(), detections: [det], boxes: [box], tagSize: () => 6.5, fresh: false });
  assert.deepEqual(stale.map((s) => s.kind), ['crosshair', 'roi']);
});

test('toggles: each overlay follows its own toggle, and all off draws nothing', () => {
  const det = scenes()[0].obs.det;
  const box = { cx: 100, cy: 100, w: 40, h: 20, angleDeg: 10 };
  const input = { ...baseInput(), imageW: LL.w, imageH: LL.h, detections: [det], boxes: [box], tagSize: () => 6.5 };
  assert.deepEqual(M.buildOverlay(input).map((s) => s.kind), ['crosshair', 'roi', 'box', 'tag', 'label']);
  const off = { crosshair: false, tags: false, boxes: false, roi: false };
  assert.deepEqual(M.buildOverlay({ ...input, toggles: off }), []);
  for (const k of Object.keys(off)) {
    const kinds = M.buildOverlay({ ...input, toggles: { ...off, [k]: true } }).map((s) => s.kind);
    assert.deepEqual(kinds, { crosshair: ['crosshair'], tags: ['tag', 'label'], boxes: ['box'], roi: ['roi'] }[k], k);
  }
  // the ROI is in percent of the camera image, letterboxed like everything else
  const roi = M.buildOverlay({ ...input, drawW: 400, drawH: 200, toggles: { ...off, roi: true } })[0];
  const f = M.fitImage(LL.w, LL.h, 400, 200);
  near(roi.x, f.ox + 0.25 * LL.w * f.scale, 1e-9);
  near(roi.w, 0.5 * LL.w * f.scale, 1e-9);
  near(roi.h, 0.5 * LL.h * f.scale, 1e-9);
  // an empty picture draws nothing
  assert.deepEqual(M.buildOverlay({ ...input, drawW: 0 }), []);
  assert.equal(M.overlaySummary(M.buildOverlay(input)), 'Tag 20, 1 color box, region of interest');
  // a detection with no id (the adapters' -1 for an SDK cluster): a center mark, no "-1" label, and its own words
  const cluster = M.buildOverlay({ ...input, detections: [{ ...det, id: -1 }], toggles: { ...off, tags: true } });
  assert.deepEqual(cluster.map((s) => s.kind), ['tag']);
  assert.equal(cluster[0].pts, null);
  assert.equal(M.overlaySummary(cluster), '1 detection with no id');
});

// ---- sources and tag sizes ----------------------------------------------------------------------------------------

test('sources: named like the shown camera, else the marker\'s camera, else vision code with no camera of its own', () => {
  const sources = M.overlaySources(['Limelight/det/id', 'Limelight/det/x', 'ColorBlobs/box/cx', 'Front/det/id', 'Other/tx']);
  assert.deepEqual(sources, ['ColorBlobs', 'Front', 'Limelight']);
  assert.equal(M.autoOverlaySource(sources, 'limelight', ['Limelight', 'Front'], 'Limelight'), 'Limelight');
  assert.equal(M.autoOverlaySource(sources, 'Front', ['Limelight', 'Front'], 'Limelight'), 'Front');
  // a webcam with no vision name of its own: the color blobs (no robot camera is named after them), never the Limelight's
  assert.equal(M.autoOverlaySource(sources, 'Webcam 1', ['Limelight', 'Front', 'Webcam 1'], 'Limelight'), 'ColorBlobs');
  assert.equal(M.autoOverlaySource(['Limelight'], 'Webcam 1', ['Limelight', 'Webcam 1'], 'Limelight'), undefined);
  // a robot port or a custom URL: the marker's camera, else the first
  assert.equal(M.autoOverlaySource(sources, undefined, [], 'Limelight'), 'Limelight');
  assert.equal(M.autoOverlaySource(sources, undefined, [], undefined), 'ColorBlobs');
  assert.equal(M.autoOverlaySource([], 'Limelight', ['Limelight'], 'Limelight'), undefined);
  // freshness topics: by role in the camera's group, else the default leaves
  const topics = { 'Cam/ok': { name: 'Cam/ok', type: 'boolean', meta: { role: 'visionValid', group: 'Cam' } } };
  assert.deepEqual(M.freshnessTopics(topics, 'Cam'), { valid: 'Cam/ok', captureAge: 'Cam/captureAgeMs' });
  assert.deepEqual(M.freshnessTopics({}, 'X'), { valid: 'X/valid', captureAge: 'X/captureAgeMs' });
});

test('tag sizes: from the chosen layout, the season field\'s by default; unknown tags have none', () => {
  assert.equal(M.resolveTagLayoutId('', 'biobuzz'), 'biobuzz');
  assert.equal(M.resolveTagLayoutId('', undefined), undefined);
  assert.equal(M.resolveTagLayoutId('decode', 'biobuzz'), 'decode');
  assert.equal(M.tagSizeIn(tagLayout('decode'), 20), 6.5);
  assert.equal(M.tagSizeIn(tagLayout('decode'), 21), 6.5); // no field pose, but a size
  assert.equal(M.tagSizeIn(tagLayout('biobuzz'), 34), 3.25); // a cluster member (the sim's demo tags)
  assert.equal(M.tagSizeIn(tagLayout('decode'), 34), undefined);
  assert.equal(M.tagSizeIn(undefined, 20), undefined);
  assert.ok(M.tagLayoutChoices().some((l) => l.id === 'decode' && l.name === 'DECODE'));
});

test('snapshot marker: the on-screen TargetMarker\'s linear mapping at the snapshot size', () => {
  const p = M.markerPoint(10, -5, LL.hfov, LL.vfov, STREAM.w, STREAM.h);
  const q = txTyToPixel(modelCamera(STREAM.w, STREAM.h), 10, -5, 'linear');
  near(p.px, q.px, 1e-12);
  near(p.py, q.py, 1e-12);
  near(p.px, 160 + (10 / (LL.hfov / 2)) * 160, 1e-9);
});
