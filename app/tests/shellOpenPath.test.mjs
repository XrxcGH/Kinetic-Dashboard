// shell.openPath (electron/ipc/files.ts) refuses programs and scripts as a backstop, but a folder whose name ends like
// one (a cloned repo called ftc-scout.js or vision.py) only opens the file manager, so it is opened, not refused.
// Run: npm test
import { after, before, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let tmp;
let H;
const opened = [];

before(async () => {
  // resolved, because a Mac's temporary folder is behind a link (/var)
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-open-path-')));
  const bundle = path.join(tmp, 'bundle.cjs');
  globalThis.__kineticOpened = opened;
  await build({
    stdin: { contents: `export { fileHandlers } from ${JSON.stringify(path.join(APP, 'electron/ipc/files.ts').replace(/\\/g, '/'))};`, resolveDir: APP, loader: 'ts' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: bundle,
    logLevel: 'silent',
    plugins: [
      {
        // Electron stand-in: shell.openPath records the path; everything else is an empty object.
        name: 'electron-stub',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'electron-stub' }));
          b.onLoad({ filter: /.*/, namespace: 'electron-stub' }, () => ({
            contents: `const shell = { openPath: async (p) => { globalThis.__kineticOpened.push(p); return ''; } };
module.exports = new Proxy({ shell }, { get: (t, k) => (k === '__esModule' ? false : k in t ? t[k] : {}) });`,
            loader: 'js',
          }));
        },
      },
    ],
  });
  H = createRequire(import.meta.url)(bundle).fileHandlers;
});

after(() => {
  delete globalThis.__kineticOpened;
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test('shell.openPath opens a folder named like a script, and still refuses the script itself', async () => {
  const repo = path.join(tmp, 'ftc-scout.js');
  fs.mkdirSync(repo);
  assert.equal(await H['shell.openPath'](repo), '');
  assert.deepEqual(opened, [repo]);
  const script = path.join(tmp, 'setup.js');
  fs.writeFileSync(script, '// a script\n');
  assert.match(await H['shell.openPath'](script), /does not run programs or scripts/);
  // A path that does not exist is still checked by its name.
  assert.match(await H['shell.openPath'](path.join(tmp, 'missing.bat')), /does not run programs or scripts/);
  // A script name on a share is refused by its name, without a stat that would connect to the host.
  if (process.platform === 'win32') assert.match(await H['shell.openPath'](String.raw`\\host.invalid\share\setup.js`), /does not run programs or scripts/);
  assert.deepEqual(opened, [repo], 'nothing else was opened');
  const notes = path.join(tmp, 'notes.txt');
  fs.writeFileSync(notes, 'notes\n');
  assert.equal(await H['shell.openPath'](notes), '');
});

test('shell.openPath checks the name Windows opens: dots and spaces at the end, capitals, and streams', { skip: process.platform !== 'win32' }, async () => {
  opened.length = 0;
  fs.writeFileSync(path.join(tmp, 'fk.exe'), '');
  fs.writeFileSync(path.join(tmp, 'a.txt'), '');
  for (const name of ['fk.exe.', 'fk.exe ', 'fk.exe. .', 'fk.exe.\\', 'fk.exe\\', 'Fk.ExE.', 'a.txt:b.exe', 'fk.exe:a.txt', 'fk.exe::$DATA', 'missing.BAT.']) {
    assert.match(await H['shell.openPath'](`${tmp}\\${name}`), /does not run programs or scripts/, JSON.stringify(name));
  }
  assert.deepEqual(opened, []);
  // A folder and a drive still open.
  const dir = path.join(tmp, 'robot-11.2');
  fs.mkdirSync(dir);
  assert.equal(await H['shell.openPath'](dir), '');
  assert.equal(await H['shell.openPath']('C:\\'), '');
  assert.deepEqual(opened, [dir, 'C:\\']);
});

test('shell.openPath refuses Mac programs on a Mac, also those that are folders', async () => {
  opened.length = 0;
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  const app = path.join(tmp, 'Tool.app');
  fs.mkdirSync(app);
  try {
    Object.defineProperty(process, 'platform', { ...real, value: 'darwin' });
    for (const name of ['Tool.app', 'run.command', 'Setup.PKG', 'disk.dmg', 'site.inetloc']) {
      assert.match(await H['shell.openPath'](path.join(tmp, name)), /does not run programs or scripts/, name);
    }
    assert.deepEqual(opened, []);
  } finally {
    Object.defineProperty(process, 'platform', real);
  }
  if (process.platform !== 'darwin') assert.equal(await H['shell.openPath'](app), '', 'elsewhere it is a folder like any other');
});

test('shell.openPath refuses a link that points to a program', async () => {
  opened.length = 0;
  const program = path.join(tmp, 'tool.exe');
  const link = path.join(tmp, 'guide.txt');
  fs.writeFileSync(program, '');
  fs.writeFileSync(link, '');
  // Making a link needs a Windows permission, so the file system says that guide.txt is one.
  const { lstat, readlink } = fsp;
  let target = program;
  const mocks = [
    mock.method(fsp, 'lstat', async (p) => (p === link ? { isSymbolicLink: () => true } : lstat(p))),
    mock.method(fsp, 'readlink', async (p) => (p === link ? target : readlink(p))),
  ];
  try {
    assert.match(await H['shell.openPath'](link), /does not run programs or scripts/);
    if (process.platform === 'win32') {
      target = String.raw`\\host.invalid\share\tool.exe`;
      assert.match(await H['shell.openPath'](link), /does not run programs or scripts/, 'on a share, without asking the host');
    }
    assert.deepEqual(opened, []);
    target = path.join(tmp, 'notes.txt');
    assert.equal(await H['shell.openPath'](link), '');
  } finally {
    for (const m of mocks) m.mock.restore();
  }
});
