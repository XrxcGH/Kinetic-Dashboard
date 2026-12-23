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
            contents: 'module.exports = { app: { getPath: () => globalThis.__kineticUserData } };',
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
const reset = () => Object.assign(fs, real);
beforeEach(() => {
  reset();
  dir = globalThis.__kineticUserData = path.join(tmp, `u${++n}`);
  fs.mkdirSync(dir, { recursive: true });
  restart();
});
after(() => {
  reset();
  delete globalThis.__kineticUserData;
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const file = () => path.join(dir, 'settings.json');
const saved = () => JSON.parse(real.readFileSync(file(), 'utf8'));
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
  assert.match(S.settingsProblem(), /could not be read/);
  await assert.rejects(S.setSettings({ theme: 'light' }), /could not be read/);
  assert.equal(S.getSettings().theme, 'light', 'the change counts meanwhile');
  assert.deepEqual(saved(), { autoDownload: false, theme: 'dark' });
  assert.deepEqual(fs.readdirSync(dir), ['settings.json'], 'not renamed either');
  reset();
  await S.flushSettings();
  assert.deepEqual(saved(), { autoDownload: false, theme: 'light' });
  assert.equal(S.settingsProblem(), null);
});

test('a damaged file that cannot be renamed is not written over', async () => {
  fs.writeFileSync(file(), '{"a":');
  fs.renameSync = () => {
    throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
  };
  await assert.rejects(S.setSettings({ b: 1 }), /could not be read/);
  assert.equal(real.readFileSync(file(), 'utf8'), '{"a":');
});
