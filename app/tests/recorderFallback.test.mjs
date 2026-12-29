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
import { unloadQuestion } from '../electron/lib/unloadQuestion.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const toasts = (globalThis.__toasts = []);
const downloads = (globalThis.__downloads = []);
/** The desktop app's recorder: `append` and `stop` are set per test. */
const rec = {};
let tmp;
let M;
let out;
const listeners = [];
/** Recordings whose camera video files were closed. */
const closed = [];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-rec-'));
  out = path.join(tmp, 'bundle.cjs');
  const g = globalThis;
  const ls = new Map();
  g.window = g;
  g.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => void ls.set(k, String(v)), removeItem: (k) => void ls.delete(k) };
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.addEventListener = (type, cb) => void listeners.push([type, cb]);
  g.removeEventListener = () => {};
  g.document ??= { addEventListener() {}, removeEventListener() {}, documentElement: { style: { setProperty() {} }, dataset: {} } };
  g.kineticNative = {
    invoke: async (channel, ...args) => (channel === 'recorderVideo.close' ? void closed.push(args[0]) : channel.startsWith('recorder.') ? rec[channel.slice(9)](...args) : null),
    on: () => () => {},
  };
  await build({
    stdin: { contents: "export * from './src/robot/recorder'; export { useRobot } from './src/robot/store';", resolveDir: APP, loader: 'ts' },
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
            contents: `export const fileStamp = () => 'x'; export const browserDownload = (name, text) => globalThis.__downloads.push({ name, text }); export const saveTextFile = async (name, text) => (globalThis.__downloads.push({ name, text }), globalThis.__saveTo ?? null);`,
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
  M.useRobot.setState({ values: { 'Arm/angle': 12 } });
  release();
  await wait(50);
  M.addMark({ kind: 'note', label: 'd' });
  // the rest goes to a second file by itself
  const part2 = [];
  rec.start = async (name) => ({ file: `/data/recordings/${name}.jsonl` });
  rec.append = async (lines) => void part2.push(...lines);
  rec.stop = async () => ({ file: '/data/recordings/run-part2.jsonl', bytes: 1, lines: part2.length });
  await M.stopRecording();
  M.useRobot.setState({ values: {} });

  assert.deepEqual(labels(disk), ['a']);
  // The second part opens on its own: the robot's state comes first, at the time of its first line.
  const rows = part2.map((l) => JSON.parse(l));
  const first = rows.findIndex((r) => r.mark);
  assert.deepEqual(rows.slice(0, first).map((r) => r.m.t), ['topics', 'values']);
  assert.deepEqual(rows[first - 1].m.v, { 'Arm/angle': 12 });
  assert.ok(rows.slice(0, first).every((r) => r.lt === rows[first].lt));
  assert.deepEqual(labels(part2), ['b', 'c', 'd']);
  assert.equal(downloads.length, 0, 'nobody is asked for a place');
  assert.equal(M.useRecorder.getState().memory.length, 0, 'the file is listed, not a second copy');
  assert.match(toasts[0].text, /\(ENOSPC: no space left on device\)\. The first part is in run\.jsonl\./);
  const end = toasts.at(-1);
  assert.equal(end.title, 'Recording saved in two parts');
  assert.match(end.text, new RegExp(`The first ${disk.length} lines are in run\\.jsonl\\. The rest \\(5 lines\\) is in run-part2\\.jsonl`));
});

for (const saveTo of ['/usb/run.jsonl', null]) {
  test(`the second file cannot be written either: Kinetic asks for a place (${saveTo ? 'saved' : 'canceled'})`, async () => {
    globalThis.__saveTo = saveTo;
    const before = M.useRecorder.getState().memory.length;
    rec.start = async (name) => ({ file: `/data/recordings/${name}.jsonl` });
    rec.append = async () => { throw new Error('ENOSPC'); };
    rec.stop = async () => ({ file: '/data/recordings/run.jsonl', bytes: 0, lines: 0 });
    await M.startRecording('run');
    await wait(50);
    M.addMark({ kind: 'note', label: 'a' });
    await M.stopRecording();
    assert.deepEqual(labels(downloads[0].text.trim().split('\n')), ['a']);
    assert.equal(toasts.at(-1).title, saveTo ? 'Recording saved' : 'Recording not saved');
    assert.equal(M.useRecorder.getState().memory.length, before + (saveTo ? 0 : 1), 'kept in the list only when no file has it');
  });
}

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

test('a recording that a page left open is closed and reported when the page starts again', async () => {
  rec.stop = async () => null;
  await M.finishLeftRecording();
  assert.equal(toasts.length, 0, 'an ordinary start says nothing');
  const saves = M.useRecorder.getState().savedCount;
  rec.stop = async () => ({ file: '/data/recordings/run.jsonl', bytes: 384117, lines: 900 });
  await M.finishLeftRecording();
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].title, 'Recording ended early');
  assert.match(toasts[0].text, /restarted.*run\.jsonl/);
  assert.deepEqual(closed, ['/data/recordings/run.jsonl']);
  assert.equal(M.useRecorder.getState().savedCount, saves + 1, 'the list of recordings refreshes');
});

test('desktop app: a recording that is only in memory counts as unsaved until it is exported', async () => {
  const unsaved = () => M.recordingUnsaved(M.useRecorder.getState());
  for (const m of M.useRecorder.getState().memory) M.markExported(m.name);
  assert.equal(unsaved(), false);
  globalThis.__saveTo = null;
  rec.start = async (name) => ({ file: `/data/recordings/${name}.jsonl` });
  rec.append = async () => {};
  rec.stop = async () => ({ file: '/data/recordings/late.jsonl', bytes: 0, lines: 0 });
  await M.startRecording('late');
  await wait(50);
  assert.equal(unsaved(), false, 'its file has it');
  rec.append = async () => { throw new Error('ENOSPC'); };
  M.addMark({ kind: 'note', label: 'a' });
  await wait(600);
  assert.equal(unsaved(), true, 'it still runs, in memory');
  await M.stopRecording();
  assert.equal(unsaved(), true, 'no file has it');
  M.markExported(M.useRecorder.getState().memory[0].name);
  assert.equal(unsaved(), false);
});

test('the question before closing says what is lost', () => {
  assert.match(unloadQuestion(true, false, false).message, /recording/);
  assert.doesNotMatch(unloadQuestion(true, false, false).detail, /Test Day/);
  assert.match(unloadQuestion(true, true, false).detail, /Test Day results/, 'one question says all of it');
  assert.match(unloadQuestion(false, true, false).message, /Test Day results/);
  assert.match(unloadQuestion(false, true, false).detail, /Export report.*Code Editor/);
  assert.match(unloadQuestion(false, false, false).detail, /Ctrl\+S/);
  assert.match(unloadQuestion(false, false, true).detail, /⌘S/);
});

test('in a browser, leaving the page asks first only while a recording runs', async () => {
  const require = createRequire(import.meta.url);
  const bridge = globalThis.kineticNative;
  delete globalThis.kineticNative;
  delete require.cache[require.resolve(out)];
  listeners.length = 0;
  try {
    const B = require(out);
    const leave = () => {
      let asked = false;
      for (const [type, cb] of listeners) if (type === 'beforeunload') cb({ preventDefault: () => (asked = true) });
      return asked;
    };
    const asked = [leave()];
    await B.startRecording('run');
    asked.push(leave());
    await B.stopRecording();
    asked.push(leave());
    assert.deepEqual(asked, [false, true, false]);
  } finally {
    globalThis.kineticNative = bridge;
  }
});

test('desktop app: when the usual folder cannot be used, the recording goes to a file in another one', async () => {
  for (const m of M.useRecorder.getState().memory) M.markExported(m.name);
  const other = [];
  const started = [];
  rec.start = async (name, spare) => {
    started.push([name, !!spare]);
    if (!spare) throw new Error('Kinetic cannot use the folder /data/recordings');
    return { file: `/other/${name}.jsonl` };
  };
  rec.append = async (lines) => void other.push(...lines);
  rec.stop = async () => ({ file: '/other/run.jsonl', bytes: 1, lines: other.length });
  await M.startRecording('run');
  M.addMark({ kind: 'note', label: 'a' });
  await wait(600);
  assert.deepEqual(started, [['run', false], ['run', true]]);
  assert.deepEqual(labels(other), ['a'], 'on disk while it runs, so a shutdown does not lose it');
  assert.equal(M.recordingUnsaved(M.useRecorder.getState()), false);
  assert.match(toasts[0].text, /cannot use the folder \/data\/recordings\. The recording goes to \/other\/run\.jsonl instead\./);
  await M.stopRecording();
  assert.equal(toasts.at(-1).title, 'Recording saved');
});

test('desktop app: a file that fails in the middle goes on in another folder, with no line lost', async () => {
  const parts = { usual: [], other: [] };
  let at = 'usual';
  let fail = false;
  rec.start = async (name, spare) => {
    at = spare ? 'other' : 'usual';
    return { file: `/${at}/${name}.jsonl` };
  };
  rec.append = async (lines) => {
    if (fail && at === 'usual') throw new Error('EIO: i/o error');
    parts[at].push(...lines);
  };
  rec.stop = async () => ({ file: `/${at}/run.jsonl`, bytes: 1, lines: parts[at].length });
  await M.startRecording('run');
  M.addMark({ kind: 'note', label: 'a' });
  await wait(600);
  fail = true;
  M.addMark({ kind: 'note', label: 'b' });
  await wait(600);
  assert.deepEqual([labels(parts.usual), labels(parts.other)], [['a'], ['b']]);
  assert.equal(M.recordingUnsaved(M.useRecorder.getState()), false);
  M.addMark({ kind: 'note', label: 'c' });
  await M.stopRecording();
  assert.deepEqual(labels(parts.other), ['b', 'c']);
  assert.equal(toasts.at(-1).title, 'Recording saved in two parts');
  assert.match(toasts.at(-1).text, /The rest \(3 lines\) is in run/);
});

test('camera video was on, but the recording is in the other folder: both messages say there is no video', async () => {
  M.useRobot.setState({ hello: { t: 'hello', ts: 0, robot: {}, cameras: [{ name: 'Front', url: '/cam' }] } });
  for (const video of [true, false]) {
    toasts.length = 0;
    let n = 0;
    rec.start = async (name, spare) => {
      if (!spare) throw new Error('Kinetic cannot use the folder /data/recordings');
      return { file: `/other/${name}.jsonl` };
    };
    rec.append = async (lines) => void (n += lines.length);
    rec.stop = async () => ({ file: '/other/run.jsonl', bytes: 1, lines: n });
    await M.startRecording('run', { video });
    await M.stopRecording();
    assert.equal(/It has no camera video, which is only saved in the usual folder\./.test(toasts[0].text), video);
    assert.equal(/It has no camera video\./.test(toasts.at(-1).text), video);
  }
  M.useRobot.setState({ hello: null });
});
