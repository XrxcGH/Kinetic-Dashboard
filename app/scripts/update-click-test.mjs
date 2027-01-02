// Updates an installed, published, older Kinetic to the setup this run built through its own "Restart and update"
// button, and checks that the new version then runs and keeps the person's data.  For a throwaway Windows computer (the
// release workflow): it installs Kinetic for the current user and uses that account's real data folder.
//   node scripts/update-click-test.mjs <folder with the new setup, .blockmap, and latest.yml> <output folder>
// It finds the older release with gh (GH_TOKEN).  One PASS or FAIL line per check, and exit code 1 when one failed.
//
// The one difference from a real update: the installed app's resources/app-update.yml is rewritten to read the new
// files from a server on 127.0.0.1 instead of GitHub Releases, so that no release is needed or touched.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { localFeed, newer, previousRelease, serveFiles } from './update-click-lib.mjs';

const [NEW_DIR, OUT] = process.argv.slice(2).map((p) => path.resolve(p));
if (!OUT || process.env.GITHUB_ACTIONS !== 'true') {
  console.error('usage (GitHub Actions only, it installs Kinetic): node scripts/update-click-test.mjs <new files folder> <output folder>');
  process.exit(2);
}
const LIMIT_MS = 9 * 60_000;
// The full name: a runner's TEMP is a short 8.3 path, and Windows reports a process by its long one.
const WORK = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-update-')));
const INSTALL = path.join(WORK, 'Kinetic');
const EXE = path.join(INSTALL, 'Kinetic.exe');
const DATA = path.join(process.env.APPDATA, 'Kinetic');
const SETTINGS = path.join(DATA, 'settings.json');
const LAYOUT = path.join(DATA, 'layouts', 'Update test.json');
const LOG = path.join(DATA, 'logs', 'updater.log');
// What the person chose before the update.  The app's page owns the theme, and the file only copies it, so the test
// clicks the theme button; the other two are in the file before the app starts.
const SEED = { gridSize: 24, updateTestMarker: 'saved before the update' };
const CHOSEN = { ...SEED, theme: 'light' };
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, what) {
  for (const end = Date.now() + ms; ; await sleep(500)) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`no ${what} after ${ms / 1000} s`);
  }
}
let failed = 0;
function check(name, ok, seen = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${seen}`}`);
  if (!ok) failed++;
}
/** A check that everything after it needs. */
function must(name, ok, seen) {
  check(name, ok, seen);
  if (!ok) throw new Error('the rest needs this');
}
const read = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return '';
  }
};

const ps = (command) => execFileSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8', timeout: 60_000 }).trim();
const json = (command) => JSON.parse(ps(`ConvertTo-Json -Compress -InputObject @(${command})`) || '[]');
/** Kinetic, its setup, and its uninstaller, as they run now. */
const processes = () => json("Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'Kinetic*' -or $_.Name -like 'Un_*' -or $_.Name -eq 'elevate.exe' } | Select-Object ProcessId, Name, ExecutablePath, CommandLine");
/** The app's main processes (its helper processes have --type). */
const mains = (list) => list.filter((p) => p.Name === 'Kinetic.exe' && !/ --type=/.test(p.CommandLine ?? ''));
/** The entries Windows lists under installed apps. */
const entries = () =>
  json(
    "Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'Kinetic*' } | Select-Object DisplayName, DisplayVersion",
  );
const exeVersion = () => ps(`(Get-Item -LiteralPath '${EXE}').VersionInfo.ProductVersion`).split('.').slice(0, 3).join('.');
const killAll = () => {
  for (const p of processes()) spawnSync('taskkill', ['/T', '/F', '/PID', String(p.ProcessId)], { stdio: 'ignore' });
};

let app = null;
let output = '';
/** Starts the installed app with a debugging port and returns its page. */
async function start() {
  const portFile = path.join(DATA, 'DevToolsActivePort');
  fs.rmSync(portFile, { force: true });
  const env = { ...process.env };
  for (const k of ['ELECTRON_RUN_AS_NODE', 'KINETIC_DEV_URL', 'KINETIC_SMOKE', 'KINETIC_UPDATE_URL', 'GH_TOKEN']) delete env[k];
  const child = spawn(EXE, ['--remote-debugging-port=0', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.on('error', (e) => (output += e.message));
  for (const s of [child.stdout, child.stderr]) s.on('data', (b) => (output = (output + b).slice(-20000)));
  const port = await until(() => read(portFile).split('\n')[0], 40_000, 'debugging port');
  const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null, protocolTimeout: 30_000 });
  const page = await until(async () => (await browser.pages()).find((p) => p.url().startsWith('file:')), 30_000, 'app page');
  app = { child, browser, page };
  await page.setViewport({ width: 1366, height: 768 });
  await page.waitForSelector('nav.nav .nav-item', { timeout: 30_000 });
  return app;
}
const invoke = (page, ...args) => page.evaluate((...a) => window.kineticNative.invoke(...a), ...args);
const picture = async (name) => {
  await Promise.race([app.page.screenshot({ path: path.join(OUT, name) }).catch((e) => console.log(`NOTE no picture ${name}: ${e.message}`)), sleep(15_000)]);
  console.log(`PICTURE ${name}`);
};
/** The first visible element that matches, or null. */
const find = async (page, selector, text) =>
  (
    await page.evaluateHandle(
      (selector, source) => [...document.querySelectorAll(selector)].find((e) => e.getClientRects().length && new RegExp(source).test((e.textContent || '').trim())) ?? null,
      selector,
      text.source,
    )
  ).asElement();

/** The seeded settings and the saved layout are as they were before the update. */
function dataKept(when, layout) {
  let now = {};
  try {
    now = JSON.parse(read(SETTINGS));
  } catch {
    /* reported below */
  }
  const lost = Object.keys(CHOSEN).filter((k) => now[k] !== CHOSEN[k]);
  check(`the settings are unchanged ${when}`, !lost.length, lost.map((k) => `${k} is ${JSON.stringify(now[k])}`).join(', '));
  check(`the saved layout is unchanged ${when}`, read(LAYOUT) === layout, read(LAYOUT) ? 'its text changed' : 'it is gone');
}

let server = null;
async function run() {
  const version = /^version:\s*['"]?([^\s'"]+)/m.exec(read(path.join(NEW_DIR, 'latest.yml')))?.[1];
  must('latest.yml of this build names a version', !!version, 'no version line');
  must('no Kinetic is on this computer yet', !fs.existsSync(DATA) && !processes().length && !entries().length, `${DATA}, a running Kinetic, or an install entry is there`);

  const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', timeout: 3 * 60_000 });
  const tag = previousRelease(JSON.parse(gh('release', 'list', '--limit', '100', '--json', 'tagName,isDraft,isPrerelease')), version);
  must(`a published release older than ${version} exists`, !!tag, 'none found, so there is nothing to update from');
  const oldDir = path.join(WORK, 'published');
  gh('release', 'download', tag, '--pattern', '*-setup.exe', '--pattern', '*-setup.exe.blockmap', '--dir', oldDir);
  const setup = path.join(oldDir, fs.readdirSync(oldDir).find((f) => f.endsWith('-setup.exe')));

  // NSIS takes /D last and without quotes, so the arguments go as they are.
  const r = spawnSync(setup, ['/S', `/D=${INSTALL}`], { argv0: `"${setup}"`, windowsVerbatimArguments: true, timeout: 3 * 60_000 });
  must(`${tag} installs`, r.status === 0 && fs.existsSync(EXE), `the setup ended with ${r.status ?? r.error}`);
  const old = exeVersion();
  must(`${version} is newer than the installed ${old}`, newer(version, old), 'the same or an older version is never offered');

  server = await serveFiles([NEW_DIR, oldDir]); // the old blockmap: the app downloads only the parts that changed
  const feed = path.join(INSTALL, 'resources', 'app-update.yml');
  fs.writeFileSync(feed, localFeed(fs.readFileSync(feed, 'utf8'), server.url));
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(SETTINGS, JSON.stringify(SEED));

  const { child, page } = await start();
  await invoke(page, 'layouts.save', 'Update test', { tabs: [], note: 'saved before the update' });
  const layout = read(LAYOUT);
  must('the old app saved a layout', !!layout, `no ${LAYOUT}`);

  await (await page.waitForSelector('.connbar-theme-icon', { visible: true, timeout: 10_000 })).click();
  const light = await until(() => /"theme":\s*"light"/.test(read(SETTINGS)), 20_000, 'saved theme').catch(() => false);
  must('the old app saved the light theme', !!light, read(SETTINGS).slice(0, 300));

  const dialog = '[role="dialog"], [role="alertdialog"]';
  const button = await until(() => find(page, `:is(${dialog}) button`, /^Restart and update$/), 150_000, '"Restart and update" button').catch((e) => e);
  await picture('offer.png');
  must('the old app offers the update', !(button instanceof Error), button.message);
  const offered = await page.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.textContent).join(' '), dialog);
  must(`the offer names ${version}`, offered.includes(`Kinetic ${version} is ready`), offered.slice(0, 200));
  const parts = server.requests.filter((q) => q.name.endsWith('-setup.exe') && q.range).length;
  console.log(`NOTE the app downloaded ${parts ? `only the changed parts (${parts} range requests)` : 'the whole setup'}`);

  await sleep(600); // a dialog ignores a click that follows its opening too closely
  await button.click();
  const quit = await until(() => child.exitCode !== null || child.signalCode !== null, 60_000, 'exit').catch(() => false);
  must('the old app quits after the click', !!quit, 'it still runs after 60 s');
  app.browser.disconnect();
  app = null;

  // The installer passes --updated to the app it starts; nothing here starts one.
  const restarted = await until(
    () => read(LOG).includes(`Kinetic ${version} started`) && mains(processes()).find((p) => / --updated/.test(p.CommandLine ?? '')),
    180_000,
    'restarted app',
  ).catch(() => null);
  must(`version ${version} starts by itself`, !!restarted, `updater.log ends: ${read(LOG).slice(-600).replace(/\s+/g, ' ')}`);
  await sleep(8000); // it saves its settings, and the installer ends
  check(`the installed Kinetic.exe is version ${version}`, exeVersion() === version, exeVersion());
  const ran = JSON.parse(read(SETTINGS)).lastRunVersion;
  check(`the restarted app recorded version ${version}`, ran === version, `lastRunVersion is ${ran}`);
  const list = processes();
  const apps = mains(list);
  check('one Kinetic runs, from the same folder', apps.length === 1 && apps[0].ExecutablePath?.toLowerCase() === EXE.toLowerCase(), apps.map((p) => p.CommandLine).join(' | '));
  const left = list.filter((p) => p.Name !== 'Kinetic.exe');
  check('no installer is left running', !left.length, left.map((p) => p.Name).join(', '));
  const listed = entries();
  check(`one install entry, with version ${version}`, listed.length === 1 && listed[0].DisplayVersion === version, JSON.stringify(listed));
  dataKept('after the update', layout);

  // The installer started the app without a debugging port, so it is closed and started again to ask it.
  spawnSync('taskkill', ['/PID', String(restarted.ProcessId)], { stdio: 'ignore' });
  await until(() => !processes().length, 20_000, 'closed app').catch(killAll);
  await start();
  const status = await invoke(app.page, 'update.status');
  check(`the running app reports version ${version}`, status.currentVersion === version, status.currentVersion);
  await (await find(app.page, 'nav.nav .nav-item', /^Settings/))?.click();
  await sleep(1500);
  await app.page.evaluate((v) => [...document.querySelectorAll('main *')].find((e) => !e.children.length && e.textContent.includes(v))?.scrollIntoView({ block: 'center' }), version);
  await sleep(500);
  await picture('new-version.png');
  const theme = await app.page.evaluate(() => document.documentElement.dataset.theme);
  check('the new version shows the light theme', theme === 'light', theme);
  dataKept('after another start', layout);
}

let timer;
try {
  await Promise.race([run(), new Promise((_, no) => (timer = setTimeout(() => no(new Error(`not done after ${LIMIT_MS / 60_000} minutes`)), LIMIT_MS)))]);
} catch (e) {
  if (e.message !== 'the rest needs this') check('the test ran to its end', false, String(e.message).replace(/\s+/g, ' ').slice(0, 600));
} finally {
  clearTimeout(timer);
  if (failed && app) await picture('FAIL.png');
  app?.browser.disconnect();
  server?.close();
  try {
    killAll();
    fs.writeFileSync(path.join(OUT, 'app-output.txt'), output);
    if (fs.existsSync(path.dirname(LOG))) fs.cpSync(path.dirname(LOG), path.join(OUT, 'logs'), { recursive: true });
  } catch (e) {
    console.log(`NOTE cleanup: ${e.message}`);
  }
}
console.log(failed ? `${failed} failed` : 'The update button works.');
process.exit(failed ? 1 : 0);
