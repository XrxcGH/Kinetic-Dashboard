// Save infrastructure of the source writers (electron/ipc/source.ts and git.ts; MECHANISM-TOOLS-SPEC §4.2.5 rule 7,
// item 7 plan S5): source.writeTargets (dry run equals write, backup, baseHash re-check, project-folder limits),
// source.writeTunables' new backup and re-check (old calls unchanged), source.createFile (exclusive create), and
// git.status on a temporary repository.  The IPC modules import Electron, so they are bundled with esbuild into an OS
// temp folder with a stand-in for 'electron' (app.getPath points at a temp folder).  Every file the tests write is a
// copy of the synthetic fixtures in tests/fixtures/java inside that temp folder: never a real team repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { autoFileHash } from '../shared/protocol.ts';
import { applyTargetEdits } from '../electron/lib/javaPatterns.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(APP, 'tests', 'fixtures', 'java');
const JAVA_REL = 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode';

let tmp;
let M;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-source-write-'));
  const userData = path.join(tmp, 'userData');
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const bundle = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { writeTargets, writeTunables, createFile, backupFile, staleMessage, SOURCE_BACKUP_SUFFIX } from ${src('electron/ipc/source.ts')};`,
        `export { gitStatus } from ${src('electron/ipc/git.ts')};`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: bundle,
    logLevel: 'silent',
    plugins: [
      {
        // Electron stand-in: app.getPath('userData') is a temp folder; every other export is an empty object.
        name: 'electron-stub',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'electron-stub' }));
          b.onLoad({ filter: /.*/, namespace: 'electron-stub' }, () => ({
            contents: `const app = { getPath: () => ${JSON.stringify(userData)}, isPackaged: false, getVersion: () => '0.0.0' };
module.exports = new Proxy({ app }, { get: (t, k) => (k in t ? t[k] : k === '__esModule' ? false : { getAllWindows: () => [] }) });`,
            loader: 'js',
          }));
        },
      },
    ],
  });
  M = createRequire(import.meta.url)(bundle);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** A fresh synthetic FTC project in the temp folder holding copies of the fixtures. */
function project(name) {
  const dir = path.join(tmp, name);
  const java = path.join(dir, ...JAVA_REL.split('/'));
  fs.mkdirSync(java, { recursive: true });
  for (const f of fs.readdirSync(FIX)) fs.copyFileSync(path.join(FIX, f), path.join(java, f));
  return { dir, java, rel: (f) => `${JAVA_REL}/${f}`, abs: (f) => path.join(java, f) };
}

const EDITS = (p) => [
  { id: 'inPerTick', file: p.rel('MecanumDrive.java'), classChain: ['MecanumDrive', 'Params'], member: 'inPerTick', shape: { kind: 'instanceField' }, value: 0.0021 },
  { id: 'lateral', file: p.rel('MecanumDrive.java'), classChain: ['MecanumDrive', 'Params'], member: 'lateralInPerTick', shape: { kind: 'instanceField' }, value: 0.0019, replaceableDefaults: ['inPerTick'] },
  { id: 'leftFront', file: p.rel('MecanumDrive.java'), classChain: ['MecanumDrive'], member: 'leftFront', shape: { kind: 'setDirection' }, value: 'REVERSE' },
  { id: 'perp', file: p.abs('Localizers.java'), classChain: ['Localizers', 'TwoDeadWheel', 'Params'], member: 'perpXTicks', shape: { kind: 'instanceField' }, value: -12.5 },
  { id: 'maxWheelVel', file: p.rel('MecanumDrive.java'), classChain: ['MecanumDrive', 'Params'], member: 'maxWheelVel', shape: { kind: 'instanceField' }, value: 55 },
];

const strip = (r) => {
  const { backup, backupInfo, ...rest } = r;
  return rest;
};

test('writeTargets: the dry run is the preview of the write, and the write backs each file up first', async () => {
  const p = project('dryrun');
  const before = { rr: fs.readFileSync(p.abs('MecanumDrive.java')), loc: fs.readFileSync(p.abs('Localizers.java')) };
  const preview = await M.writeTargets(p.dir, EDITS(p), true);
  assert.deepEqual(preview.map((r) => r.id), ['inPerTick', 'lateral', 'leftFront', 'perp', 'maxWheelVel']);
  assert.deepEqual(preview.map((r) => r.status), ['ok', 'ok', 'ok', 'ok', 'manual']);
  assert.equal(preview[0].file, p.abs('MecanumDrive.java'));
  assert.equal(preview[0].baseHash, autoFileHash(new Uint8Array(before.rr)));
  assert.equal(preview[3].baseHash, autoFileHash(new Uint8Array(before.loc)));
  assert.ok(preview.every((r) => !r.backup));
  assert.deepEqual(fs.readFileSync(p.abs('MecanumDrive.java')), before.rr, 'a dry run writes nothing');
  assert.equal(fs.existsSync(p.abs('MecanumDrive.java') + M.SOURCE_BACKUP_SUFFIX), false);

  const baseHashes = Object.fromEntries(preview.map((r) => [r.file, r.baseHash]));
  const written = await M.writeTargets(p.dir, EDITS(p), false, { baseHashes });
  assert.deepEqual(written.map(strip), preview, 'the write reports exactly what the preview showed');
  // the files hold what the pure writer computes
  const expected = applyTargetEdits(before.rr.toString('utf8'), 'x', EDITS(p).filter((e) => e.file.endsWith('MecanumDrive.java'))).text;
  assert.equal(fs.readFileSync(p.abs('MecanumDrive.java'), 'utf8'), expected);
  // backups beside the files hold the old bytes
  assert.equal(written[0].backup, p.abs('MecanumDrive.java') + '.kinetic-bak');
  assert.deepEqual(written[0].backupInfo && { file: written[0].backupInfo.file, inAppData: written[0].backupInfo.inAppData }, { file: p.abs('MecanumDrive.java'), inAppData: false });
  assert.deepEqual(fs.readFileSync(written[0].backup), before.rr);
  assert.deepEqual(fs.readFileSync(written[3].backup), before.loc);
  assert.equal(written[4].backup, undefined, 'a manual target has no backup of its own');
  // no temporary files left behind
  assert.deepEqual(fs.readdirSync(p.java).filter((f) => f.endsWith('.tmp')), []);

  // a second write changes nothing and makes no new backup
  fs.rmSync(written[0].backup);
  const again = await M.writeTargets(p.dir, EDITS(p), false);
  assert.deepEqual(again.map((r) => r.status), ['unchanged', 'unchanged', 'unchanged', 'unchanged', 'manual']);
  assert.equal(fs.existsSync(written[0].backup), false);
});

test('writeTargets: a file changed since the preview is stale and is not written (keys: absolute or request path)', async () => {
  const p = project('stale');
  const edits = EDITS(p);
  const preview = await M.writeTargets(p.dir, edits, true);
  const rr = p.abs('MecanumDrive.java');
  fs.appendFileSync(rr, '// a teammate saved this file\n');
  const changed = fs.readFileSync(rr);
  const baseHashes = { [edits[0].file]: preview[0].baseHash, [preview[3].file]: preview[3].baseHash };
  const res = await M.writeTargets(p.dir, edits, false, { baseHashes });
  for (const i of [0, 1, 2, 4]) {
    assert.equal(res[i].status, 'stale');
    assert.equal(res[i].ok, false);
    assert.equal(res[i].stale, true);
    assert.equal(res[i].error, M.staleMessage(rr));
  }
  assert.match(res[0].error, /^MecanumDrive\.java changed since the preview, so nothing was written to it\. Preview the changes again\.$/);
  assert.deepEqual(fs.readFileSync(rr), changed, 'the stale file is untouched');
  assert.equal(fs.existsSync(rr + '.kinetic-bak'), false);
  // the other file matched its hash and was written
  assert.equal(res[3].status, 'ok');
  assert.ok(fs.readFileSync(p.abs('Localizers.java'), 'utf8').includes('perpXTicks = -12.5;'));
});

test('writeTargets: a file that cannot be saved is reported per target, and the other files are still written', async () => {
  const p = project('unsaved');
  const rr = p.abs('MecanumDrive.java');
  const orig = fs.readFileSync(rr);
  // block both backup places for MecanumDrive.java: a folder where the copy beside it goes, a file where app data's goes
  fs.mkdirSync(rr + '.kinetic-bak');
  const appBackups = path.join(tmp, 'userData', 'source-backups');
  fs.rmSync(appBackups, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(appBackups), { recursive: true });
  fs.writeFileSync(appBackups, 'not a folder');
  try {
    const preview = await M.writeTargets(p.dir, EDITS(p), true);
    const res = await M.writeTargets(p.dir, EDITS(p), false);
    assert.deepEqual(res.map((r) => r.status), ['manual', 'manual', 'manual', 'ok', 'manual']);
    for (const i of [0, 1, 2]) {
      assert.equal(res[i].ok, false);
      assert.match(res[i].error, /^MecanumDrive\.java could not be saved, so nothing was written to it: /);
      assert.equal(res[i].manualText, preview[i].after, 'the text to type is what the preview showed');
      assert.equal(res[i].after, res[i].before);
      assert.equal(res[i].backup, undefined);
    }
    assert.equal(res[4].error, preview[4].error, 'a target that was already manual keeps its own message');
    assert.deepEqual(fs.readFileSync(rr), orig, 'the file that could not be backed up is untouched');
    assert.ok(fs.readFileSync(p.abs('Localizers.java'), 'utf8').includes('perpXTicks = -12.5;'), 'the other file is written');
  } finally {
    fs.rmSync(appBackups, { force: true });
  }
});

test('writeTargets: project-folder limits, missing files, and Kotlin files', async () => {
  const p = project('limits');
  fs.writeFileSync(path.join(p.java, 'Drive.kt'), 'object Drive { var k = 1.0 }\n');
  fs.writeFileSync(path.join(p.java, 'Drive.gradle'), 'ext { k = 1.0 }\n');
  const base = { classChain: ['A'], member: 'x', shape: { kind: 'staticField' }, value: 1 };
  const res = await M.writeTargets(p.dir, [
    { ...base, file: '../outside/A.java' },
    { ...base, file: p.rel('Nope.java') },
    { ...base, file: p.rel('Drive.kt'), classChain: ['Drive'], member: 'k', value: 2 },
    { ...base, file: p.rel('Drive.gradle') },
    { ...base, file: '../outside/A.kt' },
    { ...base, file: p.rel('Nope.kt') },
  ], false);
  assert.equal(res[0].status, 'missing');
  assert.match(res[0].error, /outside the project folder/);
  assert.equal(res[1].status, 'missing');
  assert.match(res[1].error, /No file TeamCode[\\/]src[\\/]main[\\/]java[\\/].*Nope\.java in the project/);
  // a Kotlin target is written like a Java one (INTEROP-SPEC §6.8; DRIVE-TUNING-SPEC §5.6), with its backup
  assert.equal(res[2].status, 'ok');
  assert.equal(res[2].ok, true);
  assert.equal(fs.readFileSync(path.join(p.java, 'Drive.kt'), 'utf8'), 'object Drive { var k = 2.0 }\n');
  assert.equal(fs.readFileSync(res[2].backup, 'utf8'), 'object Drive { var k = 1.0 }\n');
  // a file that is neither .java nor .kt is still refused, and nothing is written to it
  assert.equal(res[3].status, 'manual');
  assert.equal(res[3].error, 'Kinetic writes only .java and .kt files, so edit Drive.gradle by hand');
  assert.equal(fs.readFileSync(path.join(p.java, 'Drive.gradle'), 'utf8'), 'ext { k = 1.0 }\n');
  // a .kt file has the same project-folder limits and missing-file message as a .java file
  assert.equal(res[4].status, 'missing');
  assert.match(res[4].error, /outside the project folder/);
  assert.equal(res[5].status, 'missing');
  assert.match(res[5].error, /No file TeamCode[\\/]src[\\/]main[\\/]java[\\/].*Nope\.kt in the project/);
  await assert.rejects(() => M.writeTargets('relative/dir', [], true), /must be an absolute path/);
  await assert.rejects(() => M.writeTargets(p.dir, [{ ...base, file: p.rel('A.java'), value: Infinity }], true), /finite number/);
  await assert.rejects(() => M.writeTargets(p.dir, [], true, { baseHashes: [] }), /baseHashes/);
});

test('writeTargets: Pedro 2.x builder calls in Java and Kotlin are read (value and line) and never written', async () => {
  const p = project('builders');
  const java = ['public class Constants {', '    public static PinpointConstants localizerConstants = new PinpointConstants()', '            .forwardPodY(-5)', '            .forwardEncoderDirection(GoBildaPinpointDriver.EncoderDirection.FORWARD);', '}', ''].join('\n');
  const kotlin = ['object Constants {', '    @JvmField val followerConstants = FollowerConstants()', '        .mass(10.65)', '}', ''].join('\n');
  fs.writeFileSync(p.abs('Constants.java'), java);
  fs.writeFileSync(path.join(p.java, 'Pedro.kt'), kotlin);
  const edits = [
    { id: 'pod', file: p.rel('Constants.java'), classChain: ['Constants'], member: 'forwardPodY', shape: { kind: 'builderCall', builder: 'PinpointConstants' }, value: -4.5 },
    { id: 'dir', file: p.rel('Constants.java'), classChain: ['Constants'], member: 'forwardEncoderDirection', shape: { kind: 'builderCall', builder: 'PinpointConstants', enumType: 'GoBildaPinpointDriver.EncoderDirection' }, value: 'REVERSED' },
    { id: 'mass', file: p.rel('Pedro.kt'), classChain: ['Constants'], member: 'mass', shape: { kind: 'builderCall', builder: 'FollowerConstants' }, value: 11 },
  ];
  const preview = await M.writeTargets(p.dir, edits, true);
  const written = await M.writeTargets(p.dir, edits, false);
  for (const res of [preview, written]) {
    assert.deepEqual(res.map((r) => r.status), ['manual', 'manual', 'manual']);
    assert.deepEqual(res.map((r) => r.current), ['-5', 'GoBildaPinpointDriver.EncoderDirection.FORWARD', '10.65']);
    assert.deepEqual(res.map((r) => r.line), [3, 4, 3]);
    assert.equal(res[1].manualText, '.forwardEncoderDirection(GoBildaPinpointDriver.EncoderDirection.REVERSED);');
    assert.equal(res[2].manualText, '.mass(11.0)');
    assert.ok(res.every((r) => !r.backup), 'a manual target makes no backup');
  }
  assert.equal(fs.readFileSync(p.abs('Constants.java'), 'utf8'), java, 'the Java file is untouched');
  assert.equal(fs.readFileSync(path.join(p.java, 'Pedro.kt'), 'utf8'), kotlin, 'the Kotlin file is untouched');
  assert.equal(fs.existsSync(p.abs('Constants.java') + M.SOURCE_BACKUP_SUFFIX), false);
});

test('writeTunables: old calls unchanged; a real write backs up first; opts.baseHashes re-checks', async () => {
  const p = project('tunables');
  const file = p.abs('DriveConstants.java');
  const orig = fs.readFileSync(file);
  const change = [{ className: 'org.firstinspires.ftc.teamcode.DriveConstants', field: 'kA', type: 'double', value: 0.004 }];
  const preview = await M.writeTunables(p.dir, change, true);
  assert.equal(preview.length, 1);
  assert.equal(preview[0].ok, true);
  assert.equal(preview[0].before, '\tpublic static double kA = 0;');
  assert.equal(preview[0].after, '\tpublic static double kA = 0.004;');
  assert.equal(preview[0].baseHash, autoFileHash(new Uint8Array(orig)));
  assert.equal(preview[0].backup, undefined);
  assert.deepEqual(fs.readFileSync(file), orig);
  // stale: changed since the preview
  fs.writeFileSync(file, orig.toString('utf8').replace('MAX_RPM = 312', 'MAX_RPM = 435'));
  const stale = await M.writeTunables(p.dir, change, false, { baseHashes: { [file]: preview[0].baseHash } });
  assert.equal(stale[0].ok, false);
  assert.equal(stale[0].stale, true);
  assert.equal(stale[0].error, M.staleMessage(file));
  assert.ok(fs.readFileSync(file, 'utf8').includes('kA = 0;'));
  // the old three-argument call: written, with a backup of the bytes before
  const beforeWrite = fs.readFileSync(file);
  const done = await M.writeTunables(p.dir, change, false);
  assert.equal(done[0].ok, true);
  assert.equal(done[0].backup, file + '.kinetic-bak');
  assert.deepEqual(fs.readFileSync(done[0].backup), beforeWrite);
  assert.ok(fs.readFileSync(file, 'utf8').includes('\tpublic static double kA = 0.004;'));
  // an unknown class: the message names both places a class can be (.java, and .kt in src/main/java or src/main/kotlin)
  const bad = await M.writeTunables(p.dir, [{ ...change[0], className: 'org.firstinspires.ftc.teamcode.Nope' }], true);
  assert.equal(
    bad[0].error,
    `No .java or .kt file for org.firstinspires.ftc.teamcode.Nope under ${path.join(p.dir, 'TeamCode', 'src', 'main', 'java')} or ${path.join(p.dir, 'TeamCode', 'src', 'main', 'kotlin')}`,
  );
});

test('backupFile: falls back to the app data folder when the copy beside the file cannot be written', async () => {
  const p = project('backup');
  const file = p.abs('Localizers.java');
  const bytes = new Uint8Array(fs.readFileSync(file));
  // a folder where the backup file would go makes the copy beside the file fail on every system
  fs.mkdirSync(file + '.kinetic-bak');
  const appData = path.join(tmp, 'appdata-backup');
  const info = await M.backupFile(file, bytes, () => appData, Date.UTC(2026, 11, 2, 15, 4, 5));
  assert.equal(info.inAppData, true);
  assert.equal(info.file, file);
  assert.equal(path.dirname(info.backup), path.join(appData, 'source-backups'));
  assert.match(path.basename(info.backup), /^2026-12-02T15-04-05-000Z-[0-9a-f]{8}-Localizers\.java\.kinetic-bak$/);
  assert.deepEqual(new Uint8Array(fs.readFileSync(info.backup)), bytes);
  // neither place writable: the first error is thrown (and a writer then writes nothing)
  const blocked = path.join(tmp, 'blocked-file');
  fs.writeFileSync(blocked, 'x');
  await assert.rejects(() => M.backupFile(file, bytes, () => path.join(blocked, 'sub')));
});

test('createFile: exclusive create (folders made), an existing file is never replaced', async () => {
  const dir = path.join(tmp, 'create');
  const file = path.join(dir, 'a', 'b', 'LiftMechanism.java');
  const text = 'package x;\r\n\r\npublic class LiftMechanism {}\r\n';
  const first = await M.createFile(file, text);
  assert.deepEqual(first, { file, created: true, hash: autoFileHash(text) });
  assert.equal(fs.readFileSync(file, 'utf8'), text);
  const second = await M.createFile(file, 'something else');
  assert.deepEqual(second, { file, created: false, hash: autoFileHash(text) });
  assert.equal(fs.readFileSync(file, 'utf8'), text, 'the existing file is untouched');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['LiftMechanism.java'], 'no temporary file left behind');
  await assert.rejects(() => M.createFile('relative.java', 'x'), /must be an absolute path/);
  await assert.rejects(() => M.createFile(path.join(dir, 'big.txt'), 'x'.repeat(4 * 1024 * 1024 + 1)), /larger than/);
});

const hasGit = spawnSync('git', ['--version'], { windowsHide: true }).status === 0;

test('git.status on a temporary repository', { skip: hasGit ? false : 'git is not installed on this computer' }, async () => {
  const repo = path.join(tmp, 'repo');
  const outside = path.join(tmp, 'not-a-repo');
  fs.mkdirSync(path.join(repo, 'TeamCode'), { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  const g = (...args) => {
    const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
  };
  g('init', '-q');
  g('config', 'user.email', 'test@example.com');
  g('config', 'user.name', 'Kinetic test');
  g('config', 'core.autocrlf', 'false');
  fs.writeFileSync(path.join(repo, 'TeamCode', 'A.java'), 'class A {}\n');
  fs.writeFileSync(path.join(repo, 'TeamCode', 'B.java'), 'class B {}\n');
  g('add', '.');
  g('commit', '-q', '-m', 'start');

  assert.deepEqual(await M.gitStatus(repo), { repo: true, tracked: true, dirty: false, files: [] });
  assert.deepEqual(await M.gitStatus(repo, 'TeamCode/A.java'), { repo: true, tracked: true, dirty: false, files: [] });
  fs.appendFileSync(path.join(repo, 'TeamCode', 'A.java'), '// edited\n');
  fs.writeFileSync(path.join(repo, 'TeamCode', 'New.java'), 'class New {}\n');
  assert.deepEqual(await M.gitStatus(repo), { repo: true, tracked: true, dirty: true, files: ['TeamCode/A.java', 'TeamCode/New.java'] });
  assert.deepEqual(await M.gitStatus(repo, path.join(repo, 'TeamCode', 'A.java')), { repo: true, tracked: true, dirty: true, files: ['TeamCode/A.java'] });
  assert.deepEqual(await M.gitStatus(repo, 'TeamCode/B.java'), { repo: true, tracked: true, dirty: false, files: [] });
  assert.deepEqual(await M.gitStatus(repo, 'TeamCode/New.java'), { repo: true, tracked: false, dirty: true, files: ['TeamCode/New.java'] });
  // from a subfolder: paths stay relative to the repository root
  assert.deepEqual(await M.gitStatus(path.join(repo, 'TeamCode'), 'A.java'), { repo: true, tracked: true, dirty: true, files: ['TeamCode/A.java'] });
  // a file name with pattern characters is matched literally (A[1].java is not the pattern for A1.java)
  fs.writeFileSync(path.join(repo, 'TeamCode', 'A[1].java'), 'class A1 {}\n');
  g('add', '--', ':(literal)TeamCode/A[1].java');
  g('commit', '-q', '-m', 'bracket');
  fs.writeFileSync(path.join(repo, 'TeamCode', 'A1.java'), 'class A1 {}\n');
  assert.deepEqual(await M.gitStatus(repo, 'TeamCode/A[1].java'), { repo: true, tracked: true, dirty: false, files: [] });
  assert.deepEqual(await M.gitStatus(outside), { repo: false, tracked: false, dirty: false, files: [] });
  await assert.rejects(() => M.gitStatus('relative'), /must be an absolute path/);
});

test('Write to code keeps the bytes of a file that is not UTF-8 (line ends and other files too)', async () => {
  const p = project('latin1');
  const file = p.abs('Cfg.java');
  const src = '// Ma\xf1ana: \xe9l\xe9vation du bras \x80\r\npackage org.firstinspires.ftc.teamcode;\r\npublic class Cfg {\r\n  public static double kP = 0.5; // b\xe2ti\r\n  public static String name = "a";\r\n}\r\n';
  fs.writeFileSync(file, src, 'latin1');
  const change = (field, type, value) => [{ className: 'org.firstinspires.ftc.teamcode.Cfg', field, type, value }];
  const [e] = await M.writeTunables(p.dir, change('kP', 'double', 0.7), false);
  assert.equal(e.ok, true, e.error);
  assert.equal(fs.readFileSync(file, 'latin1'), src.replace('0.5', '0.7'));

  const t = { id: 'kP', file: p.rel('Cfg.java'), classChain: ['Cfg'], member: 'kP', shape: { kind: 'staticField' }, value: 0.9 };
  const [w] = await M.writeTargets(p.dir, [t], false);
  assert.equal(w.status, 'ok', w.error);
  assert.equal(fs.readFileSync(file, 'latin1'), src.replace('0.5', '0.9'));
  fs.rmSync(`${file}.kinetic-bak`);

  for (const dryRun of [true, false]) {
    const [r] = await M.writeTunables(p.dir, change('name', 'string', 'é²'), dryRun);
    assert.equal(r.ok, false);
    assert.match(r.error, /^Cfg\.java is not saved as UTF-8, so Kinetic cannot add “.” to it safely\. /);
    const [q] = await M.writeTargets(p.dir, [{ ...t, value: 1.1, comment: 'R² 0.99' }], dryRun);
    assert.equal(q.status, 'manual');
    assert.match(q.error, /not saved as UTF-8, so Kinetic cannot add “²”/);
  }
  assert.equal(fs.readFileSync(file, 'latin1'), src.replace('0.5', '0.9'), 'a refused change leaves the file alone');
  assert.equal(fs.existsSync(`${file}.kinetic-bak`), false);
});
