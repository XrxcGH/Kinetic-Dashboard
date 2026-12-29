// settings.json (electron/ipc/settings.ts): a damaged file is kept under another name and reported, and a file that
// cannot be read is never written over.  Runs the real module on a temporary data folder, with a stand-in for Electron.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const real = { readFileSync: fs.readFileSync, renameSync: fs.renameSync };
const realRename = fs.promises.rename;
let tmp;
let bundle;
let S;
let dir;
let n = 0;

before(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-settings-')));
  bundle = path.join(tmp, 'bundle.cjs');
  await build({
    entryPoints: [path.join(APP, 'electron/ipc/settings.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: bundle,
    logLevel: 'silent',
    plugins: [
      {
        name: 'electron-stub',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'electron-stub' }));
          b.onLoad({ filter: /.*/, namespace: 'electron-stub' }, () => ({
            // Each start keeps its own folder and messages: the retry of an earlier test's failed save never reaches this one's.
            contents: 'const dir = globalThis.__kineticUserData, sent = globalThis.__kineticSent; module.exports = { app: { getPath: () => dir }, BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: (channel, payload) => sent.push([channel, payload]) } }] } };',
            loader: 'js',
          }));
        },
      },
    ],
  });
});
/** Kinetic starts again on the same data folder. */
const restart = () => {
  delete require.cache[require.resolve(bundle)];
  S = require(bundle);
};
const reset = () => {
  Object.assign(fs, real);
  fs.promises.rename = realRename;
};
beforeEach(() => {
  reset();
  globalThis.__kineticSent = [];
  dir = globalThis.__kineticUserData = path.join(tmp, `u${++n}`);
  fs.mkdirSync(dir, { recursive: true });
  restart();
});
after(() => {
  reset();
  delete globalThis.__kineticUserData;
  delete globalThis.__kineticSent;
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const file = () => path.join(dir, 'settings.json');
const raw = () => JSON.parse(real.readFileSync(file(), 'utf8'));
/** The mark that the page has not answered yet. */
const MARK = 'askPageForSettings';
const saved = () => (({ [MARK]: _, ...values }) => values)(raw());
const lock = () => {
  fs.readFileSync = (f, ...a) => {
    if (String(f) === file()) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    return real.readFileSync(f, ...a);
  };
};

test('settings are saved, in order, and leave no temporary file', async () => {
  assert.deepEqual(S.getSettings(), {});
  assert.equal(S.settingsProblem(), null, 'a first start is not a problem');
  await Promise.all([S.setSettings({ a: 1, b: 2 }), S.setSettings({ a: 3, b: undefined })]);
  assert.deepEqual(saved(), { a: 3 });
  assert.deepEqual(fs.readdirSync(dir), ['settings.json']);
  restart();
  assert.deepEqual(S.getSettings(), { a: 3 });
});

for (const [what, text] of [['cut short', '{"autoDownload": fal'], ['empty', ''], ['not an object', '[1]']]) {
  test(`a damaged file (${what}) is kept as a copy and reported once`, async () => {
    fs.writeFileSync(file(), text);
    assert.deepEqual(S.getSettings(), {});
    await S.setSettings({ theme: 'light' });
    const kept = fs.readdirSync(dir).filter((f) => /^settings\.damaged-\d{8}-\d{6}\.json$/.test(f));
    assert.equal(kept.length, 1);
    assert.equal(real.readFileSync(path.join(dir, kept[0]), 'utf8'), text);
    assert.deepEqual(saved(), { theme: 'light' });
    const said = S.settingsProblem();
    assert.ok(said.includes(kept[0]), said);
    assert.equal(S.settingsProblem(), null);
  });
}

test('a file saved by Notepad with a byte order mark is read, not called damaged', () => {
  fs.writeFileSync(file(), '\uFEFF{"a":1}');
  assert.deepEqual(S.getSettings(), { a: 1 });
  assert.equal(S.settingsProblem(), null);
});

test('a locked file is never written over, and the changes go into it once it is free', async () => {
  fs.writeFileSync(file(), '{"autoDownload":false,"theme":"dark"}');
  lock();
  assert.deepEqual(S.getSettings(), {});
  assert.equal(S.settingsProblem(), null, 'one message says it: the save problem');
  assert.match(S.settingsHandlers['app.settingsSaveProblem'](), /could not be read/);
  await assert.rejects(S.setSettings({ theme: 'light' }), /could not be read/);
  assert.equal(S.getSettings().theme, 'light', 'the change counts meanwhile');
  assert.deepEqual(saved(), { autoDownload: false, theme: 'dark' });
  assert.deepEqual(fs.readdirSync(dir), ['settings.json'], 'not renamed either');
  reset();
  await S.flushSettings();
  assert.deepEqual(saved(), { autoDownload: false, theme: 'light' });
  assert.equal(S.settingsProblem(), null);
});

test('the message about a blocked file at the start goes away once the file can be read, also without a change', async (t) => {
  fs.writeFileSync(file(), '{"theme":"dark","updateAutoDownload":false}');
  lock();
  const timer = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...a) => timer(fn, ms >= 5000 ? 20 : ms, ...a));
  const back = [];
  S.onSettingsBack(() => back.push(S.getSettings().updateAutoDownload));
  assert.equal(S.settingsProblem(), null);
  assert.equal(problems().length, 1);
  assert.match(problems()[0], /could not be read: .*Kinetic tries again\. .*closing Kinetic loses/);
  assert.doesNotMatch(problems()[0], /restart Kinetic/);
  reset();
  await until(() => problems().length > 1);
  assert.deepEqual([problems().length, problems()[1]], [2, null]);
  assert.deepEqual(back, [false], 'main reads its own settings again');
  assert.equal(real.readFileSync(file(), 'utf8'), '{"theme":"dark","updateAutoDownload":false}', 'nothing to write');
});

test('a damaged file that cannot be renamed is not written over', async () => {
  fs.writeFileSync(file(), '{"a":');
  fs.renameSync = () => {
    throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
  };
  await assert.rejects(S.setSettings({ b: 1 }), /could not be read/);
  assert.equal(real.readFileSync(file(), 'utf8'), '{"a":');
});

test('a file that is damaged and locked at the start gets the page\'s settings back, and is reported, once it is free', async () => {
  for (const readable of [true, false]) {
    restart();
    for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f));
    fs.writeFileSync(file(), '{"a":');
    if (!readable) lock();
    fs.renameSync = () => {
      throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    };
    const back = [];
    S.onSettingsBack(() => back.push(S.getSettings().competitionMode));
    assert.deepEqual(S.getSettings(), {});
    S.restoreSettings({ competitionMode: true, projectDir: 'C:/robot', theme: 'dark', uiScale: 1.2 });
    assert.equal(S.settingsProblem(), null, 'the save problem says it meanwhile');
    await assert.rejects(S.setSettings({ theme: 'light', uiScale: undefined }), /could not be read/);
    reset();
    await S.flushSettings();
    await S.flushSettings();
    assert.deepEqual(saved(), { theme: 'light', competitionMode: true, projectDir: 'C:/robot' });
    assert.equal(back.at(-1), true);
    assert.match(S.settingsProblem(), /was damaged.*settings\.damaged-/);
  }
});

// ---------------------------------------------------------------- a file that cannot be written

const refuse = () => {
  fs.promises.rename = async () => {
    throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
  };
};
const problems = () => globalThis.__kineticSent.map(([channel, p]) => (assert.equal(channel, 'app.settingsSaveProblem'), p));
const until = async (ok) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 25));
};

test('a save that fails is reported once, tried again by itself, and the report ends when it works', async (t) => {
  fs.writeFileSync(file(), '{"competitionMode":false}');
  refuse();
  const timer = globalThis.setTimeout;
  const waits = [];
  // The retries (5 s and more) run at once; the short waits inside one save stay.
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...a) => {
    if (ms >= 5000) waits.push(ms);
    return timer(fn, ms >= 5000 ? 0 : ms, ...a);
  });
  await assert.rejects(S.setSettings({ competitionMode: true }), /read-only/);
  assert.equal(problems().length, 1);
  assert.match(problems()[0], /settings\.json could not be saved: it is read-only, or another program has it open\. .*closing Kinetic loses/);
  assert.equal(S.settingsHandlers['app.settingsSaveProblem'](), problems()[0], 'for a page that starts later');
  await until(() => waits.length >= 2);
  assert.deepEqual(waits.slice(0, 2), [5000, 10_000]);
  assert.equal(problems().length, 1, 'said once, not at every try');
  assert.deepEqual(saved(), { competitionMode: false });
  reset();
  await until(() => problems().length > 1);
  assert.equal(problems()[1], null);
  assert.deepEqual(saved(), { competitionMode: true }, 'without another change');
  assert.equal(S.settingsHandlers['app.settingsSaveProblem'](), null);
});

test('a later change that is not saved either is said again, also when the file could not even be read; a retry and the window position say nothing', async () => {
  fs.writeFileSync(file(), '{"competitionMode":false}');
  refuse();
  await assert.rejects(S.setSettings({ gridSize: 8 }));
  await assert.rejects(S.setSettings({ competitionMode: true }));
  assert.equal(problems().length, 2);
  assert.equal(problems()[1], problems()[0]);
  await assert.rejects(S.flushSettings());
  await assert.rejects(S.setSettings({ windowBounds: {} }, true));
  assert.equal(problems().length, 2);
  reset();
  await S.flushSettings();
  assert.equal(problems().at(-1), null);

  globalThis.__kineticSent = [];
  restart();
  lock();
  await assert.rejects(S.setSettings({ competitionMode: true }));
  await assert.rejects(S.setSettings({ competitionMode: false }));
  assert.equal(problems().length, 2);
  assert.match(problems()[0], /could not be read: .*closing Kinetic loses/);
});

test('the last try at quit saves, never fails, and does not wait for a disk that does not answer', async () => {
  refuse();
  await assert.rejects(S.setSettings({ a: 1 }));
  await S.flushSettingsAtQuit();
  reset();
  await S.flushSettingsAtQuit();
  assert.deepEqual(saved(), { a: 1 });
  fs.promises.rename = () => new Promise(() => {});
  void S.setSettings({ a: 2 });
  const t0 = Date.now();
  await S.flushSettingsAtQuit();
  assert.ok(Date.now() - t0 < 5000);
});

test('settings of a wrong type fall back to their defaults, and the file is kept as a copy and reported', async () => {
  const text = '{"projectDir":5,"recentProjects":["C:/a",7],"cornerRadius":null,"competitionMode":true,"later":{"x":1}}';
  fs.writeFileSync(file(), text);
  assert.deepEqual(S.getSettings(), { competitionMode: true, later: { x: 1 } });
  const kept = fs.readdirSync(dir).filter((f) => f.startsWith('settings.damaged-'));
  assert.equal(kept.length, 1);
  assert.equal(real.readFileSync(path.join(dir, kept[0]), 'utf8'), text);
  assert.ok(S.settingsProblem().includes(kept[0]));
  await S.setSettings({ a: 1 });
  restart();
  assert.deepEqual(S.getSettings(), { competitionMode: true, later: { x: 1 }, a: 1 });
  assert.equal(S.settingsProblem(), null, 'not again at the next start');
});

test('Kinetic ends before the page has given the settings back: the next start still asks for them', async () => {
  const page = { competitionMode: true, updateAutoDownload: false };
  for (const text of [null, '{"competitionMode":true,"upd', '{"competitionMode":"yes","updateAutoDownload":"no"}']) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir);
    if (text) fs.writeFileSync(file(), text);
    for (let i = 0; i < 2; i++) {
      restart();
      await S.setSettings({ lastRunVersion: '1.0.0' }); // what each start saves by itself
      assert.equal(S.settingsBlocked(), true, 'the choices are not known yet');
      assert.deepEqual(S.getSettings(), { lastRunVersion: '1.0.0' });
    }
    restart();
    assert.deepEqual(S.restoreSettings(page), { lastRunVersion: '1.0.0', ...page });
    assert.equal(S.settingsBlocked(), false);
    if (text) assert.match(S.settingsProblem(), /kept as settings\.damaged-/, 'said, since the first start could not');
    else assert.equal(S.settingsProblem(), null);
    await S.flushSettings();
    assert.deepEqual(raw(), { lastRunVersion: '1.0.0', ...page });
    restart();
    await S.setSettings({ competitionMode: undefined });
    assert.deepEqual(S.restoreSettings(page), { lastRunVersion: '1.0.0', updateAutoDownload: false }, 'only once');
  }
});

test('a new install keeps no mark once the page has answered, and an older version that kept it in the page changes nothing', async () => {
  await S.setSettings({ lastRunVersion: '1.0.0' });
  assert.deepEqual(raw(), { lastRunVersion: '1.0.0', [MARK]: true });
  S.restoreSettings({});
  await S.flushSettings();
  assert.deepEqual(raw(), { lastRunVersion: '1.0.0' });
  fs.rmSync(file());
  restart();
  assert.deepEqual(S.restoreSettings({ [MARK]: true, theme: 'dark' }), { theme: 'dark' });
  await S.flushSettings();
});

test('after a damaged file the page gives back what it still has, once, and the message names the settings that are lost', async () => {
  const page = { competitionMode: true, projectDir: 'C:/robot', cornerRadius: 'round', lastRunVersion: '1.0.0', updateDownloaded: { version: '1.0.0' } };
  // Cut in half: only what the page still has comes back.
  fs.writeFileSync(file(), '{"competitionMode":true,"projectDir":"C:/ro');
  assert.deepEqual(S.getSettings(), {});
  await S.setSettings({ theme: 'dark' });
  assert.deepEqual(S.restoreSettings({ ...page, theme: 'light' }), { theme: 'dark', competitionMode: true, projectDir: 'C:/robot' });
  assert.match(S.settingsProblem(), /may be back to their defaults\. Check them in Settings, above all Competition mode, Download updates automatically, and Beta updates\./);
  await S.flushSettings();
  assert.deepEqual(saved(), { theme: 'dark', competitionMode: true, projectDir: 'C:/robot' });
  await S.setSettings({ projectDir: undefined });
  assert.deepEqual(S.restoreSettings(page), { theme: 'dark', competitionMode: true }, 'only once: a setting taken out later stays out');
  // A healthy file is never filled in.
  restart();
  assert.deepEqual(S.restoreSettings(page), { theme: 'dark', competitionMode: true });

  // Values of a wrong type: named, unless the page had a good one.  The same file makes one copy, however often it is read.
  const copies = () => fs.readdirSync(dir).filter((f) => f.startsWith('settings.damaged-')).length;
  for (const f of fs.readdirSync(dir)) if (f.startsWith('settings.damaged-')) fs.rmSync(path.join(dir, f));
  fs.writeFileSync(file(), '{"competitionMode":"yes","projectDir":5,"uiScale":"big","updateBeta":"on"}');
  for (let i = 0; i < 3; i++) {
    restart();
    S.getSettings();
    if (i === 2) S.restoreSettings({ projectDir: 'C:/robot' });
    assert.equal(copies(), 1);
  }
  assert.match(S.settingsProblem(), /are back to their defaults: Competition mode, UI scale, Beta updates\. Check them in Settings\. The damaged file is kept as settings\.damaged-/);
  await S.flushSettings();
});

test('a setting that the page saved before it gave its copy back is not called lost', async () => {
  const start = async (page) => {
    restart();
    S.getSettings();
    await S.setSettings({ theme: 'light', uiScale: 1.25 }); // the page mirrors these two by itself
    S.restoreSettings(page);
    await S.flushSettings();
    return S.settingsProblem();
  };
  fs.writeFileSync(file(), '{"theme":5,"uiScale":"big","updateBeta":"on"}');
  assert.match(await start({}), /are back to their defaults: Beta updates\. Check them/);
  fs.writeFileSync(file(), '{"theme":5,"uiScale":"big","updateBeta":"on"}');
  assert.match(await start({ updateBeta: true }), /^The settings file was damaged\. The damaged file is kept as settings\.damaged-/, 'nothing is lost');
  restart();
  fs.writeFileSync(file(), '{"theme":5,"uiScale":"big"}');
  assert.match(S.settingsProblem(), /back to their defaults: Mode, UI scale\./, 'by their names in Settings');
});

test('a setting that the page saved with its default is called lost', async () => {
  fs.writeFileSync(file(), '{"theme":5,"uiScale":"big"}');
  S.getSettings();
  await S.setSettings({ theme: 'light', uiScale: 1 }); // the page had no scale of its own
  S.restoreSettings({});
  assert.match(S.settingsProblem(), /back to their defaults: UI scale\./);
  await S.flushSettings();
});

test('Kinetic ends right after it set the damaged file aside: the next start still says so', () => {
  fs.writeFileSync(file(), '{"theme":"dark","upd');
  S.getSettings(); // nothing is saved before the end
  restart();
  assert.deepEqual(S.restoreSettings({ theme: 'light' }), { theme: 'light' });
  assert.match(S.settingsProblem() ?? '', /kept as settings\.damaged-/);
  assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith('settings.damaged-')).length, 1);
});
