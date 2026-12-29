// Test Day after the checklist file changed: no result moves to a step it was not given to, and when it is not clear
// which step a result belongs to, the step is to do again (M-DATA-0).
import test from 'node:test';
import assert from 'node:assert/strict';
import '../practice/seasonHooks.mjs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
};
const { parseChecklist } = await import('../../src/pages/testday/parse.ts');
const { changeText, loadSession, reportMarkdown, saveSession, stepKeys } = await import('../../src/pages/testday/session.ts');

const FILE = 'docs/TEST_DAY.md';
const KEY = 'kinetic.testday.session.' + FILE;
const md = (text) => parseChecklist(['# Test day', ...text].join('\n'));
/** Opens the checklist and saves it, as the page does. */
const open = (text) => {
  const s = loadSession(FILE, md(text));
  saveSession(s);
  return s;
};
/** Opens it and gives the steps these results, by step number. */
const run = (text, given) => {
  const s = open(text);
  for (const [num, status] of Object.entries(given)) {
    s.results['i-' + num] = { ...s.results['i-' + num], status, notes: `${status} ${num}`, doneAt: '2026-12-27T10:00:00.000Z' };
  }
  saveSession(s);
};
const put = (results) => store.set(KEY, JSON.stringify({ file: FILE, title: 'Test day', startedAt: '2026-12-27T09:00:00.000Z', results }));
const statuses = (text) => {
  const s = open(text);
  return md(text).items.map((i) => s.results[i.id].status);
};
test.beforeEach(() => store.clear());

test('A: a new Failed is not replaced by the Passed the step had under an older number', () => {
  run(['## Safety', '- [ ] **1.1** Battery', '- [ ] **1.2** Wheels', '- [ ] **1.3** STOP works'], { 1.3: 'pass' });
  run(['## Safety', '- [ ] **1.1** Battery', '- [ ] **1.2** STOP works'], { 1.2: 'fail' });
  const list = md(['## Safety', '- [ ] **1.1** Cables', '- [ ] **1.2** Battery', '- [ ] **1.3** STOP works']);
  const s = loadSession(FILE, list);
  assert.equal(s.results['i-1.3'].status, 'fail');
  assert.match(reportMarkdown(s, list), /\| 0 \| 1 \| 0 \| 2 \|/);
});

test('B: a step of another section with the same words gets no result nobody gave it', () => {
  const both = ['## Match 1', '- [ ] **1.1** Drive', '- [ ] **1.2** Stop', '## Match 2', '- [ ] **2.1** Drive', '- [ ] **2.2** Stop'];
  for (const n of ['1', '2']) {
    store.clear();
    run(both, { 1.1: 'pass', 1.2: 'pass' });
    assert.deepEqual(statuses(['## Match 2', `- [ ] **${n}.1** Drive`, `- [ ] **${n}.2** Stop`]), ['todo', 'todo']);
  }
  store.clear();
  run(both, { 1.1: 'pass' });
  assert.deepEqual(statuses(['## Match 2', '- [ ] **1.1** Drive', '## Match 3', '- [ ] **2.1** Drive']), ['todo', 'todo'], 'the same numbers');
});

test('B: a section inside another one counts with it', () => {
  run(['## Match 1', '### Drive', '- [ ] **1.1** Stop'], { 1.1: 'pass' });
  assert.deepEqual(statuses(['## Match 2', '### Drive', '- [ ] **1.1** Stop']), ['todo']);
});

test('C: steps with the same words in one section are to do again when their number of copies changes', () => {
  const steps = (n) => ['## Safety', ...Array.from({ length: n }, (_, i) => `- [ ] **${i + 1}** Press STOP`)];
  run(steps(3), { 1: 'pass' });
  const s = open(steps(4));
  assert.deepEqual(['1', '2', '3', '4'].map((n) => s.results['i-' + n].status), ['todo', 'todo', 'todo', 'todo']);
  assert.equal(s.results['i-1'].again, true);
  assert.equal(s.results['i-1'].notes, '', 'no note that may be of another step');
  assert.deepEqual(s.gone.map((g) => g.notes), ['pass 1'], 'the notes are not lost');
  assert.match(reportMarkdown(s, md(steps(4))), /not clear which earlier result belongs to this step/);
  run(steps(4), { 1: 'pass', 4: 'fail' });
  assert.deepEqual(statuses(steps(4)), ['pass', 'todo', 'todo', 'fail'], 'done again, they stay');
  assert.deepEqual(statuses(steps(1)), ['todo']);
  run(steps(1), { 1: 'pass' });
  assert.deepEqual(statuses(steps(1)), ['pass'], 'nothing left over makes it to do again');
});

test('D: results without step words (before 1.9.29) are to do again, and stay in sight at the end', () => {
  put({ 'i-1': { status: 'pass', notes: 'ok', blanks: ['4'], captures: [] }, 'i-2': { status: 'fail', notes: '', blanks: [], captures: [] } });
  const s = open(['## Drive', '- [ ] **1** Cables ____', '- [ ] **2** Battery', '- [ ] **3** Turn']);
  assert.deepEqual(['1', '2', '3'].map((n) => [s.results['i-' + n].status, s.results['i-' + n].again]), [['todo', true], ['todo', true], ['todo', undefined]]);
  assert.deepEqual([s.results['i-1'].notes, s.results['i-1'].blanks], ['', ['']]);
  assert.deepEqual(s.gone.map((g) => [g.id, g.status, g.notes, g.blanks]), [['i-1', 'pass', 'ok', ['4']], ['i-2', 'fail', '', []]]);
});

test('"Do it again" gives a reason that is true for results of an older version, and never shows on a step with a result', () => {
  const text = ['## Drive', '- [ ] **1** Battery'];
  put({ 'i-1': { status: 'pass', notes: '', blanks: [], captures: [] } });
  const s = open(text);
  assert.match(changeText(s.results['i-1']), /or the result is from an older version of Kinetic\. Do it again\./);
  // Kinetic 1.9.31 marked it without anything else.
  assert.match(changeText({ ...s.results['i-1'], mixed: undefined }), /or the result is from an older version of Kinetic\. Do it again\./);
  // Kinetic 1.9.30 passes the step and keeps the fields that it does not know.
  s.results['i-1'] = { ...s.results['i-1'], status: 'pass', doneAt: '2026-12-27T10:00:00.000Z' };
  saveSession(s);
  const now = open(text);
  assert.equal(now.results['i-1'].status, 'pass');
  assert.equal(changeText(now.results['i-1']), '');
  assert.doesNotMatch(reportMarkdown(now, md(text)), /Do it again/);
});
test('results of 1.9.29 and 1.9.30 (words, no section) stay only with words that are there once', () => {
  const r = (step, status) => ({ step, status, notes: '', blanks: [], captures: [] });
  put({ 'i-1.1': r('Battery', 'pass'), 'i-1.2': r('STOP works', 'fail'), 'i-1.3': r('STOP works', 'pass') });
  assert.deepEqual(statuses(['## Safety', '- [ ] **1.1** Cables', '- [ ] **1.2** Battery', '- [ ] **1.3** STOP works']), ['todo', 'pass', 'todo']);
});

test('a heading that only gets another number keeps its results; other words do not', () => {
  run(['## 2 Driving', '- [ ] **2.1** Turn'], { 2.1: 'pass' });
  assert.deepEqual(statuses(['## 1 New', '- [ ] **1.1** New', '## 3 Driving', '- [ ] **3.1** Turn']), ['todo', 'pass']);
  store.clear();
  run(['## 4 volts', '- [ ] **1** Turn'], { 1: 'pass' });
  assert.deepEqual(statuses(['## 8 volts', '- [ ] **1** Turn']), ['todo']);
});

test('a step that was gone for a while gets its result back', () => {
  run(['## Drive', '- [ ] **1** Battery', '- [ ] **2** Turn'], { 1: 'pass' });
  assert.deepEqual(statuses(['## Drive', '- [ ] **1** Turn']), ['todo']);
  assert.deepEqual(statuses(['## Drive', '- [ ] **1** Battery', '- [ ] **2** Turn']), ['pass', 'todo']);
});

test('damaged results load without a crash', () => {
  put({ 'i-1': null, 'i-2': 'x', 'i-3': { step: 'C', status: 'great', notes: 5 }, 'i-4': { step: 'D ____', status: 'pass' } });
  assert.deepEqual(statuses(['## Drive', '- [ ] **1** A', '- [ ] **2** B', '- [ ] **3** C', '- [ ] **4** D ____']), ['todo', 'todo', 'todo', 'pass']);
  put([]);
  assert.deepEqual(statuses(['- [ ] **1** A']), ['todo']);
  assert.ok(JSON.parse(store.get(KEY)).results['i-1']);
});

test('E: a step keeps its key when its number changes, and no two steps share one', () => {
  const a = md(['## Drive', '- [ ] **1** Turn', '- [ ] **2** Stop', '- [ ] **3** Stop']);
  const b = md(['## Drive', '- [ ] **1** Cables', '- [ ] **2** Turn', '- [ ] **3** Stop', '- [ ] **4** Stop']);
  const keys = (l) => l.items.map((i) => stepKeys(l).get(i.id));
  assert.deepEqual(keys(a), keys(b).slice(1));
  assert.equal(new Set(keys(b)).size, 4);
});
