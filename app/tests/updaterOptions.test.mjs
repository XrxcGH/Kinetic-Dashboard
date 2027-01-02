// The updater follows the person's choices also when settings.json was damaged: they come back from the page after the
// updater started, and count before its first check.  Runs the real module with stand-ins for Electron and its updater.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STUBS = {
  electron: 'module.exports = { app: { getPath: () => globalThis.__kineticUserData, getVersion: () => "1.0.0", getAppPath: () => ".", isPackaged: false, on() {} }, shell: {}, ipcMain: {}, dialog: {}, BrowserWindow: { getAllWindows: () => [] } };',
  'electron-updater': 'const { EventEmitter } = require("node:events"); module.exports = { autoUpdater: Object.assign(new EventEmitter(), { setFeedURL() {}, checkForUpdates: async () => null, downloads: 0, async downloadUpdate() { this.downloads++; } }) };',
};
let tmp;
let U;
let out;
let n = 0;
const read = fs.readFileSync;
/** Kinetic starts with this settings.json (null: none); blocked: another program has it open. */
function start(text, blocked = false) {
  const dir = (globalThis.__kineticUserData = path.join(tmp, `u${++n}`));
  const file = path.join(dir, 'settings.json');
  fs.mkdirSync(dir);
  if (text != null) fs.writeFileSync(file, text);
  fs.readFileSync = (f, ...a) => {
    if (blocked && String(f) === file) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    return read(f, ...a);
  };
  const require = createRequire(import.meta.url);
  delete require.cache[require.resolve(out)];
  // As on Windows: a Mac downloads nothing by itself before codesign has answered.
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...real, value: 'win32' });
  try {
    U = require(out);
    U.initUpdater();
  } finally {
    Object.defineProperty(process, 'platform', real);
  }
}
const status = () => U.updateHandlers['update.status']();
before(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-updater-')));
  out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: { contents: "export { initUpdater, updateHandlers } from './electron/updater.ts'; export { autoUpdater } from 'electron-updater'; export { getSettings, restoreSettings, flushSettings } from './electron/ipc/settings.ts';", resolveDir: APP, loader: 'ts' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: out,
    logLevel: 'silent',
    plugins: [{
      name: 'stubs',
      setup(b) {
        b.onResolve({ filter: /^electron(-updater)?$/ }, (a) => ({ path: a.path, namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: STUBS[a.path], loader: 'js' }));
      },
    }],
  });
  process.env.KINETIC_UPDATE_URL = 'http://localhost:9/';
});
after(() => {
  fs.readFileSync = read;
  delete process.env.KINETIC_UPDATE_URL;
  delete globalThis.__kineticUserData;
  // the updater can still write its log
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('after a damaged settings file, automatic downloads stay off and beta updates stay on', async () => {
  start('{"updateAutoDownload":fal');
  const now = () => (({ autoDownload, allowPrerelease }) => ({ autoDownload, allowPrerelease }))(U.updateHandlers['update.status']());
  assert.deepEqual(now(), { autoDownload: false, allowPrerelease: false }, 'nothing downloads before the page has answered');
  U.restoreSettings({ updateAutoDownload: false, updateBeta: true });
  assert.equal(U.getSettings().updateAutoDownload, false);
  assert.deepEqual(now(), { autoDownload: false, allowPrerelease: true });
  await U.flushSettings();
});

test('while settings.json is blocked nothing downloads by itself; once it is read, the saved choice counts', async () => {
  for (const [text, downloads] of [['{"updateAutoDownload":false}', 0], ['{"updateAutoDownload":true}', 1], ['{"theme":"dark"}', 1]]) {
    start(text, true);
    assert.equal(status().autoDownload, false, 'the choice is not known yet');
    U.autoUpdater.emit('update-available', { version: '1.0.1' });
    assert.equal(status().state.kind, 'available', 'it still checks');
    assert.equal(U.autoUpdater.downloads, 0);
    fs.readFileSync = read;
    U.getSettings();
    assert.equal(status().autoDownload, !!downloads, text);
    assert.equal(U.autoUpdater.downloads, downloads, text);
    await U.flushSettings();
  }
});

test('a choice made while settings.json is blocked counts at once', async () => {
  start('{"updateAutoDownload":true}', true);
  U.updateHandlers['update.setOptions']({ autoDownload: false });
  U.autoUpdater.emit('update-available', { version: '1.0.1' });
  fs.readFileSync = read;
  U.getSettings();
  assert.equal(status().autoDownload, false);
  assert.equal(U.autoUpdater.downloads, 0);
  await U.flushSettings();
});

test('a damaged or missing file: an update found before the page answers downloads only when the choice allows it', async () => {
  for (const text of ['{"updateAutoDownload":fal', null])
    for (const [copy, downloads] of [[{ updateAutoDownload: false }, 0], [{ updateAutoDownload: true }, 1], [{ theme: 'dark' }, 1], [{}, 1]]) {
      start(text);
      U.autoUpdater.emit('update-available', { version: '1.0.1' });
      assert.equal(status().state.kind, 'available');
      U.restoreSettings(copy);
      assert.equal(status().autoDownload, !!downloads, `${text} ${JSON.stringify(copy)}`);
      assert.equal(U.autoUpdater.downloads, downloads);
      await U.flushSettings();
    }
});

test('a new install without a settings file downloads automatically', () => {
  start(null);
  U.restoreSettings({});
  assert.equal(status().autoDownload, true);
});
