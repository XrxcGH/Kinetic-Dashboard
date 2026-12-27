// Unsaved Code Editor text survives a Windows sign-out or shutdown, which closes Kinetic without a question: it is on disk
// a second after the change, and the next start offers it (pages/editor/drafts.ts and editorStore.ts, electron/ipc/drafts.ts).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { APP, setupDom } from '../solo/dom.mjs';

const FILE = path.resolve('/p/Drive.java');
const disk = new Map([[FILE, { text: 'class Drive {}\r\n', modified: 1000 }]]);
const events = {};
let tmp;
let H;
/** The latest start of Kinetic. */
let D;
/** Every start: cleaned up at the end, since a cleanup ends the process a second later. */
const runs = [];

const bridge = {
  invoke: async (channel, ...args) => {
    if (channel.startsWith('drafts.')) return structuredClone(await H.draftHandlers[channel](...structuredClone(args)));
    const f = disk.get(args[0]);
    if (channel === 'fs.readText' && !f) throw new Error('no file ' + args[0]);
    if (channel === 'fs.stat') return f ? { size: 1, modified: f.modified, dir: false } : null;
    if (channel === 'fs.readText') return f.text;
    if (channel === 'fs.writeText') return void disk.set(args[0], { text: args[1], modified: 3000 });
    return null;
  },
  on: (channel, cb) => ((events[channel] = cb), () => {}),
};

before(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-drafts-')));
  const out = path.join(tmp, 'main.cjs');
  await build({
    entryPoints: [path.join(APP, 'electron/ipc/drafts.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    logLevel: 'silent',
    plugins: [
      {
        name: 'electron-stub',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: `exports.app = { getPath: () => ${JSON.stringify(tmp)} };`, loader: 'js' }));
        },
      },
    ],
  });
  H = createRequire(import.meta.url)(out);
});
after(() => {
  for (const d of runs) d?.cleanup();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** A new start of Kinetic on the same data folder. */
async function start() {
  const run = runs.length + 1; // an earlier run is over: nothing it still does counts
  let win;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    get: () => win,
    set: (w) => {
      win = w;
      if (w) w.kineticNative = { ...bridge, invoke: (...a) => (run === runs.length ? bridge.invoke(...a) : new Promise(() => {})) };
    },
  });
  runs.push(null);
  D = runs[run - 1] = await setupDom('drafts', [
    `export * as store from './src/pages/editor/editorStore.ts';`,
    `export * as drafts from './src/pages/editor/drafts.ts';`,
    `export { DialogHost } from './src/components/Modal.tsx';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
  ]);
  await D.mount([D.M.createElement(D.M.DialogHost, { key: 'd' }), D.M.createElement(D.M.ToastHost, { key: 't' })]);
  return D.M;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const onDisk = () => (fs.existsSync(path.join(tmp, 'code-drafts.json')) ? JSON.parse(fs.readFileSync(path.join(tmp, 'code-drafts.json'), 'utf8')) : []);
/** Waits until this many files are kept (the test machine may be slow). */
async function kept(n) {
  for (let i = 0; i < 250 && onDisk().length !== n; i++) await wait(20);
}
/** What typing does: the text, the unsaved mark, and the edit count. */
function typeText(S, text) {
  S.docs.get(S.normPath(FILE)).draft = text;
  S.patchFile(FILE, { dirty: true });
  S.useEditor.setState((s) => ({ edits: s.edits + 1 }));
}
/** Waits for the question (React draws it when an act ends). */
async function dialog(M) {
  for (let i = 0; i < 250 && !document.querySelector('.modal button'); i++) await M.act(async () => wait(20));
}
async function answer(M, label, root = path.resolve('/p')) {
  let done;
  await M.act(async () => {
    done = M.store.askDrafts(root);
  });
  await dialog(M);
  const text = document.body.textContent;
  const b = [...document.querySelectorAll('.modal button')].find((x) => x.textContent.trim() === label);
  assert.ok(b, 'no button in: ' + document.body.innerHTML.slice(0, 1500));
  await M.act(async () => {
    b.click();
    await done;
  });
  return text;
}

test('unsaved text is on disk soon after a change, goes away with a save, and comes back at the next start', async () => {
  let M = await start();
  let S = M.store;
  await M.act(async () => S.openFile(FILE));
  await M.act(async () => typeText(S, 'class Drive { int a; }\n'));
  await M.act(async () => kept(1));
  const [{ at, ...copy }] = onDisk();
  assert.deepEqual(copy, { path: FILE, text: 'class Drive { int a; }\n', crlf: true, mtime: 1000 });
  assert.ok(Math.abs(Date.now() - at) < 60_000, 'the time of the change');
  await M.act(async () => S.saveFile(FILE));
  await M.act(async () => kept(0));
  assert.deepEqual(onDisk(), [], 'saved: nothing to keep');

  // Windows says that it signs out: written at once, and nothing else happens in this run.
  await M.act(async () => typeText(S, 'class Drive { int b; }\n'));
  await M.act(async () => {
    events['window.sessionEnding'](null);
    await kept(1);
  });
  assert.equal(onDisk()[0].text, 'class Drive { int b; }\n');

  M = await start();
  S = M.store;
  await M.act(async () => M.drafts.offerDrafts());
  assert.match(document.body.textContent, /Kinetic closed before your changes to Drive\.java were saved, and kept a copy/);
  // Closed again without an answer: still there.
  await H.dropAnsweredDrafts();
  assert.equal(onDisk().length, 1);

  assert.match(await answer(M, 'Bring back'), /Bring back unsaved changes\?/);
  assert.equal(S.currentText(FILE), 'class Drive { int b; }\n');
  assert.equal(S.useEditor.getState().open[0].dirty, true);
  assert.match(disk.get(FILE).text, /int a;/, 'nothing is saved by itself');
  assert.equal(document.querySelectorAll('.toast:not(.leaving)').length, 0, 'the offer is answered');
  await M.act(async () => S.saveFile(FILE));
  assert.equal(disk.get(FILE).text, 'class Drive { int b; }\r\n');
  await M.act(async () => kept(0));
  assert.deepEqual(onDisk(), [], 'saved: nothing to keep');
});

test('closing Kinetic after its question drops the text that was not saved', async () => {
  const M = await start();
  const S = M.store;
  await M.act(async () => S.openFile(FILE));
  await M.act(async () => typeText(S, 'class Drive { int c; }\n'));
  await M.act(async () => S.writeDrafts());
  assert.equal(onDisk().length, 1);
  await H.dropAnsweredDrafts();
  assert.deepEqual(onDisk(), []);
});

test('Discard removes the kept text, and a file changed on disk since asks before a save', async () => {
  fs.writeFileSync(path.join(tmp, 'code-drafts.json'), JSON.stringify([{ path: FILE, text: 'mine\n', crlf: false, mtime: 1000 }]));
  let M = await start();
  await answer(M, 'Bring back');
  let done;
  await M.act(async () => {
    done = M.store.saveFile(FILE);
  });
  await dialog(M);
  assert.match(document.body.textContent, /was changed outside Kinetic/, JSON.stringify([M.store.useEditor.getState().open, disk.get(FILE), onDisk()]));
  await M.act(async () => [...document.querySelectorAll('.modal button')].find((b) => b.textContent.trim() === 'Cancel').click());
  assert.equal(await done, false);

  M = await start();
  await answer(M, 'Discard');
  assert.deepEqual(onDisk(), []);
  assert.equal(M.store.useEditor.getState().open.length, 0);
});

test('of two copies of a file the newest comes back; the question says from when, from which project, and that the file changed since', async () => {
  const FILE2 = path.resolve('/two/TeamCode/Arm.java');
  disk.set(FILE2, { text: 'arm\n', modified: 9000 });
  disk.set(FILE, { text: 'disk\n', modified: 5000 });
  const at = (h) => new Date(2026, 11, 20, h, 5).getTime();
  const draft = (p, text, more) => ({ path: p, text, crlf: false, ...more });
  fs.writeFileSync(
    path.join(tmp, 'code-drafts.json'),
    JSON.stringify([draft(FILE, 'old try\n', { mtime: 1000, kept: true, at: at(9) }), draft(FILE, 'newer work\n', { mtime: 1000, at: at(14) }), draft(FILE2, 'arm 2\n', { mtime: 9000 })]),
  );
  let M = await start();
  let text = await answer(M, 'Bring back');
  assert.match(text, /Drive\.java: your text from Dec 20, 2:05.PM\. The file on disk has changed since\. There is also an older copy, from Dec 20, 9:05.AM\./);
  assert.match(text, /Arm\.java: your text from an unknown time\. It belongs to another project, .*two\./);
  assert.doesNotMatch(text, /Drive\.java[^]*another project[^]*Arm\.java/);
  assert.equal(M.store.currentText(FILE), 'newer work\n');
  assert.deepEqual(onDisk().map((d) => [d.text, d.at ?? null, !!d.kept]), [['old try\n', at(9), true], ['newer work\n', at(14), false], ['arm 2\n', null, false]], 'the times stay');

  // The next start: the same newest one again, and after it was saved the older one.
  M = await start();
  await answer(M, 'Bring back');
  assert.equal(M.store.currentText(FILE), 'newer work\n');
  disk.set(FILE, { text: 'newer work\n', modified: 6000 });
  await M.act(async () => M.store.patchFile(FILE, { dirty: false }));
  text = await answer(M, 'Bring back');
  assert.match(text, /Drive\.java: your text from Dec 20, 9:05.AM\. The file on disk has changed since\./);
  assert.equal(M.store.currentText(FILE), 'old try\n');
  disk.delete(FILE2);
});

test('auto save leaves text that was brought back alone until the person changes it', async () => {
  disk.set(FILE, { text: 'disk\n', modified: 1000 });
  fs.writeFileSync(path.join(tmp, 'code-drafts.json'), JSON.stringify([{ path: FILE, text: 'experiment\n', crlf: false, mtime: 1000 }]));
  const M = await start();
  const S = M.store;
  assert.match(await answer(M, 'Bring back'), /writes nothing to a file until you change or save it/);
  await M.act(async () => S.saveAll(true));
  assert.equal(disk.get(FILE).text, 'disk\n');
  await M.act(async () => typeText(S, 'experiment 2\n'));
  await M.act(async () => S.saveAll(true));
  assert.equal(disk.get(FILE).text, 'experiment 2\n');
});

test('when the copy cannot be written, one message says so until it works again', async () => {
  const file = path.join(tmp, 'code-drafts.json');
  fs.rmSync(file, { force: true });
  fs.mkdirSync(file); // as a full disk: no copy can take its place
  const M = await start();
  const S = M.store;
  const said = () => [...document.querySelectorAll('.toast:not(.leaving)')].filter((t) => /cannot keep a copy of your unsaved code/.test(t.textContent)).length;
  await M.act(async () => S.openFile(FILE));
  for (const text of ['one\n', 'two\n']) {
    await M.act(async () => typeText(S, text));
    await M.act(async () => S.writeDrafts());
    assert.equal(said(), 1, text);
  }
  fs.rmdirSync(file);
  await M.act(async () => S.writeDrafts());
  assert.equal(said(), 0);
  assert.equal(onDisk()[0].text, 'two\n');
  await H.dropAnsweredDrafts();
});

test('the window tells the page when Windows ends the session, and never holds it up', () => {
  const main = fs.readFileSync(path.join(APP, 'electron/main.ts'), 'utf8');
  assert.match(main, /win\.on\('query-session-end', \(\) => broadcast\('window\.sessionEnding', null\)\);/);
  assert.match(main, /win\.on\('session-end', \(\) => \{\s*sessionEnded = true;/);
  assert.match(main, /!sessionEnded \? dropAnsweredDrafts\(\)/);
});
