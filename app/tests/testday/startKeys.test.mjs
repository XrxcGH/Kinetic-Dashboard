// Test Day by keyboard alone (M-26): J or K selects the first open step, and P, F, S, and U then work on it.  Nothing is
// marked before a step is selected.  Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from '../solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('testdaykeys', [`export { default as TestDayPage } from './src/pages/TestDayPage.tsx';`], {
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

test('J starts at the next open step, and the arrow keys stay with the page until then', async () => {
  sessionStorage.setItem('kinetic.testday.unsaved', '# Checks\n\n## One\n\n- [ ] **1.1** Charge\n- [ ] **1.2** Wheels\n- [ ] **1.3** Arm\n');
  const p = await D.mount(M.createElement(M.TestDayPage));
  const wait = () => M.act(() => new Promise((r) => setTimeout(r, 60)));
  await wait();
  /** Presses a key; true when the page took it. */
  const press = async (key) => {
    const e = new D.win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    await M.act(async () => void document.body.dispatchEvent(e));
    await wait();
    return e.defaultPrevented;
  };
  const counts = () => ['passed', 'failed', 'skipped'].map((w) => Number(new RegExp(`(\\d+) ${w}`).exec(p.host.textContent)?.[1]));
  for (const k of ['p', 'f', 's', 'u', 'ArrowDown', 'ArrowUp']) assert.equal(await press(k), false, k);
  assert.deepEqual(counts(), [0, 0, 0]);
  assert.equal(await press('j'), true);
  await press('p');
  assert.deepEqual(counts(), [1, 0, 0]);
  await press('s');
  assert.deepEqual(counts(), [1, 0, 1]);
  await p.unmount();
  // Opened again: K starts at the step that is still open.
  const q = await D.mount(M.createElement(M.TestDayPage));
  await wait();
  await press('k');
  await press('f');
  assert.match(q.host.textContent, /1 passed.*1 failed.*1 skipped/);
  await q.unmount();
  sessionStorage.removeItem('kinetic.testday.unsaved');
});
