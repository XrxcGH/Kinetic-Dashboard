// Unit tests for electron/lib/controlsFile.ts (controls.projectFile/read/write: the Controllers page's controls.json in
// the project) and electron/lib/atomicWrite.ts (fs.writeBinary, clipboard.writePng checks, atomic writes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  backupPathFor,
  controlsFileInfo,
  controlsFilePath,
  hasAutoProject,
  isStale,
  readControlsFile,
  validateControlsText,
  writeControlsFile,
  writeOptions,
} from '../electron/lib/controlsFile.ts';
import { MAX_BINARY_BYTES, absolutePath, binaryData, isPng, pngData, writeAtomic, writeBinaryFile } from '../electron/lib/atomicWrite.ts';
import { CONTROLS_FILE_MAX_BYTES } from '../shared/names.ts';
import { autoFileHash } from '../shared/protocol.ts';

const fileText = (profiles = []) => `${JSON.stringify({ kinetic: 'controls', version: 1, profiles }, null, 2)}\n`;

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-controls-'));
}
/** A temp FTC project (TeamCode/src/main exists). */
function tempProject() {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'TeamCode', 'src', 'main'), { recursive: true });
  return dir;
}
const leftovers = (folder) => (fs.existsSync(folder) ? fs.readdirSync(folder).filter((n) => n.endsWith('.tmp')) : []);

test('paths: controls.json in assets/kinetic, backup beside it', () => {
  const dir = path.resolve('/proj');
  assert.equal(controlsFilePath(dir), path.join(dir, 'TeamCode', 'src', 'main', 'assets', 'kinetic', 'controls.json'));
  assert.equal(backupPathFor(path.join(dir, 'controls.json')), path.join(dir, 'controls.json.kinetic-bak'));
});

test('validateControlsText: shape, version, and size cap', () => {
  const ok = fileText([{ id: 'p1' }]);
  assert.equal(validateControlsText(ok), ok);
  assert.equal(validateControlsText(`\uFEFF${ok}`), `\uFEFF${ok}`, 'a BOM is accepted');
  assert.ok(validateControlsText(JSON.stringify({ kinetic: 'controls', version: 1, profiles: [], removed: { p2: 5 } })));
  const bad = [
    [42, /must be a string/],
    ['{', /not valid JSON/],
    ['[]', /JSON object/],
    ['null', /JSON object/],
    [JSON.stringify({ kinetic: 'other', version: 1, profiles: [] }), /"kinetic": "controls"/],
    [JSON.stringify({ kinetic: 'controls', version: 2, profiles: [] }), /"version": 1/],
    [JSON.stringify({ kinetic: 'controls', version: 1 }), /"profiles" list/],
    [JSON.stringify({ kinetic: 'controls', version: 1, profiles: [], removed: [] }), /"removed" must be an object/],
    [JSON.stringify({ kinetic: 'controls', version: 1, profiles: [], pad: 'x'.repeat(CONTROLS_FILE_MAX_BYTES) }), /larger than 262144 bytes/],
  ];
  for (const [text, re] of bad) assert.throws(() => validateControlsText(text), re, String(text).slice(0, 40));
});

test('isStale and writeOptions', () => {
  assert.equal(isStale(null, undefined), false, 'no baseHash: no check');
  assert.equal(isStale('abcd1234', undefined), false);
  assert.equal(isStale(null, null), false, 'no file then, no file now');
  assert.equal(isStale('abcd1234', null), true, 'a file appeared');
  assert.equal(isStale(null, 'abcd1234'), true, 'the file was deleted');
  assert.equal(isStale('abcd1234', 'abcd1234'), false);
  assert.equal(isStale('abcd1234', 'ffff0000'), true);
  assert.deepEqual(writeOptions(undefined), { dryRun: true, baseHash: undefined });
  assert.deepEqual(writeOptions({ dryRun: 'no' }), { dryRun: true, baseHash: undefined }, 'only false turns the dry run off');
  assert.deepEqual(writeOptions({ dryRun: false, baseHash: null }), { dryRun: false, baseHash: null });
  assert.throws(() => writeOptions({ dryRun: false, baseHash: 5 }), /baseHash/);
});

test('root checks: absolute path, FTC project, links that leave the project', async () => {
  await assert.rejects(controlsFileInfo('relative/folder'), /absolute path/);
  await assert.rejects(controlsFileInfo(42), /must be a string/);
  await assert.rejects(controlsFileInfo(''), /empty or invalid/);
  const notFtc = tempDir();
  const outside = tempDir();
  const proj = tempProject();
  try {
    await assert.rejects(controlsFileInfo(notFtc), /This folder is not an FTC project/);
    await assert.rejects(readControlsFile(notFtc), /This folder is not an FTC project/);
    await assert.rejects(writeControlsFile(notFtc, fileText(), { dryRun: false }), /This folder is not an FTC project/);
    assert.equal(fs.existsSync(path.join(notFtc, 'TeamCode')), false, 'nothing created');

    // assets -> a folder outside the project (a junction on Windows needs no admin rights)
    fs.symlinkSync(outside, path.join(proj, 'TeamCode', 'src', 'main', 'assets'), 'junction');
    await assert.rejects(controlsFileInfo(proj), /outside the project folder/);
    await assert.rejects(writeControlsFile(proj, fileText(), { dryRun: false }), /outside the project folder/);
    assert.deepEqual(fs.readdirSync(outside), [], 'nothing written through the link');
  } finally {
    for (const d of [notFtc, outside, proj]) fs.rmSync(d, { recursive: true, force: true });
  }
});

test('read, dry run, write, stale write, backup', async () => {
  const proj = tempProject();
  try {
    const file = controlsFilePath(proj);
    const folder = path.dirname(file);
    assert.deepEqual(await controlsFileInfo(proj), { file, exists: false });
    assert.equal(await readControlsFile(proj), null);

    // dry run on a new file: nothing is created
    const v1 = fileText([{ id: 'p1', name: 'Main' }]);
    const dry = await writeControlsFile(proj, v1, { dryRun: true, baseHash: null });
    assert.deepEqual(dry, { file, before: null, after: v1, hash: autoFileHash(v1), baseHash: null, written: false, stale: false, backup: null });
    assert.equal(fs.existsSync(folder), false);

    // first write: no backup
    const w1 = await writeControlsFile(proj, v1, { dryRun: false, baseHash: null });
    assert.equal(w1.written, true);
    assert.equal(w1.backup, null);
    assert.equal(fs.readFileSync(file, 'utf8'), v1);
    assert.deepEqual(leftovers(folder), []);
    const r1 = await readControlsFile(proj);
    assert.equal(r1.text, v1);
    assert.equal(r1.hash, w1.hash);
    assert.ok(r1.mtime > 0);
    assert.deepEqual(await controlsFileInfo(proj), { file, exists: true });

    // a teammate changed the file since this laptop read it: stale, nothing written
    const v2 = fileText([{ id: 'p1', name: 'Main' }, { id: 'p2', name: 'Practice' }]);
    const stale = await writeControlsFile(proj, v2, { dryRun: false, baseHash: 'deadbeef' });
    assert.equal(stale.stale, true);
    assert.equal(stale.written, false);
    assert.equal(stale.before, v1);
    assert.equal(fs.readFileSync(file, 'utf8'), v1);
    // a file that appeared after a "no file" dry run is stale too
    assert.equal((await writeControlsFile(proj, v2, { dryRun: false, baseHash: null })).stale, true);

    // dry run then write with its hash: backup holds the old text
    const dry2 = await writeControlsFile(proj, v2, { dryRun: true });
    assert.equal(dry2.before, v1);
    assert.equal(dry2.baseHash, r1.hash, 'the dry run reports the hash Apply is compared with');
    assert.equal(dry2.written, false);
    const w2 = await writeControlsFile(proj, v2, { dryRun: false, baseHash: r1.hash });
    assert.equal(w2.written, true);
    assert.equal(w2.stale, false);
    assert.equal(w2.backup, `${file}.kinetic-bak`);
    assert.equal(fs.readFileSync(w2.backup, 'utf8'), v1);
    assert.equal(fs.readFileSync(file, 'utf8'), v2);
    assert.deepEqual(leftovers(folder), []);

    // the same text again: nothing to do, no new backup
    fs.rmSync(w2.backup);
    const same = await writeControlsFile(proj, v2, { dryRun: false, baseHash: w2.hash });
    assert.deepEqual([same.written, same.backup], [true, null]);
    assert.equal(fs.existsSync(`${file}.kinetic-bak`), false);

    // invalid text is refused before anything else
    await assert.rejects(writeControlsFile(proj, '{"kinetic":"controls"}', { dryRun: false }), /"version": 1/);
    assert.equal(fs.readFileSync(file, 'utf8'), v2);

    // a file over the cap cannot be read, but can still be replaced
    fs.writeFileSync(file, 'x'.repeat(CONTROLS_FILE_MAX_BYTES + 1));
    await assert.rejects(readControlsFile(proj), /larger than/);
    const big = await writeControlsFile(proj, v1, { dryRun: true });
    const fixed = await writeControlsFile(proj, v1, { dryRun: false, baseHash: big.baseHash });
    assert.equal(fixed.written, true);
    assert.equal(fs.readFileSync(file, 'utf8'), v1);

    // a real write needs the preview's hash (no write skips the stale check)
    await assert.rejects(writeControlsFile(proj, v2, { dryRun: false }), /baseHash/);
    assert.equal(fs.readFileSync(file, 'utf8'), v1);

    // a file saved with a BOM (Notepad): the dry run's baseHash is the raw bytes' hash, so Apply writes
    fs.writeFileSync(file, '\uFEFF' + v1);
    const bom = await writeControlsFile(proj, v2, { dryRun: true });
    assert.equal(bom.before, v1, 'the text has no BOM');
    const bomWrite = await writeControlsFile(proj, v2, { dryRun: false, baseHash: bom.baseHash });
    assert.deepEqual([bomWrite.stale, bomWrite.written], [false, true]);
    assert.equal(fs.readFileSync(file, 'utf8'), v2);
  } finally {
    fs.rmSync(proj, { recursive: true, force: true });
  }
});

test('hasAutoProject: controls.json alone does not make an Auto Builder project', async () => {
  const proj = tempProject();
  try {
    const root = path.dirname(controlsFilePath(proj));
    assert.equal(await hasAutoProject(root), false, 'no folder');
    await writeControlsFile(proj, fileText(), { dryRun: false, baseHash: null });
    assert.equal(await hasAutoProject(root), false, 'only controls.json');
    fs.mkdirSync(path.join(root, 'paths'));
    assert.equal(await hasAutoProject(root), true, 'paths/');
    fs.rmdirSync(path.join(root, 'paths'));
    fs.mkdirSync(path.join(root, 'autos'));
    assert.equal(await hasAutoProject(root), true, 'autos/');
    fs.rmdirSync(path.join(root, 'autos'));
    fs.writeFileSync(path.join(root, 'kinetic.project.json'), '{"version":1}');
    assert.equal(await hasAutoProject(root), true, 'kinetic.project.json');
  } finally {
    fs.rmSync(proj, { recursive: true, force: true });
  }
});

test('binaryData, isPng, pngData, absolutePath', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  assert.equal(binaryData(png), png);
  assert.ok(binaryData(Buffer.from('abc')) instanceof Uint8Array, 'a Buffer is a Uint8Array');
  for (const bad of ['abc', [1, 2, 3], new ArrayBuffer(4), new Uint16Array(2), new Uint8ClampedArray(2), null, undefined]) {
    assert.throws(() => binaryData(bad), /must be a Uint8Array/);
  }
  assert.throws(() => binaryData(new Uint8Array(MAX_BINARY_BYTES + 1)), /larger than 64 MB/);
  assert.equal(MAX_BINARY_BYTES, 64 * 1024 * 1024);
  assert.equal(isPng(png), true);
  assert.equal(isPng(png.slice(0, 8)), false, 'signature only');
  assert.equal(isPng(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0])), false, 'a JPEG');
  assert.equal(pngData(png), png);
  assert.throws(() => pngData(new Uint8Array(16)), /not a PNG image/);
  assert.throws(() => pngData('png'), /must be a Uint8Array/);
  assert.throws(() => absolutePath('out/a.png'), /absolute path/);
  assert.throws(() => absolutePath(`${path.resolve('/a')}\0b`), /empty or invalid/);
  assert.equal(absolutePath(path.resolve('/a/b/../c.png')), path.resolve('/a/c.png'));
});

test('writeAtomic and writeBinaryFile: folder created, no partial or temp file on failure', async () => {
  const dir = tempDir();
  try {
    const file = path.join(dir, 'deep', 'er', 'sheet.png');
    const bytes = new Uint8Array([1, 2, 3, 250]);
    await writeBinaryFile(file, bytes);
    assert.deepEqual(new Uint8Array(fs.readFileSync(file)), bytes);
    await writeBinaryFile(file, new Uint8Array([9]));
    assert.deepEqual([...fs.readFileSync(file)], [9], 'replaced');
    assert.deepEqual(leftovers(path.dirname(file)), []);
    await assert.rejects(writeBinaryFile('relative.png', bytes), /absolute path/);
    await assert.rejects(writeBinaryFile(path.join(dir, 'x.png'), [1, 2]), /must be a Uint8Array/);
    assert.equal(fs.existsSync(path.join(dir, 'x.png')), false);

    // the target is a folder: the rename fails and the temp file is removed
    const asDir = path.join(dir, 'taken');
    fs.mkdirSync(asDir);
    await assert.rejects(writeAtomic(asDir, 'text'));
    assert.deepEqual(leftovers(dir), []);
    // the parent is a file: mkdir fails, nothing is left behind
    fs.writeFileSync(path.join(dir, 'plain'), 'x');
    await assert.rejects(writeAtomic(path.join(dir, 'plain', 'a.txt'), 'text'));
    await writeAtomic(path.join(dir, 'note.txt'), 'héllo');
    assert.equal(fs.readFileSync(path.join(dir, 'note.txt'), 'utf8'), 'héllo');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
