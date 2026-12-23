// The installed electron-updater with Kinetic's UpdateController, a feed on this computer, and an unsigned installer:
// it downloads, never installs on quit, and installs on "Restart and update".  Only starting the installer is faked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { compareVersions } from '../shared/semver.ts';
import { UpdateController } from '../electron/lib/updateLogic.ts';

const require = createRequire(import.meta.url);
// Under plain Node, "electron" is only the path of the program: its network requests go through node:http here.
const electronFile = require.resolve('electron');
const electron = { net: { request: ({ session: _session, ...options }) => http.request(options) }, session: { fromPartition: () => ({}) }, autoUpdater: { emit() {} } };
require.cache[electronFile] = { id: electronFile, filename: electronFile, loaded: true, exports: electron };
const { NsisUpdater } = require('electron-updater');
const { ElectronHttpExecutor } = require('electron-updater/out/electronHttpExecutor');
/** A feed with version 1.0.1, and an updater of version 1.0.0 that uses it. */
async function setUp(t, { sha512 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-updater-'));
  const installer = Buffer.from('an unsigned installer');
  const sum = sha512 ?? crypto.createHash('sha512').update(installer).digest('base64');
  const name = 'Kinetic-1.0.1-setup.exe';
  const yml = `version: 1.0.1\nfiles:\n  - url: ${name}\n    sha512: ${sum}\n    size: ${installer.length}\npath: ${name}\nsha512: ${sum}\nreleaseDate: '2026-12-01T00:00:00.000Z'\n`;
  const server = http.createServer((req, res) => {
    const file = new URL(req.url, 'http://x').pathname;
    if (/^\/latest(-mac|-linux)?\.yml$/.test(file)) res.end(yml); // electron-updater asks for the name of the system it runs on
    else if (file === `/${name}`) res.end(installer);
    else res.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${server.address().port}/`;
  // As electron-builder writes it for an unsigned build: no publisherName.
  fs.writeFileSync(path.join(dir, 'app-update.yml'), `provider: github\nowner: o\nrepo: r\nupdaterCacheDirName: kinetic-updater\n`);
  const quitHandlers = [];
  let quits = 0;
  const updater = new NsisUpdater(null, {
    version: '1.0.0',
    name: 'Kinetic',
    isPackaged: true,
    appUpdateConfigPath: path.join(dir, 'app-update.yml'),
    userDataPath: dir,
    baseCachePath: dir,
    whenReady: async () => {},
    relaunch() {},
    quit: () => quits++,
    onQuit: (f) => quitHandlers.push(f),
  });
  updater.httpExecutor = new ElectronHttpExecutor();
  updater.logger = null;
  updater.disableWebInstaller = true;
  updater.disableDifferentialDownload = true;
  updater.setFeedURL({ provider: 'generic', url });
  const installs = [];
  updater.doInstall = (o) => {
    installs.push({ file: path.basename(updater.installerPath), isSilent: o.isSilent, isForceRunAfter: o.isForceRunAfter });
    return true;
  };
  const kinds = [];
  let settled;
  const done = new Promise((r) => (settled = r));
  const controller = new UpdateController(updater, {
    currentVersion: '1.0.0',
    supported: true,
    unsupportedReason: null,
    feed: url,
    logFile: 'updater.log',
    autoDownload: true,
    allowPrerelease: false,
    lastChecked: null,
    now: () => 1,
    compareVersions,
    log: () => {},
    onChange: (s) => {
      kinds.push(s.state.kind);
      if (s.state.kind !== 'checking' && s.state.kind !== 'available' && s.state.kind !== 'downloading') settled(s.state); // any end, so nothing waits forever
    },
  });
  return { controller, done, installs, kinds, quit: () => quitHandlers.forEach((f) => f(0)), quits: () => quits };
}

test('an unsigned update from the custom feed downloads, waits, and installs only on Restart and update', async (t) => {
  const { controller, done, installs, kinds, quit, quits } = await setUp(t);
  await controller.check(false);
  const state = await done;
  assert.equal(state.kind, 'downloaded', JSON.stringify(state));
  assert.equal(state.version, '1.0.1');
  assert.ok(kinds.includes('checking') && kinds.includes('downloading'));
  quit();
  assert.deepEqual(installs, [], 'closing Kinetic installs nothing');
  assert.equal(controller.restartAndInstall(), true);
  assert.deepEqual(installs, [{ file: 'Kinetic-1.0.1-setup.exe', isSilent: true, isForceRunAfter: true }]);
  await new Promise((r) => setImmediate(r));
  assert.equal(quits(), 1, 'Kinetic quits for the installer');
});

test('a damaged download is refused', async (t) => {
  const { controller, done, installs } = await setUp(t, { sha512: crypto.createHash('sha512').update('another file').digest('base64') });
  await controller.check(true);
  const state = await done;
  assert.equal(state.kind, 'error');
  assert.match(state.message, /sha512 checksum mismatch/);
  assert.equal(controller.restartAndInstall(), false);
  assert.deepEqual(installs, []);
});
