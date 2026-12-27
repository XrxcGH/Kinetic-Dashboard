// The app, its settings files, and the project folder: tools, git, processes, builds, and the file windows.

export interface AppInfo {
  version: string;
  platform: string;
  isPackaged: boolean;
  userDataDir: string;
  docsDir: string; // folder with the markdown docs shipped with the app
  robotLibDir: string; // folder with the robot library sources (com/kinetic/...) + kinetic.gradle
}

export interface JdkInfo {
  path: string; // JAVA_HOME folder
  version: string; // "17.0.19"
  major: number;
  source: string; // "JAVA_HOME", "Android Studio", "Adoptium", ...
}
export interface ToolsInfo {
  jdks: JdkInfo[];
  recommendedJdk: string | null; // path of the JDK to build FTC code with (prefers 17, then 21)
  androidSdk: string | null;
  adb: string | null;
  git: string | null;
  androidStudio: string | null; // studio64.exe on Windows, the Android Studio .app bundle on macOS, studio.sh on Linux
  vscode: string | null;
  /** REV Hardware Client program or shortcut, when installed (RHC2 preferred over the legacy RHC1). */
  revHardwareClient?: string | null;
  /** 2 for REV Hardware Client 2, 1 for the legacy client, null when none is installed. */
  revHardwareClientGeneration?: 1 | 2 | null;
}

export interface ProjectInfo {
  dir: string;
  isFtcProject: boolean; // has TeamCode + FtcRobotController + gradlew
  hasKinetic: boolean; // TeamCode/src/main/java/com/kinetic exists
  hasKineticGradle: boolean; // TeamCode/kinetic.gradle applied
  git: null | {
    branch: string;
    dirty: boolean;
    changedFiles: string[];
    remote: string | null;
    ahead: number;
    behind: number;
    lastCommit: GitCommit | null;
  };
}

/** merge: the commit has more than one parent (git.log and project.info only). */
export interface GitCommit { hash: string; subject: string; date: string; author: string; merge?: boolean }
/** Changes put aside with git stash: ref is stash@{n} (positional), hash the stash commit (what ref pointed at when listed). */
export interface GitStash { ref: string; hash: string; message: string; date: string }
export interface GitBranch { name: string; current: boolean; remote: boolean; lastCommitDate?: string }
export interface CommandResult { ok: boolean; code: number; stdout: string; stderr: string }

/** A long-running process (gradle build, adb install, git clone...).  Output arrives as 'proc.output' events. */
export interface ProcHandle { id: string }
export interface ProcOutputEvent { id: string; stream: 'stdout' | 'stderr' | 'info'; text: string }
export interface ProcExitEvent { id: string; code: number; ok: boolean }

export interface BuildOptions {
  dir: string; // project folder
  task?: string; // default ':TeamCode:assembleDebug'
  jdk?: string; // JAVA_HOME to use (default: tools.recommendedJdk)
  offline?: boolean; // gradle --offline (auto when the internet is unreachable)
  extraArgs?: string[];
}

/** git.status(dir, file?): the git state of a project folder or of one file in it (porcelain v1). */
export interface GitFileStatus {
  /** The folder is inside a git work tree (false: git is missing or this is not a repository). */
  repo: boolean;
  /** With a file: git tracks it.  Without: same as repo. */
  tracked: boolean;
  /** Uncommitted changes (the file's, or any in the work tree), untracked files included. */
  dirty: boolean;
  /** Changed paths, relative to the repository root, forward slashes. */
  files: string[];
}

/** A file-type filter for the open and save dialogs. */
export interface FileFilter { name: string; extensions: string[] }

export interface LayoutFileInfo { name: string; file: string; modified: number }
export interface RecordingInfo { name: string; file: string; size: number; modified: number }
