// The UI audit's padding-small check (scripts/ui-audit/checks.js) on clamped text, in a real headless browser (layout
// needs one).  A line that -webkit-line-clamp with overflow: hidden (or a plain overflow: hidden box) hides still has a
// line box, but nothing of it is painted, so it is not ink: a card whose last row is a two-line clamp of a longer step
// (the Robot status next step at 4x3 and 5x3) is measured to the lines it shows.  Real small padding is still reported:
// a card with 4 px padding around the same clamp, a clamp without overflow: hidden (it paints the lines after the
// clamp), and a painted step box with 3 px padding.  The rows of a scroll box past its edge stay ink (a log list goes
// on past it), also inside an overflow: hidden wrapper, and a short overflow: hidden box does not cut absolutely placed
// text whose containing block is above it.  Skipped when no Edge or Chrome is installed (UI_AUDIT_BROWSER
// names one).  Nothing is written to disk.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHECKS = fs.readFileSync(path.join(HERE, '..', 'scripts', 'ui-audit', 'checks.js'), 'utf8');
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
let page;

before(async () => {
  if (!EXE) return;
  browser = await puppeteer.launch({ executablePath: EXE, headless: true, args: ['--hide-scrollbars', '--force-color-profile=srgb', '--no-first-run'] });
  page = await browser.newPage();
  await page.setViewport({ width: 800, height: 600, deviceScaleFactor: 1 });
});

after(async () => {
  await browser?.close();
});

/** A step that takes 3 lines at 200 px, so a 2-line clamp hides its last line. */
const STEP = 'Start the robot controller, pick an OpMode, and press Init to see status.';

/**
 * A status card (`.card`, 24 px of bottom padding) whose last row is the step, 20 px a line.  `clamp` is the step's
 * extra CSS and `step` the step row's.  Counted whole, its third line would end about 6 px above the card's inner bottom
 * edge.
 */
function card({ pad = '10px 10px 24px', clamp = '', step = '' } = {}) {
  return `<!doctype html><html><head><style>
    body { margin: 0; padding: 24px; font: 14px/20px Arial, sans-serif; color: #111; background: #fff; }
    .card { width: 200px; padding: ${pad}; border: 1px solid #777; border-radius: 12px; background: #f3f0f8; display: flex; flex-direction: column; gap: 8px; }
    .step { display: flex; gap: 6px; ${step} }
    .text { flex: 1 1 auto; min-width: 0; ${clamp} }
  </style></head><body><div class="card">
    <div class="title">Robot status</div>
    <div class="step"><span class="text" data-audit-allow-truncate title="${STEP}">${STEP}</span></div>
  </div></body></html>`;
}

const CLAMP = 'display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden;';

async function paddingFindings(html) {
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(CHECKS);
  const res = await page.evaluate(() => window.__uiAudit.run({}));
  return res.findings.filter((f) => f.check === 'padding-small');
}

test('the hidden lines of a line clamp with overflow: hidden are not ink', { skip }, async () => {
  const found = await paddingFindings(card({ clamp: CLAMP }));
  assert.deepEqual(
    found.map((f) => `${f.sel}: ${f.detail}`),
    [],
  );
});

test('the hidden lines of a plain overflow: hidden box are not ink', { skip }, async () => {
  const found = await paddingFindings(card({ clamp: 'display: block; height: 40px; overflow: hidden;' }));
  assert.deepEqual(
    found.map((f) => `${f.sel}: ${f.detail}`),
    [],
  );
});

test('the lines a clamp shows still count: 4 px padding around a clamp is reported', { skip }, async () => {
  const found = await paddingFindings(card({ pad: '4px', clamp: CLAMP }));
  assert.equal(found.length, 1);
  assert.match(found[0].sel, /\.card$/);
  assert.match(found[0].detail, /left 4 px/);
  // the bottom is measured to the second line, the last one shown (5 to 7 px, by the font's descent)
  assert.ok(found[0].data.ink.bottom >= 4 && found[0].data.ink.bottom <= 7, `bottom ${found[0].data.ink.bottom} px`);
});

test('a line clamp without overflow: hidden paints the lines after it, so they stay ink', { skip }, async () => {
  const found = await paddingFindings(card({ clamp: 'display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;' }));
  assert.equal(found.length, 1);
  assert.match(found[0].sel, /\.card$/);
  assert.match(found[0].detail, /bottom \d px/);
  assert.ok(found[0].data.ink.bottom > 0 && found[0].data.ink.bottom < 8, `bottom ${found[0].data.ink.bottom} px`);
});

test('a painted step box with real small padding around a clamp is still reported', { skip }, async () => {
  const found = await paddingFindings(card({ clamp: CLAMP, step: 'padding: 3px; min-height: 40px; border-radius: 6px; background: #fde7b0;' }));
  assert.deepEqual(
    found.map((f) => f.sel.split(' > ').pop()),
    ['div.step'],
  );
  assert.match(found[0].detail, /left 3 px/);
});

/** A log card (`.card`, 3 px of bottom padding) whose body is a 60 px scroll box of more rows than it shows. */
function logCard(wrap = false) {
  const rows = Array.from({ length: 8 }, (_, i) => `<div class="row">05:33:2${i} [kinetic] Dashboard connected</div>`).join('');
  const list = `<div class="list">${rows}</div>`;
  return `<!doctype html><html><head><style>
    body { margin: 0; padding: 24px; font: 14px/20px Arial, sans-serif; color: #111; background: #fff; }
    .card { width: 260px; padding: 10px 10px 3px; border: 1px solid #777; border-radius: 12px; background: #f3f0f8; display: flex; flex-direction: column; gap: 8px; }
    .body { overflow: hidden; }
    .list { height: 60px; overflow-y: auto; }
  </style></head><body><div class="card">
    <div class="title">Robot log</div>
    ${wrap ? `<div class="body">${list}</div>` : list}
  </div></body></html>`;
}

test('the rows of a scroll box past its edge stay ink', { skip }, async () => {
  for (const wrap of [false, true]) {
    const found = await paddingFindings(logCard(wrap));
    assert.deepEqual(
      found.map((f) => `${wrap ? 'wrapped' : 'bare'} ${f.sel}: ${f.detail}`),
      [],
    );
  }
});

test('a static overflow: hidden box does not cut absolutely placed text whose containing block is above it', { skip }, async () => {
  // The badge is placed by the card (position: relative), 3 px above its inner bottom edge, so the short static wrapper
  // with overflow: hidden does not clip it: it is painted, and its small padding is real.
  const html = `<!doctype html><html><head><style>
    body { margin: 0; padding: 24px; font: 14px/20px Arial, sans-serif; color: #111; background: #fff; }
    .card { position: relative; width: 200px; height: 80px; padding: 10px; border: 1px solid #777; border-radius: 12px; background: #f3f0f8; }
    .wrap { height: 20px; overflow: hidden; }
    .badge { position: absolute; left: 12px; bottom: 3px; }
  </style></head><body><div class="card">
    <div class="wrap">Robot status<span class="badge">Offline</span></div>
  </div></body></html>`;
  const found = await paddingFindings(html);
  assert.equal(found.length, 1);
  assert.match(found[0].sel, /\.card$/);
  assert.ok(found[0].data.ink.bottom > 0 && found[0].data.ink.bottom < 8, `bottom ${found[0].data.ink.bottom} px`);
});
