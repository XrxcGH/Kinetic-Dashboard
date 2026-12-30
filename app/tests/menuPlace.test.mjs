// A menu never lies over the button that opened it (src/components/Menu.tsx): the second click of a double click on a
// card's "..." button landed on Remove.  Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  globalThis.devicePixelRatio = 1;
  D = await setupDom('menu-place', [
    `export { PopupMenu, placeMenu, menuBelow } from './src/components/Menu.tsx';`,
    `export { removeKeepingFocus } from './src/dashboard/removeCards.ts';`,
    `export { useLayout, undo, renameTab } from './src/dashboard/layoutStore.ts';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
  ]);
  M = D.M;
  D.win.Element.prototype.scrollIntoView = () => {};
});
after(() => D?.cleanup());

const over = (p, w, h, a) => p.left < a.right && p.left + w > a.left && p.top < a.bottom && p.top + h > a.top;

test('near every edge, and in every window size, the menu is beside or above its button, inside the window', () => {
  for (const [vw, vh] of [[320, 480], [320, 240], [1000, 640], [1366, 768]])
    for (const [w, h] of [[200, 120], [250, 400], [300, 700], [308, 1500]])
      for (let x = 0; x <= vw - 24; x += 37)
        for (let y = 0; y <= vh - 24; y += 23) {
          const anchor = { left: x, top: y, right: x + 24, bottom: y + 24 };
          const p = M.placeMenu({ x, y: y + 28, anchor, width: w, height: h, vw, vh });
          const at = `${w}x${h} at ${x},${y} in ${vw}x${vh}: ${JSON.stringify(p)}`;
          const tall = Math.min(h, p.maxHeight ?? h);
          assert.ok(!over(p, w, tall, anchor), at);
          assert.ok(p.left >= 6 && p.left + w <= vw - 6 + 0.01, at);
          assert.ok(p.top >= 6 - 0.01 && p.top + tall <= vh - 6 + 0.01, at);
          assert.ok(tall === h || tall >= Math.min(h, (vh - 24) / 2 - 12), `${at}: room to scroll`);
        }
});

test('with room it is below, else above; a menu that fits on neither side is beside', () => {
  const at = (y, height) => M.placeMenu({ x: 500, y: y + 28, anchor: { left: 500, top: y, right: 524, bottom: y + 24 }, width: 250, height, vw: 1000, vh: 640 });
  assert.deepEqual([at(100, 300).top, at(100, 300).up], [128, false]);
  assert.deepEqual([at(500, 300).top, at(500, 300).up], [196, true], '4 px above the button');
  const beside = at(400, 500);
  assert.deepEqual([beside.left, beside.maxHeight], [528, undefined]);
  assert.equal(at(20, 900).top, 48, 'a menu near the top keeps its place and scrolls');
});

test('a menu at the pointer opens there', () => {
  const p = M.placeMenu({ x: 300, y: 200, width: 200, height: 100, vw: 1000, vh: 640 });
  assert.deepEqual([p.left, p.top], [300, 200]);
  for (const top of [-300, 900]) {
    const away = M.placeMenu({ x: 300, y: top + 28, anchor: { left: 300, top, right: 324, bottom: top + 24 }, width: 200, height: 100, vw: 1000, vh: 640 });
    assert.ok(away.top >= 6 && away.top + 100 <= 634, `a button scrolled out of the window: ${away.top}`);
  }
});

const click = (el, detail) => M.act(async () => void el.dispatchEvent(new D.win.MouseEvent('click', { bubbles: true, cancelable: true, detail })));
test('the second click of a double click, or a held Enter, runs no item; a later click and the keyboard do', async (t) => {
  // a clock of its own: a slow computer can need longer than the menu's 0.3 s for the first clicks
  let now = 5000;
  t.mock.method(performance, 'now', () => now);
  let ran = 0;
  let closed = 0;
  const items = [{ label: 'Remove', onSelect: () => ran++ }];
  const p = await D.mount(M.createElement(M.PopupMenu, { x: 0, y: 0, items, onClose: () => closed++ }));
  const item = D.win.document.querySelector('.menu-item');
  await click(item, 2);
  await click(item, 1);
  const enter = (repeat) => M.act(async () => void item.dispatchEvent(new D.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, repeat })));
  await enter(true);
  assert.deepEqual([ran, closed], [0, 0], 'right after it opened');
  await enter(false);
  assert.equal(ran, 1);
  now += 350;
  await click(item, 1);
  assert.equal(ran, 2);
  await p.unmount();
});

test('removing a card says so, with an Undo that brings it back; the message closes at the next change', async () => {
  const card = (id, x) => ({ id, type: 'number', title: id, x, y: 0, w: 2, h: 2, config: {} });
  const ids = () => M.useLayout.getState().layout.tabs[0].widgets.map((w) => w.id);
  const p = await D.mount(M.createElement(M.ToastHost));
  const messages = () => [...p.host.querySelectorAll('.toast:not(.leaving)')].map((t) => t.textContent);
  const settle = (ms) => M.act(async () => new Promise((ok) => setTimeout(ok, ms)));
  const remove = async (list) => {
    M.removeKeepingFocus('t', list);
    await settle(400);
  };
  M.useLayout.setState((s) => ({ loaded: true, locked: false, layout: { ...s.layout, tabs: [{ id: 't', name: 'T', widgets: [card('A', 0), card('B', 2), card('C', 4)] }] }, undoStack: [], redoStack: [] }));
  await remove(['A']);
  assert.deepEqual(ids(), ['B', 'C']);
  assert.equal(messages().length, 1);
  assert.match(messages()[0], /A removed\.[\s\S]*Undo/);
  await M.act(async () => [...p.host.querySelectorAll('.toast button')].find((b) => b.textContent === 'Undo').click());
  assert.deepEqual(ids().sort(), ['A', 'B', 'C']);
  await settle(300);
  assert.equal(messages().length, 0, 'after Undo');
  await remove(['A', 'B']);
  assert.match(messages().join(), /2 cards removed\./);
  M.renameTab('t', 'New');
  await settle(300);
  assert.equal(messages().length, 0, 'its Undo would take back the new name instead');
  await p.unmount();
});