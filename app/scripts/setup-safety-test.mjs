// Runs the Windows setup silently on real folders and checks that it installs, closes a running Kinetic, and never
// loses files that are not Kinetic's.  For a throwaway Windows computer (the release workflow): it installs and
// uninstalls Kinetic for the current user.
//   node scripts/setup-safety-test.mjs <new setup.exe> <published setup.exe whose uninstaller removes the whole folder>
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [NEW, OLD] = process.argv.slice(2).map((p) => path.resolve(p));
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-safety-'));
const MINUTE = 60_000;

/** Runs a setup or an uninstaller.  NSIS takes /D last and without quotes, so the arguments go as they are. */
function run(exe, args) {
  console.log(`  ${path.basename(exe)} ${args.join(' ')}`);
  const r = spawnSync(exe, args, { argv0: `"${exe}"`, windowsVerbatimArguments: true, timeout: 5 * MINUTE });
  assert.equal(r.status, 0, `${path.basename(exe)} ${args.join(' ')} ended with ${r.status ?? r.error}`);
}
const install = (setup, dir, ...more) => run(setup, ['/S', ...more, ...(dir ? [`/D=${dir}`] : [])]);
/** Installs the published version.  Setups up to 1.9.39 crash at random before they install anything; then it tries again. */
function installOld(dir) {
  for (let n = 1; ; n++) {
    try {
      return install(OLD, dir);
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
async function uninstall(dir) {
  const self = path.join(dir, 'Uninstall Kinetic.exe');
  run(self, ['/currentuser', '/S']);
  await until(`uninstalled from ${dir}`, () => !fs.existsSync(exe(dir)) && !fs.existsSync(self));
  await sleep(2000);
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
install(NEW, old);
intact(old, 'a second setup');
await uninstall(old);
intact(old, 'the uninstall');
assert.deepEqual(files(old).sort(), [...FOREIGN].sort(), 'only the other files are left');

fs.rmSync(ROOT, { recursive: true, force: true });
console.log('The setup is safe.');
