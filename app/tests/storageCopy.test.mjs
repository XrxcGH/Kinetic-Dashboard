// The copy of the page's storage in a file (electron/lib/pageStorage.ts, src/lib/storageCopy.ts).  Chromium starts with an
// empty storage when it cannot read its own files, and deletes them; nothing that was kept there may be lost by that.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pageStorage } from '../electron/lib/pageStorage.ts';
import { COPY_MARK, startStorageCopy } from '../src/lib/storageCopy.ts';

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
const real = { ...Object.fromEntries(['setItem', 'removeItem', 'clear'].map((k) => [k, FakeStorage.prototype[k]])) };
const all = (s) => Object.fromEntries(Array.from({ length: s.length }, (_, i) => s.key(i)).filter((k) => k !== COPY_MARK).sort().map((k) => [k, s.getItem(k)]));

let dir;
let n = 0;
let asked;
beforeEach(() => {
  fs.readFileSync = read;
  dir = path.join(tmp, `u${++n}`);
  fs.mkdirSync(dir);
  asked = 0;
});
const file = () => path.join(dir, 'page-storage.json');
const onDisk = () => JSON.parse(read(file(), 'utf8')).items;
/** One run of Kinetic on this storage. */
function run(store, ask = () => (asked++, false)) {
  Object.assign(FakeStorage.prototype, real);
  const main = pageStorage({ dir, ask, log: () => {} });
  const said = startStorageCopy(store, { load: (marked) => main.load(marked), save: (c) => main.save(c) });
  return { main, said, end: async () => (said.flush(), await main.flush()) };
}
const data = { 'kinetic.testday.session.a': '{"done":2}', 'kinetic.layouts': '[1]', 'kinetic.tagMap.teamTags': '{}' };

test('a storage that Chromium emptied gets everything back before the app reads it, and it is said', async () => {
  await run(new FakeStorage(data)).end();
  assert.deepEqual(onDisk(), data);
  const empty = new FakeStorage();
  const b = run(empty);
  assert.deepEqual(all(empty), data);
  assert.equal(b.said.restored, 3);
  assert.ok(b.said.savedAt > 0);
  empty.setItem('kinetic.testday.session.a', '{"done":3}');
  await b.end();
  assert.deepEqual(onDisk(), { ...data, 'kinetic.testday.session.a': '{"done":3}' });
  const c = run(empty);
  assert.equal(c.said.restored, 0, 'said once');
  await c.end();
});

test('a storage that kept only in memory what was saved in it is behind at the next start: the newer copy counts, removals too', async () => {
  const disk = new FakeStorage(data);
  await run(disk).end();
  const memory = new FakeStorage();
  const b = run(memory);
  memory.setItem('kinetic.layouts', '[2]');
  memory.setItem('kinetic.new', '1');
  memory.removeItem('kinetic.tagMap.teamTags');
  await b.end();
  const c = run(disk);
  assert.deepEqual(all(disk), { 'kinetic.testday.session.a': '{"done":2}', 'kinetic.layouts': '[2]', 'kinetic.new': '1' });
  assert.equal(c.said.restored, 0, 'the storage was read, so nothing is said');
  await c.end();
});

test('a storage that is as new as the copy, or newer, is never changed', async () => {
  const s = new FakeStorage(data);
  await run(s).end();
  s.setItem('kinetic.layouts', '[7]'); // an older Kinetic, or the last moment before a crash
  s.removeItem('kinetic.tagMap.teamTags');
  const now = all(s);
  const b = run(s);
  assert.deepEqual(all(s), now);
  await b.end();
  assert.deepEqual(onDisk(), now);
});

test('an older Kinetic wrote into the emptied storage: what is missing comes back, and the copy it had is kept', async () => {
  await run(new FakeStorage(data)).end();
  const s = new FakeStorage({ 'kinetic.testday.session.a': '{"done":1}' });
  const b = run(s);
  assert.deepEqual(all(s), { ...data, 'kinetic.testday.session.a': '{"done":1}' });
  assert.equal(b.said.restored, 2);
  await b.end();
  const kept = fs.readdirSync(dir).filter((f) => f.startsWith('page-storage.before-'));
  assert.equal(kept.length, 1);
  assert.deepEqual(JSON.parse(read(path.join(dir, kept[0]), 'utf8')).items, data);
});

test('a first start and an update from a version without the copy say nothing and lose nothing', async () => {
  for (const o of [{}, data]) {
    fs.rmSync(file(), { force: true });
    const s = new FakeStorage(o);
    const r = run(s);
    assert.deepEqual(all(s), o);
    assert.deepEqual([r.said.restored, r.said.lost, asked], [0, false, 0]);
    await r.end();
    assert.deepEqual(onDisk(), o);
  }
  assert.equal(COPY_MARK.startsWith('kinetic.'), false, 'lib/firstRun.ts takes any kinetic. key for an earlier run');
});

test('without the desktop app nothing happens', () => {
  Object.assign(FakeStorage.prototype, real);
  const s = new FakeStorage();
  assert.equal(startStorageCopy(s, null), null);
  assert.equal(startStorageCopy(s, { load: () => null, save() {} }), null, 'a development build');
  assert.equal(s.length, 0);
  assert.equal(FakeStorage.prototype.setItem, real.setItem);
});

test('a copy that cannot be read asks only when the storage is empty too, and is never written over', async () => {
  await run(new FakeStorage(data)).end();
  const block = () => {
    fs.readFileSync = (f, ...a) => {
      if (String(f) === file()) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      return read(f, ...a);
    };
  };
  block();
  let s = new FakeStorage();
  let r = run(s, () => (asked++, (fs.readFileSync = read), true)); // the program lets go, then Try again
  assert.equal(asked, 1);
  assert.deepEqual(all(s), data);
  await r.end();
  const marked = s;
  block();
  asked = 0;
  r = run(marked);
  assert.equal(asked, 0, 'the storage has everything');
  await r.end();
  block();
  s = new FakeStorage();
  r = run(s); // Start without it
  assert.equal(asked, 1);
  s.setItem('kinetic.page', 'x');
  await r.end();
  const kept = fs.readdirSync(dir).filter((f) => f.startsWith('page-storage.before-'));
  assert.deepEqual(JSON.parse(read(path.join(dir, kept.at(-1)), 'utf8')).items, data);
  assert.deepEqual(onDisk(), { 'kinetic.page': 'x' });
});

test('a copy that cannot be read is kept when the storage has data too, because the copy may be newer', async () => {
  const disk = new FakeStorage(data);
  await run(disk).end();
  const memory = new FakeStorage(); // this session was only in memory
  const b = run(memory);
  memory.setItem('kinetic.testday.session.a', '{"done":5}');
  await b.end();
  fs.readFileSync = (p, ...a) => {
    if (String(p) === file()) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    return read(p, ...a);
  };
  await run(disk).end();
  assert.equal(asked, 0);
  const kept = fs.readdirSync(dir).filter((x) => x.startsWith('page-storage.before-'));
  assert.equal(kept.length, 1);
  assert.equal(JSON.parse(read(path.join(dir, kept[0]), 'utf8')).items['kinetic.testday.session.a'], '{"done":5}');
});

test('a damaged copy is kept under another name, and is said only when the storage is empty too', async () => {
  for (const [o, lost] of [[data, false], [{}, true]]) {
    for (const text of ['{"seq":3,"ite', '', '[]', '{"seq":3,"savedAt":1,"items":{"a":5}}']) {
      fs.writeFileSync(file(), text);
      const r = run(new FakeStorage(o));
      assert.equal(r.said.lost, lost, text);
      await r.end();
      assert.deepEqual(onDisk(), o);
    }
  }
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('page-storage.damaged-')));
});

test('a change is in the file soon, a failed write is tried again, and a refused change is not copied', async () => {
  const s = new FakeStorage(data);
  const r = run(s);
  await r.main.flush();
  const rename = fs.promises.rename;
  let failed = 0;
  fs.promises.rename = async () => (failed++, Promise.reject(Object.assign(new Error('full'), { code: 'ENOSPC' })));
  s.setItem('kinetic.page', 'logs');
  r.said.flush();
  await r.main.flush();
  fs.promises.rename = rename;
  assert.ok(failed);
  await r.main.flush();
  assert.equal(onDisk()['kinetic.page'], 'logs');
  await r.end();

  Object.assign(FakeStorage.prototype, real, { setItem() { throw new Error('QuotaExceededError'); } });
  const main = pageStorage({ dir, ask: () => false, log() {} });
  const full = new FakeStorage();
  const said = startStorageCopy(full, { load: (m) => main.load(m), save: (c) => main.save(c) });
  assert.throws(() => full.setItem('kinetic.new', '1'), /Quota/);
  said.flush();
  await main.flush();
  assert.equal(onDisk()['kinetic.new'], undefined);
  assert.equal(onDisk()['kinetic.page'], 'logs', 'and what could not be put back stays in the copy');
});

test('main.tsx puts the storage back before any other part of the app reads it', () => {
  const main = read(path.join(import.meta.dirname, '../src/main.tsx'), 'utf8');
  assert.match(main.match(/^import .*$/m)[0], /'\.\/lib\/storageCopyStart'/);
});
