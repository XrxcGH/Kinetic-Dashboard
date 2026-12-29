// A browser tells only the name of a file, and an unsaved checklist has only its title.  Results that are stored for the
// same name can be of another robot: they show only after the person says so, and stay stored either way.  Run: npm test
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from '../solo/dom.mjs';

let D;
let M;
let page;
before(async () => {
  D = await setupDom('testdayname', [
    `export { default as TestDayPage } from './src/pages/TestDayPage.tsx';`,
    `export * from './src/pages/testday/session.ts';`,
    `export { DialogHost } from './src/components/Modal.tsx';`,
  ], {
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
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => page?.unmount());

const KEY = 'kinetic.testday.session.';
const md = (title) => `# ${title}\n\n## One\n\n- [ ] **1.1** Battery strapped\n- [ ] **1.2** Lift moves\n`;
const stored = (key) => JSON.parse(localStorage.getItem(KEY + key));
const status = (key) => ['1.1', '1.2'].map((n) => stored(key).results[`i-${n}`]?.status).join(' ');
const shown = () => ['1.1', '1.2'].map((n) => /status-(\w+)/.exec(document.getElementById(`td-i-${n}`)?.className ?? '')?.[1]).join(' ');
const wait = () => M.act(() => new Promise((r) => setTimeout(r, 60)));
const dialog = () => document.querySelector('[aria-modal="true"]');
const button = (name, root = document) => [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === name);
const click = async (el) => {
  await M.act(async () => void el.click());
  await wait();
};
const mount = async () => {
  page = await D.mount(M.createElement('div', null, M.createElement(M.TestDayPage), M.createElement(M.DialogHost)));
  await wait();
};
/** Open…, with this file chosen. */
const openFile = async (name, text) => {
  const create = document.createElement;
  let input;
  document.createElement = function (tag, ...rest) {
    const el = create.call(document, tag, ...rest);
    if (tag === 'input') {
      input = el;
      el.click = () => {};
    }
    return el;
  };
  try {
    await M.act(async () => void (button('Open a checklist…') ?? button('Open…')).click());
  } finally {
    document.createElement = create;
  }
  Object.defineProperty(input, 'files', { value: [{ name, text: async () => text }] });
  await M.act(async () => void input.onchange());
  await wait();
};
/** Results that a version before 1.9.37 stored, or another window. */
const save = (key, title, one = 'pass', startedAt = '2026-12-27T09:00:00.000Z') => {
  const r = (step, s) => ({ step, section: 'One', lines: '', status: s, notes: '', blanks: [], captures: [], ...(s === 'todo' ? {} : { doneAt: '2026-12-27T10:00:00.000Z' }) });
  localStorage.setItem(KEY + key, JSON.stringify({ file: key, title, startedAt, format: 2, results: { 'i-1.1': r('Battery strapped', one), 'i-1.2': r('Lift moves', 'todo') } }));
};

test('a second file with the same name shows no result of the first one, and the two never mix', async () => {
  save('TEST_DAY.md', 'Robot ONE');
  await mount();
  await openFile('TEST_DAY.md', md('Robot TWO'));
  assert.match(dialog()?.textContent ?? '', /Kinetic cannot tell here.*Robot ONE: 1 step with results, started Dec 27/s);
  assert.equal(document.getElementById('td-i-1.1') === null, true, 'nothing opens before the answer');
  assert.equal(document.activeElement.textContent, 'Start a separate checklist', 'Enter does not continue with another title');
  await click(button('Start a separate checklist'));
  assert.equal(shown(), 'todo todo');
  assert.match(page.host.textContent, /TEST_DAY\.md \(2\)/);
  const one = localStorage.getItem(`${KEY}TEST_DAY.md`);
  await click(button('Pass', document.getElementById('td-i-1.2')));
  assert.equal(status('TEST_DAY.md (2)'), 'todo pass');
  assert.equal(localStorage.getItem(`${KEY}TEST_DAY.md`), one);
  // The window of the other robot saves.
  save('TEST_DAY.md', 'Robot ONE', 'fail');
  await M.act(async () => void D.win.dispatchEvent(new D.win.StorageEvent('storage', { key: `${KEY}TEST_DAY.md` })));
  assert.equal(shown(), 'todo pass');
});

test('two files with the same name and nothing marked yet stay apart, too', async () => {
  save('TEST_DAY.md', 'Robot', 'todo');
  await mount();
  await openFile('TEST_DAY.md', md('Robot'));
  assert.match(dialog()?.textContent ?? '', /no results yet/);
  await click(button('Start a separate checklist'));
  save('TEST_DAY.md', 'Robot', 'pass');
  await M.act(async () => void D.win.dispatchEvent(new D.win.StorageEvent('storage', { key: `${KEY}TEST_DAY.md` })));
  assert.equal(shown(), 'todo todo');
});

test('the results from before the update are found again, under the name they had', async () => {
  save('TEST_DAY.md', 'Robot ONE');
  await mount();
  await openFile('TEST_DAY.md', md('Robot ONE'));
  await click(button('Continue Robot ONE'));
  assert.equal(shown(), 'pass todo');
  await click(button('Pass', document.getElementById('td-i-1.2')));
  assert.equal(status('TEST_DAY.md'), 'pass pass');
});

test('with several robots, each one can be continued, the same title first', async () => {
  save('TEST_DAY.md', 'Robot ONE', 'fail', '2026-12-28T09:00:00.000Z');
  save('TEST_DAY.md (2)', 'Robot TWO');
  save('TEST_DAY.md.txt', 'Other');
  await mount();
  await openFile('TEST_DAY.md', md('Robot TWO'));
  assert.deepEqual([...dialog().querySelectorAll('.modal-actions button')].map((b) => b.textContent), ['Cancel', 'Continue Robot TWO (2)', 'Continue Robot ONE', 'Start a separate checklist']);
  await click(button('Continue Robot TWO (2)'));
  assert.equal(shown(), 'pass todo');
  assert.equal(status('TEST_DAY.md'), 'fail todo');
});

test('Cancel opens nothing, and a new name asks nothing', async () => {
  save('TEST_DAY.md', 'Robot ONE');
  await mount();
  await openFile('TEST_DAY.md', md('Robot TWO'));
  await click(button('Cancel'));
  assert.equal(document.getElementById('td-i-1.1') === null, true);
  assert.equal(localStorage.length, 1);
  await openFile('LIFT.md', md('Lift'));
  assert.equal(dialog() === null, true);
  assert.equal(shown(), 'todo todo');
});

test('an unsaved starter asks as well, and stays under its own key after a visit to another page', async () => {
  await mount();
  await click(button('Create a starter checklist'));
  assert.equal(dialog() === null, true);
  const key = Object.keys(localStorage).find((k) => k.startsWith(KEY)).slice(KEY.length);
  await page.unmount();
  sessionStorage.clear(); // another tab
  await mount();
  await click(button('Create a starter checklist'));
  assert.match(dialog()?.textContent ?? '', /Kinetic cannot tell here/);
  await click(button('Start a separate checklist'));
  const own = `${key} (2)`;
  assert.equal(stored(own).file, own);
  await page.unmount();
  await mount();
  await click(button('Pass', document.querySelector('.testday-item')));
  assert.equal(Object.values(stored(own).results).filter((r) => r.status === 'pass').length, 1);
  assert.equal(Object.values(stored(key).results).filter((r) => r.status === 'pass').length, 0);
});

test('an opened file is still open after a visit to another page, with its results', async () => {
  await mount();
  await openFile('TEST_DAY.md', md('Robot ONE'));
  await click(button('Pass', document.getElementById('td-i-1.1')));
  await page.unmount();
  await mount();
  assert.equal(shown(), 'pass todo');
  assert.equal(status('TEST_DAY.md'), 'pass todo');
});

test('a stored text that cannot be read is not written over', async () => {
  localStorage.setItem(`${KEY}TEST_DAY.md`, '{"results');
  await mount();
  await openFile('TEST_DAY.md', md('Robot ONE'));
  assert.equal(localStorage.getItem(`${KEY}TEST_DAY.md`), '{"results');
  assert.equal(status('TEST_DAY.md (2)'), 'todo todo');
});
