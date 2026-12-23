// Enter in a text dialog (components/Modal.tsx askText) closes it once: the browser must not click the button that gets
// the focus back with the same key press.  jsdom clicks nothing by itself, so the test looks at preventDefault.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('dialogenter', [`export { askText, DialogHost } from './src/components/Modal.tsx';`]);
  M = D.M;
  D.win.Element.prototype.getClientRects = () => [{}];
});
after(() => D?.cleanup());

const press = async (key) => {
  const e = new D.win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  await M.act(async () => { D.win.document.activeElement.dispatchEvent(e); });
  return e;
};

test('Enter accepts the text, closes the dialog, and does not click the button behind it', async () => {
  const opener = D.win.document.body.appendChild(D.win.document.createElement('button'));
  opener.focus();
  const ui = await D.mount(M.createElement(M.DialogHost));
  let answer;
  await M.act(async () => { answer = M.askText({ title: 'New tab', initial: 'Tab 2', validate: (v) => (v ? null : 'Enter a name') }); });
  assert.equal((await press('a')).defaultPrevented, false, 'typing works');
  assert.equal((await press('Enter')).defaultPrevented, true);
  assert.equal(await answer, 'Tab 2');
  assert.equal(D.win.document.querySelector('[role=dialog]'), null);
  assert.equal(D.win.document.activeElement === opener, true, 'the focus is back');
  await ui.unmount();
});