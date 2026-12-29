// The UI audit's popover-cut check (scripts/ui-audit/checks/popovers.js) in a real headless browser: an open menu or
// popover that a side bar or the page area's edge hides is reported, one with room is not.  Skipped when no Edge or
// Chrome is installed (UI_AUDIT_BROWSER names one).  Run: npm test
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
  browser = await puppeteer.launch({ executablePath: EXE, headless: true, args: ['--no-first-run'] });
  page = await browser.newPage();
  await page.setViewport({ width: 800, height: 600, deviceScaleFactor: 1 });
});
after(async () => {
  await browser?.close();
});

async function found(pop) {
  await page.setContent(
    `<!doctype html><body style="margin:0;font:14px Arial;display:flex;height:600px">
      <nav class="nav" style="width:200px;position:relative;z-index:5;background:#ddd">Pages</nav>
      <main style="flex:1;overflow:auto;position:relative"><div ${pop}><button>INIT</button> <button>START</button></div></main></body>`,
    { waitUntil: 'load' },
  );
  await page.evaluate(CHECKS);
  const res = await page.evaluate(() => window.__uiAudit.run({}));
  return res.findings.filter((f) => f.check === 'popover-cut').length;
}

test('a popover that is cut at the side bar, or under it, is reported', { skip }, async () => {
  assert.equal(await found('role="dialog" style="position:absolute;left:-80px;top:40px;width:300px"'), 1, 'cut by the page area');
  assert.equal(await found('role="menu" style="position:fixed;left:120px;top:40px;width:300px"'), 1, 'under the side bar');
  assert.equal(await found('role="menu" style="position:fixed;left:600px;top:40px;width:300px"'), 1, 'past the window');
  assert.equal(await found('role="dialog" style="position:absolute;left:20px;top:40px;width:300px"'), 0, 'with room');
  assert.equal(await found('role="dialog" style="width:300px"'), 0, 'part of the page');
});