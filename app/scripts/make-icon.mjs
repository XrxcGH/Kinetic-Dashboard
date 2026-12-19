// Generates build/icon.png: the Kinetic app icon (the "Settled Step" mark in Iris Light on a Graphite rounded tile),
// with no external tools.  The mark's geometry comes from src/components/brand/markGeometry.ts (MARK_PATH, the dot, and
// the round joins), so the icon always matches the app's mark.  Anti-aliased by supersampling a signed distance field of
// the stroked trace, the dot, and the joins.
// Usage: node scripts/make-icon.mjs [out.png] [size] [--mac]   (default build/icon.png, 256)
//   --mac: the same icon on Apple's icon grid (an 824 px body on a 1024 px canvas, the rest transparent), so it is as
//   big as other apps in the Dock and Finder.  build/icon-mac.png is "build/icon-mac.png 1024 --mac" (electron-builder
//   needs at least 512 px for the Mac .icns).
// The icon's layout (a 1024 box, as in the design file): tile x 40 y 40, 944 x 944, corner radius 180; the mark's 256
// box scaled 3x at (128, 128).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { MARK_CENTER_SHIFT, MARK_DOT, MARK_PATH, MARK_STROKE, flatten, markJoins, parsePath } from '../src/components/brand/markGeometry.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const out = args[0] || path.join(here, '..', 'build', 'icon.png');
const S = Number(args[1]) || 256;
const MAC = process.argv.includes('--mac');

const BOX = 1024;
const TILE = { x: 40, y: 40, w: 944, h: 944, r: 180 };
// The 256 mark box sits at 128 in the 1024 tile canvas, shifted so the logo's outer edges are centered in the tile.
const MARK_AT_X = 128 - MARK_CENTER_SHIFT.x * 3;
const MARK_AT_Y = 128 - MARK_CENTER_SHIFT.y * 3;
const MARK_SCALE = 3;
// Apple's grid: the tile's body is 824 of the 1024 canvas, centered.
const GRID = MAC ? 824 / TILE.w : 1;

const graphite = [0x1c, 0x21, 0x26];
const iris = [0xa9, 0x8c, 0xd1];

// ---------------------------------------------------------------- distance fields (mark units, a 256 box)
const W = MARK_STROKE / 2;
const trace = flatten(parsePath(MARK_PATH), 256);
/** The joins as polygons: each arc (sampled) from the dot to the trace's edge, then the foot, then the dot's center. */
const joinPolys = markJoins(MARK_PATH).joins.map((j) => {
  const a0 = Math.atan2(j.onDot[1] - j.center[1], j.onDot[0] - j.center[0]);
  let da = Math.atan2(j.onTrace[1] - j.center[1], j.onTrace[0] - j.center[0]) - a0;
  while (da > Math.PI) da -= 2 * Math.PI;
  while (da < -Math.PI) da += 2 * Math.PI;
  const pts = [];
  for (let i = 0; i <= 64; i++) pts.push([j.center[0] + j.radius * Math.cos(a0 + (da * i) / 64), j.center[1] + j.radius * Math.sin(a0 + (da * i) / 64)]);
  pts.push(j.foot, [MARK_DOT.cx, MARK_DOT.cy]);
  return pts;
});

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

// A grid of 8-unit cells, each listing the trace segments within FAR of it, so a sample tests only nearby segments.
const CELL = 8;
const FAR = W + 12;
const NC = Math.ceil(256 / CELL);
const cells = Array.from({ length: NC * NC }, () => []);
for (let i = 1; i < trace.length; i++) {
  const [ax, ay] = trace[i - 1];
  const [bx, by] = trace[i];
  const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - FAR) / CELL));
  const x1 = Math.min(NC - 1, Math.floor((Math.max(ax, bx) + FAR) / CELL));
  const y0 = Math.max(0, Math.floor((Math.min(ay, by) - FAR) / CELL));
  const y1 = Math.min(NC - 1, Math.floor((Math.max(ay, by) + FAR) / CELL));
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) cells[cy * NC + cx].push(i);
}

function polySigned(px, py, pts) {
  let d = Infinity;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    d = Math.min(d, segDist(px, py, xj, yj, xi, yi));
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside ? -d : d;
}

/** Signed distance to the mark (negative inside), exact near its outline, capped far from it. */
function markSd(x, y) {
  let sd = Math.hypot(x - MARK_DOT.cx, y - MARK_DOT.cy) - MARK_DOT.r;
  const cx = Math.floor(x / CELL);
  const cy = Math.floor(y / CELL);
  if (cx >= 0 && cy >= 0 && cx < NC && cy < NC) {
    let d = FAR;
    for (const i of cells[cy * NC + cx]) d = Math.min(d, segDist(x, y, trace[i - 1][0], trace[i - 1][1], trace[i][0], trace[i][1]));
    sd = Math.min(sd, d - W);
  } else sd = Math.min(sd, FAR - W);
  if (Math.abs(x - MARK_DOT.cx) < 80 && Math.abs(y - MARK_DOT.cy) < 80) for (const p of joinPolys) sd = Math.min(sd, polySigned(x, y, p));
  return sd;
}

/** Signed distance to the rounded tile (icon units). */
function tileSd(x, y) {
  const hx = TILE.w / 2;
  const hy = TILE.h / 2;
  const qx = Math.abs(x - (TILE.x + hx)) - (hx - TILE.r);
  const qy = Math.abs(y - (TILE.y + hy)) - (hy - TILE.r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - TILE.r;
}

// ---------------------------------------------------------------- raster
const SS = S >= 512 ? 3 : 4; // samples per axis
const n = SS * SS;
const unit = BOX / S / GRID; // icon units per pixel
const pitch = unit / SS; // icon units per sample
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const px = Buffer.alloc(S * (S * 4 + 1));
for (let y = 0; y < S; y++) {
  px[y * (S * 4 + 1)] = 0; // filter: none
  for (let x = 0; x < S; x++) {
    let tile = 0;
    let mark = 0;
    for (let sy = 0; sy < SS; sy++)
      for (let sx = 0; sx < SS; sx++) {
        // Canvas pixel -> icon units (undoing Apple's grid inset about the center).
        const u = BOX / 2 + (((x + (sx + 0.5) / SS) / S) * BOX - BOX / 2) / GRID;
        const v = BOX / 2 + (((y + (sy + 0.5) / SS) / S) * BOX - BOX / 2) / GRID;
        const t = clamp01(0.5 - tileSd(u, v) / pitch);
        if (t === 0) continue;
        tile += t;
        const m = clamp01(0.5 - (markSd((u - MARK_AT_X) / MARK_SCALE, (v - MARK_AT_Y) / MARK_SCALE) * MARK_SCALE) / pitch);
        mark += t * m;
      }
    const a = tile > 0 ? mark / tile : 0;
    const o = y * (S * 4 + 1) + 1 + x * 4;
    for (let i = 0; i < 3; i++) px[o + i] = Math.round(graphite[i] * (1 - a) + iris[i] * a);
    px[o + 3] = Math.round((tile / n) * 255);
  }
}

// ---------------------------------------------------------------- PNG encoding
const CRC = new Int32Array(256).map((_, k) => {
  let c = k;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0);
ihdr.writeUInt32BE(S, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(px, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, png);
console.log(`wrote ${out} (${S}x${S}${MAC ? ', Apple grid' : ''}, ${png.length} bytes)`);
