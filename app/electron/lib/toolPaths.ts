// Finds the developer tools Kinetic runs (JDK, Android SDK and adb, git, Android Studio, VS Code, the Gradle wrapper)
// on Windows, macOS (Apple Silicon and Intel), and Linux, behind tools.detect, build.start, and util.run.  Pure: every
// file-system and PATH read goes through the injected ToolProbe, and the platform is a parameter, so `node --test` can
// check the macOS search on Windows and the other way round (tests/toolPaths.test.mjs).  No electron import.
//
// macOS notes:
// - Apps started from the Dock or Finder do not get the shell's PATH (they get /usr/bin:/bin:/usr/sbin:/sbin), so the
//   Homebrew and /usr/local bin folders are added when searching and when spawning tools (toolSearchDirs, toolEnv).
// - /usr/bin/git is a stub when the Xcode Command Line Tools are missing: running it opens an install dialog.  findGit
//   skips it unless `xcode-select -p` names a developer folder that has git.
import path from 'node:path';

export interface ToolProbe {
  platform: string; // process.platform
  env: Record<string, string | undefined>;
  home: string;
  /** true when a file or folder exists. */
  exists(p: string): boolean;
  isDir(p: string): boolean;
  /** Full paths of the sub-folders of a folder; [] when it is missing or unreadable. */
  listDirs(p: string): string[];
  /** Every match for an executable on the tool search path (toolSearchDirs order); [] when none. */
  whichAll(name: string): string[];
}

/** A JDK folder to check and where it came from (the label shown next to the version). */
export type JdkCandidate = [dir: string, source: string];

const pathFor = (platform: string) => (platform === 'win32' ? path.win32 : path.posix);
const which = (probe: ToolProbe, name: string): string | null => probe.whichAll(name)[0] ?? null;

// ---------------------------------------------------------------- PATH

/** Bin folders a macOS app started from the Dock does not inherit: Homebrew (Apple Silicon, then Intel) and MacPorts. */
export const MAC_EXTRA_BIN_DIRS = ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/opt/local/bin'];

/** The PATH variable's name in env ('Path' on some Windows set-ups). */
export function pathKeyOf(env: Record<string, string | undefined>): string {
  return Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
}

const MAC_SYSTEM_BIN_DIRS = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];

/**
 * The folders to search for a tool, in order: PATH as is on Windows and Linux.  On macOS the Homebrew and /usr/local
 * folders PATH lacks go just before the first system folder (/usr/bin and the like), where a login shell's
 * `brew shellenv` puts them, so Homebrew's git wins over Apple's stub and a folder put first (a JDK's bin) stays first.
 */
export function toolSearchDirs(platform: string, env: Record<string, string | undefined>): string[] {
  const raw = platform === 'win32' ? env.PATH || env.Path || '' : (env[pathKeyOf(env)] ?? '');
  const dirs = raw.split(platform === 'win32' ? ';' : ':').filter(Boolean);
  if (platform !== 'darwin') return dirs;
  const missing = MAC_EXTRA_BIN_DIRS.filter((d) => !dirs.includes(d));
  const sys = dirs.findIndex((d) => MAC_SYSTEM_BIN_DIRS.includes(d));
  const at = sys < 0 ? dirs.length : sys;
  return [...dirs.slice(0, at), ...missing, ...dirs.slice(at)];
}

/** The environment to spawn tools with: unchanged except on macOS, where PATH gets the folders toolSearchDirs adds. */
export function toolEnv<E extends Record<string, string | undefined>>(platform: string, env: E): E {
  if (platform !== 'darwin') return env;
  const key = pathKeyOf(env);
  const joined = toolSearchDirs(platform, env).join(':');
  return joined === env[key] ? env : { ...env, [key]: joined };
}

/**
 * Every executable named `name` on the search path.  Windows tries each PATHEXT extension and strips quotes around a
 * folder.  `runnable` says whether a path is a file Kinetic can run.
 */
export function findOnPath(name: string, platform: string, env: Record<string, string | undefined>, runnable: (p: string) => boolean): string[] {
  const p = pathFor(platform);
  const exts = platform === 'win32' ? (env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').map((e) => e.toLowerCase()) : [''];
  const out: string[] = [];
  for (const d of toolSearchDirs(platform, env)) {
    for (const e of exts) {
      const f = p.join(d.replace(/^"|"$/g, ''), name + e);
      if (!out.includes(f) && runnable(f)) out.push(f);
    }
  }
  return out;
}

// ---------------------------------------------------------------- JDK

/** The vendor label for a macOS JDK bundle folder (temurin-17.jdk → Adoptium), matching the Windows labels. */
export function macJdkVendor(bundle: string): string {
  const n = bundle.toLowerCase();
  if (/temurin|adoptopenjdk|adoptium/.test(n)) return 'Adoptium';
  if (/zulu/.test(n)) return 'Zulu';
  if (/corretto/.test(n)) return 'Corretto';
  if (/microsoft/.test(n)) return 'Microsoft';
  if (/^jdk-?\d|^jdk1\.|oracle/.test(n)) return 'Oracle';
  return 'System';
}

/**
 * The JDK homes in `/usr/libexec/java_home -V` output (printed on stderr), for example
 * `    17.0.9 (arm64) "Eclipse Adoptium" - "OpenJDK 17.0.9" /Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home`
 * or the older `    1.8.0_292, x86_64:	"AdoptOpenJDK 8"	/Library/...`.  The unindented default line repeats one of them.
 */
export function parseJavaHomeList(out: string): string[] {
  const homes: string[] = [];
  for (const line of out.split(/\r?\n/)) {
    const m = /^\s+\S.*?"\s+(\/.+?)\s*$/.exec(line) ?? /^\s+\d[\w.+-]*,?\s.*?\s(\/.+?)\s*$/.exec(line);
    if (m && !homes.includes(m[1])) homes.push(m[1]);
  }
  return homes;
}

/** The macOS folders whose bundles `java_home` lists; running it is only worth it when one of them has a bundle. */
export function macJvmRoots(home: string): string[] {
  return ['/Library/Java/JavaVirtualMachines', path.posix.join(home, 'Library', 'Java', 'JavaVirtualMachines')];
}

/** Homebrew's OpenJDK homes (keg-only formulas, so not on PATH), Apple Silicon prefix first. */
export function homebrewJdkHomes(): string[] {
  const out: string[] = [];
  for (const prefix of ['/opt/homebrew', '/usr/local']) {
    for (const f of ['openjdk@17', 'openjdk@21', 'openjdk']) out.push(path.posix.join(prefix, 'opt', f, 'libexec', 'openjdk.jdk', 'Contents', 'Home'));
  }
  return out;
}

/**
 * Every place a JDK may be, in search order (the first source wins when two candidates are the same folder).
 * `javaHomeList`: homes from parseJavaHomeList (macOS).  `javaOnPath`: the real folder of `java` on PATH, two levels up
 * from the binary.
 */
export function jdkCandidates(probe: ToolProbe, extra: { javaHomeList?: string[]; javaOnPath?: string | null } = {}): JdkCandidate[] {
  const { platform, env, home } = probe;
  const p = pathFor(platform);
  const cands: JdkCandidate[] = [];
  const add = (dir: string, source: string) => cands.push([dir, source]);
  if (platform === 'win32') {
    const pf = [env.ProgramFiles || 'C:\\Program Files', env['ProgramFiles(x86)']].filter(Boolean) as string[];
    for (const r of pf) {
      for (const d of probe.listDirs(p.join(r, 'Eclipse Adoptium'))) add(d, 'Adoptium');
      for (const d of probe.listDirs(p.join(r, 'Microsoft')).filter((d) => /jdk-/i.test(p.basename(d)))) add(d, 'Microsoft');
      for (const d of probe.listDirs(p.join(r, 'Zulu'))) add(d, 'Zulu');
      for (const d of probe.listDirs(p.join(r, 'Amazon Corretto'))) add(d, 'Corretto');
      for (const d of probe.listDirs(p.join(r, 'Java'))) add(d, 'Oracle');
    }
  } else if (platform === 'darwin') {
    for (const root of macJvmRoots(home)) for (const d of probe.listDirs(root)) add(p.join(d, 'Contents', 'Home'), macJdkVendor(p.basename(d)));
    for (const h of extra.javaHomeList ?? []) {
      const bundle = /([^/]+\.jdk)\/Contents\/Home\/?$/i.exec(h);
      add(h, bundle ? macJdkVendor(bundle[1]) : 'System');
    }
    for (const h of homebrewJdkHomes()) add(h, 'Homebrew');
  } else {
    for (const d of probe.listDirs('/usr/lib/jvm')) add(d, 'System');
  }
  if (env.JAVA_HOME) add(env.JAVA_HOME, 'JAVA_HOME');
  if (extra.javaOnPath) add(extra.javaOnPath, 'PATH');
  for (const d of probe.listDirs(p.join(home, '.gradle', 'jdks'))) {
    // Toolchain folders sometimes nest the JDK one level deeper; macOS downloads keep the bundle's Contents/Home.
    add(d, 'Gradle toolchain');
    if (platform === 'darwin') add(p.join(d, 'Contents', 'Home'), 'Gradle toolchain');
    for (const sub of probe.listDirs(d)) {
      add(sub, 'Gradle toolchain');
      if (platform === 'darwin') add(p.join(sub, 'Contents', 'Home'), 'Gradle toolchain');
    }
  }
  for (const s of androidStudioDirs(probe)) for (const j of studioJdkDirs(platform, s)) add(j, 'Android Studio');
  return cands;
}

// ---------------------------------------------------------------- Android Studio, VS Code

/** Android Studio installs (folders on Windows and Linux, .app bundles on macOS), the plain "Android Studio" first. */
export function androidStudioDirs(probe: ToolProbe): string[] {
  const { platform, env, home } = probe;
  const p = pathFor(platform);
  const byName = (a: string, b: string) => p.basename(a).length - p.basename(b).length || a.localeCompare(b);
  if (platform === 'win32') {
    const roots = [p.join(env.ProgramFiles || 'C:\\Program Files', 'Android'), p.join(env.LOCALAPPDATA || '', 'Programs')];
    const out: string[] = [];
    for (const r of roots) out.push(...probe.listDirs(r).filter((d) => /^Android Studio/i.test(p.basename(d))));
    return out.sort(byName);
  }
  if (platform === 'darwin') {
    const out: string[] = [];
    for (const r of ['/Applications', p.join(home, 'Applications')]) out.push(...probe.listDirs(r).filter((d) => /^Android Studio.*\.app$/i.test(p.basename(d))));
    return out.sort(byName);
  }
  return ['/opt/android-studio', p.join(home, 'android-studio')].filter((d) => probe.isDir(d));
}

/** The JDK bundled with an Android Studio install (JBR; older versions called it jre). */
export function studioJdkDirs(platform: string, studio: string): string[] {
  const p = pathFor(platform);
  if (platform === 'darwin') {
    return [p.join(studio, 'Contents', 'jbr', 'Contents', 'Home'), p.join(studio, 'Contents', 'jre', 'Contents', 'Home'), p.join(studio, 'Contents', 'jre', 'jdk', 'Contents', 'Home')];
  }
  return [p.join(studio, 'jbr')];
}

/** What tools.openInAndroidStudio starts: studio64.exe, the .app bundle (through `open -a`), or studio.sh. */
export function findAndroidStudio(probe: ToolProbe): string | null {
  const p = pathFor(probe.platform);
  for (const d of androidStudioDirs(probe)) {
    const exe = probe.platform === 'win32' ? p.join(d, 'bin', 'studio64.exe') : probe.platform === 'darwin' ? d : p.join(d, 'bin', 'studio.sh');
    if (probe.exists(exe)) return exe;
  }
  return null;
}

/**
 * VS Code: Code.exe on Windows; on macOS the Visual Studio Code.app bundle (opened with `open -a`), else the `code`
 * command (a link into the bundle is followed back to it); elsewhere the `code` command.
 */
export function findVsCode(probe: ToolProbe, realpath: (p: string) => string = (x) => x): string | null {
  const { platform, env, home } = probe;
  const p = pathFor(platform);
  if (platform === 'win32') {
    const cli = which(probe, 'code');
    if (cli) {
      const exe = p.join(p.dirname(p.dirname(cli)), 'Code.exe');
      if (probe.exists(exe)) return exe;
    }
    for (const f of [p.join(env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe'), p.join(env.ProgramFiles || 'C:\\Program Files', 'Microsoft VS Code', 'Code.exe')]) {
      if (probe.exists(f)) return f;
    }
    return null;
  }
  if (platform === 'darwin') {
    for (const app of ['/Applications/Visual Studio Code.app', p.join(home, 'Applications', 'Visual Studio Code.app')]) if (probe.isDir(app)) return app;
    const cli = which(probe, 'code');
    if (!cli) return null;
    let real = cli;
    try {
      real = realpath(cli);
    } catch {
      /* keep */
    }
    const bundle = /^(.*?\.app)(?:\/|$)/i.exec(real);
    return bundle && probe.isDir(bundle[1]) ? bundle[1] : cli;
  }
  return which(probe, 'code');
}

// ---------------------------------------------------------------- Android SDK and adb

/** Android SDK folders in search order: the environment, the project's local.properties, then the usual installs. */
export function sdkCandidates(probe: ToolProbe, localPropertiesSdk: string | null): string[] {
  const { platform, env, home } = probe;
  const p = pathFor(platform);
  const cands = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, localPropertiesSdk];
  if (platform === 'win32') cands.push(p.join(env.LOCALAPPDATA || '', 'Android', 'Sdk'));
  else if (platform === 'darwin') {
    cands.push(
      p.join(home, 'Library', 'Android', 'sdk'),
      // Homebrew casks: android-commandlinetools (an SDK root) and the old android-sdk.
      '/opt/homebrew/share/android-commandlinetools',
      '/usr/local/share/android-commandlinetools',
      '/usr/local/share/android-sdk',
    );
  } else cands.push(p.join(home, 'Android', 'Sdk'));
  return cands.filter((c): c is string => !!c);
}

export function findAndroidSdk(probe: ToolProbe, localPropertiesSdk: string | null): string | null {
  return sdkCandidates(probe, localPropertiesSdk).find((c) => probe.isDir(c)) ?? null;
}

/**
 * adb: the SDK's platform-tools first, then PATH (on macOS this includes Homebrew's bin, where
 * `brew install --cask android-platform-tools` links it).
 */
export function findAdb(probe: ToolProbe, sdk: string | null): string | null {
  const p = pathFor(probe.platform);
  const name = probe.platform === 'win32' ? 'adb.exe' : 'adb';
  if (sdk && probe.exists(p.join(sdk, 'platform-tools', name))) return p.join(sdk, 'platform-tools', name);
  return which(probe, 'adb');
}

/**
 * Where Kinetic looks for adb and how to get it, in one paragraph (Settings > Network > Connect over, and the USB
 * connection's error when adb is missing).  The same order as findAdb: the SDK's platform-tools, then PATH.
 */
export function adbHelpText(platform: string): string {
  const sdk =
    platform === 'win32'
      ? 'ANDROID_HOME, ANDROID_SDK_ROOT, or %LOCALAPPDATA%\\Android\\Sdk'
      : platform === 'darwin'
        ? 'ANDROID_HOME, ANDROID_SDK_ROOT, or ~/Library/Android/sdk'
        : 'ANDROID_HOME, ANDROID_SDK_ROOT, or ~/Android/Sdk';
  const get =
    platform === 'darwin'
      ? 'Install Android Studio and open it once (it installs the platform-tools), or run brew install --cask android-platform-tools.'
      : "Install Android Studio and open it once (it installs the platform-tools), or download Google's SDK Platform-Tools and add its folder to PATH.";
  return `Kinetic looks for adb in the Android SDK's platform-tools folder (${sdk}), then on PATH. ${get} Then press Refresh in Settings > Network (restart Kinetic after changing PATH).`;
}

// ---------------------------------------------------------------- git

/** Shown when the only git on a Mac is Apple's stub (running it would open the Command Line Tools installer). */
export const MAC_GIT_HINT =
  'Git is not installed. On a Mac, open Terminal and run xcode-select --install to install the Xcode Command Line Tools (they include Git), or install Git with Homebrew (brew install git). Then press Refresh on Code & Deploy.';
export const GIT_MISSING = 'Git was not found. Install Git, then press Refresh on Code & Deploy.';

export interface GitFound {
  path: string | null;
  /** macOS: only Apple's /usr/bin/git stub was found and the Xcode Command Line Tools are not installed. */
  needsCommandLineTools: boolean;
}

/** The output of `xcode-select -p` (exit code 0) as a folder, else null. */
export function parseXcodeSelect(status: number | null, stdout: string | null | undefined): string | null {
  const dir = status === 0 ? (stdout ?? '').trim().split(/\r?\n/)[0]?.trim() : '';
  return dir && dir.startsWith('/') ? dir : null;
}

/**
 * git on the search path.  On macOS /usr/bin/git counts only when the developer folder from `xcode-select -p`
 * (asked lazily, only when /usr/bin/git is reached) has its own usr/bin/git.
 */
export function findGit(probe: ToolProbe, xcodeDeveloperDir: () => string | null): GitFound {
  const hits = probe.whichAll('git');
  if (probe.platform !== 'darwin') return { path: hits[0] ?? null, needsCommandLineTools: false };
  let clt: boolean | null = null;
  const cltOk = () => {
    if (clt === null) {
      const dir = xcodeDeveloperDir();
      clt = !!dir && probe.exists(path.posix.join(dir, 'usr', 'bin', 'git'));
    }
    return clt;
  };
  for (const h of hits) {
    if (h === '/usr/bin/git' && !cltOk()) continue;
    return { path: h, needsCommandLineTools: false };
  }
  return { path: null, needsCommandLineTools: hits.includes('/usr/bin/git') || probe.exists('/usr/bin/git') };
}

/** A `git` that fails at once, put first on Gradle's PATH on a Mac with no usable git (see gradleGitDir). */
export const NO_GIT_SCRIPT = '#!/bin/sh\n# Kinetic: no git on this Mac; keeps Gradle from starting Apple\'s /usr/bin/git stub.\nexit 1\n';

/**
 * macOS: the folder to put first on Gradle's PATH so the build (kinetic.gradle runs `git rev-parse HEAD`) uses the git
 * findGit chose and never Apple's /usr/bin/git stub, which opens the Command Line Tools installer.  The git's own
 * folder when there is one outside /usr/bin, `noGitDir` (holding NO_GIT_SCRIPT) when there is none, and null when
 * nothing is needed (not macOS, or /usr/bin/git is the real git from the Command Line Tools).
 */
export function gradleGitDir(platform: string, gitPath: string | null, noGitDir: string): string | null {
  if (platform !== 'darwin') return null;
  if (!gitPath) return noGitDir;
  const dir = path.posix.dirname(gitPath);
  return dir === '/usr/bin' ? null : dir;
}

// ---------------------------------------------------------------- Gradle wrapper

export interface GradleLaunch {
  cmd: string;
  /** Arguments before the Gradle task and flags. */
  args: string[];
  /** How the command is shown in the build banner. */
  shown: string;
  /** An extra banner line explaining a workaround, when one was needed. */
  note?: string;
}

/**
 * How to start a project's Gradle wrapper (never through a shell that parses the arguments):
 * - Windows: cmd.exe runs .\gradlew.bat (a .bat file needs it).
 * - macOS and Linux: ./gradlew; when it lost its executable bit (a zip download or a USB copy) /bin/sh runs it, so the
 *   project is not changed; when it has Windows line endings (CRLF, which /bin/sh cannot read) the JDK runs the
 *   wrapper jar directly, the same command gradlew would run.
 */
export function gradleLaunch(o: {
  platform: string;
  dir: string;
  jdk: string;
  comspec?: string;
  wrapperRunnable: boolean;
  wrapperHasCrlf: boolean;
  wrapperJarExists: boolean;
}): GradleLaunch {
  const p = pathFor(o.platform);
  if (o.platform === 'win32') {
    // An explicit .\ because cmd.exe may be told not to search the current folder (NoDefaultCurrentDirectoryInExePath).
    return { cmd: o.comspec || 'cmd.exe', args: ['/d', '/c', '.\\gradlew.bat'], shown: 'gradlew.bat' };
  }
  const wrapper = p.join(o.dir, 'gradlew');
  if (o.wrapperHasCrlf && o.wrapperJarExists) {
    return {
      cmd: p.join(o.jdk, 'bin', 'java'),
      args: ['-Xmx64m', '-Xms64m', '-Dorg.gradle.appname=gradlew', '-classpath', p.join(o.dir, 'gradle', 'wrapper', 'gradle-wrapper.jar'), 'org.gradle.wrapper.GradleWrapperMain'],
      shown: './gradlew',
      note: '  gradlew has Windows line endings, so Kinetic starts the Gradle wrapper with Java directly.',
    };
  }
  if (o.wrapperRunnable) return { cmd: wrapper, args: [], shown: './gradlew' };
  return {
    cmd: '/bin/sh',
    args: [wrapper],
    shown: 'sh ./gradlew',
    note: '  gradlew is not marked executable (common after a zip download or a USB copy), so Kinetic runs it with /bin/sh. To fix it, run chmod +x gradlew in the project folder.',
  };
}
