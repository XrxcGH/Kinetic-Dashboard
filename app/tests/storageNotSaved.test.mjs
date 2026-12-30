// When neither the storage copy nor its second file can be written, the person is told while Kinetic runs: once for each
// outage, and the message goes away when a write works again.
// Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pageStorage } from '../electron/lib/pageStorage.ts';
import { setupDom } from './solo/dom.mjs';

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