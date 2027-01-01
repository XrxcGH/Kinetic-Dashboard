// EXPERIMENT, not product code: can a Mac app replace itself without Squirrel.Mac?  Plain Node, no dependencies.
//
//   node mac-swap.mjs --target /Applications/Kinetic.app --zip <file or https URL> --sig <file> --pub <pem>
//     --bundle-id <id> --version <x.y.z> --out <result.jsonl>
//     [--quit-pid <pid>] [--inspect-port <port>] [--fail-second-rename]
//
// It checks an Ed25519 signature over the zip, unpacks next to the target (same volume), checks the code signature,
// bundle id, and version, renames the old app to a backup and the new one into place, starts the new one, confirms
// its version through the Node inspector (a product would not use the inspector), and then removes the backup.
// Every step is timed and appended to --out, so a step that hangs on a system prompt shows as the last line.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const runTool = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180_000 }).trim();

export function errorText(e) {
  return [e.code, e.message, e.stderr && String(e.stderr).trim()].filter(Boolean).join(' | ').replace(/\s+/g, ' ').slice(0, 600);
}

/** Evaluates an expression in a process that listens with --inspect=<port>.  Retries until it answers. */
export async function inspect(port, expression, waitMs = 60_000) {
  const end = Date.now() + waitMs;
  for (;;) {
    try {
      const [target] = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) })).json();
      const ws = new WebSocket(target.webSocketDebuggerUrl);
      try {
        const reply = await new Promise((resolve, reject) => {
          setTimeout(() => reject(new Error('the inspector did not answer')), 10_000).unref();
          ws.onerror = () => reject(new Error('inspector connection failed'));
          ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, includeCommandLineAPI: true } }));
          ws.onmessage = (m) => resolve(JSON.parse(m.data));
        });
        if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description ?? 'evaluation failed');
        return reply.result.result.value;
      } finally {
        ws.close();
      }
    } catch (e) {
      if (Date.now() > end) throw e;
      await sleep(500);
    }
  }
}

export const APP_INFO = `(() => { const { app } = process.getBuiltinModule('node:module').createRequire(process.execPath)('electron'); return { version: app.getVersion(), exe: process.execPath, pid: process.pid }; })()`;

/** Starts an app through LaunchServices, as a double click does. */
export function openApp(bundle, args, run = runTool) {
  delete process.env.ELECTRON_RUN_AS_NODE; // `open` may hand the environment on, and the app must start as an app
  run('open', ['-n', bundle, '--args', ...args]);
}

async function quit(pid) {
  const alive = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  if (!alive()) return 'was not running';
  process.kill(pid, 'SIGTERM');
  for (let i = 0; i < 150; i++) {
    if (!alive()) return 'quit';
    await sleep(200);
  }
  throw new Error(`process ${pid} did not quit`);
}

export async function swap(o, run = runTool) {
  process.noAsar = true; // Electron's fs treats app.asar as a folder, which breaks copying and deleting a bundle
  const record = (entry) => {
    fs.appendFileSync(o.out, `${JSON.stringify(entry)}\n`);
    console.log(JSON.stringify(entry));
  };
  let current = 'start';
  const step = async (name, fn) => {
    current = name;
    record({ step: name, state: 'begin' });
    const t = Date.now();
    const value = await fn();
    record({ step: name, state: 'ok', ms: Date.now() - t, value });
    return value;
  };
  const quarantine = (file) => {
    try {
      return run('xattr', ['-p', 'com.apple.quarantine', file]);
    } catch {
      return 'none';
    }
  };

  let work = null;
  let movedOld = false;
  let movedNew = false;
  const backup = () => path.join(work, 'previous.app');
  const restore = () => {
    if (movedNew) fs.renameSync(o.target, path.join(work, 'failed.app'));
    movedNew = false;
    if (movedOld) fs.renameSync(backup(), o.target);
    movedOld = false;
  };

  try {
    work = await step('make work folder next to the target', () => fs.mkdtempSync(path.join(path.dirname(o.target), '.kinetic-update-')));
    const zip = path.join(work, 'update.zip');
    const fromNet = /^https:/.test(o.zip);
    await step(fromNet ? 'download zip over HTTPS' : 'copy zip from the disk of the runner (stands in for the download)', async () => {
      let source;
      if (fromNet) {
        const res = await fetch(o.zip);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        source = Readable.fromWeb(res.body);
      } else source = fs.createReadStream(o.zip);
      // Written by this process, not cloned, so macOS treats it like any file Kinetic writes.
      await pipeline(source, fs.createWriteStream(zip));
      return { bytes: fs.statSync(zip).size, quarantine: quarantine(zip) };
    });
    // The signature is checked on the very bytes that get unpacked.
    await step('check Ed25519 signature', () => {
      if (!crypto.verify(null, fs.readFileSync(zip), fs.readFileSync(o.pub, 'utf8'), fs.readFileSync(o.sig))) throw new Error('the signature does not match the zip');
    });
    const unpacked = path.join(work, 'unpacked');
    const fresh = path.join(unpacked, path.basename(o.target));
    await step('unpack with ditto', () => void run('ditto', ['-x', '-k', zip, unpacked]));
    await step('codesign --verify --deep --strict', () => void run('codesign', ['--verify', '--deep', '--strict', fresh]));
    await step('check bundle id and version', () => {
      const plist = path.join(fresh, 'Contents', 'Info.plist');
      const id = run('plutil', ['-extract', 'CFBundleIdentifier', 'raw', plist]);
      const version = run('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', plist]);
      if (id !== o.bundleId || version !== o.version) throw new Error(`the zip holds ${id} ${version}, not ${o.bundleId} ${o.version}`);
      return { id, version, quarantine: quarantine(fresh) };
    });
    await step('rename old app to backup', () => {
      fs.renameSync(o.target, backup());
      movedOld = true;
    });
    await step('rename new app into place', () => {
      if (o.failSecondRename) throw new Error('injected failure of the second rename');
      fs.renameSync(fresh, o.target);
      movedNew = true;
    });
    if (o.quitPid) await step('quit the old app', () => quit(o.quitPid));
    if (o.inspectPort) {
      await step('start the new app with open', () => openApp(o.target, [`--inspect=127.0.0.1:${o.inspectPort}`], run));
      await step('confirm the running version', async () => {
        const info = await inspect(o.inspectPort, APP_INFO);
        if (info.version !== o.version) throw new Error(`version ${info.version} is running, expected ${o.version}`);
        return info;
      });
    }
  } catch (e) {
    const failedAt = current;
    record({ step: failedAt, state: 'failed', error: errorText(e) });
    let restored = movedOld ? 'yes' : 'nothing had been moved';
    try {
      restore();
    } catch (r) {
      restored = `NO: ${errorText(r)}`;
    }
    let cleanup = 'removed';
    try {
      // Never delete the work folder while it still holds the only copy of the old app.
      if (movedOld) cleanup = 'kept, it holds the old app';
      else if (work) fs.rmSync(work, { recursive: true, force: true });
    } catch (r) {
      cleanup = errorText(r);
    }
    record({ done: true, ok: false, failedAt, error: errorText(e), restored, cleanup });
    return false;
  }
  let backupRemoved = 'yes';
  try {
    await step('remove backup', () => fs.rmSync(work, { recursive: true, force: true }));
  } catch (e) {
    backupRemoved = errorText(e);
    record({ step: 'remove backup', state: 'failed', error: backupRemoved });
  }
  record({ done: true, ok: true, backupRemoved });
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = process.argv.slice(2);
  const get = (name) => (a.includes(`--${name}`) ? a[a.indexOf(`--${name}`) + 1] : undefined);
  const ok = await swap({
    target: get('target'),
    zip: get('zip'),
    sig: get('sig'),
    pub: get('pub'),
    bundleId: get('bundle-id'),
    version: get('version'),
    out: get('out'),
    quitPid: Number(get('quit-pid')) || 0,
    inspectPort: Number(get('inspect-port')) || 0,
    failSecondRename: a.includes('--fail-second-rename'),
  });
  process.exit(ok ? 0 : 1);
}
