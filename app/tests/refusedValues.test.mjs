// What a refused value leaves behind: the servo range finder (components/ServoRangeFinder.tsx) forgets a refused
// position, and one slider drag (widgets/basic/inputs.tsx) shows one error message, however many values fail.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));

const { window } = new JSDOM('<div></div>', { url: 'http://localhost/' });
globalThis.window = globalThis;
globalThis.document = window.document;
globalThis.localStorage = window.localStorage;
globalThis.HTMLIFrameElement = window.HTMLIFrameElement;
globalThis.addEventListener ??= () => {};
globalThis.removeEventListener ??= () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

async function bundle(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-refused-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: `
        export { useServoCommand } from ${src('src/components/ServoRangeFinder.tsx')};
        export { RangeSlider } from ${src('src/widgets/basic/inputs.tsx')};
        export { useBinding } from ${src('src/widgets/basic/binding.tsx')};
        export { toasts } from ${src('src/components/toast')};
        export { useRobot } from ${src('src/robot/store.ts')};
        export { createElement } from 'react';
        export { createRoot } from 'react-dom/client';
        export { flushSync } from 'react-dom';`,
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'refused.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.jpg': 'empty', '.woff2': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
    // the toasts as a plain list
    plugins: [
      {
        name: 'toast-stub',
        setup(b) {
          b.onResolve({ filter: /[\\/]toast(\.tsx)?$/ }, () => ({ path: 'toast', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: 'export const toasts = []; export function notify(text) { toasts.push(text); } export function notifyError(text) { toasts.push(text); }',
          }));
        },
      },
    ],
  });
  return createRequire(import.meta.url)(out);
}

const settle = () => new Promise((r) => setTimeout(r, 20));

test('a refused servo move is forgotten, and one drag of a slider shows one message', async (t) => {
  const M = await bundle(t);
  const root = M.createRoot(document.querySelector('div'));
  t.after(() => root.unmount());

  // the servo: the next jog starts from the robot's reading, not from the refused position
  let ok = true;
  M.useRobot.setState({ request: async () => ({ ok, error: 'no' }), values: { 'HW/claw/position': 0.3 } });
  let cmd;
  const Servo = () => {
    cmd = M.useServoCommand('claw', null);
    return null;
  };
  M.flushSync(() => root.render(M.createElement(Servo)));
  M.flushSync(() => cmd.move(0.4));
  await settle();
  assert.equal(cmd.from, 0.4);
  ok = false;
  M.flushSync(() => cmd.move(0.9));
  await settle();
  assert.equal(cmd.pos, null);
  assert.equal(cmd.from, 0.3);

  // the slider: every value of the drag is refused
  M.toasts.length = 0; // the refused servo move said its own
  let sent = 0;
  M.useRobot.setState({
    setTopic: async () => {
      sent++;
      // each answer names its own delay, so the toasts could not merge
      return { ok: false, error: `The value arrived ${sent}.5 s late, so the robot ignored it.` };
    },
  });
  const Slider = () => {
    const b = M.useBinding({ kind: 'topic', name: 'Arm/Target' });
    return M.createElement(M.RangeSlider, { value: 0, min: 0, max: 90, step: 1, width: 200, height: 90, label: 'Arm', publishWhileDragging: true, set: (v, drag) => b.set(v, drag) });
  };
  M.flushSync(() => root.render(M.createElement(Slider)));
  const input = document.querySelector('input');
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  const drag = async (values) => {
    for (const v of values) {
      setValue.call(input, String(v));
      M.flushSync(() => input.dispatchEvent(new window.Event('input', { bubbles: true })));
      await new Promise((r) => setTimeout(r, 100));
    }
    M.flushSync(() => input.dispatchEvent(new window.Event('pointerup', { bubbles: true })));
    await settle();
  };
  await drag([10, 20, 30]);
  assert.equal(sent, 4);
  assert.equal(M.toasts.length, 1);
  await drag([40]);
  assert.equal(M.toasts.length, 2, 'the next drag says it again');
  await drag([20, 0]);
  assert.match(M.toasts.at(-1), new RegExp(`arrived ${sent}\\.5 s late`), 'the 0 at the end says it too');
});
