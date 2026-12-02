/**
 * IPC contract between the renderer (React UI) and the Electron main process.
 * The preload script exposes a generic bridge: window.kineticNative = { invoke(channel, ...args), on(channel, cb) }.
 * src/lib/ipc.ts wraps it in the typed `native` object below.  electron/ipc/*.ts implement every channel.
 * Keep method names == channel names (e.g. native.git.branches(dir) -> channel "git.branches").
 */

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
  androidStudio: string | null; // path to studio64.exe
  vscode: string | null;
  /** REV Hardware Client executable, when installed. */
  revHardwareClient?: string | null;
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

export interface GitCommit { hash: string; subject: string; date: string; author: string }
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
export interface AdbDevice { serial: string; state: string; model?: string; transport: 'usb' | 'wifi' }

export interface TunableChange {
  className: string; // JVM class name, e.g. org.firstinspires.ftc.teamcode.RobotConstants$Shooter
  field: string;
  type: string; // TunableType
  value: unknown;
}
export interface SourceEdit {
  file: string; // absolute path
  field: string;
  className: string;
  line: number; // 1-based
  before: string; // the original declaration line(s)
  after: string;
  ok: boolean;
  error?: string;
  /** ok, but worth showing (e.g. "2 comment(s) between rows were dropped", an expression replaced by a literal). */
  warning?: string;
  /** ok, and the source already holds this value: nothing is written for this field. */
  unchanged?: boolean;
}
export interface FieldDoc { className: string; field: string; doc: string; marker?: string; file: string; line: number }

/** A file-type filter for the open and save dialogs. */
export interface FileFilter { name: string; extensions: string[] }

export interface LayoutFileInfo { name: string; file: string; modified: number }
export interface RecordingInfo { name: string; file: string; size: number; modified: number }

export interface KineticNativeApi {
  app: {
    info(): Promise<AppInfo>;
    getSettings(): Promise<Record<string, unknown>>;
    setSettings(patch: Record<string, unknown>): Promise<Record<string, unknown>>;
    checkInternet(): Promise<boolean>;
  };
  dialog: {
    openFolder(title?: string, defaultPath?: string): Promise<string | null>;
    openFile(title?: string, filters?: FileFilter[]): Promise<string | null>;
    saveFile(title?: string, defaultName?: string, filters?: FileFilter[]): Promise<string | null>;
  };
  fs: {
    readText(path: string): Promise<string>;
    writeText(path: string, text: string): Promise<void>;
    exists(path: string): Promise<boolean>;
    listDir(path: string): Promise<{ name: string; dir: boolean }[]>;
    findFiles(dir: string, pattern: string): Promise<string[]>; // glob-ish: '*.md' searched recursively, skips build/.git/node_modules
    /** Size and modification time (ms) of a file or folder, or null when it does not exist. */
    stat(path: string): Promise<{ size: number; modified: number; dir: boolean } | null>;
  };
  shell: {
    openExternal(url: string): Promise<void>;
    openPath(path: string): Promise<string>;
    showItemInFolder(path: string): Promise<void>;
  };
  tools: {
    detect(): Promise<ToolsInfo>;
    openInAndroidStudio(dir: string): Promise<CommandResult>;
    openInVSCode(dir: string): Promise<CommandResult>;
  };
  project: {
    info(dir: string): Promise<ProjectInfo>;
    installKinetic(dir: string): Promise<CommandResult>; // copies com/kinetic + kinetic.gradle into TeamCode and applies it
  };
  git: {
    branches(dir: string): Promise<GitBranch[]>;
    checkout(dir: string, branch: string): Promise<CommandResult>;
    fetch(dir: string): Promise<CommandResult>;
    pull(dir: string): Promise<CommandResult>;
    clone(url: string, parentDir: string, branch?: string): Promise<ProcHandle>;
    log(dir: string, n?: number): Promise<GitCommit[]>;
    diff(dir: string): Promise<string>;
    commit(dir: string, message: string, files?: string[]): Promise<CommandResult>;
  };
  build: {
    start(opts: BuildOptions): Promise<ProcHandle>;
    apkPath(dir: string): Promise<string | null>; // TeamCode/build/outputs/apk/debug/TeamCode-debug.apk if it exists
  };
  adb: {
    devices(): Promise<AdbDevice[]>;
    connect(host: string): Promise<CommandResult>; // host[:port], default port 5555
    disconnect(host?: string): Promise<CommandResult>;
    install(apk: string, serial?: string): Promise<ProcHandle>;
    restartRobotApp(serial?: string): Promise<CommandResult>;
    pull(remote: string, local: string, serial?: string): Promise<CommandResult>;
    shell(cmd: string, serial?: string): Promise<CommandResult>;
  };
  proc: {
    kill(id: string): Promise<void>;
  };
  robot: {
    /** Downloads http://host:port/api/source.zip and extracts it into destDir; returns the folder written. */
    downloadSource(host: string, port: number, destDir: string): Promise<{ dir: string; build: unknown }>;
    /**
     * downloadSource, then makes the folder buildable when the zip holds only TeamCode sources: copies the Gradle
     * wrapper, settings, FtcRobotController, and the rest of templateProjectDir (not .git, build outputs, or TeamCode/src/main).
     */
    downloadSourceAsProject(
      host: string,
      port: number,
      destDir: string,
      templateProjectDir: string,
    ): Promise<{ dir: string; build: unknown; buildable: boolean }>;
    downloadRobotLog(host: string, port: number, destFile: string): Promise<string>;
  };
  source: {
    /** dryRun=true: compute the edits without writing.  Finds each class's .java under projectDir/TeamCode/src/main/java. */
    writeTunables(projectDir: string, changes: TunableChange[], dryRun: boolean): Promise<SourceEdit[]>;
    fieldDocs(projectDir: string, classNames: string[]): Promise<FieldDoc[]>;
  };
  layouts: {
    list(): Promise<LayoutFileInfo[]>;
    load(name: string): Promise<unknown | null>;
    save(name: string, data: unknown): Promise<void>;
    remove(name: string): Promise<void>;
  };
  recorder: {
    start(name?: string): Promise<{ file: string }>;
    append(lines: string[]): Promise<void>; // JSONL lines
    stop(): Promise<{ file: string; bytes: number } | null>;
    list(): Promise<RecordingInfo[]>;
    read(file: string): Promise<string>;
  };
  /** Auto Builder files in a project folder (see the "Auto Builder" section below). */
  autos: {
    /** <projectDir>/TeamCode/src/main/assets/kinetic (not created). */
    projectRoot(projectDir: string): Promise<AutoRootInfo>;
    /** Folder dialog; the chosen folder becomes an allowed root (saved in the app setting autoBuilderFolders). */
    chooseFolder(defaultPath?: string): Promise<string | null>;
    /** kinetic.project.json, paths/*.kpath, autos/*.kauto with valid names; [] when the folder does not exist. */
    list(root: string): Promise<AutoFileEntry[]>;
    read(root: string, relPath: string): Promise<string>;
    /** Creates folders; text must be a JSON object with version 1, at most AUTO_FILE_MAX_BYTES; atomic. */
    write(root: string, relPath: string, text: string): Promise<AutoFileEntry>;
    /** Moves the file to the OS trash. */
    remove(root: string, relPath: string): Promise<void>;
    /** Fails when toRel exists. */
    rename(root: string, fromRel: string, toRel: string): Promise<AutoFileEntry>;
  };
  /** Auto-update from GitHub Releases (see the "Auto-update" section below).  The renderer never talks to GitHub. */
  update: {
    /** The current state; the same object 'update.state' events push on every change. */
    status(): Promise<UpdateStatus>;
    /** Checks now (Settings > About "Check for updates").  Errors show in the state, never thrown. */
    checkNow(): Promise<UpdateStatus>;
    /** Downloads the available update (when "Download updates automatically" is off). */
    download(): Promise<UpdateStatus>;
    /** Quits, installs the downloaded update silently, and starts the new version. */
    restartAndInstall(): Promise<void>;
    /** Opens the GitHub release page of `version` (or the list of all releases) in the system browser. */
    openReleasePage(version?: string): Promise<void>;
    /** Saves the update settings (app settings updateAutoDownload / updateBeta) and applies them at once. */
    setOptions(opts: { autoDownload?: boolean; allowPrerelease?: boolean }): Promise<UpdateStatus>;
    /** Marks the one-time "Updated to X" notice as shown. */
    ackWhatsNew(): Promise<void>;
    /** Robot library version bundled with the app and the one installed in projectDir (when given). */
    libraryVersions(projectDir?: string): Promise<LibraryVersions>;
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Auto-update.  electron/updater.ts drives electron-updater (GitHub provider XrxcGH/Kinetic-Dashboard, or the generic
// provider at KINETIC_UPDATE_URL for local tests).  Checks 10 s after start and every 4 hours; quiet when offline or
// rate-limited.  shell/update/* shows the status-bar chip, the "ready" prompt, and the "what's new" toast.
// ---------------------------------------------------------------------------------------------------------------

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'available'; version: string; notes: string; date: string | null }
  | { kind: 'notAvailable'; version: string }
  | { kind: 'downloading'; version: string; percent: number; bytesPerSecond: number; transferred: number; total: number }
  | { kind: 'downloaded'; version: string; notes: string; date: string | null }
  | { kind: 'error'; message: string };

/** Shown once after the app restarted into a newer version. */
export interface WhatsNewInfo {
  from: string;
  version: string;
  /** Release notes saved when the update was downloaded (markdown or GitHub's HTML); '' when unknown. */
  notes: string;
  url: string;
}

export interface UpdateStatus {
  state: UpdateState;
  currentVersion: string;
  /** false in development builds and in copies that were not installed with the installer. */
  supported: boolean;
  unsupportedReason: string | null;
  /** Time (ms since the epoch) of the last finished check, or null. */
  lastChecked: number | null;
  autoDownload: boolean;
  allowPrerelease: boolean;
  /** "github:XrxcGH/Kinetic-Dashboard" or the KINETIC_UPDATE_URL override. */
  feed: string;
  /** The updater's log file (userData/logs/updater.log). */
  logFile: string;
  whatsNew: WhatsNewInfo | null;
}

export interface LibraryVersions {
  /** KineticCore.VERSION of the robot library this app installs (null when it cannot be read). */
  bundled: string | null;
  /** KineticCore.VERSION in <projectDir>/TeamCode/src/main/java/com/kinetic (null when not installed or unknown). */
  project: string | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Auto Builder.  root = an absolute folder that ends with TeamCode/src/main/assets/kinetic, or one chosen with
// autos.chooseFolder.  relPath = "kinetic.project.json" | "paths/<name>.kpath" | "autos/<name>.kauto"
// (isValidAutoPath in shared/protocol.ts).  Files outside the root (.., symlinks) are refused.
// ---------------------------------------------------------------------------------------------------------------

export interface AutoRootInfo {
  root: string;
  exists: boolean;
  projectDir: string | null;
}
export interface AutoFileEntry {
  path: string; // relative, forward slashes
  size: number;
  mtime: number; // ms since the epoch
  hash: string; // autoFileHash (FNV-1a 32) of the bytes
}

/** Events pushed from main to renderer. */
export interface KineticNativeEvents {
  'proc.output': ProcOutputEvent;
  'proc.exit': ProcExitEvent;
  'update.state': UpdateStatus;
}
