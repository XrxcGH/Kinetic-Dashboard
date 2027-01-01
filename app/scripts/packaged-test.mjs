// Drives a packaged Kinetic on Windows with real files, real git, and the simulator that ships with it.  release.yml runs
// it on the installed app in a dry run.
//   node scripts/packaged-test.mjs <Kinetic.exe> [output folder] [--only <text in a check name>]
// One line per check (PASS or FAIL), PICTURE lines for the screenshots somebody has to look at, and exit code 1 when a
// check failed.  Every check has its own data folder.  A check that cannot be set up fails.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const args = process.argv.slice(2);
const only = args.includes('--only') ? args.splice(args.indexOf('--only'), 2)[1] : '';
const exe = args[0] && path.resolve(args[0]);
if (!exe || !fs.existsSync(exe)) {
  console.error('usage: node scripts/packaged-test.mjs <Kinetic.exe> [output folder] [--only <text>]');
  process.exit(2);
}
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-packaged-'));
const OUT = path.resolve(args[1] ?? path.join(WORK, 'out'));
fs.mkdirSync(OUT, { recursive: true });
const EXAMPLES = fileURLToPath(new URL('../../robot/sim/assets/kinetic', import.meta.url));
const CASE_LIMIT_MS = 150_000;
const OPMODE = 'Driver TeleOp';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);
const must = (ok, seen) => {
  if (!ok) throw new Error(seen);
};
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`no ${what} after ${ms / 1000} s`);
    await sleep(150);
  }
}

// ------------------------------------------------------------------------------------------------ the app
let apps = []; // every app a check started, for the screenshot and the cleanup
let count = 0;
const alive = (c) => c.exitCode === null && c.signalCode === null;
function killTree(child) {
  if (!alive(child)) return;
  try {
    execFileSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore' });
  } catch {
    /* it ended meanwhile */
  }
}

/** A data folder with its settings file.  The update download stays off: an older release would replace itself. */
function profile(settings = {}, root = WORK) {
  const dir = path.join(root, `p${++count}`);
  for (const d of ['data', 'appdata', 'localappdata']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ updateAutoDownload: false, ...settings }));
  return dir;
}

/** Starts Kinetic in a profile and returns its page.  `inspect`: also the main process's debugger (for a dialog). */
async function start(dir, { inspect = false, init } = {}) {
  const data = path.join(dir, 'data');
  const portFile = path.join(data, 'DevToolsActivePort');
  fs.rmSync(portFile, { force: true });
  const env = { ...process.env, APPDATA: path.join(dir, 'appdata'), LOCALAPPDATA: path.join(dir, 'localappdata') };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.KINETIC_DEV_URL;
  delete env.KINETIC_SMOKE;
  const flags = [`--user-data-dir=${data}`, '--remote-debugging-port=0', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'];
  if (inspect) flags.push('--inspect=127.0.0.1:0');
  const child = spawn(exe, flags, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const app = { child, dir, data, errors: [], out: '' };
  apps.push(app);
  child.on('error', (e) => (app.out += e.message));
  for (const s of [child.stdout, child.stderr]) s.on('data', (b) => (app.out = (app.out + b).slice(-20000)));
  const readPort = () => {
    try {
      return fs.readFileSync(portFile, 'utf8').split('\n')[0];
    } catch {
      return ''; // not there yet, or the app is still writing it
    }
  };
  const port = await until(readPort, 40000, 'debugging port');
  app.browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null, protocolTimeout: 30000 });
  app.page = await until(async () => (await app.browser.pages()).find((p) => p.url().startsWith('file:')), 30000, 'app page');
  app.page.setDefaultTimeout(15000);
  app.page.on('pageerror', (e) => app.errors.push(String(e.message).slice(0, 200)));
  await app.page.setViewport({ width: 1366, height: 768 });
  if (init) {
    await app.page.evaluateOnNewDocument(init.fn, ...init.args);
    await app.page.reload();
  }
  await app.page.waitForSelector('nav.nav .nav-item', { timeout: 30000 });
  await sleep(1000);
  return app;
}

/** Closes the window as its X does.  True when the app ended by itself. */
async function quit(app, ms = 15000) {
  await app.page.evaluate(() => setTimeout(() => window.close(), 50));
  const end = Date.now() + ms;
  while (alive(app.child) && Date.now() < end) await sleep(200);
  return !alive(app.child);
}
async function restart(app) {
  must(await quit(app), 'the app did not end when its window was closed');
  app.browser.disconnect();
  await sleep(500);
  return start(app.dir);
}

/** Replaces the save dialog with "Cancel": a native dialog cannot be clicked, and nothing else opens this state. */
async function cancelSaveDialogs(app) {
  const url = await until(() => /Debugger listening on (ws:\/\/\S+)/.exec(app.out)?.[1], 15000, 'main process debugger');
  const ws = new WebSocket(url);
  try {
    await until(() => ws.readyState === 1, 10000, 'debugger connection');
    let reply = null;
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id === 1) reply = m;
    };
    const expression = "require('electron').dialog.showSaveDialog = async () => ({ canceled: true, filePath: '' }); 'ok'";
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, returnByValue: true } }));
    await until(() => reply, 10000, 'debugger answer');
    must(reply.result?.result?.value === 'ok', 'the save dialog could not be replaced');
  } finally {
    ws.close();
  }
}

// ------------------------------------------------------------------------------------------------ the page
/** The first visible element that matches the selector and the text (its aria-label, else its text), or null. */
async function find(page, selector, text = /./) {
  const handle = await page.evaluateHandle(
    (selector, source, flags) => {
      const re = new RegExp(source, flags);
      return [...document.querySelectorAll(selector)].find((e) => e.getClientRects().length && re.test((e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').trim())) ?? null;
    },
    selector,
    text.source,
    text.flags,
  );
  return handle.asElement();
}
async function click(page, selector, text = /./, what = `${selector} ${text}`, options = {}) {
  const el = await until(() => find(page, selector, text), 12000, what);
  await el.evaluate((e) => e.scrollIntoView({ block: 'nearest' }));
  await sleep(150);
  await el.click(options);
}
const nav = async (page, label) => {
  await click(page, 'nav.nav .nav-item', new RegExp(`^${label}(:|$)`), `side menu entry ${label}`);
  await sleep(900);
};
const DIALOG = '[role="dialog"], [role="alertdialog"]';
const texts = (page, selector) => page.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length).map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim()), selector);
const toasts = (page) => texts(page, '.toast');
const dialogs = (page) => texts(page, DIALOG);
/** A dialog ignores a click that follows its opening too closely. */
async function answer(page, label) {
  await sleep(600);
  await click(page, '[role="dialog"] button, [role="alertdialog"] button', label, `dialog button ${label}`);
}

// ------------------------------------------------------------------------------------------------ the project and git
const git = (cwd, ...a) =>
  execFileSync('git', ['-c', 'user.name=Packaged Test', '-c', 'user.email=test@example.invalid', '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'init.defaultBranch=main', ...a], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const A = 'Start to flower';
const B = 'Start to loading zone';
const rel = (name) => `TeamCode/src/main/assets/kinetic/paths/${name}.kpath`;
const file = (root, name) => path.join(root, ...rel(name).split('/'));
const read = (root, name) => fs.readFileSync(file(root, name), 'utf8');
/** The text of a path with another start velocity. */
const withVelocity = (text, v) => text.replace(/("idealStartingState":\s*\{\s*"velocityIn":\s*)[\d.]+/, `$1${v}`);

/** A robot project with the simulator's example paths, as a git repository with one commit. */
function project() {
  const root = path.join(WORK, `project${++count}`);
  fs.cpSync(EXAMPLES, path.join(root, 'TeamCode', 'src', 'main', 'assets', 'kinetic'), { recursive: true });
  // The app compares bytes: LF here whatever the checkout used.
  for (const f of fs.readdirSync(root, { recursive: true })) {
    const p = path.join(root, f);
    if (fs.statSync(p).isFile()) fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'));
  }
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'start');
  return root;
}
function branch(root, name, change) {
  git(root, 'checkout', '-qb', name, 'main');
  change();
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', name);
  git(root, 'checkout', '-q', 'main');
}

// ------------------------------------------------------------------------------------------------ Auto Builder
async function builder(root, open = A) {
  const app = await start(profile({ projectDir: root }));
  const p = app.page;
  await nav(p, 'Auto Builder');
  await click(p, 'main button.ab-option', /Open the project/);
  await click(p, '[role="tab"]', /^Paths/);
  await openPath(p, open);
  return app;
}
async function openPath(p, name) {
  await click(p, '.ab-row-main', new RegExp(`^${name}(Unsaved)?$`), `path ${name} in the list`);
  await sleep(500);
}
const velocityInput = (p) =>
  until(
    async () => (await p.evaluateHandle(() => [...document.querySelectorAll('.ab-num')].find((e) => /Start velocity/.test(e.textContent))?.querySelector('input') ?? null)).asElement(),
    10000,
    'Start velocity field',
  );
const velocity = async (p) => (await velocityInput(p)).evaluate((e) => e.value);
async function edit(p, v) {
  const input = await velocityInput(p);
  await input.click({ count: 3 });
  await p.keyboard.type(String(v));
  await p.keyboard.press('Enter');
  await input.evaluate((e) => e.blur());
  await sleep(600);
  must(Number(await velocity(p)) === v, `the edit did not take: ${await velocity(p)}`);
}
async function ctrlS(p) {
  await p.keyboard.down('Control');
  await p.keyboard.press('s');
  await p.keyboard.up('Control');
  await sleep(1500);
}
/** What the window gets when the person comes back to it (the follower of the folder listens for it). */
const focus = (p) => p.evaluate(() => window.dispatchEvent(new Event('focus')));
const saveButton = (p) =>
  p.evaluate(() => {
    const b = document.querySelector('.ab-tb-actions button');
    return { label: b?.textContent.trim() ?? 'missing', title: b?.title ?? '' };
  });
const unreadableMarks = (p) => texts(p, '.ab-sync-mark[aria-label*="cannot be read"]').then((l) => l.length);

/** Cases 1 to 3: a file is missing at Save, and a newer one comes back while the question is open. */
async function saveAgain({ names, edited, byGit }) {
  const root = project();
  const newer = Object.fromEntries(names.map((n, i) => [n, withVelocity(read(root, n), 20 + i)]));
  branch(root, 'without', () => names.forEach((n) => fs.rmSync(file(root, n))));
  branch(root, 'newer', () => names.forEach((n) => fs.writeFileSync(file(root, n), newer[n])));
  const app = await builder(root);
  const p = app.page;
  // Opening each one is what gives Kinetic its version of the file.
  for (const n of names) await openPath(p, n);
  await openPath(p, names[0]);
  if (edited) await edit(p, 7);
  git(root, 'checkout', '-q', 'without');
  await ctrlS(p);
  const asked = await dialogs(p);
  must(asked.length, `Ctrl+S asked nothing about the missing file (messages: ${await toasts(p)})`);
  if (byGit) git(root, 'checkout', '-q', 'newer');
  else for (const n of names) fs.writeFileSync(file(root, n), newer[n]);
  await answer(p, names.length > 1 ? /^Save all again$/ : /^Save again$/);
  await sleep(2500);
  // A file that a question names while the newer bytes are still there was asked about.  "Keep mine" then goes on, so that
  // a file that the question leaves out shows whether it gets written all the same.
  const askedAbout = new Set();
  for (let i = 0; i < 3 && (await dialogs(p)).length; i++) {
    const question = (await dialogs(p)).join(' ');
    for (const n of names) if (question.includes(n) && read(root, n) === newer[n]) askedAbout.add(n);
    if (!(await find(p, '[role="dialog"] button, [role="alertdialog"] button', /^Keep mine$/))) break;
    await answer(p, /^Keep mine$/);
    await sleep(2500);
  }
  for (const n of names) must(askedAbout.has(n) || read(root, n) === newer[n], `${n}: the newer file was overwritten without a question about it (now ${read(root, n).match(/"velocityIn":\s*[\d.]+/)?.[0]})`);
}

async function deletedAgain() {
  const root = project();
  const newer = withVelocity(read(root, A), 20);
  const app = await builder(root);
  const p = app.page;
  fs.rmSync(file(root, A));
  await ctrlS(p);
  must((await dialogs(p)).length, 'Ctrl+S asked nothing about the missing file');
  fs.writeFileSync(file(root, A), newer);
  await answer(p, /^Save again$/);
  await sleep(2000);
  must((await dialogs(p)).some((d) => /changed on disk/.test(d)), `could not be set up: no question about the newer file (${(await dialogs(p))[0] ?? 'no dialog'}; disk ${read(root, A) === newer ? 'kept' : 'overwritten'})`);
  fs.rmSync(file(root, A));
  await answer(p, /^Keep mine$/);
  await sleep(2500);
  const button = await saveButton(p);
  const said = (await toasts(p)).filter((t) => /Saved |Everything is saved/.test(t));
  must(!app.errors.length, `page error: ${app.errors[0]}`);
  must(await find(p, '.ab-tb-actions button'), 'the Auto Builder is gone');
  must(fs.existsSync(file(root, A)) || (button.label !== 'Saved' && !said.length), `the file is not on disk, but the button says "${button.label}" and the messages say: ${said}`);
}

/** A project whose branch "theirs" conflicts with main in path A. */
function conflictProject() {
  const root = project();
  const base = read(root, A);
  branch(root, 'theirs', () => fs.writeFileSync(file(root, A), withVelocity(base, 11)));
  fs.writeFileSync(file(root, A), withVelocity(base, 22));
  git(root, 'commit', '-qam', 'ours');
  return { root, base };
}
function merge(root) {
  try {
    git(root, 'merge', '-q', 'theirs');
  } catch {
    /* the conflict */
  }
  must(read(root, A).includes('<<<<<<<'), 'could not be set up: git made no conflict');
}
async function openConflict() {
  const { root, base } = conflictProject();
  const app = await builder(root);
  merge(root);
  await focus(app.page);
  await sleep(5000);
  return { root, base, app, p: app.page };
}
const named = async (p) => [...(await toasts(p)), ...(await dialogs(p))].filter((t) => t.includes(A));

async function conflictNamed() {
  const { p } = await openConflict();
  const said = await named(p);
  must(said.some((t) => /cannot be read|conflict/.test(t)), `no message names the file (messages: ${(await toasts(p)).join(' / ') || 'none'})`);
  const b = await saveButton(p);
  must(b.label !== 'Saved' && !/Everything is saved/.test(b.title), `the Save button says "${b.label}": ${b.title}`);
}
async function conflictResolved() {
  const { root, base, p } = await openConflict();
  must((await named(p)).length && (await unreadableMarks(p)), 'could not be set up: no message or mark for the conflict');
  fs.writeFileSync(file(root, A), withVelocity(base, 33));
  git(root, 'commit', '-qam', 'resolved');
  await focus(p);
  await sleep(4000);
  must(Number(await velocity(p)) === 33, `the resolved version did not load: start velocity ${await velocity(p)}`);
  const left = (await toasts(p)).filter((t) => /cannot be read/.test(t));
  must(!left.length && !(await unreadableMarks(p)), `the message or mark stays: ${left[0] ?? 'mark'}`);
}
async function conflictEdited() {
  const { root } = conflictProject();
  const app = await builder(root);
  const p = app.page;
  await edit(p, 7);
  merge(root);
  const bytes = read(root, A);
  await focus(p);
  await sleep(4000);
  await ctrlS(p);
  await sleep(1500);
  must(read(root, A) === bytes, 'the file with the conflict was overwritten');
  const said = [...(await named(p)), ...((await unreadableMarks(p)) ? ['mark'] : [])];
  if ((await dialogs(p)).length) {
    await p.keyboard.press('Escape');
    await sleep(800);
  }
  must(read(root, A) === bytes, 'the file with the conflict was overwritten');
  must(Number(await velocity(p)) === 7, `the unsaved edit is gone: start velocity ${await velocity(p)}`);
  must(said.length, 'nothing on screen names the file');
}
async function halfWritten() {
  const root = project();
  const base = read(root, A);
  const app = await builder(root);
  const p = app.page;
  fs.writeFileSync(file(root, A), base.slice(0, base.length >> 1));
  await focus(p);
  await sleep(1000);
  fs.writeFileSync(file(root, A), withVelocity(base, 14));
  await sleep(1500);
  await focus(p);
  await sleep(3000);
  must(Number(await velocity(p)) === 14, `the whole file did not load: start velocity ${await velocity(p)}`);
  const left = (await toasts(p)).filter((t) => /cannot be read/.test(t));
  must(!left.length && !(await unreadableMarks(p)), `a message or mark stays: ${left[0] ?? 'mark'}`);
}

// ------------------------------------------------------------------------------------------------ Test Day
const SESSION = 'kinetic.testday.session.';
const TITLE = 'Test day checklist'; // pages/testday/starter.ts
const stored = (p) =>
  p.evaluate((prefix) => Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith(prefix)).map((k) => [k.slice(prefix.length), JSON.parse(localStorage.getItem(k))])), SESSION);
const hasResults = (s) => Object.values(s?.results ?? {}).some((r) => r.status === 'pass');
const focused = (p) => p.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent || '');
async function tabTo(p, label) {
  for (let i = 0; i < 20; i++) {
    if ((await focused(p)) === label) return;
    await p.keyboard.press('Tab');
    await sleep(80);
  }
  throw new Error(`Tab did not reach "${label}" (focus on "${await focused(p)}")`);
}
async function hold(p, ms) {
  const end = Date.now() + ms;
  // Every key down after the first one is a repeat.
  while (Date.now() < end) {
    await p.keyboard.down('Enter');
    await sleep(40);
  }
  await p.keyboard.up('Enter');
}

/** The question "Continue with saved results?" with two saved checklists.  Returns the key and label of one. */
async function savedQuestion() {
  const app = await start(profile(), { inspect: true });
  const p = app.page;
  await cancelSaveDialogs(app);
  await p.evaluate(
    (prefix, title) => {
      for (const [i, key] of [title, `${title} (2)`].entries()) {
        localStorage.setItem(prefix + key, JSON.stringify({ file: key, title, startedAt: `2026-01-0${i + 1}T10:00:00.000Z`, format: 2, results: { a: { status: 'pass' } } }));
      }
    },
    SESSION,
    TITLE,
  );
  await nav(p, 'Test Day');
  await click(p, 'main button', /Create a starter checklist/);
  await until(async () => (await dialogs(p)).some((d) => d.includes('Continue with saved results?')), 10000, 'question about saved results');
  await sleep(600);
  return { app, p, key: `${TITLE} (2)`, label: `${TITLE} (2)` };
}
async function keeps(press) {
  const q = await savedQuestion();
  await tabTo(q.p, `Delete ${q.label}`);
  await press(q.p, q);
  await sleep(1200);
  const app = await restart(q.app);
  const all = await stored(app.page);
  for (const k of [TITLE, q.key]) must(hasResults(all[k]), `the results of "${k}" are gone after a restart`);
}
async function deletes() {
  const q = await savedQuestion();
  await tabTo(q.p, `Delete ${q.label}`);
  await q.p.keyboard.press('Enter');
  await sleep(800);
  await tabTo(q.p, `Delete the results of ${q.label}`);
  await q.p.keyboard.press('Enter');
  await sleep(1200);
  const app = await restart(q.app);
  const all = await stored(app.page);
  must(!hasResults(all[q.key]), 'the results are still there');
  must(hasResults(all[TITLE]), 'the other checklist lost its results');
}

// ------------------------------------------------------------------------------------------------ saved data
const COPIES = ['page-storage.json', 'page-storage-2.json'];
function checklistProject(names = [OPMODE]) {
  const root = path.join(WORK, `day${++count}`);
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'TEST_DAY.md'), ['# Day', '', '## Run', '', ...names.map((n) => `- [ ] Run \`${n}\` and drive`), '- [ ] Check the wheels', ''].join('\n'));
  return root;
}
/** A folder in each file's place: it can be neither read nor replaced. */
async function block(app) {
  for (const name of COPIES) {
    const f = path.join(app.data, name);
    await until(() => {
      try {
        fs.rmSync(f, { recursive: true, force: true });
        fs.mkdirSync(f);
        return true;
      } catch {
        return false;
      }
    }, 5000, `folder in the place of ${name}`);
  }
}
const copyHasPass = (app) =>
  COPIES.some((name) => {
    try {
      const { items } = JSON.parse(fs.readFileSync(path.join(app.data, name), 'utf8'));
      return Object.entries(items).some(([k, v]) => k.startsWith(SESSION) && hasResults(JSON.parse(v)));
    } catch {
      return false;
    }
  });
const CANNOT = /changes may not be saved|cannot write to its data folder/i;
const saysCannot = async (p) => (await toasts(p)).some((t) => CANNOT.test(t));
/** Test Day with one result marked while neither copy can be written. */
async function blockedChange() {
  const app = await start(profile({ projectDir: checklistProject() }));
  await nav(app.page, 'Test Day');
  await until(() => find(app.page, '.testday-status button', /Pass/), 15000, 'checklist step');
  await until(() => fs.existsSync(path.join(app.data, COPIES[0])), 10000, 'first copy of the saved data');
  await block(app);
  await click(app.page, '.testday-status button', /Pass/);
  return app;
}
async function savedAgain() {
  const app = await blockedChange();
  await until(() => saysCannot(app.page), 25000, 'message that the data cannot be saved');
  for (const name of COPIES) fs.rmdirSync(path.join(app.data, name));
  await until(() => copyHasPass(app), 20000, 'result in the copy once it can be written');
  await until(async () => !(await saysCannot(app.page)), 10000, 'end of the message');
  return app;
}
/** The page's own storage still has the change; only the two copies of it do not. */
async function closeBlocked() {
  const blocked = await blockedChange();
  await until(() => saysCannot(blocked.page), 25000, 'message that the data cannot be saved');
  await sleep(3000);
  must(await saysCannot(blocked.page), 'the message went while the data could still not be saved');
  const app = await restart(blocked);
  must(Object.values(await stored(app.page)).some(hasResults), 'the Test Day result is gone');
}

/** The disk with the data folder is full, so the page's own storage cannot be written either. */
async function fullDisk() {
  const disk = process.env.KINETIC_SMALL_DISK;
  must(disk && fs.existsSync(disk), 'could not be set up: KINETIC_SMALL_DISK names no small disk');
  // A new folder for each run: the second run of a job (compare_with) would else find the result of the first one.
  const app = await start(profile({ projectDir: checklistProject() }, fs.mkdtempSync(path.join(disk, 'run-'))));
  const p = app.page;
  await nav(p, 'Test Day');
  await until(() => find(p, '.testday-status button', /Pass/), 15000, 'checklist step');
  await until(() => fs.existsSync(path.join(app.data, COPIES[0])), 10000, 'first copy of the saved data');
  must(!copyHasPass(app), 'could not be set up: the copy has a result before the disk is full');
  const filler = path.join(disk, 'filler');
  const fd = fs.openSync(filler, 'w');
  const fill = () => {
    for (let size = 1 << 20; size >= 1; size >>= 1) {
      try {
        while (fs.writeSync(fd, Buffer.alloc(size)) === size);
      } catch {
        /* no room for this size */
      }
    }
  };
  // One cluster: a file of a few hundred bytes still fits in the file table of NTFS.
  const fits = () => {
    const probe = path.join(disk, 'probe');
    try {
      fs.writeFileSync(probe, Buffer.alloc(4096, 1));
      return true;
    } catch {
      return false;
    } finally {
      fs.rmSync(probe, { force: true });
    }
  };
  const again = setInterval(fill, 500); // what the app frees meanwhile
  try {
    await until(() => (fill(), !fits()), 10000, 'full disk (could not be set up: a small file can still be written)');
    await click(p, '.testday-status button', /Pass/);
    await until(() => saysCannot(p), 40000, 'message that the data cannot be saved');
    must((await toasts(p)).some((t) => /close Kinetic/.test(t)), 'the message does not say what closing Kinetic does');
    must(!copyHasPass(app), 'could not be set up: a copy was written to the full disk');
  } finally {
    clearInterval(again);
    fs.closeSync(fd);
    fs.rmSync(filler);
  }
  await until(() => copyHasPass(app), 30000, 'result in the copy once there is room');
  await until(async () => !(await saysCannot(p)), 10000, 'end of the message');
  const next = await restart(app);
  must(Object.values(await stored(next.page)).some(hasResults), 'the Test Day result is gone after a restart');
}

// ------------------------------------------------------------------------------------------------ STOP
/** A second client of the simulator, as another laptop would be. */
async function driver(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const d = { state: null, name: null, req: 100, close: () => ws.close() };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'opmodeState') Object.assign(d, { state: m.state, name: m.name });
  };
  await until(() => ws.readyState === 1, 10000, 'second connection to the simulator');
  d.send = (action, name) => ws.send(JSON.stringify({ t: 'opmode', action, name, req: ++d.req }));
  d.until = (state) => until(() => d.state === state, 10000, `${state} (the robot says ${d.state})`);
  d.run = async (name = OPMODE) => {
    d.send('init', name);
    await d.until('INIT');
    d.send('start', name);
    await d.until('RUNNING');
    await sleep(1500);
  };
  return d;
}
const connected = (p) => until(() => find(p, '.connbar button', /^Disconnect$/), 20000, 'connection to the simulator');
async function simulator({ names, init } = {}) {
  const app = await start(profile({ projectDir: checklistProject(names) }), { init });
  const status = await app.page.evaluate(() => window.kineticNative.invoke('simulator.start'));
  must(status.state === 'running', `the simulator did not start: ${status.error?.text ?? status.state}`);
  await connected(app.page);
  const d = await driver(status.port);
  await sleep(1500);
  return { app, p: app.page, d };
}
const PAGE_STOP = '.op-stop:not(.connbar-stop), .tc-stop';
async function pageStop(p, label) {
  await nav(p, label);
  if (label === 'Shooter & Vision' && !(await find(p, PAGE_STOP))) await click(p, 'main button', /OpModes/);
}
async function stopsOn(label) {
  const { p, d } = await simulator();
  await pageStop(p, label);
  if (label === 'OpMode Control') {
    // The whole run by hand once.
    await click(p, `.ds-item[data-op="${OPMODE}"]`);
    await click(p, '.ds-btn-init');
    await d.until('INIT');
    await click(p, '.ds-btn-start');
    await d.until('RUNNING');
  } else await d.run();
  await sleep(1500);
  // A running OpMode brings up the TeleOp tab, which has no OpMode card.
  if (label === 'Dashboard') await click(p, 'main [role="tab"]', /^Setup/);
  await click(p, PAGE_STOP, /STOP/, `STOP on ${label}`);
  await d.until('STOPPED');
}
async function doubleStop() {
  const { app, p, d } = await simulator();
  await nav(p, 'OpMode Control');
  await d.run();
  await click(p, '.ds-btn-stop', /./, 'STOP', { count: 2 });
  await d.until('STOPPED');
  await sleep(1500);
  const bad = (await toasts(p)).filter((t) => /error|failed|did not/i.test(t));
  must(!bad.length && !app.errors.length, `after the double click: ${bad[0] ?? app.errors[0]}`);
  await d.run();
}
/** `lost`: the simulator ends, as a link that drops; else the person presses Disconnect. */
async function stopDisconnected(lost = false) {
  const { app, p, d } = await simulator();
  const sent = [];
  const cdp = await p.createCDPSession();
  await cdp.send('Network.enable');
  cdp.on('Network.webSocketFrameSent', (e) => sent.push(e.response.payloadData));
  await nav(p, 'OpMode Control');
  await d.run();
  if (lost) await p.evaluate(() => window.kineticNative.invoke('simulator.stop'));
  else await click(p, '.connbar button', /^Disconnect$/);
  await sleep(lost ? 6000 : 1500);
  const heard = async () => [...(await toasts(p)), ...(await dialogs(p)), ...(await texts(p, '.ds-why, [role="status"], [role="alert"]'))];
  for (const label of ['OpMode Control', 'Drive Tuning']) {
    await nav(p, label);
    // The page's own STOP first; the one in the connection bar where the page has none.
    const stop = (await find(p, PAGE_STOP, /STOP/)) ?? (await find(p, '.connbar-stop, .connbar-stop-off', /STOP/));
    must(stop, `no STOP on ${label}`);
    if (await stop.evaluate((e) => e.disabled)) continue;
    // Only what the click brings counts: the messages that are up close first, and the page's own words are noted.
    await p.evaluate(() => document.querySelectorAll('.toast-close').forEach((b) => b.click()));
    await sleep(800);
    const before = await heard();
    sent.length = 0;
    await stop.click();
    await sleep(1500);
    must(!sent.some((f) => /"(opmode|testStop)"/.test(f)), `${label}: STOP sent ${sent}`);
    const said = (await heard()).filter((s) => !before.includes(s));
    must(said.some((s) => /not connected|disconnected|Driver Station/i.test(s)), `${label}: STOP is on, and the click says nothing about a robot that it cannot reach`);
  }
  must(!app.errors.length, `page error: ${app.errors[0]}`);
  if (!lost) must(d.state === 'RUNNING', `the OpMode did not stay RUNNING: ${d.state}`);
}

// ------------------------------------------------------------------------------------------------ pictures
/** Gives one OpMode a long name between the robot and the page, and lets a picture inject robot values. */
function renameInPage(real, shown) {
  const Real = window.WebSocket;
  window.WebSocket = class extends Real {
    constructor(...a) {
      super(...a);
      window.__socket = this;
    }
    send(data) {
      super.send(typeof data === 'string' && real ? data.replaceAll(shown, real) : data);
    }
    set onmessage(fn) {
      super.onmessage = fn && ((e) => fn(real && typeof e.data === 'string' ? new MessageEvent('message', { data: e.data.replaceAll(`"${real}"`, `"${shown}"`) }) : e));
    }
  };
}
const shoot = async (p, name) => {
  await sleep(1000);
  await p.screenshot({ path: path.join(OUT, `${slug(name)}.png`) });
  console.log(`PICTURE ${name}`);
};
const long = (n) => 'Blue Alliance Far Side Specimen Cycle Then Park'.slice(0, n).trim().padEnd(n, 'x');

async function pictureMessages() {
  const { p } = await simulator({ init: { fn: renameInPage, args: ['', ''] } });
  await p.setViewport({ width: 1000, height: 640 });
  await nav(p, 'OpMode Control');
  const warnings = ['Expansion Hub 2 is not responding. Check the name in the Driver Station.', 'Control Hub: low battery'];
  await p.evaluate((w) => window.__socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ t: 'values', ts: 1e12, v: { 'Robot/HubWarnings': w } }) })), warnings);
  await click(p, 'button.toast-more', /./, '"Show all"');
  await shoot(p, 'show all messages, small window');
}
async function pictureNarrow() {
  const { p } = await simulator();
  await nav(p, 'OpMode Control');
  for (const width of [320, 360, 400]) {
    await p.setViewport({ width, height: 700 });
    await sleep(500);
    const wide = await p.evaluate(() => [...document.querySelectorAll('main, main *')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowX) && e.querySelector('.ds-page') && e.scrollWidth > e.clientWidth).map((e) => `${e.scrollWidth} in ${e.clientWidth} px`));
    must(!wide.length, `OpMode Control scrolls sideways at ${width} px: ${wide.join(', ')}`);
    await shoot(p, `OpMode Control ${width} px wide`);
  }
}
async function pictureZoomed() {
  const name = long(45);
  const { p, d } = await simulator({ init: { fn: renameInPage, args: [OPMODE, name] } });
  await nav(p, 'OpMode Control');
  await d.run();
  // A 1000 by 640 window at 150 percent.
  await p.setViewport({ width: 667, height: 427, deviceScaleFactor: 1.5 });
  await shoot(p, 'OpMode Control small window at 150 percent, running');
}
async function pictureTestDay(n) {
  const name = long(n);
  const { p, d } = await simulator({ names: [name], init: { fn: renameInPage, args: [OPMODE, name] } });
  await nav(p, 'Test Day');
  d.send('init', OPMODE);
  await d.until('INIT');
  await shoot(p, `Test Day START, ${n} character OpMode name`);
}
async function pictureSideBar() {
  const app = await start(profile());
  const p = app.page;
  if (!(await find(p, '.app-body.nav-collapsed'))) await click(p, '.nav-collapse-btn');
  const cdp = await p.createCDPSession();
  for (const theme of ['dark', 'light']) {
    // The browser takes the forced palette from the color scheme, not from the app's mode: both are set.
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }, { name: 'prefers-color-scheme', value: theme }] });
    const now = await p.evaluate(() => document.documentElement.dataset.theme);
    if ((theme === 'light') !== /light|paper/.test(now)) await click(p, 'button', /^Switch to the (light|dark) mode$/);
    // The name says the palette that is in the picture, whatever the browser emulates.
    const palette = await p.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('div'));
      probe.style.background = 'Canvas';
      const [r, g, b] = getComputedStyle(probe).backgroundColor.match(/[\d.]+/g).map(Number);
      probe.remove();
      return r + g + b < 384 ? 'dark' : 'light';
    });
    await shoot(p, `collapsed side bar, forced colors, ${theme} mode in the ${palette} palette`);
  }
}

// ------------------------------------------------------------------------------------------------ the list
const checks = [
  ['save again: unsaved edit, newer file from git', () => saveAgain({ names: [A], edited: true, byGit: true })],
  [
    'save all again: two files, newer files from git',
    // One with an unsaved edit, one without: the two are asked about in one question.
    () => saveAgain({ names: [A, B], edited: true, byGit: true }),
  ],
  ['save again: newer file as a plain write', () => saveAgain({ names: [A], edited: false, byGit: false })],
  ['save again: file deleted again during the next question', deletedAgain],
  ['conflict: the file is named and not called saved', conflictNamed],
  ['conflict: resolved, the new version loads and the message goes', conflictResolved],
  ['conflict: with unsaved edits, nothing is overwritten or lost', conflictEdited],
  ['conflict: a half-written file that gets whole leaves no message', halfWritten],
  [
    'saved results: Enter twice keeps them',
    () =>
      keeps(async (p) => {
        await p.keyboard.press('Enter');
        await sleep(150);
        await p.keyboard.press('Enter');
      }),
  ],
  [
    'saved results: Space twice keeps them',
    () =>
      keeps(async (p) => {
        await p.keyboard.press('Space');
        await sleep(150);
        await p.keyboard.press('Space');
      }),
  ],
  ['saved results: Enter held 0.6 s keeps them', () => keeps((p) => hold(p, 600))],
  ['saved results: Enter held 2 s keeps them', () => keeps((p) => hold(p, 2000))],
  [
    'saved results: click Delete, then Enter, keeps them',
    () =>
      keeps(async (p, q) => {
        await click(p, '[role="dialog"] button', new RegExp(`^Delete ${q.label.replace(/[()]/g, '\\$&')}$`));
        await p.keyboard.press('Enter');
      }),
  ],
  ['saved results: Tab to the confirm button and Enter deletes them', deletes],
  [
    'saved data: unwritable, a message says so',
    async () => {
      const app = await blockedChange();
      await until(() => saysCannot(app.page), 25000, 'message that the data cannot be saved');
    },
  ],
  ['saved data: writable again, the change is saved and the message goes', savedAgain],
  ['saved data: closed while unwritable, the change is there after a restart', closeBlocked],
  ['saved data: full disk, the message says what closing does, and room saves the change', fullDisk],
  [
    'saved data: after a restart, what was saved is there',
    async () => {
      // Without waiting for the message: this one is about what is on disk.
      const blocked = await blockedChange();
      await sleep(10000);
      for (const name of COPIES) fs.rmdirSync(path.join(blocked.data, name));
      await until(() => copyHasPass(blocked), 20000, 'result in the copy once it can be written');
      const app = await restart(blocked);
      must(Object.values(await stored(app.page)).some(hasResults), 'the Test Day result is gone');
    },
  ],
  ...['Drive Tuning', 'OpMode Control', 'Dashboard', 'Autos & Field', 'Test Day', 'Shooter & Vision'].map((label) => [`STOP on ${label} ends another OpMode`, () => stopsOn(label)]),
  [
    'STOP on any further page ends another OpMode',
    async () => {
      const { p, d } = await simulator();
      const done = ['Drive Tuning', 'OpMode Control', 'Dashboard', 'Autos & Field', 'Test Day', 'Shooter & Vision'];
      const labels = (await texts(p, 'nav.nav .nav-item .nav-label')).filter((l) => !done.includes(l));
      must(labels.length, 'no side menu entries');
      const without = [];
      const bad = [];
      for (const label of labels) {
        await d.run();
        await nav(p, label);
        const stop = await find(p, PAGE_STOP, /STOP/);
        if (!stop) without.push(label);
        else {
          await click(p, PAGE_STOP, /STOP/);
          await d.until('STOPPED').catch(() => bad.push(label));
        }
        d.send('stop');
        await d.until('STOPPED');
      }
      console.log(`NOTE no STOP of its own on: ${without.join(', ')}`);
      must(!bad.length, `STOP did not end the OpMode on: ${bad.join(', ')}`);
    },
  ],
  ['STOP: a double click does no harm', doubleStop],
  ['STOP: disconnected, it sends nothing and says so or is off', () => stopDisconnected()],
  ['STOP: link lost, it sends nothing and says so or is off', () => stopDisconnected(true)],
];
const pictures = [
  ['show all messages', pictureMessages],
  ['OpMode Control narrow', pictureNarrow],
  ['OpMode Control at 150 percent', pictureZoomed],
  ['Test Day START 30', () => pictureTestDay(30)],
  ['Test Day START 45', () => pictureTestDay(45)],
  ['collapsed side bar', pictureSideBar],
];

async function cleanUp(name, failed) {
  for (const [i, app] of apps.entries()) {
    if (failed && alive(app.child) && app.page) {
      await Promise.race([app.page.screenshot({ path: path.join(OUT, `FAIL-${slug(name)}-${i}.png`) }).catch(() => {}), sleep(10000)]);
    }
    killTree(app.child);
    app.browser?.disconnect();
    if (failed) {
      fs.writeFileSync(path.join(OUT, `FAIL-${slug(name)}-${i}.txt`), `${app.out}\n${app.errors.join('\n')}`);
      const logs = path.join(app.data, 'logs');
      if (fs.existsSync(logs)) fs.cpSync(logs, path.join(OUT, `FAIL-${slug(name)}-${i}-logs`), { recursive: true, force: true });
    }
  }
  apps = [];
}
async function runOne(name, fn) {
  let timer;
  try {
    await Promise.race([fn(), new Promise((_, no) => (timer = setTimeout(() => no(new Error(`not done after ${CASE_LIMIT_MS / 1000} s`)), CASE_LIMIT_MS)))]);
    return null;
  } catch (e) {
    return String(e.message || e).replace(/\s+/g, ' ').slice(0, 600);
  } finally {
    clearTimeout(timer);
  }
}

let passed = 0;
let failed = 0;
for (const [list, isPicture] of [[checks, false], [pictures, true]]) {
  for (const [name, fn] of list.filter(([n]) => n.includes(only))) {
    const why = await runOne(name, fn);
    await cleanUp(name, !!why).catch((e) => console.log(`NOTE cleanup: ${e.message}`));
    if (why) console.log(`FAIL ${name}: ${why}`);
    else if (!isPicture) console.log(`PASS ${name}`);
    if (why) failed++;
    else if (!isPicture) passed++;
  }
}
console.log(`${passed} passed, ${failed} failed`);
// A check that ran out of time can still have timers and sockets.
process.exit(failed || !(passed || only) ? 1 : 0);
