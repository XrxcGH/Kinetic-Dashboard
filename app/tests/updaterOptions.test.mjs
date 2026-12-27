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
  'electron-updater': 'const { EventEmitter } = require("node:events"); module.exports = { autoUpdater: Object.assign(new EventEmitter(), { setFeedURL() {}, checkForUpdates: async () => null }) };',
};
let tmp;
let U;
before(async () => {
  tmp = globalThis.__kineticUserData = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-updater-')));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: { contents: "export { initUpdater, updateHandlers } from './electron/updater.ts'; export { getSettings, restoreSettings, flushSettings } from './electron/ipc/settings.ts';", resolveDir: APP, loader: 'ts' },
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
  U = createRequire(import.meta.url)(out);
});
after(() => {
  delete process.env.KINETIC_UPDATE_URL;
  delete globalThis.__kineticUserData;
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test('after a damaged settings file, automatic downloads stay off and beta updates stay on', async () => {
  fs.writeFileSync(path.join(tmp, 'settings.json'), '{"updateAutoDownload":fal');
  U.initUpdater();
  const now = () => (({ autoDownload, allowPrerelease }) => ({ autoDownload, allowPrerelease }))(U.updateHandlers['update.status']());
  assert.deepEqual(now(), { autoDownload: true, allowPrerelease: false });
  U.restoreSettings({ updateAutoDownload: false, updateBeta: true });
  assert.equal(U.getSettings().updateAutoDownload, false);
  assert.deepEqual(now(), { autoDownload: false, allowPrerelease: true });
  await U.flushSettings();
});
