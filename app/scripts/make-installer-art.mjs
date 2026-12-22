// Generates the installer art (Groundwork product UI guide 7.4, laid out as OpenArena's sidebar, one for one):
//   build/installerSidebar.bmp  164 x 314, 24-bit: the NSIS Welcome and Finish pages (nsis.installerSidebar and
//                               nsis.uninstallerSidebar), in Iris dark: the field is --bg #15101f; the Kinetic mark in
//                               Iris Light #a98cd1, its ink 56 px wide and centered on column 82, its ink ending on row
//                               125, 16 px above the wordmark's cap top, the same gap as OpenArena's mark (rows 70 to
//                               125); "Kinetic" in Archivo 700, 21 px, --text #f5f1fb, centered, its cap top on row 142
//                               and its baseline under row 156, as OpenArena's wordmark; "Groundwork Robotics" in Inter
//                               500, 10 px, --muted #aa9fc2 (7.50:1 on the field), centered on rows 284 to 291, 22 px
//                               above the bottom.  The name only: no Groundwork mark, no caps line, no version
//                               (Groundwork AGENTS.md, decided 2026-12-20).  Square edges, no gradient.  The rows were
//                               measured on OpenArena's shipped beta 2 bitmap (only measured: no OpenArena code is used).
//   build/dmg-background.png    540 x 380 (the dmg window): Iris light --bg #f6f2fb, since Finder draws the icon names in
//                               black, with the name-only credit "Groundwork Robotics" in Inter 500, --muted #5f5378
//                               (6.35:1), at the bottom left.
// The text is set by Chromium (Electron, offscreen) in the bundled fonts of src/assets/fonts, so it matches the app;
// the mark comes from src/components/brand/markGeometry.ts.
// Usage: node scripts/make-installer-art.mjs   (no arguments; rewrites both files)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import electronPath from 'electron';
import { MARK_BOUNDS, MARK_DOT, MARK_JOINS_PATH, MARK_PATH, MARK_STROKE } from '../src/components/brand/markGeometry.ts';
import { GROUNDWORK_NAME, PRODUCT } from '../shared/names.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.join(here, '..');
const build = path.join(app, 'build');
const fonts = pathToFileURL(path.join(app, 'src', 'assets', 'fonts')).href;

/** Iris (styles/brand.css): dark --bg, --text, and --muted, Iris Light, and light --bg and --muted. */
const IRIS_DARK_BG = '#15101f';
const IRIS_DARK_TEXT = '#f5f1fb';
const IRIS_DARK_MUTED = '#aa9fc2';
const IRIS_LIGHT = '#a98cd1';
const IRIS_LIGHT_BG = '#f6f2fb';
const IRIS_LIGHT_MUTED = '#5f5378';

/** The sidebar's geometry (px), measured on OpenArena's beta 2 sidebar (tests/brand/installerArt.test.mjs checks the bitmap). */
const SIDEBAR = {
  w: 164,
  h: 314,
  /** The mark's ink: as wide as OpenArena's 56 px mark, on its column, ending on row 125 (16 px above the cap top). */
  mark: { width: 56, cx: 82, cy: 107 },
  /** The wordmark's line box top (line-height 1), which puts its cap top on row 142. */
  word: { top: 140, size: 21, weight: 700 },
  /** The credit's line box top, which puts its cap top on row 284 and its baseline under row 291. */
  credit: { top: 283, size: 10, weight: 500 },
};

/** The Kinetic mark, its ink exactly `width` wide (MARK_BOUNDS is the logo's outer edge), centered on (cx, cy). */
function kineticMark(color, { width, cx, cy }) {
  const bw = MARK_BOUNDS.x1 - MARK_BOUNDS.x0;
  const bh = MARK_BOUNDS.y1 - MARK_BOUNDS.y0;
  const height = (width * bh) / bw;
  return `<svg viewBox="${MARK_BOUNDS.x0} ${MARK_BOUNDS.y0} ${bw} ${bh}" width="${width}" height="${height}" style="position:absolute;left:${cx - width / 2}px;top:${cy - height / 2}px" aria-hidden="true"><path d="${MARK_PATH}" fill="none" stroke="${color}" stroke-width="${MARK_STROKE}" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${MARK_DOT.cx}" cy="${MARK_DOT.cy}" r="${MARK_DOT.r}" fill="${color}"/><path d="${MARK_JOINS_PATH}" fill="${color}"/></svg>`;
}

const page = (w, h, body, bg) => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Archivo'; font-weight: 600 900; src: url('${fonts}/archivo-800-latin.woff2') format('woff2'); }
@font-face { font-family: 'Inter'; font-weight: 300 700; src: url('${fonts}/inter-400-latin.woff2') format('woff2'); }
html, body { margin: 0; width: ${w}px; height: ${h}px; overflow: hidden; background: ${bg}; }
body { position: relative; -webkit-font-smoothing: antialiased; font-synthesis: none; }
.center { position: absolute; left: 0; right: 0; text-align: center; white-space: nowrap; line-height: 1; }
.word { font-family: 'Archivo'; }
.credit { font-family: 'Inter'; }
</style></head><body>${body}</body></html>`;

const ART = [
  {
    file: 'installerSidebar.bmp',
    w: SIDEBAR.w,
    h: SIDEBAR.h,
    html: page(
      SIDEBAR.w,
      SIDEBAR.h,
      `${kineticMark(IRIS_LIGHT, SIDEBAR.mark)}
       <div class="center word" style="top:${SIDEBAR.word.top}px;font-size:${SIDEBAR.word.size}px;font-weight:${SIDEBAR.word.weight};color:${IRIS_DARK_TEXT}">${PRODUCT}</div>
       <div class="center credit" style="top:${SIDEBAR.credit.top}px;font-size:${SIDEBAR.credit.size}px;font-weight:${SIDEBAR.credit.weight};color:${IRIS_DARK_MUTED}">${GROUNDWORK_NAME}</div>`,
      IRIS_DARK_BG,
    ),
  },
  {
    file: 'dmg-background.png',
    w: 540,
    h: 380,
    html: page(
      540,
      380,
      `<div class="credit" style="position:absolute;left:24px;bottom:20px;height:20px;display:flex;align-items:center;font-size:11px;font-weight:500;white-space:nowrap;color:${IRIS_LIGHT_MUTED}">${GROUNDWORK_NAME}</div>`,
      IRIS_LIGHT_BG,
    ),
  },
];

// ---------------------------------------------------------------- the Electron side (a CommonJS main in a temp folder)
const MAIN = `
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const jobs = JSON.parse(fs.readFileSync(process.env.ART_JOBS, 'utf8'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('disable-lcd-text');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  for (const j of jobs) {
    const win = new BrowserWindow({ width: j.w, height: j.h, show: false, useContentSize: true, frame: false, webPreferences: { offscreen: true } });
    await win.loadFile(j.html);
    await win.webContents.executeJavaScript('document.fonts.ready.then(() => document.fonts.size)');
    await new Promise((r) => setTimeout(r, 300));
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: j.w, height: j.h });
    const size = img.getSize();
    if (size.width !== j.w || size.height !== j.h) throw new Error(j.out + ': captured ' + size.width + 'x' + size.height);
    fs.writeFileSync(j.raw, img.toBitmap());
    win.destroy();
  }
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-art-'));
const jobs = ART.map((a, i) => {
  const html = path.join(tmp, `art${i}.html`);
  fs.writeFileSync(html, a.html);
  return { w: a.w, h: a.h, html, raw: path.join(tmp, `art${i}.raw`), out: a.file };
});
fs.writeFileSync(path.join(tmp, 'main.js'), MAIN);
fs.writeFileSync(path.join(tmp, 'jobs.json'), JSON.stringify(jobs));
const r = spawnSync(electronPath, [path.join(tmp, 'main.js')], { stdio: 'inherit', env: { ...process.env, ART_JOBS: path.join(tmp, 'jobs.json') } });
if (r.status !== 0) process.exit(r.status ?? 1);

// ---------------------------------------------------------------- encoders (BGRA from Chromium -> BMP or PNG)
/** 24-bit bottom-up BMP (what NSIS expects). */
function bmp24(bgra, w, h) {
  const row = Math.ceil((w * 3) / 4) * 4;
  const buf = Buffer.alloc(54 + row * h);
  buf.write('BM', 0, 'latin1');
  buf.writeUInt32LE(buf.length, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(w, 18);
  buf.writeInt32LE(h, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(row * h, 34);
  buf.writeInt32LE(2835, 38);
  buf.writeInt32LE(2835, 42);
  for (let y = 0; y < h; y++) {
    const dst = 54 + (h - 1 - y) * row;
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      buf[dst + x * 3] = bgra[s];
      buf[dst + x * 3 + 1] = bgra[s + 1];
      buf[dst + x * 3 + 2] = bgra[s + 2];
    }
  }
  return buf;
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(b) {
  let c = -1;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** 8-bit RGB PNG. */
async function png(bgra, w, h) {
  const { deflateSync } = await import('node:zlib');
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      const d = y * (w * 3 + 1) + 1 + x * 3;
      raw[d] = bgra[s + 2];
      raw[d + 1] = bgra[s + 1];
      raw[d + 2] = bgra[s];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

for (const j of jobs) {
  const bgra = fs.readFileSync(j.raw);
  const out = path.join(build, j.out);
  fs.writeFileSync(out, j.out.endsWith('.bmp') ? bmp24(bgra, j.w, j.h) : await png(bgra, j.w, j.h));
  console.log(`${path.relative(app, out)}  ${j.w} x ${j.h}`);
}
fs.rmSync(tmp, { recursive: true, force: true });
