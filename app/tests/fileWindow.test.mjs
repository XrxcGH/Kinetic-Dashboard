// STOP and Esc while a file window of the system is open (electron/lib/fileWindow.ts, src/shell/FileWindowNotice.tsx).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
let tell;
before(async () => {
  let win;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    get: () => win,
    set: (w) => {
      win = w;
      w.kineticNative = { invoke: async () => null, on: (channel, cb) => (channel === 'window.fileWindow' && (tell = cb), () => {}) };
    },
  });
  D = await setupDom('file-window', [
    `export { FileWindowNotice } from './src/shell/FileWindowNotice.tsx';`,
    `export { onEscStop } from './src/robot/autoStop.ts';`,
    `export { fileWindows } from ${JSON.stringify(new URL('../electron/lib/fileWindow.ts', import.meta.url).pathname.replace(/^\/(?=[A-Z]:)/i, ''))};`,
  ]);
  M = D.M;
});
after(() => D?.cleanup());

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Like Electron: Windows' own disabling is not counted, so setEnabled(true) alone does nothing. */
function fakeWindow() {
  let counted = true;
  const w = { real: true, isDestroyed: () => false, isEnabled: () => w.real, setEnabled: (on) => on !== counted && ((counted = on), (w.real = on)) };
  return w;
}

test('on Windows the window is usable again right after the file window disabled it, and one opens at a time', async () => {
  const said = [];
  const run = M.fileWindows('win32', (s) => said.push(s));
  const w = fakeWindow();
  let close;
  const first = run(w, () => new Promise((r) => (close = r)));
  await wait(20);
  w.real = false; // the file window came up
  await wait(150);
  assert.equal(w.isEnabled(), true);
  assert.equal(await run(w, async () => 'second'), null);
  close('a.txt');
  assert.equal(await first, 'a.txt');
  assert.deepEqual(said, ['usable', null]);
  await assert.rejects(run(w, () => Promise.reject(new Error('no'))));
  assert.equal(said.at(-1), null);
});

test('elsewhere the window is left alone, and the page is told that it is blocked', async () => {
  const said = [];
  const w = fakeWindow();
  w.real = false;
  await M.fileWindows('darwin', (s) => said.push(s))(w, () => wait(120));
  assert.deepEqual([w.isEnabled(), said], [false, ['blocked', null]]);
});

test('the note has a STOP that works, Esc stops too, and neither closes it', async () => {
  D.win.addEventListener('keydown', M.onEscStop, true); // as App.tsx does
  const host = await D.mount(M.createElement(M.FileWindowNotice));
  const note = () => D.win.document.querySelector('[role=dialog]');
  let sock;
  await M.act(async () => {
    sock = D.connect();
    sock.deliver({ t: 'opmodeState', name: 'Drive', state: 'RUNNING', ts: 1000 });
  });
  const stops = () => sock.of('opmode').filter((m) => m.action === 'stop').length;
  assert.equal(note() === null, true);
  await M.act(async () => tell('usable'));
  await M.act(async () => note().querySelector('.op-stop').click());
  await M.act(async () => D.key('Escape'));
  assert.equal(stops(), 2);
  assert.ok(note());
  await M.act(async () => tell('blocked'));
  assert.equal(note().querySelector('.op-stop') === null, true, 'no STOP that cannot be clicked');
  assert.match(note().textContent, /use STOP on the Driver Station/);
  await M.act(async () => tell(null));
  assert.equal(note() === null, true);
  await host.unmount();
});