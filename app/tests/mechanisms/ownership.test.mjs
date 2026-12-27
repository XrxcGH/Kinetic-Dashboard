// Ownership rules of the Mechanisms Save step (src/mechanisms/ownership.ts; MECHANISM-TOOLS-SPEC §4.2.5 rules 1 to 10;
// item 7a plan A4b): the pure decisions, the value edits run through the shared writer engine (javaPatterns) on a class
// the generator wrote, and the real desktop channels (source.createFile, source.writeTargets with its backup and re-check,
// git.status) bundled with esbuild into an OS temp folder with a stand-in for 'electron', as tests/sourceWrite.test.mjs
// does.  Every file written is a generated class inside that temp folder: never a real team repository.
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
import { applyTargetEdits } from '../../electron/lib/javaPatterns.ts';
import { DEFAULT_FOLDER } from '../../src/mechanisms/codegen.ts';
import { constantValues } from '../../src/mechanisms/java/ownedValues.ts';
import {
  addedLines, appliedGains, baseHashesOf, bindingProblem, classOfFile, classifyExpression, createOutcome, defaultHoming,
  fileMissing, folderOrDefault, folderProblem, gainTarget, gitWarning, leaveUnsavedMessage, leaveUnsavedNeedsConfirm,
  ownedValues, planCreate, previewRows, projectPath, readBackDecision, relativeToProject, removalNotice, replaceableOf,
  unsavedApplied, valueEdits, withBinding, withHoming, withReplaceable, writeOutcome,
} from '../../src/mechanisms/ownership.ts';
import { validLift } from './helpers.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATE = '2026-12-05';
const FILE = `${DEFAULT_FOLDER}LiftMechanism.java`;

/** The lift's generated class (the first save) and the output the Save step records for it. */
function firstSave(m = validLift()) {
  const plan = planCreate('Lift', m, null, DATE);
  assert.ok(plan.ok, plan.ok ? '' : plan.errors.join('; '));
  return { plan, output: { path: 'B', file: plan.file, lastWritten: plan.values } };
}

/** Runs value edits through the writer engine on a text, as source.writeTargets does per file. */
const run = (text, edits) => applyTargetEdits(text, FILE, edits);

// ------------------------------------------------------------------------------------------------ paths and homing

test('paths: inside the project only, Windows case ignored, the default folder, and a package folder', () => {
  assert.equal(relativeToProject('C:\\Team\\Robot', 'c:\\team\\robot\\TeamCode\\src\\main\\java\\x'), 'TeamCode/src/main/java/x');
  assert.equal(relativeToProject('/home/t/robot', '/home/t/robot/TeamCode'), 'TeamCode');
  assert.equal(relativeToProject('/home/t/robot', '/home/t/robot2/TeamCode'), null);
  assert.equal(relativeToProject('/home/t/robot', '/home/t'), null);
  assert.equal(projectPath('C:\\Team\\Robot', 'TeamCode/src/A.java'), 'C:\\Team\\Robot\\TeamCode\\src\\A.java');
  assert.equal(projectPath('/home/t/robot/', 'TeamCode/src/A.java'), '/home/t/robot/TeamCode/src/A.java');
  assert.equal(folderOrDefault(null), DEFAULT_FOLDER);
  assert.equal(folderOrDefault('TeamCode/src/main/java/org/team/'), 'TeamCode/src/main/java/org/team/');
  assert.equal(folderProblem(DEFAULT_FOLDER), null);
  assert.match(folderProblem(null), /inside your project folder/);
  assert.match(folderProblem('TeamCode/src/main/assets'), /under TeamCode\/src\/main\/java/);
  assert.equal(classOfFile(FILE), 'LiftMechanism');
});

test('homing: a limit switch by default with one, stall homing otherwise, never zero-here by default', () => {
  const lift = validLift();
  assert.equal(defaultHoming(lift), 'limitSwitch');
  assert.equal(defaultHoming({ ...lift, limitSwitch: null }), 'stall');
  assert.equal(defaultHoming({ type: 'flywheel', limitSwitch: null }), null);
  assert.equal(withHoming({ ...lift, homing: null, limitSwitch: null }).homing, 'stall');
  assert.equal(withHoming({ ...lift, homing: 'zeroHere' }).homing, 'zeroHere', 'a choice is kept');
  // the plan writes the homing shown even when none was stored yet
  const plan = planCreate('Lift', { ...validLift(), homing: null }, null, DATE);
  assert.ok(plan.ok);
  assert.match(plan.text, /LIMIT_PRESSED/);
});

// ------------------------------------------------------------------------------------------------ rules 1, 2, 8

test('rule 1: Kinetic owns only the constants block values; hardware names and homing contract constants are never edited', () => {
  const { output } = firstSave();
  const owned = ownedValues(validLift());
  for (const k of ['KP', 'KG', 'KS', 'KV', 'MIN_IN', 'MAX_IN', 'TICKS_PER_IN', 'MAX_POWER']) assert.ok(k in owned, k);
  for (const k of ['MOTOR', 'FOLLOWER', 'LIMIT_SWITCH', 'HOME_VOLTS', 'HOME_TIMEOUT_S', 'LIMIT_PRESSED']) assert.ok(!(k in owned), k);
  const edits = valueEdits(validLift(), output);
  assert.deepEqual(edits.map((e) => e.member).sort(), Object.keys(owned).sort());
  for (const e of edits) {
    assert.deepEqual(e.classChain, ['LiftMechanism']);
    assert.equal(e.file, FILE);
    assert.deepEqual(e.shape, { kind: 'staticField' });
    assert.equal(e.ownership, 'keepYours', 'default: keep yours');
    assert.equal(e.lastWritten, output.lastWritten[e.id]);
  }
  assert.deepEqual(valueEdits(validLift(), { path: 'B', file: null, lastWritten: {} }), [], 'no file: nothing to edit');
});

test('rule 2 and rule 8: a new class in the default folder with a dated header; an existing file is refused, never replaced', () => {
  const { plan } = firstSave();
  assert.equal(plan.file, FILE);
  assert.equal(plan.packageName, 'org.firstinspires.ftc.teamcode.mechanisms');
  assert.match(plan.text, /^package org\.firstinspires\.ftc\.teamcode\.mechanisms;/);
  assert.match(plan.text, /Generated by Kinetic Mechanism Setup on 2026-12-05/);
  assert.deepEqual(plan.values, constantValues(withHoming(validLift())));
  assert.equal(addedLines(plan.text).length, plan.text.split('\n').length - 1);
  assert.deepEqual(createOutcome({ file: 'x', created: true, hash: 'h' }, FILE), { ok: true });
  const refused = createOutcome({ file: 'x', created: false, hash: 'h' }, FILE);
  assert.equal(refused.ok, false);
  assert.match(refused.message, /LiftMechanism\.java already exists.*never replaces/);
  // a setup that is not complete cannot be generated
  const bad = planCreate('Lift', { ...validLift(), calibration: null }, null, DATE);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => /Calibrate/.test(e)));
  assert.equal(planCreate('Lift', validLift(), 'TeamCode/src/main/res', DATE).ok, false, 'a folder without a package');
});

// ------------------------------------------------------------------------------------------------ rule 3

test('rule 3: unchanged, write, and "you changed this in code" (default keep yours, or use Kinetic\'s)', () => {
  const { plan, output } = firstSave();
  const mine = plan.text.replace('KP = 0.9', 'KP = 1.4'); // the student tuned KP by hand
  const tuned = { ...validLift(), gains: { ...validLift().gains, kP: 1.1, kD: 0.05 } };
  const edits = valueEdits(tuned, output);
  const r = run(mine, edits);
  const rows = previewRows(edits, r.results);
  const kp = rows.find((x) => x.constant === 'KP');
  assert.equal(kp.status, 'yoursChanged');
  assert.equal(kp.offer, 'ownership');
  assert.match(kp.message, /You changed this in code \(Kinetic wrote 0\.9; the code has 1\.4\)/);
  assert.match(r.text, /KP = 1\.4/, 'kept');
  assert.equal(rows.find((x) => x.constant === 'KD').status, 'ok');
  assert.match(r.text, /KD = 0\.05/);
  // the kept value keeps the old record, so the next save asks again
  const w = writeOutcome(edits, r.results, output.lastWritten);
  assert.equal(w.lastWritten.KP, 0.9);
  assert.equal(w.lastWritten.KD, 0.05);
  assert.deepEqual(w.kept, ['KP']);
  // use Kinetic's
  const r2 = run(mine, valueEdits(tuned, output, { KP: 'useKinetic' }));
  assert.match(r2.text, /KP = 1\.1/);
  // the student typed Kinetic's new value: nothing to ask; never written before: Kinetic writes
  const same = plan.text.replace('KP = 0.9', 'KP = 1.1');
  assert.equal(previewRows(edits, run(same, edits).results).find((x) => x.constant === 'KP').status, 'unchanged');
  const fresh = valueEdits(tuned, { ...output, lastWritten: {} });
  assert.equal(previewRows(fresh, run(mine, fresh).results).find((x) => x.constant === 'KP').status, 'ok');
});

// ------------------------------------------------------------------------------------------------ rules 4, 5

test('rule 4: an expression is a manual edit until the student lets Kinetic replace it (a replaceable default); a reference is never written', () => {
  assert.equal(classifyExpression('112.4'), 'literal');
  assert.equal(classifyExpression('-3e-2'), 'literal');
  assert.equal(classifyExpression('2.0d'), 'literal');
  assert.equal(classifyExpression('LIFT_TICKS'), 'reference');
  assert.equal(classifyExpression('Constants.LIFT_TICKS'), 'reference');
  assert.equal(classifyExpression('537.7 / (Math.PI * 1.5)'), 'expression');
  assert.equal(classifyExpression('537.7/(Math.PI*1.5)', ['537.7 / (Math.PI * 1.5)']), 'replaceable');

  const { plan, output } = firstSave();
  const expr = '537.7 / (Math.PI * 1.5)';
  const mine = plan.text.replace('TICKS_PER_IN = 112.4', `TICKS_PER_IN = ${expr}`).replace('MAX_IN = 27.2', 'MAX_IN = TOP_IN');
  const m = { ...validLift(), ticksPerUnit: 114 };
  let edits = valueEdits(m, output);
  let rows = previewRows(edits, run(mine, edits).results);
  const tpu = rows.find((x) => x.constant === 'TICKS_PER_IN');
  assert.equal(tpu.status, 'manual');
  assert.equal(tpu.offer, 'replace');
  assert.ok(tpu.manualText, 'the exact text to type');
  // the student lets Kinetic replace that expression
  const out2 = withReplaceable(output, 'TICKS_PER_IN', expr);
  assert.deepEqual(replaceableOf(out2), { TICKS_PER_IN: [expr] });
  edits = valueEdits(m, out2);
  assert.deepEqual(edits.find((e) => e.id === 'TICKS_PER_IN').replaceableDefaults, [expr]);
  const r = run(mine, edits);
  rows = previewRows(edits, r.results);
  assert.equal(rows.find((x) => x.constant === 'TICKS_PER_IN').status, 'ok');
  assert.match(r.text, /TICKS_PER_IN = 114/);
  // a value that references another constant is never written, even when it differs
  const max = rows.find((x) => x.constant === 'MAX_IN');
  assert.equal(max.status, 'reference');
  assert.equal(max.offer, 'none', 'no offer to replace a reference');
  assert.match(r.text, /MAX_IN = TOP_IN/);
});

test('rule 5: a renamed field is reported with a rebind offer, never recreated; binding writes the student\'s field', () => {
  const { plan, output } = firstSave();
  const mine = plan.text.replace(/\bKP\b/g, 'kP');
  const m = { ...validLift(), gains: { ...validLift().gains, kP: 1.2 } };
  let edits = valueEdits(m, output);
  let r = run(mine, edits);
  const kp = previewRows(edits, r.results).find((x) => x.constant === 'KP');
  assert.equal(kp.status, 'missing');
  assert.equal(kp.offer, 'rebind');
  assert.match(kp.message, /Bind it to another field/);
  assert.equal(r.text.match(/\bKP\b/g), null, 'never recreated');
  assert.equal(bindingProblem(''), 'Type the field name your class uses.');
  assert.match(bindingProblem('class'), /not a Java field name/);
  assert.equal(bindingProblem('kP'), null);
  const bound = withBinding(output, 'KP', 'kP');
  edits = valueEdits(m, bound);
  assert.equal(edits.find((e) => e.id === 'KP').member, 'kP');
  r = run(mine, edits);
  assert.equal(previewRows(edits, r.results).find((x) => x.constant === 'KP').status, 'ok');
  assert.match(r.text, /kP = 1\.2/);
  assert.equal(withBinding(bound, 'KP', null).bindings, undefined, 'unbinding removes the key');
  // a whole file that is gone: rule 2 may create it again
  assert.equal(fileMissing([{ status: 'missing', baseHash: '' }, { status: 'missing', baseHash: '' }]), true);
  assert.equal(fileMissing([{ status: 'missing', baseHash: 'abc' }]), false);
});

// ------------------------------------------------------------------------------------------------ rules 6, 7

test('rule 6: removing lists the file and the lines; it never deletes code', () => {
  const { output } = firstSave();
  const n = removalNotice('Lift', { ...validLift(), output });
  assert.deepEqual(n.files, [FILE]);
  assert.match(n.text, /does not delete code/);
  assert.match(n.text, /new LiftMechanism\(\), lift\.init\(hardwareMap\), and lift\.update\(\)/);
  assert.deepEqual(removalNotice('Lift', { ...validLift(), output: null }).files, []);
});

test('rule 7: the dirty-file warning, base hashes for the re-check, a stale file writes nothing, and backups are listed', () => {
  assert.equal(gitWarning(null, FILE), null);
  assert.equal(gitWarning({ repo: false, tracked: false, dirty: false, files: [] }, FILE), null);
  assert.equal(gitWarning({ repo: true, tracked: true, dirty: false, files: [] }, FILE), null);
  assert.match(gitWarning({ repo: true, tracked: true, dirty: true, files: [FILE] }, FILE), /LiftMechanism\.java has changes that are not committed.*kinetic-bak/);
  assert.deepEqual(baseHashesOf([{ file: '/p/A.java', baseHash: 'h1' }, { file: '/p/A.java', baseHash: 'h1' }, { file: '/p/B.java', baseHash: '' }]), { '/p/A.java': 'h1' });
  const edits = [{ id: 'KP', member: 'KP', value: 1 }, { id: 'KD', member: 'KD', value: 2 }];
  const stale = writeOutcome(edits, [{ id: 'KP', status: 'stale' }, { id: 'KD', status: 'stale' }], { KP: 0.5 });
  assert.equal(stale.stale, true);
  assert.deepEqual(stale.lastWritten, { KP: 0.5 }, 'nothing recorded for a stale file');
  const done = writeOutcome(edits, [{ id: 'KP', status: 'ok', backup: '/p/A.java.kinetic-bak' }, { id: 'KD', status: 'manual' }], {});
  assert.deepEqual(done.backups, ['/p/A.java.kinetic-bak']);
  assert.deepEqual(done.written, ['KP']);
  assert.deepEqual(done.needsYou, ['KD']);
  assert.deepEqual(done.lastWritten, { KP: 1 });
});

// ------------------------------------------------------------------------------------------------ rules 9, 10

test('rule 9: read-back before writing an applied value: same, changed (show both and ask), or not read', () => {
  assert.equal(readBackDecision(0.9, 0.9), 'same');
  assert.equal(readBackDecision(0.9, 0.9 + 1e-12), 'same');
  assert.equal(readBackDecision(0.9, 1.2), 'changed');
  assert.equal(readBackDecision(0.9, null), 'unread');
  assert.equal(readBackDecision(0.9, 'x'), 'unread');
  assert.deepEqual(gainTarget('Lift', 'kP'), { id: 'kP', path: 'Lift/kP', kind: 'topic', applies: 'immediate' });
  assert.deepEqual(appliedGains({ kD: 0.1, kP: 1 }), ['kP', 'kD'], 'in the library order');
});

test('rule 10: "not saved" values ask before leaving the page, naming them with the Oxford comma', () => {
  const entries = [
    { name: 'Lift', session: { applied: { kP: 1, kD: 0.1, kG: 0.6 } } },
    { name: 'Arm', session: { applied: {} } },
    { name: 'Turret', session: { applied: { kS: 0.2 } } },
  ];
  const u = unsavedApplied(entries);
  assert.deepEqual(u, [{ name: 'Lift', gains: ['kP', 'kD', 'kG'] }, { name: 'Turret', gains: ['kS'] }]);
  assert.equal(leaveUnsavedNeedsConfirm('mechanisms', 'dashboard', u.length), true);
  assert.equal(leaveUnsavedNeedsConfirm('mechanisms', 'mechanisms', u.length), false);
  assert.equal(leaveUnsavedNeedsConfirm('dashboard', 'code', u.length), false);
  assert.equal(leaveUnsavedNeedsConfirm('mechanisms', 'dashboard', 0), false);
  assert.match(leaveUnsavedMessage(u), /^kP, kD, and kG of Lift and kS of Turret were applied on the robot but not saved\./);
  assert.match(leaveUnsavedMessage([{ name: 'Lift', gains: ['kP'] }]), /^kP of Lift was applied/);
});

test('the Save step uses the guarded channels and the project writer, and reuses no Tunables modal', () => {
  const read = (f) => fs.readFileSync(path.join(APP, 'src', 'pages', 'mechanisms', f), 'utf8');
  const src = read('SaveStep.tsx');
  const cards = ['saveParts.tsx', 'leaveGuard.ts', 'useHubGuard.ts', 'HubGuardCard.tsx', 'UpdatePreview.tsx', 'PathCCard.tsx', 'AfterSave.tsx', 'SaveCards.tsx'].map(read).join('\n');
  assert.match(src, /native\.source\.createFile\(/);
  assert.match(src, /native\.source\.writeTargets\([^)]*true\)/, 'a preview first');
  assert.match(src, /baseHashes: baseHashesOf\(/, 'the re-check');
  assert.match(src, /native\.git\.status\(/);
  assert.match(src, /testSession\.read\(/, 'read-back');
  assert.match(src, /data-mech-body="save"/);
  assert.match(src, /needs the Kinetic desktop app/);
  assert.match(read('saveParts.tsx'), /navigator\.clipboard\.writeText/);
  assert.doesNotMatch(src + cards, /WriteToCodeModal|native\.(fs\.writeText|autos\.)|JSON\.parse/);
  const io = fs.readFileSync(path.join(APP, 'src', 'autobuilder', 'files', 'saveFiles.ts'), 'utf8');
  const save = io.slice(io.indexOf('export async function saveProject'));
  assert.match(save, /writeKeys\(backend, \['project'\]\)/, 'only the project file, through the one writer');
  assert.match(save, /markAllRobotSame\(\)/);
  assert.match(save, /refreshRobot\(\{ quiet: true \}\)/);
  const page = fs.readFileSync(path.join(APP, 'src', 'pages', 'MechanismsPage.tsx'), 'utf8');
  assert.doesNotMatch(page, /saveOne\(|'path:'/, 'no save through a key no file has');
  assert.match(page, /installUnsavedLeaveGuard\(/);
});

// ------------------------------------------------------------------------------------------------ the real channels

let tmp;
let M;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-mech-save-'));
  const userData = path.join(tmp, 'userData');
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const bundle = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { writeTargets, createFile } from ${src('electron/ipc/source.ts')};`,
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

test('first save: exclusive create, then a second create of the same file is refused and the file is untouched', async () => {
  const dir = path.join(tmp, 'create');
  const { plan } = firstSave();
  const abs = projectPath(dir, plan.file);
  const r1 = await M.createFile(abs, plan.text);
  assert.equal(createOutcome(r1, plan.file).ok, true);
  assert.equal(fs.readFileSync(abs, 'utf8'), plan.text);
  const r2 = await M.createFile(abs, '// something else\n');
  const o = createOutcome(r2, plan.file);
  assert.equal(o.ok, false);
  assert.match(o.message, /never replaces/);
  assert.equal(fs.readFileSync(abs, 'utf8'), plan.text, 'never replaced');
});

test('later save: preview, then a real write with a backup; a file changed since the preview writes nothing', async () => {
  const dir = path.join(tmp, 'update');
  const { plan, output } = firstSave();
  const abs = projectPath(dir, plan.file);
  await M.createFile(abs, plan.text);
  const m = { ...validLift(), gains: { ...validLift().gains, kP: 1.3 } };
  const edits = valueEdits(m, output);
  const preview = await M.writeTargets(dir, edits, true);
  const rows = previewRows(edits, preview);
  assert.deepEqual(rows.filter((r) => r.status === 'ok').map((r) => r.constant), ['KP']);
  assert.equal(fs.readFileSync(abs, 'utf8'), plan.text, 'the preview writes nothing');
  const results = await M.writeTargets(dir, edits, false, { baseHashes: baseHashesOf(preview) });
  const w = writeOutcome(edits, results, output.lastWritten);
  assert.deepEqual(w.written, ['KP']);
  assert.equal(w.lastWritten.KP, 1.3);
  assert.equal(w.backups.length, 1);
  assert.equal(fs.readFileSync(w.backups[0], 'utf8'), plan.text, 'the backup holds the file before the change');
  const now = fs.readFileSync(abs, 'utf8');
  assert.match(now, /KP = 1\.3/);
  assert.equal(now.replace('KP = 1.3', 'KP = 0.9'), plan.text, 'only the value changed');

  // the student edits the file after the preview: the write re-checks and writes nothing
  const m2 = { ...m, gains: { ...m.gains, kD: 0.07 } };
  const edits2 = valueEdits(m2, { ...output, lastWritten: w.lastWritten });
  const preview2 = await M.writeTargets(dir, edits2, true);
  fs.writeFileSync(abs, now.replace('// Hardware', '// Hardware (edited)'));
  const results2 = await M.writeTargets(dir, edits2, false, { baseHashes: baseHashesOf(preview2) });
  const w2 = writeOutcome(edits2, results2, w.lastWritten);
  assert.equal(w2.stale, true);
  assert.deepEqual(w2.lastWritten, w.lastWritten);
  assert.doesNotMatch(fs.readFileSync(abs, 'utf8'), /KD = 0\.07/);
});

const hasGit = spawnSync('git', ['--version'], { windowsHide: true }).status === 0;

test('dirty-file warning from git.status before a value edit', { skip: hasGit ? false : 'git is not installed on this computer' }, async () => {
  const dir = path.join(tmp, 'repo');
  const { plan } = firstSave();
  const abs = projectPath(dir, plan.file);
  await M.createFile(abs, plan.text);
  const git = (...args) => {
    const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
  };
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init');
  assert.equal(gitWarning(await M.gitStatus(dir, plan.file), plan.file), null, 'clean: no warning');
  fs.writeFileSync(abs, plan.text.replace('KP = 0.9', 'KP = 1.0'));
  assert.match(gitWarning(await M.gitStatus(dir, plan.file), plan.file), /not committed/);
});
