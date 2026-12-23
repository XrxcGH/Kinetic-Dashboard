// Esc pressed inside a robot web page (a <webview> on Robot Web Apps): main sends it to the app page as the 'window.key'
// action "esc" and leaves the key to the robot page (no preventDefault), and TitleBar hands it to the app-wide Esc rule
// (robot/autoStop.ts onEscStop), so there is one set of rules.  electron/ipc/window.ts runs here with a stand-in for
// 'electron'.  Main reads real key input (before-input-event), so a page's own script can neither send nor hide it.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { isEscPress, isPlainEscPress } from '../shared/escKey.ts';
import { APP, read } from './fix19/bundle.mjs';

let tmp;
let W;
const sent = [];

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-guest-esc-'));
  const out = path.join(tmp, 'window.cjs');
  await build({
    stdin: {
      contents: `export { handleInput } from './electron/ipc/window.ts'; export { setMainWindow } from './electron/windowRef.ts'; export { eventTaps } from './electron/ipc/events.ts';`,
      resolveDir: APP,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    logLevel: 'error',
    plugins: [
      {
        name: 'electron-stub',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'electron-stub' }));
          b.onLoad({ filter: /.*/, namespace: 'electron-stub' }, () => ({
            contents: `module.exports = { app: { isPackaged: true, getPath: () => ${JSON.stringify(tmp)}, on() {} }, BrowserWindow: { getAllWindows: () => [] }, nativeTheme: {}, screen: {}, systemPreferences: {}, shell: {}, dialog: {} };`,
          }));
        },
      },
    ],
  });
  W = createRequire(import.meta.url)(out);
  W.setMainWindow({ isDestroyed: () => false, webContents: {} }, 'overlay');
  W.eventTaps.add((channel, payload) => sent.push([channel, payload]));
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const guest = {};
/** One key into main; returns what reached the app page and whether the robot page still gets the key. */
function press(input, isGuest = true) {
  sent.length = 0;
  let prevented = false;
  W.handleInput(guest, { preventDefault: () => (prevented = true) }, { type: 'keyDown', key: 'Escape', code: 'Escape', isAutoRepeat: false, control: false, shift: false, alt: false, meta: false, ...input }, isGuest);
  return { sent: [...sent], prevented };
}

test('main: a plain Esc in a robot page goes to the app page once, and the robot page keeps the key', () => {
  const r = press({});
  assert.deepEqual(r.sent, [['window.key', { action: 'esc' }]]);
  assert.equal(r.prevented, false);
  assert.deepEqual(press({ key: 'Process', isComposing: true }).sent.length, 1, 'while an input method composes text');
});

test('main: nothing else is sent: a held key, a key up, a modifier, another key, or the app page itself', () => {
  for (const x of [{ isAutoRepeat: true }, { type: 'keyUp' }, { type: 'char' }, { control: true }, { shift: true }, { alt: true }, { meta: true }, { key: 'a', code: 'KeyA' }]) {
    assert.deepEqual(press(x), { sent: [], prevented: false }, JSON.stringify(x));
  }
  assert.deepEqual(press({}, false), { sent: [], prevented: false }, 'the app page has its own listener');
});

test('escKey: Esc by its key, or by its code only while text is composed', () => {
  assert.equal(isEscPress({ key: 'Escape' }), true);
  assert.equal(isEscPress({ key: 'Process', code: 'Escape' }), true);
  assert.equal(isEscPress({ key: 'CapsLock', code: 'Escape' }), false);
  assert.equal(isPlainEscPress(undefined), false);
});

test('one set of rules: TitleBar hands "esc" to onEscStop, before the open-dialog check', () => {
  const tb = read('src/shell/titlebar/TitleBar.tsx');
  const h = tb.slice(tb.indexOf("onNative('window.key'"), tb.indexOf("onNative('window.key'") + 700);
  assert.match(h, /if \(action === 'esc'\) onEscStop\(\{ key: 'Escape' \}\);/);
  assert.ok(h.indexOf("'esc'") < h.indexOf('modalRef.current'), 'a dialog does not swallow it');
  assert.match(read('src/robot/autoStop.ts'), /import \{ isEscPress, type EscKey \} from '@shared\/escKey';/);
});
