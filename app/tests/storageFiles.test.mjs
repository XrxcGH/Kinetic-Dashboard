// Files the desktop app must never lose (1.9.14): layouts that cannot be read, a recording whose disk fails, and saves
// from the Code Editor.  Runs the real handlers on a temporary data folder, with a stand-in for Electron.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const real = { createWriteStream: fs.createWriteStream, readFile: fs.promises.readFile, rename: fs.promises.rename };
let tmp;
let S;
let F;
let dir;
let n = 0;

before(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-storage-')));
  const bundle = path.join(tmp, 'bundle.cjs');
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  await build({
    stdin: { contents: `export { storageHandlers } from ${src('electron/ipc/storage.ts')}; export { fileHandlers } from ${src('electron/ipc/files.ts')};`, resolveDir: APP, loader: 'ts' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: bundle,
    logLevel: 'silent',
    plugins: [
      {
        name: 'electron-stub',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'electron-stub' }));
          b.onLoad({ filter: /.*/, namespace: 'electron-stub' }, () => ({
            contents: `const app = { getPath: () => globalThis.__kineticUserData };
const session = { defaultSession: { flushStorageData: () => void globalThis.__kineticFlushes++ } };
module.exports = new Proxy({ app, session }, { get: (t, k) => (k === '__esModule' ? false : k in t ? t[k] : {}) });`,
            loader: 'js',
          }));
        },
      },
    ],
  });
  const M = createRequire(import.meta.url)(bundle);
  S = M.storageHandlers;
  F = M.fileHandlers;
});
beforeEach(() => {
  globalThis.__kineticUserData = path.join(tmp, `u${++n}`);
  dir = path.join(globalThis.__kineticUserData, 'layouts');
  fs.mkdirSync(dir, { recursive: true });
  fs.createWriteStream = real.createWriteStream;
  Object.assign(fs.promises, { readFile: real.readFile, rename: real.rename });
});
after(() => {
  fs.createWriteStream = real.createWriteStream;
  Object.assign(fs.promises, { readFile: real.readFile, rename: real.rename });
  delete globalThis.__kineticUserData;
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const layout = (tab) => ({ version: 1, tabs: [{ id: 't1', name: tab, widgets: [] }] });
const file = (name) => path.join(dir, name);
const busy = () => Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
const tabOf = (f) => JSON.parse(fs.readFileSync(file(f), 'utf8')).tabs[0].name;

test('a missing layout is null, and a saved one comes back', async () => {
  assert.equal(await S['layouts.load']('Default'), null);
  await S['layouts.save']('Default', layout('Mine'));
  assert.equal((await S['layouts.load']('Default')).tabs[0].name, 'Mine');
  assert.deepEqual(fs.readdirSync(dir), ['Default.json'], 'no temporary file is left');
});

test('flushKept puts the storage of the page on disk', async () => {
  globalThis.__kineticFlushes = 0;
  await S['layouts.flushKept']();
  assert.equal(globalThis.__kineticFlushes, 1);
  delete globalThis.__kineticFlushes;
});

test('a layout whose file is in use is not deleted, and says why', async (t) => {
  fs.writeFileSync(file('Pit.json'), JSON.stringify(layout('Mine')));
  t.mock.method(fs.promises, 'rm', async () => {
    throw busy();
  });
  await assert.rejects(S['layouts.remove']('Pit'), /^Error: Pit\.json could not be deleted: another program is using it, or access is denied\.$/);
  assert.equal(tabOf('Pit.json'), 'Mine');
});

test('a damaged layout is kept under another name, reported, and not listed', async () => {
  for (const [name, text] of [['Half', '{"version":1,"tabs":[{"id"'], ['Empty', ''], ['Other', '{"a":1}']]) {
    fs.writeFileSync(file(`${name}.json`), text);
    await assert.rejects(S['layouts.load'](name), new RegExp(`${name}\\.json is damaged.*${name}\\.damaged-`));
    await S['layouts.save'](name, layout('New'));
    const kept = fs.readdirSync(dir).find((f) => f.startsWith(`${name}.damaged-`));
    assert.equal(fs.readFileSync(file(kept), 'utf8'), text);
  }
  assert.deepEqual((await S['layouts.list']()).map((l) => l.name).sort(), ['Empty', 'Half', 'Other']);
});

test('two damaged files in the same second are both kept', async () => {
  for (const text of ['one', 'two']) {
    fs.writeFileSync(file('Default.json'), text);
    await assert.rejects(S['layouts.load']('Default'));
  }
  assert.deepEqual(fs.readdirSync(dir).map((f) => fs.readFileSync(file(f), 'utf8')).sort(), ['one', 'two']);
});

test('a layout locked for a moment is read, not replaced', async () => {
  fs.writeFileSync(file('Default.json'), JSON.stringify(layout('Mine')));
  let fails = 2;
  fs.promises.readFile = async (...a) => {
    if (fails-- > 0) throw busy();
    return real.readFile.apply(fs.promises, a);
  };
  assert.equal((await S['layouts.load']('Default')).tabs[0].name, 'Mine');
});

test('a layout that stays locked is reported, and a later save or removal keeps it under another name', async () => {
  for (const remove of [false, true]) {
    const act = () => (remove ? S['layouts.remove']('Default') : S['layouts.save']('Default', layout('New')));
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir);
    fs.writeFileSync(file('Default.json'), JSON.stringify(layout('Mine')));
    fs.promises.readFile = async () => {
      throw busy();
    };
    await assert.rejects(S['layouts.load']('Default'), /Default\.json could not be read/);
    assert.equal(tabOf('Default.json'), 'Mine');
    // Still locked: the save fails and the file stays.
    fs.promises.rename = async () => {
      throw busy();
    };
    await assert.rejects(act(), /did not write over it/);
    assert.equal(tabOf('Default.json'), 'Mine');
    Object.assign(fs.promises, { readFile: real.readFile, rename: real.rename });
    const said = await act();
    const kept = fs.readdirSync(dir).find((f) => f.startsWith('Default (kept '));
    assert.equal(tabOf(kept), 'Mine');
    assert.equal(said ? `${said}.json` : undefined, remove ? kept : undefined, 'a removal says so');
    assert.ok((await S['layouts.list']()).some((l) => `${l.name}.json` === kept), 'the kept layout can be opened');
  }
});

test('a layout that was locked once and then read leaves no extra copy', async () => {
  for (const act of [() => S['layouts.save']('Default', layout('New')), () => S['layouts.remove']('Default')]) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir);
    fs.writeFileSync(file('Default.json'), JSON.stringify(layout('Mine')));
    fs.promises.readFile = async () => {
      throw busy();
    };
    await assert.rejects(S['layouts.load']('Default'));
    fs.promises.readFile = real.readFile;
    await S['layouts.load']('Default');
    await act();
    assert.ok(!fs.readdirSync(dir).some((f) => f.includes('(kept ')));
  }
});

/** The next recording's stream fails from write number `ok` + 1 on, as a full disk does. */
function failAfter(ok) {
  let writes = 0;
  fs.createWriteStream = (f, o) =>
    real.createWriteStream(f, {
      ...o,
      fs: {
        open: fs.open,
        close: fs.close,
        write: (fd, buf, off, len, pos, cb) => (++writes > ok ? cb(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })) : fs.write(fd, buf, off, len, pos, cb)),
      },
    });
}

test('a failed recording write rejects, and stop returns the lines really written', { timeout: 10_000 }, async () => {
  failAfter(2);
  const { file: f } = await S['recorder.start']('run');
  await S['recorder.append'](['1', '2']);
  await S['recorder.append'](['3']);
  await assert.rejects(S['recorder.append'](['4', '5']), /ENOSPC/);
  await assert.rejects(S['recorder.append'](['6']), /ENOSPC/);
  assert.deepEqual(await S['recorder.stop'](), { file: f, bytes: 6, lines: 3 });
  assert.equal(await S['recorder.stop'](), null);
});

test('a recording that cannot use its folder goes to another one, and is listed at the next start', { timeout: 10_000 }, async () => {
  fs.writeFileSync(path.join(globalThis.__kineticUserData, 'recordings'), 'a file where the folder should be');
  await assert.rejects(S['recorder.start']('run'), /cannot use the folder/);
  const { file: spare } = await S['recorder.start']('run', true);
  await S['recorder.append'](['{"lt":1}', '{"lt":2}']);
  // Nothing was stopped or asked: what a shutdown leaves behind.
  assert.equal(fs.readFileSync(spare, 'utf8'), '{"lt":1}\n{"lt":2}\n');
  assert.deepEqual((await S['recorder.list']()).map((r) => [r.name, r.file]), [['run', spare]]);
  assert.equal((await S['recorder.stop']()).lines, 2);
});

test('a recording file that cannot be opened rejects the append, and stop does not hang', { timeout: 10_000 }, async () => {
  fs.mkdirSync(path.join(globalThis.__kineticUserData, 'recordings', 'run.jsonl'), { recursive: true });
  await S['recorder.start']('run');
  await assert.rejects(S['recorder.append'](['1']), /EISDIR|EPERM|EACCES/);
  assert.equal((await S['recorder.stop']()).lines, 0);
});

test('fs.writeText replaces the file whole, and a failed save leaves the old text', async () => {
  const f = path.join(globalThis.__kineticUserData, 'src', 'Drive.java');
  await F['fs.writeText'](f, 'class A {}');
  fs.promises.rename = async () => {
    throw Object.assign(new Error('EIO'), { code: 'EIO' });
  };
  await assert.rejects(F['fs.writeText'](f, 'class B {}'), /EIO/);
  assert.equal(fs.readFileSync(f, 'utf8'), 'class A {}');
  fs.promises.rename = real.rename;
  await F['fs.writeText'](f, 'class B {}');
  assert.equal(fs.readFileSync(f, 'utf8'), 'class B {}');
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['Drive.java']);
});

test('fs.writeText refuses a read-only file in plain words', async () => {
  const f = path.join(dir, 'Locked.java');
  fs.writeFileSync(f, 'old');
  fs.chmodSync(f, 0o444);
  try {
    if (process.getuid?.() === 0) return; // root may write anything
    await assert.rejects(F['fs.writeText'](f, 'new'), /Locked\.java is read-only/);
    assert.equal(fs.readFileSync(f, 'utf8'), 'old');
  } finally {
    fs.chmodSync(f, 0o644);
  }
});

test('fs.writeText saves through a symbolic link and keeps the link', async (t) => {
  const target = path.join(dir, 'Real.java');
  const link = path.join(dir, 'Link.java');
  fs.writeFileSync(target, 'old');
  try {
    fs.symlinkSync(target, link, 'file');
  } catch {
    t.skip('this account may not create symbolic links');
    return;
  }
  await F['fs.writeText'](link, 'new');
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.equal(fs.readFileSync(target, 'utf8'), 'new');
});

test('fs.writeText keeps the file permissions', { skip: process.platform === 'win32' }, async () => {
  const f = path.join(dir, 'gradlew');
  fs.writeFileSync(f, 'old');
  fs.chmodSync(f, 0o755);
  await F['fs.writeText'](f, 'new');
  assert.equal(fs.statSync(f).mode & 0o777, 0o755);
});

test('an edit saved from the editor keeps the bytes of a file that is not UTF-8, or is refused', async () => {
  const f = path.join(dir, 'Arm.java');
  // Windows-1252: ñ, é, a curly quote, and the euro sign; CRLF line ends.
  const old = Buffer.from('// Ma\xf1ana: \xe9l\xe9vation \x93x\x94 \x80\r\ndouble kP = 0.5;\r\n', 'latin1');
  fs.writeFileSync(f, old);
  const text = await F['fs.readText'](f);
  assert.equal(text, '// Mañana: élévation “x” €\r\ndouble kP = 0.5;\r\n');
  await F['fs.writeText'](f, text.replace('0.5', '0.75').replace('élé', 'él'), true);
  assert.equal(fs.readFileSync(f, 'latin1'), old.toString('latin1').replace('0.5', '0.75').replace('\xe9l\xe9', '\xe9l'));
  const before = fs.readFileSync(f);
  await assert.rejects(F['fs.writeText'](f, `${await F['fs.readText'](f)}// ²`, true), /^Error: Arm\.java is not saved as UTF-8, so Kinetic cannot add “²” to it safely\. In Android Studio, .*Convert/);
  assert.deepEqual(fs.readFileSync(f), before, 'a refused save leaves the file alone');
  assert.match(fs.readFileSync(path.join(APP, 'src/pages/editor/editorStore.ts'), 'utf8'), /native\.fs\.writeText\(path, .*, true\)/);
});

test('an edit saved from the editor: UTF-16 is refused, UTF-8 keeps its byte order mark, and a new file is UTF-8', async () => {
  const f = path.join(dir, 'Wide.java');
  const wide = Buffer.from('\ufeffclass A {}', 'utf16le');
  fs.writeFileSync(f, wide);
  await assert.rejects(F['fs.writeText'](f, `${await F['fs.readText'](f)} `, true), /Wide\.java is not saved as UTF-8/);
  assert.deepEqual(fs.readFileSync(f), wide);
  fs.writeFileSync(f, '\ufeff// é\r\n');
  await F['fs.writeText'](f, `${await F['fs.readText'](f)}// ²\r\n`, true);
  assert.equal(fs.readFileSync(f, 'utf8'), '\ufeff// é\r\n// ²\r\n');
  await F['fs.writeText'](path.join(dir, 'New.java'), '// é', true);
  assert.equal(fs.readFileSync(path.join(dir, 'New.java'), 'utf8'), '// é');
});
