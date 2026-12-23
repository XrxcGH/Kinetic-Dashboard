// The project files that a download and an install write (electron/ipc/robot.ts and project.ts): all of them, or none.
// Runs the real handlers on temporary folders, with a stand-in for Electron and a small local server for the robot.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { writeZip } from './helpers/zip.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = { commit: 'abc1234', branch: 'main', time: '2026-12-20T02:00:00' };
let tmp;
let M;
let server;
let zip;
let dir;
let n = 0;

before(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-project-files-')));
  const bundle = path.join(tmp, 'bundle.cjs');
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  await build({
    stdin: { contents: `export * from ${src('electron/ipc/robot.ts')}; export { installLib, projectInfo } from ${src('electron/ipc/project.ts')};`, resolveDir: APP, loader: 'ts' },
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
            contents: `const app = { getPath: () => ${JSON.stringify(tmp)}, isPackaged: false, getVersion: () => '0.0.0' };
module.exports = new Proxy({ app }, { get: (t, k) => (k in t ? t[k] : k === '__esModule' ? false : { getAllWindows: () => [] }) });`,
            loader: 'js',
          }));
        },
      },
    ],
  });
  M = createRequire(import.meta.url)(bundle);
  server = http.createServer((req, res) => res.end(req.url === '/api/source.zip' ? zip : JSON.stringify(BUILD)));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
});
beforeEach(() => {
  dir = path.join(tmp, `t${++n}`);
  fs.mkdirSync(dir);
});
after(() => {
  server?.close();
  server?.closeAllConnections();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const JAVA = 'TeamCode/src/main/java';
const snapshot = () => writeZip(['A', 'B', 'C'].map((c) => ({ name: `${JAVA}/${c}.java`, data: `class ${c} { /* some text to deflate */ }` })));
const download = () => M.downloadSource('127.0.0.1', server.address().port, dir, 0);
/** The snapshot with B.java's data, or its checksum in the central directory, damaged. */
function damaged(what) {
  const buf = snapshot();
  const name = `${JAVA}/B.java`;
  if (what === 'data') buf.fill(0xff, buf.indexOf(name) + name.length, buf.indexOf(name) + name.length + 6);
  else buf[buf.lastIndexOf(name) - 46 + 16] ^= 1;
  return buf;
}

test('the robot code arrives whole, in a new folder beside what was there', async () => {
  zip = snapshot();
  const first = await download();
  fs.writeFileSync(path.join(first.dir, 'mine.txt'), 'mine');
  const second = await download();
  assert.equal(path.basename(first.dir), 'robot-code-main-abc1234-20261220-0200');
  assert.equal(second.dir, `${first.dir}-2`);
  assert.deepEqual(fs.readdirSync(dir).sort(), [path.basename(first.dir), path.basename(second.dir)]);
  assert.deepEqual(fs.readdirSync(path.join(second.dir, JAVA)), ['A.java', 'B.java', 'C.java']);
  assert.ok(fs.existsSync(path.join(second.dir, 'build.json')));
  assert.equal(fs.readFileSync(path.join(first.dir, 'mine.txt'), 'utf8'), 'mine');
});

for (const what of ['data', 'checksum']) {
  test(`a snapshot with a damaged file (${what}) names the file and leaves nothing behind`, async () => {
    fs.writeFileSync(path.join(dir, 'mine.txt'), 'mine');
    zip = damaged(what);
    await assert.rejects(download(), /^Error: The copy of the code from the robot is damaged, so nothing was saved: TeamCode\/src\/main\/java\/B\.java is damaged in the zip\. Download it again\./);
    assert.deepEqual(fs.readdirSync(dir), ['mine.txt']);
  });
}

test('a download that stops while writing leaves nothing behind', async () => {
  zip = snapshot();
  const real = fs.promises.writeFile;
  fs.promises.writeFile = async (f, ...a) => {
    if (String(f).endsWith('C.java')) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    return real.call(fs.promises, f, ...a);
  };
  try {
    await assert.rejects(download(), /ENOSPC/);
  } finally {
    fs.promises.writeFile = real;
  }
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('no Gradle files to add: no folder with only the sources stays', async () => {
  zip = snapshot();
  await assert.rejects(M.downloadSourceAsProject('127.0.0.1', server.address().port, dir, path.join(tmp, 'none'), 0), /is not an FTC project/);
  assert.deepEqual(fs.readdirSync(dir), []);
});
