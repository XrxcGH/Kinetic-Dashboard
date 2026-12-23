// Kinetic UI audit: opens every page of the renderer (the Vite dev server) in headless Edge or Chrome, across window
// sizes, themes, UI scales, team colors, and robot states, and reports clipped text, overflow, overlapping text,
// uneven padding and gaps, small text and targets, low contrast, and colliding canvas labels.
//
//   npm run audit:ui -- [--base http://localhost:5180] [--sim ws://localhost:5810/ws] [--out DIR] [--quick]
//                       [--jobs 3] [--pages dashboard,autos] [--browser PATH] [--no-running] [--headful]
//                       [--matrix] [--sweep] [--app-settings '{"key":value}']
//                       [--states connected,disconnected,competition,teleop,auto] [--colored] [--list]
//                       [--sizes min,s,m,w,l,xl,xxl]
//                       [--self-test-lock]
//
// See scripts/ui-audit/README.md.  Writes <out>/<run-id>/report.md, report.json, and shots/.
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..', '..');

// ------------------------------------------------------------------------------------------------ options
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : def;
};
if (flag('help') || flag('h')) {
  console.log(fs.readFileSync(path.join(HERE, 'audit.mjs'), 'utf8').split('\n').slice(0, 12).join('\n'));
  process.exit(0);
}
const QUICK = flag('quick');
/** The whole title bar matrix (TITLEBAR-SPEC 11): every page at s, m, l, xl, and xxl x 100/125/150 %, plus the theme sweep. */
const MATRIX = flag('matrix');
/** The theme sweep alone (THEME-SPEC 5.3): the Dashboard at s x 125 %, both modes, side panel open, once per theme preset,
 *  plus two custom themes (a light linked primary, and a near-black primary with a cyan accent) that also visit Settings. */
const SWEEP = MATRIX || flag('sweep');
/** App settings seeded into every combo (kinetic.appSettings), on top of the standard ones (see APP_SETTINGS). */
const EXTRA_APP_SETTINGS = (() => {
  const raw = opt('app-settings', process.env.UI_AUDIT_APP_SETTINGS || '');
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch {
    /* reported below */
  }
  console.error(`[ui-audit] --app-settings must be a JSON object, for example '{"textInputSendButton":false}' (got ${raw}).`);
  process.exit(2);
})();
/** The robot states of the matrix: a combo is in exactly one (an OpMode pass is "teleop" or "auto"). */
const STATES = ['connected', 'disconnected', 'competition', 'teleop', 'auto'];
/** --states: only the combos in these states ("running" is teleop and auto); every state by default. */
const ONLY_STATES = (() => {
  const list = (opt('states', '') || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .flatMap((s) => (s === 'running' ? ['teleop', 'auto'] : [s]));
  const bad = list.filter((s) => !STATES.includes(s));
  if (bad.length) {
    console.error(`[ui-audit] --states takes ${STATES.join(', ')}, or running (got ${bad.join(', ')}).`);
    process.exit(2);
  }
  return list;
})();
/** --colored: only the combos with theme colors (a preset or a custom theme), for a targeted run after a theme change. */
const COLORED = flag('colored');
/** --list: print the combos of the run (the simulator assumed reachable) and exit; no app, simulator, or browser. */
const LIST = flag('list');
/** --self-test-lock: run the OpMode lock (createOpModeLock) through a made-up schedule, print its trace, and exit. */
const SELF_TEST_LOCK = flag('self-test-lock');
const BASE = opt('base', process.env.UI_AUDIT_BASE || 'http://localhost:5180').replace(/\/$/, '');
const SIM = opt('sim', process.env.UI_AUDIT_SIM || 'ws://localhost:5810/ws');
const OUT_ROOT = path.resolve(opt('out', process.env.UI_AUDIT_OUT || path.join(os.tmpdir(), 'kinetic-ui-audit')));
const JOBS = Math.max(1, parseInt(opt('jobs', '3'), 10) || 3);
const ONLY_PAGES = (opt('pages', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const RUNNING = !flag('no-running');
const HEADFUL = flag('headful');
const SETTLE_MS = parseInt(opt('settle', QUICK ? '450' : '600'), 10);
const STATE_TIMEOUT_MS = Math.max(1000, parseInt(opt('step-timeout', '25000'), 10) || 25000);
const BROWSERS = [
  opt('browser', process.env.UI_AUDIT_BROWSER || ''),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const simUrl = new URL(SIM.replace(/^ws/, 'http'));
const SIM_HOST = simUrl.hostname;
const SIM_PORT = parseInt(simUrl.port || '5810', 10);
const BASE_PORT = new URL(BASE).port;

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const RUN_ID = `${stamp}${QUICK ? '-quick' : ''}`;
const OUT = path.join(OUT_ROOT, RUN_ID);
const SHOTS = path.join(OUT, 'shots');
if (!LIST && !SELF_TEST_LOCK) fs.mkdirSync(SHOTS, { recursive: true });

const PRELUDE = fs.readFileSync(path.join(HERE, 'prelude.js'), 'utf8');
const CHECKS = fs.readFileSync(path.join(HERE, 'checks.js'), 'utf8');

const T0 = Date.now();
const log = (...a) => console.log(`[ui-audit ${((Date.now() - T0) / 1000).toFixed(0).padStart(4)}s]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'x';
const withTimeout = (p, ms, what) => {
  let timer;
  return Promise.race([p, new Promise((_, rej) => (timer = setTimeout(() => rej(new Error(`timeout after ${ms} ms: ${what}`)), ms)))]).finally(() => clearTimeout(timer));
};

// ------------------------------------------------------------------------------------------------ pages
/** Every page from src/pages/index.ts (id, label, optional), in navigation order, so new pages are audited too. */
function readPages() {
  const src = fs.readFileSync(path.join(APP, 'src', 'pages', 'index.ts'), 'utf8');
  const start = src.indexOf('export const pages');
  const body = start >= 0 ? src.slice(start, src.indexOf('];', start)) : src;
  const out = [];
  const re = /\bid:\s*'([^']+)',\s*label:\s*'([^']+)'/g;
  let m;
  const idx = [];
  while ((m = re.exec(body))) idx.push({ id: m[1], label: m[2], at: m.index });
  idx.forEach((p, i) => {
    const chunk = body.slice(p.at, i + 1 < idx.length ? idx[i + 1].at : body.length);
    out.push({ id: p.id, label: p.label, optional: /optional:\s*true/.test(chunk) });
  });
  return out;
}

// ------------------------------------------------------------------------------------------------ simulator
function simCall(send, { waitFor, timeoutMs = 4000 } = {}) {
  return new Promise((resolve) => {
    let ws;
    const got = { opmodes: null, state: null, result: null };
    const done = () => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      resolve(got);
    };
    const timer = setTimeout(done, timeoutMs);
    try {
      ws = new WebSocket(SIM);
    } catch {
      clearTimeout(timer);
      resolve(null);
      return;
    }
    ws.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    ws.onopen = () => send && ws.send(JSON.stringify(send));
    ws.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.t === 'opmodes') got.opmodes = m.list;
      if (m.t === 'opmodeState') got.state = m;
      if (m.t === 'result') got.result = m;
      if (waitFor && waitFor(got)) {
        clearTimeout(timer);
        done();
      }
    };
  });
}
let reqId = 100;
const simState = () => simCall(null, { waitFor: (g) => g.opmodes && g.state, timeoutMs: 2500 });
const simOp = (action, name) => simCall({ t: 'opmode', action, name, req: ++reqId }, { waitFor: (g) => !!g.result, timeoutMs: 5000 });
const activeName = (st) => (st?.name && !st.name.startsWith('$') && st.state !== 'STOPPED' ? st.name : null);

// ------------------------------------------------------------------------------------------------ OpMode lock
/**
 * The OpMode lock (README, "One simulator, one OpMode at a time").  Every combo shares one simulator, and an OpMode
 * that runs on it changes what EVERY connected app shows: the Dashboard switches to its Testing tab (OpMode-driven tab
 * switching) and back to Setup when it stops, the status bar names the OpMode, and a Device Tester trip latches a
 * fault (the status bar's fault chip) in every app.  So results would depend on timing.  The lock is a reader-writer
 * lock with two holds:
 *   shared     each connected, idle combo holds it for one whole page visit (the page, its tabs, dialogs, and extras),
 *              so the robot state cannot change between two steps of a page (a tab picked, then typed into)
 *   exclusive  a visit that starts an OpMode (withOpModeLock) holds it alone: it waits for the page visits in flight to
 *              finish, and no page visit starts until it is done (requests are served in order, so a waiting
 *              exclusive request goes before every shared request after it)
 * A page visit that asks for the exclusive hold (the Device Tester inside the Hardware page) gives its own shared hold
 * up while it waits and gets it back afterwards (AsyncLocalStorage tells whose page visit asks; a nested exclusive
 * request just runs).  Each exclusive section ends a generation: every other combo reloads the app before its next page
 * (visitPage), so nothing from the OpMode run (a latched fault, a toast, a switched tab) shows in its later screens.
 * `owner` is any object with a `generation` number; the one that held the exclusive hold is brought up to date.
 */
function createOpModeLock() {
  let readers = 0;
  let writer = false;
  let generation = 0;
  const queue = []; // { kind: 'shared' | 'exclusive', grant }
  const pump = () => {
    while (queue.length) {
      const next = queue[0];
      if (next.kind === 'exclusive') {
        if (writer || readers) return;
        queue.shift();
        writer = true;
        next.grant();
        return;
      }
      if (writer) return;
      queue.shift();
      readers++;
      next.grant();
    }
  };
  /** Asks for a hold: `granted` resolves once it is held; `waiting` tells whether it has to wait for it. */
  const acquire = (kind) => {
    const entry = { kind };
    const granted = new Promise((grant) => {
      entry.grant = grant;
    });
    queue.push(entry);
    pump();
    return { granted, waiting: queue.includes(entry) };
  };
  const release = (kind) => {
    if (kind === 'exclusive') writer = false;
    else readers--;
    pump();
  };
  const holds = new AsyncLocalStorage();
  return {
    /** How many exclusive sections have ended. */
    get generation() {
      return generation;
    },
    /** Runs fn(page visit) under a shared hold for `owner`. */
    async shared(owner, fn) {
      await acquire('shared').granted;
      const hold = { owner, held: true, exclusive: false };
      try {
        return await holds.run(hold, fn);
      } finally {
        if (hold.held) release('shared');
      }
    },
    /**
     * Runs fn alone: no page visit of another combo runs meanwhile.  `idle` ({ pause, resume }, optional) is called
     * around the wait when the hold is not free at once (see withOpModeLock).
     */
    async exclusive(fn, idle) {
      const hold = holds.getStore();
      if (hold?.exclusive) return fn();
      if (hold?.held) {
        hold.held = false;
        release('shared');
      }
      const req = acquire('exclusive');
      if (req.waiting && idle) {
        await idle.pause().catch(() => {});
        try {
          await req.granted;
        } finally {
          await idle.resume().catch(() => {});
        }
      } else await req.granted;
      try {
        return await holds.run({ owner: hold?.owner, held: false, exclusive: true }, fn);
      } finally {
        generation++;
        if (hold?.owner) hold.owner.generation = generation;
        release('exclusive');
        if (hold) {
          await acquire('shared').granted;
          hold.held = true;
        }
      }
    },
  };
}
const opModeLock = createOpModeLock();
/**
 * Runs `fn`, a visit that starts an OpMode on the shared simulator (simOp 'init' / 'start'), under the OpMode lock's
 * exclusive hold.  Every such visit must use it (the Device Tester, and any later one).  withTesterLock is its older name.
 * `page` (the combo's page) draws nothing while it waits for the hold, which can take minutes: other combos' page
 * visits run meanwhile, and every page of the audit browser draws through one software GPU (SwiftShader).  A waiting
 * page that stays on screen (the Dashboard's Mechanism view tab redraws on every simulator value) took most of it, and
 * the 3D Field visit of the combo that held the shared hold slowed to a few frames a second, so its steps timed out.
 * On a hardware GPU the same pages all run at 60 frames a second.  The page is hidden, not frozen: a frozen page loses
 * its dev server connection, and Vite reloads it when it wakes.
 */
const withOpModeLock = (fn, page) => opModeLock.exclusive(fn, page ? hiddenWhileWaiting(page) : undefined);
/** Hides everything on a page (no painting; scripts and the connection keep running) until resume(). */
function hiddenWhileWaiting(page) {
  return {
    pause: () =>
      page.evaluate(() => {
        const st = document.createElement('style');
        st.id = '__audit-opmode-wait';
        st.textContent = '* { visibility: hidden !important; }';
        document.head.append(st);
      }),
    resume: () => page.evaluate(() => document.getElementById('__audit-opmode-wait')?.remove()),
  };
}
const withTesterLock = withOpModeLock;

// ------------------------------------------------------------------------------------------------ combos
// min is Kinetic's smallest window (shared/windowFit.ts WINDOW_MIN; DEFAULT-TABS-SPEC 9): the Dashboard, Drive Tuning,
// Hardware, and Settings (see combos()).
// xxl is a 4K monitor at 100 % (HANDOFF 0: no clipping from 1024 px to 4K; INVENTORY-3 12 gap 1): the full run and
// --matrix only, never --quick.
const SIZES = { min: [1000, 640], s: [1024, 640], m: [1366, 768], w: [1600, 900], l: [1920, 1080], xl: [2560, 1440], xxl: [3840, 2160] };
/** --sizes: only the combos at these SIZES names (for example xxl, to re-check 4K alone); every size by default. */
const ONLY_SIZES = (() => {
  const list = (opt('sizes', '') || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const bad = list.filter((s) => !Object.hasOwn(SIZES, s));
  if (bad.length) {
    console.error(`[ui-audit] --sizes takes ${Object.keys(SIZES).join(', ')} (got ${bad.join(', ')}).`);
    process.exit(2);
  }
  return list;
})();
/**
 * The theme colors of a combo (THEME-SPEC 5.3), seeded as the `themeColors` app setting by prelude.js (which also
 * removes the legacy accentColor).  SLATE is a low-chroma preset; LIGHT_LINKED a light primary (dark title text, the
 * strip pushed dark: the known hard case); UNLINKED a custom pair, so Settings > Appearance shows both pickers.
 */
const SLATE = { preset: 'slate' };
const LIGHT_LINKED = { preset: 'custom', primary: '#f5e56b', accent: '#f5e56b', linkAccent: true };
const UNLINKED = { preset: 'custom', primary: '#2f6f8f', accent: '#e0a040', linkAccent: false };
const SWEEP_CUSTOM = [LIGHT_LINKED, { preset: 'custom', primary: '#1a1a1a', accent: '#00ffff', linkAccent: false }];
/** The color part of a combo label: the preset id, custom-<primary>-<accent>, or default-color. */
function colorsLabel(colors) {
  if (!colors) return 'default-color';
  if (colors.preset !== 'custom') return colors.preset;
  const accent = colors.linkAccent ? colors.primary : colors.accent;
  return `custom-${colors.primary.slice(1)}-${accent.slice(1)}`;
}
/**
 * Where the status bar's fault chip is checked (visitFaultChip; 6b T7a): the deep, connected, idle combos at 100 % of
 * these sizes that visit the Hardware page.  'narrow' also narrows the window until the chip says only "Fault".
 */
const FAULT_CHIP_SIZES = { min: 'narrow', s: 'size' };
/**
 * App settings every combo starts with (merged into kinetic.appSettings by prelude.js; a combo's own appSettings and
 * --app-settings go on top, and null removes a key).  A 6-digit team number, the longest the app takes, keeps the
 * status bar's "Team <n>" label (Settings > Network) in every combo; the plain-browser run leaves it unset.
 */
const AUDIT_TEAM = { number: '888888', name: '' };
const APP_SETTINGS = { teamIdentity: AUDIT_TEAM };
/** The query string of a normal run: the desktop app's caption-button reserve (TITLEBAR-SPEC 11). */
const DESKTOP_QUERY = '?titlebar=desktop';
/**
 * The competition state (API-DESIGN 8.6, item 5 C1): the app setting `competitionMode` is on, so Kinetic never connects
 * to the robot. It shows the competition banner and "Off: competition mode" on the connection bar, and Settings >
 * Network shows the Competition mode card switched on. Audited on the pages that look different without a robot or
 * that would otherwise reach the robot over HTTP (the Dashboard, the Drive Station, Settings, Logs, and Robot Web Apps).
 */
const COMPETITION_PAGES = ['dashboard', 'driver', 'settings', 'logs', 'integrations'];
const COMPETITION = { conn: 'competition', pages: COMPETITION_PAGES, appSettings: { competitionMode: true } };
/** The robot state of a combo (one of STATES). */
const comboState = (c) => c.run || c.conn;

/** The theme presets of Settings (src/lib/themePresets.ts THEME_PRESETS), for the theme sweep: [{ id, name }]. */
async function presetList() {
  const file = path.join(APP, 'src', 'lib', 'themePresets.ts');
  try {
    const m = await import(pathToFileURL(file).href); // Node 22.18+ / 23.6+ strips the types
    if (Array.isArray(m.THEME_PRESETS) && m.THEME_PRESETS.length) return m.THEME_PRESETS.map((p) => ({ id: p.id, name: p.name }));
  } catch {
    /* an older Node: read the list as text */
  }
  const src = fs.readFileSync(file, 'utf8');
  return [...src.matchAll(/\{\s*id:\s*'([a-z]+)',\s*name:\s*'([^']+)'/g)].map((m) => ({ id: m[1], name: m[2] }));
}

/**
 * Every combination of the run.  Options on a combo, besides size, theme (the mode), scale, and robot state:
 *   colors       the theme colors ({ preset } or { preset: 'custom', primary, accent, linkAccent }); null: the default
 *   deep         tabs, view switches, menus, dialogs, and the page extras (the visit* functions)
 *   pages        only these page ids (the min size, the plain-browser, level-4, and theme sweep runs)
 *   query        the URL query: ?titlebar=desktop by default, '' for the plain-browser run, plus titlebarLevel=4
 *   appSettings  app settings for this combo, on top of APP_SETTINGS
 *   textInput    deep combos: a "Text input" tab is added and visited (dark: textInputSendButton false)
 *   shellMenus   every title bar menu is opened on each page (the level-4 run: the single Menu button)
 *   sidePanel    the Dashboard is also checked with the side panel open (plain-browser run, theme sweep)
 * Set here from the others:
 *   faultChip    'size' or 'narrow' (FAULT_CHIP_SIZES): the status bar with its fault chip is checked on the Hardware page
 */
function combos(simOk, presets) {
  const list = [];
  const c = (size, theme, o = {}) => {
    const [vw, vh] = SIZES[size];
    const k = { size, vw, vh, theme, scale: 1, colors: null, conn: simOk ? 'connected' : 'disconnected', run: null, deep: false, pages: null, query: DESKTOP_QUERY, tags: [], ...o };
    if (!simOk && k.conn === 'connected') k.conn = 'disconnected';
    // The status bar's fault chip (visitFaultChip, on the Hardware page after the Device Tester latched its fault).
    k.faultChip = (k.deep && k.conn === 'connected' && !k.run && k.scale === 1 && (!k.pages || k.pages.includes('hardware')) && FAULT_CHIP_SIZES[size]) || false;
    k.appSettings = { ...APP_SETTINGS, ...(o.appSettings || {}), ...EXTRA_APP_SETTINGS };
    // The competition state is the seeded setting, so --app-settings cannot turn it off there.
    if (k.conn === 'competition') k.appSettings.competitionMode = true;
    k.url = `${BASE}/${k.query}`;
    const color = colorsLabel(k.colors);
    k.label = `${vw}x${vh} ${k.theme} ${Math.round(k.scale * 100)}% ${color} ${k.run ? `running-${k.run}` : k.conn}${k.tags.length ? ' ' + k.tags.join(' ') : ''}`;
    k.id = slug(k.label);
    list.push(k);
  };
  // Deep combos also visit a tab of Text inputs; in the dark ones Send shows only while there is text to send.
  const deep = (theme) => ({ deep: true, textInput: true, ...(theme === 'dark' ? { appSettings: { textInputSendButton: false } } : {}) });
  const THEMES = ['dark', 'light'];
  // Hardware and Settings, deep, at the min size: visitHardware (the Device Tester under the tester lock, and Settings >
  // Network > Robot health), and every Settings tab.
  // The light one has custom unlinked colors, so every Settings tab, the Theme card's Custom section with both pickers
  // included, is checked at Kinetic's smallest window.
  const HARDWARE_MIN = (theme) => ({ deep: true, pages: ['hardware', 'settings'], tags: ['hardware-settings'], ...(theme === 'light' ? { colors: UNLINKED } : {}) });
  if (QUICK) {
    c('m', 'dark', deep('dark'));
    c('m', 'light', deep('light'));
    c('m', 'dark', { scale: 1.25 });
    // The light custom primary in both modes (ink title text, the strip pushed dark in Paper; a pale strip in Ink).
    for (const theme of THEMES) c('m', theme, { colors: LIGHT_LINKED });
    c('m', 'dark', { conn: 'disconnected' });
    c('m', 'light', { conn: 'disconnected' });
    for (const theme of THEMES) c('m', theme, COMPETITION);
    for (const theme of THEMES) c('min', theme, { pages: ['drivetuning'], tags: ['drivetuning-only'] });
    for (const theme of THEMES) c('min', theme, HARDWARE_MIN(theme));
    if (RUNNING && simOk) {
      c('m', 'dark', { run: 'teleop' });
      c('m', 'dark', { run: 'auto' });
    }
  } else {
    for (const size of ['s', 'm', 'w', 'l', 'xl', 'xxl']) for (const theme of THEMES) c(size, theme, deep(theme));
    // Kinetic's smallest window: the Dashboard's deep visit (DEFAULT-TABS-SPEC 9).
    for (const theme of THEMES) c('min', theme, { ...deep(theme), pages: ['dashboard'], tags: ['dashboard-only'] });
    // Drive Tuning at Kinetic's smallest window: every step, the result card, Apply, and Confirm (item 7 plan S11d).
    for (const theme of THEMES) c('min', theme, { pages: ['drivetuning'], tags: ['drivetuning-only'] });
    // Hardware at Kinetic's smallest window: the Hubs card, Hub LED codes, Loop time, the Device Tester, and Settings
    // with its Robot health card (DIAGNOSTICS plan T6 and T13).
    for (const theme of THEMES) c('min', theme, HARDWARE_MIN(theme));
    for (const size of ['s', 'm', 'l', 'xxl']) for (const theme of THEMES) c(size, theme, { scale: 1.25 });
    // Theme colors: a low-chroma preset, and a light custom primary (ink title text, the strip pushed dark).
    for (const theme of THEMES) c('m', theme, { colors: SLATE });
    for (const theme of THEMES) c('l', theme, { colors: LIGHT_LINKED });
    for (const size of ['s', 'm', 'l']) for (const theme of THEMES) c(size, theme, { conn: 'disconnected' });
    // Competition mode on (no robot connection on purpose): the banner and the connection bar's "Off" state.
    for (const size of ['s', 'm']) for (const theme of THEMES) c(size, theme, COMPETITION);
    // The browser build with no caption-button reserve, and no team number (the app's defaults).
    c('s', 'dark', { query: '', pages: ['dashboard'], sidePanel: true, appSettings: { teamIdentity: null }, tags: ['plain-browser', 'no-team'] });
    // The narrowest title bar: the five menus folded into one Menu button.
    // (With custom unlinked colors: Settings > Appearance shows the Custom section with both pickers at 125 %.)
    for (const theme of THEMES)
      c('s', theme, { scale: 1.25, query: `${DESKTOP_QUERY}&titlebarLevel=4`, pages: ['dashboard', 'settings'], shellMenus: true, colors: UNLINKED, tags: ['titlebar-level-4'] });
    if (MATRIX) {
      // Every page at s, m, l, xl, and xxl x 100/125/150 %: 100 % is the deep pass above, and 125 % at s, m, l, and xxl too.
      for (const theme of THEMES) c('xl', theme, { scale: 1.25 });
      for (const size of ['s', 'm', 'l', 'xl', 'xxl']) for (const theme of THEMES) c(size, theme, { scale: 1.5 });
    }
    if (RUNNING && simOk) {
      for (const size of ['m', 'l']) for (const theme of THEMES) c(size, theme, { run: 'teleop' });
      for (const size of ['m', 'l']) c(size, 'dark', { run: 'auto' });
    }
  }
  // The theme sweep (TITLEBAR-SPEC 4.3 and 11, THEME-SPEC 5.3): the tab-strip tools and every derived pair on each
  // preset's strip and surfaces, then two custom themes that also visit Settings (the Theme card with its pickers).
  if (SWEEP) {
    for (const p of presets) for (const theme of THEMES) c('s', theme, { scale: 1.25, colors: { preset: p.id }, pages: ['dashboard'], sidePanel: true, tags: ['theme-sweep'] });
    for (const colors of SWEEP_CUSTOM)
      for (const theme of THEMES) c('s', theme, { scale: 1.25, colors, pages: ['dashboard', 'settings'], sidePanel: true, tags: ['theme-sweep'] });
  }
  return list;
}

// ------------------------------------------------------------------------------------------------ results
const results = []; // { combo, page, state, findings, shot, shotFlagged, stats }
const errors = [];

// ------------------------------------------------------------------------------------------------ browser work
async function launch() {
  const exe = BROWSERS.find((p) => fs.existsSync(p));
  if (!exe) throw new Error('No Edge or Chrome found; pass --browser PATH.');
  const browser = await puppeteer.launch({
    executablePath: exe,
    headless: !HEADFUL,
    defaultViewport: null,
    // SwiftShader: headless Chrome renders WebGL (the 3D Field page, item 8 C14) on the CPU; it applies to every page.
    args: ['--hide-scrollbars', '--force-color-profile=srgb', '--font-render-hinting=none', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--no-first-run', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  return { browser, exe };
}

async function openCombo(browser, combo, pages, onContext = () => {}) {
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
  page.on('pageerror', (e) => errors.push({ combo: combo.label, where: 'page', message: String(e?.message || e).slice(0, 300) }));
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

async function ensureConnection(page, combo) {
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
    await page.waitForFunction(isConnected, { timeout: 10000 }).catch(() => errors.push({ combo: combo.label, where: 'connect', message: `Did not connect to the simulator at ${SIM_HOST}:${SIM_PORT}` }));
    if (combo.run) await sleep(800); // telemetry and values start flowing
  }
}

async function settle(page, ms = SETTLE_MS) {
  await sleep(ms);
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).catch(() => {});
}

/** Runs the checks on the current screen, saves screenshots, and records the result. */
async function capture(page, combo, pageDef, state, { shotAlways = false, scope = null } = {}) {
  // a reload (crash recovery) loses the injected checks
  if (!(await page.evaluate(() => !!window.__uiAudit))) await page.evaluate(CHECKS);
  const base = path.join(SHOTS, combo.id, `${pageDef.id}${state ? '__' + slug(state) : ''}`);
  fs.mkdirSync(path.dirname(base), { recursive: true });
  // The page area scrolls (main.page): the checks only see what is on screen, so step through it (unless a dialog
  // is open, which covers the page anyway).
  const scroll = await page.evaluate(() => {
    document.querySelectorAll('[data-audit-scroller]').forEach((e) => e.removeAttribute('data-audit-scroller'));
    const main = document.querySelector('main.page');
    if (!main || document.querySelector('[aria-modal="true"]')) return null;
    // the page area, or the biggest scrolling region inside it (pages that scroll a column instead)
    const cands = [main, ...main.querySelectorAll('*')].filter((e) => {
      const s = getComputedStyle(e);
      return (s.overflowY === 'auto' || s.overflowY === 'scroll') && e.scrollHeight > e.clientHeight + 24 && e.clientHeight > 150;
    });
    if (!cands.length) return null;
    cands.sort((x, y) => y.clientWidth * y.clientHeight - x.clientWidth * x.clientHeight);
    const m = cands[0];
    m.setAttribute('data-audit-scroller', '');
    return { h: m.scrollHeight, c: m.clientHeight, top: m.scrollTop };
  });
  const positions = [scroll ? scroll.top : 0];
  if (scroll && scroll.h > scroll.c + 24) {
    positions[0] = 0;
    for (let y = scroll.c * 0.85; positions.length < 6; y += scroll.c * 0.85) {
      positions.push(Math.min(Math.round(y), scroll.h - scroll.c));
      if (y >= scroll.h - scroll.c) break;
    }
  }
  const all = [];
  const seen = new Set();
  let shot = null;
  let shotFlagged = null;
  let stats = null;
  for (let i = 0; i < positions.length; i++) {
    if (scroll) {
      await page.evaluate((y) => {
        const m = document.querySelector('[data-audit-scroller]');
        if (m) m.scrollTop = y;
      }, positions[i]);
      if (i > 0 || scroll.top !== positions[0]) await settle(page, 120);
    }
    const res = await page.evaluate((o) => window.__uiAudit.run(o), { scope });
    stats = stats ? { ...stats, ms: stats.ms + res.stats.ms } : res.stats;
    const fresh = res.findings.filter((f) => {
      const k = `${f.check}|${f.sel}|${f.text.slice(0, 60)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    for (const f of fresh) f.scrollY = positions[i];
    all.push(...fresh);
    const suffix = i ? `__s${i + 1}` : '';
    if (shotAlways || fresh.length) {
      const p = `${base}${suffix}.png`;
      await page.screenshot({ path: p });
      shot ??= p;
    }
    if (fresh.length) {
      await page.evaluate((f) => window.__uiAudit.outline(f), fresh);
      const p = `${base}${suffix}__flagged.png`;
      await page.screenshot({ path: p });
      await page.evaluate(() => window.__uiAudit.clearOutline());
      for (const f of fresh) f.shot = p;
      shotFlagged ??= p;
    }
  }
  if (scroll) {
    await page
      .evaluate((y) => {
        const el = document.querySelector('[data-audit-scroller]');
        if (el) el.scrollTop = y;
      }, scroll.top)
      .catch(() => {});
  }
  results.push({ combo: combo.label, comboId: combo.id, page: pageDef.id, pageLabel: pageDef.label, state: state || '', findings: all, stats, shot, shotFlagged });
}

/** Closes toasts and tips (they are audited on the screen where they first appear, then would cover later screens). */
async function dismissToasts(page) {
  return page
    .evaluate(() => {
      let n = 0;
      for (const b of document.querySelectorAll('.toast button, .toast-stack button, [class*="toast"] button')) {
        const t = `${b.getAttribute('aria-label') || ''} ${b.getAttribute('title') || ''} ${b.textContent || ''}`;
        if (/dismiss|close|got it|^\s*[×✕x]\s*$/i.test(t)) {
          b.click();
          n++;
        }
      }
      return n;
    })
    .catch(() => 0);
}

async function step(combo, pageDef, state, fn) {
  const run = Promise.resolve().then(fn);
  try {
    await withTimeout(run, STATE_TIMEOUT_MS, `${pageDef.id} ${state}`);
    return true;
  } catch (e) {
    errors.push({ combo: combo.label, where: `${pageDef.label}${state ? ' › ' + state : ''}`, message: String(e?.message || e).slice(0, 300) });
    // A step that timed out is still running (a promise cannot be stopped): let it end (for at most another
    // STATE_TIMEOUT_MS) before the next step starts.  Otherwise two steps drive the page at once, each slows the
    // other, and one slow step makes every later step of the combo time out too (and capture the other's screen).
    await withTimeout(run.catch(() => {}), STATE_TIMEOUT_MS, 'drain').catch(() => {});
    return false;
  }
}

async function goPage(page, p) {
  const ok = await page.evaluate((label) => {
    const b = [...document.querySelectorAll('nav.nav button.nav-item')].find((x) => (x.getAttribute('title') || '').startsWith(label + ':'));
    if (b) b.click();
    return !!b;
  }, p.label);
  if (!ok) {
    // not in the menu (an optional page): open it the way the app restores the last page
    await page.evaluate((id) => localStorage.setItem('kinetic.page', id), p.id);
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('nav.nav .nav-item', { timeout: 20000 });
    await page.evaluate(CHECKS);
  }
  await page.waitForFunction((label) => document.querySelector('main.page')?.getAttribute('aria-label') === label, { timeout: 8000 }, p.label);
}

const closeDialogs = async (page) => {
  for (let i = 0; i < 3; i++) {
    const open = await page.evaluate(() => !!document.querySelector('[aria-modal="true"], [role="menu"]'));
    if (!open) return;
    await page.keyboard.press('Escape');
    await sleep(150);
  }
};

/** Closes a confirmation with its Cancel button: while an OpMode runs, Escape would also stop the OpMode. */
async function cancelDialog(page) {
  const ok = await page.evaluate(() => {
    const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => (x.textContent || '').trim() === 'Cancel');
    b?.click();
    return !!b;
  });
  if (!ok) throw new Error('The dialog has no Cancel button');
  await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
}

/** Every tab of every tab list on the page (not the side menu). */
async function visitTabs(page, combo, p) {
  const lists = await page.evaluate(() =>
    [...document.querySelectorAll('main.page [role="tablist"]')]
      .filter((l) => l.getBoundingClientRect().width > 0)
      .map((l, i) => {
        l.setAttribute('data-audit-tablist', String(i));
        const tabs = [...l.querySelectorAll('[role="tab"]')].filter((t) => t.getBoundingClientRect().width > 0);
        return { i, label: l.getAttribute('aria-label') || `tabs ${i + 1}`, tabs: tabs.map((t) => (t.getAttribute('aria-label') || t.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40)), selected: tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true') };
      }),
  );
  for (const l of lists.slice(0, 3)) {
    for (let t = 0; t < Math.min(l.tabs.length, 12); t++) {
      if (t === l.selected) continue;
      const state = `${l.label}: ${l.tabs[t] || 'tab ' + (t + 1)}`;
      await step(combo, p, state, async () => {
        const ok = await page.evaluate((li, ti) => {
          const l = document.querySelector(`[data-audit-tablist="${li}"]`);
          const tabs = l ? [...l.querySelectorAll('[role="tab"]')].filter((x) => x.getBoundingClientRect().width > 0) : [];
          if (!tabs[ti]) return false;
          tabs[ti].click();
          return true;
        }, l.i, t);
        if (!ok) return;
        await settle(page, Math.min(SETTLE_MS, 400));
        await capture(page, combo, p, state);
      });
    }
    if (l.selected >= 0)
      await page
        .evaluate((li, ti) => {
          const l = document.querySelector(`[data-audit-tablist="${li}"]`);
          const tabs = l ? [...l.querySelectorAll('[role="tab"]')].filter((x) => x.getBoundingClientRect().width > 0) : [];
          tabs[ti]?.click();
        }, l.i, l.selected)
        .catch(() => {});
  }
}

/**
 * Radio-like view switches that are not tab lists (the Field card's "Red side / Blue side / Top"): a parent whose
 * children are 2 to 5 buttons that all carry aria-pressed, exactly one pressed.  Each other choice is visited, then
 * the original one is pressed again.
 */
async function visitViewSwitches(page, combo, p) {
  const groups = await page.evaluate(() => {
    const out = [];
    const parents = new Set([...document.querySelectorAll('main.page button[aria-pressed]')].map((b) => b.parentElement));
    for (const par of parents) {
      // The tab-strip tools (Lock and the side-panel toggle are independent toggles, not one switch: pressing Lock as
      // the "other choice" would leave the layout locked) and the title bar are not view switches.
      if (!par || par.closest('[aria-modal="true"], .dash-strip-tools, .titlebar')) continue;
      const kids = [...par.children].filter((k) => k.getBoundingClientRect().width > 0);
      const btns = kids.filter((k) => k.tagName === 'BUTTON' && k.hasAttribute('aria-pressed'));
      if (btns.length < 2 || btns.length > 5 || btns.length !== kids.filter((k) => k.tagName === 'BUTTON').length) continue;
      const pressed = btns.filter((b) => b.getAttribute('aria-pressed') === 'true');
      if (pressed.length !== 1) continue;
      const gi = out.length;
      par.setAttribute('data-audit-switch', String(gi));
      out.push({ i: gi, labels: btns.map((b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30)), selected: btns.indexOf(pressed[0]) });
    }
    return out.slice(0, 2);
  });
  const press = (gi, bi) =>
    page.evaluate(
      (g, b) => {
        const par = document.querySelector(`[data-audit-switch="${g}"]`);
        const btns = par ? [...par.children].filter((k) => k.tagName === 'BUTTON' && k.hasAttribute('aria-pressed') && k.getBoundingClientRect().width > 0) : [];
        btns[b]?.click();
        return !!btns[b];
      },
      gi,
      bi,
    );
  for (const g of groups) {
    for (let b = 0; b < g.labels.length; b++) {
      if (b === g.selected) continue;
      const state = `View: ${g.labels[b] || 'option ' + (b + 1)}`;
      await step(combo, p, state, async () => {
        if (!(await press(g.i, b))) return;
        await settle(page, Math.min(SETTLE_MS, 400));
        await capture(page, combo, p, state);
      });
    }
    await press(g.i, g.selected).catch(() => {});
    await settle(page, 150);
  }
}

/** Dashboard extras: side panel closed / Widgets / Topics, menus, Shortcuts, About, three widget settings dialogs. */
async function visitDashboard(page, combo, p) {
  const panelOpen = () => page.evaluate(() => document.querySelector('.dash-panel-toggle')?.getAttribute('aria-pressed') === 'true');
  await step(combo, p, 'Side panel closed', async () => {
    if (await panelOpen()) await page.click('.dash-panel-toggle');
    await settle(page, 300);
    await capture(page, combo, p, 'Side panel closed');
  });
  await step(combo, p, 'Add widget (side panel: Widgets)', async () => {
    await page.click('.titlebar button.tb-action[title="Add a widget (A)"]');
    await settle(page, 400);
    await capture(page, combo, p, 'Add widget (side panel: Widgets)', { shotAlways: true });
  });
  await step(combo, p, 'Side panel: Topics', async () => {
    const ok = await page.evaluate(() => {
      const t = [...document.querySelectorAll('.sd-tabs [role="tab"]')].find((x) => /topic/i.test(x.textContent));
      t?.click();
      return !!t;
    });
    if (!ok) return;
    await settle(page, 400);
    await capture(page, combo, p, 'Side panel: Topics');
  });
  await step(combo, p, 'close panel', async () => {
    if (await panelOpen()) await page.click('.dash-panel-toggle');
    await settle(page, 200);
  });
  await visitMenus(page, combo, p);
  await visitEditMenu(page, combo, p);
  await step(combo, p, 'Dialog: Keyboard shortcuts', async () => {
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.type('?');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    await settle(page, 300);
    await capture(page, combo, p, 'Dialog: Keyboard shortcuts', { shotAlways: true });
    await closeDialogs(page);
  });
  // Help > About Kinetic (the title bar's app-wide item) opens Settings > About; capture it, then come back.
  await step(combo, p, 'Help: About Kinetic (Settings › About)', async () => {
    await page.evaluate(() => {
      const btns = [...document.querySelectorAll('[role="menubar"] [role="menuitem"]')];
      // The Help menu, or the single Menu button of a narrow title bar (every menu under its name).
      (btns.find((m) => /^help$/i.test(m.textContent.trim())) ?? btns.find((m) => /^menu$/i.test(m.textContent.trim())))?.click();
    });
    await sleep(200);
    const ok = await page.evaluate(() => {
      const it = [...document.querySelectorAll('[role="menu"] [role="menuitem"], [role="menu"] button')].find((m) => /about kinetic/i.test(m.textContent));
      it?.click();
      return !!it;
    });
    if (!ok) throw new Error('Help › About Kinetic menu item not found');
    await page.waitForSelector('#settings-about', { timeout: 5000 });
    await settle(page, 300);
    await capture(page, combo, p, 'Help: About Kinetic (Settings › About)', { shotAlways: true });
    await closeDialogs(page);
    await goPage(page, p);
    await settle(page, 300);
  });
  // widget settings for three different widgets (a field first when there is one)
  const picks = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('.wf .wf-btn-settings')].filter((b) => b.getBoundingClientRect().width > 0);
    const named = btns.map((b) => ({ id: b.closest('[data-widget-id]')?.getAttribute('data-widget-id'), title: (b.getAttribute('aria-label') || '').replace(/^Settings for /, ''), hasCanvas: !!b.closest('.wf')?.querySelector('canvas') }));
    const out = [];
    const field = named.find((n) => /field/i.test(n.title));
    if (field) out.push(field);
    const canvas = named.find((n) => n.hasCanvas && !out.includes(n));
    if (canvas) out.push(canvas);
    for (const n of named) if (out.length < 3 && !out.includes(n) && !out.some((o) => o.title === n.title)) out.push(n);
    return out.slice(0, 3);
  });
  for (const w of picks) {
    const state = `Dialog: Widget settings (${w.title})`;
    await step(combo, p, state, async () => {
      await page.evaluate((id) => document.querySelector(`[data-widget-id="${id}"] .wf-btn-settings`)?.click(), w.id);
      await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
      await settle(page, 300);
      await capture(page, combo, p, state, { shotAlways: true });
      await closeDialogs(page);
    });
  }
}

// ------------------------------------------------------------------------------------------------ title bar visits
/** Each menu of the title bar's menu bar (File … Help, or the single Menu button at level 4), opened and checked. */
async function visitMenus(page, combo, p) {
  const menus = await page
    .evaluate(() => [...document.querySelectorAll('[role="menubar"] > [role="menuitem"], [role="menubar"] [role="menuitem"][aria-haspopup]')].map((m) => m.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean))
    .catch(() => []);
  for (const name of [...new Set(menus)].slice(0, 8)) {
    await step(combo, p, `Menu: ${name}`, async () => {
      await closeDialogs(page);
      await page.evaluate((n) => [...document.querySelectorAll('[role="menubar"] [role="menuitem"]')].find((m) => m.textContent.replace(/\s+/g, ' ').trim() === n)?.click(), name);
      await settle(page, 250);
      await capture(page, combo, p, `Menu: ${name}`);
      await closeDialogs(page);
    });
  }
}

/**
 * Opens the title bar menu with the Dashboard's Edit items: Edit, or the single Menu button at level 4.  Right after a
 * menu closed with Escape, the first click on its button can be taken as "close", so it clicks again when no menu opened.
 */
async function openEditMenu(page) {
  for (let i = 0; i < 2; i++) {
    const found = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('.titlebar [role="menubar"] [role="menuitem"]')];
      const name = (m) => m.textContent.replace(/\s+/g, ' ').trim();
      const b = btns.find((m) => /^edit$/i.test(name(m))) ?? btns.find((m) => /^menu$/i.test(name(m)));
      b?.click();
      return !!b;
    });
    if (!found) return false;
    if (await page.waitForSelector('[role="menu"]', { timeout: 600 }).then(() => true, () => false)) return true;
  }
  return false;
}

/**
 * The Dashboard's Edit menu (TITLEBAR-SPEC 4.3, item 4 S9): with the layout locked through "Lock layout", the item
 * shows the closed padlock and the ✓ (checked, then unlocked again); then "Clear layout…" opens its confirmation,
 * which is checked and cancelled, and the layout keeps its widgets.
 */
async function visitEditMenu(page, combo, p) {
  const lockItem = () =>
    page.evaluate(() => {
      const it = [...document.querySelectorAll('[role="menu"] [role="menuitemcheckbox"]')].find((m) => /lock layout/i.test(m.textContent || ''));
      return it ? { checked: it.getAttribute('aria-checked') === 'true', icon: !!it.querySelector('.menu-icon svg'), check: (it.querySelector('.menu-check')?.textContent || '').trim() } : null;
    });
  const toggleLock = async () => {
    await closeDialogs(page);
    if (!(await openEditMenu(page))) throw new Error('The Edit menu was not found in the title bar');
    await sleep(200);
    if (!(await clickMenuItem(page, /^\s*Lock layout/))) throw new Error('"Lock layout" not found in the Edit menu');
    await sleep(250);
    if (await dismissToasts(page)) await sleep(150);
  };
  await step(combo, p, 'Menu: Edit (layout locked)', async () => {
    // start unlocked (the tab-strip Lock tool), so the menu's toggle locks
    if (await page.evaluate(() => document.querySelector('.dash-lock')?.getAttribute('aria-pressed') === 'true')) {
      await page.click('.dash-lock');
      await sleep(200);
      await dismissToasts(page);
    }
    await toggleLock(); // lock
    try {
      await closeDialogs(page);
      await openEditMenu(page);
      await settle(page, 250);
      const it = await lockItem();
      if (!it) throw new Error('"Lock layout" not found in the Edit menu');
      await capture(page, combo, p, 'Menu: Edit (layout locked)', { shotAlways: true });
      if (!it.checked || !it.icon || it.check !== '✓')
        throw new Error(`With the layout locked, "Lock layout" shows ${it.icon ? 'its padlock' : 'no padlock'} and ${it.check === '✓' ? 'the ✓' : 'no ✓'} (aria-checked ${it.checked})`);
    } finally {
      // unlock through the menu again; the tab-strip Lock tool is the fallback
      const locked = () => page.evaluate(() => document.querySelector('.dash-lock')?.getAttribute('aria-pressed') === 'true').catch(() => false);
      await toggleLock().catch((e) => errors.push({ combo: combo.label, where: `${p.label} › unlock`, message: String(e?.message || e).slice(0, 300) }));
      await closeDialogs(page);
      if (await locked()) {
        errors.push({ combo: combo.label, where: `${p.label} › unlock`, message: '"Lock layout" in the Edit menu did not unlock the layout; used the tab-strip Lock tool' });
        await page.click('.dash-lock').catch(() => {});
        await sleep(200);
        await dismissToasts(page);
      }
    }
  });
  await step(combo, p, 'Dialog: Clear layout', async () => {
    await closeDialogs(page);
    const count = () => page.evaluate(() => document.querySelectorAll('main.page [data-widget-id]').length);
    const before = await count();
    if (!(await openEditMenu(page))) throw new Error('The Edit menu was not found in the title bar');
    await sleep(200);
    if (!(await clickMenuItem(page, /^\s*Clear layout/))) throw new Error('"Clear layout…" not found in the Edit menu');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 }).catch(async () => {
      const why = await page.evaluate(() => ({ locked: document.querySelector('.dash-lock')?.getAttribute('aria-pressed'), toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent.slice(0, 80)) })).catch(() => ({}));
      throw new Error(`"Clear layout…" opened no confirmation (lock pressed: ${why.locked}; toasts: ${(why.toasts || []).join(' | ') || 'none'})`);
    });
    await settle(page, 300);
    await capture(page, combo, p, 'Dialog: Clear layout', { shotAlways: true });
    const cancelled = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Cancel');
      b?.click();
      return !!b;
    });
    if (!cancelled) await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
    await settle(page, 200);
    const after = await count();
    if (after < before) throw new Error(`Cancel on "Clear layout…" removed widgets (${before} before, ${after} after)`);
  });
}

/** The Dashboard with the side panel open (the plain-browser run and the theme sweep). */
async function visitSidePanel(page, combo, p) {
  await step(combo, p, 'Side panel open', async () => {
    await closeDialogs(page);
    const pressed = () => page.evaluate(() => document.querySelector('.dash-panel-toggle')?.getAttribute('aria-pressed') === 'true');
    if (!(await pressed())) await page.click('.dash-panel-toggle');
    await page.waitForFunction(() => document.querySelector('.dash-panel-toggle')?.getAttribute('aria-pressed') === 'true', { timeout: 3000 });
    await settle(page, 400);
    await capture(page, combo, p, 'Side panel open', { shotAlways: true });
  });
}

/**
 * A "Text input" tab for the deep combos (no default tab has one): Text inputs at their default size, compact (under
 * 176 px, Send becomes ↵), and wide, bound to the simulator's Auto/Route (a chooser, its only writable string topic).
 * prelude.js adds the tab to the saved layout on the next load (so a layout save on unload cannot undo it).  With
 * textInputSendButton false (the dark combos) Send shows only while there is text to send, so the tab is also checked
 * while typing (then Escape).
 */
const TEXT_INPUT_BINDING = { kind: 'topic', name: 'Auto/Route' };
const TEXT_INPUT_TAB = {
  id: 'audit-text-input',
  name: 'Text input',
  widgets: [
    { id: 'audit-ti-default', type: 'text-input', title: 'Route', x: 0, y: 0, w: 4, h: 2, config: { binding: TEXT_INPUT_BINDING } },
    { id: 'audit-ti-compact', type: 'text-input', title: 'Route', x: 4, y: 0, w: 2, h: 2, config: { binding: TEXT_INPUT_BINDING } },
    { id: 'audit-ti-wide', type: 'text-input', title: 'Route name for this match', x: 0, y: 2, w: 8, h: 2, config: { binding: TEXT_INPUT_BINDING } },
  ],
};
async function visitTextInput(page, combo, p) {
  const sendOff = combo.appSettings?.textInputSendButton === false;
  const state = `Text input tab (Send ${sendOff ? 'while there is text' : 'always'})`;
  const selectTab = () =>
    page.evaluate((name) => {
      const t = [...document.querySelectorAll('main.page [role="tab"]')].find((x) => (x.textContent || '').replace(/\s+/g, ' ').trim().startsWith(name));
      t?.click();
      return !!t;
    }, TEXT_INPUT_TAB.name);
  const ok = await step(combo, p, state, async () => {
    await closeDialogs(page);
    await page.evaluate((tab) => sessionStorage.setItem('kinetic.__auditAddTab', JSON.stringify(tab)), TEXT_INPUT_TAB);
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('nav.nav .nav-item', { timeout: 20000 });
    await page.evaluate(CHECKS);
    await ensureConnection(page, combo);
    await goPage(page, p);
    await page.waitForFunction((name) => [...document.querySelectorAll('main.page [role="tab"]')].some((x) => (x.textContent || '').trim().startsWith(name)), { timeout: 8000 }, TEXT_INPUT_TAB.name);
    if (!(await selectTab())) throw new Error('The Text input tab was not found after the reload');
    await page.waitForSelector('[data-widget-id="audit-ti-default"]', { timeout: 5000 });
    if (combo.conn === 'connected') await page.waitForSelector('[data-widget-id="audit-ti-default"] .bw-textin input', { timeout: 8000 });
    await settle(page, 400);
    await capture(page, combo, p, state, { shotAlways: true });
    if (combo.conn !== 'connected') return;
    const sends = await page.evaluate(() => document.querySelectorAll('main.page [data-widget-id^="audit-ti-"] .bw-send').length);
    if (sendOff ? sends !== 0 : sends !== TEXT_INPUT_TAB.widgets.length)
      throw new Error(`With textInputSendButton ${sendOff ? 'false' : 'true'}, ${sends} of ${TEXT_INPUT_TAB.widgets.length} Text inputs show Send before anything is typed`);
  });
  if (!ok || !sendOff || combo.conn !== 'connected') return;
  await step(combo, p, `${state}: typing`, async () => {
    await page.click('[data-widget-id="audit-ti-default"] .bw-textin input');
    await page.keyboard.type(' (edited)');
    await page.click('[data-widget-id="audit-ti-compact"] .bw-textin input');
    await page.keyboard.type('x');
    await settle(page, 300);
    const sends = await page.evaluate(() => document.querySelectorAll('main.page [data-widget-id^="audit-ti-"] .bw-send').length);
    await capture(page, combo, p, `${state}: typing`, { shotAlways: true });
    // Escape cancels each edit (nothing is sent)
    for (const id of ['audit-ti-compact', 'audit-ti-default']) {
      await page.focus(`[data-widget-id="${id}"] .bw-textin input`);
      await page.keyboard.press('Escape');
    }
    await page.evaluate(() => document.activeElement?.blur?.());
    if (sends !== 2) throw new Error(`After typing in two Text inputs, ${sends} show Send (2 expected)`);
  });
}

/** Settings > Appearance > Window in the browser build: every control is shown disabled ("Needs the Kinetic desktop app"). */
async function visitWindowCard(page, combo, p) {
  const state = 'Appearance: Window card (browser)';
  await step(combo, p, state, async () => {
    await closeDialogs(page);
    const ok = await page.evaluate(() => {
      const t = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => /appearance/i.test(x.textContent || ''));
      t?.click();
      return !!t;
    });
    if (!ok) throw new Error('The Settings Appearance tab was not found');
    await page.waitForSelector('#settings-window', { timeout: 5000 });
    await page.evaluate(() => document.getElementById('settings-window')?.scrollIntoView({ block: 'start' }));
    await settle(page, 300);
    const enabled = await page.evaluate(() =>
      [...document.querySelectorAll('#settings-window :is(input, select, textarea, button, [role=switch], [role=radio])')]
        .filter((b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true' && b.getBoundingClientRect().width > 0)
        .map((b) => (b.getAttribute('aria-label') || b.getAttribute('name') || b.textContent || b.tagName).trim().slice(0, 40)),
    );
    await capture(page, combo, p, state, { shotAlways: true });
    if (enabled.length) throw new Error(`The Window card has controls enabled in the browser build: ${enabled.slice(0, 5).join(', ')}`);
  });
}

/**
 * Settings > Network > Competition mode in the competition state: the card with its switch on (the seeded setting),
 * next to the robot address controls that cannot connect. "Network: Competition mode on".
 */
async function visitCompetitionCard(page, combo, p) {
  const state = 'Network: Competition mode on';
  await step(combo, p, state, async () => {
    await closeDialogs(page);
    const ok = await page.evaluate(() => {
      const t = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => /network/i.test(x.textContent || ''));
      t?.click();
      return !!t;
    });
    if (!ok) throw new Error('The Settings Network tab was not found');
    await page.waitForSelector('#settings-competition', { timeout: 5000 });
    await page.evaluate(() => document.getElementById('settings-competition')?.scrollIntoView({ block: 'start' }));
    await settle(page, 300);
    const on = await page.evaluate(() => {
      const sw = document.querySelector('#settings-competition :is([role=switch], input[type=checkbox])');
      return sw ? sw.getAttribute('aria-checked') === 'true' || sw.checked === true : null;
    });
    await capture(page, combo, p, state, { shotAlways: true });
    if (on === null) throw new Error('The Competition mode card has no switch');
    if (!on) throw new Error('The Competition mode switch is off although competitionMode was seeded on');
  });
}

// The Field settings "No-go areas" check box (item 2 S6). Until it exists, the Autos page part of the Auto Builder
// step is skipped (main() adds a note), so the audit does not report a missing control as an error.
const HAS_NOGO_SETTING = (() => {
  try {
    return /showKeepOuts/.test(fs.readFileSync(path.join(APP, 'src', 'widgets', 'special', 'fieldConfig.ts'), 'utf8'));
  } catch {
    return false;
  }
})();

/**
 * Auto Builder (every combo, before the generic tabs and view switches, so they see the editor and not the first-run
 * card): "Start with example autos" on the first-run card, then in the deep combos an example path, each tab of
 * Project settings, the File list drawer (narrow windows), and the "No-go areas" overlay on the Autos & Field page,
 * which takes the open Auto Builder project as its source. Each combo is a fresh browser context, so nothing leaks.
 */
async function visitAutoBuilder(page, combo, p) {
  const started = await step(combo, p, 'Example autos', async () => {
    const firstRun = await page.evaluate(() => !!document.querySelector('.ab-firstrun'));
    if (firstRun) {
      // startUnsaved asks nothing when there is no unsaved work, so no confirmation follows the click.
      const ok = await page.evaluate(() => {
        const b = [...document.querySelectorAll('.ab-firstrun .ab-option')].find((x) => x.querySelector('.ab-option-title')?.textContent.trim() === 'Start with example autos');
        b?.click();
        return !!b;
      });
      if (!ok) throw new Error('"Start with example autos" not found on the Auto Builder first-run card');
    }
    await page.waitForSelector('.ab-page .ab-toolbar', { timeout: 10000 });
    await page.waitForSelector('.ab-page canvas.ab-canvas-surface', { timeout: 10000 });
    await settle(page);
    await capture(page, combo, p, 'Example autos', { shotAlways: true });
    if (await dismissToasts(page)) await settle(page, 250);
  });
  if (!started || !combo.deep) return;

  const narrow = () => page.evaluate(() => !!document.querySelector('.ab-page.ab-narrow'));
  const drawerOpen = () => page.evaluate(() => !!document.querySelector('.ab-page .ab-col-browser'));
  const toggleDrawer = () => page.evaluate(() => document.querySelector('.ab-toolbar button[aria-label="File list"]')?.click());
  // Only the narrow overlay closes: in wider windows the file list is a docked column and Escape would clear the
  // editor's selection instead.
  const closeDrawer = async () => {
    if (!(await narrow()) || !(await drawerOpen())) return;
    await page.keyboard.press('Escape'); // the drawer has the focus and closes on Escape
    await sleep(150);
    if (await drawerOpen()) await page.evaluate(() => document.querySelector('.ab-page .ab-scrim')?.click());
    await sleep(150);
  };

  await step(combo, p, 'Example path', async () => {
    if (!(await drawerOpen())) {
      await toggleDrawer(); // the overlay in narrow windows, or the docked column if it was hidden
      await page.waitForSelector('.ab-page .ab-col-browser', { timeout: 3000 });
    }
    const hasTab = await page.evaluate(() => {
      const tab = [...document.querySelectorAll('#ab-browser [role="tab"]')].find((t) => /^paths/i.test(t.textContent.trim()));
      tab?.click();
      return !!tab;
    });
    if (!hasTab) throw new Error('Paths tab not found in the Auto Builder file list');
    await sleep(150);
    const picked = await page.evaluate(() => {
      const b = document.querySelector('#ab-browser section.ab-group:not(.ab-group-robot):not(.ab-group-errors) li.ab-row > button.ab-row-main');
      b?.click();
      return b ? b.textContent.trim() : null;
    });
    if (!picked) throw new Error('No path in the Auto Builder file list after adding the examples');
    // The row turns active, or (narrow windows) the overlay closes as soon as the file opens.
    await page
      .waitForFunction(() => !document.querySelector('#ab-browser') || !!document.querySelector('#ab-browser li.ab-row.active'), { timeout: 3000 })
      .catch(() => {});
    await closeDrawer(); // opening a file closes the overlay; this covers the case where it did not
    await settle(page);
    await capture(page, combo, p, 'Example path');
  });

  await step(combo, p, 'Project settings', async () => {
    await closeDialogs(page);
    const ok = await page.evaluate(() => {
      const b = document.querySelector('.ab-toolbar button[aria-label="Project settings"]');
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('Project settings button not found in the Auto Builder toolbar');
    await page.waitForSelector('[aria-modal="true"] .ab-ps-tabs [role="tab"]', { timeout: 3000 });
  });
  // Outside step(), so a failure here must not throw: pool() would end the whole run.
  const tabs = await page
    .evaluate(() => [...document.querySelectorAll('[aria-modal="true"] .ab-ps-tabs [role="tab"]')].map((t) => t.textContent.replace(/\s+/g, ' ').trim()))
    .catch(() => []);
  for (let i = 0; i < tabs.length; i++) {
    const state = `Project settings: ${tabs[i]}`;
    await step(combo, p, state, async () => {
      const ok = await page.evaluate((ti) => {
        const t = document.querySelectorAll('[aria-modal="true"] .ab-ps-tabs [role="tab"]')[ti];
        t?.click();
        return !!t;
      }, i);
      if (!ok) throw new Error(`Project settings tab "${tabs[i]}" not found`);
      await settle(page, Math.min(SETTLE_MS, 400));
      await capture(page, combo, p, state, { shotAlways: i === 0 });
    });
  }
  await closeDialogs(page).catch(() => {});

  if (await narrow().catch(() => false)) {
    await step(combo, p, 'File list drawer', async () => {
      if (!(await drawerOpen())) await toggleDrawer();
      await page.waitForSelector('.ab-page .ab-col-browser', { timeout: 3000 });
      await settle(page, Math.min(SETTLE_MS, 400));
      await capture(page, combo, p, 'File list drawer', { shotAlways: true });
      await closeDrawer();
    });
  }

  await visitAutoBuilderExport(page, combo, p);

  // Last: the Autos & Field page with the project's no-go areas. "autos" comes before "autobuilder" in the page
  // order, so the normal visit did not see the overlay. The Autos page field settings persist, so untick it again.
  if (!HAS_NOGO_SETTING) return;
  const autos = readPages().find((x) => x.id === 'autos');
  if (!autos) return;
  const setNoGo = async (on) => {
    await closeDialogs(page);
    const opened = await page.evaluate(() => {
      const b = document.querySelector('main.page button[aria-label="Field settings"], main.page button[title="Field settings"]');
      b?.click();
      return !!b;
    });
    if (!opened) throw new Error('Field settings button not found on the Autos & Field page');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    const found = await page.evaluate((want) => {
      const box = [...document.querySelectorAll('[aria-modal="true"] label')]
        .filter((l) => /^no-go areas\b/i.test(l.textContent.replace(/\s+/g, ' ').trim()))
        .map((l) => l.querySelector('input[type="checkbox"]'))
        .find(Boolean);
      if (box && box.checked !== want) box.click();
      return !!box;
    }, on);
    if (!found) throw new Error('"No-go areas" check box not found in the Autos & Field page Field settings');
    await sleep(150);
    await closeDialogs(page);
  };
  await step(combo, autos, 'No-go areas on', async () => {
    await goPage(page, autos);
    await setNoGo(true);
    await settle(page);
    await capture(page, combo, autos, 'No-go areas on', { shotAlways: true });
  });
  await step(combo, autos, 'No-go areas off', async () => {
    await setNoGo(false);
  });
  await step(combo, p, 'back to the Auto Builder', async () => {
    await closeDialogs(page);
    await goPage(page, p);
    await page.waitForSelector('.ab-page .ab-toolbar', { timeout: 10000 });
    await settle(page, 250);
  });
}

// --- p2-lint ---
/**
 * The AUTO estimate of the Auto Builder (item 10 plan S51, PRACTICE-MATCH-SPEC §4.11), in the deep combos after
 * visitAutoBuilder added the example autos: the example named commands get pieces and a score in Project settings >
 * Controller and commands ("intake" takes in 5 pieces, more than the season allows, and "score" scores the season's
 * first counted achievement), the "Two cycle" example auto opens (the held-count line with a step above the limit,
 * and the "Estimated AUTO" chip), the chip's popover opens, and the Issues panel's Rules group shows.  The commands are
 * put back afterward.  With no season pack the chip's empty state is captured instead and the Rules group is skipped.
 */
async function visitAutoEstimate(page, combo, p) {
  const openCommands = async () => {
    await closeDialogs(page);
    const ok = await page.evaluate(() => {
      const b = document.querySelector('.ab-toolbar button[aria-label="Project settings"]');
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('Project settings button not found in the Auto Builder toolbar');
    await page.waitForSelector('[aria-modal="true"] .ab-ps-tabs [role="tab"]', { timeout: 3000 });
    const tab = await page.evaluate(() => {
      const t = [...document.querySelectorAll('[aria-modal="true"] .ab-ps-tabs [role="tab"]')].find((x) => /^controller and commands/i.test(x.textContent.trim()));
      t?.click();
      return !!t;
    });
    if (!tab) throw new Error('"Controller and commands" tab not found in Project settings');
    await page.waitForSelector('[aria-modal="true"] .ab-named-list', { timeout: 3000 });
  };
  /** Sets a field of a named command's editor by its label: a select (by value) or a text field. */
  const setNamed = async (name, label, value) => {
    const res = await page.evaluate(
      (n, l, v) => {
        const item = [...document.querySelectorAll('[aria-modal="true"] .ab-named-list li.ab-mech')].find((li) => li.querySelector('.ab-named-name')?.textContent.trim() === n);
        if (!item) return `command "${n}" not listed`;
        const lab = [...item.querySelectorAll('label')].find((x) => x.textContent.trim() === l);
        const el = lab && document.getElementById(lab.htmlFor);
        if (!el) return `field "${l}" of "${n}" not found`;
        if (el.tagName === 'SELECT') {
          if (v && ![...el.options].some((o) => o.value === v)) v = [...el.options].find((o) => o.value && !/not in the season/.test(o.textContent))?.value ?? v;
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, v);
          el.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('blur', { bubbles: true }));
        }
        return '';
      },
      name,
      label,
      value,
    );
    if (res) throw new Error(`Project settings: ${res}`);
    await sleep(150);
  };
  const narrow = () => page.evaluate(() => !!document.querySelector('.ab-page.ab-narrow'));
  const openAuto = async (name) => {
    if (!(await page.evaluate(() => !!document.querySelector('.ab-page .ab-col-browser')))) {
      await page.evaluate(() => document.querySelector('.ab-toolbar button[aria-label="File list"]')?.click());
      await page.waitForSelector('.ab-page .ab-col-browser', { timeout: 3000 });
    }
    const tab = await page.evaluate(() => {
      const t = [...document.querySelectorAll('#ab-browser [role="tab"]')].find((x) => /^autos/i.test(x.textContent.trim()));
      t?.click();
      return !!t;
    });
    if (!tab) throw new Error('Autos tab not found in the Auto Builder file list');
    await sleep(150);
    const picked = await page.evaluate((n) => {
      const b = [...document.querySelectorAll('#ab-browser li.ab-row > button.ab-row-main')].find((x) => x.textContent.trim().startsWith(n));
      b?.click();
      return !!b;
    }, name);
    if (!picked) throw new Error(`Auto "${name}" not found in the Auto Builder file list`);
    await sleep(200);
    if ((await narrow()) && (await page.evaluate(() => !!document.querySelector('.ab-page .ab-col-browser')))) {
      await page.keyboard.press('Escape');
      await sleep(150);
    }
  };

  let edited = false;
  const ok = await step(combo, p, 'AUTO estimate', async () => {
    await openCommands();
    // set before the first edit, so a step that fails halfway still puts the commands back
    edited = true;
    await setNamed('intake', 'Takes in', 'count');
    await setNamed('intake', 'Pieces in', '5');
    await setNamed('score', 'Scores', 'hiveTip');
    await closeDialogs(page);
    await openAuto('Two cycle');
    await page.waitForSelector('.ab-timeline .ab-est-chip', { timeout: 5000 });
    await settle(page);
    await capture(page, combo, p, 'AUTO estimate', { shotAlways: true });
  });
  if (ok) {
    await step(combo, p, 'AUTO estimate popover', async () => {
      await page.evaluate(() => document.querySelector('.ab-timeline .ab-est-chip')?.click());
      await page.waitForFunction(() => {
        const pop = document.querySelector('.ab-est-pop');
        return !!pop && getComputedStyle(pop).visibility !== 'hidden';
      }, { timeout: 3000 });
      await settle(page, 300);
      await capture(page, combo, p, 'AUTO estimate popover', { shotAlways: true });
      await page.keyboard.press('Escape');
      await sleep(150);
      if (await page.evaluate(() => !!document.querySelector('.ab-est-pop'))) throw new Error('Escape did not close the AUTO estimate popover');
    });
    await step(combo, p, 'Rules rows', async () => {
      const hasPack = await page.evaluate(() => !document.querySelector('.ab-timeline .ab-est-chip.ab-est-empty'));
      if (!hasPack) return; // no season pack: no Rules rows to show beyond the AUTO length
      // Scroll the inspector only (scrollIntoView would also scroll the page frame, which hides the toolbar).
      const found = await page.evaluate(() => {
        const g = document.querySelector('.ab-col-inspector .ab-issue-group[data-group="rules"]');
        if (!g) return false;
        for (let e = g.parentElement; e && !e.classList.contains('ab-page'); e = e.parentElement) {
          const s = getComputedStyle(e).overflowY;
          if ((s === 'auto' || s === 'scroll') && e.scrollHeight > e.clientHeight) {
            e.scrollTop += g.getBoundingClientRect().top - e.getBoundingClientRect().top - 8;
            break;
          }
        }
        return true;
      });
      if (!found) throw new Error('The Rules group is not in the Issues panel of the "Two cycle" auto');
      await settle(page, 300);
      await capture(page, combo, p, 'Rules rows', { shotAlways: true });
    });
  }
  await step(combo, p, 'AUTO estimate: commands put back', async () => {
    if (!edited) return;
    await openCommands();
    await setNamed('intake', 'Takes in', 'none');
    await setNamed('score', 'Scores', '');
    await closeDialogs(page);
  });
}
// --- end p2-lint ---

// ------------------------------------------------------------------------------------------------ Controllers and PNG export
// The PNG export entry points of the Autos & Field page and the Dashboard Field widget (CONTROLLERS-SPEC section 8.1).
// They land in a parallel lane; until they exist, those steps are skipped cleanly (main() adds a note).
const srcHas = (rel, re) => {
  try {
    const p = path.join(APP, 'src', rel);
    const files = fs.statSync(p).isDirectory() ? fs.readdirSync(p, { recursive: true }).map((f) => path.join(p, String(f))).filter((f) => /\.tsx?$/.test(f)) : [p];
    return files.some((f) => re.test(fs.readFileSync(f, 'utf8')));
  } catch {
    return false;
  }
};
const HAS_AUTOS_EXPORT = srcHas('pages/AutosPage.tsx', /ExportPngButton|Export PNG/) || srcHas('pages/autos', /ExportPngButton|Export PNG/);
const HAS_FIELD_EXPORT = srcHas('widgets', /Export PNG/);

/** "Sim/Demo gamepad" (the simulator walks every control of gamepad 1) while any combo is on the Controllers page. */
const DEMO_GAMEPAD = 'Sim/Demo gamepad';
let demoUsers = 0;
const simSet = (name, value) => simCall({ t: 'set', name, value, req: ++reqId }, { waitFor: (g) => !!g.result, timeoutMs: 3000 });
async function demoGamepad(on) {
  if (on) {
    if (demoUsers++ === 0) await simSet(DEMO_GAMEPAD, true);
  } else if (demoUsers > 0 && --demoUsers === 0) await simSet(DEMO_GAMEPAD, false);
}

/** WCAG contrast of two computed 'rgb(…)' / 'rgba(…)' colors (alpha ignored: both are opaque here). */
const contrastOf = (a, b) => {
  const lum = (c) => {
    const m = /rgba?\(([^)]+)\)/.exec(c || '');
    if (!m) return null;
    const [r, g, bl] = m[1].split(/[ ,/]+/).map(Number);
    const ch = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(bl);
  };
  const la = lum(a);
  const lb = lum(b);
  if (la == null || lb == null) return null;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

/** Clicks a visible, enabled button in main.page whose aria-label or text matches. */
const clickMain = (page, re) =>
  page.evaluate((src) => {
    const rx = new RegExp(src, 'i');
    const b = [...document.querySelectorAll('main.page button')].find((x) => x.getBoundingClientRect().width > 0 && !x.disabled && rx.test(`${x.getAttribute('aria-label') || ''} ${x.textContent || ''}`.trim()));
    b?.click();
    return !!b;
  }, re.source);
/** Clicks an item of the open menu whose text matches. */
const clickMenuItem = (page, re) =>
  page.evaluate((src) => {
    const rx = new RegExp(src, 'i');
    const it = [...document.querySelectorAll('[role="menu"] [role="menuitem"], [role="menu"] [role="menuitemcheckbox"]')].find((m) => rx.test(m.textContent || ''));
    it?.click();
    return !!it;
  }, re.source);

/** Opens the PNG export options (the split button's "Export choices" → "Options…") and audits the dialog. */
async function exportDialog(page, combo, p, state) {
  await step(combo, p, state, async () => {
    if (!(await clickMain(page, /^Export choices/))) return; // no Export PNG on this screen
    await sleep(200);
    if (!(await clickMenuItem(page, /^Options/))) throw new Error('"Options…" not found in the Export PNG menu');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    await settle(page, 700); // the preview canvas renders after the fonts
    await capture(page, combo, p, state, { shotAlways: true });
    await closeDialogs(page);
  });
}

/**
 * Controllers (CONTROLLERS-SPEC section 9.9).  Every connected, idle combo: the robot source with the simulator's demo
 * gamepad lighting controls.  Deep combos: the label editor, the drawn focus ring of a callout (reached with Tab; it
 * must show on :focus-visible with a stroke of 3:1 or more against the card), the PNG export dialog, and the scan
 * dialog when it is available (desktop app with a project folder only, so a browser run skips it).
 */
async function visitControllers(page, combo, p) {
  if (combo.conn === 'connected' && !combo.run) {
    await step(combo, p, 'Robot source: demo gamepad', async () => {
      await demoGamepad(true);
      try {
        const robotOn = await page.evaluate(() => {
          const b = [...document.querySelectorAll('.ctl-source button')].find((x) => /robot|replay/i.test(x.textContent || ''));
          if (b && b.getAttribute('aria-pressed') !== 'true') b.click();
          return !!b;
        });
        if (!robotOn) throw new Error('The Controllers source switch has no Robot button');
        await settle(page, 1400); // the monitor starts and the demo walks a few controls
        await capture(page, combo, p, 'Robot source: demo gamepad', { shotAlways: true });
      } finally {
        await demoGamepad(false);
      }
    });
  }
  if (!combo.deep) return;
  await step(combo, p, 'Dialog: Label editor', async () => {
    // a callout, else a compact list row, else (compact mode with no labels yet) "Add binding"
    const ok = await page.evaluate(() => {
      const t =
        [...document.querySelectorAll('main.page .ctl-callout, main.page .ctl-compact-row')].find((x) => x.getBoundingClientRect().width > 0) ||
        [...document.querySelectorAll('main.page .ctl-bind-actions button')].find((x) => /add binding/i.test(x.textContent || ''));
      t?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return !!t;
    });
    if (!ok) throw new Error('No callout, compact row, or Add binding button to open the label editor from');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    await settle(page, 300);
    await capture(page, combo, p, 'Dialog: Label editor', { shotAlways: true });
    await closeDialogs(page);
  });
  await step(combo, p, 'Callout focus ring', async () => {
    // Tab into the first drawn diagram from its card's last header button (the Test toggle)
    const ready = await page.evaluate(() => {
      const pad = [...document.querySelectorAll('main.page .ctl-pad')].find((c) => c.querySelector('.ctl-callout'));
      const head = pad ? [...pad.querySelectorAll('.panel-head button')].pop() : null;
      head?.focus();
      return !!head;
    });
    if (!ready) return; // compact mode on every card: the list rows are the targets (no drawn ring)
    await page.keyboard.press('Tab');
    await settle(page, 150);
    const r = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || !el.matches('.ctl-callout')) return { focused: false };
      const ring = el.querySelector('.ctl-focus');
      const cs = ring ? getComputedStyle(ring) : null;
      let bg = '';
      for (let e = el.closest('.panel') || document.body; e; e = e.parentElement) {
        const c = getComputedStyle(e).backgroundColor;
        if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) {
          bg = c;
          break;
        }
      }
      const b = (ring || el).getBoundingClientRect();
      return { focused: true, visible: !!cs && cs.visibility === 'visible' && cs.display !== 'none', stroke: cs?.stroke || '', bg, label: el.getAttribute('aria-label') || '', rect: { x: b.left, y: b.top, w: b.width, h: b.height } };
    });
    if (!r.focused) throw new Error('Tab from the gamepad card header did not reach a diagram callout');
    await capture(page, combo, p, 'Callout focus ring', { shotAlways: true });
    const ratio = contrastOf(r.stroke, r.bg);
    if (!r.visible || ratio == null || ratio < 3) {
      results.push({
        combo: combo.label,
        comboId: combo.id,
        page: p.id,
        pageLabel: p.label,
        state: 'Callout focus ring',
        findings: [
          {
            check: 'focus-ring',
            sev: 3,
            sel: '.ctl-callout .ctl-focus',
            ctx: 'Controllers diagram',
            text: r.label.slice(0, 120),
            rect: r.rect,
            detail: !r.visible ? 'The drawn focus ring of a focused callout is not visible.' : `The callout focus ring is ${ratio == null ? 'an unknown color' : `${ratio.toFixed(2)}:1`} against the card (under 3:1).`,
            data: { ratio, stroke: r.stroke, bg: r.bg },
            shell: false,
          },
        ],
        stats: null,
        shot: null,
        shotFlagged: null,
      });
    }
    await page.evaluate(() => document.activeElement?.blur?.());
  });
  await exportDialog(page, combo, p, 'Dialog: Export PNG');
  await step(combo, p, 'Dialog: Scan TeleOp source', async () => {
    if (!(await clickMain(page, /^Scan TeleOp source/))) return; // browser build, or no project folder
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    await settle(page, 800);
    await capture(page, combo, p, 'Dialog: Scan TeleOp source', { shotAlways: true });
    await closeDialogs(page);
  });
}

/** Opens "Export all … as PNG" from the menu `openMenu` opens (its item matching `item`) and audits it once the routes are listed. */
async function exportAllDialog(page, combo, p, state, openMenu, item) {
  await step(combo, p, state, async () => {
    await closeDialogs(page);
    if (!(await openMenu())) throw new Error(`The menu with "${item.source}" was not found`);
    await sleep(200);
    if (!(await clickMenuItem(page, item))) throw new Error(`"${item.source}" not found in the menu`);
    await page.waitForSelector('[aria-modal="true"] .xp-all', { timeout: 3000 });
    // the list loads when the dialog opens ("Looking for routes…" until then)
    await page.waitForFunction(() => !/Looking for routes/.test(document.querySelector('[aria-modal="true"] .xp-all')?.textContent || ''), { timeout: 5000 }).catch(() => {});
    await settle(page, 400);
    await capture(page, combo, p, state, { shotAlways: true });
    await closeDialogs(page);
  });
}

/** Autos & Field: the Export PNG options dialog and "All routes…" (skipped while the page has none). */
async function visitAutosExport(page, combo, p) {
  if (!HAS_AUTOS_EXPORT) return;
  await exportDialog(page, combo, p, 'Dialog: Export PNG');
  await exportAllDialog(page, combo, p, 'Dialog: Export all routes as PNG', () => clickMain(page, /^Export choices/), /^All routes/);
}

/** Auto Builder: the Location menu's "Export <file> as PNG…" and "Export all autos as PNG…" (deep combos). */
async function visitAutoBuilderExport(page, combo, p) {
  const openLoc = () =>
    page.evaluate(() => {
      const b = document.querySelector('.ab-toolbar .ab-loc-btn');
      b?.click();
      return !!b;
    });
  await step(combo, p, 'Dialog: Export the open file as PNG', async () => {
    await closeDialogs(page);
    if (!(await openLoc())) throw new Error('The Auto Builder Location button was not found');
    await sleep(200);
    if (!(await clickMenuItem(page, /^Export (?!all autos|the project).+ as PNG/))) throw new Error('"Export <file> as PNG…" not found in the Location menu');
    await page.waitForSelector('[aria-modal="true"] canvas[data-export-preview]', { timeout: 3000 });
    await settle(page, 700); // the preview canvas renders after the fonts
    await capture(page, combo, p, 'Dialog: Export the open file as PNG', { shotAlways: true });
    await closeDialogs(page);
  });
  await exportAllDialog(page, combo, p, 'Dialog: Export all autos as PNG', openLoc, /^Export all autos as PNG/);
}

/** Dashboard: the Field widget's Export PNG, under "More tools" on small cards (skipped while the widget has none). */
async function visitFieldExport(page, combo, p) {
  if (!HAS_FIELD_EXPORT) return;
  const state = 'Dialog: Field widget Export PNG';
  await step(combo, p, state, async () => {
    // small cards keep Export PNG under "More tools"; wide cards show it as a toolbar button
    const how = await page.evaluate(() => {
      const fields = [...document.querySelectorAll('[data-widget-id]')].filter((w) => w.querySelector('canvas') && /field/i.test(w.getAttribute('aria-label') || w.textContent || ''));
      const named = (x, re) => re.test(`${x.getAttribute('aria-label') || ''} ${x.getAttribute('title') || ''} ${x.textContent || ''}`);
      for (const w of fields) {
        const buttons = [...w.querySelectorAll('button')].filter((x) => x.getBoundingClientRect().width > 0);
        const direct = buttons.find((x) => named(x, /export png/i));
        if (direct) {
          direct.click();
          return 'direct';
        }
        const more = buttons.find((x) => named(x, /more tools/i));
        if (more) {
          more.click();
          return 'more';
        }
      }
      return null;
    });
    if (!how) return; // no Field widget on this layout
    await sleep(200);
    if (how === 'more' && !(await clickMenuItem(page, /Export PNG/))) {
      await closeDialogs(page);
      return;
    }
    // a split button opens its menu first; its "Options…" opens the dialog
    if (!(await page.$('[aria-modal="true"]')) && !(await clickMenuItem(page, /^Options/))) {
      await closeDialogs(page);
      return;
    }
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    await settle(page, 700);
    await capture(page, combo, p, state, { shotAlways: true });
    await closeDialogs(page);
  });
}

/** The pages a combo visits: all of them, or only its own list (the min size, plain-browser, level-4, and sweep runs). */
const comboPages = (combo, pages) => (combo.pages ? pages.filter((p) => combo.pages.includes(p.id)) : pages);

/**
 * Drive Tuning (item 7 plan S11b to S11d): Setup with the Kinetic follower profile and the safety card checked (by the
 * real Practice stop, its run view counting and stopped; the checkbox with "Require holding the button"), the Run
 * tests step with the forward ramp's test card and its Space card (before and after "The space is clear"), then, through
 * the dev-only seed (src/pages/drivetuning/auditSeed.dev.ts: a made-up session, nothing sent to the robot), the result
 * card, Apply, and Confirm with its before and after table.  No test is started: the audit's combos share one simulator.
 */
async function visitDriveTuning(page, combo, p) {
  const body = (id) => page.waitForSelector(`[data-step-body="${id}"]`, { timeout: 5000 });
  const ok = await step(combo, p, 'Setup: Kinetic follower', async () => {
    await body('setup');
    const picked = await page.evaluate(() => {
      const r = document.querySelector('[data-step-body="setup"] input[type="radio"][value="kinetic"]');
      r?.click();
      return !!r;
    });
    if (!picked) throw new Error('The Kinetic follower profile is not in the Setup step');
    // solo-hw: the Safety card is checked the way a person checks it: the real Practice stop in click mode (the
    // default), the checkbox only with "Require holding the button"
    await page.waitForSelector('[data-safety-card] [data-practice-stop], [data-safety-check]', { timeout: 3000 });
    if (await page.$('[data-safety-check]')) {
      await page.evaluate(() => {
        const c = document.querySelector('[data-safety-check]');
        if (c && !c.checked) c.click();
      });
    } else if (!(await practiceStopIn(page, combo, p, '[data-safety-card]', 'Setup: Practice stop'))) {
      throw new Error('The Safety card has no Practice stop button to press');
    }
    await settle(page, 250);
    await capture(page, combo, p, 'Setup: Kinetic follower');
  });
  if (!ok) return;
  const run = await step(combo, p, 'Run tests', async () => {
    const cont = await page.evaluate(() => {
      const b = document.querySelector('[data-setup-continue]');
      if (b && !b.disabled) b.click();
      return b ? !b.disabled : null;
    });
    if (!cont) throw new Error(cont === null ? 'No "Next: Run tests" button in Setup' : '"Next: Run tests" is disabled after choosing a profile and checking the safety card');
    await body('run');
    await settle(page, 250);
    await capture(page, combo, p, 'Run tests');
  });
  if (run) {
    await step(combo, p, 'Run tests: Forward ramp', async () => {
      const has = await page.evaluate(() => {
        const b = document.querySelector('[data-step-body="run"] button[data-test="RAMP_FORWARD"]');
        b?.click();
        return !!b;
      });
      if (!has) throw new Error('No Forward ramp test in the Run tests list');
      await page.waitForSelector('[data-test-card="RAMP_FORWARD"]', { timeout: 3000 });
      await settle(page, 250);
      await capture(page, combo, p, 'Run tests: Forward ramp');
      const acked = await page.evaluate(() => {
        const b = document.querySelector('[data-ack-space]');
        b?.click();
        return !!b;
      });
      if (acked) {
        await settle(page, 250);
        await capture(page, combo, p, 'Run tests: space is clear');
      }
    });
  }
  const seeded = await page.evaluate(() => typeof window.__kineticDriveTuningSeed === 'function');
  if (!seeded) {
    errors.push({ combo: combo.label, where: `${p.label} › seed`, message: 'window.__kineticDriveTuningSeed is missing (a production build?): the result card, Apply, and Confirm were not laid out' });
    return;
  }
  const screens = [
    ['run', 'Run tests: result card', '[data-result-card]'],
    ['apply', 'Apply', '[data-step-body="apply"]'],
    ['confirm', 'Confirm: before and after', '[data-validation-table]'],
  ];
  for (const [id, state, sel] of screens) {
    await step(combo, p, state, async () => {
      const res = await page.evaluate((s) => window.__kineticDriveTuningSeed(s), id);
      if (res !== 'ok') throw new Error(`The Drive Tuning seed failed: ${res}`);
      await body(id);
      await page.waitForSelector(sel, { timeout: 4000 });
      await settle(page, 350);
      await capture(page, combo, p, state, { shotAlways: true });
    });
  }
  await closeDialogs(page);
}

/**
 * Drive Tuning: the Pedro AutoTune bridge panel (item 10 S41; d2-ui).  The browser audit has no IPC, so the dev-only seed
 * (src/pages/drivetuning/bridgeAuditSeed.dev.ts, window.__kineticDriveBridgeSeed) lays out each state from made-up Pedro
 * server messages folded through the S40 page model, as a preview that sends nothing: confirm (with the drift warning),
 * inputs with an out-of-bounds value, the red card before a step Kinetic cannot stop, running with STOP, complete with
 * results and Pedro's generated code, error, already connected, and the desktop-app-only line.  It also checks the Run
 * tests offer for Pedro Pathing 3, then closes the bridge again.
 */
async function visitDriveBridge(page, combo, p) {
  const seeded = await page.evaluate(() => typeof window.__kineticDriveBridgeSeed === 'function');
  if (!seeded) {
    errors.push({ combo: combo.label, where: `${p.label} › bridge seed`, message: 'window.__kineticDriveBridgeSeed is missing (a production build?): the Pedro AutoTune bridge states were not laid out' });
    return;
  }
  const seed = async (s) => {
    const res = await page.evaluate((x) => window.__kineticDriveBridgeSeed(x), s);
    if (res !== 'ok') throw new Error(`The Pedro AutoTune bridge seed failed for ${s}: ${res}`);
  };
  await step(combo, p, 'Run tests: Pedro AutoTune offer', async () => {
    await seed('reset');
    await seed('desktopOnly');
    // The offer: close the bridge the seed opened, so Run tests shows with its offer for Pedro Pathing 3.
    await page.evaluate(() => document.querySelector('[data-bridge-close]')?.click());
    await page.waitForSelector('[data-step-body="run"] [data-bridge-offer]', { timeout: 4000 });
    await settle(page, 300);
    await capture(page, combo, p, 'Run tests: Pedro AutoTune offer', { shotAlways: true });
  });
  const screens = [
    ['desktopOnly', 'Bridge: desktop app only', '[data-bridge-blocked="desktop"]'],
    ['confirm', 'Bridge: step card', '[data-bridge-card="confirm"] [data-bridge-continue]'],
    ['inputs', 'Bridge: inputs with an error', '[data-bridge-card="inputs"] [data-bridge-field-error]'],
    ['noStop', 'Bridge: cannot stop card', '[data-bridge-card="noStop"] [data-bridge-nostop] [data-bridge-ack]'],
    ['running', 'Bridge: running with STOP', '[data-bridge-card="running"]'],
    ['complete', 'Bridge: results and code', '[data-bridge-card="complete"] [data-bridge-code]'],
    ['error', 'Bridge: error', '[data-bridge-card="error"]'],
    ['alreadyConnected', 'Bridge: already connected', '[data-bridge-card="alreadyConnected"]'],
  ];
  for (const [s, state, sel] of screens) {
    await step(combo, p, state, async () => {
      await seed(s);
      await page.waitForSelector('[data-step-body="bridge"]', { timeout: 4000 });
      await page.waitForSelector(sel, { timeout: 4000 });
      if (s === 'running' && !(await page.$('[data-bridge-stop]'))) throw new Error('The running state has no STOP button');
      if (s === 'complete' && !(await page.$('[data-bridge-row="unknown"] [data-bridge-bind]'))) throw new Error('The unknown result key has no "Bind to a field" choice');
      await settle(page, 350);
      await capture(page, combo, p, state, { shotAlways: true });
    });
  }
  await page.evaluate(() => window.__kineticDriveBridgeSeed('reset')).catch(() => {});
  await closeDialogs(page);
}

// --- d2-rr2 (item 10 S42b) ---
/**
 * Drive Tuning: the Road Runner import panel and the Pedro Pathing 2.x Setup and Run order (item 10 S42b; d2-rr2).  The
 * browser audit has no IPC and no robot files, so the dev-only seed (src/pages/drivetuning/importAuditSeed.dev.ts,
 * window.__kineticDriveImportSeed) builds synthetic Road Runner ramp logs and lays out each state as a preview that sends
 * nothing: the Run tests offer for Road Runner 1.0, the forward ramp's fit, the lateral ramp with kS and kV carried from
 * the forward file, the angular ramp with both encoder groups (the group choice), the failed fetch with Open a file, the
 * Pedro Pathing 2.x Setup in both sub-modes (its profile radio and hint, the mass field, and the mass error), and both
 * Pedro Pathing 2.x Run orders (PIDF loops, or predictive braking in their place).
 */
async function visitDriveImport(page, combo, p) {
  const seeded = await page.evaluate(() => typeof window.__kineticDriveImportSeed === 'function');
  if (!seeded) {
    errors.push({ combo: combo.label, where: `${p.label} › import seed`, message: 'window.__kineticDriveImportSeed is missing (a production build?): the Road Runner import and Pedro 2.x states were not laid out' });
    return;
  }
  const seed = async (s) => {
    const res = await page.evaluate((x) => window.__kineticDriveImportSeed(x), s);
    if (res !== 'ok') throw new Error(`The Road Runner import seed failed for ${s}: ${res}`);
  };
  const has = (sel) => page.evaluate((x) => !!document.querySelector(x), sel);
  const screens = [
    ['offer', 'Run tests: Road Runner import offer', '[data-step-body="run"] [data-import-offer]'],
    ['forward', 'Import: forward ramp', '[data-import-section="forward-ramp"] [data-import-plot="forward"]'],
    ['lateral', 'Import: lateral ramp with kS and kV carried', '[data-import-section="lateral-ramp"] [data-import-plot="lateral"]'],
    ['angular', 'Import: angular ramp with both groups', '[data-import-section="angular-ramp"] [data-import-group]'],
    ['fetchFailed', 'Import: fetch failed, open a file', '[data-import-fallback="failed"]'],
    ['pedro2-pidf-setup', 'Setup: Pedro Pathing 2.x, PIDF loops', '[data-step-body="setup"] [data-pedro2-setup] [data-pedro2-mass]'],
    ['pedro2-braking-setup', 'Setup: Pedro Pathing 2.x, predictive braking, mass error', '[data-step-body="setup"] [data-pedro2-mass-error]'],
    ['pedro2-pidf-run', 'Run tests: Pedro Pathing 2.x PIDF order', '[data-step-body="run"] button[data-test="PIDF_LOOP"]'],
    ['pedro2-braking-run', 'Run tests: Pedro Pathing 2.x predictive braking order', '[data-step-body="run"] button[data-test="PREDICTIVE_BRAKE"]'],
  ];
  for (const [s, state, sel] of screens) {
    await step(combo, p, state, async () => {
      await seed(s);
      await page.waitForSelector(sel, { timeout: 4000 });
      if (s === 'forward' && !(await has('[data-import-value="kV"]'))) throw new Error('The forward ramp shows no kV value');
      if (s === 'lateral' && !((await has('[data-import-carried]')) && (await has('[data-import-value="lateralInPerTick"]')))) throw new Error('The lateral ramp shows no lateralInPerTick (kS and kV were not carried)');
      if (s === 'angular' && !(await has('[data-import-plot="angular.track"]'))) throw new Error('The angular ramp has no track width plot');
      if (s === 'fetchFailed' && !(await has('[data-import-open-file]'))) throw new Error('The failed fetch offers no "Open a file"');
      if (s.endsWith('-setup') && !(await has('[data-step-body="setup"] input[type="radio"][value="pedro2"]:checked'))) throw new Error('The Pedro Pathing 2.x profile is not picked in Setup');
      if (s === 'pedro2-pidf-run' && (await has('button[data-test="PREDICTIVE_BRAKE"]'))) throw new Error('The PIDF order also lists predictive braking');
      if (s === 'pedro2-braking-run' && (await has('button[data-test="PIDF_LOOP"]'))) throw new Error('The predictive braking order also lists the PIDF loops');
      await settle(page, 350);
      await capture(page, combo, p, state, { shotAlways: true });
    });
  }
  await page.evaluate(() => window.__kineticDriveImportSeed('reset')).catch(() => {});
  await closeDialogs(page);
}

// --- d2-refine (item 10 S47) ---
/**
 * Drive Tuning: the FEEDBACK and Pedro Pathing 2.x result cards and the gain history (item 10 S47; d2-refine).  The
 * dev-only seed (src/pages/drivetuning/auditSeed.dev.ts, window.__kineticDriveResultsSeed) lays out made-up runs on Run
 * tests, sending nothing: Road Runner 1.0's FEEDBACK result through the team's drive with three trials in the gain
 * history and the refine's proposal (then every trial opened), the Kinetic follower's gain history before the refine
 * starts, and a Pedro Pathing 2.x PIDF_LOOP result (read-only until H3).
 */
async function visitDriveResults(page, combo, p) {
  const seeded = await page.evaluate(() => typeof window.__kineticDriveResultsSeed === 'function');
  if (!seeded) {
    errors.push({ combo: combo.label, where: `${p.label} › results seed`, message: 'window.__kineticDriveResultsSeed is missing (a production build?): the feedback results and the gain history were not laid out' });
    return;
  }
  const has = (sel) => page.evaluate((x) => !!document.querySelector(x), sel);
  const screens = [
    ['rr1-feedback', 'Run tests: Road Runner feedback result, gain history, and refine proposal', '[data-test-card="FEEDBACK"] [data-result-card="FEEDBACK"]'],
    ['kinetic-feedback', 'Run tests: Kinetic follower gain history', '[data-test-card="FEEDBACK"] [data-gain-history] [data-gain-trial="3"]'],
    ['pedro2-loop', 'Run tests: Pedro Pathing 2.x PIDF loop result', '[data-test-card="PIDF_LOOP"] [data-result-card="PIDF_LOOP"]'],
  ];
  for (const [s, state, sel] of screens) {
    await step(combo, p, state, async () => {
      const res = await page.evaluate((x) => window.__kineticDriveResultsSeed(x), s);
      if (res !== 'ok') throw new Error(`The Drive Tuning results seed failed for ${s}: ${res}`);
      await page.waitForSelector('[data-step-body="run"]', { timeout: 4000 });
      await page.waitForSelector(sel, { timeout: 4000 });
      if (s === 'rr1-feedback') {
        if (!(await has('[data-gain-history] [data-gain-trial="3"]'))) throw new Error('The gain history does not list three trials');
        if (!(await has('[data-gain-history] [data-refine-proposal]'))) throw new Error('The gain history shows no refine proposal');
      }
      if (s === 'kinetic-feedback' && !(await has('[data-gain-history] [data-refine-start]'))) throw new Error('The gain history has no Start refining button');
      if (s === 'pedro2-loop' && (await has('[data-gain-history]'))) throw new Error('The PIDF loop result shows a gain history (FEEDBACK only)');
      await settle(page, 350);
      await capture(page, combo, p, state, { shotAlways: true });
      if (s === 'rr1-feedback') {
        await page.evaluate(() => document.querySelectorAll('[data-gain-history] details').forEach((d) => (d.open = true)));
        await settle(page, 250);
        await capture(page, combo, p, 'Run tests: gain history, every trial open');
      }
    });
  }
  await closeDialogs(page);
}
// --- end d2-refine ---

/**
 * Dashboard: a "Wheel vectors" tab for the deep combos (no default tab has one; item 10 S48's widget, d2-wheels), laid out
 * like the Text input tab: prelude.js adds the tab to the saved layout on the next load.  One Wheel vectors card at its
 * default size, so its robot outline, legend, and resultant table are checked for clipping in every deep combo.
 */
const WHEEL_VECTORS_TAB = {
  id: 'audit-wheel-vectors',
  name: 'Wheel vectors',
  widgets: [{ id: 'audit-wv', type: 'wheelVectors', title: 'Wheel vectors', x: 0, y: 0, w: 4, h: 7, config: {} }],
};
async function visitWheelVectors(page, combo, p) {
  const state = 'Wheel vectors tab';
  await step(combo, p, state, async () => {
    await closeDialogs(page);
    await page.evaluate((tab) => sessionStorage.setItem('kinetic.__auditAddTab', JSON.stringify(tab)), WHEEL_VECTORS_TAB);
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('nav.nav .nav-item', { timeout: 20000 });
    await page.evaluate(CHECKS);
    await ensureConnection(page, combo);
    await goPage(page, p);
    await page.waitForFunction((name) => [...document.querySelectorAll('main.page [role="tab"]')].some((x) => (x.textContent || '').trim().startsWith(name)), { timeout: 8000 }, WHEEL_VECTORS_TAB.name);
    const picked = await page.evaluate((name) => {
      const t = [...document.querySelectorAll('main.page [role="tab"]')].find((x) => (x.textContent || '').replace(/\s+/g, ' ').trim().startsWith(name));
      t?.click();
      return !!t;
    }, WHEEL_VECTORS_TAB.name);
    if (!picked) throw new Error('The Wheel vectors tab was not found after the reload');
    await page.waitForSelector('[data-widget-id="audit-wv"]', { timeout: 5000 });
    await settle(page, 400);
    await capture(page, combo, p, state, { shotAlways: true });
  });
}
// --- end d2-rr2 ---

/**
 * Mechanisms (item 7a plan A3b): New mechanism (the Type step with its six type cards), Lift, Create, the Devices step
 * empty and with two motors, then each step of the rail (Type with units and gravity, Calibrate, Check, Tune, Save),
 * and the Remove setup dialog, which removes the lift again so later pages see the project unchanged.  No test is
 * started and nothing is saved: the audit's combos share one simulator.
 */
async function visitMechanisms(page, combo, p) {
  const body = (id) => page.waitForSelector(`[data-mech-body="${id}"]`, { timeout: 5000 });
  const click = (sel) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el || el.disabled) return false;
      el.click();
      return true;
    }, sel);
  const made = await step(combo, p, 'New mechanism', async () => {
    if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
    await body('type');
    await settle(page, 250);
    await capture(page, combo, p, 'New mechanism');
    if (!(await click('[data-mech-type="lift"] input'))) throw new Error('No Lift type card in the Type step');
    await settle(page, 150);
    if (!(await click('[data-mech-create]'))) throw new Error('"Create lift" is missing or disabled after picking Lift');
    await body('devices');
    await settle(page, 250);
    await capture(page, combo, p, 'Lift: Devices');
  });
  if (!made) return;
  await step(combo, p, 'Lift: Devices with two motors', async () => {
    if (!(await click('[data-mech-add-motor]'))) throw new Error('No "Add a motor" button in the Devices step');
    await page.waitForSelector('[data-mech-motor="0"]', { timeout: 3000 });
    await click('[data-mech-add-motor]');
    await page.waitForSelector('[data-mech-motor="1"]', { timeout: 3000 });
    await settle(page, 250);
    await capture(page, combo, p, 'Lift: Devices with two motors');
  });
  for (const id of ['type', 'calibrate', 'check', 'tune', 'save']) {
    await step(combo, p, `Lift: ${id}`, async () => {
      if (!(await click(`[data-mech-step="${id}"]`))) throw new Error(`No "${id}" step in the Mechanisms rail`);
      await body(id);
      await settle(page, 250);
      await capture(page, combo, p, `Lift: ${id}`);
    });
  }
  // Calibrate, Check, and Tune (item 7a plan A3c): open each robot test card and the JOG branch.  A card only shows its
  // setup and a hold-to-run control; nothing is started, so the shared simulator stays idle.
  const openCard = async (cardId) => {
    const sel = `[data-mech-open="${cardId}"]`;
    const shut = await page.evaluate((s) => document.querySelector(s)?.getAttribute('aria-expanded') === 'false', sel);
    if (shut && !(await click(sel))) throw new Error(`The "${cardId}" test card cannot be opened`);
    await page.waitForSelector(`[data-mech-test="${cardId}"] .mx-test-body`, { timeout: 3000 });
  };
  const cardSteps = [
    ['calibrate', 'Lift: Calibrate, jog to the ends', async () => {
      if (!(await click('[data-mech-jog]'))) throw new Error('No "Jog" choice in the Calibrate step');
      await openCard('jog');
    }],
    ['check', 'Lift: Check, nudge', () => openCard('nudge')],
    ['check', 'Lift: Check, all checks', () => openCard('checks')],
    ['tune', 'Lift: Tune, step between positions', () => openCard('steps')],
    ['tune', 'Lift: Tune, optional step for kV', () => openCard('stepV')],
  ];
  for (const [id, state, open] of cardSteps) {
    await step(combo, p, state, async () => {
      if (!(await click(`[data-mech-step="${id}"]`))) throw new Error(`No "${id}" step in the Mechanisms rail`);
      await body(id);
      await open();
      await settle(page, 250);
      await capture(page, combo, p, state);
    });
  }
  await step(combo, p, 'Dialog: Remove setup', async () => {
    await click('[data-mech-step="type"]');
    await body('type');
    if (!(await click('[data-mech-remove]'))) throw new Error('No "Remove setup" button in the Type step');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    await settle(page, 400);
    await capture(page, combo, p, 'Dialog: Remove setup', { shotAlways: true });
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Remove setup');
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('The Remove setup dialog has no "Remove setup" button');
    await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
  });
  await closeDialogs(page);
}

/**
 * Measure automatically (plan item 10 S23, MECHANISM-TOOLS-SPEC 4.4): a new lift's Tune step with the panel, its slow
 * ramp card open (setup and the hold-to-run control only; nothing starts), then the results part with two of the
 * simulator's known-truth fixtures (lift ramp and step) loaded through the dev-only hook window.__kineticCharacterize
 * (pages/mechanisms/CharacterizePanel.tsx, only while the audit runs; never sent to the robot): the scatter, the verdicts,
 * and the table of fitted values, then again with a box of points excluded (dragged on the plot, then E), and Reset (the
 * keyboard must land on the panel's title).  Every state keeps a screenshot, and one log line per combo names the states
 * reached, so a run shows the panel was visited.  The lift is removed at the end, as visitMechanisms does.
 */
async function visitCharacterize(page, combo, p) {
  const body = (id) => page.waitForSelector(`[data-mech-body="${id}"]`, { timeout: 5000 });
  const click = (sel) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el || el.disabled) return false;
      el.click();
      return true;
    }, sel);
  const reached = [];
  const shoot = async (state, note = '') => {
    await capture(page, combo, p, state, { shotAlways: true });
    reached.push((state.replace(/^Lift: Tune, Measure automatically,? ?/, '') || 'panel') + note);
  };
  const made = await step(combo, p, 'Lift: Tune, Measure automatically', async () => {
    if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
    await body('type');
    if (!(await click('[data-mech-type="lift"] input'))) throw new Error('No Lift type card in the Type step');
    await settle(page, 150);
    if (!(await click('[data-mech-create]'))) throw new Error('"Create lift" is missing or disabled after picking Lift');
    await body('devices');
    if (!(await click('[data-mech-step="tune"]'))) throw new Error('No "tune" step in the Mechanisms rail');
    await body('tune');
    await page.waitForSelector('[data-mech-body="tune"] [data-mech-char]', { timeout: 3000 });
    await settle(page, 250);
    await shoot('Lift: Tune, Measure automatically');
  });
  if (!made) {
    log(`${combo.label}: Measure automatically panel NOT reached (see the errors)`);
    return;
  }
  await step(combo, p, 'Lift: Tune, Measure automatically, slow ramp', async () => {
    const sel = '[data-mech-open="charQs"]';
    const shut = await page.evaluate((s) => document.querySelector(s)?.getAttribute('aria-expanded') === 'false', sel);
    if (shut && !(await click(sel))) throw new Error('The slow ramp card cannot be opened');
    await page.waitForSelector('[data-mech-test="charQs"] .mx-test-body', { timeout: 3000 });
    await settle(page, 250);
    await shoot('Lift: Tune, Measure automatically, slow ramp');
  });
  // The measured values, before and after a box exclusion.  A capture checks at most six screens from the top: the
  // cards above the measured values are set aside (inline style, put back in finally) so every size reaches the
  // scatter, the verdicts, the table, and the buttons.
  const aside = () =>
    page.evaluate(() => {
      const result = document.querySelector('[data-mech-char-result]');
      const body = document.querySelector('[data-mech-body="tune"]');
      for (let el = result?.previousElementSibling; el; el = el.previousElementSibling) el.setAttribute('data-audit-aside', el.getAttribute('style') ?? '');
      const panel = result?.closest('[data-mech-char]');
      for (let el = panel?.previousElementSibling; el && body?.contains(el); el = el.previousElementSibling) {
        if (!el.matches('.mx-body-head')) el.setAttribute('data-audit-aside', el.getAttribute('style') ?? '');
      }
      document.querySelectorAll('[data-audit-aside]').forEach((el) => (el.style.display = 'none'));
    });
  const putBack = () =>
    page
      .evaluate(() =>
        document.querySelectorAll('[data-audit-aside]').forEach((el) => {
          el.setAttribute('style', el.getAttribute('data-audit-aside'));
          el.removeAttribute('data-audit-aside');
        }),
      )
      .catch(() => {});
  const loaded = await step(combo, p, 'Lift: Tune, Measure automatically, measured values', async () => {
    const dir = path.join(HERE, '..', '..', 'tests', 'fixtures', 'characterize');
    const run = (file, card) => {
      const f = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      return { card, test: f.test, columns: f.columns, rows: f.rows, params: f.params, values: f.result?.values ?? {} };
    };
    const runs = [run('lift-ramp-dt20.json', 'charQs'), run('lift-step-dt20.json', 'charDynF')];
    const ok = await page.evaluate((r) => globalThis.__kineticCharacterize?.load(r) ?? false, runs);
    if (!ok) throw new Error('window.__kineticCharacterize is missing (the audit flag is not set) or no panel is mounted');
    await page.waitForSelector('[data-mech-char-result] [data-mech-char-table]', { timeout: 3000 });
    try {
      await aside();
      await settle(page, 400);
      await shoot('Lift: Tune, Measure automatically, measured values');
    } finally {
      await putBack();
    }
  });
  if (loaded) {
    await step(combo, p, 'Lift: Tune, Measure automatically, box excluded', async () => {
      try {
        await aside();
        await page.waitForSelector('[data-mech-char-result] .sf-plot .u-over', { timeout: 3000 });
        const tableText = () => page.evaluate(() => document.querySelector('[data-mech-char-table]')?.textContent ?? '');
        const before = await tableText();
        // Drag a box over a slice of the plot (full height), then press E with the plot focused; try three slices in
        // turn until one holds points.
        let excluded = 0;
        for (const [a, b] of [[0.04, 0.22], [0.3, 0.55], [0.6, 0.96]]) {
          await page.evaluate(() => document.querySelector('[data-mech-char-result] .sf-plot')?.scrollIntoView({ block: 'center' }));
          await settle(page, 150);
          const r = await page.evaluate(() => {
            const o = document.querySelector('[data-mech-char-result] .sf-plot .u-over')?.getBoundingClientRect();
            return o && o.width > 20 && o.height > 20 ? { x: o.x, y: o.y, w: o.width, h: o.height } : null;
          });
          if (!r) throw new Error('The scatter plot has no drawing area to drag a box on');
          await page.mouse.move(r.x + r.w * a, r.y + 3);
          await page.mouse.down();
          await page.mouse.move(r.x + r.w * ((a + b) / 2), r.y + r.h / 2, { steps: 4 });
          await page.mouse.move(r.x + r.w * b, r.y + r.h - 3, { steps: 4 });
          await page.mouse.up();
          await settle(page, 150);
          await page.evaluate(() => document.querySelector('[data-mech-char-result] .sf-plot')?.focus());
          await page.keyboard.press('e');
          await settle(page, 200);
          excluded = await page.evaluate(() => {
            const m = /(\d+) excluded\./.exec(document.querySelector('[data-mech-char-result] .sf-summary')?.textContent ?? '');
            return m ? Number(m[1]) : 0;
          });
          if (excluded > 0) break;
        }
        if (!excluded) throw new Error('A box dragged over the scatter and E excluded no points');
        if ((await tableText()) === before) throw new Error(`${excluded} points were excluded, but the table of fitted values did not change`);
        await settle(page, 300);
        await shoot('Lift: Tune, Measure automatically, box excluded', ` (${excluded} points)`);
      } finally {
        await putBack();
      }
    });
    await step(combo, p, 'Lift: Tune, Measure automatically, after Reset', async () => {
      if (!(await click('[data-mech-char-reset]'))) throw new Error('No Reset button in the panel after loading runs');
      await page.waitForFunction(() => !document.querySelector('[data-mech-char-result]'), { timeout: 3000 });
      const focus = await page.evaluate(() => {
        const a = document.activeElement;
        return a?.closest('[data-mech-char]') && a.matches('h3') ? 'title' : `${a?.tagName ?? 'nothing'}${a?.className ? '.' + String(a.className).split(' ')[0] : ''}`;
      });
      if (focus !== 'title') throw new Error(`After Reset the keyboard is on ${focus}, not the panel's title`);
      await settle(page, 250);
      await shoot('Lift: Tune, Measure automatically, after Reset');
    });
  }
  await step(combo, p, 'Lift: Tune, Measure automatically, remove', async () => {
    await click('[data-mech-char-reset]');
    await click('[data-mech-step="type"]');
    await body('type');
    if (!(await click('[data-mech-remove]'))) throw new Error('No "Remove setup" button in the Type step');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Remove setup');
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('The Remove setup dialog has no "Remove setup" button');
    await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
  });
  await closeDialogs(page);
  // Name any state a failed step skipped, so a partial visit does not read as a full one.
  const missed = ['slow ramp', 'measured values', 'box excluded', 'after Reset'].filter((s) => !reached.some((r) => r.startsWith(s)));
  log(`${combo.label}: Measure automatically panel visited: ${reached.join('; ')}${missed.length ? `; MISSED: ${missed.join(', ')} (see the errors)` : ''}`);
}

/**
 * Flywheel speed-up and spin-down (plan item 10 S24, MECHANISM-TOOLS-SPEC 4.4.4): a new flywheel's Tune step, where the
 * Measure automatically panel ends with the flywheel card (pages/mechanisms/FlywheelIdCard.tsx).  Two of the simulator's
 * known-truth fixtures (the 5 s first-order STEP as the panel's quick step forward, and the COAST spin-down) are loaded
 * through the panel's dev-only hook window.__kineticCharacterize (only while the audit runs; never sent to the robot), so
 * the card shows K, tau, kV, kA, the verdicts, the heuristic kP card, and the spin-down readout; then the COAST card is
 * opened (setup and the hold-to-run control only; nothing starts).  The cards above the flywheel card are set aside
 * (inline style, put back in finally) so every size reaches it.  One log line per combo names the states reached, and the
 * flywheel is removed at the end.
 */
async function visitFlywheelId(page, combo, p) {
  const body = (id) => page.waitForSelector(`[data-mech-body="${id}"]`, { timeout: 5000 });
  const click = (sel) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el || el.disabled) return false;
      el.click();
      return true;
    }, sel);
  const reached = [];
  const shoot = async (state, note = '') => {
    await capture(page, combo, p, state, { shotAlways: true });
    reached.push((state.replace(/^Flywheel: Tune, speed-up and spin-down,? ?/, '') || 'card') + note);
  };
  const aside = () =>
    page.evaluate(() => {
      const card = document.querySelector('[data-mech-flyid]');
      const tune = document.querySelector('[data-mech-body="tune"]');
      for (let el = card?.previousElementSibling; el; el = el.previousElementSibling) el.setAttribute('data-audit-aside', el.getAttribute('style') ?? '');
      const panel = card?.closest('[data-mech-char]');
      for (let el = panel?.previousElementSibling; el && tune?.contains(el); el = el.previousElementSibling) {
        if (!el.matches('.mx-body-head')) el.setAttribute('data-audit-aside', el.getAttribute('style') ?? '');
      }
      document.querySelectorAll('[data-audit-aside]').forEach((el) => (el.style.display = 'none'));
    });
  const putBack = () =>
    page
      .evaluate(() =>
        document.querySelectorAll('[data-audit-aside]').forEach((el) => {
          el.setAttribute('style', el.getAttribute('data-audit-aside'));
          el.removeAttribute('data-audit-aside');
        }),
      )
      .catch(() => {});
  const made = await step(combo, p, 'Flywheel: Tune, speed-up and spin-down', async () => {
    if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
    await body('type');
    if (!(await click('[data-mech-type="flywheel"] input'))) throw new Error('No Flywheel type card in the Type step');
    await settle(page, 150);
    if (!(await click('[data-mech-create]'))) throw new Error('"Create flywheel" is missing or disabled after picking Flywheel');
    await body('devices');
    if (!(await click('[data-mech-step="tune"]'))) throw new Error('No "tune" step in the Mechanisms rail');
    await body('tune');
    await page.waitForSelector('[data-mech-body="tune"] [data-mech-flyid]', { timeout: 3000 });
    const dir = path.join(HERE, '..', '..', 'tests', 'fixtures', 'characterize');
    const run = (file, card) => {
      const f = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      return { card, test: f.test, columns: f.columns, rows: f.rows, params: f.params, values: f.result?.values ?? {} };
    };
    const runs = [run('flywheel-step-first-order-dt20.json', 'charDynF'), run('flywheel-coast-dt20.json', 'flyCoast')];
    const ok = await page.evaluate((r) => globalThis.__kineticCharacterize?.load(r) ?? false, runs);
    if (!ok) throw new Error('window.__kineticCharacterize is missing (the audit flag is not set) or no panel is mounted');
    await page.waitForSelector('[data-mech-flyid-values]', { timeout: 3000 });
    await page.waitForSelector('[data-mech-flyid-kp]', { timeout: 3000 });
    await page.waitForSelector('[data-mech-flyid-readout]', { timeout: 3000 });
    try {
      await aside();
      await settle(page, 400);
      await shoot('Flywheel: Tune, speed-up and spin-down');
    } finally {
      await putBack();
    }
  });
  if (made) {
    await step(combo, p, 'Flywheel: Tune, speed-up and spin-down, coast card', async () => {
      const sel = '[data-mech-open="flyCoast"]';
      const shut = await page.evaluate((s) => document.querySelector(s)?.getAttribute('aria-expanded') === 'false', sel);
      if (shut && !(await click(sel))) throw new Error('The spin-down card cannot be opened');
      await page.waitForSelector('[data-mech-test="flyCoast"] .mx-test-body', { timeout: 3000 });
      try {
        await aside();
        await settle(page, 300);
        await shoot('Flywheel: Tune, speed-up and spin-down, coast card');
      } finally {
        await putBack();
        await click(sel);
      }
    });
  }
  await step(combo, p, 'Flywheel: Tune, speed-up and spin-down, remove', async () => {
    await click('[data-mech-char-reset]');
    await click('[data-mech-step="type"]');
    await body('type');
    if (!(await click('[data-mech-remove]'))) throw new Error('No "Remove setup" button in the Type step');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Remove setup');
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('The Remove setup dialog has no "Remove setup" button');
    await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
  });
  await closeDialogs(page);
  const missed = ['card', 'coast card'].filter((s) => !reached.some((r) => r.startsWith(s)));
  log(`${combo.label}: flywheel speed-up and spin-down visited: ${reached.join('; ')}${missed.length ? `; MISSED: ${missed.join(', ')} (see the errors)` : ''}`);
}

/**
 * Practice Match (item 7b plan S6, PRACTICE-MATCH-SPEC 4.7): the page's first capture is Ready; then Setup, AUTO, the transition,
 * TELEOP, the Review (the match ended), and Full window.  The clock moves through the dev-only hook
 * window.__kineticPractice (pages/PracticePage.tsx, only while the audit runs): jumpPracticeClock() puts the running clock
 * in a period with some seconds left, without marks or tones; nothing is sent to the robot.  The clock is reset at the end.
 */
async function visitPractice(page, combo, p) {
  const has = await page.evaluate(() => typeof window.__kineticPractice?.jump === 'function').catch(() => false);
  if (!has) {
    errors.push({ combo: combo.label, where: `${p.label} › clock`, message: 'window.__kineticPractice is missing (a production build?): AUTO, the transition, TELEOP, Review, and Full window were not laid out' });
    return;
  }
  const periods = await page.evaluate(() => window.__kineticPractice.periods());
  const jump = (id, left) => page.evaluate((a, b) => window.__kineticPractice.jump(a, b), id, left);
  try {
    // Seconds left in each period for its capture: mid-AUTO, mid-transition, and TELEOP after a cue (BIOBUZZ unlocks
    // FLOWERS at 1:00 left, so the stack buttons are enabled there).
    // Setup (the checklist before Ready); nothing is sent to the robot, and it is closed again before the jumps.
    if (await page.evaluate(() => typeof window.__kineticPractice.setup === 'function')) {
      await step(combo, p, 'Setup', async () => {
        if (!(await page.evaluate(() => window.__kineticPractice.setup(true)))) throw new Error('Setup did not open');
        await page.waitForSelector('.pm-setup-list', { timeout: 3000 });
        await settle(page, 300);
        await capture(page, combo, p, 'Setup');
        await page.evaluate(() => window.__kineticPractice.setup(false));
      });
    }
    const shots = [
      ['AUTO', 'auto', 12],
      ['Transition', 'transition', 4],
      ['TELEOP', 'teleop', 45],
    ];
    for (const [state, kind, left] of shots) {
      const per = periods.find((x) => x.kind === kind);
      if (!per) continue;
      await step(combo, p, state, async () => {
        if (!(await jump(per.id, Math.min(left, Math.max(1, per.seconds - 1))))) throw new Error(`The practice clock did not jump to ${per.id}`);
        await settle(page, 350);
        await capture(page, combo, p, state);
      });
    }
    const last = periods[periods.length - 1];
    if (last) {
      await step(combo, p, 'Review', async () => {
        await jump(last.id, 0);
        // With season rules the Review group opens; with none (a plain clock) only the clock shows the end.
        await page.waitForSelector('[data-practice-review], .pm-digits.ended', { timeout: 4000 });
        await settle(page, 350);
        await capture(page, combo, p, 'Review', { shotAlways: true });
      });
    }
    await step(combo, p, 'Full window', async () => {
      await page.evaluate(() => window.__kineticPractice.full(true));
      await page.waitForSelector('[data-practice-full]', { timeout: 3000 });
      await settle(page, 300);
      await capture(page, combo, p, 'Full window', { shotAlways: true });
    });
    // 7b S8 and S10b: the practice log (a sample day of three matches, never saved) and the Robot events card (sample
    // chips and a held count over its limit, never applied).  Both sit low on a tall page, so each is scrolled into
    // view and checked where it is.
    await page.evaluate(() => window.__kineticPractice.full(false));
    // sample(true) is false with no season rules (a plain clock has neither card).
    if (await page.evaluate(() => typeof window.__kineticPractice.sample === 'function' && window.__kineticPractice.sample(true))) {
      for (const [state, sel] of [
        ['Robot events', '[data-practice-robot]'],
        ['Practice log', '[data-practice-session-table]'],
      ]) {
        await step(combo, p, state, async () => {
          await page.waitForSelector(sel, { timeout: 4000 });
          await scrollToEl(page, sel);
          await settle(page, 300);
          await captureHere(page, combo, p, state);
        });
      }
    }
  } finally {
    await page.evaluate(() => window.__kineticPractice?.reset()).catch(() => {});
    await closeDialogs(page);
  }
}

// ------------------------------------------------------------------------------------------------ Code & Deploy, Code Editor
/** The page area says so when Code & Deploy or the Code Editor shows its desktop-only fallback. */
const desktopOnly = (page) => page.evaluate(() => /Desktop app only/.test(document.querySelector('main.page')?.textContent || '')).catch(() => false);

/**
 * Code & Deploy, every combo: each tab of the Project card (Overview, History, Folder, GitHub, Robot; History also with
 * the changes of its newest commit shown) and of the Build & Deploy card (Build, Deploy, Commit), read from the cards'
 * tab strips (`#proj-tab-*`, `#ship-tab-*`), so a tab added later is visited too.  The tabs the page had are chosen
 * again afterwards.  The page needs the desktop bridge: in a plain browser it shows its desktop-only fallback, and the
 * steps are skipped, with a note.
 */
async function visitCodeDeploy(page, combo, p) {
  if (!(await page.$('[role="tab"][id^="proj-tab-"]'))) {
    runNotes.add(
      (await desktopOnly(page))
        ? 'The Code & Deploy tab steps were skipped: the page showed its desktop-only fallback (a plain browser has no desktop bridge).'
        : 'The Code & Deploy tab steps were skipped: the Project card has no tab strip (#proj-tab-*).',
    );
    return;
  }
  const tabsOf = (prefix) =>
    page.evaluate(
      (pre) =>
        [...document.querySelectorAll(`[role="tab"][id^="${pre}"]`)].map((t) => ({
          id: t.id,
          // the label without a count badge ("Commit 2")
          label: (t.textContent || '').replace(/\s*\d+\s*$/, '').replace(/\s+/g, ' ').trim(),
          selected: t.getAttribute('aria-selected') === 'true',
        })),
      prefix,
    );
  const choose = (id) =>
    page.evaluate((i) => {
      const t = document.getElementById(i);
      t?.click();
      return !!t;
    }, id);
  for (const [prefix, card] of [
    ['proj-tab-', 'Project'],
    ['ship-tab-', 'Build & Deploy'],
  ]) {
    const tabs = await tabsOf(prefix);
    const was = tabs.find((t) => t.selected);
    for (const t of tabs) {
      const state = `${card}: ${t.label}`;
      await step(combo, p, state, async () => {
        if (!(await choose(t.id))) throw new Error(`The ${t.label} tab (#${t.id}) went away`);
        await page.waitForFunction((i) => document.getElementById(i)?.getAttribute('aria-selected') === 'true', { timeout: 3000 }, t.id);
        await settle(page, Math.min(SETTLE_MS, 400));
        await capture(page, combo, p, state, { shotAlways: true });
      });
      if (t.id !== 'proj-tab-history') continue;
      // The newest commit's changes (a diff under the commit), then hidden again.  Skipped when the project has no
      // commits (no "Changes of …" button).
      const changes = `${card}: History, changes of a commit`;
      await step(combo, p, changes, async () => {
        const panel = '#proj-panel-history';
        await page.waitForSelector(`${panel} .cd-commits, ${panel} .hint`, { timeout: 5000 }).catch(() => {});
        const opened = await page.evaluate((sel) => {
          const b = document.querySelector(`${sel} button[aria-label^="Changes of "]`);
          b?.click();
          return !!b;
        }, panel);
        if (!opened) return;
        await page.waitForSelector(`${panel} .cd-diff`, { timeout: 5000 });
        await settle(page, 300);
        await capture(page, combo, p, changes, { shotAlways: true });
        await page.evaluate((sel) => document.querySelector(`${sel} button[aria-label^="Hide changes of "]`)?.click(), panel);
      });
    }
    if (was) await choose(was.id).catch(() => {});
    await settle(page, 150);
  }
}

/**
 * Code Editor, every combo: (1) a Java file opened from the Explorer tree (the first .java file it shows; the tree
 * opens the TeamCode package on the first visit), (2) the Outline and Problems side panels, Search with the query
 * "class", and the Explorer again, (3) the project's top README.md opened from the tree, in the Split and Document
 * views, (4) Go to file (Ctrl+P) with a query, (5) an SVG picture opened through Go to file, and (6) the Output panel,
 * shown from the status bar and hidden again.  The editor needs the desktop bridge and a project folder: in a plain
 * browser the page shows its desktop-only fallback and the steps are skipped, with a note; so is a step whose file the
 * project does not have.
 */
async function visitEditor(page, combo, p) {
  // The workbench loads on the first visit (CodeMirror is large): wait for it, or for a fallback.
  await page
    .waitForFunction(() => !!document.querySelector('main.page .ed-page') || /Desktop app only|Open your project first/.test(document.querySelector('main.page')?.textContent || ''), { timeout: 15000 })
    .catch(() => {});
  if (!(await page.$('main.page .ed-page'))) {
    runNotes.add(
      (await desktopOnly(page))
        ? 'The Code Editor steps were skipped: the page showed its desktop-only fallback (a plain browser has no desktop bridge).'
        : 'The Code Editor steps were skipped: the workbench did not open (no project folder?).',
    );
    return;
  }
  /** Shows a side panel by its activity button (left open when it already shows). */
  const side = (name) =>
    page.evaluate((n) => {
      const b = [...document.querySelectorAll('.ed-activity-btn')].find((x) => (x.getAttribute('aria-label') || '').startsWith(n));
      if (!b) return false;
      if (b.getAttribute('aria-pressed') !== 'true') b.click();
      return true;
    }, name);
  const showSide = async (name) => {
    if (!(await side(name))) throw new Error(`No ${name} button in the editor's activity bar`);
    await page.waitForFunction((n) => document.querySelector('aside.ed-side')?.getAttribute('aria-label') === n, { timeout: 3000 }, name);
  };
  /** Clicks the tree item whose path matches (the first in tree order, or the shortest path); its path, or null. */
  const treeOpen = (re, { shortest = false } = {}) =>
    page.evaluate(
      (s, short) => {
        const rx = new RegExp(s, 'i');
        const hits = [...document.querySelectorAll('.ed-tree [role="treeitem"][data-path]')].filter((x) => rx.test(x.getAttribute('data-path') || ''));
        if (short) hits.sort((a, b) => a.getAttribute('data-path').length - b.getAttribute('data-path').length);
        hits[0]?.click();
        return hits[0] ? hits[0].getAttribute('data-path') : null;
      },
      re.source,
      shortest,
    );
  const activeIs = (re) => page.waitForFunction((s) => new RegExp(s, 'i').test(document.querySelector('.ed-tab.active')?.getAttribute('title') || ''), { timeout: 8000 }, re.source);
  const mdView = (label) =>
    page.evaluate((l) => {
      const b = [...document.querySelectorAll('[role="radiogroup"][aria-label="Markdown view"] [role="radio"]')].find((x) => x.textContent.trim() === l);
      b?.click();
      return !!b;
    }, label);
  /** Opens Go to file with Ctrl+P (the page's shortcut) and types the query; resolves once the list is read. */
  const quickOpen = async (query) => {
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyP');
    await page.keyboard.up('Control');
    await page.waitForSelector('.ed-quick-input', { timeout: 3000 });
    await page.type('.ed-quick-input', query);
    await page.waitForFunction(() => !/Listing files/.test(document.querySelector('.ed-quick-list')?.textContent || ''), { timeout: 8000 });
  };

  let java = null;
  try {
    await step(combo, p, 'Java file', async () => {
      await showSide('Explorer');
      await page.waitForSelector('.ed-tree [role="treeitem"]', { timeout: 8000 });
      // The first visit opens the TeamCode package a level at a time: give it a moment to show its files.
      await page.waitForFunction(() => [...document.querySelectorAll('.ed-tree [data-path]')].some((x) => /\.java$/i.test(x.getAttribute('data-path') || '')), { timeout: 5000 }).catch(() => {});
      java = await treeOpen(/\.java$/);
      if (!java) {
        runNotes.add('The Code Editor Java steps were skipped: the Explorer showed no .java file.');
        return;
      }
      await activeIs(/\.java$/);
      await page.waitForSelector('#ed-content .cm-editor', { timeout: 8000 });
      await settle(page, 700); // the live checks run 300 ms after the text settles
      await capture(page, combo, p, 'Java file', { shotAlways: true });
    });
    if (java) {
      for (const name of ['Outline', 'Problems']) {
        await step(combo, p, name, async () => {
          await showSide(name);
          await settle(page, 400);
          await capture(page, combo, p, name, { shotAlways: true });
        });
      }
    }
    await step(combo, p, 'Search: class', async () => {
      await showSide('Search');
      const box = 'aside.ed-side .ed-search-box input';
      await page.waitForSelector(box, { timeout: 3000 });
      await page.click(box, { clickCount: 3 });
      await page.type(box, 'class');
      await page.waitForFunction(() => !!document.querySelector('.ed-results li'), { timeout: 8000 }).catch(() => {});
      await settle(page, 400);
      await capture(page, combo, p, 'Search: class', { shotAlways: true });
    });
    await step(combo, p, 'Explorer', async () => {
      await showSide('Explorer');
      await settle(page, 300);
      await capture(page, combo, p, 'Explorer', { shotAlways: true });
    });

    let readme = null;
    await step(combo, p, 'Markdown: Split', async () => {
      readme = await treeOpen(/[\\/]readme\.md$/, { shortest: true });
      if (!readme) {
        runNotes.add('The Code Editor Markdown steps were skipped: the Explorer showed no README.md.');
        return;
      }
      await activeIs(/readme\.md$/);
      await page.waitForSelector('[role="radiogroup"][aria-label="Markdown view"]', { timeout: 5000 });
      await mdView('Split');
      await page.waitForSelector('#ed-content.split', { timeout: 3000 });
      await settle(page, 600); // pictures in the preview
      await capture(page, combo, p, 'Markdown: Split', { shotAlways: true });
    });
    if (readme) {
      await step(combo, p, 'Markdown: Document', async () => {
        await mdView('Document');
        await page.waitForFunction(() => !document.querySelector('#ed-content.split') && !document.querySelector('#ed-content .cm-editor'), { timeout: 3000 });
        await settle(page, 500);
        await capture(page, combo, p, 'Markdown: Document', { shotAlways: true });
        await mdView('Split'); // the default view again
      });
    }

    await step(combo, p, 'Dialog: Go to file', async () => {
      await quickOpen('java');
      await settle(page, 300);
      await capture(page, combo, p, 'Dialog: Go to file', { shotAlways: true });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.ed-quick'), { timeout: 3000 });
    });

    await step(combo, p, 'Image (SVG)', async () => {
      await quickOpen('.svg');
      if (!(await page.$('.ed-quick-list [role="option"]'))) {
        await page.keyboard.press('Escape');
        runNotes.add('The Code Editor "Image (SVG)" step was skipped: the project has no .svg file.');
        return;
      }
      await page.keyboard.press('Enter');
      await activeIs(/\.svg$/);
      await page.waitForSelector('#ed-content .ed-img', { timeout: 5000 });
      await settle(page, 500);
      await capture(page, combo, p, 'Image (SVG)', { shotAlways: true });
    });

    await step(combo, p, 'Output panel', async () => {
      // with the Java file in front (its editor shares the column with the panel)
      if (java) await page.evaluate((jp) => [...document.querySelectorAll('.ed-tab')].find((x) => x.getAttribute('title') === jp)?.click(), java);
      const output = (want) =>
        page.evaluate((w) => {
          const b = [...document.querySelectorAll('.ed-status button[aria-pressed]')].find((x) => /Output/.test(x.textContent || ''));
          if (b && (b.getAttribute('aria-pressed') === 'true') !== w) b.click();
          return !!b;
        }, want);
      if (!(await output(true))) throw new Error('No Output button in the editor status bar');
      await page.waitForSelector('.ed-output', { timeout: 3000 });
      await settle(page, 400);
      await capture(page, combo, p, 'Output panel', { shotAlways: true });
      await output(false);
    });
  } finally {
    await closeDialogs(page);
    await side('Explorer').catch(() => {});
  }
}

// ------------------------------------------------------------------------------------------------ Hardware: Robot health
/**
 * Runs the checks on the screen as it is (no stepping through the page from its top, which capture() does and which
 * stops after six screens, short of the Device Tester at the bottom of a tall Hardware page) and records the result.
 */
async function captureHere(page, combo, pageDef, state) {
  if (!(await page.evaluate(() => !!window.__uiAudit))) await page.evaluate(CHECKS);
  const base = path.join(SHOTS, combo.id, `${pageDef.id}__${slug(state)}`);
  fs.mkdirSync(path.dirname(base), { recursive: true });
  const res = await page.evaluate(() => window.__uiAudit.run({}));
  const shot = `${base}.png`;
  await page.screenshot({ path: shot });
  let shotFlagged = null;
  if (res.findings.length) {
    await page.evaluate((f) => window.__uiAudit.outline(f), res.findings);
    shotFlagged = `${base}__flagged.png`;
    await page.screenshot({ path: shotFlagged });
    await page.evaluate(() => window.__uiAudit.clearOutline());
    for (const f of res.findings) f.shot = shotFlagged;
  }
  results.push({ combo: combo.label, comboId: combo.id, page: pageDef.id, pageLabel: pageDef.label, state, findings: res.findings, stats: res.stats, shot, shotFlagged });
}

/** Scrolls the element at `sel` to the top of its scroller; false when it is not on the page. */
const scrollToEl = (page, sel) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    el?.scrollIntoView({ block: 'start' });
    return !!el;
  }, sel);

const TESTER_CARD = 'section[aria-label="Device Tester"]';

/**
 * Hardware page, Robot health (DIAGNOSTICS plan T6 and T13), in the deep combos: (1) the Hubs card, (2) the "Hub LED
 * codes" dialog, (3) the Hubs card with latched faults (needs the simulator started with --hubs 4 --faults all; skipped
 * when no fault latches), (4) the Loop time card, (5) the Device Tester on the simulator: started, the current limit
 * set to 0.1 A (its "free-spinning motor" hint), Practice stop (its run view counting and stopped), the first motor's
 * timed run until the guard trips (its run view counting and with the fault), the latched fault banner and the motor
 * cards with the Run buttons blocked and the last-run statistics, the "Turn off the current limit?"
 * confirmation (cancelled), and Clear (the card and its motor cards again); then the tester is stopped.  One combo at a time runs the tester, and only in the idle state
 * with no other OpMode active.  (6) Settings > Network > Robot health.
 */
async function visitHardware(page, combo, p) {
  const hubs = '#hardware-hubs';
  await step(combo, p, 'Hubs card', async () => {
    await closeDialogs(page);
    if (!(await scrollToEl(page, hubs))) throw new Error('The Hubs card (#hardware-hubs) is not on the Hardware page');
    await settle(page, 400);
    await captureHere(page, combo, p, 'Hubs card');
  });
  await step(combo, p, 'Dialog: Hub LED codes', async () => {
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('main.page button')].find((x) => x.getBoundingClientRect().width > 0 && (x.getAttribute('aria-label') || x.textContent || '').replace(/\s+/g, ' ').trim() === 'Hub LED codes');
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('No button named "Hub LED codes" on the Hardware page');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    await settle(page, 300);
    await capture(page, combo, p, 'Dialog: Hub LED codes', { shotAlways: true });
    await closeDialogs(page);
  });
  await step(combo, p, 'Hubs card: faults', async () => {
    // The fault toggles are on only when the simulator was started with --faults: then a fault latches within seconds.
    const latched = await page.waitForSelector(`${hubs} [aria-label="Latched faults"]`, { timeout: 8000 }).then(
      () => true,
      () => false,
    );
    if (!latched) return;
    await scrollToEl(page, hubs);
    await settle(page, 300);
    await captureHere(page, combo, p, 'Hubs card: faults');
  });
  await step(combo, p, 'Loop time card', async () => {
    if (!(await scrollToEl(page, 'section[aria-label="Loop time"]'))) throw new Error('The Loop time card is not on the Hardware page');
    await settle(page, 300);
    await captureHere(page, combo, p, 'Loop time card');
  });
  if (combo.conn === 'connected' && !combo.run) await withTesterLock(() => visitDeviceTester(page, combo, p), page);
  await visitFaultChip(page, combo, p);
  const settings = readPages().find((x) => x.id === 'settings');
  if (settings) {
    await step(combo, settings, 'Network: Robot health', async () => {
      await closeDialogs(page);
      await goPage(page, settings);
      const ok = await page.evaluate(() => {
        const t = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => /network/i.test(x.textContent || ''));
        t?.click();
        return !!t;
      });
      if (!ok) throw new Error('The Settings Network tab was not found');
      await page.waitForSelector('#settings-robothealth', { timeout: 5000 });
      await scrollToEl(page, '#settings-robothealth');
      await settle(page, 300);
      await captureHere(page, combo, settings, 'Network: Robot health');
    });
    await goPage(page, p).catch(() => {});
  }
}

/** The Device Tester part of visitHardware (under the tester lock). */
async function visitDeviceTester(page, combo, p) {
  const st = await simState();
  const tester = (st?.opmodes || []).find((o) => /device tester/i.test(o.name));
  if (!tester || activeName(st?.state)) return; // an older simulator, or another OpMode runs: left alone
  // a loaded laptop can take several seconds to show the started tester
  const running = () => page.waitForFunction((s) => !!document.querySelector(`${s} .badge.ok`), { timeout: 12000 }, TESTER_CARD);
  // The current limit field: another combo's page that shows the running tester sends its own limit, so the audit sets
  // its 0.1 A again right before a hold (0.2 first, so the field sees a change and sends it).
  const field = `${TESTER_CARD} .sp-limit-input`;
  const setLimit = async (amps) => {
    await page.waitForSelector(field, { timeout: 3000 });
    await page.evaluate((s) => {
      const el = document.querySelector(s);
      el.focus();
      el.select();
    }, field);
    await page.keyboard.type(amps);
    await page.keyboard.press('Enter');
  };
  let started = false;
  try {
    const ok = await step(combo, p, 'Device Tester: running, 0.1 A limit', async () => {
      await simOp('init', tester.name);
      started = true;
      await sleep(400);
      await simOp('start', tester.name);
      await running();
      // a 0.1 A limit: any held motor trips the guard (and the "free-spinning motor" hint shows)
      await setLimit('0.1');
      await sleep(400);
      await scrollToEl(page, TESTER_CARD);
      await settle(page, 300);
      await captureHere(page, combo, p, 'Device Tester: running, 0.1 A limit');
    });
    if (!ok) return;
    const tripped = await step(combo, p, 'Device Tester: fault latched', async () => {
      // solo-hw: the first timed run of the app session waits for Practice stop (its run view is checked as it shows);
      // the page keeps focus emulated, so the countdown's focus check and blur stop see a focused window
      await focusPage(page);
      await practiceStopIn(page, combo, p, TESTER_CARD, 'Device Tester: Practice stop');
      let latched = false;
      for (let attempt = 0; attempt < 2 && !latched; attempt++) {
        await closeRunView(page);
        await setLimit('0.2');
        await setLimit('0.1');
        await sleep(300);
        const box = await page.evaluate((s) => {
          const b = [...document.querySelectorAll(`${s} .sp-dev .btn.sp-hold`)].find((x) => !x.disabled && x.closest('.sp-dev')?.querySelector('.badge')?.textContent.trim() === 'Motor');
          if (!b) return null;
          b.scrollIntoView({ block: 'center' });
          const r = b.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }, TESTER_CARD);
        if (!box) throw new Error('No enabled Run button on a motor card of the Device Tester');
        // the timed run (solo-hw): one click, the 3 s countdown, then the motor runs until the guard trips (no key or
        // click while it runs: either would stop it)
        await page.mouse.click(box.x, box.y);
        await page.waitForSelector(RUN_VIEW, { timeout: 3000 });
        if (attempt === 0 && (await page.$(`${RUN_VIEW}.ro-t-count`))) {
          await settle(page, 300);
          await captureHere(page, combo, p, 'Device Tester: run view, counting');
        }
        latched = await page.waitForSelector(`${TESTER_CARD} .sp-tester-fault`, { timeout: 10000 }).then(
          () => true,
          () => false,
        );
        if (!latched) {
          const why = await page.evaluate((s) => document.querySelector(`${s} .ro-instruction`)?.textContent ?? '', RUN_VIEW);
          if (attempt === 1) throw new Error(`A timed run with a 0.1 A current limit did not latch a fault in the Device Tester${why ? ` (${why})` : ''}`);
          continue;
        }
        if (await page.waitForSelector(`${RUN_VIEW}.ro-t-fault`, { timeout: 2000 }).then(() => true, () => false)) {
          await settle(page, 300);
          await captureHere(page, combo, p, 'Device Tester: run view, fault');
        }
        await closeRunView(page);
      }
      if (!latched) throw new Error('A timed run with a 0.1 A current limit did not latch a fault in the Device Tester');
      await scrollToEl(page, TESTER_CARD);
      await settle(page, 500);
      await captureHere(page, combo, p, 'Device Tester: fault latched');
      // the motor cards: the hold buttons blocked with the reason, and the last hold's statistics
      await scrollToEl(page, `${TESTER_CARD} .sp-dev-grid`);
      await settle(page, 300);
      await captureHere(page, combo, p, 'Device Tester: fault latched, motor cards');
    });
    if (!tripped) return;
    await step(combo, p, 'Dialog: Turn off the current limit', async () => {
      const ok = await page.evaluate((s) => {
        const sw = document.querySelector(`${s} .sp-limit [role="switch"]`);
        sw?.click();
        return !!sw;
      }, TESTER_CARD);
      if (!ok) throw new Error('No "Current checks" switch in the Device Tester');
      await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
      await settle(page, 300);
      await capture(page, combo, p, 'Dialog: Turn off the current limit', { shotAlways: true });
      await cancelDialog(page); // the limit stays on
    });
    await step(combo, p, 'Device Tester: fault cleared', async () => {
      const ok = await page.evaluate((s) => {
        const b = [...document.querySelectorAll(`${s} .sp-tester-fault button`)].find((x) => /clear/i.test(x.textContent || ''));
        b?.click();
        return !!b;
      }, TESTER_CARD);
      if (!ok) throw new Error('The fault banner has no Clear button');
      // with the simulator's fault toggles on, another trip can latch again at once: then the banner stays
      await page.waitForFunction((s) => !document.querySelector(`${s} .sp-tester-fault`), { timeout: 3000 }, TESTER_CARD).catch(() => {});
      await scrollToEl(page, TESTER_CARD);
      await settle(page, 300);
      await captureHere(page, combo, p, 'Device Tester: fault cleared');
      await scrollToEl(page, `${TESTER_CARD} .sp-dev-grid`);
      await settle(page, 300);
      await captureHere(page, combo, p, 'Device Tester: fault cleared, motor cards');
    });
  } finally {
    if (started) {
      await simOp('stop', tester.name).catch(() => {});
      await page.waitForFunction((s) => !document.querySelector(`${s} .badge.ok`), { timeout: 4000 }, TESTER_CARD).catch(() => {});
    }
  }
}

/**
 * Hardware page quick wins (item 7a A1, MECHANISM-TOOLS-SPEC §4.8 (a) to (c)), in the deep combos after visitHardware:
 * (1) Copy device report (the clipboard holds the report; its toast), then on the simulator with the tester running
 * (one combo at a time, idle state, no other OpMode): (2) the first motor card in velocity mode with a catalog motor
 * (ticks/s and its RPM), (3) with "Other" and typed counts, (4) Identify on that motor, and (5) the one-line link to the
 * Mechanisms page.  The card goes back to power mode with no motor picked, and the tester is stopped.
 * Then the checks of item 7a A5 (§4.8 (d) to (g)): (6) the sign check on a motor card (the launcher when the simulator
 * runs --profile mechanisms, where it must read OK), (7) with the simulator's reversedEncoder fault it must read Reversed
 * (the fault is turned off again), (8) the paired-motor nudge (the lift pair when there is one, which must move
 * together), (9) the servo range finder on the first servo card (quick positions, Mark min and Mark max, the clamp line,
 * a named position, Go limp, the PWM range with its warning), (10) the "Widen the PWM range" confirmation (cancelled),
 * and (11) the strip charts with live readings at 5 Hz (position, velocity, and current).  The marks, the named position,
 * the fault, and the monitor are put back.
 */
async function visitHardwareQuickWins(page, combo, p) {
  await step(combo, p, 'Copy device report', async () => {
    await closeDialogs(page);
    await dismissToasts(page);
    // the page's clipboard write is caught in the page (the laptop's own clipboard is left alone)
    await page.evaluate(() => {
      window.__auditClip = null;
      Object.defineProperty(navigator.clipboard, 'writeText', {
        configurable: true,
        value: (t) => {
          window.__auditClip = String(t);
          return Promise.resolve();
        },
      });
    });
    try {
      const ok = await page.evaluate(() => {
        const b = [...document.querySelectorAll('main.page button')].find((x) => (x.textContent || '').trim() === 'Copy device report');
        if (!b) return null;
        b.scrollIntoView({ block: 'center' });
        if (b.disabled) return 'disabled';
        b.click();
        return 'clicked';
      });
      if (!ok) throw new Error('No "Copy device report" button on the Hardware page');
      if (ok === 'clicked') {
        const text = await page.waitForFunction(() => window.__auditClip, { timeout: 3000 }).then(
          (h) => h.jsonValue(),
          () => null,
        );
        if (!text || !text.startsWith('Kinetic device report\n')) throw new Error('Copy device report did not copy the device report');
        await page.waitForSelector('[class*="toast"]', { timeout: 3000 }).catch(() => {});
      }
    } finally {
      await page.evaluate(() => delete navigator.clipboard.writeText).catch(() => {});
    }
    await settle(page, 300);
    await captureHere(page, combo, p, 'Copy device report');
    await dismissToasts(page);
  });
  if (combo.conn !== 'connected' || combo.run) return;
  await withTesterLock(async () => {
    const st = await simState();
    const tester = (st?.opmodes || []).find((o) => /device tester/i.test(o.name));
    if (!tester || activeName(st?.state)) return;
    const motorCard = `${TESTER_CARD} .sp-dev[data-audit-quick]`;
    let started = false;
    try {
      const ok = await step(combo, p, 'Device Tester: velocity mode', async () => {
        await simOp('init', tester.name);
        started = true;
        await sleep(400);
        await simOp('start', tester.name);
        await page.waitForFunction((s) => !!document.querySelector(`${s} .badge.ok`), { timeout: 6000 }, TESTER_CARD);
        const marked = await page.evaluate((s) => {
          const c = [...document.querySelectorAll(`${s} .sp-dev`)].find((x) => x.querySelector('.badge')?.textContent.trim() === 'Motor' && x.querySelector('[role="radiogroup"]'));
          if (!c) return false;
          c.setAttribute('data-audit-quick', '1');
          [...c.querySelectorAll('[role="radio"]')].find((b) => b.textContent.trim() === 'Velocity')?.click();
          return true;
        }, TESTER_CARD);
        if (!marked) throw new Error('No motor card with a Power / Velocity choice in the Device Tester');
        await page.waitForSelector(`${motorCard} select`, { timeout: 3000 });
        const first = await page.evaluate((s) => document.querySelector(`${s} select optgroup option`)?.value ?? null, motorCard);
        if (!first) throw new Error('The motor picker lists no catalog motors');
        await page.select(`${motorCard} select`, first);
        await page.waitForFunction((s) => /RPM/.test(document.querySelector(`${s} .sp-dev-rpm`)?.textContent || ''), { timeout: 3000 }, motorCard);
        await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), motorCard);
        await settle(page, 300);
        await captureHere(page, combo, p, 'Device Tester: velocity mode');
      });
      if (!ok) return;
      await step(combo, p, 'Device Tester: velocity, Other motor', async () => {
        await page.select(`${motorCard} select`, 'other');
        await page.waitForSelector(`${motorCard} .sp-dev-cpr`, { timeout: 3000 });
        await page.evaluate((s) => {
          const el = document.querySelector(`${s} .sp-dev-cpr`);
          el.focus();
          el.select();
        }, motorCard);
        await page.keyboard.type('28');
        await page.keyboard.press('Enter');
        await page.waitForFunction((s) => /RPM$/.test((document.querySelector(`${s} .sp-dev-rpm`)?.textContent || '').trim()), { timeout: 3000 }, motorCard);
        await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), motorCard);
        await settle(page, 300);
        await captureHere(page, combo, p, 'Device Tester: velocity, Other motor');
      });
      await step(combo, p, 'Device Tester: Identify', async () => {
        // the 0.1 A limit an earlier step typed would trip the guard on the nudge: the tester's default first
        const field = await page.evaluate((s) => {
          const el = document.querySelector(`${s} .sp-limit-input`);
          if (!el) return false;
          el.focus();
          el.select();
          return true;
        }, TESTER_CARD);
        if (field) {
          await page.keyboard.type('8');
          await page.keyboard.press('Enter');
          await sleep(300);
        }
        const clicked = await page.evaluate((s) => {
          const b = document.querySelector(`${s} .sp-identify`);
          if (!b || b.disabled) return false;
          b.click();
          return true;
        }, motorCard);
        if (!clicked) throw new Error('The motor card’s Identify button is missing or disabled while the tester runs');
        await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), motorCard);
        await sleep(120);
        await captureHere(page, combo, p, 'Device Tester: Identify');
        await page.waitForFunction((s) => !document.querySelector(`${s} .sp-identify.busy`), { timeout: 3000 }, motorCard);
      });
      await step(combo, p, 'Device Tester: Mechanisms link', async () => {
        if (!(await page.evaluate((s) => {
          const el = document.querySelector(`${s} .sp-mech-link`);
          el?.scrollIntoView({ block: 'center' });
          return !!el;
        }, TESTER_CARD)))
          throw new Error('No Mechanisms page link in the Device Tester');
        await settle(page, 300);
        await captureHere(page, combo, p, 'Device Tester: Mechanisms link');
      });
      // ---- 7a A5: sign check, paired nudge, servo range finder, strip charts
      const signCard = `${TESTER_CARD} .sp-dev[data-audit-sign]`;
      /** Clicks the button with this text inside `sel`; false when it is missing or disabled. */
      const clickIn = (sel, text) =>
        page.evaluate(
          (s, t) => {
            const b = [...document.querySelectorAll(`${s} button`)].find((x) => (x.textContent || '').replace(/\s+/g, ' ').trim() === t);
            if (!b || b.disabled) return false;
            b.click();
            return true;
          },
          sel,
          text,
        );
      /** Waits for a check result badge (not "Checking…") inside `sel` and returns its word. */
      const resultWord = (sel) =>
        page
          .waitForFunction(
            (s) => {
              const b = document.querySelector(`${s} .sp-check-result .badge`);
              return b && !b.classList.contains('off') ? b.textContent.replace(/\s+/g, ' ').trim() : null;
            },
            { timeout: 4000 },
            sel,
          )
          .then((h) => h.jsonValue());
      const simFault = (flag, on) => simCall({ t: 'simFault', flag, on, req: ++reqId }, { waitFor: (g) => !!g.result, timeoutMs: 3000 });
      let signName = null;
      const signed = await step(combo, p, 'Device Tester: sign check', async () => {
        signName = await page.evaluate((s) => {
          const name = (c) => c.querySelector('.sp-dev-name')?.textContent.trim();
          const cards = [...document.querySelectorAll(`${s} .sp-dev`)].filter((c) => [...c.querySelectorAll('button')].some((b) => (b.textContent || '').trim() === 'Sign check'));
          const c = cards.find((x) => name(x) === 'launcher') || cards[0];
          if (!c) return null;
          c.setAttribute('data-audit-sign', '1');
          return name(c);
        }, TESTER_CARD);
        if (!signName) throw new Error('No motor card with a Sign check button in the Device Tester');
        if (!(await clickIn(signCard, 'Sign check'))) throw new Error(`The Sign check button of ${signName} is disabled while the tester runs`);
        const word = await resultWord(signCard);
        if (signName === 'launcher' && word !== '✓ OK') throw new Error(`Sign check of launcher on the simulator read "${word}", expected OK`);
        await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), signCard);
        await settle(page, 300);
        await captureHere(page, combo, p, 'Device Tester: sign check');
      });
      if (signed && signName === 'launcher') {
        await step(combo, p, 'Device Tester: sign check, reversed encoder', async () => {
          const r = await simFault('reversedEncoder', true);
          if (!r?.result?.ok) return; // a simulator without the mechanism faults: nothing to show
          try {
            await sleep(300);
            if (!(await clickIn(signCard, 'Sign check'))) throw new Error('The Sign check button is disabled after the first check');
            const word = await resultWord(signCard);
            if (word !== '⇄ Reversed') throw new Error(`Sign check with a reversed encoder read "${word}", expected Reversed`);
            await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), signCard);
            await settle(page, 300);
            await captureHere(page, combo, p, 'Device Tester: sign check, reversed encoder');
          } finally {
            await simFault('reversedEncoder', false);
          }
        });
      }
      const pair = `${TESTER_CARD} [data-pair-nudge]`;
      await step(combo, p, 'Device Tester: paired motors', async () => {
        const picked = await page.evaluate((s) => {
          const labels = [...document.querySelectorAll(`${s} .sp-pair-motor`)];
          if (labels.length < 2) return null;
          const name = (l) => l.querySelector('.mono')?.textContent.trim();
          const lift = ['liftLeft', 'liftRight'].map((n) => labels.find((l) => name(l) === n));
          const two = lift.every(Boolean) ? lift : labels.slice(0, 2);
          for (const l of two) if (!l.querySelector('input').checked) l.querySelector('input').click();
          return two.map(name);
        }, TESTER_CARD);
        if (!picked) return; // fewer than two motors: no pair nudge
        await page.waitForFunction((s) => !document.querySelector(`${s} .sp-pair-go`)?.disabled, { timeout: 3000 }, pair);
        if (!(await clickIn(pair, 'Nudge both'))) throw new Error('Nudge both stays disabled with two motors picked');
        const word = await resultWord(pair);
        if (picked.join() === 'liftLeft,liftRight' && word !== '✓ Together') throw new Error(`The lift pair nudge read "${word}", expected Together`);
        await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), pair);
        await settle(page, 300);
        await captureHere(page, combo, p, 'Device Tester: paired motors');
      });
      const servoCard = `${TESTER_CARD} .sp-dev[data-audit-servo]`;
      let servoName = null;
      await step(combo, p, 'Device Tester: servo range finder', async () => {
        servoName = await page.evaluate((s) => {
          const all = [...document.querySelectorAll(`${s} .sp-dev`)].filter((c) => c.querySelector('[data-servo-range]'));
          const c = all.find((x) => x.querySelector('[data-servo-range="wrist"]')) || all[0];
          if (!c) return null;
          c.setAttribute('data-audit-servo', '1');
          return c.querySelector('[data-servo-range]').getAttribute('data-servo-range');
        }, TESTER_CARD);
        if (!servoName) return; // no positional servo in this configuration
        const mark = async (q, which) => {
          if (!(await clickIn(`${servoCard} [aria-label="${servoName} quick positions"]`, q))) throw new Error(`The ${q} quick position of ${servoName} is disabled`);
          await sleep(200);
          if (!(await clickIn(servoCard, which))) throw new Error(`${which} is disabled after a quick position`);
        };
        await mark('0.25', 'Mark min');
        await mark('0.75', 'Mark max');
        await clickIn(`${servoCard} [aria-label="${servoName} fine jog"]`, '+0.005');
        await page.waitForFunction((s) => /Clamped: every command stays from 0\.250 to 0\.750/.test(document.querySelector(s)?.textContent || ''), { timeout: 3000 }, servoCard);
        await page.evaluate((s) => {
          const d = document.querySelector(`${s} details.srf-more`);
          if (d) d.open = true;
        }, servoCard);
        await page.focus(`${servoCard} .srf-add input`);
        await page.keyboard.type('open');
        await page.keyboard.press('Enter');
        await page.waitForFunction((s) => [...document.querySelectorAll(`${s} .srf-preset-name`)].some((x) => x.textContent.trim() === 'OPEN'), { timeout: 3000 }, servoCard);
        if (!(await clickIn(servoCard, 'Go limp (PWM off)'))) throw new Error('Go limp is disabled while the tester runs');
        await page.waitForFunction((s) => /PWM is off: the servo is limp/.test(document.querySelector(s)?.textContent || ''), { timeout: 3000 }, servoCard);
        await page.evaluate((s) => {
          const d = document.querySelector(`${s} details.srf-pwm`);
          if (d) d.open = true;
          document.querySelector(s)?.scrollIntoView({ block: 'start' });
        }, servoCard);
        await settle(page, 300);
        await captureHere(page, combo, p, 'Device Tester: servo range finder');
        await page.evaluate((s) => document.querySelector(`${s} .srf-pwm`)?.scrollIntoView({ block: 'center' }), servoCard);
        await settle(page, 200);
        await captureHere(page, combo, p, 'Device Tester: servo range finder, PWM range');
      });
      if (servoName) {
        await step(combo, p, 'Dialog: Widen the PWM range', async () => {
          const field = async (sel, v) => {
            await page.evaluate((s) => {
              const el = document.querySelector(s);
              el.focus();
              el.select();
            }, sel);
            await page.keyboard.type(v);
          };
          const inputs = `${servoCard} .srf-pwm .srf-us`;
          await page.evaluate((s) => [...document.querySelectorAll(s)].forEach((el, i) => el.setAttribute('data-audit-us', String(i))), inputs);
          await field(`${inputs}[data-audit-us="0"]`, '500');
          await field(`${inputs}[data-audit-us="1"]`, '2500');
          if (!(await clickIn(`${servoCard} .srf-pwm`, 'Apply the range'))) throw new Error('Apply the range is disabled for 500 to 2,500 µs');
          await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
          await settle(page, 300);
          await capture(page, combo, p, 'Dialog: Widen the PWM range', { shotAlways: true });
          await cancelDialog(page); // the usual range stays
        });
      }
      await step(combo, p, 'Device Tester: strip charts', async () => {
        // live readings at 5 Hz: the monitor sends the current too, so the motor cards show their current strip (the
        // switch and the rate are disabled while the robot answers, so each waits for the other)
        const monitorSwitch = 'main.page .page-header [role="switch"]';
        const idle = () => page.waitForFunction((s) => !document.querySelector(s)?.disabled, { timeout: 4000 }, monitorSwitch);
        await idle();
        await page.evaluate((s) => {
          const sw = document.querySelector(s);
          if (sw && !sw.checked) sw.click();
        }, monitorSwitch);
        await page.waitForFunction((s) => document.querySelector(s)?.checked && !document.querySelector(s).disabled, { timeout: 4000 }, monitorSwitch);
        await page.select('select[aria-label="Live readings rate"]', '5');
        await idle();
        const card = signName ? signCard : `${TESTER_CARD} .sp-dev`;
        await page.waitForFunction((s) => document.querySelectorAll(`${s} .sp-dev-strip canvas`).length > 0, { timeout: 6000 }, card);
        await sleep(1500); // a little history
        await page.evaluate((s) => document.querySelector(`${s} .sp-dev-strip`)?.scrollIntoView({ block: 'center' }), card);
        await settle(page, 300);
        await captureHere(page, combo, p, 'Device Tester: strip charts');
      });
    } finally {
      // back to power mode with no motor picked (saved per device on this laptop)
      await page
        .evaluate((s) => {
          const c = document.querySelector(s);
          if (!c) return;
          [...c.querySelectorAll('[role="radio"]')].find((b) => b.textContent.trim() === 'Power')?.click();
          c.removeAttribute('data-audit-quick');
          for (const k of Object.keys(localStorage)) if (k.startsWith('kinetic.hw.motorModel.') || k.startsWith('kinetic.hw.driveMode.')) localStorage.removeItem(k);
        }, motorCard)
        .catch(() => {});
      // 7a A5: no marks or named positions left on this laptop, the live readings off at their usual rate
      const monitorOff = async () => {
        const sw = 'main.page .page-header [role="switch"]';
        const idle = () => page.waitForFunction((s) => !document.querySelector(s)?.disabled, { timeout: 4000 }, sw);
        await idle();
        await page.select('select[aria-label="Live readings rate"]', '10');
        await idle();
        await page.evaluate((s) => {
          const el = document.querySelector(s);
          if (el && el.checked) el.click();
        }, sw);
        await idle();
      };
      await page
        .evaluate(() => {
          for (const k of Object.keys(localStorage)) if (k.startsWith('kinetic.hw.servoRange.')) localStorage.removeItem(k);
          for (const el of document.querySelectorAll('[data-audit-sign], [data-audit-servo]')) el.removeAttribute(el.hasAttribute('data-audit-sign') ? 'data-audit-sign' : 'data-audit-servo');
        })
        .catch(() => {});
      await monitorOff().catch(() => {});
      if (started) {
        await simOp('stop', tester.name).catch(() => {});
        await page.waitForFunction((s) => !document.querySelector(`${s} .badge.ok`), { timeout: 4000 }, TESTER_CARD).catch(() => {});
      }
    }
  }, page);
}

// ------------------------------------------------------------------------------------------------ status bar: fault chip
const STATUS_BAR = 'footer.statusbar';
const FAULT_CHIP = `${STATUS_BAR} .statusbar-fault`;
/** Notes from the visits for the report (each once). */
const runNotes = new Set();

/**
 * Runs the checks with the status bar in view and keeps only its findings: those of the app frame drawn inside the bar
 * (the rest of the window is checked by the other screens), or with `chipOnly` (a window narrower than Kinetic allows,
 * where the bar's other parts are expected to give way) only those on the fault chip.  On top of the usual checks it
 * measures the bar the way shell/useFitLevel.ts does (no part past its content box) and the fault chip (inside the bar
 * and the window, its text not cut, its accessible name starting with its full text, and a tooltip): each miss is a
 * `statusbar-fault-fit` finding.
 */
async function captureStatusBar(page, combo, pageDef, state, { chipOnly = false } = {}) {
  if (!(await page.evaluate(() => !!window.__uiAudit))) await page.evaluate(CHECKS);
  const base = path.join(SHOTS, combo.id, `${pageDef.id}__${slug(state)}`);
  fs.mkdirSync(path.dirname(base), { recursive: true });
  const res = await page.evaluate(
    (barSel, chipSel, chipOnly) => {
      const bar = document.querySelector(barSel);
      if (!bar) return null;
      const b = bar.getBoundingClientRect();
      const run = window.__uiAudit.run({});
      // a finding counts by the center of its box: the status bar's (app frame), or the fault chip's
      const within = (r, box) => {
        if (!r) return false;
        const x = r.x + r.w / 2;
        const y = r.y + r.h / 2;
        return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
      };
      const chipBox = document.querySelector(chipSel)?.getBoundingClientRect();
      const area = chipOnly ? chipBox : b;
      const findings = area ? run.findings.filter((f) => f.shell && within(f.rect, area)) : [];
      const plain = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
      const add = (el, text, detail) =>
        findings.push({ check: 'statusbar-fault-fit', sev: 3, sel: el === bar ? barSel : chipSel, ctx: 'Status', text, rect: plain(el.getBoundingClientRect()), detail, data: {}, shell: true });
      // the bar's parts against its content box (useFitLevel overflowPx), and its scroll width
      const z = b.width / (bar.offsetWidth || b.width || 1);
      const cs = getComputedStyle(bar);
      const inLeft = b.left + (parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft)) * z;
      const inRight = b.right - (parseFloat(cs.borderRightWidth) + parseFloat(cs.paddingRight)) * z;
      let over = 0;
      for (const part of [...bar.children, ...bar.querySelectorAll('.statusbar-right > *')]) {
        const ps = getComputedStyle(part);
        if (ps.position === 'absolute' || ps.position === 'fixed' || ps.display === 'none') continue;
        const r = part.getBoundingClientRect();
        if (r.width <= 0) continue;
        over = Math.max(over, r.right - inRight, inLeft - r.left);
      }
      if (bar.scrollWidth > bar.clientWidth + 1 || over > 0.5)
        add(bar, (bar.textContent || '').replace(/\s+/g, ' ').trim(), `The status bar's parts do not fit: ${Math.round(over * 10) / 10} px past its content box, scroll width ${bar.scrollWidth} px in ${bar.clientWidth} px`);
      const chip = document.querySelector(chipSel);
      let chipInfo = null;
      if (chip) {
        const r = chip.getBoundingClientRect();
        const span = chip.querySelector('span:not(.sr-only)') || chip;
        const text = (span.textContent || '').trim();
        const label = chip.getAttribute('aria-label') || '';
        const tip = chip.getAttribute('title') || '';
        chipInfo = { text, label, tip, w: Math.round(r.width) };
        if (r.left < b.left - 0.5 || r.right > b.right + 0.5 || r.right > window.innerWidth + 0.5 || r.top < b.top - 0.5 || r.bottom > b.bottom + 0.5)
          add(chip, text, `The fault chip runs outside the status bar or the window (chip ${Math.round(r.left)} to ${Math.round(r.right)} px, bar ${Math.round(b.left)} to ${Math.round(b.right)} px)`);
        if (span.scrollWidth > span.clientWidth + 1 || chip.scrollWidth > chip.clientWidth + 1)
          add(chip, text, `The fault chip's text is cut: needs ${span.scrollWidth} px, has ${span.clientWidth} px`);
        // The full chip text is the status bar's live announcement ("Fault: Test stopped 14:02"), also while the chip is
        // shortened: the accessible name must start with it, and the tooltip must say what happened.
        const full = (bar.querySelector('.statusbar-right .sr-only[role="status"]')?.textContent || '').trim();
        const want = /^Fault: ./.test(full) ? full : text === 'Fault' ? 'Fault: ' : `Fault: ${text}`;
        if (!label.startsWith(want) || label.length <= 'Fault: '.length || !tip.trim())
          add(chip, text, `The fault chip needs its full text in the accessible name ("${want.slice(0, 60)}…") and a tooltip (name "${label.slice(0, 60)}", tooltip "${tip.slice(0, 60)}")`);
      }
      return { findings, stats: run.stats, chip: chipInfo };
    },
    STATUS_BAR,
    FAULT_CHIP,
    chipOnly,
  );
  if (!res) throw new Error(`No status bar (${STATUS_BAR})`);
  const shot = `${base}.png`;
  await page.screenshot({ path: shot });
  let shotFlagged = null;
  if (res.findings.length) {
    await page.evaluate((f) => window.__uiAudit.outline(f), res.findings);
    shotFlagged = `${base}__flagged.png`;
    await page.screenshot({ path: shotFlagged });
    await page.evaluate(() => window.__uiAudit.clearOutline());
    for (const f of res.findings) f.shot = shotFlagged;
  }
  results.push({ combo: combo.label, comboId: combo.id, page: pageDef.id, pageLabel: pageDef.label, state, findings: res.findings, stats: res.stats, shot, shotFlagged });
  return res.chip;
}

/**
 * The status bar with its fault chip (6b T7a; combos with `faultChip`): a latched robot health fault shows as the right
 * side's first item ("Test stopped 14:02 (+2)").  On the Hardware page after the Device Tester, whose trip latched a
 * fault in this app (or with any fault the simulator's --faults toggles latched).  (1) "Status bar: fault chip" at the
 * combo's size; (2) 'narrow' combos: the window is narrowed 10 px at a time until the bar's last fit level shortens the
 * chip to "Fault" ("Status bar: fault chip, shortened to Fault"), checked there, and the window size is restored.
 * Skipped, with a note in the report, when no fault latches within 8 seconds.
 */
async function visitFaultChip(page, combo, p) {
  if (!combo.faultChip) return;
  const has = await page.waitForSelector(FAULT_CHIP, { timeout: 8000 }).then(
    () => true,
    () => false,
  );
  if (!has) {
    runNotes.add('The status bar fault chip steps were skipped where no fault latched: start the simulator with --hubs 4 --faults all, or let the Device Tester run (connected, idle combos).');
    return;
  }
  const ok = await step(combo, p, 'Status bar: fault chip', async () => {
    await closeDialogs(page);
    await dismissToasts(page);
    await settle(page, 300);
    const chip = await captureStatusBar(page, combo, p, 'Status bar: fault chip');
    if (!chip) throw new Error('The fault chip left the status bar before it was checked');
  });
  if (!ok || combo.faultChip !== 'narrow') return;
  await step(combo, p, 'Status bar: fault chip, shortened to Fault', async () => {
    const size = { width: combo.vw, height: combo.vh, deviceScaleFactor: 1 };
    const short = () => page.evaluate((s) => (document.querySelector(s)?.textContent || '').trim() === 'Fault', FAULT_CHIP);
    try {
      // `width` is always the window's current width
      let width = combo.vw;
      while (width > 400 && !(await short())) {
        width -= 10;
        await page.setViewport({ ...size, width });
        await settle(page, 60);
      }
      if (!(await short())) {
        // Since 1.9.1 the status bar holds less (the connection bar has the robot, OpMode, latency, and battery), so the
        // full chip may fit even at the narrowest window. That is fine as long as nothing in the bar is cut off.
        const fits = await page.evaluate((s) => {
          const chip = document.querySelector(s);
          const bar = chip?.closest('.statusbar') || chip?.parentElement;
          return !!chip && !!bar && chip.scrollWidth <= chip.clientWidth + 1 && bar.scrollWidth <= bar.clientWidth + 1;
        }, FAULT_CHIP);
        if (!fits) throw new Error(`The fault chip did not shorten to "Fault" in a window down to ${width} px wide`);
        runNotes.add(`The full fault chip fits the status bar even at ${width} px wide (${combo.label}).`);
        return;
      }
      await settle(page, 200);
      const chip = await captureStatusBar(page, combo, p, 'Status bar: fault chip, shortened to Fault', { chipOnly: true });
      if (chip?.text !== 'Fault') throw new Error(`The shortened fault chip says "${chip?.text}"`);
      runNotes.add(`The fault chip says only "Fault" in a window ${width} px wide or narrower (${combo.label}).`);
    } finally {
      await page.setViewport(size);
      await settle(page, 200);
    }
  });
}

async function auditCombo(browser, combo, allPages) {
  const pages = comboPages(combo, allPages);
  if (!pages.length) return;
  let ctxPage;
  let opened = null;
  // A connected, idle combo sees the simulator's OpMode: each page visit holds the OpMode lock's shared hold, and after
  // another combo's OpMode run (a new generation) the app is reloaded first (see createOpModeLock).  The generation is
  // read before the app opens: an OpMode run that ends while it loads and connects (outside the lock) counts too.
  const live = combo.conn === 'connected' && !combo.run;
  const holder = { generation: opModeLock.generation, pages: 0 };
  try {
    ctxPage = await withTimeout(
      openCombo(browser, combo, pages, (c) => (opened = c)),
      60000,
      `open ${combo.label}`,
    );
  } catch (e) {
    errors.push({ combo: combo.label, where: 'start', message: String(e?.message || e).slice(0, 300) });
    // a combo that failed or timed out while opening leaves no app behind (it would load and connect later, slowing
    // every other combo down)
    await opened?.close().catch(() => {});
    return;
  }
  const { context, page } = ctxPage;
  try {
    for (const p of pages) {
      if (live) await opModeLock.shared(holder, () => visitPage(page, combo, p, holder));
      else await visitPage(page, combo, p, null);
    }
  } finally {
    await context.close().catch(() => {});
  }
}

/**
 * Reloads the app on the combo's URL (the injected checks and the robot state come back too).  The toasts of the new
 * connection (the simulator's hub warnings, one per warning and connection) were already checked on the combo's first
 * page: they are closed as they come, until none came for a second (at most 5 seconds), so they do not shorten the
 * page area of whichever page is next.  Before the first page (firstPage) they are left open, to be checked there.
 */
async function reloadApp(page, combo, { firstPage = false } = {}) {
  await page.goto(combo.url, { waitUntil: 'load', timeout: 30000 });
  await page.waitForSelector('nav.nav .nav-item', { timeout: 20000 });
  await page.evaluate(CHECKS);
  await ensureConnection(page, combo);
  if (firstPage) return;
  for (let quiet = 0, t = Date.now(); quiet < 2 && Date.now() - t < 5000; ) {
    await sleep(500);
    quiet = (await dismissToasts(page)) ? 0 : quiet + 1;
  }
}

/**
 * 3D Field (item 8 plan S14, C14): walks the states the page registers on window.__kinetic3d (pages/field3d/
 * auditStates.ts) in their order, enters each, and captures it. Later ROBOT3D steps add their states in their own files,
 * never here. A state counts only once a rendered frame is confirmed (sample() reads back a grid of pixels from a frame
 * drawn right then: one color means a blank canvas); if the view could not start, the page's message is reported.
 */
async function visitField3d(page, combo, p) {
  const ready = await page
    .waitForFunction(() => !!window.__kinetic3d || !!document.querySelector('[data-f3-missing]'), { timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  if (!ready) {
    errors.push({ combo: combo.label, where: `${p.label} › states`, message: 'window.__kinetic3d is missing (a production build, or the 3D view did not load): no 3D state was laid out' });
    return;
  }
  const missing = await page.evaluate(() => document.querySelector('[data-f3-missing]')?.textContent?.trim() || '');
  if (missing) {
    errors.push({ combo: combo.label, where: `${p.label} › 3D view`, message: `The 3D view did not start in this browser; the page showed: ${missing.slice(0, 240)}` });
    return;
  }
  const names = await page.evaluate(() => window.__kinetic3d.listStates());
  // Each state needs a frame WebGL drew in; one flat color is fine for a single view (a Robot camera can sit against a
  // wall), but at least one state has to show more than one color, or the canvas is blank.
  let colorful = false;
  for (const name of names) {
    await step(combo, p, name, async () => {
      if (!(await page.evaluate((n) => window.__kinetic3d.enter(n), name))) throw new Error(`The 3D Field state "${name}" could not be entered`);
      await settle(page, 250);
      const s = await page.evaluate(() => window.__kinetic3d.sample());
      if (!(s.calls > 0)) throw new Error(`No rendered 3D frame in "${name}" (status ${s.status}, ${s.calls} draw calls): is SwiftShader available?`);
      if (s.distinct > 1) colorful = true;
      await capture(page, combo, p, name, { shotAlways: true });
    });
  }
  if (names.length && !colorful) errors.push({ combo: combo.label, where: `${p.label} › 3D view`, message: 'Every 3D state showed one flat color: the canvas looks blank (is SwiftShader available?)' });
}

/** Pages whose visit function goes through their tabs and panels itself, so the generic tab and view-switch visits skip them. */
const OWN_TABS = new Set(['code', 'editor']);

/** One page of a combo: the page, then its extras.  `holder` (connected, idle combos) is its OpMode lock holder. */
async function visitPage(page, combo, p, holder) {
  if (holder && holder.generation !== opModeLock.generation) {
    // Another combo ran an OpMode since this app last loaded: start from a fresh app, as the first page did.
    holder.generation = opModeLock.generation;
    await reloadApp(page, combo, { firstPage: !holder.pages }).catch((e) => errors.push({ combo: combo.label, where: `${p.label} › reload after an OpMode run`, message: String(e?.message || e).slice(0, 300) }));
  }
  if (holder) holder.pages++;
  const ok = await step(combo, p, '', async () => {
    await closeDialogs(page);
    await goPage(page, p);
    await settle(page, combo.run ? SETTLE_MS + 300 : SETTLE_MS);
    await capture(page, combo, p, '', { shotAlways: true });
    // Toasts are audited where they first appear; the page under them is audited again once they are closed
    // (otherwise the first page's content under a toast is only seen in the deep combos).
    if (await dismissToasts(page)) {
      await settle(page, 250);
      await capture(page, combo, p, 'Toasts closed');
    }
  });
  if (!ok) {
    // recover: reload the app on this page
    await page.goto(combo.url, { waitUntil: 'load' }).catch(() => {});
    await page.evaluate(CHECKS).catch(() => {});
    await ensureConnection(page, combo).catch(() => {});
    return;
  }
  if (p.id === 'autobuilder') await visitAutoBuilder(page, combo, p);
  // --- p2-lint ---
  if (p.id === 'autobuilder' && combo.deep) await visitAutoEstimate(page, combo, p);
  // --- end p2-lint ---
  if (p.id === 'autobuilder' && combo.deep) await visitAutoBuilderImport(page, combo, p); // i3-dlg
  if (p.id === 'autobuilder' && combo.deep) await visitAutoBuilderChoreo(page, combo, p); // i3-choreo2
  if (p.id === 'autobuilder' && combo.deep) await visitAutoBuilderPathPlannerExport(page, combo, p); // i3-export
  if (p.id === 'controllers') await visitControllers(page, combo, p);
  if (p.id === 'drivetuning') await visitDriveTuning(page, combo, p);
  if (p.id === 'drivetuning') await visitDriveBridge(page, combo, p);
  if (p.id === 'drivetuning') await visitDriveImport(page, combo, p); // d2-rr2
  if (p.id === 'drivetuning') await visitDriveResults(page, combo, p); // d2-refine
  if (p.id === 'mechanisms') await visitMechanisms(page, combo, p);
  if (p.id === 'mechanisms') await visitCharacterize(page, combo, p);
  if (p.id === 'mechanisms') await visitFlywheelId(page, combo, p);
  if (p.id === 'mechanisms') await visitFlywheelTools(page, combo, p);
  if (p.id === 'mechanisms') await visitHubGuard(page, combo, p);
  if (p.id === 'mechanisms') await visitPathCForms(page, combo, p);
  if (p.id === 'mechanisms') await visitMechanismsWrist(page, combo, p); // tpl-dialog
  if (p.id === 'shooter' || p.id === 'dashboard') await visitShotTable(page, combo, p);
  if (p.id === 'practice') await visitPractice(page, combo, p);
  if (p.id === 'code') await visitCodeDeploy(page, combo, p);
  if (p.id === 'code') await visitNewProject(page, combo, p); // tpl-dialog
  if (p.id === 'editor') await visitEditor(page, combo, p);
  if (p.id === 'field3d') await visitField3d(page, combo, p);
  if (p.id === 'dashboard' && combo.sidePanel) await visitSidePanel(page, combo, p);
  if (combo.shellMenus) await visitMenus(page, combo, p);
  if (combo.deep) {
    // Code & Deploy and the Code Editor visit their own tabs and panels (above, in every combo).
    if (!OWN_TABS.has(p.id)) {
      await visitTabs(page, combo, p);
      await visitViewSwitches(page, combo, p);
    }
    if (p.id === 'dashboard') await visitDashboard(page, combo, p);
    if (p.id === 'dashboard') await visitFieldExport(page, combo, p);
    if (p.id === 'autos') await visitAutosExport(page, combo, p);
    if (p.id === 'settings') await visitWindowCard(page, combo, p);
    if (p.id === 'hardware') await visitHardware(page, combo, p);
    if (p.id === 'hardware') await visitHardwareQuickWins(page, combo, p);
    if (p.id === 'hardware') await visitRobotCheck(page, combo, p); // dg-check
    if (p.id === 'logs') await visitRecordingEvents(page, combo, p);
    if (p.id === 'logs') await visitRecordingMarks(page, combo, p);
    if (p.id === 'logs') await visitModelCheck(page, combo, p);
    if (p.id === 'logs') await visitStepAnalysis(page, combo, p);
    if (p.id === 'logs') await visitFusionReplay(page, combo, p);
    if (p.id === 'logs') await visitRecordingStatistics(page, combo, p);
    if (p.id === 'dashboard') await visitTunerOverlay(page, combo, p);
    if (p.id === 'dashboard') await visitWheelVectors(page, combo, p); // d2-rr2: reloads with its tab, before the Text input visit
    if (p.id === 'logs') await visitWpilog(page, combo, p);
    // last on the Dashboard: it reloads the app with the extra tab
    if (p.id === 'dashboard' && combo.textInput) await visitTextInput(page, combo, p);
    if (p.id === 'dashboard' || p.id === 'mechanisms') await visitMechanismView(page, combo, p);
    await closeDialogs(page);
  }
  if (p.id === 'settings' && combo.conn === 'competition') await visitCompetitionCard(page, combo, p);
  // the Vision page; the competition combos do not list it, so they check its "proxy is off" line after Settings
  if (p.id === 'vision' || (p.id === 'settings' && combo.conn === 'competition')) await visitVision(page, combo, p);
  if (p.id === 'vision') await visitVisionCards(page, combo, p);
  if (combo.deep && (p.id === 'dashboard' || p.id === 'shooter')) await visitCameraOverlays(page, combo, p);
  // --- dg-chips ---
  if (p.id === 'testday') await visitTestDaySuggestions(page, combo, p);
  // --- end dg-chips ---
}

async function pool(items, n, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = items[i++];
      const t = Date.now();
      await fn(k);
      log(`done ${k.label} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
    }
  });
  await Promise.all(workers);
}

// ------------------------------------------------------------------------------------------------ report
const CHECK_INFO = {
  'clip-text': 'Clipped or truncated text',
  'clip-text-allowed': 'Allowed truncation without a tooltip',
  'clip-element': 'Element cut by its container',
  'page-hscroll': 'Sideways page scroll',
  hscroll: 'Box scrolls sideways',
  'viewport-overflow': 'Runs past the window edge',
  'card-overflow': 'Sticks out of its card/panel',
  'text-overlap': 'Overlapping text',
  'toast-covers': 'Toast covers a card, panel, or canvas',
  'toast-lane-tall': 'Toast lane taller than the page area',
  'padding-asym': 'Uneven left/right padding',
  'padding-asym-v': 'Uneven top/bottom padding',
  'padding-small': 'Padding under 8 px',
  'gap-uneven': 'Uneven vertical gaps',
  'icon-misalign': 'Icon and text not centered',
  'chip-overlap': 'Badges, chips, or buttons run into each other',
  'align-inconsistent': 'Row not aligned with its siblings',
  'canvas-label-hidden': 'Canvas label hidden under a box',
  'font-small': 'Text under 11 px',
  'target-small': 'Click target under 24x24',
  contrast: 'Low text contrast',
  'canvas-label-overlap': 'Canvas labels collide',
  'canvas-label-crowded': 'Canvas labels nearly touch (under 3 px)',
  'canvas-label-on-mark': 'Canvas label on a dot/badge',
  'canvas-label-on-line': 'Canvas label crossed by a line',
  'canvas-label-outside': 'Canvas label cut at the canvas edge',
  'canvas-label-small': 'Canvas label under 10 px',
  'focus-ring': 'Drawn focus ring missing or under 3:1',
  'titlebar-drag': 'Title bar control is not no-drag',
  'titlebar-drag-outside': 'Element over the title bar is not no-drag',
  'titlebar-clip': 'Title bar content cut or outside the bar',
  'titlebar-overlap': 'Title bar center runs into a cluster or the reserve',
  'titlebar-height': 'Title bar height is not --titlebar-h (or under 40)',
  'tabstrip-tool-clip': 'Tab-strip tool cut',
  'tabstrip-tool-contrast': 'Tab-strip tool under 4.5:1 text or 3:1 non-text',
  'statusbar-fault-fit': 'Status bar fault chip cut, or the bar overflows',
};
const SEV_NAME = { 3: 'high', 2: 'medium', 1: 'low' };
/** Findings in the app frame (menu, connection bar, status bar) are listed once, under this pseudo page. */
const SHELL = { id: '_shell', label: 'App frame (menu, connection bar, status bar)' };

function aggregate() {
  const map = new Map();
  for (const r of results) {
    for (const f of r.findings) {
      // one finding per element and text on a page, across sizes, themes, and the page's tabs and dialogs; live
      // numbers (latency, battery, timestamps) do not make a new finding
      const pageId = f.shell ? SHELL.id : r.page;
      // Canvas labels are mostly fixed names ("UP 42-45" and "UP 34-37" are different labels): only decimals there.
      const norm = f.check.startsWith('canvas') ? f.text.replace(/\d+[.:]\d+/g, '#') : f.text.replace(/\d+(?:[.:]\d+)*/g, '#');
      const key = [f.check, pageId, f.sel, norm.slice(0, 60)].join('|');
      let g = map.get(key);
      if (!g) {
        g = { key, check: f.check, sev: f.sev, page: pageId, pageLabel: f.shell ? SHELL.label : r.pageLabel, state: r.state, sel: f.sel, ctx: f.ctx, text: f.text, detail: f.detail, data: f.data, rect: f.rect, where: [], states: new Set(), shot: f.shot || r.shotFlagged, details: new Set() };
        map.set(key, g);
      }
      g.where.push(r.combo);
      g.states.add(f.shell ? `${r.pageLabel}${r.state ? ' › ' + r.state : ''}` : r.state || '(page)');
      g.details.add(f.detail);
    }
  }
  const groups = [...map.values()].map((g) => ({ ...g, where: [...new Set(g.where)], states: [...g.states], details: [...g.details] }));
  // contrast below 3:1 is worse than a near miss
  for (const g of groups) if (g.check === 'contrast' && g.data?.ratio < 3) g.sev = 3;
  groups.sort((a, b) => b.sev - a.sev || b.where.length - a.where.length || a.check.localeCompare(b.check));
  return groups;
}

function writeReport(meta, groups, pagesIn) {
  const pages = [SHELL, ...pagesIn];
  const rel = (p) => (p ? path.relative(OUT, p).split(path.sep).join('/') : '');
  const md = [];
  const totals = {};
  for (const g of groups) totals[g.check] = (totals[g.check] || 0) + 1;
  md.push(`# Kinetic UI audit ${RUN_ID}`, '');
  md.push(`- Mode: **${QUICK ? 'quick' : 'full'}${MATRIX ? ' + matrix' : SWEEP ? ' + theme sweep' : ''}**, ${meta.combos.length} combos, ${results.length} screens checked, ${((Date.now() - T0) / 60000).toFixed(1)} min`);
  md.push(`- App: ${BASE}  Simulator: ${SIM} (${meta.simOk ? 'reachable' : 'NOT reachable: connected passes ran disconnected'})`);
  md.push(`- Browser: ${meta.exe}`);
  if (meta.running.length) md.push(`- OpMode passes: ${meta.running.join('; ')}`);
  for (const n of meta.notes) md.push(`- Note: ${n}`);
  md.push(`- Pages: ${pages.map((p) => p.label).join(', ')}`);
  md.push('', '## Totals (unique findings, deduplicated across sizes and themes)', '');
  md.push('| Check | Severity | Unique | ', '|---|---|---|');
  const sevOf = (k) => Math.max(...groups.filter((g) => g.check === k).map((g) => g.sev));
  for (const [k, n] of Object.entries(totals).sort((a, b) => sevOf(b[0]) - sevOf(a[0]) || b[1] - a[1])) md.push(`| ${CHECK_INFO[k] || k} (\`${k}\`) | ${SEV_NAME[sevOf(k)]} | ${n} |`);
  md.push('', '### Page × check', '');
  const checks = Object.keys(totals);
  md.push(`| Page | ${checks.map((c) => `\`${c}\``).join(' | ')} |`, `|---|${checks.map(() => '---').join('|')}|`);
  for (const p of pages) {
    const row = checks.map((c) => groups.filter((g) => g.page === p.id && g.check === c).length || '');
    md.push(`| ${p.label} | ${row.join(' | ')} |`);
  }
  if (errors.length) {
    md.push('', '## Errors while auditing', '');
    const seen = new Set();
    for (const e of errors) {
      const k = e.where + e.message;
      if (seen.has(k)) continue;
      seen.add(k);
      md.push(`- **${e.where}** (${e.combo}): ${e.message}`);
    }
  }
  md.push('', '## Combos', '');
  for (const c of meta.combos)
    md.push(`- \`${c.id}\`: ${c.label}${c.deep ? ' (tabs, panels, menus, and dialogs too)' : ''}${c.pages ? ` (pages: ${c.pages.join(', ')})` : ''}${c.query !== DESKTOP_QUERY ? ` (URL query: ${c.query || 'none'})` : ''}`);
  for (const p of pages) {
    const pg = groups.filter((g) => g.page === p.id);
    md.push('', `## ${p.label} (${pg.length})`, '');
    const shotsForPage = results.filter((r) => r.page === p.id && !r.state && r.shot).slice(0, 4);
    if (shotsForPage.length) md.push(`Screenshots: ${shotsForPage.map((r) => `[${r.comboId}](${rel(r.shot)})`).join(', ')}`, '');
    if (!pg.length) {
      md.push('No findings.');
      continue;
    }
    const byCheck = new Map();
    for (const g of pg) {
      if (!byCheck.has(g.check)) byCheck.set(g.check, []);
      byCheck.get(g.check).push(g);
    }
    for (const [check, list] of [...byCheck.entries()].sort((a, b) => b[1][0].sev - a[1][0].sev)) {
      md.push(`### ${CHECK_INFO[check] || check} (${list.length})`, '');
      list.slice(0, 60).forEach((g, i) => {
        const where = g.where.length === meta.combos.length ? 'every combo' : g.where.length > 6 ? `${g.where.length} of ${meta.combos.length} combos, e.g. ${g.where.slice(0, 4).join('; ')}` : g.where.join('; ');
        const sub = g.states.filter((x) => x !== '(page)');
        const states = sub.length ? `_(${g.states.includes('(page)') ? 'page; ' : ''}${sub.slice(0, 3).join('; ')}${sub.length > 3 ? `; +${sub.length - 3} more` : ''})_ ` : '';
        md.push(`${i + 1}. **[${SEV_NAME[g.sev]}]** ${g.text ? `"${g.text.replace(/\|/g, '\\|')}" ` : ''}${states}${g.ctx ? `in ${g.ctx} ` : ''}`);
        md.push(`   - ${g.details.slice(0, 2).join(' / ')}${g.details.length > 2 ? ` (+${g.details.length - 2} variants)` : ''}`);
        if (g.check === 'gap-uneven' && g.data?.children) md.push(`   - children: ${g.data.children.join(' · ')}`);
        md.push(`   - \`${g.sel}\``);
        md.push(`   - seen in: ${where}${g.shot ? ` · [flagged screenshot](${rel(g.shot)})` : ''}`);
      });
      if (list.length > 60) md.push(`- … and ${list.length - 60} more (see report.json)`);
      md.push('');
    }
  }
  fs.writeFileSync(path.join(OUT, 'report.md'), md.join('\n'));
  fs.writeFileSync(
    path.join(OUT, 'report.json'),
    JSON.stringify({ runId: RUN_ID, quick: QUICK, base: BASE, sim: SIM, ...meta, minutes: (Date.now() - T0) / 60000, totals, errors, findings: groups, screens: results.map((r) => ({ combo: r.combo, page: r.page, state: r.state, count: r.findings.length, shot: r.shot && rel(r.shot), shotFlagged: r.shotFlagged && rel(r.shotFlagged), stats: r.stats })) }, null, 1),
  );
}

// ------------------------------------------------------------------------------------------------ main
/** --states, --colored, and --sizes: does this combo pass them (every combo when none is given). */
const wantState = (c) => (!ONLY_STATES.length || ONLY_STATES.includes(comboState(c))) && (!COLORED || !!c.colors) && (!ONLY_SIZES.length || ONLY_SIZES.includes(c.size));

/** --list: the combos of the run, one JSON line each, with their state and pages (the simulator assumed reachable). */
async function listCombos() {
  let pages = readPages();
  if (ONLY_PAGES.length) pages = pages.filter((p) => ONLY_PAGES.includes(p.id));
  const presets = SWEEP ? await presetList() : [];
  const list = combos(true, presets).filter((c) => comboPages(c, pages).length && wantState(c));
  for (const c of list)
    console.log(
      JSON.stringify({
        id: c.id,
        state: comboState(c),
        theme: c.theme,
        size: [c.vw, c.vh],
        scale: c.scale,
        deep: c.deep,
        pages: comboPages(c, pages).map((p) => p.id),
        appSettings: c.appSettings,
        colors: c.colors,
        faultChip: comboPages(c, pages).some((p) => p.id === 'hardware') ? c.faultChip : false,
      }),
    );
}

/**
 * --self-test-lock: three made-up workers (the pool) run combos of page visits through the OpMode lock, two of them with
 * an exclusive section inside a page (like the Device Tester inside Hardware), and one of them nested twice.  Prints one
 * JSON line: the trace of events ({ t, who, ev }) and each combo's reloads, for tests/uiAuditOpModeLock.test.mjs.
 */
async function selfTestLock() {
  const lock = createOpModeLock();
  const trace = [];
  const t0 = Date.now();
  const ev = (who, e) => trace.push({ t: Date.now() - t0, who, ev: e });
  const combos = [
    { id: 'A', pages: [['dash', 60], ['hw', 30, 'x'], ['settings', 20]] },
    { id: 'B', pages: [['dash', 80], ['logs', 40], ['settings', 20]] },
    { id: 'C', pages: [['hw', 10, 'x2'], ['settings', 50]] },
    { id: 'D', pages: [['dash', 30], ['hw', 20]] },
  ];
  const reloads = {};
  await pool(
    combos.map((c) => ({ ...c, label: c.id })),
    3,
    async (c) => {
      const holder = { generation: lock.generation };
      reloads[c.id] = 0;
      for (const [name, ms, x] of c.pages) {
        await lock.shared(holder, async () => {
          if (holder.generation !== lock.generation) {
            holder.generation = lock.generation;
            reloads[c.id]++;
          }
          ev(c.id, `shared+ ${name}`);
          await sleep(ms / 2);
          if (x)
            await lock.exclusive(async () => {
              ev(c.id, 'exclusive+');
              await sleep(40);
              if (x === 'x2') await lock.exclusive(() => sleep(5)); // nested: just runs
              ev(c.id, 'exclusive-');
            });
          await sleep(ms / 2);
          ev(c.id, `shared- ${name}`);
        });
      }
    },
  );
  console.log(JSON.stringify({ trace, reloads, generation: lock.generation }));
}

async function main() {
  if (LIST) return listCombos();
  if (SELF_TEST_LOCK) return selfTestLock();
  // the app must be up
  try {
    const r = await fetch(BASE);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  } catch (e) {
    console.error(`[ui-audit] The app is not reachable at ${BASE} (${e.message}). Start it with "npx vite --port 5180 --strictPort" (or pass --base).`);
    process.exit(2);
  }
  let pages = readPages();
  const notes = [];
  if (ONLY_PAGES.length) pages = pages.filter((p) => ONLY_PAGES.includes(p.id));
  if (pages.some((p) => p.id === 'autobuilder') && !HAS_NOGO_SETTING)
    notes.push('The Auto Builder step skipped the "No-go areas on" screen of the Autos & Field page: its Field settings have no No-go areas check box yet.');
  if (pages.some((p) => p.id === 'autos') && !HAS_AUTOS_EXPORT) notes.push('The Autos & Field "Export PNG" dialog step was skipped: the page has no Export PNG button yet.');
  if (pages.some((p) => p.id === 'dashboard') && !HAS_FIELD_EXPORT) notes.push('The Dashboard Field widget "More tools → Export PNG" step was skipped: the widget has no Export PNG yet.');
  if (pages.some((p) => p.id === 'controllers')) notes.push('The Controllers "Scan TeleOp source" dialog step runs only in the desktop app with a project folder; a browser run skips it.');
  if (pages.some((p) => p.id === 'hardware'))
    notes.push(
      'The Hardware step "Hubs card: faults" needs the simulator started with --hubs 4 --faults all (skipped when no fault latches); its Device Tester steps run under the OpMode lock (no other page visit meanwhile; the other connected combos reload the app afterwards), idle combos only, and leave the tester stopped.',
    );

  const before = await simState();
  const simOk = !!before;
  if (!simOk) notes.push(`Simulator not reachable at ${SIM}: every pass that connects ran disconnected (the competition passes never connect) and the OpMode passes were skipped.`);
  const presets = SWEEP ? await presetList() : [];
  if (SWEEP && !presets.length) notes.push('The theme sweep found no presets in src/lib/themePresets.ts.');
  const list = combos(simOk, presets).filter((c) => comboPages(c, pages).length && wantState(c));
  if (ONLY_STATES.length) notes.push(`Only the robot states ${ONLY_STATES.join(', ')} (--states).`);
  if (COLORED) notes.push('Only the combos with theme colors (--colored).');
  if (ONLY_SIZES.length) notes.push(`Only the sizes ${ONLY_SIZES.map((s) => `${s} (${SIZES[s].join('x')})`).join(', ')} (--sizes).`);
  if (list.some((c) => c.conn === 'competition'))
    notes.push(`The competition combos seed competitionMode: true (no robot connection on purpose; the banner and "Off: competition mode" must show) on ${COMPETITION_PAGES.filter((id) => pages.some((p) => p.id === id)).join(', ')}.`);
  notes.push(`Seeded app settings: ${JSON.stringify({ ...APP_SETTINGS, ...EXTRA_APP_SETTINGS })} in every combo (the plain-browser run has no team number); every combo opens ${DESKTOP_QUERY} unless its line below names another URL query.`);
  log(`${list.length} combos × ${pages.length} pages, ${JOBS} at a time → ${OUT}`);

  const { browser, exe } = await launch();
  const running = [];
  let startedByUs = null;
  const cleanup = async () => {
    if (startedByUs) await simOp('stop', startedByUs).catch(() => {});
    startedByUs = null;
    if (demoUsers > 0) {
      demoUsers = 0;
      await simSet(DEMO_GAMEPAD, false).catch(() => {});
    }
    await browser.close().catch(() => {});
  };
  process.on('SIGINT', () => {
    cleanup().finally(() => process.exit(130));
  });
  try {
    const idle = list.filter((c) => !c.run);
    const already = activeName(before?.state);
    if (already) notes.push(`An OpMode was already active on the simulator (${already} ${before.state.state}); the "idle" passes saw it running.`);
    await pool(idle, JOBS, (c) => auditCombo(browser, c, pages));

    for (const kind of ['teleop', 'auto']) {
      const runs = list.filter((c) => c.run === kind);
      if (!runs.length) continue;
      const st = await simState();
      const ops = st?.opmodes || [];
      const pick =
        kind === 'teleop'
          ? ops.find((o) => o.name === 'Driver TeleOp') || ops.find((o) => o.flavor === 'TELEOP')
          : ops.find((o) => o.flavor === 'AUTONOMOUS');
      if (!pick) {
        notes.push(`No ${kind} OpMode on the simulator; skipped those passes.`);
        continue;
      }
      const cur = activeName(st?.state);
      if (cur && cur !== pick.name) {
        notes.push(`Skipped the ${kind} pass: another OpMode (${cur}) is active on the simulator and was left alone.`);
        continue;
      }
      if (!cur) {
        await simOp('init', pick.name);
        await sleep(600);
        await simOp('start', pick.name);
        startedByUs = pick.name;
        await sleep(800);
      }
      running.push(`${kind}: "${pick.name}"${cur ? ' (already running)' : ''}`);
      log(`OpMode ${pick.name} running`);
      await pool(runs, JOBS, (c) => auditCombo(browser, c, pages));
      if (startedByUs) {
        await simOp('stop', startedByUs);
        startedByUs = null;
        await sleep(500);
      }
    }
  } finally {
    await cleanup();
  }
  notes.push(...runNotes);
  const groups = aggregate();
  writeReport({ combos: list.map((c) => ({ id: c.id, label: c.label, deep: c.deep, pages: c.pages, query: c.query, appSettings: c.appSettings })), simOk, exe, running, notes }, groups, pages);
  const bySev = [3, 2, 1].map((s) => groups.filter((g) => g.sev === s).length);
  log(`${groups.length} unique findings (high ${bySev[0]}, medium ${bySev[1]}, low ${bySev[2]}), ${errors.length} errors`);
  log(`report: ${path.join(OUT, 'report.md')}`);
}

// Puppeteer looks up a file picker's input on its own; when the page has already removed that input, the lookup rejects
// where no step can catch it. Record it and go on (the step waiting for the picker reports its own timeout). Any other
// unhandled rejection still ends the audit.
process.on('unhandledRejection', (e) => {
  const stack = String(e?.stack || e);
  if (!/No node with given id/.test(stack) || !/onFileChooser/.test(stack)) throw e;
  errors.push({ combo: '-', where: 'file picker', message: 'The file input was gone before Puppeteer could read it' });
});

main().then(() => process.exit(0), (e) => {
  console.error('[ui-audit] failed:', e);
  process.exit(1);
});

// ------------------------------------------------------------------------------------------------ Logs: recording events
/**
 * Logs & Recordings, a recording with events (DIAGNOSTICS plan T7b), in the deep combos: opens the fixture recording
 * app/tests/fixtures/logs/events-recording.jsonl through "Open file…" (the browser's file chooser), then (1) the viewer
 * with the Events list under the plot, (2) the Events list itself, and (3) the plot zoomed to an event after a click on
 * it (the clicked row selected).  Then the viewer is closed and the tab the page had is chosen again.
 */
async function visitRecordingEvents(page, combo, p) {
  const fixture = path.join(APP, 'tests', 'fixtures', 'logs', 'events-recording.jsonl');
  if (!fs.existsSync(fixture)) return;
  // the tab whose text contains `name` (any case)
  const clickTab = (name) =>
    page.evaluate((n) => {
      const t = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => (x.textContent || '').toLowerCase().includes(n.toLowerCase()));
      t?.click();
      return !!t;
    }, name);
  const before = await page
    .evaluate(() => [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => x.getAttribute('aria-selected') === 'true')?.textContent?.trim() || '')
    .catch(() => '');
  let opened = false;
  try {
    opened = await step(combo, p, 'Recording with events', async () => {
      await closeDialogs(page);
      if (!(await clickTab('recordings'))) throw new Error('The Recordings tab was not found on the Logs page');
      await settle(page, 300);
      const open = await page.evaluate(() => {
        const b = [...document.querySelectorAll('main.page button')].find((x) => /open file/i.test(x.textContent || ''));
        return !!b;
      });
      if (!open) throw new Error('No "Open file…" button on the Recordings tab');
      const [chooser] = await Promise.all([
        page.waitForFileChooser({ timeout: 5000 }),
        page.evaluate(() => [...document.querySelectorAll('main.page button')].find((x) => /open file/i.test(x.textContent || ''))?.click()),
      ]);
      await chooser.accept([fixture]);
      await page.waitForSelector('.rec-viewer .rec-events', { timeout: 8000 });
      await settle(page, 500);
      await capture(page, combo, p, 'Recording with events', { shotAlways: true });
    });
    if (!opened) return;
    await step(combo, p, 'Recording: Events list', async () => {
      await scrollToEl(page, '.rec-events');
      await settle(page, 300);
      await captureHere(page, combo, p, 'Recording: Events list');
    });
    await step(combo, p, 'Recording: zoomed to an event', async () => {
      const ok = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('.rec-events .rec-event-btn')];
        const b = rows.find((x) => /fell to/.test(x.textContent || '')) || rows[0];
        b?.focus();
        b?.click();
        return !!b;
      });
      if (!ok) throw new Error('The Events list has no rows');
      await page.waitForSelector('.rec-events .rec-event.on', { timeout: 3000 });
      await settle(page, 400);
      await scrollToEl(page, '.rec-plot-col');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Recording: zoomed to an event');
    });
  } finally {
    if (opened) {
      await page
        .evaluate(() => [...document.querySelectorAll('.rec-viewer button')].find((x) => /all recordings/i.test(x.textContent || ''))?.click())
        .catch(() => {});
      await settle(page, 200);
    }
    if (before) await clickTab(before).catch(() => {});
  }
}

// ------------------------------------------------------------------------------------------------ Logs: recording marks
/**
 * Logs & Recordings, a practice match recording with marks of every kind (item 7b plan S7b), in the deep combos: opens
 * app/tests/fixtures/logs/practice-marks-recording.jsonl through "Open file…", then (1) the viewer with the marks and
 * the AUTO, Transition, and TELEOP bands on the plot and the legend over the Events list, (2) the legend with one kind
 * turned off from the keyboard (focus, Space), and (3) Replay, paused and moved into TELEOP with the keyboard (PageUp
 * on the scrubber): the replay bar with the match phase bands and the phase text, on the Logs page.  Then the replay is
 * ended and the Logs page's tab restored.
 */
async function visitRecordingMarks(page, combo, p) {
  const fixture = path.join(APP, 'tests', 'fixtures', 'logs', 'practice-marks-recording.jsonl');
  if (!fs.existsSync(fixture)) return;
  const clickTab = (name) =>
    page.evaluate((n) => {
      const t = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => (x.textContent || '').toLowerCase().includes(n.toLowerCase()));
      t?.click();
      return !!t;
    }, name);
  const before = await page
    .evaluate(() => [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => x.getAttribute('aria-selected') === 'true')?.textContent?.trim() || '')
    .catch(() => '');
  let opened = false;
  let replaying = false;
  try {
    opened = await step(combo, p, 'Recording with marks', async () => {
      await closeDialogs(page);
      if (!(await clickTab('recordings'))) throw new Error('The Recordings tab was not found on the Logs page');
      await settle(page, 300);
      const [chooser] = await Promise.all([
        page.waitForFileChooser({ timeout: 5000 }),
        page.evaluate(() => [...document.querySelectorAll('main.page button')].find((x) => /open file/i.test(x.textContent || ''))?.click()),
      ]);
      await chooser.accept([fixture]);
      await page.waitForSelector('.rec-viewer .rec-legend', { timeout: 8000 });
      await settle(page, 500);
      await scrollToEl(page, '.rec-plot-col');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Recording with marks');
    });
    if (!opened) return;
    await step(combo, p, 'Recording: legend with a kind hidden', async () => {
      const ok = await page.evaluate(() => {
        const b = [...document.querySelectorAll('.rec-legend .rec-legend-item')].find((x) => /note/i.test(x.textContent || ''));
        b?.focus();
        return !!b;
      });
      if (!ok) throw new Error('The legend has no Note button');
      await page.keyboard.press('Space');
      await page.waitForSelector('.rec-legend .rec-legend-item[aria-pressed="false"]', { timeout: 3000 });
      await scrollToEl(page, '.rec-events');
      await settle(page, 300);
      await captureHere(page, combo, p, 'Recording: legend with a kind hidden');
    });
    await step(combo, p, 'Replay bar: match phases', async () => {
      await page.evaluate(() => [...document.querySelectorAll('.rec-viewer button')].find((x) => /^\s*replay\s*$/i.test(x.textContent || ''))?.click());
      await page.waitForSelector('.replay-bar .replay-bands', { timeout: 8000 });
      replaying = true;
      await page.evaluate(() => {
        const b = [...document.querySelectorAll('.replay-bar button')].find((x) => x.getAttribute('aria-label') === 'Pause');
        b?.click();
      });
      await dismissToasts(page);
      // back on the Logs page (the replay opens the Dashboard, whose widgets are not what this visit checks), then
      // into TELEOP from the keyboard, so the phase text shows beside the time
      await goPage(page, p);
      await page.focus('.replay-bar .replay-scrub');
      for (let i = 0; i < 5; i++) await page.keyboard.press('PageUp');
      await page.waitForSelector('.replay-bar .replay-phase', { timeout: 3000 });
      await settle(page, 400);
      await captureHere(page, combo, p, 'Replay bar: match phases');
    });
  } finally {
    if (replaying) {
      await page.evaluate(() => [...document.querySelectorAll('.replay-bar button')].find((x) => /exit replay/i.test(x.textContent || ''))?.click()).catch(() => {});
      await settle(page, 300);
      await goPage(page, p).catch(() => {});
      await ensureConnection(page, combo).catch(() => {});
    }
    if (opened) {
      await page
        .evaluate(() => [...document.querySelectorAll('.rec-viewer button')].find((x) => /all recordings/i.test(x.textContent || ''))?.click())
        .catch(() => {});
      await settle(page, 200);
    }
    if (before) await clickTab(before).catch(() => {});
  }
}

// ------------------------------------------------------------------------------------------------ Logs: Model check
/**
 * Logs & Recordings, the Model check under a recording (plan item 10 S27, MECHANISM-TOOLS-SPEC §4.4.6), in the deep
 * combos: opens app/tests/fixtures/logs/model-check-recording.jsonl (a lift and a flywheel with their gains, and a Wi-Fi
 * gap) through "Open file…", then (1) the Model check with both mechanisms' verdicts, (2) the first one's replay plot
 * after "Show the replay", and then opens model-check-changed.jsonl (the same gains a day later, the mechanisms changed)
 * for (3) "Something changed: re-run Measure automatically" against the first session. Each viewer is closed and the
 * page's tab restored. The panel shows only with a recording loaded, so the visit fails when `.rec-model` is missing.
 */
async function visitModelCheck(page, combo, p) {
  const day1 = path.join(APP, 'tests', 'fixtures', 'logs', 'model-check-recording.jsonl');
  const day2 = path.join(APP, 'tests', 'fixtures', 'logs', 'model-check-changed.jsonl');
  if (!fs.existsSync(day1) || !fs.existsSync(day2)) return;
  const clickTab = (name) =>
    page.evaluate((n) => {
      const t = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => (x.textContent || '').toLowerCase().includes(n.toLowerCase()));
      t?.click();
      return !!t;
    }, name);
  const closeViewer = async () => {
    await page
      .evaluate(() => [...document.querySelectorAll('.rec-viewer button')].find((x) => /all recordings/i.test(x.textContent || ''))?.click())
      .catch(() => {});
    await settle(page, 200);
  };
  const openFile = async (file) => {
    await closeDialogs(page);
    if (!(await clickTab('recordings'))) throw new Error('The Recordings tab was not found on the Logs page');
    await settle(page, 300);
    const [chooser] = await Promise.all([
      page.waitForFileChooser({ timeout: 5000 }),
      page.evaluate(() => [...document.querySelectorAll('main.page button')].find((x) => /open file/i.test(x.textContent || ''))?.click()),
    ]);
    await chooser.accept([file]);
    await page.waitForSelector('.rec-viewer .rec-model .rec-model-row', { timeout: 8000 });
    await settle(page, 500);
  };
  const before = await page
    .evaluate(() => [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => x.getAttribute('aria-selected') === 'true')?.textContent?.trim() || '')
    .catch(() => '');
  try {
    const opened = await step(combo, p, 'Recording: Model check', async () => {
      await openFile(day1);
      const rows = await page.evaluate(() => document.querySelectorAll('.rec-model .rec-model-row').length);
      if (rows < 2) throw new Error(`The Model check shows ${rows} mechanisms; the fixture has 2`);
      await scrollToEl(page, '.rec-model');
      await settle(page, 300);
      await captureHere(page, combo, p, 'Recording: Model check');
    });
    if (!opened) return;
    await step(combo, p, 'Model check: replay plot', async () => {
      const ok = await page.evaluate(() => {
        const b = [...document.querySelectorAll('.rec-model .rec-model-row button')].find((x) => /show the replay/i.test(x.textContent || ''));
        b?.focus();
        b?.click();
        return !!b;
      });
      if (!ok) throw new Error('No "Show the replay" button in the Model check');
      await page.waitForSelector('.rec-model .rec-model-row button[aria-expanded="true"]', { timeout: 3000 });
      await page.waitForSelector('.rec-model .rec-plot-wrap canvas', { timeout: 5000 });
      await settle(page, 500);
      await scrollToEl(page, '.rec-model');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Model check: replay plot');
    });
    await closeViewer();
    await step(combo, p, 'Model check: something changed', async () => {
      await openFile(day2);
      await page.waitForFunction(() => /Something changed/.test(document.querySelector('.rec-model')?.textContent || ''), { timeout: 5000 });
      await scrollToEl(page, '.rec-model');
      await settle(page, 300);
      await captureHere(page, combo, p, 'Model check: something changed');
    });
  } finally {
    // closed whether or not a step failed after the file opened (a no-op without a viewer)
    await closeViewer().catch(() => {});
    if (before) await clickTab(before).catch(() => {});
  }
}

// ------------------------------------------------------------------------------------------------ Logs: WPILOG export and import
/**
 * The .wpilog file the WPILOG visit imports, written once per run from the practice marks fixture by the app's own
 * modules (pages/logs/recording.ts parseRecording, lib/wpilogMap.ts recordingToWpilog), plus one entry of a type
 * Kinetic does not read (raw), so the import summary lists a skipped entry. null when the fixture is missing or this
 * Node cannot load the .ts modules.
 */
let wpilogAuditFilePromise = null;
function wpilogAuditFile() {
  wpilogAuditFilePromise ??= (async () => {
    const fixture = path.join(APP, 'tests', 'fixtures', 'logs', 'practice-marks-recording.jsonl');
    if (!fs.existsSync(fixture)) return null;
    try {
      const { parseRecording } = await import(pathToFileURL(path.join(APP, 'src', 'pages', 'logs', 'recording.ts')).href);
      const { recordingToWpilog } = await import(pathToFileURL(path.join(APP, 'src', 'lib', 'wpilogMap.ts')).href);
      const rec = parseRecording('practice-marks-recording.jsonl', fs.readFileSync(fixture, 'utf8'));
      const { bytes } = recordingToWpilog({ entries: rec.entries, marks: rec.marks }, { extraHeader: 'Kinetic UI audit' });
      // a Start record (entry id 0 = control; 1-byte id, 4-byte size, 4-byte timestamp) for "/Camera/Raw", type raw
      const enc = new TextEncoder();
      const parts = ['/Camera/Raw', 'raw', ''].map((t) => enc.encode(t));
      const payload = Buffer.alloc(5 + parts.reduce((n, b) => n + 4 + b.length, 0));
      payload.writeUInt8(0, 0);
      payload.writeUInt32LE(900, 1);
      let at = 5;
      for (const b of parts) {
        payload.writeUInt32LE(b.length, at);
        payload.set(b, at + 4);
        at += 4 + b.length;
      }
      const head = Buffer.alloc(10);
      head.writeUInt8(0 | (3 << 2) | (3 << 4), 0);
      head.writeUInt8(0, 1);
      head.writeUInt32LE(payload.length, 2);
      head.writeUInt32LE(0, 6);
      const dir = path.join(os.tmpdir(), 'kinetic-ui-audit-wpilog');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, 'practice-marks.wpilog');
      fs.writeFileSync(file, Buffer.concat([Buffer.from(bytes), head, payload]));
      return file;
    } catch (e) {
      errors.push({ combo: '-', where: 'Logs › WPILOG test file', message: String(e?.message || e).slice(0, 300) });
      return null;
    }
  })();
  return wpilogAuditFilePromise;
}

/**
 * Logs & Recordings, WPILOG export and import (item 10 S16), in the deep combos: opens the practice marks fixture
 * through "Open file…", then (1) the Export to WPILOG dialog with Inches picked from the keyboard (Seg, arrow key), closed
 * with Cancel; then the viewer is closed and a .wpilog written from the same fixture (wpilogAuditFile) is opened through
 * "Open file…": (2) the viewer of the import with its summary button beside the export, (3) the WPILOG import dialog
 * with the entries kept and the one skipped, and (4) Replay of the import, paused, on the Logs page: the replay bar.
 * Then the replay is ended, the viewer closed, and the Logs page's tab restored. Nothing is saved: the dialog is closed
 * before Save.
 */
async function visitWpilog(page, combo, p) {
  const fixture = path.join(APP, 'tests', 'fixtures', 'logs', 'practice-marks-recording.jsonl');
  if (!fs.existsSync(fixture)) return;
  const clickTab = (name) =>
    page.evaluate((n) => {
      const t = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => (x.textContent || '').toLowerCase().includes(n.toLowerCase()));
      t?.click();
      return !!t;
    }, name);
  const before = await page
    .evaluate(() => [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => x.getAttribute('aria-selected') === 'true')?.textContent?.trim() || '')
    .catch(() => '');
  const openFile = async (file, waitFor) => {
    const [chooser] = await Promise.all([
      page.waitForFileChooser({ timeout: 5000 }),
      page.evaluate(() => [...document.querySelectorAll('main.page button')].find((x) => /open file/i.test(x.textContent || ''))?.click()),
    ]);
    await chooser.accept([file]);
    await page.waitForSelector(waitFor, { timeout: 8000 });
  };
  const closeViewer = async () => {
    await page
      .evaluate(() => [...document.querySelectorAll('.rec-viewer button')].find((x) => /all recordings/i.test(x.textContent || ''))?.click())
      .catch(() => {});
    await settle(page, 200);
  };
  let opened = false;
  let replaying = false;
  try {
    opened = await step(combo, p, 'Dialog: Export to WPILOG', async () => {
      await closeDialogs(page);
      if (!(await clickTab('recordings'))) throw new Error('The Recordings tab was not found on the Logs page');
      await settle(page, 300);
      await openFile(fixture, '.rec-viewer .wpilog-export-btn');
      await settle(page, 300);
      await page.click('.rec-viewer .wpilog-export-btn');
      await page.waitForSelector('[aria-modal="true"] .wpilog-dialog', { timeout: 3000 });
      await page.focus('[aria-modal="true"] .seg button.active');
      await page.keyboard.press('ArrowRight');
      await settle(page, 400);
      await capture(page, combo, p, 'Dialog: Export to WPILOG', { shotAlways: true });
      await page.evaluate(() => [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => /^\s*cancel\s*$/i.test(x.textContent || ''))?.click());
      await settle(page, 200);
    });
    if (!opened) return;
    await closeViewer();
    opened = false;
    const file = await wpilogAuditFile();
    if (!file) return;
    opened = await step(combo, p, 'Recording imported from WPILOG', async () => {
      await openFile(file, '.rec-viewer .wpilog-import-btn');
      await settle(page, 500);
      await capture(page, combo, p, 'Recording imported from WPILOG', { shotAlways: true });
      if (await dismissToasts(page)) await settle(page, 250);
    });
    if (!opened) return;
    await step(combo, p, 'Dialog: WPILOG import', async () => {
      await page.click('.rec-viewer .wpilog-import-btn');
      await page.waitForSelector('[aria-modal="true"] .wpilog-dialog', { timeout: 3000 });
      await settle(page, 400);
      await capture(page, combo, p, 'Dialog: WPILOG import', { shotAlways: true });
      await closeDialogs(page);
    });
    await step(combo, p, 'Replay bar: imported WPILOG', async () => {
      await page.evaluate(() => [...document.querySelectorAll('.rec-viewer button')].find((x) => /^\s*replay\s*$/i.test(x.textContent || ''))?.click());
      await page.waitForSelector('.replay-bar', { timeout: 8000 });
      replaying = true;
      await page.evaluate(() => {
        const b = [...document.querySelectorAll('.replay-bar button')].find((x) => x.getAttribute('aria-label') === 'Pause');
        b?.click();
      });
      await dismissToasts(page);
      await goPage(page, p);
      await settle(page, 400);
      await captureHere(page, combo, p, 'Replay bar: imported WPILOG');
    });
  } finally {
    if (replaying) {
      await page.evaluate(() => [...document.querySelectorAll('.replay-bar button')].find((x) => /exit replay/i.test(x.textContent || ''))?.click()).catch(() => {});
      await settle(page, 300);
      await goPage(page, p).catch(() => {});
      await ensureConnection(page, combo).catch(() => {});
    }
    await closeDialogs(page).catch(() => {});
    if (opened) await closeViewer();
    if (before) await clickTab(before).catch(() => {});
  }
}

// --- m2-shot ---
/**
 * The shot table with shot log data (plan item 10 S36), on Shooter & Vision and on the Dashboard's Shot table card,
 * wherever the robot has a shot table (the simulator's SHOT_TABLE).  A made-up shot log and setup are seeded in this
 * browser profile's storage (nothing is sent to the robot): one distance ready to promote, one already in the table,
 * one that needs more shots, one that scores too low, and one with only shots from before the setup changed (stale),
 * plus a row captured on another wheel (its stale tag) and rows 1.2 V apart (the battery-spread warning).  Then the
 * line and curve fits over the chart, and the Hardware setup dialog.  The stored values are put back afterward.
 */
async function visitShotTable(page, combo, p) {
  const findTable = (ms) =>
    page
      .waitForSelector('[data-shot-table]', { timeout: ms })
      .then((h) => h.evaluate((e) => e.getAttribute('data-shot-table')))
      .catch(() => null);
  // the Dashboard's own tabs (not the side panel's)
  const tabState = () =>
    page.evaluate(() => {
      const all = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].filter((t) => t.getBoundingClientRect().width > 0 && !t.closest('.sd-tabs'));
      return { n: all.length, selected: all.findIndex((t) => t.getAttribute('aria-selected') === 'true') };
    });
  const clickTab = (ti) =>
    page.evaluate((i) => {
      const all = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].filter((t) => t.getBoundingClientRect().width > 0 && !t.closest('.sd-tabs'));
      all[i]?.click();
    }, ti);
  let id = await findTable(p.id === 'dashboard' ? 1500 : 6000);
  // On the Dashboard the Shot table card may sit on another tab (the default layout puts it on Tuning): try each tab,
  // and choose the first one again afterward.
  let backTo = -1;
  if (!id && p.id === 'dashboard') {
    const tabs = await tabState();
    for (let t = 0; t < Math.min(tabs.n, 12) && !id; t++) {
      if (t === tabs.selected) continue;
      await clickTab(t);
      id = await findTable(1500);
    }
    if (tabs.selected >= 0) {
      if (id) backTo = tabs.selected;
      else await clickTab(tabs.selected).catch(() => {});
    }
  }
  if (!id) {
    runNotes.add('The shot table steps (S36) ran only where the robot has a shot table (the simulator, connected).');
    return;
  }
  const KEYS = ['kinetic.shotSession', 'kinetic.shotTableMeta', 'kinetic.shooter.shotTable'];
  const saved = await page.evaluate((keys) => keys.map((k) => localStorage.getItem(k)), KEYS);
  const fitTo = async (label) => {
    const ok = await page.evaluate((l) => {
      const b = [...document.querySelectorAll('[data-shot-fit] [role="radiogroup"] button')].find((x) => x.textContent.trim() === l);
      b?.click();
      return !!b;
    }, label);
    if (!ok) throw new Error(`The fit switch has no ${label} button`);
  };
  try {
    await step(combo, p, 'Shot table: shot log seeded', async () => {
      await page.evaluate((tableId) => {
        const now = Date.now();
        const shots = [];
        // [distance in, target ticks/s, hits, misses, minutes ago, battery V]
        const groups = [
          [36.5, 1140, 9, 1, 30, 12.6], // ready: 9 of 10 since the setup change
          [24.5, 1000, 9, 1, 40, 12.8], // in the table already (row 1 has 1000 ticks/s)
          [45.0, 1265, 3, 2, 20, 12.4], // needs more shots
          [50.0, 1350, 5, 5, 10, 12.2], // scores too low
          [20.0, 950, 4, 2, 300, 13.1], // only before the setup changed: stale
        ];
        for (const [d, v, hits, misses, ago, volts] of groups) {
          for (let i = 0; i < hits + misses; i++) {
            const time = now - ago * 60000 + i * 1000;
            shots.push({ id: time, time, rangeIn: d + (i % 3) * 0.5 - 0.5, targetTps: v, tapedIn: null, result: i < hits ? 'score' : 'miss', note: '', batteryV: volts });
          }
        }
        localStorage.setItem('kinetic.shotSession', JSON.stringify(shots));
        const setup = { compression: '0.5 in', wheel: 'gray 72A', hood: '35°' };
        localStorage.setItem(
          'kinetic.shotTableMeta',
          JSON.stringify({
            [tableId]: {
              setup,
              setupAt: now - 120 * 60000,
              rows: {
                '24.0': { batteryV: 11.9, setup: { ...setup, wheel: 'green 60A' }, at: now - 400 * 60000 },
                '36.0': { batteryV: 13.1, setup, at: now - 60 * 60000 },
              },
            },
          }),
        );
      }, id);
      // the table reads its storage again every 1.5 s
      await page.waitForSelector('[data-shot-stale]', { timeout: 6000 });
      if (p.id === 'shooter') await page.waitForSelector('[data-shot-bin="ready"]', { timeout: 6000 });
      await settle(page, 300);
      await capture(page, combo, p, 'Shot table: shot log seeded', { shotAlways: true });
    });
    for (const [label, state] of [
      ['Line', 'Shot table: line fit'],
      ['Curve', 'Shot table: curve fit'],
    ]) {
      await step(combo, p, state, async () => {
        await fitTo(label);
        await settle(page, 300);
        await scrollToEl(page, '[data-shot-fit]');
        await captureHere(page, combo, p, state);
      });
    }
    await step(combo, p, 'Shot table: hardware setup', async () => {
      await fitTo('Off');
      const ok = await page.evaluate(() => {
        const b = [...document.querySelectorAll('[data-shot-table] .sp-toolbar button')].find((x) => x.textContent.trim() === 'Hardware');
        b?.click();
        return !!b;
      });
      if (!ok) throw new Error('The shot table has no Hardware button');
      await page.waitForSelector('[data-shot-setup]', { timeout: 3000 });
      await settle(page, 250);
      await capture(page, combo, p, 'Shot table: hardware setup', { shotAlways: true });
    });
  } finally {
    await closeDialogs(page);
    await page
      .evaluate((keys, vals) => keys.forEach((k, i) => (vals[i] == null ? localStorage.removeItem(k) : localStorage.setItem(k, vals[i]))), KEYS, saved)
      .catch(() => {});
    if (backTo >= 0) await clickTab(backTo).catch(() => {});
  }
}

// --- m2-viewui ---
/**
 * The Mechanism view card (plan item 10 S32, MECHANISM-TOOLS-SPEC 4.9.1), in the deep combos.  Dashboard: a "Mechanism
 * view" tab is added through the prelude's audit tab (the same reload visitTextInput uses) with three cards: every
 * mechanism the robot sends with the details strip, one mechanism at the minimum size, and app-only bars (scale and
 * offset, a servo track, a turret with a target topic, and a roller).  With the simulator
 * connected (sim started with --profile mechanisms), "Driver TeleOp" is started under the OpMode lock so the cards draw
 * the simulator's real lift and arm with their targets, error, AtTarget, and soft limits; the strip is checked with its
 * TELEOP window and another mechanism chosen, then the settings dialog.  Mechanisms: with the same OpMode running, a new
 * lift's Calibrate step shows the live view of the simulator's Lift.  Each state keeps a screenshot, and one log line
 * per combo names the states reached.  The OpMode is stopped, and the wizard's lift removed, at the end.
 */
const MECH_VIEW_TAB = {
  id: 'audit-mech-view',
  name: 'Mechanism view',
  widgets: [
    { id: 'audit-mv-all', type: 'mechanismView', title: 'Mechanisms', x: 0, y: 0, w: 8, h: 7, config: { items: null, window: 'last30', details: true } },
    { id: 'audit-mv-min', type: 'mechanismView', title: 'Lift', x: 8, y: 0, w: 3, h: 3, config: { items: [{ id: 'group:lift', source: 'group', ref: 'Lift' }], details: true } },
    {
      id: 'audit-mv-bind',
      type: 'mechanismView',
      title: 'Drawn bars',
      x: 8,
      y: 3,
      w: 4,
      h: 6,
      config: {
        items: [
          { id: 'bind:Lift/Measured:1', source: 'bind', ref: 'Lift/Measured', kind: 'servo', label: 'Lift as a servo', scale: 0.04, offset: 0, min: 0, max: 1 },
          { id: 'bind:Arm/Measured:1', source: 'bind', ref: 'Arm/Measured', kind: 'turret', label: 'Arm as a turret', units: 'deg', min: -90, max: 90, target: 'Arm/Setpoint' },
          { id: 'bind:Shooter/VelocityTps:1', source: 'bind', ref: 'Shooter/VelocityTps', kind: 'roller', label: 'Shooter as a roller', units: 'ticks/s' },
        ],
        details: false,
      },
    },
  ],
};
async function visitMechanismView(page, combo, p) {
  const reached = [];
  const live = combo.conn === 'connected' && !combo.run;
  const tabSel = (name) =>
    page.evaluate((n) => {
      const t = [...document.querySelectorAll('main.page [role="tab"]')].find((x) => (x.textContent || '').replace(/\s+/g, ' ').trim().startsWith(n));
      t?.click();
      return !!t;
    }, name);
  // the TeleOp runs inside the OpMode lock (exclusive), so no other combo's page visit sees it
  const runTeleOp = (fn) =>
    withOpModeLock(async () => {
      const st = await simState();
      // only the mechanisms profile has the lift and arm these steps wait for; it alone lists "Kinetic Mechanism Tuning"
      // (KineticSim.opModeList), so on the demo simulator they are left to the mechanisms run (README)
      if (st && !(st.opmodes || []).some((o) => o.name === 'Kinetic Mechanism Tuning')) {
        runNotes.add('The mechanism view steps (S32) with real mechanisms need a simulator started with --profile mechanisms; this simulator has none, so they run in the separate mechanisms run (README, "Once with the mechanisms simulator").');
        return;
      }
      const op = (st?.opmodes || []).find((o) => o.name === 'Driver TeleOp') || (st?.opmodes || []).find((o) => o.flavor === 'TELEOP' && !/tester|tuning/i.test(o.name));
      if (!op || activeName(st?.state)) {
        runNotes.add('The mechanism view steps (S32) with real mechanisms ran only where the simulator was idle and has a TeleOp OpMode.');
        return;
      }
      let started = false;
      try {
        await simOp('init', op.name);
        started = true;
        await sleep(400);
        await simOp('start', op.name);
        await sleep(900);
        await fn();
      } finally {
        if (started) await simOp('stop', op.name).catch(() => {});
        await sleep(300);
      }
    }, page);
  if (p.id === 'dashboard') {
    const ok = await step(combo, p, 'Mechanism view tab', async () => {
      await closeDialogs(page);
      await page.evaluate((tab) => sessionStorage.setItem('kinetic.__auditAddTab', JSON.stringify(tab)), MECH_VIEW_TAB);
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('nav.nav .nav-item', { timeout: 20000 });
      await page.evaluate(CHECKS);
      await ensureConnection(page, combo);
      await goPage(page, p);
      await page.waitForFunction((n) => [...document.querySelectorAll('main.page [role="tab"]')].some((x) => (x.textContent || '').trim().startsWith(n)), { timeout: 8000 }, MECH_VIEW_TAB.name);
      if (!(await tabSel(MECH_VIEW_TAB.name))) throw new Error('The Mechanism view tab was not found after the reload');
      await page.waitForSelector('[data-widget-id="audit-mv-all"]', { timeout: 5000 });
      await settle(page, 400);
      await capture(page, combo, p, 'Mechanism view tab', { shotAlways: true });
      reached.push('tab');
    });
    if (ok && live) {
      await runTeleOp(async () => {
        const ran = await step(combo, p, 'Mechanism view: TeleOp running', async () => {
          // the Dashboard switches tabs when an OpMode starts: choose the view's tab again
          await tabSel(MECH_VIEW_TAB.name);
          await page.waitForSelector('[data-widget-id="audit-mv-all"] [data-mech-view-cell="group:lift"]', { timeout: 8000 });
          await page.waitForSelector('[data-widget-id="audit-mv-all"] [data-mech-view-details]', { timeout: 3000 });
          await settle(page, 1200);
          const kinds = await page.evaluate(() => [...document.querySelectorAll('[data-widget-id="audit-mv-all"] [data-mech-view-cell]')].map((c) => c.getAttribute('data-mech-view-kind')));
          if (!kinds.includes('lift') || !kinds.includes('arm')) throw new Error(`The view drew ${kinds.join(', ') || 'nothing'}; a lift and an arm expected from --profile mechanisms`);
          await capture(page, combo, p, 'Mechanism view: TeleOp running', { shotAlways: true });
          reached.push(`running (${kinds.join(', ')})`);
        });
        if (!ran) return;
        await step(combo, p, 'Mechanism view: TELEOP window, Arm details', async () => {
          const clicked = await page.evaluate(() => {
            const b = [...document.querySelectorAll('[data-widget-id="audit-mv-all"] [data-mech-view-details] [role="radiogroup"] button')].find((x) => x.textContent.trim() === 'TELEOP');
            b?.click();
            return !!b;
          });
          if (!clicked) throw new Error('The details strip has no TELEOP window');
          const sel = '[data-widget-id="audit-mv-all"] [data-mech-view-details] select';
          if (await page.$(sel)) await page.select(sel, 'group:arm');
          await settle(page, 700);
          await capture(page, combo, p, 'Mechanism view: TELEOP window, Arm details', { shotAlways: true });
          reached.push('details');
        });
        await step(combo, p, 'Mechanism view: settings', async () => {
          await page.click('[data-widget-id="audit-mv-all"] .wf-btn-settings');
          await page.waitForSelector('[aria-modal="true"] [data-mech-view-list]', { timeout: 3000 });
          await settle(page, 400);
          await capture(page, combo, p, 'Mechanism view: settings', { shotAlways: true });
          await closeDialogs(page);
          reached.push('settings');
        });
      });
    }
  }
  if (p.id === 'mechanisms' && live) {
    const click = (s) =>
      page.evaluate((x) => {
        const el = document.querySelector(x);
        if (!el || el.disabled) return false;
        el.click();
        return true;
      }, s);
    await runTeleOp(async () => {
      let made = false;
      try {
        await step(combo, p, 'Lift: Calibrate, live view', async () => {
          await goPage(page, p);
          if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
          await page.waitForSelector('[data-mech-body="type"]', { timeout: 5000 });
          if (!(await click('[data-mech-type="lift"] input'))) throw new Error('No Lift type card in the Type step');
          await settle(page, 150);
          if (!(await click('[data-mech-create]'))) throw new Error('"Create lift" is missing or disabled after picking Lift');
          made = true;
          await page.waitForSelector('[data-mech-body="devices"]', { timeout: 5000 });
          if (!(await click('[data-mech-step="calibrate"]'))) throw new Error('No "calibrate" step in the Mechanisms rail');
          await page.waitForSelector('[data-mech-live-view] [data-mech-view-cell="group:lift"]', { timeout: 8000 });
          await settle(page, 800);
          await scrollToEl(page, '[data-mech-live-view]');
          await captureHere(page, combo, p, 'Lift: Calibrate, live view');
          reached.push('calibrate live view');
        });
      } finally {
        if (made) {
          await click('[data-mech-step="type"]');
          await page.waitForSelector('[data-mech-remove]', { timeout: 3000 }).catch(() => {});
          if (await click('[data-mech-remove]')) {
            await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 }).catch(() => {});
            await page.evaluate(() => [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Remove setup')?.click());
            await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 }).catch(() => {});
          }
        }
        await closeDialogs(page);
      }
    });
  }
  if (reached.length) log(`  ${combo.label} ${p.id}: mechanism view states reached: ${reached.join(', ')}`);
}

// ------------------------------------------------------------------------------------------------ Logs: Analyze step
/**
 * Logs & Recordings, "Analyze step" and "Compare runs" under a recording (plan item 10 S29, MECHANISM-TOOLS-SPEC §4.6.2),
 * in the deep combos: opens app/tests/fixtures/logs/model-check-recording.jsonl (a lift and a flywheel with setpoint
 * steps) through "Open file…", then (1) the step table and the plot of a step, (2) Compare runs aligned at the step with
 * the compare table, (3) the lift with START picked (1 OpMode run: the "needs at least 2" words). The viewer is closed
 * after, and the page's tab restored. The panel shows only with a recording loaded, so the visit fails when `.rec-step`
 * is missing.
 */
async function visitStepAnalysis(page, combo, p) {
  const file = path.join(APP, 'tests', 'fixtures', 'logs', 'model-check-recording.jsonl');
  if (!fs.existsSync(file)) return;
  const clickTab = (name) =>
    page.evaluate((n) => {
      const t = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => (x.textContent || '').toLowerCase().includes(n.toLowerCase()));
      t?.click();
      return !!t;
    }, name);
  const closeViewer = async () => {
    await page
      .evaluate(() => [...document.querySelectorAll('.rec-viewer button')].find((x) => /all recordings/i.test(x.textContent || ''))?.click())
      .catch(() => {});
    await settle(page, 200);
  };
  const press = (label) =>
    page.evaluate((l) => {
      const b = [...document.querySelectorAll('.rec-step button')].find((x) => (x.textContent || '').trim().endsWith(l));
      b?.focus();
      b?.click();
      return !!b;
    }, label);
  const before = await page
    .evaluate(() => [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => x.getAttribute('aria-selected') === 'true')?.textContent?.trim() || '')
    .catch(() => '');
  try {
    const opened = await step(combo, p, 'Recording: Analyze step', async () => {
      await closeDialogs(page);
      if (!(await clickTab('recordings'))) throw new Error('The Recordings tab was not found on the Logs page');
      await settle(page, 300);
      const [chooser] = await Promise.all([
        page.waitForFileChooser({ timeout: 5000 }),
        page.evaluate(() => [...document.querySelectorAll('main.page button')].find((x) => /open file/i.test(x.textContent || ''))?.click()),
      ]);
      await chooser.accept([file]);
      await page.waitForSelector('.rec-viewer .rec-step', { timeout: 8000 });
      if (!(await press('Analyze step'))) throw new Error('No "Analyze step" button');
      await page.waitForSelector('.rec-step table tbody tr', { timeout: 3000 });
      await page.waitForSelector('.rec-step .rec-plot-wrap canvas', { timeout: 5000 });
      // the second step of the table
      await page.evaluate(() => document.querySelectorAll('.rec-step table tbody tr button')[1]?.click());
      await settle(page, 500);
      await scrollToEl(page, '.rec-step');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Recording: Analyze step');
    });
    if (!opened) return;
    await step(combo, p, 'Recording: Compare runs', async () => {
      await press('Hide step stats');
      if (!(await press('Compare runs'))) throw new Error('No "Compare runs" button');
      await page.waitForSelector('.rec-step [role="radiogroup"]', { timeout: 3000 });
      await page.waitForSelector('.rec-step .rec-plot-wrap canvas', { timeout: 5000 });
      await settle(page, 500);
      await scrollToEl(page, '.rec-step');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Recording: Compare runs');
    });
    await step(combo, p, 'Compare runs: Lift at START', async () => {
      await page.select('.rec-step select', 'Lift');
      await settle(page, 200);
      await page.evaluate(() => [...document.querySelectorAll('.rec-step [role="radiogroup"] input')][1]?.click());
      await settle(page, 400);
      await scrollToEl(page, '.rec-step');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Compare runs: Lift at START');
    });
  } finally {
    await closeViewer().catch(() => {});
    if (before) await clickTab(before).catch(() => {});
  }
}

// ------------------------------------------------------------------------------------------------ Logs: Replay what-if
/**
 * Logs & Recordings, the vision fusion Replay what-if under a recording (item 11 S37, VISION-TOOLS-SPEC §4.6), in the
 * deep combos: opens app/tests/fixtures/logs/fusion-replay-recording.jsonl (a simulator run with the actual pose, a
 * bump with JUMP frames and recovery, and the robot's own estimator) through "Open file…", then (1) the what-if open
 * with the starting settings (the summary with the position error and NEES, the counts table, the field paths, and the
 * error plot), (2) the chi-square gate at 99% with vision std devs of 1 in (the gate's row and the JUMP recovery line),
 * and (3) More settings open. The viewer is closed after, and the page's tab restored. The section shows only with a
 * recording that has a camera pose, so the visit fails when `.rec-fusion` is missing.
 */
async function visitFusionReplay(page, combo, p) {
  const file = path.join(APP, 'tests', 'fixtures', 'logs', 'fusion-replay-recording.jsonl');
  if (!fs.existsSync(file)) return;
  const clickTab = (name) =>
    page.evaluate((n) => {
      const t = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => (x.textContent || '').toLowerCase().includes(n.toLowerCase()));
      t?.click();
      return !!t;
    }, name);
  const closeViewer = async () => {
    await page
      .evaluate(() => [...document.querySelectorAll('.rec-viewer button')].find((x) => /all recordings/i.test(x.textContent || ''))?.click())
      .catch(() => {});
    await settle(page, 200);
  };
  const press = (label) =>
    page.evaluate((l) => {
      const b = [...document.querySelectorAll('.rec-fusion button')].find((x) => (x.textContent || '').trim().endsWith(l));
      b?.focus();
      b?.click();
      return !!b;
    }, label);
  /** Types a value into the field labeled `label` in the fieldset with legend `group`, then Enter (NumberInput commits). */
  const typeInto = async (group, label, value) => {
    const handle = await page.evaluateHandle(
      (g, l) => {
        const set = [...document.querySelectorAll('.rec-fusion fieldset')].find((f) => f.querySelector('legend')?.textContent?.trim() === g);
        const field = [...(set?.querySelectorAll('.rec-fusion-field') ?? [])].find((f) => f.querySelector('span')?.textContent?.trim() === l);
        return field?.querySelector('input') ?? null;
      },
      group,
      label,
    );
    const input = handle.asElement();
    if (!input) throw new Error(`No "${label}" field under ${group}`);
    await input.click({ clickCount: 3 });
    await page.keyboard.type(String(value));
    await page.keyboard.press('Enter');
  };
  const before = await page
    .evaluate(() => [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => x.getAttribute('aria-selected') === 'true')?.textContent?.trim() || '')
    .catch(() => '');
  try {
    const opened = await step(combo, p, 'Recording: Replay what-if', async () => {
      await closeDialogs(page);
      if (!(await clickTab('recordings'))) throw new Error('The Recordings tab was not found on the Logs page');
      await settle(page, 300);
      const [chooser] = await Promise.all([
        page.waitForFileChooser({ timeout: 5000 }),
        page.evaluate(() => [...document.querySelectorAll('main.page button')].find((x) => /open file/i.test(x.textContent || ''))?.click()),
      ]);
      await chooser.accept([file]);
      await page.waitForSelector('.rec-viewer .rec-fusion', { timeout: 8000 });
      if (!(await press('Open the what-if'))) throw new Error('No "Open the what-if" button');
      await page.waitForSelector('.rec-fusion .rec-fusion-counts tbody tr', { timeout: 5000 });
      await page.waitForSelector('.rec-fusion .rec-plot-wrap canvas', { timeout: 5000 });
      const text = await page.evaluate(() => document.querySelector('.rec-fusion')?.textContent || '');
      if (!/NEES/.test(text)) throw new Error('The what-if has no NEES line for the simulator recording');
      if (!/By JUMP recovery/.test(text)) throw new Error('The counts table has no JUMP recovery line');
      await settle(page, 400);
      await scrollToEl(page, '.rec-fusion');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Recording: Replay what-if');
    });
    if (!opened) return;
    await step(combo, p, 'Replay what-if: chi-square gate', async () => {
      const sel = await page.evaluate(() => {
        const s = [...document.querySelectorAll('.rec-fusion select')].find((x) => /chi-square/i.test(x.closest('.rec-fusion-field')?.textContent || ''));
        if (s) s.setAttribute('data-audit-gate', '1');
        return !!s;
      });
      if (!sel) throw new Error('No chi-square gate picker');
      await page.select('.rec-fusion select[data-audit-gate="1"]', '11.345');
      await typeInto('Vision std devs', 'X (in)', 1);
      await typeInto('Vision std devs', 'Y (in)', 1);
      await page.waitForFunction(() => /Chi-square gate/.test(document.querySelector('.rec-fusion-counts')?.textContent || ''), { timeout: 3000 });
      await settle(page, 400);
      await scrollToEl(page, '.rec-fusion');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Replay what-if: chi-square gate');
    });
    await step(combo, p, 'Replay what-if: more settings', async () => {
      if (!(await press('More settings'))) throw new Error('No "More settings" button');
      await page.waitForFunction(() => [...document.querySelectorAll('.rec-fusion-settings button')].some((b) => /Fewer settings/.test(b.textContent || '')), { timeout: 3000 });
      await settle(page, 300);
      await scrollToEl(page, '.rec-fusion-settings');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Replay what-if: more settings');
    });
  } finally {
    await closeViewer().catch(() => {});
    if (before) await clickTab(before).catch(() => {});
  }
}

// ------------------------------------------------------------------------------------------------ Dashboard: tuner stats
/**
 * Dashboard, the Flywheel tuner's "More stats" and its feedforward overlay (plan item 10 S29), in the deep combos: finds
 * the tuner on any of the Dashboard's tabs, opens More stats, and presses Remember and "Suggest kV and kA" when they are
 * enabled (the suggestion card over the graph), then closes what it opened.
 */
async function visitTunerOverlay(page, combo, p) {
  const tabsOf = () =>
    page.evaluate(() => {
      const all = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].filter((t) => t.getBoundingClientRect().width > 0 && !t.closest('.sd-tabs'));
      return { n: all.length, selected: all.findIndex((t) => t.getAttribute('aria-selected') === 'true') };
    });
  const clickTab = (ti) =>
    page.evaluate((i) => {
      const all = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].filter((t) => t.getBoundingClientRect().width > 0 && !t.closest('.sd-tabs'));
      all[i]?.click();
    }, ti);
  const findMore = () =>
    page.evaluate(() => [...document.querySelectorAll('main.page button[aria-expanded]')].some((b) => /More stats/.test(b.textContent || '') && b.getBoundingClientRect().width > 0));
  const tabs = await tabsOf();
  let found = await findMore();
  for (let t = 0; t < Math.min(tabs.n, 12) && !found; t++) {
    if (t === tabs.selected) continue;
    await clickTab(t);
    await settle(page, 400);
    found = await findMore();
  }
  if (!found) {
    if (tabs.selected >= 0) await clickTab(tabs.selected).catch(() => {});
    runNotes.add('The tuner overlay steps (S29) ran only where the Dashboard has a Flywheel tuner.');
    return;
  }
  const press = (re) =>
    page.evaluate((src) => {
      const r = new RegExp(src);
      const b = [...document.querySelectorAll('main.page button')].find((x) => r.test((x.textContent || '').trim()) && x.getBoundingClientRect().width > 0 && !x.disabled);
      b?.scrollIntoView({ block: 'center' });
      b?.click();
      return !!b;
    }, re.source);
  try {
    await step(combo, p, 'Flywheel tuner: More stats', async () => {
      await press(/More stats$/);
      await settle(page, 400);
      await press(/Remember$/);
      await settle(page, 600);
      await captureHere(page, combo, p, 'Flywheel tuner: More stats');
    });
    await step(combo, p, 'Flywheel tuner: Suggest kV and kA', async () => {
      if (!(await press(/Suggest kV and kA$/))) {
        runNotes.add('"Suggest kV and kA" was not enabled (no samples or no applied volts), so its card was not checked.');
        return;
      }
      await settle(page, 800);
      await captureHere(page, combo, p, 'Flywheel tuner: Suggest kV and kA');
    });
  } finally {
    await press(/Dismiss$/).catch(() => {});
    await press(/Fewer stats$/).catch(() => {});
    if (tabs.selected >= 0) await clickTab(tabs.selected).catch(() => {});
  }
}

/**
 * Flywheel tools (plan item 10 S26, MECHANISM-TOOLS-SPEC 4.7): a new flywheel's Tune step with the tools, the burst card
 * open (setup and the hold-to-run control only; nothing starts), then the results parts with the simulator's known-truth
 * fixtures (a BURST at 5 ms, where the raw dip count reads 5 for 3 fed and the dip calibration counts 3; MAX SPEED;
 * EXERCISE) and a Counted versus fed check line loaded through the dev-only hook window.__kineticFlywheelTools
 * (pages/mechanisms/FlywheelTools.tsx, only while the audit runs; never sent to the robot): the burst results, the
 * suggested band, and the dip calibration; Counted versus fed; the exercise table; and the hub PIDF card.  The cards
 * above the open one are set aside while it is captured (put back after), so every size reaches the result.  One log
 * line per combo names the states reached.  The flywheel is removed at the end, as visitMechanisms does.
 */
async function visitFlywheelTools(page, combo, p) {
  const body = (id) => page.waitForSelector(`[data-mech-body="${id}"]`, { timeout: 5000 });
  const click = (sel) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el || el.disabled) return false;
      el.click();
      return true;
    }, sel);
  const reached = [];
  const shoot = async (state) => {
    await capture(page, combo, p, state, { shotAlways: true });
    reached.push(state.replace(/^Flywheel: Tune, tools,? ?/, '') || 'tools');
  };
  const openCard = async (cardId) => {
    const sel = `[data-mech-open="${cardId}"]`;
    const shut = await page.evaluate((s) => document.querySelector(s)?.getAttribute('aria-expanded') === 'false', sel);
    if (shut && !(await click(sel))) throw new Error(`The "${cardId}" card cannot be opened`);
    await page.waitForSelector(`[data-mech-test="${cardId}"] .mx-test-body`, { timeout: 3000 });
  };
  const aside = (cardId) =>
    page.evaluate((id) => {
      const card = document.querySelector(`[data-mech-test="${id}"]`);
      const tools = card?.closest('[data-mech-flytools]');
      const tune = document.querySelector('[data-mech-body="tune"]');
      const hide = (el) => el.setAttribute('data-audit-aside', el.getAttribute('style') ?? '');
      for (let el = card?.previousElementSibling; el; el = el.previousElementSibling) hide(el);
      for (let el = tools?.previousElementSibling; el && tune?.contains(el); el = el.previousElementSibling) if (!el.matches('.mx-body-head')) hide(el);
      document.querySelectorAll('[data-audit-aside]').forEach((el) => (el.style.display = 'none'));
    }, cardId);
  const putBack = () =>
    page
      .evaluate(() =>
        document.querySelectorAll('[data-audit-aside]').forEach((el) => {
          el.setAttribute('style', el.getAttribute('data-audit-aside'));
          el.removeAttribute('data-audit-aside');
        }),
      )
      .catch(() => {});
  const made = await step(combo, p, 'Flywheel: Tune, tools', async () => {
    if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
    await body('type');
    if (!(await click('[data-mech-type="flywheel"] input'))) throw new Error('No Flywheel type card in the Type step');
    await settle(page, 150);
    if (!(await click('[data-mech-create]'))) throw new Error('"Create flywheel" is missing or disabled after picking Flywheel');
    await body('devices');
    if (!(await click('[data-mech-step="tune"]'))) throw new Error('No "tune" step in the Mechanisms rail');
    await body('tune');
    await page.waitForSelector('[data-mech-body="tune"] [data-mech-flytools]', { timeout: 3000 });
    await page.evaluate(() => document.querySelector('[data-mech-flytools]')?.scrollIntoView({ block: 'start' }));
    await settle(page, 250);
    await shoot('Flywheel: Tune, tools');
  });
  if (!made) {
    log(`${combo.label}: Flywheel tools NOT reached (see the errors)`);
    return;
  }
  await step(combo, p, 'Flywheel: Tune, tools, burst setup', async () => {
    await openCard('ftBurst');
    try {
      await aside('ftBurst');
      await settle(page, 250);
      await shoot('Flywheel: Tune, tools, burst setup');
    } finally {
      await putBack();
    }
  });
  const loaded = await step(combo, p, 'Flywheel: Tune, tools, load sample runs', async () => {
    const dir = path.join(HERE, '..', '..', 'tests', 'fixtures', 'characterize');
    const run = (file, card) => {
      const f = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      return { card, test: f.test, columns: f.columns, rows: f.rows, params: f.params, values: f.result?.values ?? {} };
    };
    const burst = run('flywheel-burst-dt5.json', 'ftBurst');
    const counted = {
      card: 'ftCounted',
      test: 'CHECKS',
      columns: burst.columns,
      rows: [],
      params: { checks: ['countedVsFed'] },
      values: {
        checks: [
          {
            id: 'countedVsFed',
            result: 'fail',
            message: "Your shot counter Launcher/Shots did not count up during the BURST (it may count only in your own OpMode), so Kinetic's encoder dips stand in: 5 counted for 3 fed. Look for a feed jam, or pieces fed too close together.",
          },
        ],
      },
    };
    const runs = [burst, counted, run('flywheel-exercise-dt20.json', 'ftExercise'), run('flywheel-max-speed-dt20.json', 'ftMax')];
    const ok = await page.evaluate((r) => globalThis.__kineticFlywheelTools?.load(r) ?? false, runs);
    if (!ok) throw new Error('window.__kineticFlywheelTools is missing (the audit flag is not set) or no flywheel tools are mounted');
  });
  if (loaded) {
    const results = [
      ['ftBurst', '[data-ft-burst-result] [data-ft-dipcal]', 'Flywheel: Tune, tools, burst results'],
      ['ftCounted', '[data-mech-test="ftCounted"] [data-mech-checks]', 'Flywheel: Tune, tools, counted versus fed'],
      ['ftExercise', '[data-mech-test="ftExercise"] [data-ft-moves]', 'Flywheel: Tune, tools, exercise'],
      ['ftMax', '[data-ft-pidf]', 'Flywheel: Tune, tools, hub PIDF'],
    ];
    for (const [cardId, sel, state] of results) {
      await step(combo, p, state, async () => {
        await openCard(cardId);
        await page.waitForSelector(sel, { timeout: 3000 });
        try {
          await aside(cardId);
          await settle(page, 400);
          await shoot(state);
        } finally {
          await putBack();
        }
      });
    }
  }
  await step(combo, p, 'Flywheel: Tune, tools, remove', async () => {
    await click('[data-mech-step="type"]');
    await body('type');
    if (!(await click('[data-mech-remove]'))) throw new Error('No "Remove setup" button in the Type step');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Remove setup');
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('The Remove setup dialog has no "Remove setup" button');
    await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
  });
  await closeDialogs(page);
  const missed = ['burst setup', 'burst results', 'counted versus fed', 'exercise', 'hub PIDF'].filter((s) => !reached.some((r) => r.startsWith(s)));
  log(`${combo.label}: Flywheel tools visited: ${reached.join('; ')}${missed.length ? `; MISSED: ${missed.join(', ')} (see the errors)` : ''}`);
}

/**
 * The Save step's hub velocity guard (pages/mechanisms/SaveStep.tsx HubGuardCard, mechanisms/hubGuard.ts): a new flywheel
 * with one motor ("flywheel", the simulator's), then two sample runs loaded through the dev-only hook
 * window.__kineticCharacterize on the Tune step (only while the audit runs; never sent to the robot): the Check step's Run
 * mode card with that motor in RUN_USING_ENCODER, as the robot reports it, and the simulator's known-truth MAX SPEED run,
 * so the card has hub PIDF values.  The browser build reads no project code, so the Run mode reading is what raises the
 * card.  The card is captured for both choices: Save the values for the hub's PIDF, then Save the class anyway before and
 * after the confirm box is ticked.  Nothing is written; the flywheel is removed at the end.  One log line per combo names
 * the states reached.
 */
async function visitHubGuard(page, combo, p) {
  const MOTOR = 'flywheel';
  const body = (id) => page.waitForSelector(`[data-mech-body="${id}"]`, { timeout: 5000 });
  const click = (sel) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el || el.disabled) return false;
      el.click();
      return true;
    }, sel);
  const reached = [];
  const shoot = async (state) => {
    await page.evaluate(() => document.querySelector('[data-mech-hub-guard]')?.scrollIntoView({ block: 'start' }));
    await settle(page, 300);
    await capture(page, combo, p, state, { shotAlways: true });
    reached.push(state.replace(/^Flywheel: Save, hub guard, /, ''));
  };
  const made = await step(combo, p, 'Flywheel: Save, hub guard, hub PIDF values', async () => {
    if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
    await body('type');
    if (!(await click('[data-mech-type="flywheel"] input'))) throw new Error('No Flywheel type card in the Type step');
    await settle(page, 150);
    if (!(await click('[data-mech-create]'))) throw new Error('"Create flywheel" is missing or disabled after picking Flywheel');
    await body('devices');
    if (!(await click('[data-mech-add-motor]'))) throw new Error('No "Add a motor" button in the Devices step');
    await page.waitForSelector('[data-mech-motor="0"] input.input', { timeout: 3000 });
    // React listens for input on a text field; set the value through the native setter first
    const named = await page.evaluate((name) => {
      const el = document.querySelector('[data-mech-motor="0"] input.input');
      if (!el) return false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, name);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }, MOTOR);
    if (!named) throw new Error('No name field for the first motor in the Devices step');
    await page.waitForFunction((name) => document.querySelector('[data-mech-motor="0"] input.input')?.value === name, { timeout: 3000 }, MOTOR);
    if (!(await click('[data-mech-step="tune"]'))) throw new Error('No "tune" step in the Mechanisms rail');
    await body('tune');
    const dir = path.join(HERE, '..', '..', 'tests', 'fixtures', 'characterize');
    const max = JSON.parse(fs.readFileSync(path.join(dir, 'flywheel-max-speed-dt20.json'), 'utf8'));
    const runs = [
      {
        card: 'runMode',
        test: 'CHECKS',
        columns: [],
        rows: [],
        params: { checks: ['runMode'] },
        values: {
          checks: [
            {
              id: 'runMode',
              result: 'warn',
              message: `Your code left ${MOTOR} (RUN_USING_ENCODER). Kinetic's gains need RUN_WITHOUT_ENCODER: set it in init, or the hub's own loop stacks with Kinetic's.`,
              modes: { [MOTOR]: 'RUN_USING_ENCODER' },
            },
          ],
        },
      },
      { card: 'ftMax', test: max.test, columns: max.columns, rows: max.rows, params: max.params, values: max.result?.values ?? {} },
    ];
    // the hook loads into the mechanism whose Measure automatically panel is mounted
    await page.waitForSelector('[data-mech-body="tune"] [data-mech-char]', { timeout: 3000 });
    const ok = await page.evaluate((r) => globalThis.__kineticCharacterize?.load(r) ?? false, runs);
    if (!ok) throw new Error('window.__kineticCharacterize is missing (the audit flag is not set) or no panel is mounted');
    if (!(await click('[data-mech-step="save"]'))) throw new Error('No "save" step in the Mechanisms rail');
    await body('save');
    await page.waitForSelector('[data-mech-body="save"] [data-mech-hub-guard]', { timeout: 3000 }).catch(() => {
      throw new Error('The hub guard card did not show on the Save step after a RUN_USING_ENCODER Run mode reading');
    });
    await page.waitForFunction(() => /Hub PIDF starting values/.test(document.querySelector('[data-mech-hub-guard]')?.textContent ?? ''), { timeout: 3000 }).catch(() => {
      throw new Error('The hub guard card has no hub PIDF values after the MAX SPEED sample run');
    });
    await shoot('Flywheel: Save, hub guard, hub PIDF values');
  });
  if (made) {
    const anyway = await step(combo, p, 'Flywheel: Save, hub guard, save the class anyway', async () => {
      if (!(await click('[data-mech-guard="kinetic"]'))) throw new Error('No "Save the class anyway" choice on the hub guard card');
      await page.waitForSelector('[data-mech-guard-confirm]', { timeout: 3000 });
      await shoot('Flywheel: Save, hub guard, save the class anyway');
    });
    if (anyway) {
      await step(combo, p, 'Flywheel: Save, hub guard, save the class anyway, confirmed', async () => {
        if (!(await click('[data-mech-guard-confirm]'))) throw new Error('No confirm box on the hub guard card');
        await page.waitForFunction(() => document.querySelector('[data-mech-guard-confirm]')?.checked === true, { timeout: 3000 });
        await shoot('Flywheel: Save, hub guard, save the class anyway, confirmed');
      });
    }
  }
  await step(combo, p, 'Flywheel: Save, hub guard, remove', async () => {
    await click('[data-mech-step="type"]');
    await body('type');
    if (!(await click('[data-mech-remove]'))) throw new Error('No "Remove setup" button in the Type step');
    await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Remove setup');
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('The Remove setup dialog has no "Remove setup" button');
    await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
  });
  await closeDialogs(page);
  const missed = ['hub PIDF values', 'save the class anyway', 'save the class anyway, confirmed'].filter((s) => !reached.includes(s));
  log(`${combo.label}: hub guard card visited: ${reached.join('; ') || 'none'}${missed.length ? `; MISSED: ${missed.join(', ')} (see the errors)` : ''}`);
}

/**
 * Path C library forms (plan item 10 S37, MECHANISM-TOOLS-SPEC 4.2.3, T34), connected idle combos: on the Save step of a
 * new lift, flywheel, and arm, the "Values only, in your library's form" card with SolversLib's PIDF controller (lift),
 * FTCLib's Motor velocity control with a typed max ticks/s (flywheel: setVeloCoefficients and setFeedforwardCoefficients),
 * and SolversLib's ArmFeedforward in radians with kCos (arm).  Synthetic values only (the new setups' gains and a typed
 * 2800 ticks/s); nothing is previewed or written to a project, and each mechanism is removed again, as visitMechanisms
 * does.  One log line per combo names the forms captured.
 */
async function visitPathCForms(page, combo, p) {
  if (combo.conn !== 'connected' || combo.run) return;
  const body = (id) => page.waitForSelector(`[data-mech-body="${id}"]`, { timeout: 5000 });
  const click = (sel) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el || el.disabled) return false;
      el.click();
      return true;
    }, sel);
  // React listens for change on a select and input on a text field; set the value through the native setter first
  const setValue = (sel, value) =>
    page.evaluate(
      ([s, v]) => {
        const el = document.querySelector(s);
        if (!el || el.disabled) return false;
        const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
        return true;
      },
      [sel, value],
    );
  const sampleHas = (text) =>
    page.waitForFunction((t) => document.querySelector('[data-mech-pathc] [data-pathc-sample]')?.textContent.includes(t), { timeout: 3000 }, text);
  const reached = [];
  const forms = [
    {
      type: 'lift',
      state: 'Path C: lift, SolversLib PIDF',
      pick: async () => {
        if (!(await setValue('[data-pathc-library]', 'solverslib'))) throw new Error('No library picker on the path C card');
        if (!(await setValue('[data-pathc-form]', 'pidf'))) throw new Error('No form picker on the path C card');
        await sampleHas('new PIDFController(');
      },
    },
    {
      type: 'flywheel',
      state: 'Path C: flywheel, FTCLib Motor feedforward',
      pick: async () => {
        if (!(await setValue('[data-pathc-library]', 'ftclib'))) throw new Error('No library picker on the path C card');
        if (!(await setValue('[data-pathc-form]', 'motorVelocity'))) throw new Error('No form picker on the path C card');
        await page.waitForSelector('[data-pathc-maxtps]', { timeout: 3000 });
        if (!(await setValue('[data-pathc-maxtps]', '2800'))) throw new Error('No max ticks/s field for the Motor form');
        await sampleHas('.setFeedforwardCoefficients(');
        await page.waitForFunction(() => document.querySelector('[data-mech-pathc]')?.textContent.includes('Using 2800 ticks/s'), { timeout: 3000 });
      },
    },
    {
      type: 'arm',
      state: 'Path C: arm, ArmFeedforward with kCos',
      pick: async () => {
        if (!(await setValue('[data-pathc-library]', 'solverslib'))) throw new Error('No library picker on the path C card');
        if (!(await setValue('[data-pathc-form]', 'armFF'))) throw new Error('No form picker on the path C card');
        await sampleHas('new ArmFeedforward(');
        await page.waitForFunction(() => document.querySelector('[data-pathc-args]')?.textContent.includes('kCos'), { timeout: 3000 });
      },
    },
  ];
  for (const f of forms) {
    const made = await step(combo, p, `Path C: ${f.type}, Save step`, async () => {
      if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
      await body('type');
      if (!(await click(`[data-mech-type="${f.type}"] input`))) throw new Error(`No ${f.type} type card in the Type step`);
      await settle(page, 150);
      if (!(await click('[data-mech-create]'))) throw new Error(`"Create ${f.type}" is missing or disabled`);
      await body('devices');
      if (!(await click('[data-mech-step="save"]'))) throw new Error('No "save" step in the Mechanisms rail');
      await body('save');
      await page.waitForSelector('[data-mech-body="save"] [data-mech-pathc]', { timeout: 3000 });
    });
    if (made) {
      await step(combo, p, f.state, async () => {
        await f.pick();
        await page.evaluate(() => document.querySelector('[data-mech-pathc]')?.scrollIntoView({ block: 'start' }));
        await settle(page, 300);
        await capture(page, combo, p, f.state, { shotAlways: true });
        reached.push(f.state.replace(/^Path C: /, ''));
      });
      await step(combo, p, `Path C: ${f.type}, remove`, async () => {
        await click('[data-mech-step="type"]');
        await body('type');
        if (!(await click('[data-mech-remove]'))) throw new Error('No "Remove setup" button in the Type step');
        await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
        const ok = await page.evaluate(() => {
          const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Remove setup');
          b?.click();
          return !!b;
        });
        if (!ok) throw new Error('The Remove setup dialog has no "Remove setup" button');
        await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
      });
    }
    await closeDialogs(page);
  }
  const missed = forms.map((f) => f.state.replace(/^Path C: /, '')).filter((s) => !reached.includes(s));
  log(`${combo.label}: Path C forms visited: ${reached.join('; ') || 'none'}${missed.length ? `; MISSED: ${missed.join(', ')} (see the errors)` : ''}`);
}

// ------------------------------------------------------------------------------------------------ Vision page
/**
 * The Vision page's tool visits (VISION-TOOLS-SPEC §4.6; item 7c plan S13, correction C9): each tool step appends one
 * entry { id, state, run(page, combo, p, kit) }, run by visitVision in the connected, idle combos after the Limelight
 * card, one audit step each (`state` names it).  `kit` holds the helpers a visit needs: { settle, captureHere,
 * closeDialogs, scrollToEl, goPage, sleep }.
 */
export const VISION_TOOL_VISITS = [];

// --- v2-acc: the tag map and accuracy test visits (item 7c plan S26 and the S3W11 v2-map carry) ---
VISION_TOOL_VISITS.push(
  { id: 'tagMap', state: 'Tool: Tag map', run: visitVisionTagMapTool },
  { id: 'accuracyTest', state: 'Tool: Accuracy test (made-up results)', run: visitVisionAccuracyTool },
);

/** Clicks the Vision page Tools card button named `label`; throws when the card or the button is missing. */
async function openVisionTool(page, label, kit) {
  const found = await page
    .waitForFunction((l) => [...document.querySelectorAll('main.page section[aria-label="Tools"] .vp-tool button')].some((b) => (b.textContent || '').trim() === l), { timeout: 8000 }, label)
    .then(() => true)
    .catch(() => false);
  if (!found) throw new Error(`The Vision page Tools card has no "${label}" button`);
  await kit.scrollToEl(page, 'main.page section[aria-label="Tools"]');
  await page.evaluate((l) => [...document.querySelectorAll('main.page section[aria-label="Tools"] .vp-tool button')].find((b) => (b.textContent || '').trim() === l)?.click(), label);
  await page.waitForFunction((l) => [...document.querySelectorAll('.modal[aria-modal="true"]')].some((m) => (m.querySelector('.modal-head h2')?.textContent || '').trim() === l), { timeout: 5000 }, label).catch(() => {
    throw new Error(`"${label}" on the Tools card did not open its dialog`);
  });
}

/** Closes the open dialog with its Done button (Escape when there is none) and waits for it to go. */
async function closeVisionTool(page) {
  const done = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.modal[aria-modal="true"] button')].find((x) => (x.textContent || '').trim() === 'Done');
    b?.click();
    return !!b;
  });
  if (!done) await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.modal[aria-modal="true"]'), { timeout: 3000 });
}

/** The tag map (V22; the S3W11 v2-map carry): opened from the Tools card, captured, and closed.  Nothing is saved. */
async function visitVisionTagMapTool(page, combo, p, kit) {
  await openVisionTool(page, 'Tag map', kit);
  await page.waitForFunction(() => !!document.querySelector('.modal[aria-modal="true"] canvas[role="img"]'), { timeout: 5000 }).catch(() => {
    throw new Error('The tag map did not draw its field');
  });
  await kit.settle(page, 400);
  const seen = await page.evaluate(() => document.querySelector('.modal[aria-modal="true"] canvas[role="img"]')?.getAttribute('aria-label')?.slice(0, 120) || '');
  log(`Vision: Tag map in ${combo.label}: ${seen}`);
  await kit.captureHere(page, combo, p, 'Tool: Tag map');
  await closeVisionTool(page);
}

/**
 * The accuracy test (V20): opened from the Tools card, then filled with made-up frames by accuracyAuditSeed.dev.ts
 * (window.__kineticAccuracyTestSeed, dev builds while the audit runs) so the results table and the suggestion are laid
 * out; captured and closed.  It never presses Ready, never exports a file, and never moves the simulated robot.
 */
async function visitVisionAccuracyTool(page, combo, p, kit) {
  const state = 'Tool: Accuracy test (made-up results)';
  await openVisionTool(page, 'Accuracy test', kit);
  const seeded = await page.evaluate(() => (typeof window.__kineticAccuracyTestSeed === 'function' ? window.__kineticAccuracyTestSeed() : null));
  if (!seeded) throw new Error('window.__kineticAccuracyTestSeed is missing (a production build?): the accuracy test results were not laid out');
  await page.waitForFunction(() => document.querySelectorAll('.modal[aria-modal="true"] [data-vp="accuracy-results"] tbody tr').length > 0, { timeout: 5000 }).catch(() => {
    throw new Error('The accuracy test did not show a results table from the made-up frames');
  });
  await kit.settle(page, 400);
  const seen = await page.evaluate(() => {
    const m = document.querySelector('.modal[aria-modal="true"]');
    return {
      rows: m.querySelectorAll('[data-vp="accuracy-results"] tbody tr').length,
      states: [...m.querySelectorAll('.vp-acc-state .badge')].map((b) => (b.textContent || '').trim()).join('; '),
      code: m.querySelector('.vp-acc-code code')?.textContent || 'no suggestion',
    };
  });
  log(`Vision: Accuracy test in ${combo.label}: ${seen.rows} result rows; ${seen.states}; ${seen.code}`);
  await kit.captureHere(page, combo, p, state);
  await closeVisionTool(page);
}
// --- end v2-acc ---

// --- v2-play: the frame library visit (item 7c plan S33) ---
VISION_TOOL_VISITS.push({ id: 'frameLibrary', state: 'Tool: Frame library (made-up frames)', run: visitVisionFrameLibraryTool });

/**
 * The frame library (S33): opened from the Tools card, then filled with made-up frames of every source by
 * FrameLibrary.tsx's seed (window.__kineticFrameLibrarySeed, dev builds while the audit runs) so the index, the picture,
 * and the telemetry are laid out; captured and closed.  It never takes a camera picture or a Limelight snapshot, never
 * reads a recording, and never exports a file.
 */
async function visitVisionFrameLibraryTool(page, combo, p, kit) {
  const state = 'Tool: Frame library (made-up frames)';
  await openVisionTool(page, 'Frame library', kit);
  const seeded = await page.evaluate(() => (typeof window.__kineticFrameLibrarySeed === 'function' ? window.__kineticFrameLibrarySeed() : null));
  if (!seeded) throw new Error('window.__kineticFrameLibrarySeed is missing (a production build?): the frame library was not laid out');
  await page
    .waitForFunction(
      () =>
        document.querySelectorAll('.modal[aria-modal="true"] [data-vp="frame-index"] .vp-fl-item').length >= 6 &&
        !!document.querySelector('.modal[aria-modal="true"] [data-vp="frame-detail"] .vp-fl-picture img'),
      { timeout: 5000 },
    )
    .catch(() => {
      throw new Error('The frame library did not list the made-up frames with a picture');
    });
  await kit.settle(page, 400);
  const seen = await page.evaluate(() => {
    const m = document.querySelector('.modal[aria-modal="true"]');
    return {
      items: m.querySelectorAll('[data-vp="frame-index"] .vp-fl-item').length,
      kinds: [...new Set([...m.querySelectorAll('.vp-fl-item-kind')].map((k) => (k.textContent || '').trim()))].join(', '),
      values: m.querySelectorAll('[data-vp="frame-detail"] .vp-fl-values .vp-fl-value').length,
    };
  });
  log(`Vision: Frame library in ${combo.label}: ${seen.items} frames (${seen.kinds}); ${seen.values} telemetry values shown`);
  await kit.captureHere(page, combo, p, state);
  await closeVisionTool(page);
}
// --- end v2-play ---

// --- v2-color: the color tuner visit (item 7c plan S30) ---
VISION_TOOL_VISITS.push({ id: 'colorTuner', state: 'Tool: Color tuner (made-up frame, red in two ranges)', run: visitVisionColorTunerTool });

/**
 * The color tuner (S30, V23): opened from the Tools card, then filled by ColorTuner.tsx's seed
 * (window.__kineticColorTunerSeed, dev builds while the audit runs) with a made-up picture, made-up tunables, and picks
 * on its red piece, so the picture with its region, the mask preview, and red's two ranges are laid out; captured.  Then
 * Send to robot (the seeded dialog writes its made-up tunables only, and the visit presses it only while the dialog
 * says so) and the YCrCb color space (one range), captured again, and closed.  Nothing is sent to a robot.
 */
async function visitVisionColorTunerTool(page, combo, p, kit) {
  const state = 'Tool: Color tuner (made-up frame, red in two ranges)';
  await openVisionTool(page, 'Color tuner', kit);
  const seeded = await page.evaluate(() => (typeof window.__kineticColorTunerSeed === 'function' ? window.__kineticColorTunerSeed() : null));
  if (!seeded) throw new Error('window.__kineticColorTunerSeed is missing (a production build?): the color tuner was not laid out');
  const M = '.modal[aria-modal="true"] [data-vp="color-tuner"]';
  await page
    .waitForFunction(
      (m) =>
        !!document.querySelector(`${m} canvas[role="application"]`) &&
        !!document.querySelector(`${m} canvas[role="img"]`) &&
        document.querySelectorAll(`${m} [data-vp="color-range"]`).length === 2 &&
        /Made-up picture and tunables/.test(document.querySelector(m)?.textContent || ''),
      { timeout: 5000 },
      M,
    )
    .catch(() => {
      throw new Error('The color tuner did not show the made-up picture, its mask, and two red ranges');
    });
  await kit.settle(page, 400);
  const seen = () =>
    page.evaluate((m) => {
      const el = document.querySelector(m);
      const text = (s) => (el.querySelector(s)?.textContent || '').replace(/\s+/g, ' ').trim();
      return { ranges: el.querySelectorAll('[data-vp="color-range"]').length, picks: text('[data-vp="color-picks"]'), pass: text('[data-vp="color-pass"]'), roi: text('[data-vp="color-roi"]'), approx: text('[data-vp="color-approx"]') };
    }, M);
  const a = await seen();
  log(`Vision: Color tuner in ${combo.label}: ${a.ranges} ranges; ${a.picks}; ${a.pass} region ${a.roi}; "${a.approx}"`);
  await kit.captureHere(page, combo, p, state);
  // Send to robot, only while the dialog shows its made-up tunables (the seeded dialog never calls the robot)
  const sent = await page.evaluate((m) => {
    const el = document.querySelector(m);
    if (!/Made-up picture and tunables/.test(el?.textContent || '')) return false;
    const b = [...document.querySelectorAll('.modal[aria-modal="true"] button')].find((x) => (x.textContent || '').trim() === 'Send to robot' && !x.disabled);
    b?.click();
    return !!b;
  }, M);
  if (!sent) throw new Error('The seeded color tuner has no enabled Send to robot button');
  await page.evaluate((m) => [...document.querySelectorAll(`${m} [role="radio"]`)].find((b) => (b.textContent || '').trim() === 'YCrCb')?.click(), M);
  await page
    .waitForFunction((m) => document.querySelectorAll(`${m} [data-vp="color-range"]`).length === 1 && /Sent /.test(document.querySelector(m)?.textContent || ''), { timeout: 5000 }, M)
    .catch(() => {
      throw new Error('The color tuner did not switch to YCrCb with one range, or did not say what it sent');
    });
  await kit.settle(page, 400);
  const b = await seen();
  log(`Vision: Color tuner (YCrCb) in ${combo.label}: ${b.ranges} range; ${b.pass}`);
  await kit.captureHere(page, combo, p, 'Tool: Color tuner (YCrCb, made-up frame, sent)');
  await closeVisionTool(page);
}
// --- end v2-color ---

// --- v3-runs: the frame runs visit (item 11 plan S32) ---
VISION_TOOL_VISITS.push({ id: 'frameRuns', state: 'Tool: Frame runs (made-up frames)', run: visitVisionFrameRunsTool });

/**
 * Frame runs (S32, V27): opened from the Tools card, then filled by FrameRuns.tsx's seed (window.__kineticFrameRunsSeed,
 * dev builds while the audit runs) with three made-up frames, made-up tunables, and settings, so the frame with its
 * outlined blobs, the mask, the blob table (with an "n/a" aspect for a line one pixel high), the frame list, and the
 * settings are laid out; captured and closed.  It never reads a robot or a recording and never exports.
 */
async function visitVisionFrameRunsTool(page, combo, p, kit) {
  const state = 'Tool: Frame runs (made-up frames)';
  await openVisionTool(page, 'Frame runs', kit);
  const seeded = await page.evaluate(() => (typeof window.__kineticFrameRunsSeed === 'function' ? window.__kineticFrameRunsSeed() : null));
  if (!seeded) throw new Error('window.__kineticFrameRunsSeed is missing (a production build?): frame runs were not laid out');
  const M = '.modal[aria-modal="true"] [data-vp="frame-runs"]';
  await page
    .waitForFunction(
      (m) =>
        document.querySelectorAll(`${m} [data-vp="frame-run-list"] .vp-fl-item`).length === 3 &&
        document.querySelectorAll(`${m} [data-vp="blob-table"] tbody tr`).length > 0 &&
        document.querySelectorAll(`${m} canvas[role="img"]`).length === 2 &&
        !!document.querySelector(`${m} [data-vp="frame-run-progress"][data-done="true"]`),
      { timeout: 8000 },
      M,
    )
    .catch(() => {
      throw new Error('Frame runs did not show the made-up frames, their blob table, and both pictures');
    });
  await kit.settle(page, 400);
  const seen = await page.evaluate((m) => {
    const el = document.querySelector(m);
    const text = (s) => (el.querySelector(s)?.textContent || '').replace(/\s+/g, ' ').trim();
    return {
      rows: el.querySelectorAll('[data-vp="blob-table"] tbody tr').length,
      na: [...el.querySelectorAll('[data-vp="blob-table"] tbody td')].some((td) => (td.textContent || '').trim() === 'n/a'),
      count: text('[data-vp="frame-run-count"]'),
      pass: text('[data-vp="frame-run-pass"]'),
      tunables: text('[data-vp="frame-run-tunables"]'),
    };
  }, M);
  if (!seen.na) throw new Error('Frame runs did not show "n/a" for the aspect of the line one pixel high');
  log(`Vision: Frame runs in ${combo.label}: ${seen.rows} blob rows (${seen.count}); ${seen.pass} ${seen.tunables}`);
  await kit.captureHere(page, combo, p, state);
  await closeVisionTool(page);
}
// --- end v3-runs ---

// --- v3-cal: the calibration check visit (item 11 plan S34) ---
VISION_TOOL_VISITS.push({ id: 'calibrationCheck', state: 'Tool: Calibration check (made-up file)', run: visitVisionCalibrationCheckTool });

/**
 * Calibration check (S34, V28): opened from the Tools card, then filled by CalibrationCheck.tsx's seed
 * (window.__kineticCalibrationCheckSeed, dev builds while the audit runs) with a made-up SDK file of two entries, a typed
 * reprojection error, and a datasheet field of view, so the file text, the entry picker, the six checks (warnings among
 * them, each with its words), the values, and the SDK entry are laid out; captured and closed.  It never opens or saves
 * a file and never reads a robot.
 */
async function visitVisionCalibrationCheckTool(page, combo, p, kit) {
  const state = 'Tool: Calibration check (made-up file)';
  await openVisionTool(page, 'Calibration check', kit);
  const seeded = await page.evaluate(() => (typeof window.__kineticCalibrationCheckSeed === 'function' ? window.__kineticCalibrationCheckSeed() : null));
  if (!seeded) throw new Error('window.__kineticCalibrationCheckSeed is missing (a production build?): the calibration check was not laid out');
  const M = '.modal[aria-modal="true"] [data-vp="calibration-check"]';
  await page
    .waitForFunction(
      (m) =>
        document.querySelectorAll(`${m} [data-vp="calibration-checks"] .vp-cc-check`).length === 6 &&
        !!document.querySelector(`${m} [data-vp="calibration-entry"]`),
      { timeout: 8000 },
      M,
    )
    .catch(() => {
      throw new Error('The calibration check did not show the made-up file’s six checks and its SDK entry');
    });
  await kit.settle(page, 300);
  const seen = await page.evaluate((m) => {
    const el = document.querySelector(m);
    return {
      worst: el.querySelector('[data-vp="calibration-checks"]')?.getAttribute('data-worst') || '',
      warns: el.querySelectorAll('.vp-cc-check[data-status="warn"]').length,
      words: [...el.querySelectorAll('.vp-cc-check .badge')].every((b) => (b.textContent || '').trim().length > 0),
      entries: el.querySelectorAll('select option').length,
      verdict: (el.querySelector('[data-vp="calibration-verdict"]')?.textContent || '').trim(),
    };
  }, M);
  if (seen.worst !== 'warn' || !seen.warns) throw new Error(`The made-up calibration should warn, but its worst check is "${seen.worst}"`);
  if (!seen.words) throw new Error('A calibration check status has no words (color alone)');
  if (seen.entries !== 2) throw new Error(`The entry picker should list the made-up file’s 2 entries, not ${seen.entries}`);
  log(`Vision: Calibration check in ${combo.label}: ${seen.warns} warnings; ${seen.verdict}`);
  await kit.captureHere(page, combo, p, state);
  await closeVisionTool(page);
}
// --- end v3-cal ---

/**
 * Vision page (item 7c plan S13).  In the connected, idle combos: the Limelight card with the fake Limelight's status,
 * pipelines, and results (the default simulator runs FakeLimelightApi behind Kinetic's /limelight/api proxy), then the
 * Switch dialog opened and cancelled (never confirmed: every combo shares one simulator), then each VISION_TOOL_VISITS
 * entry.  In the competition combos (called after Settings, because they do not list the page): the card's "proxy is
 * off" line.
 */
async function visitVision(page, combo, p) {
  const CARD = 'section[aria-label="Limelight"]';
  if (combo.conn === 'competition') {
    const vision = readPages().find((x) => x.id === 'vision');
    if (!vision) return;
    const state = 'Competition mode: Limelight proxy is off';
    await step(combo, vision, state, async () => {
      await closeDialogs(page);
      await goPage(page, vision);
      await page
        .waitForFunction((s) => /proxy is off/i.test(document.querySelector(`${s} [data-ll="off"]`)?.textContent || ''), { timeout: 8000 }, CARD)
        .catch(() => {
          throw new Error('The Limelight card does not say that its proxy is off in competition mode');
        });
      await settle(page, 300);
      await captureHere(page, combo, vision, state);
    });
    return;
  }
  if (combo.conn !== 'connected' || combo.run) return;
  const cardState = 'Limelight: status, pipelines, and results';
  const shown = await step(combo, p, cardState, async () => {
    await closeDialogs(page);
    const ok = await page
      .waitForFunction(
        (s) =>
          !!document.querySelector(`${s} [data-ll="status"]`) &&
          document.querySelectorAll(`${s} .vp-pipe`).length > 0 &&
          !!document.querySelector(`${s} [data-ll="results"] .sp-stats`),
        { timeout: 12000 },
        CARD,
      )
      .then(() => true)
      .catch(() => false);
    if (!ok) {
      const why = await page.evaluate((s) => (document.querySelector(s)?.textContent || 'no Limelight card on the page').replace(/\s+/g, ' ').trim().slice(0, 240), CARD);
      throw new Error(`The Limelight card did not show the fake Limelight's status, pipelines, and results: ${why}`);
    }
    await scrollToEl(page, CARD);
    await settle(page, 300);
    const seen = await page.evaluate((s) => {
      const card = document.querySelector(s);
      const stats = [...card.querySelectorAll('[data-ll="status"] .sp-stat')].map((x) => `${x.querySelector('.k')?.textContent}=${x.querySelector('.v')?.textContent}`);
      return { stats, pipelines: card.querySelectorAll('.vp-pipe').length, tagRows: card.querySelectorAll('.vp-table tbody tr').length };
    }, CARD);
    log(`Vision: Limelight card in ${combo.label}: ${seen.stats.join(', ')}; ${seen.pipelines} pipelines; ${seen.tagRows} tag rows`);
    await captureHere(page, combo, p, cardState);
  });
  if (shown) {
    const dialogState = 'Limelight: Switch dialog (cancelled)';
    await step(combo, p, dialogState, async () => {
      const opened = await page.evaluate((s) => {
        const b = [...document.querySelectorAll(`${s} .vp-pipe button`)].find((x) => !x.disabled);
        b?.click();
        return !!b;
      }, CARD);
      if (!opened) throw new Error('No pipeline on the Limelight card has a Switch button');
      await page.waitForFunction(() => /Robot code may switch it back/.test(document.querySelector('.modal[aria-modal="true"]')?.textContent || ''), { timeout: 5000 });
      await settle(page, 250);
      await captureHere(page, combo, p, dialogState);
      // Cancel, never Switch
      const cancelled = await page.evaluate(() => {
        const b = [...document.querySelectorAll('.modal[aria-modal="true"] button')].find((x) => (x.textContent || '').trim() === 'Cancel');
        b?.click();
        return !!b;
      });
      if (!cancelled) await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.modal[aria-modal="true"]'), { timeout: 3000 });
    });
  }
  const kit = { settle, captureHere, closeDialogs, scrollToEl, goPage, sleep };
  for (const t of VISION_TOOL_VISITS) {
    await step(combo, p, t.state, async () => {
      await closeDialogs(page);
      await t.run(page, combo, p, kit);
    });
  }
  await closeDialogs(page);
}

// ------------------------------------------------------------------------------------------------ Vision page cards
/**
 * The Vision page's cards after the Limelight card (item 7c plan S17), in the connected, idle combos: each .vp-cell card
 * (MegaTag, Cameras, Detections, Health, and any later card) scrolled to the top and captured, so the cards and what they
 * show are audited at every size; then the Link and power card's "Open vision health" on the Hardware page, which must
 * open the Vision page with the Health card focused.  The Detections card shows only while the robot publishes det/
 * arrays (the simulator with --sim-camera); without it the run notes say so.
 */
async function visitVisionCards(page, combo, p) {
  if (combo.conn !== 'connected' || combo.run) return;
  const cells = await page
    .waitForFunction(() => !!document.querySelector('main.page .vp-cell section[aria-label="Cameras"]'), { timeout: 10000 })
    .then(() => page.evaluate(() => [...document.querySelectorAll('main.page .vp-cell')].map((c) => c.querySelector('section.panel')?.getAttribute('aria-label') || '')))
    .catch(() => null);
  if (!cells) {
    errors.push({ combo: combo.label, where: `${p.label} › Vision cards`, message: 'The Cameras card did not show on the Vision page of a connected robot' });
    return;
  }
  if (!cells.includes('Detections')) runNotes.add('The Vision page Detections card was not audited: the robot published no det/ arrays (the simulator needs --sim-camera and a tag in view; with --tag-layout the idle robot sees none).');
  for (let i = 0; i < cells.length; i++) {
    const title = cells[i];
    if (!title || title === 'Limelight') continue; // visitVision captures the Limelight card
    const state = `Card: ${title}`;
    await step(combo, p, state, async () => {
      await closeDialogs(page);
      const found = await page.evaluate((k) => {
        const el = document.querySelectorAll('main.page .vp-cell')[k];
        el?.scrollIntoView({ block: 'start' });
        return !!el;
      }, i);
      if (!found) throw new Error(`The Vision page card ${title} is gone`);
      await settle(page, 400);
      const seen = await page.evaluate((k) => {
        const el = document.querySelectorAll('main.page .vp-cell')[k];
        const stats = [...el.querySelectorAll('.sp-stat')].slice(0, 6).map((x) => `${x.querySelector('.k')?.textContent}=${x.querySelector('.v')?.textContent}`);
        return { stats, rows: el.querySelectorAll('tbody tr').length, items: el.querySelectorAll('li').length, state: el.querySelector('[data-vp="det-state"]')?.textContent || '' };
      }, i);
      log(`Vision: ${title} card in ${combo.label}: ${seen.stats.join(', ') || 'no stats'}; ${seen.rows} table rows; ${seen.items} list items${seen.state ? `; ${seen.state}` : ''}`);
      await captureHere(page, combo, p, state);
    });
  }
  const hardware = readPages().find((x) => x.id === 'hardware');
  if (!hardware) return;
  const state = 'Health card: opened from Link and power';
  await step(combo, p, state, async () => {
    await closeDialogs(page);
    await goPage(page, hardware);
    const clicked = await page
      .waitForFunction(() => [...document.querySelectorAll('main.page button')].some((b) => (b.textContent || '').trim() === 'Open vision health'), { timeout: 8000 })
      .then(() => page.evaluate(() => [...document.querySelectorAll('main.page button')].find((b) => (b.textContent || '').trim() === 'Open vision health')?.click()))
      .then(() => true)
      .catch(() => false);
    if (!clicked) {
      runNotes.add('The "Open vision health" step was skipped where the Link and power card showed no Vision link row (no camera publishes fps, latency, or capture age).');
      await goPage(page, p);
      return;
    }
    await page.waitForFunction((label) => document.querySelector('main.page')?.getAttribute('aria-label') === label, { timeout: 8000 }, p.label);
    await page.waitForFunction(() => document.activeElement?.id === 'vision-health', { timeout: 5000 }).catch(() => {
      throw new Error('"Open vision health" opened the Vision page but did not focus its Health card');
    });
    await settle(page, 400);
    await captureHere(page, combo, p, state);
  });
  await closeDialogs(page);
}

// ------------------------------------------------------------------------------------------------ Camera overlays
/**
 * The Camera widget's overlays (item 7c plan S16; the audit moved to S17), in the deep combos, on the Dashboard (the
 * first Camera card on any tab) and on Shooter & Vision (its camera panel): the camera settings with the overlay rows,
 * then the tag outline, color box, crosshair, and region of interest toggles all on (the settings, then the camera),
 * then each toggle back as it was.  On the Dashboard the settings dialog saves a draft, so it is saved both times; on
 * Shooter & Vision the settings apply at once, and "kinetic.shooter.camera" is seeded with {"showRoi": true} (merged
 * into the saved value) before the page loads, so the region of interest shows from the start; the saved value is put
 * back afterwards.  The "No new detections" chip and a color-box source need forced states the simulator cannot give
 * (listed in the lane report; no data is faked here).
 */
async function visitCameraOverlays(page, combo, p) {
  const TOGGLES = ['Tag outlines', 'Color boxes', 'Crosshair', 'Region of interest'];
  const MODAL = '[aria-modal="true"]';
  /** The four toggles' states in the open dialog (null when a toggle is missing). */
  const readToggles = () =>
    page.evaluate(
      (m, names) => {
        const labels = [...document.querySelectorAll(`${m} label.checkbox`)];
        return names.map((n) => {
          const l = labels.find((x) => (x.textContent || '').trim() === n);
          const box = l?.querySelector('input[type="checkbox"]');
          return box ? box.checked : null;
        });
      },
      MODAL,
      TOGGLES,
    );
  /** Sets the toggles in the open dialog to `want` (true/false per toggle; null leaves it). */
  const setToggles = async (want) => {
    for (let i = 0; i < TOGGLES.length; i++) {
      if (want[i] == null) continue;
      await page.evaluate(
        (m, n, v) => {
          const l = [...document.querySelectorAll(`${m} label.checkbox`)].find((x) => (x.textContent || '').trim() === n);
          const box = l?.querySelector('input[type="checkbox"]');
          if (box && box.checked !== v) box.click();
        },
        MODAL,
        TOGGLES[i],
        want[i],
      );
      await sleep(80);
    }
  };
  const clickModalButton = (text) =>
    page.evaluate(
      (m, t) => {
        const b = [...document.querySelectorAll(`${m} button`)].find((x) => (x.textContent || '').trim() === t);
        b?.click();
        return !!b;
      },
      MODAL,
      text,
    );
  const waitModal = () => page.waitForFunction((m) => [...document.querySelectorAll(`${m} label.checkbox`)].some((x) => (x.textContent || '').trim() === 'Crosshair'), { timeout: 5000 }, MODAL);
  const waitClosed = () => page.waitForFunction((m) => !document.querySelector(m), { timeout: 3000 }, MODAL).catch(() => {});

  if (p.id === 'dashboard') {
    // The first Camera card on any dashboard tab (an earlier visit may have left another tab open).
    const findCamera = () =>
      page.evaluate(() => {
        const btn = [...document.querySelectorAll('main.page .wf .wf-btn-settings')].find(
          (b) => b.getBoundingClientRect().width > 0 && !!b.closest('.wf')?.querySelector('.sp-cam-frame'),
        );
        return btn?.closest('[data-widget-id]')?.getAttribute('data-widget-id') || null;
      });
    let id = null;
    const ok = await step(combo, p, 'Camera card: find it', async () => {
      await closeDialogs(page);
      id = await findCamera();
      const tabs = await page.evaluate(() => [...document.querySelectorAll('main.page [role="tab"]')].map((t) => (t.textContent || '').replace(/\s+/g, ' ').trim()));
      for (let i = 0; !id && i < tabs.length; i++) {
        await page.evaluate((k) => document.querySelectorAll('main.page [role="tab"]')[k]?.click(), i);
        await settle(page, 300);
        id = await findCamera();
      }
      if (!id) throw new Error('No dashboard tab has a Camera card');
    });
    if (!ok || !id) return;
    const card = `[data-widget-id="${id}"]`;
    const openSettings = async () => {
      await page.evaluate((c) => document.querySelector(`${c} .wf-btn-settings`)?.click(), card);
      await waitModal();
    };
    let before = null;
    const shown = await step(combo, p, 'Camera settings: every overlay on', async () => {
      await openSettings();
      before = await readToggles();
      if (before.some((v) => v == null)) throw new Error(`The Camera settings lack an overlay toggle: ${TOGGLES.filter((_, i) => before[i] == null).join(', ')}`);
      await setToggles(TOGGLES.map(() => true));
      await settle(page, 300);
      await captureHere(page, combo, p, 'Camera settings: every overlay on');
      if (!(await clickModalButton('Save'))) throw new Error('The widget settings dialog has no Save button');
      await waitClosed();
    });
    if (shown) {
      await step(combo, p, 'Camera: every overlay on', async () => {
        await scrollToEl(page, card);
        await settle(page, 600);
        await captureHere(page, combo, p, 'Camera: every overlay on');
      });
    }
    if (before) {
      await step(combo, p, 'Camera settings: overlays put back', async () => {
        await closeDialogs(page);
        await openSettings();
        await setToggles(before);
        if (!(await clickModalButton('Save'))) await page.keyboard.press('Escape');
        await waitClosed();
      });
    }
    await closeDialogs(page);
    return;
  }

  // Shooter & Vision
  const KEY = 'kinetic.shooter.camera';
  const OPEN = 'main.page button[aria-label="Camera settings"]';
  const saved = await page.evaluate((k) => localStorage.getItem(k), KEY).catch(() => null);
  let seededOk = false;
  try {
    seededOk = await step(combo, p, 'Camera: region of interest (seeded)', async () => {
      await closeDialogs(page);
      await page.evaluate((k) => {
        let v = {};
        try {
          v = JSON.parse(localStorage.getItem(k) || '{}') || {};
        } catch {
          v = {};
        }
        localStorage.setItem(k, JSON.stringify({ ...v, showRoi: true }));
      }, KEY);
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('nav.nav .nav-item', { timeout: 20000 });
      await page.evaluate(CHECKS);
      await ensureConnection(page, combo);
      await goPage(page, p);
      await page.waitForSelector(OPEN, { timeout: 10000 }).catch(() => {
        throw new Error('The Shooter & Vision page shows no camera panel (no "Camera settings" button)');
      });
      await page.evaluate(() => document.querySelector('main.page .sp-ll-cam')?.scrollIntoView({ block: 'start' }));
      await settle(page, 600);
      await captureHere(page, combo, p, 'Camera: region of interest (seeded)');
    });
    if (!seededOk) return;
    let before = null;
    await step(combo, p, 'Camera settings: every overlay on', async () => {
      await page.click(OPEN);
      await waitModal();
      before = await readToggles();
      if (before.some((v) => v == null)) throw new Error(`The Camera settings lack an overlay toggle: ${TOGGLES.filter((_, i) => before[i] == null).join(', ')}`);
      await setToggles(TOGGLES.map(() => true));
      await settle(page, 300);
      await captureHere(page, combo, p, 'Camera settings: every overlay on');
      await closeDialogs(page);
      await waitClosed();
      await page.evaluate(() => document.querySelector('main.page .sp-ll-cam')?.scrollIntoView({ block: 'start' }));
      await settle(page, 600);
      await captureHere(page, combo, p, 'Camera: every overlay on');
    });
    if (before) {
      // The region of interest goes back to what was saved before the seed (default off).
      let roi = false;
      try {
        roi = JSON.parse(saved || '{}')?.showRoi === true;
      } catch {
        roi = false;
      }
      await step(combo, p, 'Camera settings: overlays put back', async () => {
        await closeDialogs(page);
        await page.click(OPEN);
        await waitModal();
        await setToggles([before[0], before[1], before[2], roi]);
        await closeDialogs(page);
        await waitClosed();
      });
    }
  } finally {
    await page
      .evaluate(
        (k, v) => {
          if (v == null) localStorage.removeItem(k);
          else localStorage.setItem(k, v);
        },
        KEY,
        saved,
      )
      .catch(() => {});
    await closeDialogs(page);
  }
}

// --- dg-chips ---
/**
 * Test Day suggestion chips (DIAGNOSTICS-SPEC §4.8; item 11 S15, dg-chips): opens a made-up "Pre-match self-check"
 * checklist whose steps carry indented kinetic-check comments (as an unsaved starter, the way the browser opens one),
 * lays the chips out through the dev-only seed (src/pages/testday/useCheckInput.ts, window.__kineticTestDaySeed) in
 * their pass and unknown states, then their warning state, then clicks "Accept all suggestions" and captures its toast
 * and the accepted steps.  The checklist, its session, and the seed are removed afterward, so Test Day is back on its
 * welcome card.  Generic names and made-up values only.
 */
const TD_UNSAVED = 'kinetic.testday.unsaved';
const TD_UNSAVED_NAME = 'kinetic.testday.unsavedName';
const TD_AUDIT_TITLE = 'Pre-match self-check (audit)';
const TD_AUDIT_MD = [
  `# ${TD_AUDIT_TITLE}`,
  '',
  '## 1. Power and versions',
  '',
  '- [ ] **1.1** The battery reads at least 12.6 V at rest',
  '  <!-- kinetic-check: battery-rest -->',
  '- [ ] **1.2** The SDK and RC app versions are current, and the active configuration is the competition one',
  '  <!-- kinetic-check: versions -->',
  '  <!-- kinetic-check: config-name -->',
  '- [ ] **1.3** The Robot Controller name is the team number followed by -RC',
  '  <!-- kinetic-check: rc-name -->',
  '',
  '## 2. Hubs',
  '',
  '- [ ] **2.1** The hubs report no warnings',
  '  <!-- kinetic-check: hub-warnings -->',
  '- [ ] **2.2** Every hub responds',
  '  <!-- kinetic-check: hubs-responding -->',
  '- [ ] **2.3** A step whose check id has a typo',
  '  <!-- kinetic-check: battery-rset -->',
  '- [ ] **2.4** The grounding strap is fitted (no check: look at the robot)',
  '',
].join('\n');
const TD_SEED_BASE = {
  connected: true,
  opModeRunning: false,
  robot: { name: 'Practice Robot', sdk: '10.1', rcApp: '10.1' },
  team: null,
  minVersions: null,
  minVersionsSource: null,
  configName: 'CompetitionBot',
  faults: [],
};

async function visitTestDaySuggestions(page, combo, p) {
  const seeded = await page.evaluate(() => typeof window.__kineticTestDaySeed === 'function');
  if (!seeded) {
    errors.push({ combo: combo.label, where: `${p.label} › suggestions seed`, message: 'window.__kineticTestDaySeed is missing (a production build?): the suggestion chips were not laid out' });
    return;
  }
  const other = readPages().find((x) => x.id === 'dashboard' && x.id !== p.id);
  const reopen = async () => {
    if (other) await goPage(page, other);
    await goPage(page, p);
  };
  const seed = (o) => page.evaluate((x) => window.__kineticTestDaySeed(x), o);
  try {
    await step(combo, p, 'Suggestions: pass and unknown', async () => {
      await closeDialogs(page);
      await page.evaluate(
        (k, n, title, md) => {
          localStorage.removeItem(`kinetic.testday.session.${title}`);
          sessionStorage.setItem(k, md);
          sessionStorage.removeItem(n);
        },
        TD_UNSAVED,
        TD_UNSAVED_NAME,
        TD_AUDIT_TITLE,
        TD_AUDIT_MD,
      );
      await seed({ ...TD_SEED_BASE, batteryV: 12.71, hubWarnings: [] });
      await reopen();
      await page.waitForSelector('.td-suggest.v-pass', { timeout: 5000 });
      if (!(await page.$('.td-suggest.v-unknown'))) throw new Error('No unknown chip (the rc-name step without a team number)');
      if (!(await page.$('.td-accept-all'))) throw new Error('No "Accept all suggestions" button');
      await dismissToasts(page);
      await settle(page, 350);
      await capture(page, combo, p, 'Suggestions: pass and unknown', { shotAlways: true });
    });
    await step(combo, p, 'Suggestions: warning', async () => {
      await seed({ ...TD_SEED_BASE, batteryV: 12.31, hubWarnings: ['Expansion Hub 2 saw low battery voltage'] });
      await page.waitForSelector('.td-suggest.v-warn', { timeout: 4000 });
      await settle(page, 300);
      await capture(page, combo, p, 'Suggestions: warning', { shotAlways: true });
    });
    await step(combo, p, 'Accept all suggestions: toast', async () => {
      await page.click('.td-accept-all');
      await page.waitForSelector('[class*="toast"]', { timeout: 3000 });
      await page.waitForFunction(() => !document.querySelector('.td-accept-all'), { timeout: 3000 });
      await settle(page, 300);
      await capture(page, combo, p, 'Accept all suggestions: toast', { shotAlways: true });
      if (await dismissToasts(page)) await settle(page, 250);
      await page.evaluate(() => document.querySelector('.testday-list')?.scrollIntoView({ block: 'start' }));
      await settle(page, 250);
      await capture(page, combo, p, 'Accept all suggestions: accepted steps');
    });
  } finally {
    await seed('reset').catch(() => {});
    await page
      .evaluate(
        (k, n, title) => {
          sessionStorage.removeItem(k);
          sessionStorage.removeItem(n);
          localStorage.removeItem(`kinetic.testday.session.${title}`);
        },
        TD_UNSAVED,
        TD_UNSAVED_NAME,
        TD_AUDIT_TITLE,
      )
      .catch(() => {});
    await dismissToasts(page);
    await reopen().catch(() => {});
  }
}
// --- end dg-chips ---

// --- dg-check ---
/**
 * Hardware page, Robot check card (DIAGNOSTICS-SPEC §4.11; item 11 S20, dg-check), in the deep combos after the quick
 * wins: (1) the card idle (the tester off); then, connected and idle, on the simulator under the OpMode lock (it starts
 * the Device Tester): (2) the card reading the simulator's IMU, touch sensor, and distance sensor (SimTesterSensors.java,
 * synthetic names), (3) the switch test running, then passed after Sim/Sensor/touch on and off, (4) the distance test
 * passed after Sim/Sensor/distance mm went from 300 to 80, (5) the IMU sign test running, then finished with Done (the
 * robot was not turned: "Try again"), (6) the drift test running, then its information, (7) the report with Save to Test
 * Day (into a made-up unsaved checklist with a robot-check step) and its toast; then, after the tester stops, (8) Test
 * Day shows that step's chip from the report.  The simulator's inputs go back to off and 300 mm, and the checklist, its
 * session, and the results are removed.  Generic names only.
 */
const RC_CARD = 'section[aria-label="Robot check"]';
const RC_TOUCH = 'Sim/Sensor/touch';
const RC_DISTANCE = 'Sim/Sensor/distance mm';
const RC_TD_UNSAVED = 'kinetic.testday.unsaved';
const RC_TD_TITLE = 'Robot check (audit)';
const RC_TD_MD = [`# ${RC_TD_TITLE}`, '', '## 1. Sensors', '', '- [ ] **1.1** The Robot check on the Hardware page passed this session', '  <!-- kinetic-check: robot-check -->', ''].join('\n');

async function visitRobotCheck(page, combo, p) {
  await step(combo, p, 'Robot check: idle', async () => {
    await closeDialogs(page);
    if (!(await scrollToEl(page, RC_CARD))) throw new Error('The Robot check card is not on the Hardware page');
    await settle(page, 300);
    await captureHere(page, combo, p, 'Robot check: idle');
  });
  if (combo.conn !== 'connected' || combo.run) return;
  /** Clicks the button of one test whose screen-reader name starts with `start` ("Start", "Done"); false when it cannot. */
  const press = (test, start) =>
    page.evaluate(
      (card, t, l) => {
        const b = [...document.querySelectorAll(`${card} [data-rc-test="${t}"] button`)].find((x) => (x.getAttribute('aria-label') || '').startsWith(l));
        if (!b || b.disabled) return false;
        b.scrollIntoView({ block: 'center' });
        b.click();
        return true;
      },
      RC_CARD,
      test,
      start,
    );
  const result = (test, badge, timeout) => page.waitForSelector(`${RC_CARD} [data-rc-result="${test}"] .badge${badge}`, { timeout });
  const showTest = async (test) => {
    await page.evaluate((card, t) => document.querySelector(`${card} [data-rc-test="${t}"]`)?.scrollIntoView({ block: 'center' }), RC_CARD, test);
    await settle(page, 300);
  };
  let reported = false;
  await withOpModeLock(async () => {
    const st = await simState();
    const tester = (st?.opmodes || []).find((o) => /device tester/i.test(o.name));
    if (!tester || activeName(st?.state)) return; // an older simulator, or another OpMode runs: left alone
    let started = false;
    try {
      const ok = await step(combo, p, 'Robot check: reading sensors', async () => {
        await simSet(RC_TOUCH, false);
        await simSet(RC_DISTANCE, 300);
        await simOp('init', tester.name);
        started = true;
        await sleep(400);
        await simOp('start', tester.name);
        await page.waitForSelector(`${RC_CARD} [data-rc-status="on"]`, { timeout: 12000 });
        await page.waitForSelector(`${RC_CARD} [data-rc-sensor="distanceSensor"] [data-rc-reading="yes"]`, { timeout: 8000 });
        await scrollToEl(page, RC_CARD);
        await settle(page, 300);
        await captureHere(page, combo, p, 'Robot check: reading sensors');
      });
      if (!ok) return;
      const imu = await page.evaluate((card) => document.querySelector(`${card} [data-rc-test^="imuSign:"]`)?.getAttribute('data-rc-test') ?? null, RC_CARD);
      const drift = imu ? imu.replace(/^imuSign:/, 'imuDrift:') : null;
      await step(combo, p, 'Robot check: switch test', async () => {
        if (!(await press('switch:touchSensor', 'Start'))) throw new Error('No enabled Start for the switch test on touchSensor');
        await result('switch:touchSensor', '.off', 3000);
        await showTest('switch:touchSensor');
        await captureHere(page, combo, p, 'Robot check: switch test running');
        await simSet(RC_TOUCH, true);
        await sleep(700);
        await simSet(RC_TOUCH, false);
        await result('switch:touchSensor', '.ok', 6000);
        await showTest('switch:touchSensor');
        await captureHere(page, combo, p, 'Robot check: switch test passed');
      });
      await step(combo, p, 'Robot check: distance test', async () => {
        if (!(await press('distance:distanceSensor', 'Start'))) throw new Error('No enabled Start for the distance test on distanceSensor');
        await sleep(400);
        await simSet(RC_DISTANCE, 80);
        await result('distance:distanceSensor', '.ok', 6000);
        await showTest('distance:distanceSensor');
        await captureHere(page, combo, p, 'Robot check: distance test passed');
      });
      if (imu) {
        // A stalled IMU step leaves its test running (step() does not cancel it), so the drift Start stays disabled;
        // skip the drift step then instead of logging a second error for the same stall.
        const signOk = await step(combo, p, 'Robot check: IMU sign test', async () => {
          if (!(await press(imu, 'Start'))) throw new Error(`No enabled Start for the IMU sign test (${imu})`);
          await result(imu, '.off', 3000);
          await sleep(800);
          await showTest(imu);
          await captureHere(page, combo, p, 'Robot check: IMU sign test running');
          if (!(await press(imu, 'Done'))) throw new Error('The IMU sign test has no Done button');
          await result(imu, ':not(.off)', 3000);
          await showTest(imu);
          await captureHere(page, combo, p, 'Robot check: IMU sign test finished');
        });
        if (signOk) await step(combo, p, 'Robot check: drift test', async () => {
          if (!(await press(drift, 'Start'))) throw new Error(`No enabled Start for the drift test (${drift})`);
          await sleep(1500);
          await showTest(drift);
          await captureHere(page, combo, p, 'Robot check: drift test running');
          await result(drift, ':not(.off)', 14000);
          await showTest(drift);
          await captureHere(page, combo, p, 'Robot check: drift test finished');
        });
      }
      await step(combo, p, 'Robot check: saved to Test Day', async () => {
        await dismissToasts(page);
        await page.evaluate(
          (k, title, md) => {
            localStorage.removeItem(`kinetic.testday.session.${title}`);
            sessionStorage.setItem(k, md);
          },
          RC_TD_UNSAVED,
          RC_TD_TITLE,
          RC_TD_MD,
        );
        if (!(await scrollToEl(page, `${RC_CARD} [data-rc-report]`))) throw new Error('The Robot check shows no report');
        reported = true;
        await page.click(`${RC_CARD} [data-rc-save]`);
        await page.waitForSelector('[class*="toast"]', { timeout: 3000 });
        await settle(page, 300);
        await captureHere(page, combo, p, 'Robot check: saved to Test Day');
        await dismissToasts(page);
      });
    } finally {
      await simSet(RC_TOUCH, false).catch(() => {});
      await simSet(RC_DISTANCE, 300).catch(() => {});
      if (started) {
        await simOp('stop', tester.name).catch(() => {});
        await page.waitForSelector(`${RC_CARD} [data-rc-status="off"]`, { timeout: 4000 }).catch(() => {});
      }
    }
  });
  const td = readPages().find((x) => x.id === 'testday');
  try {
    if (reported && td) {
      await step(combo, td, 'Robot check suggestion', async () => {
        await goPage(page, td);
        await page.waitForSelector('.td-suggest', { timeout: 5000 });
        await page.evaluate(() => document.querySelector('.td-suggest')?.scrollIntoView({ block: 'center' }));
        await settle(page, 350);
        await capture(page, combo, td, 'Robot check suggestion', { shotAlways: true });
      });
    }
  } finally {
    await page
      .evaluate(
        (k, title) => {
          sessionStorage.removeItem(k);
          localStorage.removeItem(`kinetic.testday.session.${title}`);
        },
        RC_TD_UNSAVED,
        RC_TD_TITLE,
      )
      .catch(() => {});
    await goPage(page, p).catch(() => {});
    await page.evaluate((card) => document.querySelector(`${card} [data-rc-clear]`)?.click(), RC_CARD).catch(() => {});
    await dismissToasts(page).catch(() => {});
  }
}
// --- end dg-check ---

// --- solo-hw ---
/**
 * The run view (SOLO-TESTING-SPEC §2.8) and Practice stop (§2.11) in the audit (solo Phase B, §4.6).  Practice stop is
 * done for real (its button, then Esc, the way a person stops it), so the Drive Tuning Safety card and the Device
 * Tester's first timed run need no dev-only path.  Each run view is checked as it shows: while it counts, and as it
 * ended.  Nothing here starts an OpMode; the Device Tester's timed run stays inside visitDeviceTester (the tester lock).
 */
const RUN_VIEW = '[data-run-overlay]';

/**
 * Emulates a focused page (CDP Emulation.setFocusEmulationEnabled): the combos run side by side, and a run's start gate
 * asks for a focused window and stops on blur.
 */
async function focusPage(page) {
  try {
    const cdp = await page.createCDPSession();
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  } catch {
    await page.bringToFront().catch(() => {});
  }
}

/** Closes an ended run view with its Close button (armed a moment after the end); quiet when none shows. */
async function closeRunView(page) {
  if (!(await page.$(RUN_VIEW))) return;
  await sleep(400);
  await page.evaluate((s) => document.querySelector(`${s} .ro-close`)?.click(), RUN_VIEW);
  await page.waitForFunction((s) => !document.querySelector(s), { timeout: 5000 }, RUN_VIEW).catch(() => {});
}

/**
 * Practice stop for real inside `scope`: its button starts the dry countdown (nothing moves), the run view is checked
 * while it counts, Space stops it (Esc would also end the OpMode the next steps need), and the ended view ("Stopped with
 * Space. You are ready.") is checked and closed.  False when `scope` shows no Practice stop button to press (the Device Tester hides its drill once it passed this session).
 */
async function practiceStopIn(page, combo, p, scope, label) {
  const btn = `${scope} [data-practice-stop] .ps-start`;
  const ready = await page.evaluate((s) => {
    const b = document.querySelector(s);
    if (!b || b.disabled) return false;
    b.scrollIntoView({ block: 'center' });
    return true;
  }, btn);
  if (!ready) return false;
  await focusPage(page);
  await page.click(btn);
  await page.waitForSelector(`${RUN_VIEW}.ro-t-count`, { timeout: 3000 });
  await settle(page, 300);
  await captureHere(page, combo, p, `${label}: run view, counting`);
  await page.keyboard.press('Space');
  const stopped = () => page.waitForSelector(`${RUN_VIEW}.ro-t-stop`, { timeout: 3000 });
  await stopped().catch(async () => {
    // on a busy computer the capture above can outlast the 5 s countdown: once more, stopped at once
    await closeRunView(page);
    await page.click(btn);
    await page.waitForSelector(`${RUN_VIEW}.ro-t-count`, { timeout: 3000 });
    await page.keyboard.press('Space');
    await stopped();
  });
  await settle(page, 300);
  await captureHere(page, combo, p, `${label}: run view, stopped`);
  await closeRunView(page);
  return true;
}
// --- end solo-hw ---

// --- i3-dlg ---
/**
 * Auto Builder: Import from PathPlanner (item 11 S4, INTEROP-SPEC §6.7), in the deep combos after the example autos.
 * The Location menu's "Import a file…" gets Kinetic's own synthetic PathPlanner files (tests/fixtures/interop/
 * pathplanner, nothing copied from PathPlanner) through the file chooser: the field step, then the report with every
 * kind of file (a path, an auto, settings.json, navgrid.json, and a refused Choreo auto), canceled so the project stays
 * as it was.  Then the path and auto files alone are imported, and the imported auto is captured on the field (its
 * preview).  The imported files stay unsaved, as the examples do.
 */
async function visitAutoBuilderImport(page, combo, p) {
  const FIX = path.join(APP, 'tests', 'fixtures', 'interop', 'pathplanner');
  const files = ['paths/Sample Curve.path', 'paths/Old Style.path', 'autos/Two Piece.auto', 'settings.json', 'navgrid.json', 'autos/Choreo Run.auto'].map((f) => path.join(FIX, f));
  if (!files.every((f) => fs.existsSync(f))) return;
  const DIALOG = '[aria-modal="true"] .ab-import';
  const pick = async (list) => {
    await closeDialogs(page);
    const opened = await page.evaluate(() => {
      const b = document.querySelector('.ab-toolbar .ab-loc-btn');
      b?.click();
      return !!b;
    });
    if (!opened) throw new Error('The Auto Builder Location button was not found');
    await sleep(200);
    const [chooser] = await Promise.all([
      page.waitForFileChooser({ timeout: 5000 }),
      clickMenuItem(page, /^Import a file/).then((ok) => {
        if (!ok) throw new Error('"Import a file…" not found in the Location menu');
      }),
    ]);
    await chooser.accept(list);
    await page.waitForSelector(`${DIALOG}[data-import-stage="field"]`, { timeout: 8000 });
  };
  const toReport = async () => {
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => /^\s*continue\s*$/i.test(x.textContent || ''));
      b?.click();
      return !!b;
    });
    if (!ok) throw new Error('"Continue" not found in the import dialog');
    await page.waitForSelector(`${DIALOG}[data-import-stage="report"]`, { timeout: 3000 });
  };
  const opened = await step(combo, p, 'Dialog: Import from PathPlanner, field', async () => {
    await pick(files);
    await settle(page, 400);
    await capture(page, combo, p, 'Dialog: Import from PathPlanner, field', { shotAlways: true });
  });
  if (!opened) return;
  await step(combo, p, 'Dialog: Import from PathPlanner, report', async () => {
    await toReport();
    await page.evaluate(() => document.querySelector('[aria-modal="true"] .ab-import-converted')?.setAttribute('open', ''));
    await settle(page, 400);
    await capture(page, combo, p, 'Dialog: Import from PathPlanner, report', { shotAlways: true });
    await closeDialogs(page);
  });
  await step(combo, p, 'Imported from PathPlanner', async () => {
    await pick(files.slice(0, 3));
    await toReport();
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => /^\s*import\s*$/i.test(x.textContent || ''));
      if (b && !b.disabled) b.click();
      return !!b && !b.disabled;
    });
    if (!ok) throw new Error('"Import" is missing or off in the import dialog');
    await page.waitForFunction(() => !document.querySelector('[aria-modal="true"] .ab-import'), { timeout: 3000 });
    await page.waitForSelector('.ab-page canvas.ab-canvas-surface', { timeout: 5000 });
    await settle(page);
    await capture(page, combo, p, 'Imported from PathPlanner', { shotAlways: true });
    if (await dismissToasts(page)) await settle(page, 250);
  });
  await closeDialogs(page).catch(() => {});
}
// --- end i3-dlg ---

// --- i3-choreo2 ---
// Import from Choreo (item 11 S5): a .chor and two .traj files (one split), the report with "Sampled, read-only" and
// "Re-fit to editable anchors", then one sampled trajectory imported, with the Inspector's read-only card.
async function visitAutoBuilderChoreo(page, combo, p) {
  const FIX = path.join(APP, 'tests', 'fixtures', 'interop', 'choreo');
  const files = ['S Curve.traj', 'Two Parts.traj', 'Swerve Project.chor'].map((f) => path.join(FIX, f));
  if (!files.every((f) => fs.existsSync(f))) return;
  const DIALOG = '[aria-modal="true"] .ab-import';
  const clickButton = (re) =>
    page.evaluate((src) => {
      const rx = new RegExp(src, 'i');
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => rx.test((x.textContent || '').trim()));
      if (b && !b.disabled) b.click();
      return !!b && !b.disabled;
    }, re.source);
  const toReport = async (list) => {
    await closeDialogs(page);
    const menu = await page.evaluate(() => {
      const b = document.querySelector('.ab-toolbar .ab-loc-btn');
      b?.click();
      return !!b;
    });
    if (!menu) throw new Error('The Auto Builder Location button was not found');
    await sleep(200);
    const [chooser] = await Promise.all([
      page.waitForFileChooser({ timeout: 5000 }),
      clickMenuItem(page, /^Import a file/).then((ok) => {
        if (!ok) throw new Error('"Import a file…" not found in the Location menu');
      }),
    ]);
    await chooser.accept(list);
    await page.waitForSelector(`${DIALOG}[data-import-stage="field"]`, { timeout: 8000 });
    if (!(await clickButton(/^continue$/))) throw new Error('"Continue" not found in the import dialog');
    await page.waitForSelector(`${DIALOG}[data-import-stage="report"] .ab-import-mode`, { timeout: 3000 });
  };
  const opened = await step(combo, p, 'Dialog: Import from Choreo, report', async () => {
    await toReport(files);
    await settle(page, 400);
    await capture(page, combo, p, 'Dialog: Import from Choreo, report', { shotAlways: true });
  });
  if (!opened) return;
  await step(combo, p, 'Dialog: Import from Choreo, re-fit', async () => {
    if (!(await clickButton(/^re-fit to editable anchors$/))) throw new Error('"Re-fit to editable anchors" not found');
    await settle(page, 400);
    await capture(page, combo, p, 'Dialog: Import from Choreo, re-fit', { shotAlways: true });
    if (!(await clickButton(/^sampled, read-only$/))) throw new Error('"Sampled, read-only" not found');
    await closeDialogs(page);
  });
  await step(combo, p, 'Imported from Choreo, read-only path', async () => {
    await toReport(files.slice(0, 1));
    if (!(await clickButton(/^import$/))) throw new Error('"Import" is missing or off in the import dialog');
    await page.waitForFunction(() => !document.querySelector('[aria-modal="true"] .ab-import'), { timeout: 3000 });
    await page.waitForSelector('.ab-inspector .ab-sampled', { timeout: 5000 });
    await settle(page);
    await capture(page, combo, p, 'Imported from Choreo, read-only path', { shotAlways: true });
    if (await dismissToasts(page)) await settle(page, 250);
  });
  await closeDialogs(page).catch(() => {});
}
// --- end i3-choreo2 ---

// --- i3-export ---
// Export for PathPlanner (item 11 S7): the field step with the three file switches, then the report (after the Choreo
// visit, so a read-only sampled path shows its refusal).  The folder step needs the desktop app, so it is not opened.
async function visitAutoBuilderPathPlannerExport(page, combo, p) {
  const DIALOG = '[aria-modal="true"] .ab-import';
  const clickButton = (re) =>
    page.evaluate((src) => {
      const rx = new RegExp(src, 'i');
      const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => rx.test((x.textContent || '').trim()));
      if (b && !b.disabled) b.click();
      return !!b && !b.disabled;
    }, re.source);
  const opened = await step(combo, p, 'Dialog: Export for PathPlanner, field', async () => {
    await closeDialogs(page);
    const menu = await page.evaluate(() => {
      const b = document.querySelector('.ab-toolbar .ab-loc-btn');
      b?.click();
      return !!b;
    });
    if (!menu) throw new Error('The Auto Builder Location button was not found');
    await sleep(200);
    if (!(await clickMenuItem(page, /^Export for PathPlanner/))) throw new Error('"Export for PathPlanner…" not found in the Location menu');
    await page.waitForSelector(`${DIALOG}[data-export-stage="field"]`, { timeout: 8000 });
    await settle(page, 400);
    await capture(page, combo, p, 'Dialog: Export for PathPlanner, field', { shotAlways: true });
  });
  if (!opened) return;
  await step(combo, p, 'Dialog: Export for PathPlanner, report', async () => {
    if (!(await clickButton(/^continue$/))) throw new Error('"Continue" is missing or off in the export dialog');
    await page.waitForSelector(`${DIALOG}[data-export-stage="report"]`, { timeout: 3000 });
    await page.evaluate(() => document.querySelector('[aria-modal="true"] .ab-import-converted')?.setAttribute('open', ''));
    await settle(page, 400);
    await capture(page, combo, p, 'Dialog: Export for PathPlanner, report', { shotAlways: true });
  });
  await closeDialogs(page).catch(() => {});
}
// --- end i3-export ---

// --- tpl-dialog ---
/**
 * Code & Deploy, New robot project from the Kinetic template (item 9 S15).  With the desktop bridge (#proj-tab-template
 * is there): the Template tab, then New project when this copy has the template (the dialog opens and is closed with
 * Escape; nothing is created).  In a plain browser the page shows its desktop-only fallback, so the dev seed
 * window.__kineticNewProjectSeed (code/newProjectAuditSeed.dev.ts, only while the audit runs) lays out each state as a
 * preview that makes no native call: the tab without a template, the form, Advanced, problems, creating, created
 * (committed, and init only), and an error.  It also checks that Escape waits while the project is being created and
 * closes the idle dialog.  One note per combo names the states reached.
 */
async function visitNewProject(page, combo, p) {
  if (await page.$('#proj-tab-template')) {
    const was = await page.evaluate(() => document.querySelector('[role="tab"][id^="proj-tab-"][aria-selected="true"]')?.id ?? null);
    await step(combo, p, 'Project: Template, New project', async () => {
      await page.evaluate(() => document.getElementById('proj-tab-template')?.click());
      await page.waitForFunction(() => document.getElementById('proj-tab-template')?.getAttribute('aria-selected') === 'true', { timeout: 3000 });
      // template.info() answers: the New project button stops waiting (aria-busy) either way.
      await page.waitForFunction(() => document.querySelector('#proj-panel-template [data-np-new]')?.getAttribute('aria-busy') === 'false', { timeout: 8000 });
      const opened = await page.evaluate(() => {
        const b = document.querySelector('#proj-panel-template [data-np-new]');
        if (!b || b.disabled) return false;
        b.click();
        return true;
      });
      if (!opened) {
        runNotes.add('The New project dialog was not opened on the desktop: this copy of Kinetic has no robot template yet (the Template tab says so).');
        return;
      }
      await page.waitForSelector('[data-np-dialog="form"] [data-np-plan]', { timeout: 4000 });
      await settle(page, 350);
      await capture(page, combo, p, 'New project: form', { shotAlways: true });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-np-dialog]'), { timeout: 3000 });
    });
    if (was) await page.evaluate((id) => document.getElementById(id)?.click(), was).catch(() => {});
    await settle(page, 150);
    return;
  }
  const seeded = await page
    .waitForFunction(() => typeof window.__kineticNewProjectSeed === 'function', { timeout: 5000 })
    .then(() => true, () => false);
  if (!seeded) {
    errors.push({ combo: combo.label, where: `${p.label} › New project seed`, message: 'window.__kineticNewProjectSeed is missing (a production build?): the New project states were not laid out' });
    return;
  }
  const seed = async (s) => {
    const res = await page.evaluate((x) => window.__kineticNewProjectSeed(x), s);
    if (res !== 'ok') throw new Error(`The New project seed failed for ${s}: ${res}`);
  };
  const count = (sel) => page.evaluate((s) => document.querySelectorAll(s).length, sel);
  const screens = [
    ['unavailable', 'New project: Template tab without a template', '[data-np-preview="tab"] [data-np-new]:disabled'],
    ['form', 'New project: form', '[data-np-dialog="form"] [data-np-plan]'],
    ['kit', 'New project: kit', '[data-np-kit-hint]'],
    ['advanced', 'New project: Advanced', '[data-np-advanced][open] input'],
    ['problems', 'New project: problems', '[data-np-dialog="form"] [data-np-problem]'],
    ['running', 'New project: creating', '.modal:has([data-np-dialog="running"]) [data-np-create].busy'],
    ['success', 'New project: created', '[data-np-result="committed"]'],
    ['successInitOnly', 'New project: created, no first commit', '[data-np-result="initOnly"]'],
    ['error', 'New project: error', '[data-np-error]'],
  ];
  const reached = [];
  for (const [s, state, sel] of screens) {
    const ok = await step(combo, p, state, async () => {
      await seed(s);
      await page.waitForSelector(sel, { timeout: 4000 });
      if (s === 'problems' && (await count('[data-np-problem]')) < 3) throw new Error('The problems state shows fewer than three fields with problems (folder, team number, and package)');
      if (s === 'success' && (await count('[data-np-open], [data-np-doc], [data-np-studio]')) !== 3) {
        throw new Error('The created state needs Open as project, Open START_HERE.md, and Open in Android Studio');
      }
      if (s === 'successInitOnly' && (await count('[data-np-studio]'))) throw new Error('Open in Android Studio shows without Android Studio');
      await settle(page, 350);
      await capture(page, combo, p, state, { shotAlways: true });
      if (s === 'running') {
        // Escape waits: the call cannot be canceled.
        await page.keyboard.press('Escape');
        await sleep(250);
        if (!(await page.$('[data-np-dialog="running"]'))) throw new Error('Escape closed the New project dialog while the project was being created');
      }
    });
    if (ok) reached.push(s);
  }
  await step(combo, p, 'New project: Escape closes the idle dialog', async () => {
    await seed('form');
    await page.waitForSelector('[data-np-dialog="form"]', { timeout: 4000 });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-np-dialog]'), { timeout: 3000 });
  });
  await page.evaluate(() => window.__kineticNewProjectSeed('reset')).catch(() => {});
  await closeDialogs(page);
  runNotes.add(`New project (dev seed, ${combo.label}): ${reached.length ? reached.join(', ') : 'no state'} laid out.`);
}

/**
 * Mechanisms, a servo wrist on an arm (item 11 S46, HANDOFF §E): a new Arm, then a new Servo whose Type step shows
 * "Mounted on" with that arm picked (an error, not a skip, when the arm is not in the picker), its Devices step with
 * "Has position feedback" on, and its Check step.  Nothing starts and nothing is saved; the servo and then the arm are
 * removed with the Remove setup dialog, so later pages see the project unchanged.
 */
async function visitMechanismsWrist(page, combo, p) {
  const body = (id) => page.waitForSelector(`[data-mech-body="${id}"]`, { timeout: 5000 });
  const click = (sel) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
      el.click();
      return true;
    }, sel);
  const created = [];
  const newMechanism = async (type) => {
    if (!(await click('[data-mech-new]'))) throw new Error('No "New mechanism" card on the Mechanisms page');
    await body('type');
    if (!(await click(`[data-mech-type="${type}"] input`))) throw new Error(`No ${type} type card in the Type step`);
    await settle(page, 150);
    const name = await page.$eval('[data-mech-name]', (el) => el.value.trim());
    if (!(await click('[data-mech-create]'))) throw new Error(`"Create ${type}" is missing or disabled`);
    await body('devices');
    created.push(name);
    return name;
  };
  const scrollTo = (sel) => page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), sel);
  let arm = null;
  let servo = null;
  await step(combo, p, 'Wrist: new arm and servo', async () => {
    arm = await newMechanism('arm');
    servo = await newMechanism('servo');
  });
  if (arm && servo) {
    const mounted = await step(combo, p, 'Wrist: Mounted on', async () => {
      if (!(await click('[data-mech-step="type"]'))) throw new Error('No "type" step in the Mechanisms rail');
      await body('type');
      await page.waitForSelector('[data-mech-mount] [data-mech-mounted-on]', { timeout: 3000 }).catch(() => {
        throw new Error(`The servo's Type step has no "Mounted on" card: the new arm ${arm} is not in the Auto Builder project`);
      });
      const options = await page.$$eval('[data-mech-mounted-on] option', (os) => os.map((o) => o.value));
      if (!options.includes(arm)) throw new Error(`The arm ${arm} is not in the "Mounted on" picker (${options.filter(Boolean).join(', ') || 'no arms'})`);
      await page.select('[data-mech-mounted-on]', arm);
      await page.waitForFunction((a) => document.querySelector('[data-mech-mounted-on]')?.value === a, { timeout: 3000 }, arm);
      await scrollTo('[data-mech-mount]');
      await settle(page, 300);
      await capture(page, combo, p, 'Wrist: Mounted on', { shotAlways: true });
    });
    if (mounted) {
      await step(combo, p, 'Wrist: Devices, position feedback', async () => {
        if (!(await click('[data-mech-step="devices"]'))) throw new Error('No "devices" step in the Mechanisms rail');
        await body('devices');
        if (!(await click('[data-mech-feedback] input'))) throw new Error('No "Has position feedback" switch for the servo');
        await page.waitForSelector('[data-mech-feedback-input]', { timeout: 3000 });
        await scrollTo('[data-mech-feedback]');
        await settle(page, 300);
        await capture(page, combo, p, 'Wrist: Devices, position feedback', { shotAlways: true });
      });
      await step(combo, p, 'Wrist: Check', async () => {
        if (!(await click('[data-mech-step="check"]'))) throw new Error('No "check" step in the Mechanisms rail');
        await body('check');
        await settle(page, 300);
        await capture(page, combo, p, 'Wrist: Check');
      });
    }
  }
  // Always clean up what was made (the servo first: it rides on the arm).
  await step(combo, p, 'Wrist: remove the servo and the arm', async () => {
    await closeDialogs(page);
    for (const name of [...created].reverse()) {
      if (!(await click(`[data-mech-card="${name}"]`))) throw new Error(`No card for ${name} to remove`);
      await click('[data-mech-step="type"]');
      await body('type');
      if (!(await click('[data-mech-remove]'))) throw new Error(`No "Remove setup" button for ${name}`);
      await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
      const ok = await page.evaluate(() => {
        const b = [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => x.textContent.trim() === 'Remove setup');
        b?.click();
        return !!b;
      });
      if (!ok) throw new Error('The Remove setup dialog has no "Remove setup" button');
      await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 3000 });
      await page.waitForFunction((n) => !document.querySelector(`[data-mech-card="${n}"]`), { timeout: 3000 }, name);
    }
  });
  await closeDialogs(page);
}
// --- end tpl-dialog ---

// ------------------------------------------------------------------------------------------------ Logs: recording statistics
/**
 * Logs > Recordings, the Statistics view under a recording (PS3-AMENDMENT R25), in the deep combos: opens the Model
 * check fixture (a lift and a flywheel with measured and setpoint topics), checks that the view picked a measured topic
 * against its setpoint and drew the stats table and the histogram, then switches to |Error| and turns on the angle
 * wrap (with its units picker, since the fixture's topics are not angles), capturing each state.
 */
async function visitRecordingStatistics(page, combo, p) {
  const file = path.join(APP, 'tests', 'fixtures', 'logs', 'model-check-recording.jsonl');
  if (!fs.existsSync(file)) return;
  const clickTab = (name) =>
    page.evaluate((n) => {
      const t = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => (x.textContent || '').toLowerCase().includes(n.toLowerCase()));
      t?.click();
      return !!t;
    }, name);
  const closeViewer = async () => {
    await page
      .evaluate(() => [...document.querySelectorAll('.rec-viewer button')].find((x) => /all recordings/i.test(x.textContent || ''))?.click())
      .catch(() => {});
    await settle(page, 200);
  };
  const before = await page
    .evaluate(() => [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => x.getAttribute('aria-selected') === 'true')?.textContent?.trim() || '')
    .catch(() => '');
  try {
    const opened = await step(combo, p, 'Recording: Statistics', async () => {
      await closeDialogs(page);
      if (!(await clickTab('recordings'))) throw new Error('The Recordings tab was not found on the Logs page');
      await settle(page, 300);
      const [chooser] = await Promise.all([
        page.waitForFileChooser({ timeout: 5000 }),
        page.evaluate(() => [...document.querySelectorAll('main.page button')].find((x) => /open file/i.test(x.textContent || ''))?.click()),
      ]);
      await chooser.accept([file]);
      await page.waitForSelector('.rec-viewer .rec-stats .rec-stats-table tbody tr', { timeout: 8000 });
      await page.waitForSelector('.rec-stats .rec-stats-hist-plot canvas', { timeout: 5000 });
      const picked = await page.evaluate(() => [...document.querySelectorAll('.rec-stats select')].map((s) => s.value));
      if (!/Measured$/.test(picked[0] || '') || !/Setpoint$/.test(picked[1] || '')) throw new Error(`The Statistics view opened with ${picked.join(' and ')}, not a measured topic and its setpoint`);
      await settle(page, 400);
      await scrollToEl(page, '.rec-stats');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Recording: Statistics');
    });
    if (!opened) return;
    await step(combo, p, 'Statistics: |Error| and angle wrap', async () => {
      const ok = await page.evaluate(() => {
        const b = [...document.querySelectorAll('.rec-stats [role="radiogroup"] button')].find((x) => (x.textContent || '').trim() === '|Error|');
        b?.click();
        const box = document.querySelector('.rec-stats .rec-stats-wrap input[type="checkbox"]');
        box?.click();
        return !!b && !!box;
      });
      if (!ok) throw new Error('No |Error| choice or angle-wrap toggle in the Statistics view');
      await page.waitForFunction(() => /Angle units/.test([...document.querySelectorAll('.rec-stats [role="radiogroup"]')].map((g) => g.getAttribute('aria-label')).join(' ')), { timeout: 3000 });
      await settle(page, 400);
      await scrollToEl(page, '.rec-stats');
      await settle(page, 200);
      await captureHere(page, combo, p, 'Statistics: |Error| and angle wrap');
    });
  } finally {
    await closeViewer().catch(() => {});
    if (before) await clickTab(before).catch(() => {});
  }
}
