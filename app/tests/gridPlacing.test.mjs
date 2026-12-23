// A dashboard tab that opens shows its cards at their places (dashboard/Grid.tsx): react-grid-layout first places them
// with left and top, then with transforms, and that change made every card glide in from the top left.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setupDom } from './solo/dom.mjs';

let D;
before(async () => {
  globalThis.devicePixelRatio ??= 1;
  D = await setupDom('grid-placing', [`export { Grid } from './src/dashboard/Grid.tsx';`]);
  globalThis.MutationObserver = D.win.MutationObserver;
  D.win.HTMLCanvasElement.prototype.getContext = () => null;
  for (const [k, v] of [['offsetWidth', 1000], ['clientWidth', 1000], ['offsetHeight', 600], ['clientHeight', 600]])
    Object.defineProperty(D.win.HTMLElement.prototype, k, { get: () => v, configurable: true });
});
after(() => D?.cleanup());

test('nothing glides until the cards are painted at their places; then they glide again', async () => {
  const { M } = D;
  const real = globalThis.requestAnimationFrame;
  const frames = [];
  globalThis.requestAnimationFrame = (f) => frames.push(f);
  try {
    const tab = { id: 't', name: 'T', widgets: [{ id: 'w', type: 'none', title: 'W', x: 4, y: 2, w: 3, h: 2, config: {} }] };
    const h = await D.mount(M.createElement(M.Grid, { tab, locked: true, transformScale: 1, onSettings() {}, onContextMenu() {}, onAddWidget() {}, onShowTopics() {} }));
    const placing = () => h.host.querySelector('.grid-wrap').classList.contains('is-placing');
    assert.equal(!!h.host.querySelector('.react-grid-item'), true);
    assert.equal(placing(), true);
    for (let i = 0; i < 2; i++) await M.act(async () => frames.splice(0).forEach((f) => f(0)));
    assert.equal(placing(), false);
    await h.unmount();
  } finally {
    globalThis.requestAnimationFrame = real;
  }
  const css = fs.readFileSync(new URL('../src/dashboard/dashboard.css', import.meta.url), 'utf8');
  assert.match(css, /\.grid-wrap\.is-placing \.grid-rgl > \.react-grid-item \{\s*transition: none;/);
  assert.match(css, /\.grid-rgl > \.react-grid-item \{\s*transition-duration: var\(--dur-move/);
});
