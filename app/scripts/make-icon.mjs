// Generates build/icon.png (256x256): a Graphite square with an Iris Light "K" (brand colors, sharp corners, no
// gradient) — no external tools.
// Usage: node scripts/make-icon.mjs [out.png] [size]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] || path.join(here, '..', 'build', 'icon.png');
const S = Number(process.argv[3]) || 256;

// ---------------------------------------------------------------- shapes (in a 0..1 square)
const R = 0.03; // corner radius (the brand uses sharp corners; a hair of rounding keeps the OS icon edge clean)
function inRoundedSquare(x, y) {
  const m = 0.02;
  const cx = Math.min(Math.max(x, m + R), 1 - m - R);
  const cy = Math.min(Math.max(y, m + R), 1 - m - R);
  return (x - cx) ** 2 + (y - cy) ** 2 <= R * R && x >= m && x <= 1 - m && y >= m && y <= 1 - m;
}
function inPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// "K": a vertical stem and two diagonal arms meeting at the stem's middle.
const stem = [[0.29, 0.22], [0.42, 0.22], [0.42, 0.78], [0.29, 0.78]];
const upper = [[0.40, 0.50], [0.62, 0.22], [0.78, 0.22], [0.52, 0.55], [0.40, 0.62]];
const lower = [[0.46, 0.50], [0.56, 0.44], [0.79, 0.78], [0.63, 0.78]];
const inK = (x, y) => inPoly(x, y, stem) || inPoly(x, y, upper) || inPoly(x, y, lower);

// Graphite background, Iris Light letter.
const c1 = [0x1c, 0x21, 0x26];
const c2 = [0x1c, 0x21, 0x26];
const ink = [0xa9, 0x8c, 0xd1];

const px = Buffer.alloc(S * (S * 4 + 1));
const SS = 4; // supersampling per axis
for (let y = 0; y < S; y++) {
  px[y * (S * 4 + 1)] = 0; // filter: none
  for (let x = 0; x < S; x++) {
    let bg = 0;
    let fg = 0;
    for (let sy = 0; sy < SS; sy++)
      for (let sx = 0; sx < SS; sx++) {
        const u = (x + (sx + 0.5) / SS) / S;
        const v = (y + (sy + 0.5) / SS) / S;
        if (inRoundedSquare(u, v)) {
          bg++;
          if (inK(u, v)) fg++;
        }
      }
    const n = SS * SS;
    const t = (x + y) / (2 * S);
    const base = c1.map((a, i) => a + (c2[i] - a) * t);
    const a = fg / Math.max(1, bg);
    const rgb = base.map((c, i) => Math.round(c * (1 - a) + ink[i] * a));
    const o = y * (S * 4 + 1) + 1 + x * 4;
    px[o] = rgb[0];
    px[o + 1] = rgb[1];
    px[o + 2] = rgb[2];
    px[o + 3] = Math.round((bg / n) * 255);
  }
}

// ---------------------------------------------------------------- PNG encoding
const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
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
console.log(`wrote ${out} (${S}x${S}, ${png.length} bytes)`);
