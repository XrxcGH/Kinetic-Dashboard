// When neither the storage copy nor its second file can be written, the person is told while Kinetic runs: once for each
// outage, and the message goes away when a write works again.
// Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { pageStorage } from '../electron/lib/pageStorage.ts';
import { APP, setupDom } from './solo/dom.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-storagenotsaved-'));
const listeners = {};
let failingNow = false;
let D;
let M;
before(async () => {
  D = await setupDom('storagenotsaved', [
    `export { ToastHost } from './src/components/toast.tsx';`,
    `export { watchStorageSave } from './src/lib/storageCopyNotice.ts';`,
  ], {
    beforeLoad: (win) => {
      globalThis.MutationObserver = win.MutationObserver;
      win.kineticNative = {
        on: (channel, fn) => ((listeners[channel] = fn), () => {}),
        invoke: async () => failingNow,
      };
    },
  });
  M = D.M;
});
after(() => {
  D?.cleanup();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('main says it once when no file can be written, and takes it back when one can', async () => {
  const said = [];
  const main = pageStorage({ dir: tmp, ask: () => false, usedBefore: true, log() {}, failing: (on) => said.push(on) });
  const id = main.load(null, {}).id;
  let seq = 0;
  const change = async () => {
    main.save({ id, seq: ++seq, changed: { 'kinetic.page': `p${seq}` } });
    await main.flush();
  };
  await change();
  // A folder under each name: neither can be replaced.
  const names = ['page-storage.json', 'page-storage-2.json'].map((f) => path.join(tmp, f));
  const block = () => names.forEach((f) => (fs.rmSync(f, { force: true }), fs.mkdirSync(f)));
  const free = (f) => fs.rmSync(f, { recursive: true, force: true });
  block();
  await change();
  assert.deepEqual(said, [], 'one failure can be another program for a moment');
  await change();
  await change();
  await change();
  assert.deepEqual(said, [true]);
  free(names[1]); // the second file works again
  await change();
  assert.deepEqual(said, [true, false]);
  free(names[0]);
  await change();
  block();
  await change();
  await change();
  assert.deepEqual(said, [true, false, true], 'a new outage');
  names.forEach(free);
  await change();
  assert.deepEqual(said, [true, false, true, false]);
});

const wait = (ms = 60) => M.act(async () => new Promise((r) => setTimeout(r, ms)));
const tell = async (failing) => {
  await M.act(async () => listeners['pageStorage.saveProblem'](failing));
  await wait(600);
};

// The two places that connect the parts above: main sends the news to the page, and the app listens for it.
test('main sends it to every window, and the app starts to listen', async () => {
  const bundle = path.join(tmp, 'ipc.cjs');
  const src = (p) => JSON.stringify(path.resolve(APP, p).replace(/\\/g, '/'));
  await build({
    stdin: {
      contents: `export * from ${src('electron/ipc/pageStorage.ts')}; export { setMainWindow } from ${src('electron/windowRef.ts')};`,
      resolveDir: APP,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: bundle,
    logLevel: 'silent',
    plugins: [
      {
        name: 'electron-stub',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'electron-stub' }));
          b.onLoad({ filter: /.*/, namespace: 'electron-stub' }, () => ({
            contents: 'module.exports = globalThis.__kineticElectron;',
            loader: 'js',
          }));
        },
      },
    ],
  });
  const dir = fs.mkdtempSync(path.join(tmp, 'ipc-'));
  const sent = [];
  let load;
  const win = { isDestroyed: () => false, webContents: { send: (...a) => sent.push(a) } };
  globalThis.__kineticElectron = {
    app: { isPackaged: true, getPath: () => dir },
    ipcMain: { on: (_channel, fn) => (load = fn) },
    BrowserWindow: { getAllWindows: () => [win] },
  };
  const main = createRequire(import.meta.url)(bundle);
  main.setMainWindow(win);
  main.registerPageStorage();
  const e = { sender: win.webContents };
  load(e, null, {});
  const id = e.returnValue.id;
  for (const f of ['page-storage.json', 'page-storage-2.json']) fs.mkdirSync(path.join(dir, f), { recursive: true });
  for (let seq = 1; seq <= 2; seq++) {
    main.pageStorageHandlers['pageStorage.save']({ id, seq, changed: { 'kinetic.page': `p${seq}` } });
    await main.flushPageStorage();
  }
  assert.deepEqual(sent, [['pageStorage.saveProblem', true]]);
  assert.equal(main.pageStorageHandlers['pageStorage.saveProblem'](), true);
  delete globalThis.__kineticElectron;

  // App cannot run here: its start-up effect is read.
  assert.match(fs.readFileSync(path.resolve(APP, 'src/App.tsx'), 'utf8'), /^ {4}watchStorageSave\(\);$/m);
});

test('the page shows one message that stays until a write works', async () => {
  failingNow = true; // it failed before this page listened
  const ui = await D.mount(M.createElement(M.ToastHost));
  const stop = M.watchStorageSave();
  await wait();
  const toasts = () => [...D.win.document.querySelectorAll('.toast')].filter((t) => /Your changes may not be saved/.test(t.textContent) && !/leav|out/.test(t.className));
  assert.equal(toasts().length, 1);
  assert.match(toasts()[0].textContent, /Kinetic cannot write to its data folder.*Export what you want to keep/);
  await tell(true);
  assert.equal(toasts().length, 1);
  await tell(false);
  assert.equal(toasts().length, 0);
  await ui.unmount();
  stop();
});