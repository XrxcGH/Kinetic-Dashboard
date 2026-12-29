// autos.* channels (electron/ipc/autos.ts) with real files in a temp folder: names that differ only by capitals.  The
// result is the same on a disk that ignores capitals (Windows, macOS) and on one that respects them (Linux).
// Run: npm test
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { newPath, defaultProject } from '../../src/autobuilder/model.ts';
import { serializePath } from '../../src/autobuilder/modelSerialize.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let tmp;
let root;
let autos;
let n = 0;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-autos-ipc-'));
  const bundle = path.join(tmp, 'bundle.cjs');
  fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ autoBuilderFolders: [path.join(tmp, 'mine')] }));
  await build({
    entryPoints: [path.join(APP, 'electron', 'ipc', 'autos.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: bundle,
    logLevel: 'silent',
    plugins: [
      {
        // Electron stand-in: userData is a temp folder, and the trash deletes the file.
        name: 'electron-stub',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'electron-stub' }));
          b.onLoad({ filter: /.*/, namespace: 'electron-stub' }, () => ({
            contents: `const app = { getPath: () => ${JSON.stringify(tmp)}, isPackaged: false, getVersion: () => '0.0.0' };
const shell = { trashItem: async (f) => require('node:fs').rmSync(f) };
module.exports = new Proxy({ app, shell }, { get: (t, k) => (k in t ? t[k] : k === '__esModule' ? false : { getAllWindows: () => [] }) });`,
            loader: 'js',
          }));
        },
      },
    ],
  });
  autos = createRequire(import.meta.url)(bundle).autosHandlers;
});
after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const text = (name, extra = {}) => serializePath({ ...newPath(name, defaultProject()), ...extra });
const names = () => fs.readdirSync(path.join(root, 'paths')).sort();
beforeEach(async () => {
  root = path.join(tmp, `p${n++}`, 'TeamCode', 'src', 'main', 'assets', 'kinetic');
  await autos['autos.write'](root, 'paths/Wave.kpath', text('Wave'));
});

test('rename: a change of capitals alone gives the file its new name', async () => {
  const e = await autos['autos.rename'](root, 'paths/Wave.kpath', 'paths/wave.kpath');
  assert.equal(e.path, 'paths/wave.kpath');
  assert.deepEqual(names(), ['wave.kpath']);
  assert.equal(await autos['autos.read'](root, 'paths/wave.kpath'), text('Wave'));
});

test('rename: another file is never replaced, also under other capitals', async () => {
  await autos['autos.write'](root, 'paths/Lane.kpath', text('Lane'));
  await assert.rejects(async () => autos['autos.rename'](root, 'paths/Wave.kpath', 'paths/Lane.kpath'), /Lane/);
  await assert.rejects(async () => autos['autos.rename'](root, 'paths/Wave.kpath', 'paths/lane.kpath'), /Lane.*already exists/);
  await assert.rejects(async () => autos['autos.rename'](root, 'paths/WAVE.kpath', 'paths/New.kpath'), /WAVE/);
  assert.deepEqual(names(), ['Lane.kpath', 'Wave.kpath']);
});

test('write: a new name that differs only by capitals is refused, and the same name is replaced', async () => {
  await assert.rejects(async () => autos['autos.write'](root, 'paths/wave.kpath', text('wave')), /“Wave”.*capitals/);
  assert.deepEqual(names(), ['Wave.kpath']);
  assert.equal(await autos['autos.read'](root, 'paths/Wave.kpath'), text('Wave'));
  await autos['autos.write'](root, 'paths/Wave.kpath', text('Wave', { reversed: true }));
  assert.match(await autos['autos.read'](root, 'paths/Wave.kpath'), /"reversed": true/);
});

test('remove: a name the folder has only in other capitals removes nothing', async () => {
  await autos['autos.remove'](root, 'paths/wave.kpath');
  assert.deepEqual(names(), ['Wave.kpath']);
  await autos['autos.remove'](root, 'paths/Wave.kpath');
  assert.deepEqual(names(), []);
});

test('folderInside: where the files of a chosen robot project belong, and nothing for any other folder', async () => {
  const inside = (d) => autos['autos.folderInside'](d);
  const top = path.resolve(root, '../../../../..');
  for (const up of ['..', '../..', '../../..', '../../../..', '../../../../..']) assert.equal(await inside(path.resolve(root, up)), root, up);
  assert.equal(await inside(root), null);
  const plain = path.join(tmp, `plain${n}`);
  fs.mkdirSync(path.join(plain, 'kinetic'), { recursive: true });
  assert.equal(await inside(plain), null, 'an empty folder with that name says nothing');
  fs.mkdirSync(path.join(plain, 'kinetic', 'paths'));
  assert.equal(await inside(plain), null, 'only a folder the user chose');
  const mine = path.join(tmp, 'mine', 'kinetic');
  fs.mkdirSync(path.join(mine, 'paths'), { recursive: true });
  assert.equal(await inside(path.dirname(mine)), mine);
  assert.deepEqual(await autos['autos.list'](mine), [], 'it may be used now');
  fs.mkdirSync(path.join(top, 'autos'));
  assert.equal(await inside(top), null, 'it has files of its own');
});