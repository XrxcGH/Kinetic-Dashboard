// A start that ended before the page was up (electron/lib/startGuard.ts).  Chromium ends the whole app at some kinds of
// damage in its storage files, so the page can never say so: the next start sets those files aside.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startGuard } from '../electron/lib/startGuard.ts';
import { storageNotice } from '../src/lib/storageCopyText.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-startguard-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let dir;
let n = 0;
beforeEach(() => {
  dir = path.join(tmp, `u${++n}`);
  fs.mkdirSync(path.join(dir, 'Local Storage', 'leveldb'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Local Storage', 'leveldb', '000005.ldb'), 'x');
});
const start = (olderRan = false) => startGuard(dir, { olderRan, log: () => {} });
const copy = () => fs.writeFileSync(path.join(dir, 'page-storage.json'), '{"id":"s1","seq":0,"seen":{},"sum":"","savedAt":1,"items":{}}');
const aside = () => fs.readdirSync(dir).filter((f) => f.startsWith('Local Storage.damaged-'));

test('after a start that came up, or that was closed, nothing is moved', () => {
  copy();
  for (let i = 0; i < 3; i++) {
    const g = start();
    assert.equal(g.moved, null);
    g.up();
  }
  assert.deepEqual(aside(), []);
});

test('after one that did not, the storage files are set aside once, with everything in them', () => {
  copy();
  assert.equal(start().moved, null);
  const g = start();
  assert.deepEqual(aside(), [g.moved]);
  assert.equal(fs.readFileSync(path.join(dir, g.moved, 'leveldb', '000005.ldb'), 'utf8'), 'x');
  assert.equal(fs.existsSync(path.join(dir, 'Local Storage')), false);
  fs.mkdirSync(path.join(dir, 'Local Storage'));
  assert.equal(start().moved, null, 'that did not help, so the storage was not the reason');
  assert.equal(aside().length, 1);
  start().up();
  start();
  assert.ok(start().moved);
});

for (const [what, before, older] of [['no copy', () => {}, false], ['a damaged copy', () => fs.writeFileSync(path.join(dir, 'page-storage.json'), '{'), false], ['a copy from before an older version ran', copy, true]])
  test(`with ${what}, it takes three`, () => {
    before();
    for (let i = 0; i < 3; i++) assert.equal(start(older).moved, null);
    assert.ok(start(older).moved);
  });

test('files that another program holds stay, and the start after that tries again', (t) => {
  copy();
  start();
  const m = t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); });
  assert.equal(start().moved, null);
  m.mock.restore();
  assert.ok(start().moved);
});

test('after a start that did not finish, the message does not claim damage', () => {
  const none = { back: 1, kept: null, later: false, keptWhy: null, lost: false, moved: null };
  const moved = storageNotice({ ...none, moved: 'Local Storage.damaged-1' }).text;
  assert.doesNotMatch(moved, /could not be read|was damaged/);
  assert.match(moved, /are back from Kinetic's copy from .+ did not finish/);
  assert.match(storageNotice(none).text, /^Some of Kinetic's saved data could not be read\./);
});

test('the message names the folder', () => {
  const none = { back: null, kept: null, later: false, keptWhy: null, lost: false, moved: 'Local Storage.damaged-1' };
  for (const s of [{ ...none, back: 1 }, { ...none, lost: true }]) assert.match(storageNotice(s).text, /Local Storage\.damaged-1/);
});