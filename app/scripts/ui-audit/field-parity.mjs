// Field drawing parity check (CONTROLLERS-SPEC section 8.3, task T9a).  Two parts, both against a running Vite dev
// server (and, for the capture, the robot simulator):
//
//   1. Capture: opens the Dashboard, Autos & Field, and Auto Builder (example autos) pages in headless Chrome or Edge
//      at 1024, 1366, and 1920 px wide, in the dark and light themes, and records what the field canvases drew: every
//      canvas item the UI audit's registry holds (globalThis.__kineticCanvasText, scripts/ui-audit/prelude.js) on a canvas that drew a `field:`
//      item, rounded to 1 CSS px.  The report key is `field` (only the items whose src starts with `field:`, the T9a
//      acceptance list); `all` adds every other item on those canvases (route badges and labels, the legend, filled
//      shapes, stroked lines) for a stricter check.  Save it with --capture before a change and compare with --compare
//      after it: the lists must be equal.
//   2. Parity: calls window.__kineticFieldParity(theme) (src/field/fieldParity.dev.ts, dev builds only), which draws
//      one fixture route through the widget path and the export path into two canvases, and fails unless the two
//      Placer.placedBoxes() lists are equal, in the ink and paper export themes.
//
//   node scripts/ui-audit/field-parity.mjs [--base http://localhost:5180] [--sim ws://localhost:5810/ws]
//        [--browser PATH] [--capture FILE] [--compare FILE] [--parity] [--route NAME] [--settle MS]
//
// With neither --capture nor --compare, the capture runs and only prints its totals.  The capture sets the sim's
// "Auto/Route" chooser to --route (default self_anchor_shoot_park) and "Auto/Alliance" to RED first, so the planned
// route is the same in every run; start the simulator fresh with no OpMode running (the robot then stands still).
// Exit code 0 = equal (or capture only), 1 = a difference, 2 = could not run.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : def;
};
if (flag('help') || flag('h')) {
  // the comment block at the top of this file
  const lines = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split(/\r?\n/);
  console.log(lines.slice(0, lines.findIndex((l) => !l.startsWith('//'))).join('\n'));
  process.exit(0);
}
const BASE = opt('base', process.env.UI_AUDIT_BASE || 'http://localhost:5180').replace(/\/$/, '');
const SIM = opt('sim', process.env.UI_AUDIT_SIM || 'ws://localhost:5810/ws');
const CAPTURE = opt('capture', '');
const COMPARE = opt('compare', '');
const PARITY = flag('parity');
const ROUTE = opt('route', 'self_anchor_shoot_park');
const SETTLE_MS = parseInt(opt('settle', '900'), 10);
const DO_CAPTURE = !!CAPTURE || !!COMPARE || !PARITY;
const BROWSERS = [
  opt('browser', process.env.UI_AUDIT_BROWSER || ''),
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const SIZES = [
  [1024, 640],
  [1366, 768],
  [1920, 1080],
];
const THEMES = ['dark', 'light'];
const PAGES = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'autos', label: 'Autos & Field' },
  // the editor with the example autos open (the first-run card's "Start with example autos", as the UI audit does)
  { id: 'autobuilder', label: 'Auto Builder', examples: true },
];

const simUrl = new URL(SIM.replace(/^ws/, 'http'));
const PRELUDE = fs.readFileSync(path.join(HERE, 'prelude.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[field-parity]', ...a);

/** Sends one SetCmd to the simulator and waits for its result (or a short timeout). */
function simSet(name, value) {
  return new Promise((resolve) => {
    let ws;
    const timer = setTimeout(() => {
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
      resolve(false);
    }, 4000);
    try {
      ws = new WebSocket(SIM);
    } catch {
      clearTimeout(timer);
      resolve(false);
      return;
    }
    ws.onerror = () => {
      clearTimeout(timer);
      resolve(false);
    };
    ws.onopen = () => ws.send(JSON.stringify({ t: 'set', name, value, req: 7 }));
    ws.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.t === 'result' && m.re === 7) {
        clearTimeout(timer);
        ws.close();
        resolve(!!m.ok);
      }
    };
  });
}

/** Runs in the page: the items of every canvas that drew a field: item, in CSS px, rounded, as sorted lines. */
function readFieldCanvases() {
  const reg = globalThis.__kineticCanvasText || {};
  const out = [];
  const canvases = [...document.querySelectorAll('canvas[data-audit-id]')].filter((c) => {
    const r = c.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && !c.closest('[aria-hidden="true"]');
  });
  canvases.sort((a, b) => {
    const ra = a.getBoundingClientRect();
    const rb = b.getBoundingClientRect();
    return ra.top - rb.top || ra.left - rb.left;
  });
  let n = 0;
  for (const c of canvases) {
    const e = reg[c.dataset.auditId];
    if (!e || !e.items.some((it) => String(it.src || '').startsWith('field:'))) continue;
    const r = c.getBoundingClientRect();
    const k = c.width / r.width || 1;
    const R = (v) => Math.round((v ?? 0) / k);
    const fmt = (it) =>
      [
        it.kind,
        it.src,
        it.text ?? '',
        R(it.x),
        R(it.y),
        R(it.w),
        R(it.h),
        it.x2 != null ? R(it.x2) : '',
        it.y2 != null ? R(it.y2) : '',
        it.a != null ? Math.round(it.a * 100) : '',
      ].join('|');
    const all = e.items.map(fmt).sort();
    const field = e.items.filter((it) => String(it.src || '').startsWith('field:')).map(fmt).sort();
    out.push({ canvas: n++, size: `${Math.round(r.width)}x${Math.round(r.height)}`, field, all });
  }
  return out;
}

async function launch() {
  const exe = BROWSERS.find((p) => fs.existsSync(p));
  if (!exe) throw new Error('No Chrome or Edge found; pass --browser PATH.');
  return puppeteer.launch({
    executablePath: exe,
    headless: true,
    defaultViewport: null,
    args: ['--hide-scrollbars', '--force-color-profile=srgb', '--font-render-hinting=none', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--no-first-run'],
  });
}

async function openPage(browser, theme, vw, vh, startPage) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.setViewport({ width: vw, height: vh, deviceScaleFactor: 1 });
  const cfg = { theme, scale: 1, colors: null, host: simUrl.hostname, port: parseInt(simUrl.port || '5810', 10), basePort: new URL(BASE).port, showPages: [], startPage };
  await page.evaluateOnNewDocument(`${PRELUDE}\n;__kineticAuditPrelude(${JSON.stringify(cfg)});`);
  await page.goto(BASE, { waitUntil: 'load', timeout: 30000 });
  await page.waitForSelector('nav.nav .nav-item', { timeout: 20000 });
  return { context, page };
}

/** Reads the field canvases until two reads SETTLE_MS apart are equal (animations and the readout have settled). */
async function stableRead(page) {
  let last = null;
  for (let i = 0; i < 12; i++) {
    await sleep(SETTLE_MS);
    const now = await page.evaluate(readFieldCanvases);
    const key = JSON.stringify(now);
    if (last === key && now.length) return now;
    last = key;
  }
  return JSON.parse(last ?? '[]');
}

async function capture(browser) {
  const ok1 = await simSet('Auto/Route', ROUTE);
  const ok2 = await simSet('Auto/Alliance', 'RED');
  if (!ok1 || !ok2) log(`warning: could not set the route chooser on ${SIM} (route ${ok1 ? 'set' : 'not set'}, alliance ${ok2 ? 'set' : 'not set'})`);
  const report = { base: BASE, sim: SIM, route: ROUTE, combos: {} };
  for (const theme of THEMES)
    for (const [vw, vh] of SIZES)
      for (const p of PAGES) {
        const { context, page } = await openPage(browser, theme, vw, vh, p.id);
        try {
          // wait for the robot connection (the sim's pose and route), then for the page
          await page
            .waitForFunction(() => [...document.querySelectorAll('header button, .connbar button')].some((b) => b.textContent.trim() === 'Disconnect') && !/connecting|not connected/i.test(document.querySelector('.connbar-status')?.textContent || ''), { timeout: 15000 })
            .catch(() => log(`warning: not connected (${theme} ${vw}x${vh} ${p.id})`));
          await page.waitForFunction((label) => document.querySelector('main.page')?.getAttribute('aria-label') === label, { timeout: 8000 }, p.label).catch(() => {});
          if (p.examples) {
            await page.waitForSelector('.ab-firstrun, .ab-page .ab-toolbar', { timeout: 10000 }).catch(() => {});
            await page.evaluate(() => [...document.querySelectorAll('.ab-firstrun .ab-option')].find((x) => x.querySelector('.ab-option-title')?.textContent.trim() === 'Start with example autos')?.click());
            await page.waitForSelector('.ab-page canvas.ab-canvas-surface', { timeout: 10000 }).catch(() => log(`warning: no Auto Builder canvas (${theme} ${vw}x${vh})`));
          }
          const key = `${p.id}|${theme}|${vw}x${vh}`;
          const canv = await stableRead(page);
          report.combos[key] = canv;
          log(key, canv.map((c) => `canvas ${c.canvas} ${c.size}: ${c.field.length} field items, ${c.all.length} items`).join('; ') || 'no field canvas');
        } finally {
          await context.close();
        }
      }
  return report;
}

function compare(a, b) {
  let diffs = 0;
  const keys = [...new Set([...Object.keys(a.combos), ...Object.keys(b.combos)])].sort();
  for (const key of keys) {
    const x = a.combos[key] ?? [];
    const y = b.combos[key] ?? [];
    if (x.length !== y.length) {
      diffs++;
      log(`DIFF ${key}: ${x.length} field canvases before, ${y.length} now`);
      continue;
    }
    for (let i = 0; i < x.length; i++)
      for (const part of ['field', 'all']) {
        const xs = x[i][part];
        const ys = y[i][part];
        if (JSON.stringify(xs) === JSON.stringify(ys) && x[i].size === y[i].size) continue;
        diffs++;
        const setY = new Set(ys);
        const setX = new Set(xs);
        const gone = xs.filter((s) => !setY.has(s));
        const added = ys.filter((s) => !setX.has(s));
        log(`DIFF ${key} canvas ${i} (${part}, ${x[i].size} -> ${y[i].size}): ${gone.length} items gone, ${added.length} new`);
        for (const s of gone.slice(0, 8)) log('   - ' + s);
        for (const s of added.slice(0, 8)) log('   + ' + s);
      }
  }
  return diffs;
}

async function parity(browser) {
  let fails = 0;
  for (const theme of ['ink', 'paper']) {
    const { context, page } = await openPage(browser, theme === 'ink' ? 'dark' : 'light', 1366, 768, 'settings');
    try {
      await page.waitForFunction(() => typeof globalThis.__kineticFieldParity === 'function', { timeout: 15000 });
      const r = await page.evaluate((t) => globalThis.__kineticFieldParity(t), theme);
      const same = JSON.stringify(r.widget) === JSON.stringify(r.sheet);
      if (!same || !r.widget.length) fails++;
      log(`parity ${theme}: widget path ${r.widget.length} labels, export path ${r.sheet.length} labels: ${same && r.widget.length ? 'equal' : 'DIFFERENT'}`);
      if (!same) {
        const a = r.widget.map((b) => JSON.stringify(b));
        const b = r.sheet.map((x) => JSON.stringify(x));
        for (const s of a.filter((s) => !b.includes(s)).slice(0, 8)) log('   widget only ' + s);
        for (const s of b.filter((s) => !a.includes(s)).slice(0, 8)) log('   export only ' + s);
      }
    } catch (e) {
      fails++;
      log(`parity ${theme}: could not run (${String(e?.message || e).slice(0, 200)})`);
    } finally {
      await context.close();
    }
  }
  return fails;
}

let code = 0;
let browser;
try {
  browser = await launch();
  if (DO_CAPTURE) {
    const rep = await capture(browser);
    if (CAPTURE) {
      fs.mkdirSync(path.dirname(path.resolve(CAPTURE)), { recursive: true });
      fs.writeFileSync(CAPTURE, JSON.stringify(rep));
      log(`saved ${CAPTURE}`);
    }
    if (COMPARE) {
      const before = JSON.parse(fs.readFileSync(COMPARE, 'utf8'));
      const n = compare(before, rep);
      log(n ? `${n} difference(s) against ${COMPARE}` : `equal to ${COMPARE} (${Object.keys(rep.combos).length} combos)`);
      if (n) code = 1;
    }
  }
  if (PARITY && (await parity(browser))) code = 1;
} catch (e) {
  log(`error: ${String(e?.stack || e)}`);
  code = 2;
} finally {
  await browser?.close();
}
process.exit(code);
