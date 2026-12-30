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
    `export { ToastHost } from './src/components/toast.tsx';`,
    `export { DialogHost } from './src/components/Modal.tsx';`,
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
const next = (stamp) => ({ id: Math.random().toString(36).slice(2), seen: [...stamp.seen, stamp.id] });
/** The other window changes results; `tell`: this window hears of it. */
const other = (change, tell = true) => {
  const s = stored();
  change(s);
  s.stamp = next(s.stamp);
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

test('a window that comes back from the Back history, or was frozen, shows what the other one saved', async () => {
  sessionStorage.setItem('kinetic.testday.unsaved', MD);
  const p = await D.mount(M.createElement(M.TestDayPage));
  await M.act(() => new Promise((r) => setTimeout(r, 60)));
  for (const [target, type, id] of [[D.win, 'pageshow', '1.1'], [document, 'resume', '1.3']]) {
    await other(fail(`i-${id}`), false);
    await M.act(async () => void target.dispatchEvent(new D.win.Event(type)));
    assert.match(document.getElementById(`td-i-${id}`).className, /status-fail/, type);
  }
  await p.unmount();
  sessionStorage.removeItem('kinetic.testday.unsaved');
});

test('New session also clears the results of a window whose last save was not seen here yet', async () => {
  localStorage.clear();
  const s = M.loadSession('Checks', M.parseChecklist(MD));
  M.saveSession(s);
  await other(fail('i-1.1'), false);
  const theirs = stored();
  M.resetSession('Checks', M.parseChecklist(MD));
  const now = stored();
  assert.equal(now.results['i-1.1'].status, 'todo');
  assert.ok(now.stamp.seen.includes(theirs.stamp.id), 'the other window takes the empty results, and does not bring its own back');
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
  const { stamp } = JSON.parse(M.saveSession(s) && localStorage.getItem(KEY));
  localStorage.setItem(KEY, JSON.stringify({ file: 'Checks', title: 'Checks', startedAt: '2026-12-28T09:00:00.000Z', format: 2, results: {}, stamp: next(stamp) }));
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
// ------------------------------------------------------------------ a tab that still has an older version
/** It writes all of what it has, with the stamp it read (none, when it was open before the update). */
const oldTab = (s) => {
  const newValue = JSON.stringify(s);
  localStorage.setItem(KEY, newValue);
  return M.act(async () => void D.win.dispatchEvent(new D.win.StorageEvent('storage', { key: KEY, newValue })));
};
const wait = () => M.act(() => new Promise((r) => setTimeout(r, 60)));
const statuses = () => ['1.1', '1.2', '1.3'].map((n) => stored().results[`i-${n}`].status).join(' ');
const done = (status, at = Date.now(), more = {}) => ({ status, doneAt: new Date(at).toISOString(), ...more });

test('a tab with an older version wipes nothing here, and its new marks count', async () => {
  for (const stamped of [false, true]) {
    localStorage.clear();
    sessionStorage.setItem('kinetic.testday.unsaved', MD);
    const p = await D.mount(M.createElement(M.TestDayPage));
    await wait();
    const old = stored();
    if (!stamped) delete old.stamp;
    const card = (n) => document.getElementById(`td-i-${n}`);
    await M.act(async () => void [...card('1.1').querySelectorAll('button')].find((b) => b.textContent.trim() === 'Fail').click());
    await wait();
    Object.assign(old.results['i-1.2'], done('pass'));
    await oldTab(old);
    await wait();
    assert.match(card('1.1').className, /status-fail/, `stamped: ${stamped}`);
    assert.match(card('1.2').className, /status-pass/);
    assert.equal(statuses(), 'fail pass todo', 'and the storage has both again');
    // It never sees what this window wrote, and saves again.
    Object.assign(old.results['i-1.3'], done('skip'));
    await oldTab(old);
    await wait();
    assert.equal(statuses(), 'fail pass skip');
    await p.unmount();
  }
  sessionStorage.removeItem('kinetic.testday.unsaved');
});

test('an old tab that knew the last results can also take one away; what it did not know stays', async () => {
  let s = set(open(), 'i-1.1', done('pass', Date.now() - 60000));
  M.saveSession(s);
  const undone = stored();
  undone.results['i-1.1'] = { ...undone.results['i-1.1'], status: 'todo', doneAt: undefined };
  localStorage.setItem(KEY, JSON.stringify(undone));
  s = M.withOthers(s, list());
  assert.equal(s.results['i-1.1'].status, 'todo');
  // Another old tab, open since the same moment, still has the Pass: it is no news, but it is not lost without a word.
  undone.results['i-1.1'] = { ...undone.results['i-1.1'], ...done('pass', Date.now() - 60000) };
  localStorage.setItem(KEY, JSON.stringify(undone));
  s = M.withOthers(s, list());
  assert.equal(s.results['i-1.1'].status, 'todo');
  assert.match(s.results['i-1.1'].notes, /^Earlier result: Passed, .+\.$/);
  const again = M.withOthers(s, list());
  assert.equal(again.results['i-1.1'].notes, s.results['i-1.1'].notes);
});

test('an old tab: notes, values, captures, and results without a step of both stay, once', () => {
  let s = open();
  const old = stored();
  delete old.stamp;
  const cap = (text) => ({ at: '2026-12-27T10:00:00.000Z', text });
  const lost = (notes) => ({ id: 'i-9', step: 'Winch', section: 'One', lines: '', status: 'fail', notes, blanks: [], captures: [], doneAt: '2026-12-27T10:00:00.000Z' });
  s = { ...set(s, 'i-1.2', done('fail', Date.now(), { notes: 'left', blanks: ['9'], captures: [cap('a')] })), gone: [lost('mine')] };
  M.saveSession(s);
  Object.assign(old.results['i-1.2'], done('pass', Date.now() - 3600000, { notes: 'right', blanks: ['7'], captures: [cap('b')] }));
  old.gone = [lost('mine'), lost('theirs')];
  for (let i = 0; i < 3; i++) {
    localStorage.setItem(KEY, JSON.stringify(old));
    s = M.withOthers(s, list());
    const r = s.results['i-1.2'];
    assert.deepEqual([r.status, r.notes.split('\n').sort(), r.blanks, r.captures.map((c) => c.text).sort()], ['fail', ['left', 'right'], ['9'], ['a', 'b']]);
    assert.equal(M.changeText(r), 'Filled in before: 7.');
    assert.deepEqual(s.gone.map((g) => g.notes), ['mine', 'theirs']);
    M.saveSession(s);
  }
});

test('two windows that saved in the same moment keep both marks', () => {
  let s = open();
  const theirs = stored();
  s = set(s, 'i-1.1', done('pass'));
  M.saveSession(s);
  Object.assign(theirs.results['i-1.2'], done('fail'));
  localStorage.setItem(KEY, JSON.stringify({ ...theirs, stamp: next(theirs.stamp) }));
  s = M.withOthers(s, list());
  assert.deepEqual(['1.1', '1.2'].map((n) => s.results[`i-${n}`].status), ['pass', 'fail']);
  assert.equal(M.isStored(s), false, 'the storage does not have both yet');
});

test('the storage was full here, and the other window saved: what it saved stays', async () => {
  let s = open();
  const proto = Object.getPrototypeOf(localStorage);
  const { setItem } = proto;
  proto.setItem = () => {
    throw new Error('full');
  };
  s = set(s, 'i-1.1', done('pass'));
  const ok = M.saveSession(s);
  proto.setItem = setItem;
  assert.equal(ok, false);
  await other(fail('i-1.2'), false);
  M.saveSession(M.withOthers(s, list()));
  assert.equal(statuses(), 'pass fail todo');
});

test('the storage was full for both windows: a Fail from that time stays, whoever saves last', () => {
  let s = open();
  const theirs = stored();
  const now = Date.now();
  s = set(s, 'i-1.1', done('pass', now - 20000));
  M.saveSession(s);
  // The other window saves in the same moment, without this save: its Fail is from 30 s ago, and was never stored.
  Object.assign(theirs.results['i-1.2'], done('fail', now - 30000, { notes: 'left' }));
  const save = (late) => localStorage.setItem(KEY, JSON.stringify({ ...theirs, stamp: { ...next(theirs.stamp), ...(late ? { late } : {}) } }));
  save([now - 30000, now]);
  const both = M.withOthers(s, list());
  assert.deepEqual(['1.1', '1.2'].map((n) => both.results[`i-${n}`].status), ['pass', 'fail']);
  assert.equal(both.results['i-1.2'].notes, 'left');
  // Without a full storage, this window has seen such an old mark, and undid it.
  s = M.withOthers(s, list());
  save(null);
  assert.equal(M.withOthers(s, list()).results['i-1.2'].status, 'todo');
});

test('a save after a full storage says from when to when nothing could be saved', () => {
  let s = open();
  const proto = Object.getPrototypeOf(localStorage);
  const { setItem } = proto;
  proto.setItem = () => {
    throw new Error('full');
  };
  const from = Date.now();
  s = set(s, 'i-1.1', done('fail'));
  try {
    assert.equal(M.saveSession(s), false);
    assert.equal(M.saveSession(s), false);
  } finally {
    proto.setItem = setItem;
  }
  assert.equal(M.saveSession(s), true);
  const { late } = stored().stamp;
  assert.ok(late[0] >= from && late[1] >= late[0] && late[1] <= Date.now(), String(late));
  // The next save says it, too: the other window may see only that one.
  M.saveSession(s);
  assert.deepEqual(stored().stamp.late, late);
});

// ------------------------------------------------------------------ a question that is open meanwhile
test('Delete works when the other window saved while the question was open, and says so when the result is gone', async () => {
  const lost = { id: 'i-9', step: 'Winch', section: 'One', lines: '', status: 'fail', notes: 'slips', blanks: [], captures: [], doneAt: '2026-12-27T10:00:00.000Z' };
  for (const alsoGone of [false, true]) {
    localStorage.clear();
    sessionStorage.setItem('kinetic.testday.unsaved', MD);
    M.saveSession({ ...M.loadSession('Checks', list()), gone: [lost] });
    const p = await D.mount(M.createElement('div', null, M.createElement(M.TestDayPage), M.createElement(M.DialogHost), M.createElement(M.ToastHost)));
    await wait();
    await M.act(async () => void [...document.querySelectorAll('.td-gone button')].find((b) => /^Delete…$/.test(b.textContent.trim())).click());
    await other((s) => {
      fail('i-1.1')(s);
      if (alsoGone) delete s.gone;
    });
    await M.act(async () => void [...document.querySelectorAll('[aria-modal="true"] button')].find((b) => b.textContent.trim() === 'Delete').click());
    await wait();
    assert.equal(document.querySelectorAll('.td-gone').length, 0);
    assert.equal(stored().gone?.length ?? 0, 0);
    assert.equal(statuses(), 'fail todo todo');
    assert.equal(/so nothing was deleted/.test(document.body.textContent), alsoGone);
    await p.unmount();
  }
  sessionStorage.removeItem('kinetic.testday.unsaved');
});
