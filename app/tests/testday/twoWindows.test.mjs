// One checklist open in two browser windows: neither erases what the other one saved, and each shows it.  The second
// window is played by writing to the storage as it would, with its event.  Run: npm test
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from '../solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('testdaywindows', [
    `export { default as TestDayPage } from './src/pages/TestDayPage.tsx';`,
    `export * from './src/pages/testday/session.ts';`,
    `export { parseChecklist } from './src/pages/testday/parse.ts';`,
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
beforeEach(() => localStorage.clear());

const KEY = 'kinetic.testday.session.Checks';
const MD = '# Checks\n\n## One\n\n- [ ] **1.1** Charge\n- [ ] **1.2** Wheels ____\n- [ ] **1.3** Arm\n';
const stored = () => JSON.parse(localStorage.getItem(KEY));
/** The other window changes results; `tell`: this window hears of it. */
const other = (change, tell = true) => {
  const s = stored();
  change(s);
  const newValue = JSON.stringify(s);
  localStorage.setItem(KEY, newValue);
  return M.act(async () => void (tell && D.win.dispatchEvent(new D.win.StorageEvent('storage', { key: KEY, newValue }))));
};
const fail = (id, at = new Date().toISOString()) => (s) => (s.results[id] = { ...s.results[id], status: 'fail', doneAt: at });

test('a Fail of the other window shows here, and stays when this one passes another step', async () => {
  for (const tell of [true, false]) {
    localStorage.clear();
    sessionStorage.setItem('kinetic.testday.unsaved', MD);
    const p = await D.mount(M.createElement(M.TestDayPage));
    const wait = () => M.act(() => new Promise((r) => setTimeout(r, 60)));
    await wait();
    await other(fail('i-1.1'), tell);
    const card = (n) => document.getElementById(`td-i-${n}`);
    if (tell) assert.match(card('1.1').className, /status-fail/);
    const text = localStorage.getItem(KEY);
    await wait();
    assert.equal(localStorage.getItem(KEY), text, 'it is not written again');
    await M.act(async () => void [...card('1.2').querySelectorAll('button')].find((b) => b.textContent.trim() === 'Pass').click());
    await wait();
    assert.deepEqual(['1.1', '1.2'].map((n) => stored().results[`i-${n}`].status), ['fail', 'pass'], `told: ${tell}`);
    assert.match(card('1.1').className, /status-fail/);
    assert.match(card('1.2').className, /status-pass/);
    await p.unmount();
  }
  sessionStorage.removeItem('kinetic.testday.unsaved');
});

const list = () => M.parseChecklist(MD);
const open = () => {
  const s = M.loadSession('Checks', list());
  M.saveSession(s);
  return s;
};
const set = (s, id, r) => ({ ...s, results: { ...s.results, [id]: { ...s.results[id], ...r } } });

test('both windows changed one step: notes, values, and captures of both stay, and the newer mark counts', async () => {
  const s = open();
  const cap = (text) => ({ at: '2026-12-27T10:00:00.000Z', text });
  await other((x) => Object.assign(x.results['i-1.2'], { status: 'fail', doneAt: '2026-12-27T10:05:00.000Z', notes: 'left slips', captures: [cap('b')] }), false);
  const older = set(s, 'i-1.2', { status: 'pass', doneAt: '2026-12-27T10:01:00.000Z', notes: 'right is loose', blanks: ['12'], captures: [cap('a')] });
  const r = M.withOthers(older, list()).results['i-1.2'];
  assert.deepEqual([r.status, r.blanks, r.captures.map((c) => c.text)], ['fail', ['12'], ['b', 'a']]);
  assert.match(r.notes, /left slips\nright is loose/);
});

test('both windows filled the same blank: this one counts, and the step says what the other one had, also in the report', async () => {
  let s = open();
  await other((x) => (x.results['i-1.2'].blanks = ['7']), false);
  s = M.withOthers(set(s, 'i-1.2', { status: 'pass', doneAt: '2026-12-27T10:00:00.000Z', blanks: ['9'] }), list());
  M.saveSession(s);
  s = M.loadSession('Checks', list());
  const r = s.results['i-1.2'];
  assert.deepEqual([r.status, r.blanks], ['pass', ['9']]);
  assert.equal(M.changeText(r), 'Filled in before: 7.');
  assert.match(M.reportMarkdown(s, list()), /Filled in before: 7\./);
});

test('what this window removed or undid stays so', async () => {
  let s = set(open(), 'i-1.1', { status: 'pass', doneAt: '2026-12-27T10:00:00.000Z', notes: 'charged twice' });
  M.saveSession(s);
  await other(fail('i-1.3'), false);
  s = set(s, 'i-1.1', { status: 'todo', doneAt: undefined, notes: 'charged' });
  const now = M.withOthers(s, list());
  assert.deepEqual(['1.1', '1.3'].map((n) => now.results[`i-${n}`].status), ['todo', 'fail']);
  assert.equal(now.results['i-1.1'].notes, 'charged');
});

test('a new session in the other window counts here, and a storage that is empty or damaged takes nothing away', async () => {
  const s = set(open(), 'i-1.1', { status: 'pass', doneAt: '2026-12-27T10:00:00.000Z' });
  M.saveSession(s);
  const mine = set(s, 'i-1.2', { notes: 'typed here' });
  for (const text of [null, '{"results', 'null', '[]']) {
    if (text === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, text);
    assert.equal(M.withOthers(mine, list()) === mine, true, String(text));
  }
  localStorage.setItem(KEY, JSON.stringify({ file: 'Checks', title: 'Checks', startedAt: '2026-12-28T09:00:00.000Z', format: 2, results: {} }));
  const now = M.withOthers(mine, list());
  assert.deepEqual([now.results['i-1.1'].status, now.results['i-1.2'].notes, now.startedAt], ['todo', 'typed here', '2026-12-28T09:00:00.000Z']);
});

test('the other window has another version of the checklist: its results come to the steps of this one, or stay in sight', async () => {
  const s = open();
  await other((x) => {
    x.results = { 'i-1.1': { step: 'Arm', section: 'One', lines: '', status: 'fail', notes: 'arm', blanks: [], captures: [], doneAt: '2026-12-27T10:00:00.000Z' }, 'i-1.2': { step: 'Claw', section: 'One', lines: '', status: 'pass', notes: 'claw', blanks: [], captures: [], doneAt: '2026-12-27T10:00:00.000Z' } };
  }, false);
  const now = M.withOthers(set(s, 'i-1.1', { notes: 'here' }), list());
  assert.deepEqual([now.results['i-1.1'].notes, now.results['i-1.3'].status, now.gone.map((g) => g.notes)], ['here', 'fail', ['claw']]);
});