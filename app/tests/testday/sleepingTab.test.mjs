// A browser window that slept (a frozen tab, or a page in the Back history) while others saved many times: what they
// cleared stays cleared.  Each window is its own copy of session.ts on one storage.  Run: npm test
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { outputFiles } = await build({
  stdin: { contents: `export * from './src/pages/testday/session.ts'; export { parseChecklist } from './src/pages/testday/parse.ts';`, resolveDir: app, loader: 'ts' },
  bundle: true, format: 'esm', write: false, platform: 'browser', logLevel: 'silent',
});
const data = new Map();
globalThis.localStorage = {
  get length() { return data.size; },
  key: (i) => [...data.keys()][i] ?? null,
  getItem: (k) => data.get(k) ?? null,
  setItem: (k, v) => void data.set(k, String(v)),
  removeItem: (k) => void data.delete(k),
};
const KEY = 'kinetic.testday.session.Checks';
const MD = '# Checks\n\n## One\n\n- [ ] **1.1** Charge\n- [ ] **1.2** Wheels ____\n- [ ] **1.3** Arm\n';
const stored = () => JSON.parse(data.get(KEY));
const statusOf = (s) => ['1.1', '1.2', '1.3'].map((n) => s.results[`i-${n}`]?.status).join(' ');
const at = (ms = 0) => new Date(Date.now() + ms).toISOString();
let count = 0;
/** Opens the checklist in a new window. */
async function open() {
  const S = await import(`data:text/javascript;base64,${Buffer.from(`${outputFiles[0].text}\n// ${++count}`).toString('base64')}`);
  const list = S.parseChecklist(MD);
  const w = { S, list, s: S.loadSession('Checks', list) };
  /** What the page does before each save, and when it hears of another window. */
  w.look = () => (w.s = S.withOthers(w.s, list));
  w.save = () => (w.look(), assert.equal(S.saveSession(w.s), true));
  w.set = (id, r) => {
    w.s = { ...w.s, results: { ...w.s.results, [id]: { ...w.s.results[id], ...r } } };
    w.save();
  };
  /** Each letter of a note is one save. */
  w.type = (id, n) => {
    for (let i = 0; i < n; i++) w.set(id, { notes: `${w.s.results[id].notes}x` });
  };
  w.reset = () => (w.s = S.resetSession('Checks', list));
  w.save();
  return w;
}
beforeEach(() => data.clear());

for (const saves of [2, 39, 41, 300]) {
  test(`a cleared mark stays cleared after ${saves} saves`, async () => {
    const [A, B] = [await open(), await open()];
    A.look();
    A.set('i-1.1', { status: 'pass', doneAt: at() });
    A.set('i-1.3', { status: 'fail', doneAt: at() });
    B.look();
    assert.equal(statusOf(B.s), 'pass todo fail');
    A.set('i-1.1', { status: 'todo', doneAt: undefined });
    A.type('i-1.2', saves);
    // B is back: by itself, or with a mark at once.
    B.set('i-1.2', { status: 'pass', doneAt: at() });
    A.look();
    assert.deepEqual([statusOf(B.s), statusOf(A.s), statusOf(stored())], Array(3).fill('todo pass fail'));
    assert.equal(B.s.results['i-1.2'].notes.length, saves);
  });

  test(`a new session stays new after ${saves} saves, and so does a deleted result`, async () => {
    const [A, B] = [await open(), await open()];
    A.look();
    A.s = { ...A.s, gone: [{ id: 'i-9', step: 'Winch', section: 'One', lines: '', status: 'fail', notes: 'slips', blanks: [], captures: [], doneAt: at() }] };
    A.set('i-1.1', { status: 'pass', doneAt: at() });
    B.look();
    assert.equal(B.s.gone.length, 1);
    A.s = { ...A.s, gone: undefined };
    A.type('i-1.2', saves);
    B.save();
    assert.equal(stored().gone?.length ?? 0, 0);
    A.look();
    A.reset();
    A.type('i-1.3', saves);
    B.save();
    A.look();
    for (const x of [A.s, B.s, stored()]) assert.deepEqual([statusOf(x), x.results['i-1.2'].notes, x.results['i-1.3'].notes.length], ['todo todo todo', '', saves]);
  });
}

test('the list of windows stays short over a season, and a window from before is still known', async () => {
  const B = await open();
  B.set('i-1.1', { status: 'pass', doneAt: at() });
  const A = await open();
  A.set('i-1.1', { status: 'todo', doneAt: undefined });
  for (let i = 0; i < 80; i++) (await open()).set('i-1.2', { notes: `${i}` });
  const { stamp } = stored();
  assert.ok(JSON.stringify(stamp).length < 4000, `${JSON.stringify(stamp).length}`);
  B.save();
  assert.equal(statusOf(stored()), 'todo todo todo');
  assert.equal(stored().results['i-1.2'].notes, '79');
});

test('two windows that did not know of each other keep both marks, also when many windows were open before', async () => {
  for (let i = 0; i < 60; i++) await open();
  const [A, B] = [await open(), await open()];
  A.look();
  const before = data.get(KEY);
  A.set('i-1.1', { status: 'pass', doneAt: at() });
  data.set(KEY, before); // B's save, begun in the same moment, takes its place
  B.set('i-1.2', { status: 'fail', doneAt: at() });
  A.save();
  assert.equal(statusOf(stored()), 'pass fail todo');
});

// ------------------------------------------------------------------ older versions
/** A tab with 1.9.37 or 1.9.38 saves: a random id, and only the last 40 it knows. */
const save37 = (change) => {
  const s = stored();
  change(s);
  s.stamp = { id: Math.random().toString(36).slice(2, 10), seen: [...s.stamp.seen, s.stamp.id].filter(Boolean).slice(-40) };
  data.set(KEY, JSON.stringify(s));
};
test('a tab with 1.9.37 or 1.9.38 did the many saves, or some of them', async () => {
  for (const [old, own] of [[60, 0], [3, 60], [60, 60], [1, 0]]) {
    data.clear();
    const [A, B] = [await open(), await open()];
    A.look();
    A.set('i-1.1', { status: 'pass', doneAt: at() });
    save37((s) => (s.results['i-1.3'].notes = 'seen'));
    B.look();
    assert.equal(statusOf(B.s), 'pass todo todo');
    save37((s) => Object.assign(s.results['i-1.1'], { status: 'todo', doneAt: undefined }));
    for (let i = 1; i < old; i++) save37((s) => (s.results['i-1.2'].notes += 'x'));
    A.look();
    if (own) A.type('i-1.2', own);
    B.set('i-1.3', { status: 'pass', doneAt: at() });
    assert.equal(statusOf(stored()), 'todo todo pass', `${old} old saves, ${own} new ones`);
  }
});

test('a tab with 1.9.36 or older starts a new session: the later one counts whole, and an unsaved edit here stays', async () => {
  const B = await open();
  B.set('i-1.1', { status: 'pass', doneAt: at(-60000) });
  data.set(KEY, JSON.stringify({ file: 'Checks', title: 'Checks', startedAt: at(1000), format: 2, results: {} }));
  B.set('i-1.2', { notes: 'typed here' });
  assert.equal(statusOf(stored()), 'todo todo todo');
  assert.equal(stored().results['i-1.2'].notes, 'typed here');
});

test('stored data of an older version is read as before, and a 1.9.38 tab still finds its last save', async () => {
  data.set(KEY, JSON.stringify({ file: 'Checks', title: 'Checks', startedAt: at(-1000), results: { 'i-1.1': { step: 'Charge', section: 'One', status: 'pass', notes: 'n', blanks: [], captures: [], doneAt: at(-500) } }, stamp: { id: 'abc', seen: ['x'] } }));
  const A = await open();
  assert.equal(statusOf(A.s), 'pass todo todo');
  assert.ok(stored().stamp.seen.includes('abc'));
  const { id } = stored().stamp;
  A.type('i-1.2', 5);
  assert.ok(typeof id === 'string' && stored().stamp.seen.includes(id));
  A.type('i-1.2', 100);
  assert.ok(stored().stamp.seen.length <= 40);
});

test('both windows changed one note: the common words stay once, and a deleted word stays deleted', async () => {
  const [A, B] = [await open(), await open()];
  A.set('i-1.1', { notes: 'left slips' });
  B.look();
  const base = B.s;
  A.set('i-1.1', { notes: 'left slips a lot' });
  B.s = { ...base, results: { ...base.results, 'i-1.1': { ...base.results['i-1.1'], notes: 'left slips, right too' } } };
  B.save();
  assert.equal(B.s.results['i-1.1'].notes.split('\n').length, 2, 'not cut within a word');
  A.look();
  A.set('i-1.3', { notes: 'one two' });
  B.look();
  A.set('i-1.3', { notes: 'one two three' });
  B.set('i-1.3', { notes: 'one two four' });
  assert.equal(stored().results['i-1.3'].notes, 'one two three\nfour');
  A.look();
  A.set('i-1.3', { notes: 'one two three\nfour five' });
  B.set('i-1.3', { notes: 'two three\nfour' });
  assert.equal(stored().results['i-1.3'].notes, 'two three\nfour\nfive');
});

// A clear has its own time, so one that waited in a full storage cannot take back a mark that was made after it.
for (const [what, offset, end] of [['before', -1000, 'fail'], ['after', 1000, 'todo']]) {
  test(`a clear made with a full storage, ${what} the other window's Fail, ends as ${end}`, async () => {
    const [A, B] = [await open(), await open()];
    A.look();
    A.set('i-1.1', { status: 'pass', doneAt: at(-5000) });
    B.look();
    const write = localStorage.setItem;
    const full = () => {
      throw new Error('full');
    };
    const change = (w, r) => {
      w.look();
      w.s = { ...w.s, results: { ...w.s.results, 'i-1.1': { ...w.s.results['i-1.1'], ...r } } };
      return w.S.saveSession(w.s);
    };
    try {
      localStorage.setItem = full;
      assert.equal(change(B, { status: 'todo', doneAt: undefined, clearedAt: at(offset) }), false);
      assert.equal(change(A, { status: 'fail', doneAt: at() }), false);
    } finally {
      localStorage.setItem = write;
    }
    A.save();
    B.save();
    A.look();
    B.look();
    for (const x of [A.s, B.s, stored()]) assert.equal(x.results['i-1.1'].status, end);
  });
}
