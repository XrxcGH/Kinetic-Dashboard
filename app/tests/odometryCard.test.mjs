// The Odometry card shows only the rows that fit its height, and never a cut one (OdometryView in
// src/widgets/special/DriveWidgets.tsx). jsdom has no layout, so the heights here are made up, one for each row.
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

test('X and Y stay in one row when the Heading tile has left', () => {
  const css = fs.readFileSync(path.join(APP, 'src/components/styles/tiles.css'), 'utf8');
  assert.match(css, /\.sp-stats\.sp-pose > :last-child:nth-child\(odd\) \{\s*grid-column: 1 \/ -1;/);
});

test('the Odometry card leaves out the rows that do not fit, and takes them back when it grows', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-odometry-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const out = path.join(tmp, 'card.cjs');
  await build({
    stdin: {
      contents: `
        export { odometryWidget } from ${src('src/widgets/special/DriveWidgets.tsx')};
        export { useRobot } from ${src('src/robot/store.ts')};
        export { createElement } from 'react';
        export { createRoot } from 'react-dom/client';
        export { flushSync } from 'react-dom';`,
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'odometry.entry.ts',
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
  });

  const { window } = new JSDOM('<div></div>', { url: 'http://localhost/' });
  let height = 0;
  let resized = () => {};
  globalThis.window = globalThis;
  globalThis.document = window.document;
  globalThis.localStorage = window.localStorage;
  globalThis.HTMLIFrameElement = window.HTMLIFrameElement;
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(0), 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  globalThis.ResizeObserver = class {
    constructor(cb) {
      resized = cb;
    }
    observe() {}
    disconnect() {}
  };
  const proto = window.HTMLElement.prototype;
  proto.getBoundingClientRect = () => ({ width: 300, height });
  Object.defineProperty(proto, 'clientHeight', { get: () => height });
  Object.defineProperty(proto, 'scrollHeight', {
    get() {
      const has = (words) => this.textContent.includes(words);
      return 60 + (has('Heading') ? 50 : 0) + (has('ΔX') ? 50 : 0) + (has('Traveled') ? 50 : 0) + (has('Expect') ? 40 : 0) + (has('along the tape') ? 30 : 0);
    },
  });

  const M = createRequire(import.meta.url)(out);
  M.useRobot.setState({ values: { 'Field/Robot': [60, 131, 1.5] } });
  const card = document.querySelector('div');
  const root = M.createRoot(card);
  t.after(() => root.unmount());
  const config = { ...M.odometryWidget.defaultConfig(), poseTopic: 'Field/Robot' };
  const rowsAt = (h) => {
    height = h;
    M.flushSync(() => resized());
    return ['Heading', 'ΔX', 'Traveled', 'Expect'].filter((words) => card.textContent.includes(words));
  };
  M.flushSync(() => root.render(M.createElement(M.odometryWidget.component, { config, setConfig() {} })));

  assert.deepEqual(rowsAt(300), ['Heading', 'ΔX', 'Traveled', 'Expect']);
  assert.deepEqual(rowsAt(240), ['Heading', 'ΔX', 'Expect'], 'the last tiles leave first');
  assert.deepEqual(rowsAt(190), ['Heading', 'Expect']);
  assert.deepEqual(rowsAt(130), ['Heading'], 'at the smallest size only the position and the heading stay');
  assert.deepEqual(rowsAt(80), ['Heading'], 'a narrow card has the heading in a line, not half a tile');
  assert.equal(card.querySelectorAll('.sp-pose .sp-stat').length, 2);
  assert.match(card.textContent, /Heading 85\.9°/, 'with its label');
  assert.deepEqual(rowsAt(300), ['Heading', 'ΔX', 'Traveled', 'Expect'], 'a taller card shows them again');

  // after Zero here, a card too short for the Moved tile shows it in a line of its own
  const zeroed = { ...config, reference: { x: 48, y: 131, h: 1.5, travel: 0 } };
  M.flushSync(() => root.render(M.createElement(M.odometryWidget.component, { config: zeroed, setConfig() {} })));
  rowsAt(300);
  assert.match(card.textContent, /Field\/Robot/);
  assert.doesNotMatch(card.textContent, /Moved 12/, 'the tile has it');
  for (const h of [190, 130, 80]) {
    rowsAt(h);
    assert.match(card.textContent, /Moved 12\.0 in/, `at ${h}`);
    assert.match(card.textContent, /85\.9°/, `the heading at ${h}`);
  }
});
