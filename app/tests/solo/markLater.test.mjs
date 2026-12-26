// "Mark zero in 5 s" (app/src/pages/mechanisms/TestCard.tsx MarkLater) in a real DOM: a freeze during its countdown marks
// nothing and says why; canceling it by hand says nothing.  No team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('mark-later', [`export { MarkLater } from './src/pages/mechanisms/TestCard.tsx';`, `export { ToastHost } from './src/components/toast.tsx';`], {
    beforeLoad: () => (globalThis.devicePixelRatio = 1), // the graphs' library reads it as it loads
  });
  M = D.M;
});
after(() => D?.cleanup());

test('by hand: canceled without a message; a freeze: no mark, and it says why', async () => {
  let marks = 0;
  const toasts = await D.mount(M.createElement(M.ToastHost));
  const ui = await D.mount(M.createElement(M.MarkLater, { label: 'Mark zero', which: 'zero', disabled: false, onMark: () => marks++ }));
  const b = () => ui.host.querySelector('button');
  // The page's clock is only 0.3 s old: the first click counts all the same.
  const now = performance.now.bind(performance);
  const age = now() - 300;
  performance.now = () => now() - age;
  await M.act(async () => b().click());
  assert.match(b().textContent, /Cancel \(5 s\)/, `the button says "${b().textContent}" at ${performance.now()} ms, ${marks} marks, message "${toasts.host.textContent}"`);
  await M.act(async () => D.key('a'));
  assert.equal(b().textContent, 'Mark zero in 5 s');
  assert.doesNotMatch(toasts.host.textContent, /countdown/);

  await M.act(async () => new Promise((r) => setTimeout(r, 650)));
  await M.act(async () => b().click());
  const until = performance.now() + 2700;
  while (performance.now() < until); // nothing runs, as in a freeze
  await M.act(async () => new Promise((r) => setTimeout(r, 50)));
  assert.equal(b().textContent, 'Mark zero in 5 s');
  assert.match(toasts.host.textContent, /The countdown was stopped because the computer paused\. Start it again\./);
  assert.equal(marks, 0);
  await ui.unmount();
  await toasts.unmount();
});
