// "Go to file" (src/pages/editor/QuickOpen.tsx) keeps the focus like every dialog (components/Modal.tsx
// useModalKeyboard): Tab stays inside, Escape closes it, and the focus returns to where it was.  Also the Test Day step's
// role and name (src/pages/testday/ItemCard.tsx).  jsdom.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('quickopen', [
    `export { QuickOpen } from './src/pages/editor/QuickOpen.tsx';`,
    `export { modalOpen } from './src/components/Modal.tsx';`,
    `export { ItemCard } from './src/pages/testday/ItemCard.tsx';`,
  ]);
  M = D.M;
  D.win.Element.prototype.getClientRects = () => [{}];
  D.win.Element.prototype.scrollIntoView = () => {};
});
after(() => D?.cleanup());

test('Go to file: focus in, Tab trapped both ways, Escape closes, focus back', async () => {
  const doc = D.win.document;
  const opener = doc.createElement('button');
  doc.body.appendChild(opener);
  opener.focus();
  let ui;
  let closes = 0;
  const onClose = () => closes++;
  ui = await D.mount(M.createElement(M.QuickOpen, { root: 'C:/none', onClose }));
  const input = doc.querySelector('.ed-quick-input');
  assert.equal(doc.activeElement === input, true, 'the box has the focus');
  assert.equal(M.modalOpen(), true, 'page shortcuts are off behind it');
  for (const shiftKey of [false, true]) {
    const e = new D.win.KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
    await M.act(async () => { input.dispatchEvent(e); });
    assert.equal(e.defaultPrevented, true, `Tab (shift ${shiftKey}) does not leave`);
    assert.equal(doc.activeElement === input, true);
  }
  await M.act(async () => { input.dispatchEvent(new D.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  assert.equal(closes, 1);
  await ui.unmount();
  assert.equal(doc.activeElement === opener, true, 'the focus is back on the opener');
  assert.equal(M.modalOpen(), false);
});

test('a Test Day step is a group named by its result, number, and text', async () => {
  const item = { id: 'a b', num: '2.1', text: 'Drive forward', body: [], callouts: [] };
  const ui = await D.mount(
    M.createElement(M.ItemCard, {
      item, result: { status: 'pass', blanks: [], notes: '', captures: [] }, selected: false, isNext: false, context: '', baseDir: '',
      onSelect() {}, onStatus() {}, onUpdate() {}, onCapture() {},
    }),
  );
  const step = ui.host.querySelector('.testday-item');
  assert.equal(step.getAttribute('role'), 'group');
  const name = step.getAttribute('aria-labelledby').split(' ').map((id) => D.win.document.getElementById(id).textContent).join(' ');
  assert.match(name, /^Passed: 2\.1Drive forward/);
  await ui.unmount();
});
