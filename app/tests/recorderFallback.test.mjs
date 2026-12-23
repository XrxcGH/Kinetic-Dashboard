// A recording whose file fails in the middle (robot/recorder.ts, 1.9.14): no line is lost between the file and the copy
// in memory, and the message never claims more than what was written.  The desktop app is a stand-in.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const toasts = (globalThis.__toasts = []);
const downloads = (globalThis.__downloads = []);
/** The desktop app's recorder: `append` and `stop` are set per test. */
const rec = {};
let tmp;
let M;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-rec-'));
  const out = path.join(tmp, 'bundle.cjs');
  const g = globalThis;
  const ls = new Map();
  g.window = g;
  g.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => void ls.set(k, String(v)), removeItem: (k) => void ls.delete(k) };
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.addEventListener = () => {};
  g.removeEventListener = () => {};
  g.document ??= { addEventListener() {}, removeEventListener() {}, documentElement: { style: { setProperty() {} }, dataset: {} } };
  g.kineticNative = {
    invoke: async (channel, ...args) => (channel.startsWith('recorder.') ? rec[channel.slice(9)](...args) : null),
    on: () => () => {},
  };
  await build({
    entryPoints: [path.join(APP, 'src/robot/recorder.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        name: 'stubs',
        setup(b) {
          b.onResolve({ filter: /components[\\/]toast(\.tsx)?$/ }, () => ({ path: 'toast', namespace: 'stub' }));
          b.onResolve({ filter: /lib[\\/]files$/ }, () => ({ path: 'files', namespace: 'stub' }));
          b.onLoad({ filter: /^toast$/, namespace: 'stub' }, () => ({
            contents: `export const notify = (text, kind, o = {}) => globalThis.__toasts.push({ text, kind, title: o.title });
export const notifyError = (p, e) => globalThis.__toasts.push({ text: p + e, kind: 'err' });`,
            loader: 'js',
          }));
          b.onLoad({ filter: /^files$/, namespace: 'stub' }, () => ({
            contents: `export const fileStamp = () => 'x'; export const browserDownload = (name, text) => globalThis.__downloads.push({ name, text });`,
            loader: 'js',
          }));
        },
      },
    ],
  });
  M = createRequire(import.meta.url)(out);
});
beforeEach(() => {
  toasts.length = 0;
  downloads.length = 0;
});
after(() => tmp && fs.rmSync(tmp, { recursive: true, force: true }));

const labels = (lines) => lines.map((l) => JSON.parse(l).mark?.label).filter(Boolean);

test('a write that fails loses no line, also the ones flushed while it was failing', async () => {
  const disk = [];
  let fail = null;
  let failed = false;
  rec.start = async (name) => ({ file: `/data/recordings/${name}.jsonl` });
  rec.append = async (lines) => {
    if (failed) throw new Error('ENOSPC');
    if (!fail) return void disk.push(...lines);
    await fail;
    failed = true;
    throw new Error("Error invoking remote method 'recorder.append': Error: ENOSPC: no space left on device");
  };
  rec.stop = async () => ({ file: '/data/recordings/run.jsonl', bytes: 1, lines: disk.length });

  await M.startRecording('run');
  M.addMark({ kind: 'note', label: 'a' });
  await wait(600);
  assert.deepEqual(labels(disk), ['a']);
  let release;
  fail = new Promise((r) => (release = r));
  M.addMark({ kind: 'note', label: 'b' });
  await wait(600);
  M.addMark({ kind: 'note', label: 'c' });
  await wait(600);
  release();
  await wait(50);
  M.addMark({ kind: 'note', label: 'd' });
  await M.stopRecording();

  assert.deepEqual(labels(disk), ['a']);
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].name, 'run-part2.jsonl');
  assert.deepEqual(labels(downloads[0].text.trim().split('\n')), ['b', 'c', 'd']);
  assert.match(toasts[0].text, /\(ENOSPC: no space left on device\)\. The first part is in run\.jsonl\./);
  const end = toasts.at(-1);
  assert.equal(end.title, 'Recording saved in two parts');
  assert.match(end.text, new RegExp(`The first ${disk.length} lines are in run\\.jsonl\\. The rest \\(3 lines\\) was downloaded as run-part2\\.jsonl`));
});

test('fewer lines on disk than captured is never reported as saved', async () => {
  rec.start = async (name) => ({ file: `/data/recordings/${name}.jsonl` });
  rec.append = async () => {};
  rec.stop = async () => ({ file: '/data/recordings/run.jsonl', bytes: 1, lines: 1 });
  await M.startRecording('run');
  M.addMark({ kind: 'note', label: 'a' });
  M.addMark({ kind: 'note', label: 'b' });
  await M.stopRecording();
  assert.equal(toasts.at(-1).title, 'Recording incomplete');
  assert.equal(toasts.at(-1).kind, 'warn');
  assert.match(toasts.at(-1).text, /Only 1 of \d lines were written to run\.jsonl/);
});

test('a recording that wrote every line is saved', async () => {
  let n = 0;
  rec.start = async (name) => ({ file: `/data/recordings/${name}.jsonl` });
  rec.append = async (lines) => void (n += lines.length);
  rec.stop = async () => ({ file: '/data/recordings/run.jsonl', bytes: 1, lines: n });
  await M.startRecording('run');
  await M.stopRecording();
  assert.equal(toasts.at(-1).title, 'Recording saved');
  assert.equal(downloads.length, 0);
});
