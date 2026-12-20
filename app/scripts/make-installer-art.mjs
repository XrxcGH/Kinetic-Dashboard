// Generates the installer art (Groundwork product UI guide 7.4, adapted for Kinetic):
//   build/installerSidebar.bmp  164 x 314, 24-bit: the NSIS Welcome and Finish pages (nsis.installerSidebar and
//                               nsis.uninstallerSidebar).  Graphite field, "Kinetic" in Archivo 800 Paper near the top,
//                               and at the bottom the Groundwork mark in Paper at 24 px over "A GROUNDWORK" and
//                               "ROBOTICS PROJECT" (two lines: one is 239 px, wider than the bitmap) in Spline Sans Mono
//                               caps, 0.15em, #b3ada4 (7.28:1 on Graphite).  Square edges, no gradient.
//   build/dmg-background.png    540 x 380 (the dmg window): Paper, since Finder draws the icon names in black, with the
//                               same credit in Graphite and #575d63 at the bottom left.
// The text is set by Chromium (Electron, offscreen) in the bundled fonts of src/assets/fonts, so it matches the app;
// the mark comes from src/components/brand/groundworkGeometry.ts.
// Usage: node scripts/make-installer-art.mjs   (no arguments; rewrites both files)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import electronPath from 'electron';
import { GW_PATHS, GW_STROKE, GW_VIEWBOX } from '../src/components/brand/groundworkGeometry.ts';
import { GROUNDWORK_LINE, PRODUCT } from '../shared/names.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.join(here, '..');
const build = path.join(app, 'build');
const fonts = pathToFileURL(path.join(app, 'src', 'assets', 'fonts')).href;

const GRAPHITE = '#1c2126';
const PAPER = '#f7f4ef';
const MUTED_DARK = '#b3ada4';
const MUTED_LIGHT = '#575d63';

const mark = (color, size) =>
  `<svg viewBox="${GW_VIEWBOX}" width="${size}" height="${size}" aria-hidden="true"><g stroke="${color}" stroke-width="${GW_STROKE}" stroke-linecap="butt" fill="none">${GW_PATHS.map((d) => `<path d="${d}"/>`).join('')}</g></svg>`;

// "A GROUNDWORK ROBOTICS PROJECT" broken after its second word.
const words = GROUNDWORK_LINE.split(' ');
const lineA = words.slice(0, 2).join(' ');
const lineB = words.slice(2).join(' ');

const page = (w, h, body, bg) => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Archivo'; font-weight: 800; src: url('${fonts}/archivo-800-latin.woff2') format('woff2'); }
@font-face { font-family: 'Spline Sans Mono'; font-weight: 300 700; src: url('${fonts}/spline-sans-mono-400-latin.woff2') format('woff2'); }
html, body { margin: 0; width: ${w}px; height: ${h}px; overflow: hidden; background: ${bg}; }
body { position: relative; -webkit-font-smoothing: antialiased; }
.word { position: absolute; font-family: 'Archivo'; font-weight: 800; letter-spacing: -0.02em; line-height: 1; }
.gw { position: absolute; display: flex; flex-direction: column; gap: 8px; }
.gw svg { display: block; }
.line { font-family: 'Spline Sans Mono'; font-weight: 500; letter-spacing: 0.15em; line-height: 1.4; text-transform: uppercase; white-space: nowrap; }
</style></head><body>${body}</body></html>`;

const ART = [
  {
    file: 'installerSidebar.bmp',
    w: 164,
    h: 314,
    html: page(
      164,
      314,
      `<div class="word" style="left:16px;top:28px;font-size:30px;color:${PAPER}">${PRODUCT}</div>
       <div class="gw" style="left:16px;bottom:16px">${mark(PAPER, 24)}<div class="line" style="font-size:10px;color:${MUTED_DARK}">${lineA}<br>${lineB}</div></div>`,
      GRAPHITE,
    ),
  },
  {
    file: 'dmg-background.png',
    w: 540,
    h: 380,
    html: page(
      540,
      380,
      `<div class="gw" style="left:24px;bottom:20px;flex-direction:row;align-items:center;gap:10px">${mark(GRAPHITE, 20)}<div class="line" style="font-size:11px;color:${MUTED_LIGHT}">${GROUNDWORK_LINE}</div></div>`,
      PAPER,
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
