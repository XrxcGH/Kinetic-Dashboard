// The command line options (README, "Run it") and the paths of the app and this folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const APP = path.resolve(HERE, '..', '..');

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
export const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : def;
};
if (flag('help') || flag('h')) {
  console.log(fs.readFileSync(path.join(HERE, 'audit.mjs'), 'utf8').split('\n').slice(0, 12).join('\n'));
  process.exit(0);
}
export const QUICK = flag('quick');
/** The whole title bar matrix: every page at s, m, l, xl, and xxl x 100/125/150 %, plus the theme sweep. */
export const MATRIX = flag('matrix');
/** The theme sweep alone: the Dashboard at s x 125 %, both modes, side panel open, once per theme preset,
 *  plus two custom themes (a light linked primary, and a near-black primary with a cyan accent) that also visit Settings. */
export const SWEEP = MATRIX || flag('sweep');
/** App settings seeded into every combo (kinetic.appSettings), on top of the standard ones (see APP_SETTINGS). */
export const EXTRA_APP_SETTINGS = (() => {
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
export const ONLY_STATES = (() => {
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
export const COLORED = flag('colored');
/** --list: print the combos of the run (the simulator assumed reachable) and exit; no app, simulator, or browser. */
export const LIST = flag('list');
/** --self-test-lock: run the OpMode lock (createOpModeLock) through a made-up schedule, print its trace, and exit. */
export const SELF_TEST_LOCK = flag('self-test-lock');
export const BASE = opt('base', process.env.UI_AUDIT_BASE || 'http://localhost:5180').replace(/\/$/, '');
export const SIM = opt('sim', process.env.UI_AUDIT_SIM || 'ws://localhost:5810/ws');
export const OUT_ROOT = path.resolve(opt('out', process.env.UI_AUDIT_OUT || path.join(os.tmpdir(), 'kinetic-ui-audit')));
export const JOBS = Math.max(1, parseInt(opt('jobs', '3'), 10) || 3);
export const ONLY_PAGES = (opt('pages', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
/** --part i/n: every n-th page from the i-th on, so n runs together check every page once; null for all of them. */
export const PART = (() => {
  const raw = opt('part', '');
  if (!raw) return null;
  const [, i, n] = (/^(\d+)\/(\d+)$/.exec(raw) || []).map(Number);
  if (i >= 1 && i <= n && !ONLY_PAGES.length) return { i, n };
  console.error(`[ui-audit] --part takes one part of all pages, for example 1/4, and not together with --pages (got ${raw}).`);
  process.exit(2);
})();
export const RUNNING = !flag('no-running');
export const HEADFUL = flag('headful');
export const SETTLE_MS = parseInt(opt('settle', QUICK ? '450' : '600'), 10);
export const STATE_TIMEOUT_MS = Math.max(1000, parseInt(opt('step-timeout', '25000'), 10) || 25000);
export const BROWSERS = [
  opt('browser', process.env.UI_AUDIT_BROWSER || ''),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const simUrl = new URL(SIM.replace(/^ws/, 'http'));
export const SIM_HOST = simUrl.hostname;
export const SIM_PORT = parseInt(simUrl.port || '5810', 10);
export const BASE_PORT = new URL(BASE).port;
