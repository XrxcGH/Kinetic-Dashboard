// FS6 Run in simulator, the runner (electron/ipc/simRun.ts ftcSim.* with simRun.*'s one run slot), bundled with a stub
// of 'electron' as in usbRoutes.test.mjs:
//   - ftcSim.check on a copy of the fixture project: kinetic.gradle missing, old, or ready; no sim file; the
//     unsupported-code report (the EasyOpenCV file among them); no library version without Kinetic installed;
//   - ftcSim.start refuses a project that was not built for the simulator;
//   - with a stand-in host (a tiny HostMain compiled here, first on the class path as Kinetic's desktop jar is): start,
//     the report lines become the status, a second start (ftcSim or the 3D Field's simRun) is refused, port fallback
//     when 5810 is taken, Stop ends the process tree, and a run that exits by itself says how.
// The stand-in host needs a JDK (JAVA_HOME, Eclipse Temurin, or javac on the PATH); without one those tests are skipped
// with the reason.  Run through the memory guard (tools/lanes/memguard.ps1), never the whole suite at once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..', '..');
const REPO = path.resolve(APP, '..');
const isWin = process.platform === 'win32';

let tmp;
let handlers;
let project;
let desktop;
let jdk = null;
let noJdk = '';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await wait(50);
  }
}
const copyDir = (from, to) => fs.cpSync(from, to, { recursive: true });

/** A JDK home with javac and java, or null. */
function findJdk() {
  const homes = [];
  if (process.env.JAVA_HOME) homes.push(process.env.JAVA_HOME);
  const temurin = isWin ? 'C:\\Program Files\\Eclipse Adoptium' : '/Library/Java/JavaVirtualMachines';
  try {
    for (const d of fs.readdirSync(temurin).sort()) homes.push(isWin ? path.join(temurin, d) : path.join(temurin, d, 'Contents', 'Home'));
  } catch {
    /* none */
  }
  const exe = (h, t) => path.join(h, 'bin', isWin ? `${t}.exe` : t);
  for (const h of homes) if (fs.existsSync(exe(h, 'javac')) && fs.existsSync(exe(h, 'java'))) return h;
  return null;
}

/** The stand-in host: prints the ready report with its --port, writes its arguments, and quits on "quit" (or exits with --exit-code). */
const FAKE_HOST = `package com.kinetic.desktop.host;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
public final class HostMain {
  public static void main(String[] a) throws Exception {
    String port = "-1";
    for (int i = 0; i + 1 < a.length; i++) if (a[i].equals("--port")) port = a[i + 1];
    Files.write(Paths.get("host-args.txt"), String.join("\\n", a).getBytes(StandardCharsets.UTF_8));
    String code = System.getenv("FAKE_HOST_EXIT");
    System.out.println("@kinetic-host {\\"event\\":\\"notice\\",\\"text\\":\\"created left_drive\\"}");
    if (code != null) {
      System.out.println("@kinetic-host {\\"event\\":\\"error\\",\\"opMode\\":\\"Simple Drive\\",\\"message\\":\\"boom\\"}");
      System.out.flush();
      System.exit(Integer.parseInt(code));
    }
    System.out.println("@kinetic-host {\\"event\\":\\"ready\\",\\"mode\\":\\"realtime\\",\\"kineticPort\\":" + port + ",\\"teamKinetic\\":true,\\"webPort\\":-1,\\"scanMs\\":1,\\"opModes\\":[{\\"name\\":\\"Simple Drive\\",\\"group\\":\\"\\",\\"flavor\\":\\"TELEOP\\"}]}");
    System.out.println("plain line");
    System.out.flush();
    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    for (String line; (line = in.readLine()) != null; ) {
      if (line.trim().equals("quit")) break;
    }
    System.out.println("@kinetic-host {\\"event\\":\\"stopped\\",\\"reason\\":\\"closed\\"}");
  }
}
`;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-ftcsim-'));
  project = path.join(tmp, 'project');
  copyDir(path.join(HERE, 'fixture-project'), project);
  desktop = path.join(tmp, 'desktop');
  fs.mkdirSync(path.join(desktop, 'classes'), { recursive: true });
  fs.copyFileSync(path.join(APP, 'shared', 'motorCatalog.json'), path.join(desktop, 'motorCatalog.json'));
  fs.writeFileSync(
    path.join(desktop, 'kinetic-desktop.json'),
    JSON.stringify({ format: 1, kineticVersion: '1.9.8', ftcSdk: '12.0.0', jar: 'classes', motorCatalog: 'motorCatalog.json', android: ['android.os.SystemClock'] }),
  );
  process.env.KINETIC_DESKTOP_DIR = desktop;

  jdk = findJdk();
  if (!jdk) noJdk = 'no JDK (set JAVA_HOME to a JDK 17) for the stand-in host';
  else {
    const src = path.join(tmp, 'src', 'com', 'kinetic', 'desktop', 'host');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, 'HostMain.java'), FAKE_HOST);
    const r = spawnSync(path.join(jdk, 'bin', isWin ? 'javac.exe' : 'javac'), ['--release', '8', '-d', path.join(desktop, 'classes'), path.join(src, 'HostMain.java')], {
      encoding: 'utf8',
    });
    if (r.status !== 0) throw new Error(`the stand-in host did not compile: ${r.stderr}`);
  }

  const out = path.join(tmp, 'simRun.cjs');
  await build({
    stdin: {
      contents: `export { simRunHandlers } from ${JSON.stringify(path.join(APP, 'electron/ipc/simRun.ts').replace(/\\/g, '/'))};`,
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'simrun.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        name: 'electron-stub',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents:
              `export const app = { getPath: () => ${JSON.stringify(tmp)}, getVersion: () => '0.0.0', isPackaged: false, getAppPath: () => ${JSON.stringify(tmp)}, on() {} };` +
              ' export const BrowserWindow = { getAllWindows: () => [] }; export const shell = {}; export const dialog = {}; export const ipcMain = { handle() {} };' +
              ' export default {};',
            loader: 'js',
          }));
        },
      },
    ],
  });
  handlers = createRequire(import.meta.url)(out).simRunHandlers;
});

after(async () => {
  if (handlers) {
    handlers['simRun.stop']();
    await wait(500);
  }
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const GRADLE = () => path.join(project, 'TeamCode', 'kinetic.gradle');

test('check: kinetic.gradle missing, then an older copy, then the one with the simulator tasks', async () => {
  fs.rmSync(GRADLE(), { force: true });
  let c = await handlers['ftcSim.check'](project);
  assert.equal(c.gradle, 'missing');
  assert.equal(c.desktopError, null);
  assert.equal(c.desktop.kineticVersion, '1.9.8');
  fs.writeFileSync(GRADLE(), '// an older kinetic.gradle\n');
  assert.equal((await handlers['ftcSim.check'](project)).gradle, 'old');
  fs.copyFileSync(path.join(REPO, 'robot', 'kinetic.gradle'), GRADLE());
  c = await handlers['ftcSim.check'](project);
  assert.equal(c.gradle, 'ok');
  assert.equal(c.simFile, false);
  assert.equal(c.robotXml, false);
  assert.equal(c.projectLibrary, null, 'the fixture has no Kinetic library');
  assert.equal(c.libraryMismatch, null);
  assert.deepEqual(
    c.unsupported.map((f) => [path.posix.basename(f.path), f.kind]),
    [
      ['Beeper.java', 'unsupported'],
      ['CameraPipeline.java', 'unsupported'],
      ['TagFinder.java', 'inert'],
    ],
  );
  assert.ok(c.unsupported[1].uses.some((u) => u.what === 'EasyOpenCV'));
});

test('check: a project library older than the simulator is named', async () => {
  const core = path.join(project, 'TeamCode', 'src', 'main', 'java', 'com', 'kinetic', 'core');
  fs.mkdirSync(core, { recursive: true });
  fs.writeFileSync(path.join(core, 'KineticCore.java'), 'package com.kinetic.core;\npublic final class KineticCore {\n  public static final String VERSION = "1.8.3";\n}\n');
  try {
    const c = await handlers['ftcSim.check'](project);
    assert.equal(c.projectLibrary, '1.8.3');
    assert.match(c.libraryMismatch, /Kinetic 1\.8\.3; the simulator was built with Kinetic 1\.9\.8/);
  } finally {
    fs.rmSync(path.join(project, 'TeamCode', 'src', 'main', 'java', 'com'), { recursive: true, force: true });
  }
});

test('start: refused until the project was built for the simulator', async () => {
  await assert.rejects(handlers['ftcSim.start']({ dir: project, jdk: jdk ?? os.tmpdir() }), /not been built for the simulator/);
  await assert.rejects(handlers['ftcSim.start']({ dir: 'relative/dir' }), /absolute path/);
});

/** A launch file as kineticSimPrepare writes it (the class folders need not hold the team's code for the stand-in). */
function writeLaunch() {
  const dir = path.join(project, 'TeamCode', 'build', 'kinetic-sim');
  fs.mkdirSync(dir, { recursive: true });
  const classes = path.join(project, 'TeamCode', 'build', 'classes');
  fs.mkdirSync(classes, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'launch.json'),
    JSON.stringify({ version: 1, project, module: path.join(project, 'TeamCode'), classPath: [classes], values: [], assets: null }),
  );
}

/** Holds a port (as another program would) while fn runs; does nothing when the port is already taken. */
async function holding(port, fn) {
  const srv = net.createServer();
  const held = await new Promise((resolve) => {
    srv.once('error', () => resolve(false));
    srv.listen({ port, exclusive: true }, () => resolve(true));
  });
  try {
    return await fn(held);
  } finally {
    if (held) await new Promise((r) => srv.close(() => r()));
  }
}

const pidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('start, reports, one run at a time, port fallback, and Stop ends the process', async (t) => {
  if (!jdk) return t.skip(noJdk);
  writeLaunch();
  await holding(5810, async (held) => {
    const st = await handlers['ftcSim.start']({ dir: project, jdk });
    assert.equal(st.state, 'running');
    assert.equal(st.ftc.phase, 'starting');
    const ready = await until(() => {
      const s = handlers['simRun.status']();
      return s.ftc?.phase === 'ready' ? s : null;
    }, 30000, 'the ready report');
    const args = fs.readFileSync(path.join(project, 'TeamCode', 'host-args.txt'), 'utf8').split('\n');
    const opt = (k) => args[args.indexOf(k) + 1];
    assert.equal(String(ready.ftc.port), opt('--port'), 'the status has the port the host was given');
    if (held) {
      assert.notEqual(opt('--port'), '5810', 'port fallback: 5810 is taken');
      assert.ok(ready.ftc.notices.some((n) => /Port 5810 is in use/.test(n)));
    }
    assert.equal(opt('--root'), path.join(project, 'TeamCode', 'build', 'kinetic-sim', 'sdcard'));
    assert.equal(args.includes('--sim-file'), false, 'no sim file in the fixture');
    assert.deepEqual(ready.ftc.opModes.map((o) => o.name), ['Simple Drive']);
    assert.ok(ready.ftc.notices.includes('created left_drive'));
    const output = handlers['simRun.output'](300);
    assert.ok(output.includes('plain line'));
    assert.ok(output.includes('Simulator ready on port ' + opt('--port') + ': 1 OpMode.'));
    assert.ok(output.some((l) => l.includes('CameraPipeline.java')), 'the unsupported-code report is in the output');
    assert.ok(!output.some((l) => l.startsWith('@kinetic-host')), 'reports show as words');

    // one run at a time, whichever button asks
    await assert.rejects(handlers['ftcSim.start']({ dir: project, jdk }), /already running/);
    assert.throws(() => handlers['simRun.start']({ dir: project, argv: ['gradlew', 'run'] }), /already running/);

    handlers['simRun.stop']();
    const ended = await until(() => {
      const s = handlers['simRun.status']();
      return s.state === 'exited' ? s : null;
    }, 20000, 'the run to end');
    assert.equal(ended.stopped, true);
    assert.equal(ended.ftc.phase, 'stopped');
  });
});

test('Stop ends the java process itself', async (t) => {
  if (!jdk) return t.skip(noJdk);
  writeLaunch();
  await handlers['ftcSim.start']({ dir: project, jdk });
  await until(() => handlers['simRun.status']().ftc?.phase === 'ready', 30000, 'the ready report');
  // the host wrote its arguments from its own process; find that process by the run's argument file
  const pids = javaPids(path.join(project, 'TeamCode', 'build', 'kinetic-sim', 'host.args'));
  handlers['simRun.stop']();
  await until(() => handlers['simRun.status']().state === 'exited', 20000, 'the run to end');
  await wait(300);
  for (const p of pids) assert.equal(pidAlive(p), false, `java ${p} still runs after Stop`);
});

test('a run that ends by itself says how (exit code and the last error)', async (t) => {
  if (!jdk) return t.skip(noJdk);
  writeLaunch();
  process.env.FAKE_HOST_EXIT = '5';
  try {
    await handlers['ftcSim.start']({ dir: project, jdk });
    const s = await until(() => {
      const v = handlers['simRun.status']();
      return v.state === 'exited' ? v : null;
    }, 30000, 'the run to end');
    assert.equal(s.exitCode, 5);
    assert.equal(s.stopped, false);
    assert.deepEqual(s.ftc.errors, [{ opMode: 'Simple Drive', message: 'boom' }]);
    assert.equal(s.ftc.phase, 'stopped');
  } finally {
    delete process.env.FAKE_HOST_EXIT;
  }
});

/** The process ids of java processes whose command line names `marker` (Windows: CIM; elsewhere: ps). */
function javaPids(marker) {
  if (isWin) {
    const r = spawnSync(
      'powershell',
      ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*${marker.replace(/'/g, "''")}*' } | ForEach-Object { $_.ProcessId }`],
      { encoding: 'utf8' },
    );
    return r.stdout.split(/\s+/).filter(Boolean).map(Number);
  }
  const r = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' });
  return r.stdout
    .split('\n')
    .filter((l) => l.includes(marker) && /java/.test(l))
    .map((l) => Number(l.trim().split(/\s+/)[0]));
}
