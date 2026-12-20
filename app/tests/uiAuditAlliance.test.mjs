// The UI audit's alliance-color-only rule (FRC plan P17; scripts/ui-audit/checks.js) on small fixtures, in a real
// headless browser: a synthetic color-only mark fails, while the shipped forms pass (the connection bar's alliance
// chip with its word, its icon-only form with a glyph and the word in its name, the Autos page's alliance chip, and
// the Auto Builder's preview buttons with a swatch inside).  Skipped when no Edge or Chrome is installed
// (UI_AUDIT_BROWSER names one).  Nothing is written to disk.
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

const STYLE = `<style>
  body { margin: 0; padding: 24px; font: 14px/1.4 Arial, sans-serif; color: #111; background: #fff; display: flex; gap: 16px; align-items: center; }
  .chip { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border: 2px solid #c62828; border-radius: 8px; background: #fff; color: #111; font: 14px Arial, sans-serif; }
  .chip.blue { border-color: #1565c0; }
  .mark { width: 10px; height: 10px; border-radius: 50%; background: #c62828; }
  .blue .mark { border-radius: 2px; background: #1565c0; }
  .dot { width: 12px; height: 12px; border-radius: 50%; background: #c62828; display: inline-block; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>`;

/** The texts (labels) of the alliance-color-only findings on a page made of `body`. */
async function allianceFindings(body) {
  await page.setContent(`<!doctype html><html><head>${STYLE}</head><body>${body}</body></html>`, { waitUntil: 'load' });
  await page.evaluate(CHECKS);
  const res = await page.evaluate(() => window.__uiAudit.run({}));
  return res.findings.filter((f) => f.check === 'alliance-color-only').map((f) => ({ text: f.text, sev: f.sev, data: f.data }));
}

test('a synthetic color-only mark fails', { skip }, async () => {
  const found = await allianceFindings('<span class="dot" data-alliance="red" title="Alliance"></span><p>Score</p>');
  assert.equal(found.length, 1);
  assert.equal(found[0].sev, 3);
  assert.deepEqual(found[0].data, { alliance: 'red', glyph: false });
});

test('a mark found by its classes with no word fails too, and a word hidden from sight does not count', { skip }, async () => {
  const found = await allianceFindings(
    '<span class="chip pm-alliance blue"><span class="mark"></span><span class="sr">Blue</span></span>',
  );
  assert.equal(found.length, 1);
  assert.equal(found[0].data.alliance, 'blue');
});

test('a glyph without the word in the accessible name fails', { skip }, async () => {
  const found = await allianceFindings('<button class="chip" data-alliance="red" aria-label="Alliance"><span class="mark" data-alliance-glyph></span></button>');
  assert.equal(found.length, 1);
  assert.equal(found[0].data.glyph, true);
});

test('the connection bar chip passes with its word and in its icon-only form', { skip }, async () => {
  const found = await allianceFindings(
    '<button class="chip connbar-alliance red" data-alliance="red" aria-label="Red alliance. Switch to Blue"><span class="mark" data-alliance-glyph aria-hidden="true"></span><span>Red</span></button>' +
      '<button class="chip connbar-alliance blue icon-only" data-alliance="blue" aria-label="Blue alliance. Switch to Red" title="Blue alliance"><span class="mark" data-alliance-glyph aria-hidden="true"></span></button>',
  );
  assert.deepEqual(found, []);
});

test("the Autos page chip and the Auto Builder's preview buttons (a swatch inside a labeled button) pass", { skip }, async () => {
  const found = await allianceFindings(
    '<span class="chip rs-chip rs-alliance red"><span class="dot rs-dot" aria-hidden="true"></span>Red alliance</span>' +
      '<div class="seg ab-alliance"><button class="ab-alliance-red"><span class="dot ab-alliance-swatch ab-swatch-red" aria-hidden="true"></span>Red</button>' +
      '<button class="ab-alliance-blue"><span class="dot ab-alliance-swatch ab-swatch-blue" aria-hidden="true"></span>Blue</button></div>',
  );
  assert.deepEqual(found, []);
});

test('elements without an alliance class or attribute are not marks (a red game piece swatch)', { skip }, async () => {
  const found = await allianceFindings('<span class="dot pm-swatch red"></span><span class="badge red"></span>');
  assert.deepEqual(found, []);
});
