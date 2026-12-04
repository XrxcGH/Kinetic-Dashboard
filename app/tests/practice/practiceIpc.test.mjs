// practice.* IPC tests (7b S8, PRACTICE-MATCH-SPEC 4.8): list, read, write, and delete stay inside
// <userData>/practice/<yyyy-mm-dd>, days and names are checked, writes are kinetic.practice/1 JSON objects of at most
// 2 MB and atomic, and delete goes to the trash.  electron/ipc/seasons.ts is loaded as it is through ./seasonHooks.mjs
// with a stub 'electron' module.  The channels are part of the contract (shared/ipc.ts), so the smoke harness count
// rises by four.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './seasonHooks.mjs';

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-practice-'));
globalThis.__kineticUserData = userData;
after(() => fs.rmSync(userData, { recursive: true, force: true }));

const { seasonsHandlers: h, practiceDay, practiceName, checkPracticeText, PRACTICE_FILE_SUFFIX } = await import('../../electron/ipc/seasons.ts');
const { PRACTICE_FILE_MAX_BYTES } = await import('../../shared/ipc.ts');
const root = path.join(userData, 'practice');
const rec = (id, extra = {}) => JSON.stringify({ format: 'kinetic.practice/1', id, startedAt: '2026-12-03T15:00:00.000Z', result: { total: 10 }, ...extra }, null, 2);

test('the contract has the four practice channels and their handlers', () => {
  const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'shared', 'ipc.ts'), 'utf8');
  assert.match(src, /\n  practice: \{\n[^}]*list\(\): Promise<PracticeFileInfo\[\]>;[^}]*read\(day: string, name: string\): Promise<string>;[^}]*write\(day: string, name: string, text: string\): Promise<PracticeFileInfo>;[^}]*delete\(day: string, name: string\): Promise<void>;/);
  for (const c of ['practice.list', 'practice.read', 'practice.write', 'practice.delete']) assert.equal(typeof h[c], 'function', c);
});

test('list is empty before the folder exists', async () => {
  assert.deepEqual(await h['practice.list'](), []);
});

test('write, read, and list matches by day, newest day first', async () => {
  const text = rec('practice-20261203-150000');
  const info = await h['practice.write']('2026-12-03', 'practice-20261203-150000', text);
  assert.deepEqual([info.day, info.name], ['2026-12-03', 'practice-20261203-150000']);
  assert.equal(info.file, path.join(root, '2026-12-03', `practice-20261203-150000${PRACTICE_FILE_SUFFIX}`));
  assert.equal(info.size, Buffer.byteLength(text));
  assert.equal(await h['practice.read']('2026-12-03', 'practice-20261203-150000'), text);
  assert.deepEqual(fs.readdirSync(path.join(root, '2026-12-03')), ['practice-20261203-150000.practice.json'], 'no temp file left behind');
  await h['practice.write']('2026-12-02', 'practice-20261202-090000', rec('practice-20261202-090000'));
  await h['practice.write']('2026-12-03', 'practice-20261203-160000', rec('practice-20261203-160000'));
  // Other files and folders are not listed.
  fs.writeFileSync(path.join(root, '2026-12-03', 'notes.txt'), 'x');
  fs.writeFileSync(path.join(root, '2026-12-03', 'Bad Name.practice.json'), '{}');
  fs.mkdirSync(path.join(root, 'not-a-day'));
  fs.writeFileSync(path.join(root, 'not-a-day', 'practice-x.practice.json'), '{}');
  const list = await h['practice.list']();
  assert.deepEqual(
    list.map((f) => `${f.day}/${f.name}`),
    ['2026-12-03/practice-20261203-160000', '2026-12-03/practice-20261203-150000', '2026-12-02/practice-20261202-090000'],
  );
  // A second write replaces the file.
  await h['practice.write']('2026-12-03', 'practice-20261203-150000', rec('practice-20261203-150000', { notes: 'again' }));
  assert.match(await h['practice.read']('2026-12-03', 'practice-20261203-150000'), /again/);
});

test('days and names are checked, so a file never leaves the folder', async () => {
  for (const bad of ['../2026-12-03', '2026-13-01', '2026-12-32', '2026-1-3', '20261203', '', 'today', '2026-12-03/..']) {
    assert.throws(() => practiceDay(bad), /Invalid practice day/, bad);
    await assert.rejects(async () => h['practice.read'](bad, 'practice-a'), /Invalid practice day/, bad);
    await assert.rejects(async () => h['practice.write'](bad, 'practice-a', rec('practice-a')), /Invalid practice day/, bad);
    await assert.rejects(async () => h['practice.delete'](bad, 'practice-a'), /Invalid practice day/, bad);
  }
  for (const bad of ['../evil', '..', 'a/b', 'a\\b', 'Upper', 'has space', '', '-lead', 'x'.repeat(65), 'c:evil', 'a.b']) {
    assert.throws(() => practiceName(bad), /Invalid practice match name/, bad);
    await assert.rejects(async () => h['practice.write']('2026-12-03', bad, rec('practice-a')), /Invalid practice match name/, bad);
  }
  assert.throws(() => practiceDay(7), /must be a string/);
  assert.equal(practiceDay('2026-02-28'), '2026-02-28');
});

test('writes must be a kinetic.practice/1 JSON object of at most 2 MB', async () => {
  assert.throws(() => checkPracticeText('{ nope'), /not valid JSON/);
  assert.throws(() => checkPracticeText('[1]'), /not a JSON object/);
  assert.throws(() => checkPracticeText('{"format":"kinetic.season/1"}'), /not a kinetic\.practice\/1 file/);
  assert.throws(() => checkPracticeText('{"format":"kinetic.practice/2"}'), /not a kinetic\.practice\/1 file/);
  assert.throws(() => checkPracticeText(3), /must be a string/);
  assert.equal(checkPracticeText('{"format":"kinetic.practice/1.1"}'), '{"format":"kinetic.practice/1.1"}');
  const big = JSON.stringify({ format: 'kinetic.practice/1', pad: 'x'.repeat(PRACTICE_FILE_MAX_BYTES) });
  assert.throws(() => checkPracticeText(big), /larger than 2 MB/);
  await assert.rejects(async () => h['practice.write']('2026-12-04', 'practice-big', big), /larger than 2 MB/);
  assert.equal(fs.existsSync(path.join(root, '2026-12-04', 'practice-big.practice.json')), false);
});

test('delete moves the file to the trash and ignores a missing file', async () => {
  globalThis.__kineticTrashed = [];
  await h['practice.delete']('2026-12-02', 'practice-20261202-090000');
  assert.deepEqual(globalThis.__kineticTrashed, [path.join(root, '2026-12-02', 'practice-20261202-090000.practice.json')]);
  await h['practice.delete']('2026-12-02', 'practice-gone');
  assert.equal(globalThis.__kineticTrashed.length, 1);
  assert.equal((await h['practice.list']()).some((f) => f.day === '2026-12-02'), false);
});
