// The results whose step is gone on the Test Day page: they show after the last step, go on a step or away only with a
// click, and the page says when the storage is full.  Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from '../solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('testdaygone', [`export { default as TestDayPage } from './src/pages/TestDayPage.tsx';`, `export { DialogHost } from './src/components/Modal.tsx';`], {
    beforeLoad: (win) => {
      globalThis.devicePixelRatio = 1; // uPlot
      globalThis.sessionStorage = win.sessionStorage;
      globalThis.MutationObserver = win.MutationObserver;
      win.Element.prototype.scrollIntoView = () => {};
    },
  });
  M = D.M;
});
after(() => D?.cleanup());

const KEY = 'kinetic.testday.session.Checks';
const r = (step, status, notes) => ({ step, section: 'One', status, notes, blanks: [], captures: [], doneAt: '2026-12-27T10:00:00.000Z' });

test('a result without a step goes on a step, or away after a question', async () => {
  sessionStorage.setItem('kinetic.testday.unsaved', '# Checks\n\n## One\n\n- [ ] **1.1** Charge\n- [ ] **1.2** Press STOP\n');
  localStorage.setItem(KEY, JSON.stringify({ file: 'Checks', title: 'Checks', startedAt: '2026-12-27T09:00:00.000Z', results: { 'i-1.1': r('Charge', 'pass', ''), 'i-1.2': r('Press STOP', 'pass', 'stop ok'), 'i-1.3': r('Press STOP', 'fail', 'stop late') } }));
  const all = () => M.createElement('div', null, M.createElement(M.TestDayPage), M.createElement(M.DialogHost));
  let p = await D.mount(all());
  const wait = () => M.act(() => new Promise((ok) => setTimeout(ok, 60)));
  await wait();
  const cards = () => [...p.host.querySelectorAll('.td-gone')];
  const click = async (el) => {
    await M.act(async () => void el.click());
    await wait();
  };
  const button = (root, name) => [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === name);
  assert.equal(cards().length, 2);
  assert.match(p.host.textContent, /2 without a step/);
  const stepCard = () => document.getElementById('td-i-1.2');
  assert.match(stepCard().textContent, /not clear which earlier result belongs to this step/);
  assert.doesNotMatch(stepCard().textContent, /stop ok|stop late/);
  // The only step with these words is chosen already; one click puts the result there.
  await click(button(cards()[1], 'Put on this step'));
  assert.equal(cards().length, 1);
  assert.match(stepCard().className, /status-fail/);
  assert.equal(stepCard().querySelector('textarea').value, 'stop late');
  assert.equal(document.activeElement, stepCard());
  // Undo is still there after a look at another page, takes the result back, and another put has its own.
  await p.unmount();
  p = await D.mount(all());
  await wait();
  await click(button(stepCard(), 'Undo'));
  assert.equal(cards().length, 2);
  assert.doesNotMatch(stepCard().textContent, /You put an earlier result/);
  await click(button(cards()[1], 'Put on this step'));
  await click(button(cards()[0], 'Delete…'));
  assert.equal(cards().length, 1, 'not before the answer');
  await click(button(document.querySelector('[aria-modal="true"]'), 'Delete'));
  assert.equal(cards().length, 0);
  assert.deepEqual(JSON.parse(localStorage.getItem(KEY)).gone, []);
  await p.unmount();
  sessionStorage.removeItem('kinetic.testday.unsaved');
});
