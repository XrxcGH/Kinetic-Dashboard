// Runs the Windows setup silently on real folders and checks that it installs, closes a running Kinetic, and never
// loses files that are not Kinetic's.  For a throwaway Windows computer (the release workflow): it installs and
// uninstalls Kinetic for the current user and for all users, so it needs an administrator.
//   node scripts/setup-safety-test.mjs <new setup.exe> <published setup.exe whose uninstaller removes the whole folder>
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [NEW, OLD] = process.argv.slice(2).map((p) => path.resolve(p));
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-safety-'));
const MINUTE = 60_000;

/** Starts a setup or an uninstaller.  NSIS takes /D last and without quotes, so the arguments go as they are. */
function start(exe, args) {
  console.log(`  ${path.basename(exe)} ${args.join(' ')}`);
  return spawnSync(exe, args, { argv0: `"${exe}"`, windowsVerbatimArguments: true, timeout: 5 * MINUTE });
}
function run(exe, args) {
  const r = start(exe, args);
  assert.equal(r.status, 0, `${path.basename(exe)} ${args.join(' ')} ended with ${r.status ?? r.error}`);
}
const install = (setup, dir, ...more) => run(setup, ['/S', ...more, ...(dir ? [`/D=${dir}`] : [])]);
/** Installs the published version.  Setups up to 1.9.39 crash at random before they install anything; then it tries again. */
function installOld(dir, ...more) {
  for (let n = 1; ; n++) {
    try {
      return install(OLD, dir, ...more);
    } catch (e) {
      if (e.actual !== 0xc0000005 || fs.existsSync(exe(dir)) || n === 6) throw e;
      console.log(`The published setup crashed (try ${n}).`);
    }
  }
}
const running = () => execFileSync('tasklist', ['/FI', 'IMAGENAME eq Kinetic.exe', '/NH'], { encoding: 'utf8' }).includes('Kinetic.exe');
const exe = (dir) => path.join(dir, 'Kinetic.exe');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function until(what, ok) {
  for (const end = Date.now() + 2 * MINUTE; !ok(); await sleep(500)) assert.ok(Date.now() < end, `timed out: ${what}`);
}

/** The silent update that Kinetic starts itself (electron-updater, quitAndInstall(true, true)); the new Kinetic then opens. */
async function update() {
  run(NEW, ['--updated', '/S', '--force-run']);
  await until('the updated Kinetic opens', running);
  await sleep(5000);
}

/** Starts the installed app, then runs a setup over it: it must close the app and install. */
async function installOverRunning(setup, dir) {
  spawn(exe(dir), [], { detached: true, stdio: 'ignore' }).unref();
  await until('Kinetic runs', running);
  await sleep(5000);
  const gone = path.join(dir, 'resources', 'licenses', 'NOTICE');
  fs.rmSync(gone);
  install(setup, dir);
  assert.ok(!running(), 'the setup closed Kinetic');
  assert.ok(fs.existsSync(gone), 'the setup installed');
}

/** The uninstaller copies itself away and returns at once, so this waits for its work. */
async function uninstall(dir, who = '/currentuser') {
  const self = path.join(dir, 'Uninstall Kinetic.exe');
  run(self, [who, '/S']);
  await until(`uninstalled from ${dir}`, () => !fs.existsSync(exe(dir)) && !fs.existsSync(self));
  await sleep(2000);
}

/** The registry entries of Kinetic that Windows lists under installed apps, as text. */
const entries = (root) => spawnSync('reg', ['query', `${root}\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall`, '/s', '/f', 'Kinetic', '/d', '/reg:64'], { encoding: 'utf8' }).stdout;
const isListed = (root) => entries(root).includes('UninstallString');

const PROGRAMS = path.join('Microsoft', 'Windows', 'Start Menu', 'Programs', 'Kinetic.lnk');
const MINE = [path.join(os.homedir(), 'Desktop', 'Kinetic.lnk'), path.join(process.env.APPDATA, PROGRAMS)];
const EVERYONES = [path.join(process.env.PUBLIC, 'Desktop', 'Kinetic.lnk'), path.join(process.env.ProgramData, PROGRAMS)];

async function shortcutsStartKinetic(links, when) {
  for (const link of links) {
    assert.ok(fs.existsSync(link), `${link} is there after ${when}`);
    spawnSync('taskkill', ['/F', '/IM', 'Kinetic.exe']);
    await until('Kinetic is closed', () => !running());
    spawnSync('cmd', ['/d', '/s', '/c', `"start "" "${link}""`], { windowsVerbatimArguments: true });
    await until(`${link} starts Kinetic after ${when}`, running);
    await sleep(5000);
  }
}

/** A program with Kinetic's name that the account SYSTEM runs, like a Kinetic that another person left open. */
async function kineticOfAnotherAccount() {
  const dir = path.join(ROOT, 'other-account');
  fs.mkdirSync(dir);
  fs.copyFileSync(process.execPath, exe(dir));
  const task = ['/tn', 'KineticOfAnotherAccount'];
  execFileSync('schtasks', ['/create', '/f', ...task, '/sc', 'once', '/st', '00:00', '/ru', 'SYSTEM', '/tr', `${exe(dir)} -e setTimeout(Object,1e6)`]);
  execFileSync('schtasks', ['/run', ...task]);
  await until('the Kinetic of another account runs', running);
  execFileSync('schtasks', ['/delete', '/f', ...task]);
}

const FOREIGN = ['notes.txt', path.join('TeamCode', 'src', 'Robot.java')];
function foreignFolder(name) {
  const dir = path.join(ROOT, name);
  for (const f of FOREIGN) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), f);
  }
  return dir;
}
function intact(dir, when) {
  for (const f of FOREIGN) {
    assert.ok(fs.existsSync(path.join(dir, f)), `${f} is gone after ${when}`);
    assert.equal(fs.readFileSync(path.join(dir, f), 'utf8'), f, `${f} changed in ${when}`);
  }
}
const files = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name)));

console.log('A setup file whose path starts with the install folder');
const plain = path.join(ROOT, 'Kinetic');
const beside = `${plain}-1.9.40-setup.exe`;
fs.copyFileSync(NEW, beside);
install(NEW, plain);
await installOverRunning(beside, plain);
await uninstall(plain);
assert.ok(!fs.existsSync(plain), `the uninstaller left: ${fs.existsSync(plain) && files(plain).join(', ')}`);

console.log('An apostrophe in the install folder');
const quoted = path.join(ROOT, "O'Brien", 'Kinetic');
install(NEW, quoted);
await installOverRunning(NEW, quoted);
await uninstall(quoted);

console.log('A new install into a folder with other files');
const busy = foreignFolder('Kinetic Robot 2026');
const inside = path.join(busy, 'Kinetic');
install(NEW, busy);
assert.ok(fs.existsSync(exe(inside)) && !fs.existsSync(exe(busy)), 'Kinetic went into its own folder');
intact(busy, 'the install');
await update();
assert.ok(fs.existsSync(exe(inside)), 'the update stayed in place');
intact(busy, 'the update');
await shortcutsStartKinetic(MINE, 'the update');
await uninstall(inside);
intact(busy, 'the uninstall');

console.log('An update of a published version that is in a folder with other files');
// No space: setups up to 1.9.39 end a /D folder at the first one.
const old = foreignFolder('Kinetic-shared');
installOld(old);
assert.ok(fs.existsSync(exe(old)), 'the published setup installs into the folder itself');
await update();
assert.ok(fs.existsSync(exe(old)), 'the update installed');
intact(old, 'the update');
await shortcutsStartKinetic(MINE, 'the update of a published version');
install(NEW, old);
intact(old, 'a second setup');
await uninstall(old);
intact(old, 'the uninstall');
assert.deepEqual(files(old).sort(), [...FOREIGN].sort(), 'only the other files are left');

console.log('A folder that cannot be written');
const kept = path.join(ROOT, 'Kinetic-kept');
install(NEW, kept);
const before = files(kept).sort();
const locked = path.join(ROOT, 'Kinetic-locked');
fs.mkdirSync(locked);
execFileSync('icacls', [locked, '/deny', '*S-1-1-0:(WD,AD)']);
assert.equal(start(NEW, ['/S', `/D=${locked}`]).status, 2, 'the setup says that it failed');
execFileSync('icacls', [locked, '/remove:d', '*S-1-1-0']);
assert.deepEqual(files(kept).sort(), before, 'the old install is complete');
assert.ok(isListed('HKCU'), 'the old install can be uninstalled');
await shortcutsStartKinetic(MINE, 'a setup that failed');
await uninstall(kept);

console.log('An install for all users over an install for the current user');
const mine = foreignFolder('Kinetic-mine');
const own = path.join(mine, 'Kinetic');
install(NEW, mine);
await kineticOfAnotherAccount();
spawn(exe(own), [], { detached: true, stdio: 'ignore' }).unref();
await sleep(8000);
const everyone = path.join(ROOT, 'Kinetic-everyone');
install(NEW, everyone, '/allusers');
assert.ok(!running(), 'the setup closed the Kinetic of every account');
assert.ok(fs.existsSync(exe(everyone)) && isListed('HKLM'), 'installed for all users');
assert.ok(!fs.existsSync(own), 'the files of the own install are gone');
assert.ok(!isListed('HKCU'), 'the entry of the own install is gone');
for (const link of MINE) assert.ok(!fs.existsSync(link), `${link} is gone`);
intact(mine, 'the install for all users');
await shortcutsStartKinetic(EVERYONES, 'the install for all users');
await update();
assert.ok(fs.existsSync(exe(everyone)), 'the update stayed in place');
await shortcutsStartKinetic(EVERYONES, 'the update for all users');
await uninstall(everyone, '/allusers');
assert.ok(!running(), 'the uninstaller closed Kinetic');
assert.ok(!fs.existsSync(everyone), 'the uninstaller left nothing');

console.log('An update with a published install for all users and an own install');
const shared = foreignFolder('Kinetic-for-all');
installOld(shared, '/allusers');
install(NEW, own, '/currentuser');
assert.ok(isListed('HKLM') && isListed('HKCU'), 'both are installed');
await update();
assert.ok(fs.existsSync(exe(shared)), 'the install for all users is updated');
assert.ok(entries('HKLM').includes(path.basename(NEW).match(/\d+\.\d+\.\d+/)[0]), 'its entry has the new version');
assert.ok(!fs.existsSync(own) && !isListed('HKCU'), 'the own install is gone');
intact(shared, 'the update of both');
intact(mine, 'the update of both');
await shortcutsStartKinetic(EVERYONES, 'the update of both');
await uninstall(shared, '/allusers');
intact(shared, 'the uninstall for all users');
assert.deepEqual(files(shared).sort(), [...FOREIGN].sort(), 'only the other files are left');

fs.rmSync(ROOT, { recursive: true, force: true });
console.log('The setup is safe.');
