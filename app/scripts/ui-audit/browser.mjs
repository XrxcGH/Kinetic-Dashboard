// The headless browser: launching it, opening the app for a combo, and its robot connection.
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { CHECKS } from './checks/index.mjs';
import { BASE_PORT, BROWSERS, HEADFUL, HERE, SIM_HOST, SIM_PORT } from './options.mjs';
import { errors, log } from './run.mjs';
import { sleep } from './util.mjs';

const PRELUDE = fs.readFileSync(path.join(HERE, 'prelude.js'), 'utf8');
export { CHECKS };

export async function launch() {
  const exe = BROWSERS.find((p) => fs.existsSync(p));
  if (!exe) throw new Error('No Edge or Chrome found; pass --browser PATH.');
  const browser = await puppeteer.launch({
    executablePath: exe,
    headless: !HEADFUL,
    defaultViewport: null,
    // SwiftShader: headless Chrome renders WebGL (the 3D Field page) on the CPU; it applies to every page.
    args: ['--hide-scrollbars', '--force-color-profile=srgb', '--font-render-hinting=none', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--no-first-run', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  return { browser, exe };
}

export async function openCombo(browser, combo, pages, onContext = () => {}) {
  const context = await browser.createBrowserContext();
  onContext(context);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.setViewport({ width: combo.vw, height: combo.vh, deviceScaleFactor: 1 });
  const cfg = {
    theme: combo.theme,
    scale: combo.scale,
    colors: combo.colors,
    host: SIM_HOST,
    port: SIM_PORT,
    basePort: BASE_PORT,
    showPages: pages.filter((p) => p.optional).map((p) => p.id),
    startPage: pages[0]?.id,
    appSettings: combo.appSettings,
  };
  // The prelude, then the checks with their canvas clip layer (it wraps the prelude's canvas hooks, so it comes second).
  await page.evaluateOnNewDocument(`${PRELUDE}\n;__kineticAuditPrelude(${JSON.stringify(cfg)});\n${CHECKS}\n;__kineticAuditClips();`);
  page.on('pageerror', async (e) => {
    const message = String(e?.message || e).slice(0, 300);
    // The dev server was too slow, or a reload cut the request off: the installed app has no server.  A file that the
    // server cannot give at all stays an error.
    const url = /^Failed to fetch dynamically imported module: (http\S+)/.exec(message)?.[1];
    if (url && (await fetch(url).then((r) => r.ok, () => false))) return log(`NOTE ${combo.label}: ${message} (the server gives it now)`);
    errors.push({ combo: combo.label, where: 'page', message });
  });
  await page.goto(combo.url, { waitUntil: 'load', timeout: 30000 });
  await page.waitForSelector('nav.nav .nav-item', { timeout: 20000 });
  await page.evaluate(CHECKS);
  await ensureConnection(page, combo);
  return { context, page };
}

// The connection bar: a Disconnect button while connected or connecting, a Connect button otherwise; the status
// text says "Connecting…" until the robot answers.
const isConnected = () => {
  const btn = [...document.querySelectorAll('.connbar button')].some((b) => b.textContent.trim() === 'Disconnect');
  const st = document.querySelector('.connbar-status')?.textContent || '';
  return btn && !/connecting|not connected|no .* library/i.test(st);
};
const isDisconnected = () => [...document.querySelectorAll('.connbar button')].some((b) => b.textContent.trim() === 'Connect');
// Competition mode: the banner is up, the connection bar says "Off" ("Off: competition mode", or "Off" when the bar is
// tight), and its Connect button is disabled.
const isCompetitionOff = () => {
  const banner = document.querySelector('[role="region"][aria-label="Competition mode"], .competition-banner');
  const connect = [...document.querySelectorAll('.connbar button')].find((b) => b.textContent.trim() === 'Connect');
  const st = document.querySelector('.connbar-status')?.textContent || '';
  return !!banner && !!connect && connect.disabled && /\bOff\b/.test(st);
};

export async function ensureConnection(page, combo) {
  if (combo.conn === 'competition') {
    // The app never connects in this state, so nothing is clicked (Connect is disabled anyway): wait for the state.
    await page
      .waitForFunction(isCompetitionOff, { timeout: 10000 })
      .catch(() => errors.push({ combo: combo.label, where: 'competition', message: 'Competition mode did not show: no competition banner, or the connection bar is not "Off: competition mode" with Connect disabled' }));
    return;
  }
  const want = combo.conn === 'disconnected' && !combo.run ? 'err' : 'ok';
  if (want === 'err') {
    // Disconnect stops the auto-reconnect.
    for (let i = 0; i < 20; i++) {
      const clicked = await page.evaluate(() => {
        const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Disconnect');
        if (b) b.click();
        return !!b;
      });
      if (!clicked && (await page.evaluate(isDisconnected))) break;
      await sleep(250);
    }
    await page.waitForFunction(isDisconnected, { timeout: 5000 }).catch(() => {});
  } else {
    await page.waitForFunction(isConnected, { timeout: 30000 }).catch(() => errors.push({ combo: combo.label, where: 'connect', message: `Did not connect to the simulator at ${SIM_HOST}:${SIM_PORT}` }));
    if (combo.run) await sleep(800); // telemetry and values start flowing
  }
}
