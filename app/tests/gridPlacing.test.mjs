// A dashboard tab that opens shows its cards at their places (dashboard/Grid.tsx): react-grid-layout first places them
// with left and top, then with transforms, and that change made every card glide in from the top left.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';
import { readCss } from './helpers/css.mjs';

let D;
before(async () => {
  globalThis.devicePixelRatio ??= 1;
  D = await setupDom('grid-placing', [
    `export { Grid } from './src/dashboard/Grid.tsx';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
    `export { useLayout, undo } from './src/dashboard/layoutStore.ts';`,
    `export { DEFAULT_TAB_DEFS } from './src/dashboard/defaultTabDefs.ts';`,
  ]);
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
  const css = readCss('dashboard/dashboard.css');
  assert.match(css, /\.grid-wrap\.is-placing \.grid-rgl > \.react-grid-item \{\s*transition: none;/);
  assert.match(css, /\.grid-rgl > \.react-grid-item \{\s*transition-duration: var\(--dur-move/);
});

test('a small window: the first cards come first, and the first move says that it counts in a larger window; undo takes it back', async () => {
  const { M } = D;
  const widgets = M.DEFAULT_TAB_DEFS[2].columns.flatMap((c) => c.slots).map(({ slot, x, y, w, h }) => ({ id: slot, type: 'none', title: slot, x, y, w, h, config: { slot } }));
  await M.act(async () => M.useLayout.setState({ layout: { version: 1, tabs: [{ id: 't', name: 'TeleOp', widgets }] }, activeTabId: 't', locked: false }));
  const View = () => M.createElement(M.Grid, { tab: M.useLayout((s) => s.layout.tabs[0]), locked: false, transformScale: 1, onSettings() {}, onContextMenu() {}, onAddWidget() {}, onShowTopics() {} });
  const toasts = await D.mount(M.createElement(M.ToastHost));
  const h = await D.mount(M.createElement(View));
  const places = () => JSON.stringify(M.useLayout.getState().layout.tabs[0].widgets.map(({ id, x, y, w, h }) => [id, x, y, w, h]));
  const saved = places();
  const cards = () => [...h.host.querySelectorAll('[data-widget-id]')].map((c) => c.getAttribute('data-widget-id'));
  assert.ok(widgets.findIndex((w) => w.id === 'teleop.battery') > 2);
  assert.deepEqual(cards().slice(0, 2), ['teleop.field', 'teleop.battery']);
  const card = h.host.querySelector('[data-widget-id="teleop.mechanisms"]');
  const press = (key) => M.act(async () => card.dispatchEvent(new D.win.KeyboardEvent('keydown', { key, shiftKey: key !== ' ', bubbles: true, cancelable: true })));
  await press(' ');
  await press('ArrowUp');
  assert.notEqual(places(), saved, 'the card got shorter');
  assert.match(toasts.host.textContent, /changes its place, and sometimes other cards, in a larger window/);
  await M.act(async () => M.undo());
  assert.equal(places(), saved);
  await h.unmount();
  await toasts.unmount();
});
