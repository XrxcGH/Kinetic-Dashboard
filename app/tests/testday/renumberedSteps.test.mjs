// Test Day results stay with their step when the checklist file gets other step numbers.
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
const { loadSession, saveSession } = await import('../../src/pages/testday/session.ts');

const FILE = 'docs/TEST_DAY.md';
const list = (...steps) => parseChecklist(['# Test day', '## Drive', ...steps.map((s) => '- [ ] ' + s)].join('\n'));
const pass = (steps, id, notes = '') => {
  store.clear();
  const s = loadSession(FILE, list(...steps));
  s.results[id] = { ...s.results[id], status: 'pass', notes, doneAt: '2026-12-27T10:00:00.000Z' };
  saveSession(s);
};

test('a result moves with its step, and a new step at the old number is not done', () => {
  pass(['**3.1** Battery', '**3.2** Drive forward', '**3.3** Turn'], 'i-3.2', 'straight');
  const s = loadSession(FILE, list('**3.1** Battery', '**3.2** Check the encoder cables', '**3.3** Drive forward', '**3.4** Turn'));
  assert.equal(s.results['i-3.2'].status, 'todo');
  assert.equal(s.results['i-3.2'].notes, '');
  assert.equal(s.results['i-3.3'].status, 'pass');
  assert.equal(s.results['i-3.3'].notes, 'straight');
  assert.equal(s.results['i-3.4'].status, 'todo');
});

test('a result moves with a step that has no number', () => {
  pass(['Drive forward'], 'i-h-drive-1');
  const s = loadSession(FILE, list('Check the encoder cables', 'Drive forward'));
  assert.deepEqual(Object.values(s.results).slice(0, 2).map((r) => r.status), ['todo', 'pass']);
});

test('a step with other words is to do again and keeps its notes', () => {
  pass(['**1** Set 4 volts'], 'i-1', 'ok at noon');
  const r = loadSession(FILE, list('**1** Set 8 volts')).results['i-1'];
  assert.deepEqual([r.status, r.notes, r.doneAt], ['todo', 'ok at noon', undefined]);
});

test('steps with the same words keep their own results', () => {
  pass(['**1** Press STOP', '**2** Press STOP'], 'i-2');
  const s = loadSession(FILE, list('**1** Press STOP', '**2** Press STOP'));
  assert.deepEqual([s.results['i-1'].status, s.results['i-2'].status], ['todo', 'pass']);
});

test('a session from an older Kinetic keeps its results', () => {
  store.clear();
  store.set('kinetic.testday.session.' + FILE, JSON.stringify({ file: FILE, title: 'Test day', startedAt: '2026-12-27T09:00:00.000Z', results: { 'i-1': { status: 'pass', notes: '', blanks: [], captures: [] } } }));
  assert.equal(loadSession(FILE, list('**1** Battery')).results['i-1'].status, 'pass');
});
