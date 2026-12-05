// Unit tests for electron/lib/toolPaths.ts (tools.detect, build.start, util.run): the JDK, Android SDK and adb, git,
// Android Studio, VS Code, and Gradle wrapper search on macOS (Apple Silicon and Intel), Windows, and Linux, with an
// injected file system and platform (no real install needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  androidStudioDirs,
  findAdb,
  findAndroidSdk,
  findAndroidStudio,
  findGit,
  findOnPath,
  findVsCode,
  gradleGitDir,
  gradleLaunch,
  jdkCandidates,
  macJdkVendor,
  MAC_GIT_HINT,
  NO_GIT_SCRIPT,
  parseJavaHomeList,
  parseXcodeSelect,
  sdkCandidates,
  studioJdkDirs,
  toolEnv,
  toolSearchDirs,
} from '../electron/lib/toolPaths.ts';

const MAC_GUI_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';

/**
 * A fake ToolProbe.  `files` lists every file (absolute paths in the platform's style); folders are implied by their
 * files, and `dirs` adds empty folders.  Executables are found by name on the probe's search path.
 */
function fakeProbe(platform, { files = [], dirs = [], env = {}, home } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const norm = (x) => (platform === 'win32' ? p.normalize(x).toLowerCase() : p.normalize(x));
  const fileSet = new Set(files.map(norm));
  const children = new Map(); // folder → Map(normalized child → original child path)
  const addChain = (start) => {
    let cur = start;
    for (;;) {
      const dir = p.dirname(cur);
      if (dir === cur) break;
      const key = norm(dir);
      if (!children.has(key)) children.set(key, new Map());
      children.get(key).set(norm(cur), cur);
      cur = dir;
    }
  };
  for (const f of files) addChain(f);
  for (const d of dirs) {
    addChain(d);
    if (!children.has(norm(d))) children.set(norm(d), new Map());
  }
  const isDir = (x) => children.has(norm(x));
  const isFile = (x) => fileSet.has(norm(x));
  const probe = {
    platform,
    env,
    home: home ?? (platform === 'win32' ? 'C:\\Users\\team' : platform === 'darwin' ? '/Users/team' : '/home/team'),
    exists: (x) => isFile(x) || isDir(x),
    isDir,
    listDirs: (x) => [...(children.get(norm(x))?.values() ?? [])].filter(isDir),
    whichAll: (name) => findOnPath(name, platform, env, isFile),
  };
  return probe;
}

/** A JDK home with a release file and its java binary. */
function jdk(platform, home) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  return [p.join(home, 'release'), p.join(home, 'bin', platform === 'win32' ? 'java.exe' : 'java')];
}

// ---------------------------------------------------------------- PATH

test('macOS: Homebrew and /usr/local go before the system folders a Dock-started app gets', () => {
  assert.deepEqual(toolSearchDirs('darwin', { PATH: MAC_GUI_PATH }), [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/opt/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ]);
});

test('macOS: a folder put first (a JDK bin) stays first, and folders already on PATH are not repeated', () => {
  const dirs = toolSearchDirs('darwin', { PATH: '/jdk/bin:/usr/local/bin:/usr/bin:/bin' });
  assert.deepEqual(dirs, ['/jdk/bin', '/usr/local/bin', '/opt/homebrew/bin', '/opt/homebrew/sbin', '/opt/local/bin', '/usr/bin', '/bin']);
  assert.deepEqual(toolSearchDirs('darwin', {}), ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/opt/local/bin']);
});

test('Windows and Linux: the search path is PATH unchanged, and toolEnv returns the same object', () => {
  const winEnv = { Path: 'C:\\Windows\\system32;"C:\\Program Files\\Git\\cmd"' };
  assert.deepEqual(toolSearchDirs('win32', winEnv), ['C:\\Windows\\system32', '"C:\\Program Files\\Git\\cmd"']);
  assert.equal(toolEnv('win32', winEnv), winEnv);
  const linuxEnv = { PATH: '/usr/bin:/bin' };
  assert.deepEqual(toolSearchDirs('linux', linuxEnv), ['/usr/bin', '/bin']);
  assert.equal(toolEnv('linux', linuxEnv), linuxEnv);
});

test('macOS: toolEnv adds the Homebrew folders to PATH for spawned tools without changing the input', () => {
  const env = { PATH: MAC_GUI_PATH, HOME: '/Users/team' };
  const out = toolEnv('darwin', env);
  assert.notEqual(out, env);
  assert.equal(env.PATH, MAC_GUI_PATH);
  assert.equal(out.PATH, '/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/opt/local/bin:/usr/bin:/bin:/usr/sbin:/sbin');
  assert.equal(out.HOME, '/Users/team');
  // Already complete: the same object back.
  assert.equal(toolEnv('darwin', out), out);
});

test('findOnPath: Windows tries PATHEXT and strips quotes; macOS finds Homebrew tools that are not on the GUI PATH', () => {
  const win = fakeProbe('win32', {
    files: ['C:\\Program Files\\Git\\cmd\\git.exe'],
    env: { Path: 'C:\\Windows;"C:\\Program Files\\Git\\cmd"', PATHEXT: '.COM;.EXE;.BAT' },
  });
  assert.deepEqual(win.whichAll('git'), ['C:\\Program Files\\Git\\cmd\\git.exe']);
  const mac = fakeProbe('darwin', { files: ['/opt/homebrew/bin/adb', '/usr/local/bin/adb'], env: { PATH: MAC_GUI_PATH } });
  assert.deepEqual(mac.whichAll('adb'), ['/opt/homebrew/bin/adb', '/usr/local/bin/adb']);
});

// ---------------------------------------------------------------- JDK

test('parseJavaHomeList reads current and older java_home -V output', () => {
  const out = [
    'Matching Java Virtual Machines (3):',
    '    21.0.1 (arm64) "Oracle Corporation" - "Java SE 21.0.1" /Library/Java/JavaVirtualMachines/jdk-21.jdk/Contents/Home',
    '    17.0.9 (arm64) "Eclipse Adoptium" - "OpenJDK 17.0.9" /Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home',
    '    1.8.0_292, x86_64:\t"AdoptOpenJDK 8"\t/Library/Java/JavaVirtualMachines/adoptopenjdk-8.jdk/Contents/Home',
    '/Library/Java/JavaVirtualMachines/jdk-21.jdk/Contents/Home',
    '',
  ].join('\n');
  assert.deepEqual(parseJavaHomeList(out), [
    '/Library/Java/JavaVirtualMachines/jdk-21.jdk/Contents/Home',
    '/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home',
    '/Library/Java/JavaVirtualMachines/adoptopenjdk-8.jdk/Contents/Home',
  ]);
  assert.deepEqual(parseJavaHomeList('Unable to find any JVMs matching version "(null)".\nNo Java runtime present, try --request to install.'), []);
  assert.deepEqual(parseJavaHomeList(''), []);
});

test('macJdkVendor labels macOS bundles like the Windows vendor folders', () => {
  assert.equal(macJdkVendor('temurin-17.jdk'), 'Adoptium');
  assert.equal(macJdkVendor('adoptopenjdk-11.jdk'), 'Adoptium');
  assert.equal(macJdkVendor('zulu-17.jdk'), 'Zulu');
  assert.equal(macJdkVendor('amazon-corretto-17.jdk'), 'Corretto');
  assert.equal(macJdkVendor('microsoft-17.jdk'), 'Microsoft');
  assert.equal(macJdkVendor('jdk-17.jdk'), 'Oracle');
  assert.equal(macJdkVendor('jdk1.8.0_202.jdk'), 'Oracle');
  assert.equal(macJdkVendor('liberica-jdk-17.jdk'), 'System');
});

test('macOS: JDK candidates cover JavaVirtualMachines, java_home, Homebrew (both prefixes), JAVA_HOME, Gradle, and Android Studio', () => {
  const probe = fakeProbe('darwin', {
    files: [
      ...jdk('darwin', '/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home'),
      ...jdk('darwin', '/Users/team/Library/Java/JavaVirtualMachines/corretto-21.jdk/Contents/Home'),
      ...jdk('darwin', '/Users/team/.gradle/jdks/eclipse_adoptium-17-aarch64-os_x.2/jdk-17.0.9+9/Contents/Home'),
      ...jdk('darwin', '/Applications/Android Studio.app/Contents/jbr/Contents/Home'),
      '/Applications/Android Studio Preview.app/Contents/Info.plist',
    ],
    env: { JAVA_HOME: '/custom/jdk' },
  });
  const cands = jdkCandidates(probe, { javaHomeList: ['/Library/Java/JavaVirtualMachines/zulu-17.jdk/Contents/Home'], javaOnPath: '/usr' });
  const has = (dir, source) => assert.ok(cands.some(([d, s]) => d === dir && s === source), `missing ${dir} (${source})`);
  has('/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home', 'Adoptium');
  has('/Users/team/Library/Java/JavaVirtualMachines/corretto-21.jdk/Contents/Home', 'Corretto');
  has('/Library/Java/JavaVirtualMachines/zulu-17.jdk/Contents/Home', 'Zulu');
  has('/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home', 'Homebrew');
  has('/usr/local/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home', 'Homebrew');
  has('/custom/jdk', 'JAVA_HOME');
  has('/usr', 'PATH');
  has('/Users/team/.gradle/jdks/eclipse_adoptium-17-aarch64-os_x.2/jdk-17.0.9+9/Contents/Home', 'Gradle toolchain');
  has('/Applications/Android Studio.app/Contents/jbr/Contents/Home', 'Android Studio');
  // Vendor JDKs come before the IDE runtime in search order (the first source wins on duplicates).
  const idx = (dir) => cands.findIndex(([d]) => d === dir);
  assert.ok(idx('/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home') < idx('/Applications/Android Studio.app/Contents/jbr/Contents/Home'));
  assert.ok(idx('/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home') < idx('/usr/local/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home'));
});

test('Windows: JDK candidates keep the vendor folders, order, and labels', () => {
  const probe = fakeProbe('win32', {
    files: [
      ...jdk('win32', 'C:\\Program Files\\Eclipse Adoptium\\jdk-17.0.9.9-hotspot'),
      ...jdk('win32', 'C:\\Program Files\\Microsoft\\jdk-17.0.9.8-hotspot'),
      'C:\\Program Files\\Microsoft\\Edge\\x.txt',
      ...jdk('win32', 'C:\\Program Files\\Android\\Android Studio\\jbr'),
    ],
    env: { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\team\\AppData\\Local' },
  });
  const cands = jdkCandidates(probe, { javaOnPath: null });
  assert.deepEqual(cands, [
    ['C:\\Program Files\\Eclipse Adoptium\\jdk-17.0.9.9-hotspot', 'Adoptium'],
    ['C:\\Program Files\\Microsoft\\jdk-17.0.9.8-hotspot', 'Microsoft'],
    ['C:\\Program Files\\Android\\Android Studio\\jbr', 'Android Studio'],
  ]);
});

test('Linux: JDKs under /usr/lib/jvm', () => {
  const probe = fakeProbe('linux', { files: jdk('linux', '/usr/lib/jvm/java-17-openjdk-amd64') });
  assert.deepEqual(jdkCandidates(probe), [['/usr/lib/jvm/java-17-openjdk-amd64', 'System']]);
});

// ---------------------------------------------------------------- Android Studio and VS Code

test('macOS: Android Studio in /Applications or ~/Applications (the plain name first), with its JBR', () => {
  const probe = fakeProbe('darwin', {
    files: ['/Applications/Android Studio Preview.app/Contents/Info.plist', '/Users/team/Applications/Android Studio.app/Contents/Info.plist'],
  });
  assert.deepEqual(androidStudioDirs(probe), ['/Users/team/Applications/Android Studio.app', '/Applications/Android Studio Preview.app']);
  assert.equal(findAndroidStudio(probe), '/Users/team/Applications/Android Studio.app');
  assert.deepEqual(studioJdkDirs('darwin', '/Applications/Android Studio.app'), [
    '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
    '/Applications/Android Studio.app/Contents/jre/Contents/Home',
    '/Applications/Android Studio.app/Contents/jre/jdk/Contents/Home',
  ]);
  assert.equal(findAndroidStudio(fakeProbe('darwin')), null);
});

test('Windows: Android Studio is studio64.exe; its JDK is jbr', () => {
  const probe = fakeProbe('win32', {
    files: ['C:\\Program Files\\Android\\Android Studio\\bin\\studio64.exe'],
    env: { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\team\\AppData\\Local' },
  });
  assert.equal(findAndroidStudio(probe), 'C:\\Program Files\\Android\\Android Studio\\bin\\studio64.exe');
  assert.deepEqual(studioJdkDirs('win32', 'C:\\Program Files\\Android\\Android Studio'), ['C:\\Program Files\\Android\\Android Studio\\jbr']);
});

test('macOS: VS Code is the .app bundle; a code command linked into the bundle leads back to it', () => {
  const app = fakeProbe('darwin', { files: ['/Applications/Visual Studio Code.app/Contents/Info.plist'], env: { PATH: MAC_GUI_PATH } });
  assert.equal(findVsCode(app), '/Applications/Visual Studio Code.app');

  const bundleCli = '/Users/team/Downloads/Visual Studio Code.app/Contents/Resources/app/bin/code';
  const linked = fakeProbe('darwin', { files: ['/usr/local/bin/code', bundleCli], env: { PATH: MAC_GUI_PATH } });
  assert.equal(
    findVsCode(linked, (p) => (p === '/usr/local/bin/code' ? bundleCli : p)),
    '/Users/team/Downloads/Visual Studio Code.app',
  );
  const cliOnly = fakeProbe('darwin', { files: ['/opt/homebrew/bin/code'], env: { PATH: MAC_GUI_PATH } });
  assert.equal(findVsCode(cliOnly), '/opt/homebrew/bin/code');
  assert.equal(findVsCode(fakeProbe('darwin', { env: { PATH: MAC_GUI_PATH } })), null);
});

test('Windows: VS Code is Code.exe next to the code command, or in the usual install folders', () => {
  const probe = fakeProbe('win32', {
    files: ['C:\\Users\\team\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd', 'C:\\Users\\team\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe'],
    env: { Path: 'C:\\Users\\team\\AppData\\Local\\Programs\\Microsoft VS Code\\bin', PATHEXT: '.EXE;.CMD', LOCALAPPDATA: 'C:\\Users\\team\\AppData\\Local' },
  });
  assert.equal(findVsCode(probe), 'C:\\Users\\team\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe');
});

// ---------------------------------------------------------------- Android SDK and adb

test('macOS: the SDK in ~/Library/Android/sdk, adb from its platform-tools', () => {
  const probe = fakeProbe('darwin', { files: ['/Users/team/Library/Android/sdk/platform-tools/adb'], env: { PATH: MAC_GUI_PATH } });
  const sdk = findAndroidSdk(probe, null);
  assert.equal(sdk, '/Users/team/Library/Android/sdk');
  assert.equal(findAdb(probe, sdk), '/Users/team/Library/Android/sdk/platform-tools/adb');
});

test('macOS: ANDROID_HOME, then ANDROID_SDK_ROOT, then local.properties win over the default folder', () => {
  const probe = fakeProbe('darwin', {
    dirs: ['/sdk/home', '/sdk/root', '/sdk/props', '/Users/team/Library/Android/sdk'],
    env: { ANDROID_HOME: '/sdk/home', ANDROID_SDK_ROOT: '/sdk/root' },
  });
  assert.deepEqual(sdkCandidates(probe, '/sdk/props').slice(0, 4), ['/sdk/home', '/sdk/root', '/sdk/props', '/Users/team/Library/Android/sdk']);
  assert.equal(findAndroidSdk(probe, '/sdk/props'), '/sdk/home');
  assert.equal(findAndroidSdk(fakeProbe('darwin', { dirs: ['/sdk/props'] }), '/sdk/props'), '/sdk/props');
});

test('macOS: Homebrew adb (android-platform-tools cask) on Apple Silicon and Intel when there is no SDK', () => {
  const arm = fakeProbe('darwin', { files: ['/opt/homebrew/bin/adb'], env: { PATH: MAC_GUI_PATH } });
  assert.equal(findAdb(arm, findAndroidSdk(arm, null)), '/opt/homebrew/bin/adb');
  const intel = fakeProbe('darwin', { files: ['/usr/local/bin/adb'], env: { PATH: MAC_GUI_PATH } });
  assert.equal(findAdb(intel, null), '/usr/local/bin/adb');
  // An SDK without platform-tools falls back to PATH.
  const sdkNoAdb = fakeProbe('darwin', { files: ['/opt/homebrew/bin/adb'], dirs: ['/Users/team/Library/Android/sdk'], env: { PATH: MAC_GUI_PATH } });
  assert.equal(findAdb(sdkNoAdb, '/Users/team/Library/Android/sdk'), '/opt/homebrew/bin/adb');
  // The Homebrew android-commandlinetools cask is an SDK root.
  const cask = fakeProbe('darwin', { dirs: ['/opt/homebrew/share/android-commandlinetools'] });
  assert.equal(findAndroidSdk(cask, null), '/opt/homebrew/share/android-commandlinetools');
});

test('Windows: the SDK in %LOCALAPPDATA%\\Android\\Sdk and adb.exe', () => {
  const probe = fakeProbe('win32', {
    files: ['C:\\Users\\team\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe'],
    env: { LOCALAPPDATA: 'C:\\Users\\team\\AppData\\Local', Path: '' },
  });
  const sdk = findAndroidSdk(probe, null);
  assert.equal(sdk, 'C:\\Users\\team\\AppData\\Local\\Android\\Sdk');
  assert.equal(findAdb(probe, sdk), 'C:\\Users\\team\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe');
});

// ---------------------------------------------------------------- git

test('parseXcodeSelect: the developer folder only on success', () => {
  assert.equal(parseXcodeSelect(0, '/Library/Developer/CommandLineTools\n'), '/Library/Developer/CommandLineTools');
  assert.equal(parseXcodeSelect(2, 'xcode-select: error: unable to get active developer directory'), null);
  assert.equal(parseXcodeSelect(null, null), null);
  assert.equal(parseXcodeSelect(0, ''), null);
});

test('macOS: Apple git counts when the Command Line Tools are installed', () => {
  const probe = fakeProbe('darwin', { files: ['/usr/bin/git', '/Library/Developer/CommandLineTools/usr/bin/git'], env: { PATH: MAC_GUI_PATH } });
  assert.deepEqual(findGit(probe, () => '/Library/Developer/CommandLineTools'), { path: '/usr/bin/git', needsCommandLineTools: false });
  // Xcode.app as the developer folder works too.
  const xcode = fakeProbe('darwin', { files: ['/usr/bin/git', '/Applications/Xcode.app/Contents/Developer/usr/bin/git'], env: { PATH: MAC_GUI_PATH } });
  assert.equal(findGit(xcode, () => '/Applications/Xcode.app/Contents/Developer').path, '/usr/bin/git');
});

test('macOS: the /usr/bin/git stub without the Command Line Tools is reported missing with the install hint', () => {
  const probe = fakeProbe('darwin', { files: ['/usr/bin/git'], env: { PATH: MAC_GUI_PATH } });
  assert.deepEqual(findGit(probe, () => null), { path: null, needsCommandLineTools: true });
  assert.match(MAC_GIT_HINT, /xcode-select --install/);
  // A developer folder without git (a broken install) is the same case.
  assert.equal(findGit(probe, () => '/Library/Developer/CommandLineTools').path, null);
});

test('macOS: Homebrew git wins and xcode-select is not even asked', () => {
  let asked = 0;
  const probe = fakeProbe('darwin', { files: ['/usr/bin/git', '/opt/homebrew/bin/git'], env: { PATH: MAC_GUI_PATH } });
  assert.deepEqual(
    findGit(probe, () => {
      asked++;
      return null;
    }),
    { path: '/opt/homebrew/bin/git', needsCommandLineTools: false },
  );
  assert.equal(asked, 0);
  // A terminal PATH with /usr/bin first: the stub is skipped, Homebrew git is used.
  const term = fakeProbe('darwin', { files: ['/usr/bin/git', '/usr/local/bin/git'], env: { PATH: '/usr/bin:/usr/local/bin:/bin' } });
  assert.equal(findGit(term, () => null).path, '/usr/local/bin/git');
});

test('Windows and Linux: git is the first one on PATH', () => {
  const win = fakeProbe('win32', { files: ['C:\\Program Files\\Git\\cmd\\git.exe'], env: { Path: 'C:\\Program Files\\Git\\cmd', PATHEXT: '.EXE' } });
  assert.deepEqual(findGit(win, () => assert.fail('no xcode-select on Windows')), { path: 'C:\\Program Files\\Git\\cmd\\git.exe', needsCommandLineTools: false });
  const linux = fakeProbe('linux', { env: { PATH: '/usr/bin' } });
  assert.deepEqual(findGit(linux, () => null), { path: null, needsCommandLineTools: false });
});

test('macOS: Gradle gets a git folder ahead of /usr/bin, so kinetic.gradle never starts Apple\'s stub', () => {
  const noGit = '/Users/team/Library/Application Support/Kinetic/no-git-bin';
  assert.equal(gradleGitDir('darwin', null, noGit), noGit, 'no usable git: the exit-1 script');
  assert.equal(gradleGitDir('darwin', '/opt/homebrew/bin/git', noGit), '/opt/homebrew/bin');
  assert.equal(gradleGitDir('darwin', '/usr/bin/git', noGit), null, 'Apple git with the Command Line Tools is fine');
  assert.equal(gradleGitDir('win32', null, ''), null);
  assert.equal(gradleGitDir('linux', null, ''), null);
  assert.match(NO_GIT_SCRIPT, /^#!\/bin\/sh\n[\s\S]*\nexit 1\n$/);
  // toolEnv keeps a folder put first ahead of the Homebrew folders and /usr/bin.
  const env = toolEnv('darwin', { PATH: `/jdk/bin:${noGit}:/usr/bin:/bin` });
  assert.ok(env.PATH.startsWith(`/jdk/bin:${noGit}:`));
  assert.ok(env.PATH.indexOf(noGit) < env.PATH.indexOf('/usr/bin'));
});

// ---------------------------------------------------------------- Gradle wrapper

const base = { dir: '/Users/team/FtcRobotController', jdk: '/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home', wrapperJarExists: true };

test('macOS: ./gradlew runs directly when it is executable', () => {
  const l = gradleLaunch({ ...base, platform: 'darwin', wrapperRunnable: true, wrapperHasCrlf: false });
  assert.deepEqual(l, { cmd: '/Users/team/FtcRobotController/gradlew', args: [], shown: './gradlew' });
});

test('macOS: a gradlew without the executable bit runs through /bin/sh (the project is not changed)', () => {
  const l = gradleLaunch({ ...base, platform: 'darwin', wrapperRunnable: false, wrapperHasCrlf: false });
  assert.equal(l.cmd, '/bin/sh');
  assert.deepEqual(l.args, ['/Users/team/FtcRobotController/gradlew']);
  assert.match(l.note, /chmod \+x gradlew/);
});

test('macOS: a gradlew with Windows line endings runs the wrapper jar with the chosen JDK', () => {
  const l = gradleLaunch({ ...base, platform: 'darwin', wrapperRunnable: true, wrapperHasCrlf: true });
  assert.equal(l.cmd, '/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home/bin/java');
  assert.deepEqual(l.args.slice(-3), ['-classpath', '/Users/team/FtcRobotController/gradle/wrapper/gradle-wrapper.jar', 'org.gradle.wrapper.GradleWrapperMain']);
  assert.match(l.note, /Windows line endings/);
  // Without the jar there is nothing better to do than run gradlew.
  assert.equal(gradleLaunch({ ...base, platform: 'darwin', wrapperRunnable: true, wrapperHasCrlf: true, wrapperJarExists: false }).cmd, '/Users/team/FtcRobotController/gradlew');
});

test('Windows: cmd.exe runs .\\gradlew.bat exactly as before', () => {
  const l = gradleLaunch({ platform: 'win32', dir: 'C:\\FTC\\Robot', jdk: 'C:\\jdk', comspec: 'C:\\Windows\\system32\\cmd.exe', wrapperRunnable: false, wrapperHasCrlf: true, wrapperJarExists: true });
  assert.deepEqual(l, { cmd: 'C:\\Windows\\system32\\cmd.exe', args: ['/d', '/c', '.\\gradlew.bat'], shown: 'gradlew.bat' });
  assert.equal(gradleLaunch({ platform: 'win32', dir: 'C:\\FTC', jdk: 'C:\\jdk', wrapperRunnable: false, wrapperHasCrlf: false, wrapperJarExists: false }).cmd, 'cmd.exe');
});
