// seasons.* IPC tests (7b S3, PRACTICE-MATCH-SPEC 4.4): list, read, write, and delete stay inside
// <userData>/seasons, names must be pack ids, writes are JSON objects of at most 1 MB and atomic, and delete goes to
// the trash.  electron/ipc/seasons.ts is loaded as it is through ./seasonHooks.mjs with a stub 'electron' module.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './seasonHooks.mjs';

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-seasons-'));
globalThis.__kineticUserData = userData;
after(() => fs.rmSync(userData, { recursive: true, force: true }));

const { seasonsHandlers: h, seasonName, checkSeasonText, SEASON_FILE_SUFFIX } = await import('../../electron/ipc/seasons.ts');
const { SEASON_FILE_MAX_BYTES } = await import('../../shared/ipc.ts');
const dir = path.join(userData, 'seasons');
const pack = (id) => JSON.stringify({ format: 'kinetic.season/1', id, name: 'Test', years: '2026-27', program: 'FTC' }, null, 2);

test('list is empty before the folder exists', async () => {
  assert.deepEqual(await h['seasons.list'](), []);
});

test('write, read, and list a pack', async () => {
  const text = pack('team-practice-pack');
  const info = await h['seasons.write']('team-practice-pack', text);
  assert.equal(info.name, 'team-practice-pack');
  assert.equal(info.file, path.join(dir, `team-practice-pack${SEASON_FILE_SUFFIX}`));
  assert.equal(info.size, Buffer.byteLength(text));
  assert.equal(await h['seasons.read']('team-practice-pack'), text);
  assert.deepEqual(fs.readdirSync(dir), ['team-practice-pack.season.json'], 'no temp file left behind');
  // Files that are not season packs, or whose names are not pack ids, are not listed.
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  fs.writeFileSync(path.join(dir, 'Bad Name.season.json'), '{}');
  const list = await h['seasons.list']();
  assert.deepEqual(list.map((f) => f.name), ['team-practice-pack']);
  // A second write replaces the file.
  await h['seasons.write']('team-practice-pack', pack('team-practice-pack').replace('Test', 'Test 2'));
  assert.match(await h['seasons.read']('team-practice-pack'), /Test 2/);
});

test('names must be pack ids, so a file never leaves the folder', async () => {
  for (const bad of ['../evil', '..', 'a/b', 'a\\b', 'Upper', 'has space', '', '-lead', 'x'.repeat(65), 'c:evil', 'a.b']) {
    assert.throws(() => seasonName(bad), /Invalid season pack name/, bad);
    await assert.rejects(async () => h['seasons.read'](bad), /Invalid season pack name/, bad);
    await assert.rejects(async () => h['seasons.write'](bad, '{}'), /Invalid season pack name/, bad);
    await assert.rejects(async () => h['seasons.delete'](bad), /Invalid season pack name/, bad);
  }
  assert.throws(() => seasonName(7), /must be a string/);
  assert.equal(seasonName('ftc-2026-biobuzz'), 'ftc-2026-biobuzz');
});

test('writes must be a JSON object of at most 1 MB', async () => {
  assert.throws(() => checkSeasonText('{ nope'), /not valid JSON/);
  assert.throws(() => checkSeasonText('[1, 2]'), /not a JSON object/);
  assert.throws(() => checkSeasonText('null'), /not a JSON object/);
  assert.throws(() => checkSeasonText(3), /must be a string/);
  const big = JSON.stringify({ format: 'kinetic.season/1', pad: 'x'.repeat(SEASON_FILE_MAX_BYTES) });
  assert.throws(() => checkSeasonText(big), /larger than 1 MB/);
  await assert.rejects(async () => h['seasons.write']('too-big', big), /larger than 1 MB/);
  assert.equal(fs.existsSync(path.join(dir, 'too-big.season.json')), false);
});

test('delete moves the file to the trash, and a missing file is not an error', async () => {
  await h['seasons.delete']('team-practice-pack');
  assert.equal(fs.existsSync(path.join(dir, 'team-practice-pack.season.json')), false);
  assert.deepEqual(globalThis.__kineticTrashed, [path.join(dir, 'team-practice-pack.season.json')]);
  await h['seasons.delete']('team-practice-pack');
  assert.equal(globalThis.__kineticTrashed.length, 1);
  assert.deepEqual((await h['seasons.list']()).map((f) => f.name), []);
});
