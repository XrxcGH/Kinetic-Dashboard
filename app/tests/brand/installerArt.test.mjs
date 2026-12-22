// The installer art (scripts/make-installer-art.mjs), in Iris: the NSIS sidebar is OpenArena's beta 2 sidebar with
// Kinetic's mark and name (the rows measured on OpenArena's bitmap: the wordmark and credit rows one for one, and the
// mark's ink ending 16 px above the cap top, OpenArena's gap), and the name-only credit "Groundwork Robotics"; the
// macOS disk image carries the same credit.  No Groundwork mark and no caps line on either (Groundwork AGENTS.md,
// decided 2026-12-20).  Checked on the committed bitmaps.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(APP, p));
// Iris dark --bg, --text, and --muted, Iris Light, and Iris light --bg and --muted (styles/brand.css).
const FIELD = [0x15, 0x10, 0x1f];
const TEXT = [0xf5, 0xf1, 0xfb];
const MUTED = [0xaa, 0x9f, 0xc2];
const IRIS_LIGHT = [0xa9, 0x8c, 0xd1];
const LIGHT_BG = [0xf6, 0xf2, 0xfb];
const LIGHT_MUTED = [0x5f, 0x53, 0x78];

/** A 24-bit bottom-up BMP as top-down RGB rows. */
function bmp(buf) {
  assert.equal(buf.toString('latin1', 0, 2), 'BM');
  const off = buf.readUInt32LE(10);
  const w = buf.readInt32LE(18);
  const h = buf.readInt32LE(22);
  assert.equal(buf.readUInt16LE(28), 24, '24-bit');
  const row = Math.ceil((w * 3) / 4) * 4;
  const at = (x, y) => {
    const i = off + (h - 1 - y) * row + x * 3;
    return [buf[i + 2], buf[i + 1], buf[i]];
  };
  return { w, h, at };
}

/** The 8-bit RGB PNG the script writes (filter 0 on every row). */
function png(buf) {
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  const idat = [];
  for (let p = 8; p < buf.length; ) {
    const len = buf.readUInt32BE(p);
    if (buf.toString('latin1', p + 4, p + 8) === 'IDAT') idat.push(buf.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const at = (x, y) => {
    const i = y * (w * 3 + 1) + 1 + x * 3;
    return [raw[i], raw[i + 1], raw[i + 2]];
  };
  return { w, h, at };
}

/** The bounding box of the pixels more than 24 from the background in rows y0..y1. */
function ink(img, bg, y0, y1, x0 = 0, x1 = img.w - 1) {
  const box = { top: Infinity, bottom: -1, left: Infinity, right: -1 };
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (Math.max(...img.at(x, y).map((v, k) => Math.abs(v - bg[k]))) <= 24) continue;
      box.top = Math.min(box.top, y);
      box.bottom = Math.max(box.bottom, y);
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x);
    }
  }
  return box;
}

/** The most common color in rows y0..y1 other than `bg`. */
function mainColor(img, bg, y0, y1) {
  const n = new Map();
  for (let y = y0; y <= y1; y++) {
    for (let x = 0; x < img.w; x++) {
      const c = img.at(x, y).join(',');
      if (c !== bg.join(',')) n.set(c, (n.get(c) ?? 0) + 1);
    }
  }
  return [...n].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
}

test("installer sidebar: Iris dark, OpenArena's rows (mark gap, wordmark rows, credit rows)", () => {
  const img = bmp(read('build/installerSidebar.bmp'));
  assert.deepEqual([img.w, img.h], [164, 314]);
  assert.deepEqual(img.at(0, 0), FIELD);
  assert.deepEqual(img.at(163, 313), FIELD);
  // The mark: 56 px wide on OpenArena's mark columns (54 to 109), its ink on rows 88 to 125: it ends on row 125, as
  // OpenArena's mark (rows 70 to 125) does, 16 px above the wordmark's cap top.
  const mark = ink(img, FIELD, 60, 135);
  assert.deepEqual([mark.left, mark.right], [54, 109]);
  assert.deepEqual([mark.top, mark.bottom], [88, 125]);
  assert.deepEqual(mainColor(img, FIELD, 88, 125), IRIS_LIGHT);
  // "Kinetic": cap top on row 142 and baseline under row 156 (the K), centered on 82.5 as OpenArena's wordmark.
  const k = ink(img, FIELD, 136, 165, 40, 62);
  assert.deepEqual([k.top, k.bottom], [142, 156]);
  assert.equal(k.top - mark.bottom - 1, 16, 'a 16 px gap between the mark and the cap top');
  const word = ink(img, FIELD, 136, 165);
  assert.equal((word.left + word.right + 1) / 2, 82.5);
  assert.deepEqual(mainColor(img, FIELD, 141, 157), TEXT);
  // "Groundwork Robotics": rows 284 to 291, columns 30 to 133, as OpenArena's credit; nothing else on the page.
  const credit = ink(img, FIELD, 270, 313);
  assert.deepEqual([credit.top, credit.bottom, credit.left, credit.right], [284, 291, 30, 133]);
  assert.equal(ink(img, FIELD, 0, 59).bottom, -1, 'nothing above the mark');
  assert.equal(ink(img, FIELD, 166, 269).bottom, -1, 'no Groundwork mark or caps line between them');
  // The credit's color is --muted (antialiased small text: its darkest-to-brightest pixels reach the full color).
  const px = [];
  for (let y = 284; y <= 291; y++) for (let x = 30; x <= 133; x++) px.push(img.at(x, y));
  assert.ok(px.some((c) => c.every((v, i) => Math.abs(v - MUTED[i]) <= 2)), 'the credit reaches --muted #aa9fc2');
});

test('installer art: the script uses the Kinetic mark and the name-only credit; both sidebars use the bitmap', () => {
  const src = read('scripts/make-installer-art.mjs').toString();
  assert.match(src, /from '\.\.\/src\/components\/brand\/markGeometry\.ts'/);
  assert.match(src, /GROUNDWORK_NAME/);
  assert.doesNotMatch(src, /groundworkGeometry|GROUNDWORK_LINE|Spline Sans Mono/, 'no Groundwork mark and no caps line');
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.build.nsis.installerSidebar, 'build/installerSidebar.bmp');
  assert.equal(pkg.build.nsis.uninstallerSidebar, 'build/installerSidebar.bmp');
  assert.equal(pkg.build.dmg.background, 'build/dmg-background.png');
});

test('disk image background: Iris light, with one line of text at the bottom left and no mark', () => {
  const img = png(read('build/dmg-background.png'));
  assert.deepEqual([img.w, img.h], [540, 380]);
  assert.deepEqual(img.at(270, 190), LIGHT_BG);
  assert.equal(ink(img, LIGHT_BG, 0, 329).bottom, -1, 'empty above the credit');
  const line = ink(img, LIGHT_BG, 330, 379);
  assert.ok(line.left >= 24 && line.left <= 26, `left edge ${line.left}`);
  assert.ok(line.bottom - line.top + 1 <= 12, `one 11 px text line, no 20 px mark (${line.top} to ${line.bottom})`);
  const px = [];
  for (let y = line.top; y <= line.bottom; y++) for (let x = line.left; x <= line.right; x++) px.push(img.at(x, y));
  assert.ok(px.some((c) => c.every((v, i) => Math.abs(v - LIGHT_MUTED[i]) <= 2)), 'the credit reaches --muted #5f5378');
});
