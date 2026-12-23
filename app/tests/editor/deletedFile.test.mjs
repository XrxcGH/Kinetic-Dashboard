// A file with unsaved changes that someone else deleted (pages/editor/editorStore.ts): a save asks before it writes the
// file again, and auto save leaves it alone.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from '../solo/dom.mjs';

let D;
const disk = new Map([['C:\\p\\Drive.java', 'class Drive {}\n']]);
const writes = [];
before(async () => {
  const fs = {
    'fs.stat': (p) => (disk.has(p) ? { size: 1, modified: 1000, dir: false } : null),
    'fs.readText': (p) => disk.get(p),
    'fs.writeText': (p, text) => void (writes.push(p), disk.set(p, text)),
  };
  const bridge = { invoke: async (channel, ...args) => fs[channel]?.(...args) ?? null, on: () => () => {} };
  // setupDom makes the window and loads the app at once, so the bridge goes in as the window is installed.
  let win;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    get: () => win,
    set: (w) => {
      win = w;
      w.kineticNative = bridge;
    },
  });
  D = await setupDom('deleted-file', [`export * as store from './src/pages/editor/editorStore.ts';`, `export { DialogHost } from './src/components/Modal.tsx';`]);
});
after(() => D?.cleanup());

test('a deleted file is written again only after a question', async () => {
  const { M, win } = D;
  const S = M.store;
  const p = 'C:\\p\\Drive.java';
  const host = await D.mount(M.createElement(M.DialogHost));
  await M.act(async () => S.openFile(p));
  S.useEditor.setState((s) => ({ open: s.open.map((f) => ({ ...f, dirty: true })) }));
  disk.delete(p);
  await M.act(async () => assert.equal(await S.saveFile(p, true), false));
  assert.deepEqual(writes, []);
  for (const [label, result] of [['Cancel', false], ['Save it again', true]]) {
    let done;
    await M.act(async () => {
      done = S.saveFile(p);
      await D.flush();
    });
    assert.match(win.document.body.textContent, /Drive\.java is no longer on disk/);
    assert.deepEqual(writes, []);
    await M.act(async () => [...win.document.querySelectorAll('button')].find((b) => b.textContent.trim() === label).click());
    assert.equal(await done, result);
  }
  assert.deepEqual(writes, [p]);
  await host.unmount();
});
