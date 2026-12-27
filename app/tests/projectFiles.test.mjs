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
    stdin: { contents: `export * from ${src('electron/ipc/robot.ts')}; export { differingFiles, installLib, projectInfo, replacedFiles } from ${src('electron/ipc/project.ts')}; export { libDifferences } from ${src('electron/lib/libraryInstall.ts')};`, resolveDir: APP, loader: 'ts' },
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
  process.env.KINETIC_ROBOT_LIB_DIR = path.join(APP, '..', 'robot');
  server = http.createServer((req, res) => {
    if (cut && req.url === '/api/source.zip') {
      res.writeHead(200, { 'Content-Length': zip.length });
      return res.write(zip.subarray(0, 40), () => setTimeout(() => res.destroy(), 50));
    }
    res.end(req.url === '/api/source.zip' ? zip : JSON.stringify(BUILD));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
});
beforeEach(() => {
  dir = path.join(tmp, `t${++n}`);
  fs.mkdirSync(dir);
});
after(() => {
  delete process.env.KINETIC_ROBOT_LIB_DIR;
  server?.close();
  server?.closeAllConnections();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** The robot drops the link in the middle of the code. */
let cut = false;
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

test('a link lost in the middle of the download says so in plain words, and nothing is saved', async () => {
  zip = snapshot();
  cut = true;
  try {
    await assert.rejects(download(), /^Error: The connection to the robot was lost during the download, so nothing was saved\./);
  } finally {
    cut = false;
  }
  assert.deepEqual(fs.readdirSync(dir), []);
});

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

/** A project whose TeamCode folder holds `files`. */
function project(files) {
  fs.mkdirSync(path.join(dir, 'TeamCode'));
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'TeamCode', f), text, 'latin1');
}
const inTeamCode = (f) => fs.readFileSync(path.join(dir, 'TeamCode', f), 'latin1');

test('install: a Kotlin build file gets the Kotlin line, once', async () => {
  project({ 'build.gradle.kts': 'android {\n}\n' });
  const r = await M.installLib(dir);
  assert.equal(r.ok, true, r.stderr);
  assert.match(r.stdout, /Added "apply\(from = "kinetic\.gradle"\)" to TeamCode\/build\.gradle\.kts/);
  const text = inTeamCode('build.gradle.kts');
  assert.match(text, /^android \{\n\}\n\n\/\/ Kinetic: .*\napply\(from = "kinetic\.gradle"\)\n$/);
  assert.equal((await M.projectInfo(dir)).hasKineticGradle, true);
  assert.match((await M.installLib(dir)).stdout, /TeamCode\/build\.gradle\.kts already applies kinetic\.gradle/);
  assert.equal(inTeamCode('build.gradle.kts'), text);
});

test('install: build.gradle keeps its bytes and line ends, also when it is not UTF-8', async () => {
  const old = '// \xe9quipe\r\nandroid {\r\n}';
  project({ 'build.gradle': old });
  const r = await M.installLib(dir);
  assert.equal(r.ok, true, r.stderr);
  const text = inTeamCode('build.gradle');
  assert.ok(text.startsWith(`${old}\r\n\r\n// Kinetic: `), text);
  assert.ok(text.endsWith("\r\napply from: 'kinetic.gradle'\r\n"));
});

test('install: a missing or read-only build file is reported before anything is copied', async () => {
  project({});
  const none = await M.installLib(dir);
  assert.equal(none.ok, false);
  assert.match(none.stderr, /TeamCode has no build\.gradle or build\.gradle\.kts, so nothing was copied\./);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'TeamCode')), []);
  if (process.getuid?.() === 0) return; // root may write anything
  const file = path.join(dir, 'TeamCode', 'build.gradle');
  fs.writeFileSync(file, 'android {}\n');
  fs.chmodSync(file, 0o444);
  try {
    assert.match((await M.installLib(dir)).stderr, /^TeamCode\/build\.gradle is read-only, so nothing was copied\./);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'TeamCode')), ['build.gradle']);
  } finally {
    fs.chmodSync(file, 0o644);
  }
});

const KIN = 'src/main/java/com/kinetic';
/** Every file and folder below the project folder, files with their text. */
const contents = (sub = '') =>
  fs.readdirSync(path.join(dir, sub), { withFileTypes: true }).flatMap((e) => {
    const rel = path.posix.join(sub, e.name);
    return e.isDirectory() ? [[`${rel}/`], ...contents(rel)] : [[rel, fs.readFileSync(path.join(dir, rel), 'latin1')]];
  });
/** A project with a small older library, a library file the team changed, and a file of the team's own beside them. */
function olderProject() {
  project({ 'build.gradle': 'android {}\n' });
  const files = {
    'core/KineticCore.java': 'class KineticCore { public static final String VERSION = "1.0.0"; }',
    'ftc/KineticTelemetry.java': 'old, with a change of the team',
    'TeamHelper.java': 'ours',
  };
  for (const [f, text] of Object.entries(files)) {
    const file = path.join(dir, 'TeamCode', KIN, f);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
}
/** Installs while fs.promises[name] is `stub(real)`. */
async function installWith(name, stub) {
  const real = fs.promises[name];
  fs.promises[name] = stub(real.bind(fs.promises));
  try {
    return await M.installLib(dir);
  } finally {
    fs.promises[name] = real;
  }
}
const libSrc = path.join(APP, '../robot/src/com/kinetic');

test('update: a file that cannot be written is named before anything changes', async () => {
  if (process.getuid?.() === 0) return; // root may write anything
  olderProject();
  const before = contents();
  const file = path.join(dir, 'TeamCode', KIN, 'ftc/KineticTelemetry.java');
  fs.chmodSync(file, 0o444);
  let r;
  try {
    r = await M.installLib(dir);
  } finally {
    fs.chmodSync(file, 0o644);
  }
  assert.equal(r.ok, false);
  assert.match(r.stderr, /^Nothing was changed: KineticTelemetry\.java is read-only\. .*try again\.$/);
  assert.deepEqual(contents(), before);
  // The file is free again: the same step works, and the team's own file stays.
  assert.equal((await M.installLib(dir)).ok, true);
  assert.deepEqual(await M.libDifferences(libSrc, path.join(dir, 'TeamCode', KIN)), []);
  assert.equal(inTeamCode(`${KIN}/TeamHelper.java`), 'ours');
});

test('update: a write that fails in the middle puts everything back', async () => {
  olderProject();
  const before = contents();
  let n = 0;
  const r = await installWith('writeFile', (real) => async (f, ...a) => {
    if (++n !== 40) return real(f, ...a);
    await real(f, 'half');
    throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  });
  assert.equal(r.ok, false);
  assert.match(r.stderr, /ENOSPC.*Everything was put back as it was\. Try again\.$/);
  assert.deepEqual(contents(), before);
});

test("update: when an old file cannot be put back, the backup keeps the team's edit and the message says where", async () => {
  olderProject();
  const telemetry = path.join(dir, 'TeamCode', KIN, 'ftc/KineticTelemetry.java');
  const locked = (f) => Object.assign(new Error('EBUSY'), { code: 'EBUSY', path: f });
  let full = false;
  const r = await installWith('writeFile', (real) => async (f, ...a) => {
    if (String(f).endsWith('KineticCore.java') && !String(f).includes('kinetic-backup')) full = true;
    // The last file is locked, and so is, from then on, the one with the team's edit, which was replaced already.
    if (full && (String(f) === telemetry || (String(f).endsWith('KineticCore.java') && !String(f).includes('kinetic-backup')))) throw locked(f);
    return real(f, ...a);
  });
  assert.equal(r.ok, false);
  const kept = fs.readdirSync(path.join(dir, 'kinetic-backup')).find((f) => f !== '.gitignore');
  assert.equal(fs.readFileSync(path.join(dir, 'kinetic-backup', kept, 'TeamCode', KIN, 'ftc/KineticTelemetry.java'), 'utf8'), 'old, with a change of the team');
  assert.match(r.stderr, /could not be put back, so the project may not build: KineticTelemetry\.java\. /, 'not the one that was never changed');
  assert.ok(r.stderr.includes(`The old files, with any change your team made, are in ${path.join(dir, 'kinetic-backup', kept)}.`), r.stderr);
  // The next try works.
  assert.equal((await M.installLib(dir)).ok, true);
});

test('update: a build file that cannot be saved at the end puts the library back, too', async () => {
  olderProject();
  const before = contents();
  const r = await installWith('rename', () => async () => {
    throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
  });
  assert.match(r.stderr, /^build\.gradle could not be replaced: .*Everything was put back/);
  assert.deepEqual(contents(), before);
});

test('update: the file with the version is written last, and a half copy is found by its files', async () => {
  olderProject();
  const written = [];
  const r = await installWith('writeFile', (real) => async (f, ...a) => {
    if (!String(f).endsWith('.tmp')) written.push(path.basename(String(f)));
    return real(f, ...a);
  });
  assert.equal(r.ok, true, r.stderr);
  assert.equal(written.at(-1), 'KineticCore.java');
  const mine = path.join(dir, 'TeamCode', KIN);
  // Git may have changed the line ends: that is no difference.
  fs.writeFileSync(path.join(mine, 'ApiLog.java'), fs.readFileSync(path.join(mine, 'ApiLog.java'), 'utf8').replace(/\r?\n/g, '\r\n'));
  assert.deepEqual(await M.libDifferences(libSrc, mine), []);
  fs.rmSync(path.join(mine, 'ApiLog.java'));
  fs.writeFileSync(path.join(mine, 'ftc/KineticTelemetry.java'), 'old');
  assert.deepEqual(await M.libDifferences(libSrc, mine), ['ApiLog.java', 'ftc/KineticTelemetry.java']);
});

test('a missing or changed kinetic.gradle counts as a file that differs', async () => {
  olderProject();
  assert.equal((await M.installLib(dir)).ok, true);
  assert.deepEqual(await M.differingFiles(dir), []);
  const gradle = path.join(dir, 'TeamCode/kinetic.gradle');
  fs.writeFileSync(gradle, '// old');
  assert.deepEqual(await M.differingFiles(dir), ['kinetic.gradle']);
  fs.rmSync(gradle);
  assert.deepEqual(await M.differingFiles(dir), ['kinetic.gradle']);
});

test('update: the files it replaces are known before, and a copy of the old ones stays in the project', async () => {
  olderProject();
  const J = `TeamCode/${KIN}`;
  // Only what the project has: a new file replaces nothing, and the team's own file is not touched.
  assert.deepEqual(await M.replacedFiles(dir), [`${J}/core/KineticCore.java`, `${J}/ftc/KineticTelemetry.java`]);
  const first = await M.installLib(dir);
  assert.equal(first.ok, true, first.stderr);
  const backup = path.join(dir, 'kinetic-backup');
  const [name, ...more] = fs.readdirSync(backup).filter((f) => f !== '.gitignore');
  assert.deepEqual(more, []);
  assert.match(name, /^library-\d{4}-\d\d-\d\d-\d{4}$/);
  assert.ok(first.stdout.includes(`Kept a copy of 2 replaced files in ${path.join(backup, name)}`), first.stdout);
  assert.equal(fs.readFileSync(path.join(backup, name, J, 'ftc/KineticTelemetry.java'), 'utf8'), 'old, with a change of the team');
  assert.equal(fs.readFileSync(path.join(backup, '.gitignore'), 'utf8'), '*\n');
  assert.equal(fs.existsSync(path.join(backup, name, J, 'TeamHelper.java')), false);

  // Nothing to replace: no copy.  Other line ends alone are no change.
  const log = path.join(dir, J, 'ApiLog.java');
  fs.writeFileSync(log, fs.readFileSync(log, 'utf8').replace(/\r?\n/g, '\r\n'));
  assert.deepEqual(await M.replacedFiles(dir), []);
  assert.doesNotMatch((await M.installLib(dir)).stdout, /Kept a copy/);
  assert.equal(fs.readdirSync(backup).length, 2);

  // A second update in the same minute gets its own folder, also for the Gradle file.
  fs.writeFileSync(path.join(dir, 'TeamCode/kinetic.gradle'), 'ours');
  assert.deepEqual(await M.replacedFiles(dir), ['TeamCode/kinetic.gradle']);
  assert.match((await M.installLib(dir)).stdout, /Kept a copy of 1 replaced file in /);
  assert.equal(fs.readdirSync(backup).length, 3);
});

test('update: when the copy of the old files cannot be saved, nothing is replaced', async () => {
  olderProject();
  fs.writeFileSync(path.join(dir, 'kinetic-backup'), 'a file is in the way');
  const before = contents();
  const r = await M.installLib(dir);
  assert.equal(r.ok, false);
  assert.deepEqual(contents(), before);
});
