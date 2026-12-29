// The copy of the page's storage in a file (electron/lib/pageStorage.ts, src/lib/storageCopy.ts).  Chromium starts with an
// empty storage when it cannot read its own files, and deletes them; nothing that was kept there may be lost by that.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pageStorage } from '../electron/lib/pageStorage.ts';
import { COPY_MARK, startStorageCopy } from '../src/lib/storageCopy.ts';
import { storageNotice } from '../src/lib/storageCopyText.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-storagecopy-'));
const read = fs.readFileSync;
after(() => {
  fs.readFileSync = read;
  fs.rmSync(tmp, { recursive: true, force: true });
});

class FakeStorage {
  #m = new Map();
  constructor(o = {}) { for (const [k, v] of Object.entries(o)) this.#m.set(k, v); }
  get length() { return this.#m.size; }
  key(i) { return [...this.#m.keys()][i] ?? null; }
  getItem(k) { return this.#m.get(k) ?? null; }
  setItem(k, v) { this.#m.set(String(k), String(v)); }
  removeItem(k) { this.#m.delete(k); }
  clear() { this.#m.clear(); }
}
const real = Object.fromEntries(['setItem', 'removeItem', 'clear'].map((k) => [k, FakeStorage.prototype[k]]));
const all = (s) => Object.fromEntries(Array.from({ length: s.length }, (_, i) => s.key(i)).filter((k) => k !== COPY_MARK).sort().map((k) => [k, s.getItem(k)]));
/** The storage as Chromium has it on the disk now. */
const snap = (s) => new FakeStorage(Object.fromEntries(Array.from({ length: s.length }, (_, i) => [s.key(i), s.getItem(s.key(i))])));

let dir;
let n = 0;
let asked;
beforeEach(() => {
  fs.readFileSync = read;
  Object.assign(FakeStorage.prototype, real);
  dir = path.join(tmp, `u${++n}`);
  fs.mkdirSync(dir);
  asked = 0;
});
const file = () => path.join(dir, 'page-storage.json');
const onDisk = () => JSON.parse(read(file(), 'utf8')).items;
const kept = (why = 'before') => fs.readdirSync(dir).filter((f) => f.startsWith(`page-storage.${why}-`)).sort();
const keptItems = () => kept().map((f) => JSON.parse(read(path.join(dir, f), 'utf8')).items);
/** Another program has the copy open.  `rename`: it cannot be renamed or replaced either. */
const rename = fs.promises.rename;
function hold(renameToo = false) {
  fs.readFileSync = (f, ...a) => {
    if (String(f) === file()) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    return read(f, ...a);
  };
  if (renameToo)
    fs.promises.rename = async (a, b) => {
      if (a === file() || b === file()) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      return rename(a, b);
    };
}
const free = () => {
  fs.readFileSync = read;
  fs.promises.rename = rename;
};
/** One run of Kinetic on this storage. */
function run(store, { ask = () => (asked++, false), usedBefore = true } = {}) {
  Object.assign(FakeStorage.prototype, real);
  const main = pageStorage({ dir, ask, usedBefore, log: () => {} });
  const said = startStorageCopy(store, { load: (m, items) => main.load(m, structuredClone(items)), save: (c) => main.save(structuredClone(c)) });
  return { main, said, title: storageNotice(said)?.title ?? null, text: storageNotice(said)?.text ?? '', end: async () => (said.flush(), await main.flush()) };
}
/** A run of a version that keeps no copy. */
const older = (store, change) => (Object.assign(FakeStorage.prototype, real), change(store));
const T = 'kinetic.testday.session.a';
const data = { 'kinetic.layouts': '[1]', 'kinetic.tagMap.teamTags': '{}', [T]: '{"done":2}' };
const RESTORED = 'Saved data restored';
const TWO = 'Two versions of saved data';
const UNREAD = 'Copy of saved data not read';
const MISSING = 'Saved data is missing';

// Every state at a start, from the first row that fits:
//
//  storage                                  | copy                         | storage and copy then hold      | another file        | said
//  empty                                    | none, never used before      | nothing                         |                     |
//  empty                                    | none, used before            | nothing                         |                     | missing
//  empty                                    | damaged                      | nothing                         | damaged-: the copy  | missing
//  empty                                    | in use, "Try again"          | (the row for the free copy)     |                     |
//  empty                                    | in use, "Start without it"   | nothing                         | before-: the copy   | not read
//  has data                                 | none                         | the storage                     |                     |
//  has data                                 | in use or damaged            | the storage                     | before-, damaged-   | not read
//  has the copy's last change               | any                          | the storage                     |                     |
//  empty                                    | any                          | the copy                        |                     | restored, once
//  as Kinetic left it, all of it in the copy| any                          | the copy                        |                     |
//  only starts after "Start without it", all  |                              |                                 |                     |
//  of them without a readable copy          | another value for some key   | both, those from the copy       | before-: the storage| restored
//  anything else                            | no other value for a key     | both                            |                     | restored
//  anything else                            | another value for some key   | both, those from the storage    | before-: the copy   | two versions
//
// "In use" while the copy cannot even be renamed: it keeps its name, and the next start is one of the last three rows.
const ROWS = [
  { name: 'new install', usedBefore: false, want: {}, title: null },
  { name: 'emptied before there was a copy', want: {}, title: MISSING },
  { name: 'empty, damaged copy', copy: '{"seq":3,"ite', want: {}, damaged: 1, title: MISSING },
  { name: 'empty, copy in use, try again', before: (s) => s, storage: () => new FakeStorage(), held: true, again: true, want: data, title: RESTORED },
  { name: 'empty, copy in use, start without it', before: (s) => s, storage: () => new FakeStorage(), held: true, want: {}, kept: [data], title: UNREAD },
  { name: 'update from a version without the copy', storage: () => new FakeStorage(data), want: data, title: null },
  { name: 'data, damaged copy', storage: () => new FakeStorage(data), copy: '[]', want: data, damaged: 1, title: UNREAD },
  { name: 'data, copy in use', before: (s) => s, held: true, want: data, kept: [data], title: UNREAD },
  { name: 'the last change was not copied, or an older Kinetic changed it', before: (s) => s, then: (s) => (s.setItem('kinetic.layouts', '[7]'), s.removeItem(T)), want: { 'kinetic.layouts': '[7]', 'kinetic.tagMap.teamTags': '{}' }, title: null },
  { name: 'emptied', before: (s) => s, storage: () => new FakeStorage(), want: data, title: RESTORED },
  { name: 'behind the copy', before: (s) => s, storage: (s) => snap(s), after: (s) => (s.setItem('kinetic.layouts', '[2]'), s.removeItem(T)), want: { 'kinetic.layouts': '[2]', 'kinetic.tagMap.teamTags': '{}' }, title: null },
  { name: 'only the session after "Start without it"', without: true, want: { ...data, 'kinetic.new': '1' }, kept: [{ [T]: '{"done":7}', 'kinetic.new': '1' }], title: RESTORED },
  { name: 'two sessions in a row without the copy', without: 2, want: { ...data, 'kinetic.new': '1', 'kinetic.second': '1' }, kept: [{ [T]: '{"done":8}', 'kinetic.new': '1', 'kinetic.second': '1' }], title: RESTORED },
  { name: 'that session, an older Kinetic, and one more without the copy', without: 2, between: (s) => s.setItem('kinetic.old', '1'), want: { ...data, 'kinetic.new': '1', 'kinetic.old': '1', 'kinetic.second': '1', [T]: '{"done":8}' }, kept: [data], title: TWO },
  { name: 'that session, then an older Kinetic changed it', without: true, then: (s) => s.setItem(T, '{"done":8}'), want: { ...data, 'kinetic.new': '1', [T]: '{"done":8}' }, kept: [data], title: TWO },
  { name: 'emptied, then an older Kinetic wrote other keys', before: (s) => s, storage: () => new FakeStorage({ 'kinetic.new': '1' }), want: { ...data, 'kinetic.new': '1' }, title: RESTORED },
  { name: 'emptied, then an older Kinetic wrote the same key', before: (s) => s, storage: () => new FakeStorage({ [T]: '{"done":1}' }), want: { ...data, [T]: '{"done":1}' }, kept: [data], title: TWO },
  { name: 'behind the copy, then an older Kinetic changed it', before: (s) => s, storage: (s) => snap(s), after: (s) => s.setItem(T, '{"done":3}'), then: (s) => s.setItem(T, '{"done":9}'), want: { ...data, [T]: '{"done":9}' }, kept: [{ ...data, [T]: '{"done":3}' }], title: TWO },
];
for (const r of ROWS)
  test(`the table: ${r.name}`, async () => {
    let s = new FakeStorage(r.before || r.without ? data : {});
    if (r.without) {
      await run(s).end();
      hold(true);
      s = new FakeStorage();
      const b = run(s); // Start without it
      s.setItem(T, '{"done":7}');
      s.setItem('kinetic.new', '1');
      await b.end();
      if (r.between) older(s, r.between);
      if (r.without === 2) {
        const again = run(s);
        s.setItem(T, '{"done":8}');
        s.setItem('kinetic.second', '1');
        await again.end();
      }
      free();
      asked = 0;
    } else if (r.before) {
      const first = run(s);
      await first.end();
      const disk = r.storage?.(s) ?? s; // what Chromium has at the next start
      if (r.after) (r.after(s), await first.end());
      s = disk;
    } else if (r.storage) s = r.storage();
    if (r.then) older(s, r.then);
    if (r.copy) fs.writeFileSync(file(), r.copy);
    if (r.held) hold();
    const b = run(s, { usedBefore: r.usedBefore, ask: () => (asked++, r.again ? (free(), true) : false) });
    assert.deepEqual(all(s), r.want);
    assert.equal(b.title, r.title);
    await b.end();
    free();
    assert.deepEqual(onDisk(), r.want);
    assert.deepEqual(keptItems(), r.kept ?? []);
    assert.equal(kept('damaged').length, r.damaged ?? 0);
    for (const f of [...kept(), ...kept('damaged')]) assert.ok(b.text.includes(f), b.text);
    assert.equal(asked, r.held && !s.length ? 1 : asked);
    const c = run(s);
    assert.deepEqual([all(s), c.title], [r.want, null], 'nothing more at the next start');
    await c.end();
    assert.equal(COPY_MARK.startsWith('kinetic.'), false, 'lib/firstRun.ts takes any kinetic. key for an earlier run');
  });

test('"Start without it" while the copy cannot even be renamed: the copy counts at the next start, once, and nothing is lost', async () => {
  const list = (...names) => JSON.stringify(names.map((name) => ({ name, modified: 1 })));
  const mine = { ...data, 'kinetic.connection': '{"host":"10.0.0.2"}', 'kinetic.layouts': list('Default', 'Drive', 'Arm'), 'kinetic.layout.Drive': 'd', 'kinetic.layout.Arm': 'a' };
  for (const [changes, more] of [[0, 0], [20, 0], [0, 1], [20, 2]]) {
    for (const reload of [false, true]) {
      asked = 0;
      fs.rmSync(dir, { recursive: true });
      fs.mkdirSync(dir);
      const old = new FakeStorage(mine);
      const a = run(old);
      for (let i = 0; i < changes; i++) old.setItem('kinetic.page', String(i));
      await a.end();
      const was = onDisk();
      hold(true);
      const s = new FakeStorage();
      const b = run(s);
      s.setItem('kinetic.connection', '{"host":"192.168.43.1"}'); // a default that the empty start saves
      if (reload) {
        b.said.flush();
        Object.assign(FakeStorage.prototype, real);
        startStorageCopy(s, { load: (m, i) => b.main.load(m, structuredClone(i)), save: (c) => b.main.save(c) }).flush();
      }
      s.setItem('kinetic.layouts', list('Default', 'New'));
      s.setItem('kinetic.layout.New', 'n');
      s.setItem(T, '{"done":7}');
      await b.end(); // the write fails, and Kinetic ends
      for (let i = 0; i < more; i++) {
        const again = run(s);
        assert.equal(asked, 1, 'the storage has something now');
        s.setItem(T, `{"done":${8 + i}}`);
        await again.end();
      }
      const session = all(s);
      free();
      const c = run(s);
      assert.deepEqual(all(s), { ...was, 'kinetic.layout.New': 'n' });
      assert.equal(c.title, RESTORED);
      assert.ok(c.text.includes(kept()[0]), c.text);
      s.setItem(T, '{"done":4}');
      await c.end();
      assert.deepEqual(keptItems(), [session]);

      // Compared once: from here on, the storage wins again.
      const copy = JSON.parse(read(file(), 'utf8'));
      fs.writeFileSync(file(), JSON.stringify({ ...copy, id: 'other', items: { ...copy.items, [T]: '{"done":5}' } }));
      const d = run(s);
      assert.deepEqual([s.getItem(T), d.title], ['{"done":4}', TWO]);
      await d.end();
    }
  }
});

test('a copy in use is said to be kept under its new name only once it has it', async () => {
  await run(new FakeStorage(data)).end();
  hold(true);
  for (const s of [new FakeStorage(), new FakeStorage(data)]) {
    const r = run(s);
    await r.end();
    assert.equal(r.title, UNREAD);
    assert.doesNotMatch(r.text, /is kept as|keeps it as/);
    assert.match(r.text, /is still page-storage\.json\. Kinetic renames it to page-storage\.before-[-\d]+\.json as soon as it can/);
    assert.deepEqual(kept(), []);
  }
  free();
  fs.writeFileSync(file(), '[]'); // damaged: renamed at once
  const r = run(new FakeStorage());
  assert.ok(r.text.includes(`is kept as ${kept('damaged')[0]} `), r.text);
  await r.end();
});

test('when the storage of that session cannot be kept, it is not replaced', async (t) => {
  await run(new FakeStorage(data)).end();
  hold(true);
  const s = new FakeStorage();
  const b = run(s);
  s.setItem(T, '{"done":7}');
  await b.end();
  free();
  const m = t.mock.method(fs, 'writeFileSync', () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); });
  const c = run(s);
  m.mock.restore();
  assert.equal(s.getItem(T), '{"done":7}');
  assert.equal(c.title, TWO);
  await c.end();
  assert.deepEqual(keptItems(), [data]);
});
test('an emptied storage that is empty again at the next start comes back without a second message', async () => {
  await run(new FakeStorage(data)).end();
  for (const title of [RESTORED, null, null]) {
    const s = new FakeStorage();
    const r = run(s);
    assert.deepEqual([all(s), r.title], [data, title]);
    await r.end();
  }
  fs.rmSync(file()); // the same when nothing could come back
  for (const title of [MISSING, null, null]) {
    const s = new FakeStorage();
    const r = run(s);
    assert.equal(r.title, title);
    s.setItem('kinetic.page', 'x');
    await r.end();
  }
});

test('without the desktop app nothing happens', () => {
  const s = new FakeStorage();
  assert.equal(startStorageCopy(s, null), null);
  assert.equal(startStorageCopy(s, { load: () => null, save() {} }), null, 'a development build');
  assert.equal(s.length, 0);
  assert.equal(FakeStorage.prototype.setItem, real.setItem);
});

test('a change is in the file soon, a failed write is tried again, and a refused change is not copied', async () => {
  const s = new FakeStorage(data);
  const r = run(s);
  await r.main.flush();
  let failed = 0;
  fs.promises.rename = async () => (failed++, Promise.reject(Object.assign(new Error('full'), { code: 'ENOSPC' })));
  s.setItem('kinetic.page', 'logs');
  r.said.flush();
  await r.main.flush();
  free();
  assert.ok(failed);
  await r.main.flush();
  assert.equal(onDisk()['kinetic.page'], 'logs');
  s.clear();
  s.setItem('kinetic.page', 'logs');
  await r.end();
  assert.deepEqual(onDisk(), { 'kinetic.page': 'logs' });

  const refuse = { ...real, setItem() { throw new Error('QuotaExceededError'); } };
  Object.assign(FakeStorage.prototype, refuse);
  const main = pageStorage({ dir, ask: () => false, usedBefore: true, log() {} });
  const full = new FakeStorage();
  const said = startStorageCopy(full, { load: (m, items) => main.load(m, items), save: (c) => main.save(c) });
  assert.throws(() => full.setItem('kinetic.new', '1'), /Quota/);
  said.flush();
  await main.flush();
  assert.deepEqual(onDisk(), { 'kinetic.page': 'logs' }, 'what could not be put back stays in the copy');
  const again = new FakeStorage({ 'kinetic.small': '1' }); // some room, still no mark
  await run(again).end();
  assert.deepEqual(all(again), { 'kinetic.page': 'logs', 'kinetic.small': '1' });
});

test('a reload of the page keeps the changes that main has not heard of yet', async () => {
  const s = new FakeStorage(data);
  const main = pageStorage({ dir, ask: () => false, usedBefore: true, log() {} });
  const start = () => (Object.assign(FakeStorage.prototype, real), startStorageCopy(s, { load: (m, i) => main.load(m, i), save: (c) => main.save(c) }));
  const first = start();
  s.setItem('kinetic.layouts', '[8]');
  const second = start();
  assert.equal(storageNotice(second), null);
  first.flush(); // late
  await main.flush();
  assert.deepEqual(onDisk(), { ...data, 'kinetic.layouts': '[8]' });
  assert.deepEqual(kept(), []);
});

// Many starts of both versions, with held files, kills, emptied and memory-only storages, and "Start without it".  Each
// write has its own value.  A value may go only once the app itself wrote over it or removed it.
test('at random, no value ever disappears from the storage, the copy, and the kept files together', { timeout: 120000 }, async (t) => {
  // A killed Kinetic runs no timers; the others are asked to write at once.
  const timer = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => (ms >= 300 ? { unref() {} } : timer(fn, 0)));
  const texts = (items) => Object.entries(items).map((e) => e.join('='));
  const seen = {};
  for (let seed = 1; seed <= 60; seed++) {
    let x = seed * 7919;
    const rnd = (m) => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0), (x >>> 8) % m);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir);
    let disk = new FakeStorage(); // what Chromium has on the disk
    let v = 0;
    const log = [];
    const replaced = new Set();
    let without = false; // every start since the storage on the disk began empty was one without a readable copy
    const inCopy = () => (fs.existsSync(file()) ? texts(onDisk()) : []);
    const everywhere = () => new Set([...texts(all(disk)), ...inCopy(), ...keptItems().flatMap(texts)]);
    for (let start = 0; start < 14; start++) {
      const oldVersion = !rnd(4);
      const storage = ['ok', 'ok', 'ok', 'emptied', 'memory'][rnd(5)];
      const held = [0, 0, 0, 1, 2][rnd(5)];
      const killed = !rnd(3);
      log.push(`${oldVersion ? 'old' : 'new'} ${storage} held${held}${killed ? ' killed' : ''}`);
      if (storage === 'emptied') [disk, without] = [new FakeStorage(), false]; // Chromium did that, so only what else there is counts
      const before = everywhere();
      const page = storage === 'memory' ? new FakeStorage() : snap(disk);
      const was = without && storage === 'ok';
      const began = JSON.stringify(all(page));
      const stillWithout = () => (oldVersion ? was && JSON.stringify(all(page)) === began : r.said.keptWhy === 'unread' && (was || began === '{}'));
      const commit = () => void (storage !== 'memory' && ([disk, without] = [snap(page), stillWithout()]));
      Object.assign(FakeStorage.prototype, real);
      if (held) hold(held === 2);
      const copied = inCopy();
      const r = oldVersion ? null : run(page);
      const what = r?.said.keptWhy === 'session' ? 'session' : r?.title;
      if (what) seen[what] = (seen[what] ?? 0) + 1;
      if (what === 'session') assert.ok(was, `seed ${seed}: not only that session, ${log.join(', ')}`);
      if (what === TWO) assert.ok(!was, `seed ${seed}: only that session, ${log.join(', ')}`);
      if (what === 'session') for (const e of copied) assert.ok(texts(all(page)).includes(e), `seed ${seed}: ${e} of the copy, ${log.join(', ')}`);
      if (rnd(2)) commit();
      for (let i = rnd(6); i > 0; i--) {
        const k = `kinetic.${rnd(4)}`;
        if (page.getItem(k) !== null) replaced.add(`${k}=${page.getItem(k)}`);
        if (rnd(4)) page.setItem(k, `v${++v}`);
        else page.removeItem(k);
        if (!rnd(3)) commit();
        if (rnd(2)) r?.said.flush();
        if (!rnd(3)) await r?.main.flush();
      }
      if (!killed) (commit(), await r?.end());
      free();
      const left = everywhere();
      for (const e of before) assert.ok(replaced.has(e) || left.has(e), `seed ${seed}: ${e} after ${log.join(', ')}`);
      if (!killed && storage !== 'memory') for (const e of texts(all(page))) assert.ok(left.has(e), `seed ${seed}: ${e} at the end of ${log.join(', ')}`);
      if (r && !killed && held < 2) assert.deepEqual(onDisk(), all(page), `seed ${seed}: ${log.join(', ')}`);
      // Written over in a run that left no trace: it still counts.
      const copy = inCopy();
      for (const e of texts(all(disk))) if (copy.includes(e)) replaced.delete(e);
    }
  }
  for (const title of [RESTORED, TWO, UNREAD, MISSING, 'session']) assert.ok(seen[title] > (title === 'session' ? 1 : 5), `${title}: ${seen[title]}`);
});
test('main.tsx puts the storage back before any other part of the app reads it', () => {
  const main = read(path.join(import.meta.dirname, '../src/main.tsx'), 'utf8');
  assert.match(main.match(/^import .*$/m)[0], /'\.\/lib\/storageCopyStart'/);
});
