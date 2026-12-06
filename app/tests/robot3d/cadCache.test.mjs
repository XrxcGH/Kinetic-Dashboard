// Unit tests for the CAD import cache (item 8 S9): electron/cad/cadCache.ts. Key stability (the same across runs and
// processes, changed by the bytes, the importer version, and the read options, never by option order), entries written
// and read back like fieldcad/tool/convert.mjs (pos.f32, idx.u32, meshes.json), the 2 GB cap evicting the entries used
// longest ago first (a small cap here), the size listing, clear, and leftovers of killed jobs. Temp folders only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  CAD_CACHE_CAP_BYTES,
  CAD_CACHE_FOLDER,
  cacheInfo,
  cacheKeyArg,
  cadCacheDir,
  cadCacheKey,
  clearCache,
  enforceCacheCap,
  hasCacheEntry,
  isCacheKey,
  readCacheEntry,
  stableJson,
  touchCacheEntry,
  writeCacheEntry,
} from '../../electron/cad/cadCache.ts';
import { colorToHex, makeDoc, makePart } from '../../shared/cad/meshDoc.ts';

const CACHE_TS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'electron', 'cad', 'cadCache.ts');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-cadcache-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A small document: `n` triangles in one part, plus a NOSIMPLIFY part. */
function sampleDoc(n = 4) {
  const pos = new Float32Array(n * 9);
  for (let i = 0; i < pos.length; i++) pos[i] = (i * 0.37) % 5;
  const a = makePart('Frame rail', pos, null, { color: [0.2, 0.4, 0.8] });
  const b = makePart('Arm NOSIMPLIFY', new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]), { color: [1, 0.5, 0] });
  return makeDoc('step', [a, b], { units: 'in', upAxis: null, warnings: ['Some parts in this file had no surfaces and were skipped.'] });
}

const bytes = new TextEncoder().encode('ISO-10303-21; a model');

test('the key is sha256-shaped and stable across calls and processes', () => {
  const key = cadCacheKey(bytes, 'step-1', { format: 'step' });
  assert.ok(isCacheKey(key), key);
  assert.equal(cadCacheKey(bytes, 'step-1', { format: 'step' }), key);
  // Another Node process computes the same key (no per-run salt).
  const script = `import { cadCacheKey } from ${JSON.stringify(pathToFileURL(CACHE_TS).href)};
process.stdout.write(cadCacheKey(new TextEncoder().encode('ISO-10303-21; a model'), 'step-1', { format: 'step' }));`;
  const r = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), key);
});

test('the key changes with the bytes, the importer version, and the read options, but not with option order', () => {
  const base = cadCacheKey(bytes, 'step-1', { format: 'step', linearDeflection: 0.001 });
  assert.notEqual(cadCacheKey(new TextEncoder().encode('ISO-10303-21; a model!'), 'step-1', { format: 'step', linearDeflection: 0.001 }), base);
  assert.notEqual(cadCacheKey(bytes, 'step-2', { format: 'step', linearDeflection: 0.001 }), base);
  assert.notEqual(cadCacheKey(bytes, 'step-1', { format: 'step', linearDeflection: 0.01 }), base);
  assert.notEqual(cadCacheKey(bytes, 'step-1', { format: 'iges', linearDeflection: 0.001 }), base);
  assert.equal(cadCacheKey(bytes, 'step-1', { linearDeflection: 0.001, format: 'step' }), base, 'key order does not matter');
  assert.equal(cadCacheKey(bytes, 'step-1', { format: 'step', linearDeflection: 0.001, extra: undefined }), base, 'undefined is left out');
  assert.equal(stableJson({ b: [2, { d: 1, c: 0 }], a: null }), '{"a":null,"b":[2,{"c":0,"d":1}]}');
});

test('keys are checked before any path is built from them', () => {
  assert.equal(isCacheKey('a'.repeat(64)), true);
  for (const bad of ['', 'A'.repeat(64), `${'a'.repeat(63)}/`, '../x', 42, null]) assert.equal(isCacheKey(bad), false, String(bad));
  assert.throws(() => cacheKeyArg('../../etc'), /not in the cache/);
  assert.equal(cadCacheDir('C:/Users/x/AppData/Kinetic'), path.join('C:/Users/x/AppData/Kinetic', CAD_CACHE_FOLDER));
  assert.equal(CAD_CACHE_CAP_BYTES, 2 * 1024 ** 3);
});

test('an entry is written like convert.mjs and reads back as the same document', async (t) => {
  const dir = tempDir(t);
  const doc = sampleDoc();
  const key = cadCacheKey(bytes, 'step-1', { format: 'step' });
  assert.equal(hasCacheEntry(dir, key), false);
  await writeCacheEntry(dir, key, doc, { name: 'robot.step', importer: 'step-1' });
  assert.equal(hasCacheEntry(dir, key), true);
  assert.deepEqual(fs.readdirSync(path.join(dir, key)).sort(), ['idx.u32', 'meshes.json', 'pos.f32']);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, key, 'meshes.json'), 'utf8'));
  assert.equal(meta.name, 'robot.step');
  assert.equal(meta.meshes.length, 2);
  assert.equal(meta.meshes[1].posOff, doc.parts[0].positions.length);
  assert.equal(fs.statSync(path.join(dir, key, 'pos.f32')).size, (doc.parts[0].positions.length + 9) * 4);

  const back = await readCacheEntry(dir, key);
  assert.ok(back);
  assert.equal(back.doc.format, 'step');
  assert.equal(back.doc.units, 'in');
  assert.deepEqual(back.doc.warnings, doc.warnings);
  assert.deepEqual(back.doc.parts.map((p) => p.name), ['Frame rail', 'Arm NOSIMPLIFY']);
  assert.deepEqual(back.doc.parts.map((p) => colorToHex(p.color)), doc.parts.map((p) => colorToHex(p.color)));
  assert.deepEqual(back.doc.parts.map((p) => p.noSimplify), [false, true]);
  assert.deepEqual([...back.doc.parts[0].positions], [...doc.parts[0].positions]);
  assert.deepEqual([...back.doc.parts[0].indices], [...doc.parts[0].indices]);
  assert.equal(fs.readdirSync(dir).length, 1, 'no temporary folder is left');
});

test('a missing or damaged entry reads as null, so the file is read again', async (t) => {
  const dir = tempDir(t);
  const key = cadCacheKey(bytes, 'step-1');
  assert.equal(await readCacheEntry(dir, key), null);
  await writeCacheEntry(dir, key, sampleDoc(), { name: 'a.step', importer: 'step-1' });
  fs.writeFileSync(path.join(dir, key, 'pos.f32'), Buffer.alloc(6));
  assert.equal(await readCacheEntry(dir, key), null, 'truncated positions');
  fs.writeFileSync(path.join(dir, key, 'meshes.json'), '{nope');
  assert.equal(await readCacheEntry(dir, key), null, 'bad JSON');
  assert.equal(await readCacheEntry(dir, '../x'), null);
});

test('the listing gives every entry newest first with its size, and the total', async (t) => {
  const root = tempDir(t);
  const dir = path.join(root, 'cad-cache');
  assert.deepEqual(await cacheInfo(dir), { dir, bytes: 0, capBytes: CAD_CACHE_CAP_BYTES, entries: [] }, 'no folder yet: empty');
  const keys = ['one', 'two', 'three'].map((s) => cadCacheKey(new TextEncoder().encode(s), 'v'));
  for (const [i, key] of keys.entries()) {
    await writeCacheEntry(dir, key, sampleDoc(2 + i), { name: `m${i}.step`, importer: 'v' });
    await touchCacheEntry(dir, key, new Date(Date.UTC(2026, 0, 1 + i)));
  }
  fs.mkdirSync(path.join(dir, 'not-a-key'));
  const info = await cacheInfo(dir, 1234);
  assert.equal(info.capBytes, 1234);
  assert.deepEqual(info.entries.map((e) => e.key), [keys[2], keys[1], keys[0]]);
  assert.deepEqual(info.entries.map((e) => e.name), ['m2.step', 'm1.step', 'm0.step']);
  assert.equal(info.bytes, info.entries.reduce((s, e) => s + e.bytes, 0));
  for (const e of info.entries) assert.ok(e.bytes > 0 && e.modified > 0);
});

test('above the cap the entries used longest ago go first, never the one just written', async (t) => {
  const dir = tempDir(t);
  const keys = ['a', 'b', 'c', 'd'].map((s) => cadCacheKey(new TextEncoder().encode(s), 'v'));
  for (const [i, key] of keys.entries()) {
    await writeCacheEntry(dir, key, sampleDoc(8), { name: `${i}.step`, importer: 'v' });
    await touchCacheEntry(dir, key, new Date(Date.UTC(2026, 0, 1 + i)));
  }
  const each = (await cacheInfo(dir)).entries[0].bytes;
  // Reading an entry makes it recently used: b (second oldest) becomes the newest.
  assert.ok(await readCacheEntry(dir, keys[1]));
  assert.deepEqual(await enforceCacheCap(dir, each * 4), [], 'within the cap: nothing goes');
  // Room for two: the oldest two by use (a, then c) go; b was just read, d is newer.
  assert.deepEqual(await enforceCacheCap(dir, each * 2 + 10), [keys[0], keys[2]]);
  assert.deepEqual((await cacheInfo(dir)).entries.map((e) => e.key).sort(), [keys[1], keys[3]].sort());
  // The kept entry survives even when it is the oldest.
  await touchCacheEntry(dir, keys[3], new Date(Date.UTC(2020, 0, 1)));
  assert.deepEqual(await enforceCacheCap(dir, each, keys[3]), [keys[1]]);
  assert.deepEqual((await cacheInfo(dir)).entries.map((e) => e.key), [keys[3]]);
});

test('leftover temporary folders of killed jobs are removed once stale, and clear empties the cache', async (t) => {
  const dir = tempDir(t);
  const key = cadCacheKey(bytes, 'v');
  await writeCacheEntry(dir, key, sampleDoc(), { name: 'x.step', importer: 'v' });
  const fresh = path.join(dir, `${key}.tmp-1-abc`);
  const stale = path.join(dir, `${key}.tmp-2-def`);
  fs.mkdirSync(fresh);
  fs.mkdirSync(stale);
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  fs.utimesSync(stale, old, old);
  await enforceCacheCap(dir);
  assert.ok(fs.existsSync(fresh), 'a job may still be writing a fresh one');
  assert.ok(!fs.existsSync(stale));
  fs.writeFileSync(path.join(dir, 'keep-me.txt'), 'not ours');
  await clearCache(dir);
  assert.deepEqual(fs.readdirSync(dir), ['keep-me.txt'], 'clear removes entries and temporary folders only');
  assert.deepEqual((await cacheInfo(dir)).entries, []);
  await clearCache(path.join(dir, 'missing'));
});

test('two jobs writing the same entry at once both finish with one complete entry', async (t) => {
  const dir = tempDir(t);
  const key = cadCacheKey(bytes, 'v', { format: 'step' });
  for (let round = 0; round < 5; round++) {
    await Promise.all([1, 2, 3].map((n) => writeCacheEntry(dir, key, sampleDoc(), { name: `${n}.step`, importer: 'v' })));
    assert.ok(await readCacheEntry(dir, key), `round ${round}`);
  }
  assert.deepEqual(fs.readdirSync(dir), [key], 'no temporary folder is left');
});
