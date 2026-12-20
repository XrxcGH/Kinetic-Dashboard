// FS6 Run in simulator, the Gradle side (robot/kinetic.gradle, Route O of FTC-SIM-SPEC §5.2): on a copy of the fixture
// project with Kinetic's kinetic.gradle, one offline Gradle run lists the kinetic tasks, runs kineticSimPrepare (the
// normal debug compile, resources, and assets), and then kineticSim, which stops with its plain message because no
// desktop jar was given.  The launch file must name TeamCode's javac class folder (holding the fixture's OpModes), the
// app's R.jar, FIRST's runtime jars, the Android resources, and the merged assets, in that order of use.
//
// Needs what a laptop that built an FTC project has: a Gradle 9 distribution in ~/.gradle/wrapper/dists (or
// KINETIC_GRADLE_HOME), the Android Gradle plugin 8.13.2 and FIRST's SDK 12.0.0 in the Gradle cache, the Android SDK
// with platform 34 (ANDROID_HOME or the usual folder), and JDK 17.  Without them the test is skipped with the reason.
// One Gradle run at a time on the machine: run this file alone, through the memory guard.  Gradle runs --offline and
// --no-daemon, so it downloads nothing and leaves no daemon behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseLaunch } from '../../shared/ftcSim.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const isWin = process.platform === 'win32';
const GRADLE_USER_HOME = process.env.GRADLE_USER_HOME || path.join(os.homedir(), '.gradle');

/** The newest Gradle 9 distribution's launcher, or null. */
function findGradle() {
  const bin = (home) => path.join(home, 'bin', isWin ? 'gradle.bat' : 'gradle');
  if (process.env.KINETIC_GRADLE_HOME && fs.existsSync(bin(process.env.KINETIC_GRADLE_HOME))) return bin(process.env.KINETIC_GRADLE_HOME);
  const dists = path.join(GRADLE_USER_HOME, 'wrapper', 'dists');
  const found = [];
  for (const d of safeList(dists).filter((n) => /^gradle-9\.[\d.]+-(bin|all)$/.test(n))) {
    for (const hash of safeList(path.join(dists, d))) {
      for (const home of safeList(path.join(dists, d, hash)).filter((n) => /^gradle-9/.test(n))) {
        const b = bin(path.join(dists, d, hash, home));
        if (fs.existsSync(b)) found.push([home, b]);
      }
    }
  }
  found.sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  return found.length ? found.at(-1)[1] : null;
}
function safeList(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}
function findJdk17() {
  const homes = [];
  if (process.env.KINETIC_TEST_JDK) homes.push(process.env.KINETIC_TEST_JDK);
  if (isWin) for (const d of safeList('C:\\Program Files\\Eclipse Adoptium').filter((n) => /^jdk-17/.test(n))) homes.push(path.join('C:\\Program Files\\Eclipse Adoptium', d));
  else for (const d of safeList('/Library/Java/JavaVirtualMachines').filter((n) => /17/.test(n))) homes.push(path.join('/Library/Java/JavaVirtualMachines', d, 'Contents', 'Home'));
  if (process.env.JAVA_HOME) homes.push(process.env.JAVA_HOME);
  return homes.find((h) => fs.existsSync(path.join(h, 'bin', isWin ? 'javac.exe' : 'javac'))) ?? null;
}
function findAndroidSdk() {
  const c = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, isWin ? path.join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk') : path.join(os.homedir(), 'Library', 'Android', 'sdk')];
  return c.find((d) => d && fs.existsSync(path.join(d, 'platforms', 'android-34'))) ?? null;
}
const cached = (group, artifact, version) => fs.existsSync(path.join(GRADLE_USER_HOME, 'caches', 'modules-2', 'files-2.1', group, artifact, version));

test('kinetic.gradle: kineticSimPrepare writes the Route O launch file, and kineticSim asks for the desktop jar', { timeout: 170000 }, (t) => {
  const gradle = findGradle();
  const jdk = findJdk17();
  const sdk = findAndroidSdk();
  const missing = [
    !gradle && 'a Gradle 9 distribution',
    !jdk && 'JDK 17',
    !sdk && 'the Android SDK with platform 34',
    !cached('com.android.tools.build', 'gradle', '8.13.2') && 'the Android Gradle plugin 8.13.2 in the Gradle cache',
    !cached('org.firstinspires.ftc', 'RobotCore', '12.0.0') && "FIRST's SDK 12.0.0 in the Gradle cache",
  ].filter(Boolean);
  if (missing.length) return t.skip(`needs ${missing.join(', ')}`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-ftcsim-gradle-'));
  try {
    const project = path.join(tmp, 'project');
    fs.cpSync(path.join(HERE, 'fixture-project'), project, { recursive: true });
    fs.copyFileSync(path.join(REPO, 'robot', 'kinetic.gradle'), path.join(project, 'TeamCode', 'kinetic.gradle'));
    fs.writeFileSync(path.join(project, 'local.properties'), `sdk.dir=${sdk.replace(/\\/g, '/')}\n`);

    const args = ['--offline', '--no-daemon', '--console=plain', ':TeamCode:tasks', '--group', 'kinetic', ':TeamCode:kineticSim'];
    const env = { ...process.env, JAVA_HOME: jdk, GRADLE_USER_HOME };
    const r = isWin
      ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', gradle, ...args], { cwd: project, env, encoding: 'utf8', windowsHide: true, timeout: 160000 })
      : spawnSync(gradle, args, { cwd: project, env, encoding: 'utf8', timeout: 160000 });
    const out = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;

    // the tasks report: both simulator tasks, next to the build snapshot
    for (const name of ['kineticSim', 'kineticSimPrepare', 'kineticSnapshot']) assert.match(out, new RegExp(`^${name} - `, 'm'), `${name} is listed\n${out.slice(-3000)}`);
    // kineticSimPrepare ran; kineticSim then stopped with its own message
    assert.match(out, /Task :TeamCode:compileDebugJavaWithJavac/);
    assert.match(out, /Task :TeamCode:kineticSimPrepare/);
    assert.notEqual(r.status, 0, 'kineticSim without a desktop jar fails');
    assert.match(out, /Kinetic's simulator was not found\. Use Run in simulator in the Kinetic app, or pass -PkineticDesktopJar=/);

    const launch = parseLaunch(fs.readFileSync(path.join(project, 'TeamCode', 'build', 'kinetic-sim', 'launch.json'), 'utf8'));
    assert.ok(!('error' in launch), launch.error);
    assert.equal(path.resolve(launch.module), path.resolve(project, 'TeamCode'));
    const [classes, rJar, ...runtime] = launch.classPath;
    assert.match(classes.replace(/\\/g, '/'), /\/build\/intermediates\/javac\/debug\/compileDebugJavaWithJavac\/classes$/);
    for (const c of ['SimpleDrive', 'CameraPipeline', 'TagFinder', 'Beeper']) {
      assert.ok(fs.existsSync(path.join(classes, 'org', 'firstinspires', 'ftc', 'teamcode', `${c}.class`)), `${c}.class compiled for the simulator`);
    }
    assert.equal(path.basename(rJar), 'R.jar');
    assert.ok(fs.existsSync(rJar), 'the app R classes FIRST reads');
    const names = runtime.map((p) => path.basename(p));
    for (const m of ['RobotCore', 'Hardware', 'FtcCommon', 'Vision']) assert.ok(names.some((n) => n.startsWith(`${m}-12.0.0`)), `${m} is on the runtime class path`);
    assert.ok(runtime.every((p) => p.endsWith('.jar') && fs.existsSync(p)), 'the runtime entries are jars that exist');
    assert.ok(launch.values.some((v) => /RobotCore-12\.0\.0/.test(v)), "FIRST's Android resources");
    assert.ok(launch.assets && fs.existsSync(path.join(launch.assets, 'fixture.txt')), 'the merged assets folder holds the project asset');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
});
