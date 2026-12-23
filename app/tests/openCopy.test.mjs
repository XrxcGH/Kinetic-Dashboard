// Whether the open Kinetic still answers (electron/lib/openCopy.ts), with real files and no Electron.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { openCopyAnswer, openCopyIsSilent } from '../electron/lib/openCopy.ts';

const LONG = 20_000;
const runs = () => true;
const folder = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kin-open-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const quick = (fn) => {
  const start = performance.now();
  const r = fn();
  assert.ok(performance.now() - start < LONG / 2, 'it did not wait');
  return r;
};

/** An open copy in a thread of its own; `busy` holds its main loop that long. */
async function openCopy(t, dir, busy = 0) {
  const url = new URL('../electron/lib/openCopy.ts', import.meta.url).href;
  const w = new Worker(
    `const { workerData: d, parentPort } = require('node:worker_threads');
     import(d.url).then((m) => {
       m.openCopyAnswer(d.dir).start();
       setInterval(() => {}, 1000);
       parentPort.postMessage('up');
       const end = Date.now() + d.busy;
       while (Date.now() < end);
     });`,
    { eval: true, workerData: { url, dir, busy } },
  );
  await new Promise((resolve, reject) => w.once('message', resolve).once('error', reject));
  return w;
}

test('no open copy: not silent, no wait, and no file written', (t) => {
  const dir = folder(t);
  assert.equal(quick(() => openCopyIsSilent(dir, { silentMs: LONG, runs })), false);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('an open copy that answers is not silent, also when it is busy for a moment', async (t) => {
  for (const busy of [0, 700]) {
    const dir = folder(t);
    const w = await openCopy(t, dir, busy);
    assert.equal(quick(() => openCopyIsSilent(dir, { silentMs: LONG, runs })), false);
    await w.terminate();
  }
});

test('a frozen copy is silent; another data folder is not affected', (t) => {
  // This thread waits inside openCopyIsSilent, so its own answer never comes: as in a frozen Kinetic.
  const dir = folder(t);
  const answer = openCopyAnswer(dir);
  answer.start();
  t.after(() => answer.stop());
  assert.equal(openCopyIsSilent(dir, { silentMs: 300, runs }), true);
  assert.equal(openCopyIsSilent(folder(t), { silentMs: 300, runs }), false);
});

test('a copy that took its promise back (closing, or in a question) is not silent, and can promise again', (t) => {
  const dir = folder(t);
  const answer = openCopyAnswer(dir);
  answer.start();
  answer.stop();
  assert.equal(quick(() => openCopyIsSilent(dir, { silentMs: LONG, runs })), false);
  answer.start();
  t.after(() => answer.stop());
  assert.equal(openCopyIsSilent(dir, { silentMs: 300, runs }), true);
});

test('a crash leaves files that never block a start', (t) => {
  const dir = folder(t);
  openCopyAnswer(dir).start();
  fs.writeFileSync(path.join(dir, 'open-copy-ask'), '');
  assert.equal(quick(() => openCopyIsSilent(dir, { silentMs: LONG, runs: () => false })), false);
  let looks = 0;
  assert.equal(openCopyIsSilent(dir, { silentMs: 100, runs: () => ++looks === 1 }), false, 'it ended during the wait');
  openCopyAnswer(dir).stop(); // the next copy, once it holds the lock
  assert.equal(fs.existsSync(path.join(dir, 'open-copy')), false);
});

test('Windows: a lock file that nobody holds is a copy that ended', { skip: process.platform !== 'win32' }, (t) => {
  const dir = folder(t);
  openCopyAnswer(dir).start();
  assert.equal(quick(() => openCopyIsSilent(dir, { silentMs: LONG })), false, 'no lock file');
  fs.writeFileSync(path.join(dir, 'lockfile'), '');
  assert.equal(quick(() => openCopyIsSilent(dir, { silentMs: LONG })), false, 'left by a power loss');
});

test('macOS and Linux: the promise names its process, not only its ID', { skip: process.platform === 'win32' }, (t) => {
  const dir = folder(t);
  const answer = openCopyAnswer(dir);
  answer.start();
  t.after(() => answer.stop());
  assert.equal(openCopyIsSilent(dir, { silentMs: 300 }), true, 'this process runs');
  fs.writeFileSync(path.join(dir, 'open-copy'), `${process.pid}\nThu Jan  1 00:00:00 2026 /Applications/Other`);
  assert.equal(quick(() => openCopyIsSilent(dir, { silentMs: LONG })), false, 'the ID belongs to another process now');
});

test('main.ts promises only once the page is up, and not while it waits in a question or closes', () => {
  const main = fs.readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8');
  assert.match(main, /if \(mayRun && !manyCopies\) answer\.stop\(\); \/\/ a promise that a crash left/);
  assert.match(main, /if \(!manyCopies\) win\.webContents\.once\('did-finish-load', \(\) => answer\.start\(\)\);/);
  assert.match(main, /answer\.stop\(\);[^\n]*\n\s*const r = dialog\.showMessageBoxSync\(/);
  assert.match(main, /holdQuitFor\(\s*app,\s*\(\) => \{\s*if \(mayRun && !manyCopies\) answer\.stop\(\);/);
});
