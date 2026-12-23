// lib/steadyInterval.ts: work that stays on time while the window is minimized, when Chromium runs the page's own timers
// once a minute.  In the desktop app the main process (window.wait, electron/ipc/window.ts) wakes the page too.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { APP } from './solo/dom.mjs';

async function load(bridge) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-steady-'));
  const outfile = path.join(tmp, 'b.cjs');
  await build({ entryPoints: [path.join(APP, 'src/lib/steadyInterval.ts')], bundle: true, platform: 'node', format: 'cjs', outfile, alias: { '@shared': path.join(APP, 'shared') }, logLevel: 'error' });
  globalThis.window = { kineticNative: bridge };
  try {
    return createRequire(import.meta.url)(outfile);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

test('the main process keeps the pace when the page does not, and both end with the stop', async (t) => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  t.after(() => mock.timers.reset());
  const waits = [];
  const { steadyInterval, WAKE_MS } = await load({ invoke: (ch, ms) => (waits.push([ch, ms]), new Promise((r) => setTimeout(r, ms))), on: () => () => {} });
  let n = 0;
  const stop = steadyInterval(() => n++, 60_000);
  for (let i = 0; i < 8; i++) {
    mock.timers.tick(WAKE_MS);
    await settle();
  }
  assert.equal(n, 8);
  assert.deepEqual(waits[0], ['window.wait', WAKE_MS]);
  stop();
  const asked = waits.length;
  mock.timers.tick(120_000);
  await settle();
  assert.deepEqual([n, waits.length], [8, asked]);
});

test('in a browser, or when the main process does not answer, the interval works alone', async (t) => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  t.after(() => mock.timers.reset());
  for (const bridge of [undefined, { invoke: () => Promise.reject(new Error('no')), on: () => () => {} }]) {
    const { steadyInterval } = await load(bridge);
    let n = 0;
    const stop = steadyInterval(() => n++, 100);
    await settle();
    mock.timers.tick(500);
    assert.equal(n, 5);
    stop();
  }
});

test('the main process waits 50 to 1000 ms and nothing else; the window keeps its background throttling', () => {
  const read = (f) => fs.readFileSync(path.join(APP, f), 'utf8');
  assert.match(read('electron/ipc/window.ts'), /'window\.wait': \(ms\) => \{\s*if \(typeof ms !== 'number' \|\| !\(ms >= 50 && ms <= 1000\)\) throw/);
  // With it off, a minimized window never counts as hidden, and the runs that end when it is hidden would go on.
  assert.doesNotMatch(read('electron/main.ts'), /backgroundThrottling/);
});