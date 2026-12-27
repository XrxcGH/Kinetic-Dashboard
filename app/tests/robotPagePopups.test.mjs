// What Kinetic says about a new window of a robot web page that it did not open (src/pages/integrations/pagePopup.ts):
// the address with an Open button, or why it cannot open it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
const opened = [];
before(async () => {
  D = await setupDom('page-popups', [`export { tellPagePopup } from './src/pages/integrations/pagePopup.ts';`, `export { ToastHost } from './src/components/toast.tsx';`], {
    beforeLoad: (win) => (win.kineticNative = { invoke: async (channel, ...args) => (channel === 'shell.openExternal' ? void opened.push(args[0]) : null), on: () => () => {} }),
  });
  globalThis.MutationObserver = D.win.MutationObserver;
  await D.mount(D.M.createElement(D.M.ToastHost));
});
after(() => D?.cleanup());

const toasts = () => [...D.win.document.querySelectorAll('.toast:not(.leaving)')];
const page = 'http://192.168.43.1:8080/dash';

test('one message at a time, with the address and an Open button', async () => {
  const { M } = D;
  await M.act(async () => M.tellPagePopup({ why: 'noClick', url: 'https://example.com/a', page }));
  await M.act(async () => M.tellPagePopup({ why: 'noClick', url: `https://example.com/${'b'.repeat(300)}`, page }));
  assert.equal(toasts().length, 1);
  const text = toasts()[0].textContent;
  assert.match(text, /192\.168\.43\.1:8080 wants to open https:\/\/example\.com\/bbb/);
  assert.ok(text.length < 250, 'a long address is cut');
  assert.match(text, /Nobody clicked/);
  await M.act(async () => [...toasts()[0].querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open').click());
  assert.deepEqual(opened, [`https://example.com/${'b'.repeat(300)}`]);
  await M.act(async () => M.tellPagePopup({ why: 'another', url: 'https://example.com/c', page }));
  assert.match(toasts().at(-1).textContent, /wants to open another window: https:\/\/example\.com\/c\. Kinetic opens only one for each click\./);
  for (const [why, words] of [['blank', /empty window/], ['form', /form/], ['blocked', /only web pages/]]) {
    await M.act(async () => M.tellPagePopup({ why, url: null, page }));
    assert.match(toasts().at(-1).textContent, words);
  }
  await M.act(async () => [...toasts().at(-1).querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open the page in the browser').click());
  assert.equal(opened.at(-1), page);
});
