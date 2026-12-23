// The UI audit's canvas-label-on-line check (scripts/ui-audit/checks/canvas-labels.js) on a real canvas in headless Edge or Chrome,
// with prelude.js recording the drawing and the checks' clip layer (__kineticAuditClips, installed after the prelude as
// the audit does) noting each line's clip region: a line the canvas clips at the plot's edge (a chart's sample before
// its window, under the y labels) is not reported, while a line that really crosses a label is, inside the clip, after
// restore() lifts the clip, and after a width assignment clears it.  Skipped when no Edge or Chrome is installed
// (UI_AUDIT_BROWSER names one).  Nothing is written to disk.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { CHECKS } from '../scripts/ui-audit/checks/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const AUDIT = path.join(HERE, '..', 'scripts', 'ui-audit');
const PRELUDE = fs.readFileSync(path.join(AUDIT, 'prelude.js'), 'utf8');
const EXE = [
  process.env.UI_AUDIT_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]
  .filter(Boolean)
  .find((p) => fs.existsSync(p));
const skip = EXE ? false : 'no Edge or Chrome found (set UI_AUDIT_BROWSER to one)';

let browser;

before(async () => {
  if (!EXE) return;
  browser = await puppeteer.launch({ executablePath: EXE, headless: true, args: ['--hide-scrollbars', '--force-color-profile=srgb', '--no-first-run'] });
});

after(async () => {
  await browser?.close();
});

/** The cfg prelude.js takes (only its canvas registry matters here). */
const CFG = { theme: 'dark', scale: 1, accent: null, host: 'localhost', port: 5899, basePort: '', showPages: [], startPage: 'dashboard' };

/**
 * A fresh page with one 400x200 canvas, the prelude and the clip layer installed in the audit's order, then `draw`
 * (source of a function of the 2D context) run on it.  Returns the canvas-label-on-line findings.  A new tab each time:
 * setContent keeps the window, and the hooks installed twice would wrap each other in the wrong order.
 */
async function lineFindings(draw) {
  const page = await browser.newPage();
  try {
    return await findingsOn(page, draw);
  } finally {
    await page.close();
  }
}

async function findingsOn(page, draw) {
  await page.setViewport({ width: 600, height: 400, deviceScaleFactor: 1 });
  await page.setContent('<!doctype html><html><body style="margin:20px;background:#fff"><canvas id="c" width="400" height="200" style="width:400px;height:200px" aria-label="Test chart"></canvas></body></html>', {
    waitUntil: 'load',
  });
  await page.evaluate(`${PRELUDE}\n;__kineticAuditPrelude(${JSON.stringify(CFG)});\n${CHECKS}\n;__kineticAuditClips();`);
  await page.evaluate(`(${draw})(document.getElementById('c').getContext('2d'))`);
  const res = await page.evaluate(() => window.__uiAudit.run({}));
  return res.findings.filter((f) => f.check === 'canvas-label-on-line');
}

/**
 * A chart in the TimeChart shape: a y label "10" in the gutter left of the plot (x 40 to 400), the plot clipped to its
 * rounded well, and a flat line at the label's height.  `from` is the line's first x; `clip` turns the clip off.
 */
const chart = (from, clip = true) => `(ctx) => {
  ctx.clearRect(0, 0, 400, 200);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(48, 1);
  ctx.arcTo(399, 1, 399, 180, 8);
  ctx.arcTo(399, 180, 40, 180, 8);
  ctx.arcTo(40, 180, 40, 1, 8);
  ctx.arcTo(40, 1, 399, 1, 8);
  ctx.closePath();
  ${clip ? 'ctx.clip();' : ''}
  ctx.strokeStyle = '#0055cc';
  ctx.lineWidth = 1.75;
  ctx.beginPath();
  ctx.moveTo(${from}, 100);
  ctx.lineTo(220, 100);
  ctx.lineTo(399, 60);
  ctx.stroke();
  ctx.restore();
  ctx.font = '11px monospace';
  ctx.fillStyle = '#333333';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText('10', 33, 100);
}`;

test('a line clipped at the plot edge does not cross the y label beside it', { skip }, async () => {
  assert.deepEqual(await lineFindings(chart(5)), [], 'the part under the label is clipped away');
});

test('the same line without the clip is reported (the check still works)', { skip }, async () => {
  const found = await lineFindings(chart(5, false));
  assert.equal(found.length, 1);
  assert.equal(found[0].text, '10');
});

test('a line that crosses a label inside the clip is reported', { skip }, async () => {
  const found = await lineFindings(`(ctx) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(40, 1, 359, 179);
    ctx.clip();
    ctx.font = '11px monospace';
    ctx.fillStyle = '#333333';
    ctx.fillText('inside', 100, 50);
    ctx.strokeStyle = '#0055cc';
    ctx.beginPath();
    ctx.moveTo(60, 46);
    ctx.lineTo(300, 46);
    ctx.stroke();
    ctx.restore();
  }`);
  assert.equal(found.length, 1);
  assert.equal(found[0].text, 'inside');
});

test('restore() lifts the clip: a later line across the gutter label is reported', { skip }, async () => {
  const found = await lineFindings(`(ctx) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(40, 1, 359, 179);
    ctx.clip();
    ctx.restore();
    ctx.strokeStyle = '#0055cc';
    ctx.beginPath();
    ctx.moveTo(5, 100);
    ctx.lineTo(220, 100);
    ctx.stroke();
    ctx.font = '11px monospace';
    ctx.fillStyle = '#333333';
    ctx.textBaseline = 'middle';
    ctx.fillText('10', 20, 100);
  }`);
  assert.equal(found.length, 1);
});

test('a width assignment clears the clip, as it clears the context', { skip }, async () => {
  const found = await lineFindings(`(ctx) => {
    ctx.beginPath();
    ctx.rect(40, 1, 359, 179);
    ctx.clip();
    ctx.canvas.width = 400;
    ctx.strokeStyle = '#0055cc';
    ctx.beginPath();
    ctx.moveTo(5, 100);
    ctx.lineTo(220, 100);
    ctx.stroke();
    ctx.font = '11px monospace';
    ctx.fillStyle = '#333333';
    ctx.textBaseline = 'middle';
    ctx.fillText('10', 20, 100);
  }`);
  assert.equal(found.length, 1);
});

test('nested clips cut each other; a clip(Path2D) leaves lines uncut', { skip }, async () => {
  // the second clip starts at x 200, right of the label at x 30: nothing of the line is drawn under the label
  const nested = await lineFindings(`(ctx) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, 400, 200);
    ctx.clip();
    ctx.beginPath();
    ctx.rect(200, 0, 200, 200);
    ctx.clip();
    ctx.strokeStyle = '#0055cc';
    ctx.beginPath();
    ctx.moveTo(5, 100);
    ctx.lineTo(399, 100);
    ctx.stroke();
    ctx.restore();
    ctx.font = '11px monospace';
    ctx.textBaseline = 'middle';
    ctx.fillText('label', 30, 100);
  }`);
  assert.deepEqual(nested, []);
  const path2d = await lineFindings(`(ctx) => {
    ctx.save();
    const p = new Path2D();
    p.rect(200, 0, 200, 200);
    ctx.clip(p);
    ctx.strokeStyle = '#0055cc';
    ctx.beginPath();
    ctx.moveTo(5, 100);
    ctx.lineTo(399, 100);
    ctx.stroke();
    ctx.restore();
    ctx.font = '11px monospace';
    ctx.textBaseline = 'middle';
    ctx.fillText('label', 30, 100);
  }`);
  assert.equal(path2d.length, 1, 'an unknown clip shape: the line is checked whole, as before');
});

test('the audit installs the clip layer right after the prelude, before the app loads', () => {
  const src = fs.readFileSync(path.join(AUDIT, 'browser.mjs'), 'utf8');
  assert.match(src, /evaluateOnNewDocument\(`\$\{PRELUDE\}\\n;__kineticAuditPrelude\(\$\{JSON\.stringify\(cfg\)\}\);\\n\$\{CHECKS\}\\n;__kineticAuditClips\(\);`\)/);
});
