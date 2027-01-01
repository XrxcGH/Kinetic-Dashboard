// EXPERIMENT harness for a GitHub Mac runner (ci.yml on branch check/mac-swap).  Prints "RESULT <case>: <outcome>".
//   node scripts/mac-swap-experiment.mjs <old .dmg> <folder with the new -mac.zip> <output folder>
//
// It installs the old app, then lets mac-swap.mjs replace it in three ways:
//   app-child  spawned by the running Kinetic window process, which `open` started (how a product would do it)
//   open-node  Kinetic's own binary in Node mode, started by `open`
//   shell      the Node of the runner, a child of the runner's shell (comparison only; may hold more permissions)
// sudo is used only to set up and read conditions, never by the update method.  No protection is switched off and no
// TCC database is written.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_INFO, errorText, inspect, openApp } from './mac-swap.mjs';

const [oldDmg, newDir, outDir] = process.argv.slice(2).map((p) => path.resolve(p));
const here = path.dirname(fileURLToPath(import.meta.url));
const SWAP = path.join(here, 'mac-swap.mjs');
const TARGET = '/Applications/Kinetic.app';
const BUNDLE_ID = 'org.ftc.kinetic';
fs.mkdirSync(outDir, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'swap-'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const result = (name, outcome) => console.log(`RESULT ${name}: ${outcome}`);
/** Runs a command and returns its output and error text together.  Never throws. */
function sh(cmd, args, timeout = 120_000) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 });
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.error) return `${text} [${r.error.message}]`.trim();
  return r.status === 0 ? text : `${text} [exit ${r.status ?? r.signal}]`.trim();
}
const must = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', timeout: 180_000 });
const oneLine = (s) => s.replace(/\s*\n\s*/g, ' / ').slice(0, 900) || '(nothing)';
const plist = (app, key) => sh('plutil', ['-extract', key, 'raw', path.join(app, 'Contents', 'Info.plist')]);
const quarantineOf = (file) => oneLine(sh('xattr', ['-p', 'com.apple.quarantine', file]));
const quarantinedCount = (dir) => sh('xattr', ['-r', dir]).split('\n').filter((l) => l.includes('com.apple.quarantine')).length;
const running = () => oneLine(sh('ps', ['-axo', 'pid=,comm=']).split('\n').filter((l) => /Kinetic\.app\/Contents\/MacOS\//.test(l)).join('\n'));
const shot = (name) => sh('screencapture', ['-x', path.join(outDir, `${name.replace(/[^\w.-]+/g, '_')}.png`)]);
const logStamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
function systemLog(name, since) {
  const predicate = '(subsystem BEGINSWITH "com.apple.TCC" OR subsystem BEGINSWITH "com.apple.syspolicy" OR process == "tccd" OR process == "syspolicyd") AND (eventMessage CONTAINS[c] "kinetic" OR eventMessage CONTAINS "SystemPolicy" OR eventMessage CONTAINS[c] "AppBundle")';
  const all = sh('log', ['show', '--start', since, '--info', '--style', 'compact', '--predicate', predicate]);
  fs.writeFileSync(path.join(outDir, `${name.replace(/[^\w.-]+/g, '_')}.log`), all);
  const lines = all.split('\n').filter((l) => /^\d{4}-/.test(l));
  const telling = lines.filter((l) => /denied|deny|prompt|AUTHREQ_RESULT|AUTHREQ_ATTRIBUTION|AppBundles|rejected|not allowed/i.test(l));
  console.log(`--- log for ${name}: ${lines.length} lines, ${telling.length} telling (full text in the artifact)`);
  for (const l of telling.slice(-12)) console.log(`    ${l.slice(0, 420)}`);
}

async function section(name, fn) {
  console.log(`\n=== ${name}`);
  const since = logStamp();
  try {
    await fn();
  } catch (e) {
    result(name, `the experiment itself failed: ${errorText(e)}`);
  }
  systemLog(name, since);
}

function stopKinetic() {
  sh('pkill', ['-9', '-f', '/Kinetic.app/Contents/']);
}

// ------------------------------------------------------------------------------------------------ install

const mount = path.join(work, 'dmg');
let quarantineOld = false;
const quarantineValue = () => `0083;${Math.floor(Date.now() / 1000).toString(16)};Safari;${crypto.randomUUID()}`;

/** Copies the app out of the disk image, as dragging it to Applications does. */
function install(to = TARGET) {
  stopKinetic();
  const parent = path.dirname(to);
  sh('sudo', ['-n', 'rm', '-rf', to]);
  if (parent === '/Applications') {
    for (const f of fs.readdirSync(parent)) if (f.startsWith('.kinetic-update-')) sh('sudo', ['-n', 'rm', '-rf', path.join(parent, f)]);
  }
  let image = oldDmg;
  if (quarantineOld) {
    image = path.join(work, 'quarantined.dmg');
    fs.copyFileSync(oldDmg, image);
    must('xattr', ['-w', 'com.apple.quarantine', quarantineValue(), image]);
  }
  must('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, image]);
  try {
    must('ditto', [path.join(mount, 'Kinetic.app'), to]);
  } finally {
    sh('hdiutil', ['detach', mount, '-force']);
  }
}

let nextPort = 9400;
/** Starts the installed app as a user does and reports what runs. */
async function startApp(bundle = TARGET, waitMs = 60_000) {
  const port = nextPort++;
  openApp(bundle, [`--inspect=127.0.0.1:${port}`]);
  const info = await inspect(port, APP_INFO, waitMs);
  return { ...info, port };
}

async function startsAs(name, bundle = TARGET) {
  stopKinetic();
  await sleep(1000);
  try {
    const info = await startApp(bundle);
    result(`${name} then starts`, `yes, version ${info.version} from ${info.exe}`);
  } catch (e) {
    result(`${name} then starts`, `NO: ${errorText(e)}`);
    shot(`${name}-does-not-start`);
  }
  stopKinetic();
}

// ------------------------------------------------------------------------------------------------ run as

/** Starts `node <args>` in one of the three ways.  `app` is the running Kinetic for app-child. */
function runAs(method, args, log, app, bundle = TARGET) {
  const exe = path.join(bundle, 'Contents', 'MacOS', 'Kinetic');
  if (method === 'shell') {
    const fd = fs.openSync(log, 'a');
    spawn(process.execPath, args, { detached: true, stdio: ['ignore', fd, fd] }).unref();
    fs.closeSync(fd);
    return;
  }
  if (method === 'open-node') {
    must('open', ['-n', '--env', 'ELECTRON_RUN_AS_NODE=1', '--stdout', log, '--stderr', log, bundle, '--args', ...args]);
    return;
  }
  return inspect(
    app.port,
    `(() => {
      const fs = process.getBuiltinModule('node:fs');
      const fd = fs.openSync(${JSON.stringify(log)}, 'a');
      const child = process.getBuiltinModule('node:child_process').spawn(${JSON.stringify(exe)}, ${JSON.stringify(args)},
        { detached: true, stdio: ['ignore', fd, fd], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
      child.unref();
      fs.closeSync(fd);
      return child.pid;
    })()`,
    10_000,
  );
}

const readEntries = (file) => {
  try {
    return fs
      .readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};

async function waitDone(file, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const done = readEntries(file).find((e) => e.done);
    if (done) return done;
    await sleep(500);
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ probe

/** Run by each method: says who it is, then tries to change a file inside another app, and inside Kinetic. */
const PROBE = `
const fs = require('node:fs');
const path = require('node:path');
process.noAsar = true;
const [out, other, own] = process.argv.slice(2);
const add = (o) => fs.appendFileSync(out, JSON.stringify(o) + '\\n');
add({ pid: process.pid, ppid: process.ppid, exe: process.execPath });
setTimeout(async () => {
  for (const [what, dir] of [['another app', other], ['Kinetic itself', own]]) {
    if (!dir) continue;
    const file = path.join(dir, 'Contents', 'kinetic-swap-probe');
    try {
      fs.writeFileSync(file, 'probe');
      fs.rmSync(file);
      add({ write: what, outcome: 'allowed' });
    } catch (e) {
      add({ write: what, outcome: e.code + ' ' + e.message });
    }
  }
  try {
    const res = await fetch('https://github.com/XrxcGH/Kinetic-Dashboard/releases/download/v1.9.39/latest-mac.yml');
    const file = out + '.download';
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    let q;
    try {
      q = require('node:child_process').execFileSync('xattr', ['-p', 'com.apple.quarantine', file], { stdio: 'pipe' }).toString().trim();
    } catch {
      q = 'none';
    }
    add({ download: 'HTTP ' + res.status, quarantine: q });
  } catch (e) {
    add({ download: String(e.cause || e), quarantine: 'unknown' });
  }
  add({ done: true });
}, 8000);
`;

function otherSignedApp() {
  const apps = fs.readdirSync('/Applications').filter((f) => f.endsWith('.app') && f !== 'Kinetic.app');
  apps.sort((a, b) => Number(b === 'Google Chrome.app') - Number(a === 'Google Chrome.app'));
  for (const f of apps) {
    const p = path.join('/Applications', f);
    const team = /TeamIdentifier=(\w{10})/.exec(sh('codesign', ['-dv', p]));
    try {
      fs.accessSync(path.join(p, 'Contents'), fs.constants.W_OK);
    } catch {
      continue;
    }
    if (team) return p;
  }
  return '';
}

async function probe(method, suffix) {
  const name = `0 probe ${method}${suffix}`;
  install();
  const app = method === 'shell' ? null : await startApp();
  const out = path.join(work, `probe-${method}.jsonl`);
  const script = path.join(work, 'probe.cjs');
  fs.writeFileSync(script, PROBE);
  const other = otherSignedApp();
  await runAs(method, [script, out, other, TARGET], `${out}.log`, app);
  await sleep(3000);
  const who = readEntries(out).find((e) => e.pid);
  if (who) {
    const info = sh('sudo', ['-n', 'launchctl', 'procinfo', String(who.pid)]);
    const lines = info.split('\n').filter((l) => /responsib/i.test(l));
    result(`${name} process`, `pid ${who.pid}, parent ${who.ppid}, ${who.exe}; ${lines.length ? oneLine(lines.join('\n')) : `no responsible line in procinfo: ${oneLine(info.slice(0, 300))}`}`);
  } else result(`${name} process`, `did not start: ${oneLine(sh('tail', ['-n', '5', `${out}.log`]))}`);
  const done = await waitDone(out, 60_000);
  for (const e of readEntries(out)) {
    if (e.write) result(`${name} write into ${e.write}${e.write === 'another app' ? ` (${path.basename(other)})` : ''}`, e.outcome);
    if (e.download) result(`6 ${method} file written by Node after HTTPS${suffix}`, `${e.download}, quarantine: ${e.quarantine}`);
  }
  if (!done) result(name, 'no answer in 60 s (a prompt may be waiting, see the screenshot)');
  if (!other) result(`${name} control`, 'no other signed and writable app in /Applications');
  shot(name);
  stopKinetic();
}

// ------------------------------------------------------------------------------------------------ swap cases

const zipName = fs.readdirSync(newDir).find((f) => f.endsWith('-mac.zip'));
const NEW_ZIP = path.join(newDir, zipName ?? 'missing');
const NEW_VERSION = /-(\d+\.\d+\.\d+)-mac\.zip$/.exec(NEW_ZIP)?.[1];
const OLD_VERSION = /-(\d+\.\d+\.\d+)-mac\.dmg$/.exec(oldDmg)?.[1];
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519'); // throwaway; the private half is never written
const PUB = path.join(work, 'pub.pem');
fs.writeFileSync(PUB, publicKey.export({ type: 'spki', format: 'pem' }));
const signFile = (file, key = privateKey) => {
  const sig = `${file}.${crypto.randomUUID()}.sig`;
  fs.writeFileSync(sig, crypto.sign(null, fs.readFileSync(file), key));
  return sig;
};

/**
 * One swap.  `app` (the running old app) is quit by the swap, which then starts and confirms the new one.  Without
 * `relaunch` the swap only moves files.
 */
async function doSwap(name, method, { zip = NEW_ZIP, sig = signFile(zip), app = null, relaunch = false, extra = [], bundle = TARGET } = {}) {
  const out = path.join(outDir, `${name.replace(/[^\w.-]+/g, '_')}.jsonl`);
  const args = [SWAP, '--target', bundle, '--zip', zip, '--sig', sig, '--pub', PUB, '--bundle-id', BUNDLE_ID, '--version', NEW_VERSION, '--out', out, ...extra];
  if (app) args.push('--quit-pid', String(app.pid));
  if (relaunch) args.push('--inspect-port', String(nextPort++));
  await runAs(method, args, `${out}.log`, app, bundle);
  const done = await waitDone(out, 240_000);
  shot(name);
  const entries = readEntries(out);
  for (const e of entries.filter((x) => x.state === 'ok')) console.log(`    ${e.step}: ${e.ms} ms ${e.value ? JSON.stringify(e.value) : ''}`);
  if (!done) {
    const last = entries.at(-1);
    result(name, `hung or died at "${last?.step ?? 'start'}" (${last?.state ?? 'no output'}); ${oneLine(sh('tail', ['-n', '5', `${out}.log`]))}`);
    sh('pkill', ['-9', '-f', 'mac-swap.mjs --target']);
  } else if (done.ok) result(name, `swapped${relaunch ? `, ${NEW_VERSION} confirmed running` : ''}; backup removed: ${done.backupRemoved}`);
  else result(name, `refused at "${done.failedAt}": ${done.error}; old app put back: ${done.restored}; work folder: ${done.cleanup}`);
  return done;
}

function targetState(name, bundle = TARGET) {
  const verify = oneLine(sh('codesign', ['--verify', '--deep', '--strict', bundle]));
  const left = fs.readdirSync(path.dirname(bundle)).filter((f) => f.startsWith('.kinetic-update-'));
  result(`${name} afterward`, `version ${plist(bundle, 'CFBundleShortVersionString')}, codesign: ${verify === '(nothing)' ? 'valid' : verify}, leftover work folders: ${left.join(', ') || 'none'}`);
}

// ------------------------------------------------------------------------------------------------ the experiment

await section('0 conditions', async () => {
  result('0 system', oneLine(`${sh('sw_vers', [])}\n${sh('uname', ['-m'])}`));
  result('0 csrutil', oneLine(sh('csrutil', ['status'])));
  result('0 spctl', oneLine(sh('spctl', ['--status'])));
  result('0 user', oneLine(sh('id', [])));
  let writable = 'yes';
  try {
    fs.accessSync('/Applications', fs.constants.W_OK);
  } catch (e) {
    writable = `no (${e.code})`;
  }
  result('0 /Applications', `writable: ${writable}; ${oneLine(sh('ls', ['-ldeO', '/Applications']))}`);
  result('0 volumes', oneLine(sh('df', ['/Applications', work])));
  const query = "select service, client, client_type, auth_value from access where service in ('kTCCServiceSystemPolicyAppBundles','kTCCServiceSystemPolicyAllFiles') order by service, client";
  for (const [which, db] of [['system', '/Library/Application Support/com.apple.TCC/TCC.db'], ['user', path.join(os.homedir(), 'Library/Application Support/com.apple.TCC/TCC.db')]]) {
    result(`0 TCC ${which} database (service|client|type|auth, 2 means allowed)`, oneLine(sh('sudo', ['-n', 'sqlite3', '-readonly', db, query])));
  }
  result('0 new zip', `${zipName} (new ${NEW_VERSION}), old ${path.basename(oldDmg)}`);
});

await section('1 install as a person does', async () => {
  quarantineOld = true;
  install();
  result('1 quarantine on the installed app after copying from a quarantined disk image', quarantineOf(TARGET));
  if (quarantinedCount(TARGET) === 0) {
    must('xattr', ['-r', '-w', 'com.apple.quarantine', quarantineValue(), TARGET]);
    result('1 quarantine', 'ditto did not carry it over, so the experiment set it on the app');
  }
  result('1 spctl -a -vv', oneLine(sh('spctl', ['-a', '-vv', TARGET])));
  result('1 LSFileQuarantineEnabled in Info.plist', oneLine(plist(TARGET, 'LSFileQuarantineEnabled')));
  let started;
  try {
    openApp(TARGET, ['--inspect=127.0.0.1:9399']);
    const info = await inspect(9399, APP_INFO, 30_000);
    started = `started, version ${info.version} from ${info.exe}`;
    quarantineOld = true;
  } catch (e) {
    started = `did not start in 30 s (${errorText(e)}); processes: ${running()}`;
    quarantineOld = false;
  }
  result('1 open the quarantined app', started);
  shot('1-open-quarantined');
  stopKinetic();
  sh('killall', ['CoreServicesUIAgent']); // dismisses the Gatekeeper dialog so that it does not cover later screenshots
});

// A person clicks Open Anyway; that cannot be done here, so later cases use the app as curl would have downloaded it.
const suffix = quarantineOld ? ' [quarantined install]' : ' [install without quarantine]';

for (const method of ['app-child', 'open-node', 'shell']) await section(`0 probe ${method}${suffix}`, () => probe(method, suffix));

for (const method of ['app-child', 'open-node', 'shell']) {
  const name = `2 swap ${method}${suffix}`;
  await section(name, async () => {
    install();
    const app = await startApp();
    result(`${name} before`, `version ${app.version} running`);
    const done = await doSwap(name, method, { app, relaunch: true });
    targetState(name);
    if (done?.ok) {
      result(`6 ${method} quarantine after the swap${suffix}`, `${quarantinedCount(TARGET)} files of the new app have com.apple.quarantine; spctl -a -vv: ${oneLine(sh('spctl', ['-a', '-vv', TARGET]))}`);
    }
    await startsAs(name);
  });
}

for (const [label, bundle] of [
  ['app owned by root, /Applications writable', TARGET],
  ['app and its folder owned by root', '/Applications/KineticLocked/Kinetic.app'],
]) {
  for (const method of ['open-node', 'shell']) {
    const name = `3 ${label}, ${method}${suffix}`;
    await section(name, async () => {
      const parent = path.dirname(bundle);
      if (parent !== '/Applications') sh('sudo', ['-n', 'rm', '-rf', parent]);
      if (parent !== '/Applications') must('sudo', ['-n', 'install', '-d', '-o', os.userInfo().username, parent]);
      install(bundle);
      must('sudo', ['-n', 'chown', '-R', 'root:wheel', parent === '/Applications' ? bundle : parent]);
      await doSwap(name, method, { bundle });
      targetState(name, bundle);
      await startsAs(name, bundle);
      sh('sudo', ['-n', 'rm', '-rf', parent === '/Applications' ? bundle : parent]);
    });
  }
}

await section('4 translocation', async () => {
  stopKinetic();
  const downloads = path.join(os.homedir(), 'Downloads');
  const zip = path.join(work, 'old.zip');
  install();
  must('ditto', ['-c', '-k', '--keepParent', TARGET, zip]);
  const app = path.join(downloads, 'Kinetic.app');
  fs.mkdirSync(downloads, { recursive: true });
  sh('rm', ['-rf', app]);
  must('ditto', ['-x', '-k', zip, downloads]);
  must('xattr', ['-r', '-w', 'com.apple.quarantine', quarantineValue(), app]);
  result('4 quarantined copy in Downloads', quarantineOf(app));
  result('4 spctl -a -vv', oneLine(sh('spctl', ['-a', '-vv', app])));
  result('4 security translocate-policy-check', oneLine(sh('security', ['translocate-policy-check', app])));
  try {
    openApp(app, ['--inspect=127.0.0.1:9398']);
    const info = await inspect(9398, APP_INFO, 30_000);
    result('4 open', `started from ${info.exe}; AppTranslocation: ${info.exe.includes('/AppTranslocation/')}`);
  } catch (e) {
    result('4 open', `did not start in 30 s (${errorText(e)}); processes: ${running()}`);
  }
  shot('4-translocation');
  stopKinetic();
  sh('killall', ['CoreServicesUIAgent']);
  // The mount LaunchServices would make, asked for directly, to see what a swap would find there.
  const made = sh('security', ['translocate-create', app]);
  const where = /\/\S*\/AppTranslocation\/[^\n]*?Kinetic\.app/.exec(made)?.[0];
  result('4 security translocate-create (not a LaunchServices launch)', oneLine(made));
  if (where) {
    result('4 translocated mount', oneLine(sh('mount', []).split('\n').filter((l) => l.includes('AppTranslocation')).join('\n')));
    await doSwap('4 swap aimed at the translocated path, shell', 'shell', { bundle: where });
    result('4 original path', oneLine(sh('security', ['translocate-original-path', where])));
  }
});

// A tampered copy of the new app (one byte of app.asar), zipped again and signed correctly: only codesign can tell.
const tampered = path.join(work, 'tampered.zip');
const cut = path.join(work, 'cut.zip');
await section('5 prepare bad files', async () => {
  const dir = path.join(work, 'tampered');
  must('ditto', ['-x', '-k', NEW_ZIP, dir]);
  const file = path.join(dir, 'Kinetic.app', 'Contents', 'Resources', 'app.asar');
  const fd = fs.openSync(file, 'r+');
  const byte = Buffer.alloc(1);
  const at = fs.fstatSync(fd).size - 100;
  fs.readSync(fd, byte, 0, 1, at);
  byte[0] ^= 0xff;
  fs.writeSync(fd, byte, 0, 1, at);
  fs.closeSync(fd);
  must('ditto', ['-c', '-k', '--keepParent', path.join(dir, 'Kinetic.app'), tampered]);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.copyFileSync(NEW_ZIP, cut);
  fs.truncateSync(cut, Math.floor(fs.statSync(NEW_ZIP).size / 2));
});

for (const [label, options] of [
  ['one byte changed inside the new app', () => ({ zip: tampered })],
  ['wrong signature', () => ({ sig: signFile(NEW_ZIP, crypto.generateKeyPairSync('ed25519').privateKey) })],
  ['zip cut short (and signed as it is)', () => ({ zip: cut })],
  ['second rename fails (injected)', () => ({ extra: ['--fail-second-rename'] })],
]) {
  const name = `5 ${label}${suffix}`;
  await section(name, async () => {
    install();
    const app = await startApp();
    // No --quit-pid: a refused update must leave the running app alone.
    await doSwap(name, 'app-child', { ...options(), app: { ...app, pid: 0 } });
    result(`${name} running app`, running() === '(nothing)' ? 'GONE' : 'still running');
    targetState(name);
    await startsAs(name);
  });
}

stopKinetic();
result('end', `finished for old ${OLD_VERSION} and new ${NEW_VERSION}`);
process.exit(0);
