// The UI audit's alliance-color-only rule (FRC plan P17; scripts/ui-audit/checks.js) on small fixtures, in a real
// headless browser: a synthetic color-only mark fails, while the shipped forms pass (the connection bar's alliance
// chip with its word, its icon-only form with a glyph and the word in its name, the Autos page's alliance chip, the
// Auto Builder's preview buttons, and the Practice alliance picker, all drawn as the shared AllianceBadge with its own
// stylesheet, components/AllianceBadge.css).  Skipped when no Edge or Chrome is installed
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

const BADGE_CSS = fs.readFileSync(path.join(HERE, '..', 'src', 'components', 'AllianceBadge.css'), 'utf8');
/** components/AllianceBadge.tsx's markup: the glyph, then the word unless icon-only (then, with no host mark, a name). */
const badge = (a, { word = a === 'red' ? 'Red' : 'Blue', iconOnly = false, inMark = false, cls = '' } = {}) =>
  `<span class="alliance-badge ${a}${cls ? ` ${cls}` : ''}"${inMark ? '' : ` data-alliance="${a}"`}` +
  `${iconOnly && !inMark ? ` role="img" aria-label="${a === 'red' ? 'Red' : 'Blue'} alliance"` : ''}>` +
  '<span class="alliance-badge-glyph" data-alliance-glyph aria-hidden="true"></span>' +
  (iconOnly ? '' : `<span class="alliance-badge-word">${word}</span>`) +
  '</span>';

const STYLE = `<style>
  :root { --route-red: #c62828; --route-blue: #1565c0; }
  ${BADGE_CSS}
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
    `<button class="chip connbar-alliance red" data-alliance="red" aria-label="Red alliance. Switch to Blue">${badge('red', { inMark: true })}</button>` +
      `<button class="chip connbar-alliance blue icon-only" data-alliance="blue" aria-label="Blue alliance. Switch to Red" title="Blue alliance">${badge('blue', { inMark: true, iconOnly: true })}</button>`,
  );
  assert.deepEqual(found, []);
});

test("the Autos page chip, the Auto Builder's preview buttons, and the Practice alliance picker pass", { skip }, async () => {
  const found = await allianceFindings(
    badge('red', { word: 'Red alliance', cls: 'chip rs-chip rs-alliance' }) +
      `<div class="seg ab-alliance"><button class="ab-alliance-red">${badge('red', { inMark: true })}</button>` +
      `<button class="ab-alliance-blue">${badge('blue', { inMark: true })}</button></div>` +
      `<div class="seg"><button>${badge('red', { cls: 'pm-alliance-badge' })}</button><button>${badge('blue', { cls: 'pm-alliance-badge' })}</button></div>`,
  );
  assert.deepEqual(found, []);
});

test('an icon-only badge on its own passes by its name; its glyph with no word and no name fails', { skip }, async () => {
  assert.deepEqual(await allianceFindings(badge('blue', { iconOnly: true })), []);
  const found = await allianceFindings('<span class="alliance-badge blue" data-alliance="blue"><span class="alliance-badge-glyph" data-alliance-glyph aria-hidden="true"></span></span>');
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].data, { alliance: 'blue', glyph: true });
});

test('elements without an alliance class or attribute are not marks (a red game piece swatch)', { skip }, async () => {
  const found = await allianceFindings('<span class="dot pm-swatch red"></span><span class="badge red"></span>');
  assert.deepEqual(found, []);
});
