// npm run build:sim (scripts/prepack.mjs runs it before every package)
//
// Builds the simulator the installed app runs (electron/ipc/simulator.ts) into app/build/simulator, which
// extraResources copies to resources/simulator:
//   kinetic-sim.jar     the robot library (without its FTC glue) and robot/sim/src, compiled for Java 8 and later
//   kinetic/            the example autos the simulator installs on its first run (robot/sim/assets/kinetic)
//   season.json         the season pack the demo robot plays
//   motorCatalog.json   the motors its physics use
// Plain javac and jar, like robot/sim/run-sim.ps1 and run-sim.sh, so it works on Windows, macOS, and Linux.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findOnPath, jdkCandidates } from '../electron/lib/toolPaths.ts';
import { SIM_JAR, SIM_EXAMPLES, SIM_MOTORS, SIM_SEASON } from '../electron/lib/simulator.ts';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const robot = path.join(app, '..', 'robot');
export const SIM_OUT = path.join(app, 'build', 'simulator');

/** The Java source folders: the library's own packages without com/kinetic/ftc, which needs the FTC SDK. */
const LIBRARY = path.join(robot, 'src', 'com', 'kinetic');
const LIBRARY_PACKAGES = ['core', 'auto', 'tuning', 'adapt'];

const win = process.platform === 'win32';
const exe = (home, name) => path.join(home, 'bin', win ? `${name}.exe` : name);

/** Every .java file under a folder, sorted, so the same sources give the same jar order. */
function javaFiles(dir, recursive = true) {
  return fs
    .readdirSync(dir, { recursive, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.java'))
    .map((e) => path.join(e.parentPath ?? e.path, e.name))
    .sort();
}

function majorOf(home) {
  try {
    const v = /^JAVA_VERSION="?(?:1\.)?(\d+)/m.exec(fs.readFileSync(path.join(home, 'release'), 'utf8'));
    return v ? Number(v[1]) : 0;
  } catch {
    return 0;
  }
}

/** A full JDK (javac and jar) that knows --release: JAVA_HOME first (what CI sets up), then the app's own search. */
function findJdk() {
  const isFile = (p) => fs.existsSync(p) && fs.statSync(p).isFile();
  const listDirs = (p) => {
    try {
      return fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(p, e.name));
    } catch {
      return [];
    }
  };
  const probe = {
    platform: process.platform,
    env: process.env,
    home: os.homedir(),
    exists: fs.existsSync,
    isDir: (p) => fs.existsSync(p) && fs.statSync(p).isDirectory(),
    listDirs,
    whichAll: (name) => findOnPath(name, process.platform, process.env, isFile),
  };
  const onPath = probe.whichAll('javac')[0];
  const homes = [
    process.env.JAVA_HOME,
    ...jdkCandidates(probe, { javaOnPath: onPath ? path.dirname(path.dirname(fs.realpathSync(onPath))) : null }).map(([dir]) => dir),
  ].filter((h) => h && isFile(exe(h, 'javac')) && isFile(exe(h, 'jar')) && majorOf(h) >= 9);
  return homes.find((h) => majorOf(h) === 17) ?? homes[0] ?? null;
}

export function buildSim() {
  const jdk = findJdk();
  if (!jdk) throw new Error('No JDK found to build the simulator. Install JDK 17 (Eclipse Temurin 17), or set JAVA_HOME to one.');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-sim-build-'));
  try {
    const sources = [
      ...javaFiles(LIBRARY, false),
      ...LIBRARY_PACKAGES.flatMap((p) => javaFiles(path.join(LIBRARY, p))),
      ...javaFiles(path.join(robot, 'sim', 'src')),
    ];
    // An argument file: the list is too long for a Windows command line.  javac reads \ as an escape there.
    const list = path.join(work, 'sources.txt');
    fs.writeFileSync(list, sources.map((s) => `"${s.replaceAll('\\', '/')}"`).join('\n'));
    const classes = path.join(work, 'classes');
    fs.mkdirSync(classes);
    execFileSync(exe(jdk, 'javac'), ['-encoding', 'UTF-8', '--release', '8', '-Xlint:-options', '-nowarn', '-d', classes, `@${list}`], { stdio: 'inherit' });
    fs.rmSync(SIM_OUT, { recursive: true, force: true });
    fs.mkdirSync(SIM_OUT, { recursive: true });
    execFileSync(exe(jdk, 'jar'), ['cfe', path.join(SIM_OUT, SIM_JAR), 'com.kinetic.sim.KineticSim', '-C', classes, '.'], { stdio: 'inherit' });
    fs.cpSync(path.join(robot, 'sim', 'assets', 'kinetic'), path.join(SIM_OUT, SIM_EXAMPLES), { recursive: true });
    fs.copyFileSync(path.join(app, 'shared', 'seasons', 'ftc-2026-biobuzz.season.json'), path.join(SIM_OUT, SIM_SEASON));
    fs.copyFileSync(path.join(app, 'shared', 'motorCatalog.json'), path.join(SIM_OUT, SIM_MOTORS));
    console.log(`[build-sim] ${sources.length} sources, Java ${majorOf(jdk)} (${jdk}), ${Math.round(fs.statSync(path.join(SIM_OUT, SIM_JAR)).size / 1024)} KB`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) buildSim();
