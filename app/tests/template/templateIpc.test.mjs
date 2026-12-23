// template.* IPC: info() says available: false until item 9 S13 bundles the zip (no templateInfo.json, no
// zip), and never throws; create() refuses a bad request, a missing template, and a folder that is not empty with one
// sentence, writes the built files, runs installLib, and starts git as far as git allows (committed, initOnly, missing,
// or off).  electron/ipc/template.ts is loaded as it is through ./templateHooks.mjs with a stub 'electron' module;
// installLib and git are fakes, so no real git runs.  The template folder is KINETIC_TEMPLATE_DIR (a temp folder).
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './templateHooks.mjs';
import { writeZip } from '../helpers/zip.mjs';
import { RC, templateFiles } from './fixture.mjs';

const APP_DIR = fileURLToPath(new URL('../../', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-template-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const tplDir = path.join(root, 'template');
fs.mkdirSync(tplDir);
globalThis.__templateAppDir = path.join(root, 'app');
process.env.KINETIC_TEMPLATE_DIR = tplDir;

const T = await import('../../electron/ipc/template.ts');
const M = await import('../../src/pages/code/newProjectModel.ts');
const { TEMPLATE_MISSING, TEAM_NUMBER_PROBLEM } = { ...T, ...(await import('../../electron/lib/templateCreate.ts')) };

const zipBytes = writeZip(Object.entries(templateFiles()).map(([name, data]) => ({ name, data: Buffer.from(data) })));
const putZip = () => fs.writeFileSync(path.join(tplDir, T.TEMPLATE_ZIP), zipBytes);
const putInfo = (info) => fs.writeFileSync(path.join(tplDir, T.TEMPLATE_INFO_FILE), JSON.stringify(info));
const clearTemplate = () => {
  for (const f of fs.readdirSync(tplDir)) fs.rmSync(path.join(tplDir, f));
};

let parentN = 0;
const freshParent = () => {
  const p = path.join(root, `parent${parentN++}`);
  fs.mkdirSync(p);
  return p;
};
const req = (over = {}) => ({
  parentDir: freshParent(),
  folderName: 'Robot 2027',
  teamNumber: '12345',
  teamName: 'Gear Grinders',
  robotName: 'Sprocket',
  gitInit: true,
  ...over,
});

/** Fake installLib and git: records the calls; identity and hasGit are switchable. */
function fakes({ hasGit = true, name = 'Student', email = 'student@example.com', libOk = true } = {}) {
  const calls = [];
  return {
    calls,
    deps: {
      hasGit: () => hasGit,
      installLib: async (dir) => {
        calls.push(['installLib', dir]);
        return libOk
          ? { ok: true, code: 0, stdout: 'Copied 3 files to the library folder', stderr: '' }
          : { ok: false, code: -1, stdout: '', stderr: 'The Kinetic robot library was not found.' };
      },
      git: async (dir, args) => {
        calls.push(['git', ...args]);
        if (args[0] === 'config') return { ok: true, code: 0, stdout: args[1] === 'user.name' ? name : email, stderr: '' };
        return { ok: true, code: 0, stdout: '', stderr: '' };
      },
    },
  };
}

test('info() without a templateInfo.json or a zip: available false, never a throw', async () => {
  clearTemplate();
  assert.deepEqual(await T.templateInfo(), { available: false });
  assert.deepEqual(await T.templateHandlers['template.info'](), { available: false });
  // templateInfo.json alone is not enough: the zip must be there.
  putInfo({ name: 'Kinetic FTC Template', version: '0.1.0' });
  assert.equal((await T.templateInfo()).available, false);
});

test('info() with the zip: available, with templateInfo.json fields; a hash that differs is not available', async () => {
  clearTemplate();
  putZip();
  assert.deepEqual(await T.templateInfo(), { available: true });
  const sha256 = crypto.createHash('sha256').update(zipBytes).digest('hex');
  putInfo({ name: 'Kinetic FTC Template', version: '0.1.0', commit: 'abc1234', kineticVersion: '1.8.3', sha256, extra: 1 });
  assert.deepEqual(await T.templateInfo(), { available: true, name: 'Kinetic FTC Template', version: '0.1.0', commit: 'abc1234', kineticVersion: '1.8.3', sha256 });
  putInfo({ version: '0.1.0', sha256: '0'.repeat(64) });
  assert.equal((await T.templateInfo()).available, false);
  // A templateInfo.json that is not JSON is ignored.
  fs.writeFileSync(path.join(tplDir, T.TEMPLATE_INFO_FILE), '{ nope');
  assert.deepEqual(await T.templateInfo(), { available: true });
});

test('create() refuses a bad request with one sentence per problem, and never throws', async () => {
  clearTemplate();
  putZip();
  for (const bad of [null, 'x', 3, {}, { ...req(), parentDir: 'relative/path' }, { ...req(), teamName: 5 }]) {
    const r = await T.createFromTemplate(bad, fakes().deps);
    assert.equal(r.ok, false);
    assert.equal(r.error, T.BAD_REQUEST);
  }
  const r = await T.createFromTemplate(req({ teamNumber: '123456', robotName: '' }), fakes().deps);
  assert.equal(r.ok, false);
  assert.equal(r.error, `${TEAM_NUMBER_PROBLEM} Enter your robot name.`);
  const gone = await T.createFromTemplate(req({ parentDir: path.join(root, 'no-such-folder') }), fakes().deps);
  assert.equal(gone.error, T.PARENT_MISSING);
});

test('create() with no bundled template: ok false with one sentence', async () => {
  clearTemplate();
  const f = fakes();
  const r = await T.createFromTemplate(req(), f.deps);
  assert.equal(r.ok, false);
  assert.equal(r.error, TEMPLATE_MISSING);
  assert.deepEqual(f.calls, []);
  assert.equal(fs.existsSync(r.projectDir), false, 'nothing written');
});

test('create() refuses a target folder that is not empty, or a file of that name', async () => {
  clearTemplate();
  putZip();
  const r0 = req();
  fs.mkdirSync(path.join(r0.parentDir, r0.folderName));
  fs.writeFileSync(path.join(r0.parentDir, r0.folderName, 'keep.txt'), 'mine');
  const r = await T.createFromTemplate(r0, fakes().deps);
  assert.equal(r.error, T.TARGET_NOT_EMPTY);
  assert.deepEqual(fs.readdirSync(path.join(r0.parentDir, r0.folderName)), ['keep.txt']);
  const r1 = req();
  fs.writeFileSync(path.join(r1.parentDir, r1.folderName), 'a file');
  assert.equal((await T.createFromTemplate(r1, fakes().deps)).error, T.TARGET_IS_FILE);
});

test('create() writes the project, installs the library, and makes the first commit', async () => {
  clearTemplate();
  putZip();
  putInfo({ version: '0.2.0' });
  const f = fakes();
  const r0 = req();
  const r = await T.createFromTemplate(r0, f.deps);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.projectDir, path.join(r0.parentDir, 'Robot 2027'));
  assert.equal(r.git, 'committed');
  assert.match(fs.readFileSync(path.join(r.projectDir, ...RC.split('/')), 'utf8'), /NUMBER = "12345";/);
  assert.equal(fs.readdirSync(r.projectDir).sort().join(','), 'FtcRobotController,README.md,TeamCode,build.gradle,docs,gradlew,settings.gradle');
  assert.deepEqual(f.calls[0], ['installLib', r.projectDir]);
  assert.deepEqual(
    f.calls.slice(1).map((c) => c.slice(1).join(' ')),
    ['init', 'config user.name', 'config user.email', 'add -A', 'commit -q -m Start from the Kinetic FTC template 0.2.0'],
  );
  assert.ok(r.log.includes('Copied 3 files to the library folder'));
  assert.ok(r.log.includes('Made the first commit: "Start from the Kinetic FTC template 0.2.0".'));
  assert.ok(r.log.some((l) => /^Wrote \d+ files to /.test(l)));
  // An empty existing folder is fine.
  const r1 = req();
  fs.mkdirSync(path.join(r1.parentDir, r1.folderName));
  assert.equal((await T.createFromTemplate(r1, fakes().deps)).ok, true);
});

test('create() git states: initOnly without an identity, missing without git, off when not asked', async () => {
  clearTemplate();
  putZip();
  const noId = fakes({ email: '' });
  const a = await T.createFromTemplate(req(), noId.deps);
  assert.equal(a.ok, true);
  assert.equal(a.git, 'initOnly');
  assert.ok(!noId.calls.some((c) => c[1] === 'commit'));
  assert.ok(a.log.some((l) => l.startsWith('Git does not know your name and email yet')));
  // The version falls back to kinetic.template.json's when templateInfo.json is missing.
  const ok = fakes();
  await T.createFromTemplate(req(), ok.deps);
  assert.ok(ok.calls.some((c) => c.join(' ') === 'git commit -q -m Start from the Kinetic FTC template 0.1.0'));
  const noGit = fakes({ hasGit: false });
  const b = await T.createFromTemplate(req(), noGit.deps);
  assert.equal(b.git, 'missing');
  assert.ok(!noGit.calls.some((c) => c[0] === 'git'));
  const off = fakes();
  const c = await T.createFromTemplate(req({ gitInit: false }), off.deps);
  assert.equal(c.git, 'off');
  assert.ok(!off.calls.some((x) => x[0] === 'git'));
});

test('create() reports an installLib failure in one sentence', async () => {
  clearTemplate();
  putZip();
  const r0 = req();
  const r = await T.createFromTemplate(r0, fakes({ libOk: false }).deps);
  assert.equal(r.ok, false);
  assert.equal(r.error, 'The Kinetic robot library was not found.');
  // The written files are taken away again, so the same folder name works on the next try.
  assert.equal(fs.existsSync(r.projectDir), false);
  assert.ok(r.log.includes('Removed the new project files, so you can try again.'));
  assert.equal((await T.createFromTemplate(r0, fakes().deps)).ok, true);
  // An empty folder the student chose stays, emptied again.
  const r1 = req();
  fs.mkdirSync(path.join(r1.parentDir, r1.folderName));
  const e = await T.createFromTemplate(r1, fakes({ libOk: false }).deps);
  assert.equal(e.ok, false);
  assert.deepEqual(fs.readdirSync(e.projectDir), []);
  // A helper that throws still ends as ok false, never a rejected promise.
  const deps = { ...fakes().deps, installLib: async () => { throw new Error('Disk unplugged.'); } };
  const t = await T.createFromTemplate(req(), deps);
  assert.equal(t.ok, false);
  assert.equal(t.error, 'Disk unplugged.');
  assert.equal(fs.existsSync(t.projectDir), false);
});

test("the drive (FB-L7): info() lists the bundled template's choices, and create() writes a kit or refuses a bad value", async () => {
  clearTemplate();
  const real = fs.readFileSync(path.join(APP_DIR, 'resources', 'template', T.TEMPLATE_ZIP));
  fs.writeFileSync(path.join(tplDir, T.TEMPLATE_ZIP), real);
  const info = await T.templateInfo();
  assert.equal(info.available, true);
  assert.equal(info.newProject.drivetrain, 'mecanum');
  assert.deepEqual(info.newProject.chassisPresets.map((p) => p.name), ['gobilda-starter', 'rev-starter']);
  assert.equal(info.newProject.driveMotor.value, 'gobilda-5203-312');
  assert.equal(info.newProject.localizer.value, 'pinpoint');
  // The synthetic template has no kinetic.project.json: no drive questions.
  clearTemplate();
  putZip();
  assert.equal('newProject' in (await T.templateInfo()), false);

  clearTemplate();
  fs.writeFileSync(path.join(tplDir, T.TEMPLATE_ZIP), real);
  const r = await T.createFromTemplate(req({ chassisPreset: 'gobilda-starter', gitInit: false }), fakes().deps);
  assert.equal(r.ok, true, r.error);
  const project = JSON.parse(fs.readFileSync(path.join(r.projectDir, 'TeamCode', 'src', 'main', 'assets', 'kinetic', 'kinetic.project.json'), 'utf8'));
  assert.equal(project.robot.drivetrain, 'tank');
  assert.ok(r.log.includes('Started from the kit goBILDA FTC Starter Kit.'));
  for (const bad of [{ driveMotor: 5 }, { drivetrain: ['tank'] }, { chassisPreset: {} }, { localizer: 5 }]) {
    assert.equal((await T.createFromTemplate(req(bad), fakes().deps)).error, T.BAD_REQUEST, JSON.stringify(bad));
  }
  const f = fakes();
  const refused = await T.createFromTemplate(req({ driveMotor: 'acme-9000' }), f.deps);
  assert.equal(refused.ok, false);
  assert.equal(refused.error, "This template's Setup.DRIVE_MOTOR does not offer acme-9000.");
  assert.equal(fs.existsSync(refused.projectDir), false, 'nothing written');
  assert.deepEqual(f.calls, []);
});

test('the dialog to the files: Localizer.TYPE is the kit\'s, stays when the motor or drivetrain changes, and is never the renderer\'s own word', async () => {
  clearTemplate();
  fs.writeFileSync(path.join(tplDir, T.TEMPLATE_ZIP), fs.readFileSync(path.join(APP_DIR, 'resources', 'template', T.TEMPLATE_ZIP)));
  const choices = (await T.templateInfo()).newProject;
  const blank = M.defaults({ number: '12345', name: 'Gear Grinders' }, '', choices);
  /** Creates the project a form asks for, and reads two values back from its RobotConstants.java. */
  const made = async (form) => {
    const r = await T.createFromTemplate({ ...M.buildRequest(form), parentDir: freshParent(), gitInit: false }, fakes().deps);
    assert.equal(r.ok, true, r.error);
    const src = fs.readFileSync(path.join(r.projectDir, ...RC.split('/')), 'utf8');
    return [/String TYPE = "(\w+)";/.exec(src)[1], /String DRIVE_MOTOR = "([\w-]+)";/.exec(src)[1]];
  };
  assert.deepEqual(await made(blank), ['pinpoint', 'gobilda-5203-312'], 'no kit: as the template ships it');
  for (const { name } of choices.chassisPresets) {
    const kit = M.pickKit(blank, choices, name);
    assert.equal((await made(kit))[0], 'driveEncoders', name);
    const motor = M.editDrive(kit, { driveMotor: 'gobilda-5203-435' }, choices);
    assert.equal(motor.chassisPreset, '', 'the changed motor clears the kit');
    assert.deepEqual(await made(motor), ['driveEncoders', 'gobilda-5203-435'], `${name} with another motor`);
    assert.equal((await made(M.editDrive(kit, { drivetrain: 'mecanum' }, choices)))[0], 'driveEncoders', `${name} with another drivetrain`);
  }
  // The request wins over the kit, and a value the map does not list is refused before anything is written.
  assert.equal((await made({ ...M.pickKit(blank, choices, 'gobilda-starter'), localizer: 'otos' }))[0], 'otos');
  const refused = await T.createFromTemplate(req({ localizer: 'octoquad' }), fakes().deps);
  assert.equal(refused.error, "This template's Localizer.TYPE does not offer octoquad.");
  assert.equal(fs.existsSync(refused.projectDir), false, 'nothing written');
});

test('the handlers are the two template channels', () => {
  assert.deepEqual(Object.keys(T.templateHandlers).sort(), ['template.create', 'template.info']);
});
