// Test Day, "Continue with saved results?": Delete asks first, and neither a second nor a held Enter answers it with
// yes (audit 1.9.38 SG-7).  Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('saved-lists', [
    `export { SavedLists } from './src/pages/testday/SavedLists.tsx';`,
    `export { Modal } from './src/components/Modal.tsx';`,
  ]);
  M = D.M;
});
after(() => D?.cleanup());

const saved = [{ key: 'TEST_DAY.md', title: 'Robot 1', results: 2, startedAt: '' }];

test('after Delete the focus is on Keep, a second Enter keeps the results, and a held Enter presses nothing more', async () => {
  const list = M.createElement(M.SavedLists, { name: 'TEST_DAY.md', saved, same: false, go() {} });
  const page = await D.mount(M.createElement(M.Modal, { title: 'Continue with saved results?', onClose() {}, children: list }));
  const doc = D.win.document;
  const button = (label) => doc.querySelector(`button[aria-label="${label}"]`);
  const focused = () => doc.activeElement.getAttribute('aria-label');

  button('Delete Robot 1').focus();
  await M.act(async () => doc.activeElement.click()); // detail 0, as from the keyboard
  assert.equal(focused(), 'Keep Robot 1');

  // The browser presses the focused button for each repeat of a held Enter, unless the keydown is prevented.
  const held = new D.win.KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
  await M.act(async () => void doc.activeElement.dispatchEvent(held));
  assert.equal(held.defaultPrevented, true);
  const first = new D.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  await M.act(async () => void doc.activeElement.dispatchEvent(first));
  assert.equal(first.defaultPrevented, false);

  // STOP in a dialog takes every repeat: a held Enter must never be kept from it.
  const stop = doc.querySelector('[role="dialog"]').appendChild(doc.createElement('button'));
  stop.className = 'op-stop';
  const heldStop = new D.win.KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
  await M.act(async () => void stop.dispatchEvent(heldStop));
  assert.equal(heldStop.defaultPrevented, false);
  stop.remove();

  await M.act(async () => doc.activeElement.click()); // the second Enter
  await M.act(async () => new Promise((r) => setTimeout(r, 50)));
  assert.equal(!!button('Delete Robot 1'), true);

  // A deliberate Tab and Enter still deletes.
  await M.act(async () => button('Delete Robot 1').click());
  await M.act(async () => button('Delete the results of Robot 1').click());
  assert.match(doc.body.textContent, /No saved results are left/);
  await page.unmount();
});