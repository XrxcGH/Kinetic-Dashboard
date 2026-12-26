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
async function answer(M, label) {
  let done;
  await M.act(async () => {
    done = M.store.askDrafts();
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
  assert.deepEqual(onDisk(), [{ path: FILE, text: 'class Drive { int a; }\n', crlf: true, mtime: 1000 }]);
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

test('the window tells the page when Windows ends the session, and never holds it up', () => {
  const main = fs.readFileSync(path.join(APP, 'electron/main.ts'), 'utf8');
  assert.match(main, /win\.on\('query-session-end', \(\) => broadcast\('window\.sessionEnding', null\)\);/);
  assert.match(main, /win\.on\('session-end', \(\) => \{\s*sessionEnded = true;/);
  assert.match(main, /!sessionEnded \? dropAnsweredDrafts\(\)/);
});
