// The UI audit's align-inconsistent check (scripts/ui-audit/checks/spacing.js) on small fixtures, in a real headless browser
// (layout needs one): a full-width button whose label is centered by the button convention (the Device tester's "Hold
// to run" bar) is not a centered row among left-aligned rows, while a painted status box or a plain row that is
// centered among left-aligned rows is still reported.  Also padding-asym: a scroll box's own scrollbar is not padding.
// Skipped when no Edge or Chrome is installed (UI_AUDIT_BROWSER
// names one).  Nothing is written to disk.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { CHECKS } from '../scripts/ui-audit/checks/index.mjs';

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

/** A 15 px line icon, as the app's buttons draw them (components/icons). */
const ICON = '<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4l14 8-14 8z" fill="currentColor"/></svg>';

/** A device card like the tester's: two left-aligned rows above and two under the middle row. */
function card(middle) {
  return `<!doctype html><html><head><style>
    body { margin: 0; padding: 24px; font: 14px/1.4 Arial, sans-serif; color: #111; background: #fff; }
    .card { width: 320px; padding: 14px; border: 1px solid #777; border-radius: 12px; background: #f3f0f8; display: flex; flex-direction: column; gap: 10px; }
    .chips { display: flex; gap: 6px; }
    .chips button { height: 28px; min-width: 44px; border: 1px solid #555; background: #fff; color: #111; border-radius: 8px; }
    .bar { width: 100%; min-height: 46px; border: 0; border-radius: 10px; background: #4b2a8f; color: #fff; font: 700 14px Arial, sans-serif; display: flex; align-items: center; justify-content: center; gap: 8px; }
    .status { padding: 10px 14px; border-radius: 10px; background: #4b2a8f; color: #fff; text-align: center; }
    .plain { text-align: center; }
  </style></head><body><div class="card">
    <div>Power +0.30 for the selected motor</div>
    <div class="chips"><button>-1</button><button>-0.5</button><button>+0.5</button><button>+1</button></div>
    ${middle}
    <div>Last hold: peak 1.3 A, average 1.2 A</div>
    <div>current 1.25 A, velocity 120</div>
  </div></body></html>`;
}

async function alignFindings(html) {
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(CHECKS);
  const res = await page.evaluate(() => window.__uiAudit.run({}));
  return res.findings.filter((f) => f.check === 'align-inconsistent');
}

test('a full-width button with a centered label is not a centered row', { skip }, async () => {
  const found = await alignFindings(card(`<button class="bar" type="button">${ICON} Hold to run</button>`));
  assert.deepEqual(
    found.map((f) => f.text),
    [],
  );
});

test('a painted status box centered among left-aligned rows is still reported', { skip }, async () => {
  const found = await alignFindings(card('<div class="status">Ready to run</div>'));
  assert.equal(found.length, 1);
  assert.match(found[0].text, /Ready to run/);
  assert.equal(found[0].data.kind, 'center');
});

test('the same full-width bar that is not a button is still reported', { skip }, async () => {
  const found = await alignFindings(card(`<div class="bar">${ICON} Hold to run</div>`));
  assert.equal(found.length, 1);
  assert.equal(found[0].data.kind, 'center');
});

test('a plain row centered among left-aligned rows is still reported', { skip }, async () => {
  const found = await alignFindings(card('<div class="plain">Press and hold</div>'));
  assert.equal(found.length, 1);
  assert.match(found[0].text, /Press and hold/);
});

test('a warning whose lines wrap beside its sign is not a centered row; centered lines are', { skip }, async () => {
  // the card is 320 px wide inside: the sign and the gap take 40 px, and 29 letters of 8.4 px end 36 px from the right
  const row = card(`<div style="display: flex; gap: 10px"><span style="flex: 0 0 30px">\u25b2</span><span style="flex: 1; font: 14px/1.4 'Courier New', Courier, monospace">${'x'.repeat(29)}<br>${'x'.repeat(24)}<br>${'x'.repeat(26)}</span></div>`);
  const found = await alignFindings(row);
  assert.deepEqual(found.map((f) => f.text), []);
  const mid = await alignFindings(card('<div style="text-align: center">Press and hold<br>Let go to stop</div>'));
  assert.equal(mid.length, 1);
});

test('a shrink-wrapped button centered by margins is judged as before (no new exemption)', { skip }, async () => {
  const narrow = await alignFindings(card(`<button class="bar" type="button" style="width: 180px; margin: 0 auto">${ICON} Hold to run</button>`));
  const status = await alignFindings(card(`<div class="bar" style="width: 180px; margin: 0 auto">${ICON} Hold to run</div>`));
  // both are painted and measured inside their own padding, exactly as before this exemption: same verdicts
  assert.deepEqual(
    narrow.map((f) => f.data.kind),
    status.map((f) => f.data.kind),
  );
});

test("padding-asym leaves a scroll box's own scrollbar out, and still reports uneven padding beside one", { skip }, async (t) => {
  // puppeteer hides scrollbars in a headless browser: this test needs one that shows them
  const shown = await puppeteer.launch({ executablePath: EXE, headless: true, args: ['--no-first-run'], ignoreDefaultArgs: ['--hide-scrollbars'] });
  t.after(() => shown.close());
  const page = await shown.newPage();
  const run = async (padding, overflow = 'auto') => {
    await page.setContent(
      `<!doctype html><html><head><style>
        body { margin: 0; padding: 24px; font: 14px/1.4 Arial, sans-serif; color: #111; background: #fff; }
        ::-webkit-scrollbar { width: 12px; }
        .list { width: 300px; height: 160px; overflow-y: ${overflow}; border: 1px solid #777; border-radius: 12px; background: #f3f0f8; padding: ${padding}; }
      </style></head><body><div class="list">${'<div>Autonomous</div><div>TeleOp</div>'.repeat(12)}</div></body></html>`,
      { waitUntil: 'load' },
    );
    const bar = await page.evaluate(() => {
      const b = document.querySelector('.list');
      return b.offsetWidth - b.clientWidth - 2;
    });
    await page.evaluate(CHECKS);
    const res = await page.evaluate(() => window.__uiAudit.run({}));
    return { bar, found: res.findings.filter((f) => f.check === 'padding-asym').length };
  };
  assert.deepEqual(await run('8px'), { bar: 12, found: 0 });
  assert.deepEqual(await run('8px 20px 8px 8px'), { bar: 12, found: 1 });
  assert.deepEqual(await run('8px 20px 8px 8px', 'hidden'), { bar: 0, found: 1 });
});
