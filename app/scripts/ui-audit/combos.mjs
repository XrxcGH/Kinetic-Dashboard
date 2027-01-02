// Which pages exist, and every combination of size, theme, scale, colors, and robot state the run visits.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP, BASE, COLORED, EXTRA_APP_SETTINGS, MATRIX, ONLY_PAGES, ONLY_STATES, opt, PART, QUICK, RUNNING, SWEEP } from './options.mjs';
import { slug } from './util.mjs';

/** Every page from src/pages/index.ts (id, label, optional), in navigation order, so new pages are audited too. */
export function readPages() {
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

/** The pages of this run: every page, or those that --pages or --part choose. */
export function wantPages() {
  const pages = readPages();
  if (PART) return pages.filter((_, k) => k % PART.n === PART.i - 1);
  return ONLY_PAGES.length ? pages.filter((p) => ONLY_PAGES.includes(p.id)) : pages;
}

// min is Kinetic's smallest window (shared/windowFit.ts WINDOW_MIN): the Dashboard, Drive Tuning,
// Hardware, and Settings in detail, and every other page as it opens (see combos()).
// xxl is a 4K monitor at 100 %: the full run and --matrix only, never --quick.
export const SIZES = { min: [1000, 640], s: [1024, 640], m: [1366, 768], w: [1600, 900], l: [1920, 1080], xl: [2560, 1440], xxl: [3840, 2160] };
/** --sizes: only the combos at these SIZES names (for example xxl, to re-check 4K alone); every size by default. */
export const ONLY_SIZES = (() => {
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
 * The theme colors of a combo, seeded as the `themeColors` app setting by prelude.js (which also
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
 * Where the status bar's fault chip is checked (visitFaultChip): the deep, connected, idle combos at 100 % of
 * these sizes that visit the Hardware page.  'narrow' also narrows the window until the chip says only "Fault".
 */
const FAULT_CHIP_SIZES = { min: 'narrow', s: 'size' };
/**
 * App settings every combo starts with (merged into kinetic.appSettings by prelude.js; a combo's own appSettings and
 * --app-settings go on top, and null removes a key).  A 6-digit team number, the longest the app takes, keeps the
 * status bar's "Team <n>" label (Settings > Network) in every combo; the plain-browser run leaves it unset.
 */
const AUDIT_TEAM = { number: '888888', name: '' };
export const APP_SETTINGS = { teamIdentity: AUDIT_TEAM };
/** The query string of a normal run: the desktop app's caption-button reserve. */
export const DESKTOP_QUERY = '?titlebar=desktop';
/**
 * The competition state: the app setting `competitionMode` is on, so Kinetic never connects
 * to the robot. It shows the competition banner and "Off: competition mode" on the connection bar, and Settings >
 * Network shows the Competition mode card switched on. Audited on the pages that look different without a robot or
 * that would otherwise reach the robot over HTTP (the Dashboard, OpMode Control, Settings, Logs, and Robot Web Apps).
 */
export const COMPETITION_PAGES = ['dashboard', 'driver', 'settings', 'logs', 'integrations'];
const COMPETITION = { conn: 'competition', pages: COMPETITION_PAGES, appSettings: { competitionMode: true } };
/** The robot state of a combo (one of STATES). */
const comboState = (c) => c.run || c.conn;

/** The theme presets of Settings (src/lib/themePresets.ts THEME_PRESETS), for the theme sweep: [{ id, name }]. */
export async function presetList() {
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
 *   plain        each page as it opens, without the extras its visit functions add (3D Field: a few of its states)
 *   query        the URL query: ?titlebar=desktop by default, '' for the plain-browser run, plus titlebarLevel=4
 *   appSettings  app settings for this combo, on top of APP_SETTINGS
 *   textInput    deep combos: a "Text input" tab is added and visited (dark: textInputSendButton false)
 *   shellMenus   every title bar menu is opened on each page (the level-4 run: the single Menu button)
 *   sidePanel    the Dashboard is also checked with the side panel open (plain-browser run, theme sweep)
 * Set here from the others:
 *   faultChip    'size' or 'narrow' (FAULT_CHIP_SIZES): the status bar with its fault chip is checked on the Hardware page
 */
export function combos(simOk, presets) {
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
  // Every other page at the min size, as it opens.  Read from the page list, so a page added later is visited there, too.
  const MIN_DETAILED = ['dashboard', 'drivetuning', 'hardware', 'settings'];
  const minRest = (skip) => {
    for (const theme of THEMES) c('min', theme, { plain: true, pages: readPages().map((p) => p.id).filter((id) => !skip.includes(id)), tags: ['other-pages'] });
  };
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
    // The quick run stays short: the other pages (the Dashboard, too) only when --sizes names min.
    if (ONLY_SIZES.includes('min')) minRest(MIN_DETAILED.filter((id) => id !== 'dashboard'));
    if (RUNNING && simOk) {
      c('m', 'dark', { run: 'teleop' });
      c('m', 'dark', { run: 'auto' });
    }
  } else {
    for (const size of ['s', 'm', 'w', 'l', 'xl', 'xxl']) for (const theme of THEMES) c(size, theme, deep(theme));
    // Kinetic's smallest window: the Dashboard's deep visit.
    for (const theme of THEMES) c('min', theme, { ...deep(theme), pages: ['dashboard'], tags: ['dashboard-only'] });
    // Drive Tuning at Kinetic's smallest window: every step, the result card, Apply, and Confirm.
    for (const theme of THEMES) c('min', theme, { pages: ['drivetuning'], tags: ['drivetuning-only'] });
    // Hardware at Kinetic's smallest window: the Hubs card, Hub LED codes, Loop time, the Device Tester, and Settings
    // with its Robot health card.
    for (const theme of THEMES) c('min', theme, HARDWARE_MIN(theme));
    minRest(MIN_DETAILED);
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
  // The theme sweep: the tab-strip tools and every derived pair on each
  // preset's strip and surfaces, then two custom themes that also visit Settings (the Theme card with its pickers).
  if (SWEEP) {
    for (const p of presets) for (const theme of THEMES) c('s', theme, { scale: 1.25, colors: { preset: p.id }, pages: ['dashboard'], sidePanel: true, tags: ['theme-sweep'] });
    for (const colors of SWEEP_CUSTOM)
      for (const theme of THEMES) c('s', theme, { scale: 1.25, colors, pages: ['dashboard', 'settings'], sidePanel: true, tags: ['theme-sweep'] });
  }
  return list;
}

/** The pages a combo visits: all of them, or only its own list (the min size, plain-browser, level-4, and sweep runs). */
export const comboPages = (combo, pages) => (combo.pages ? pages.filter((p) => combo.pages.includes(p.id)) : pages);

/** --states, --colored, and --sizes: does this combo pass them (every combo when none is given). */
export const wantState = (c) => (!ONLY_STATES.length || ONLY_STATES.includes(comboState(c))) && (!COLORED || !!c.colors) && (!ONLY_SIZES.length || ONLY_SIZES.includes(c.size));

/**
 * What was asked for and not checked: "<page> at <size>" for every page that has no screen at a size.  `sizes` and
 * `pages` are those the command line names (empty: all).  Without --sizes a page needs one screen at any size, since the
 * quick run visits only some pages at min.  --states and --colored choose combos that visit only some pages, so with
 * them and no --pages only the pages of the chosen combos count.
 */
export function notChecked({ list, results, allPages, sizes = [], pages = [], filtered = false }) {
  const sizeOf = new Map(list.map((c) => [c.id, c.size]));
  const seen = new Set(results.flatMap((r) => [`${r.page}|${sizeOf.get(r.comboId)}`, `${r.page}|`]));
  const planned = new Set(list.flatMap((c) => comboPages(c, allPages).map((p) => p.id)));
  const want = pages.length ? pages : allPages.map((p) => p.id).filter((id) => !filtered || planned.has(id));
  if (!want.length) return ['any page'];
  return want.flatMap((id) => (sizes.length ? sizes : ['']).filter((s) => !seen.has(`${id}|${s}`)).map((s) => (s ? `${id} at ${s} (${SIZES[s].join('x')})` : id)));
}

/** Why one entry of notChecked has no screen, from the combos of the run and the errors they recorded. */
export function whyNotChecked(missed, { list, allPages, errors }) {
  const [page, at] = missed.split(' at ');
  const size = at?.split(' ')[0];
  const mine = list.filter((c) => (!size || c.size === size) && comboPages(c, allPages).some((p) => p.id === page));
  if (!mine.length) return 'no combo of this run visits it';
  const first = errors.find((e) => mine.some((c) => c.label === e.combo));
  const n = `${mine.length} ${mine.length === 1 ? 'combo' : 'combos'}`;
  return first ? `${n} should have, and the first error there is at ${first.where}: ${first.message}` : `${n} should have, and recorded neither a screen nor an error`;
}

/** --list: the combos of the run, one JSON line each, with their state and pages (the simulator assumed reachable). */
export async function listCombos() {
  const pages = wantPages();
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
        plain: !!c.plain,
        pages: comboPages(c, pages).map((p) => p.id),
        appSettings: c.appSettings,
        colors: c.colors,
        faultChip: comboPages(c, pages).some((p) => p.id === 'hardware') ? c.faultChip : false,
      }),
    );
}
