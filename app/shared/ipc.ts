/**
 * IPC contract between the renderer (React UI) and the Electron main process.
 * The preload script exposes a generic bridge: window.kineticNative = { invoke(channel, ...args), on(channel, cb) }.
 * src/lib/ipc.ts wraps it in the typed `native` object below.  electron/ipc/*.ts implement every channel.
 * Keep method names == channel names (e.g. native.git.branches(dir) -> channel "git.branches").
 */

import type { FrameMode, WindowKeyAction } from './titlebar';
import type { DsSide } from './windowFit';

export type { FrameMode, WindowKeyAction } from './titlebar';
export type { DsSide } from './windowFit';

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
    /**
     * settings.json (userData).  Keys main reads itself (renderer code writes them with useAppSetting, batched every
     * 250 ms; call flushAppSettings() first when main must see a change at once, or pass the values explicitly):
     *   titleBarStyle: 'custom' | 'native' (default 'custom'): the custom title bar or the Windows frame; after a restart.
     *   uiScale: number (default 1): mirror of the renderer's UI scale, so main sizes the title bar overlay before load.
     *   fitBesideDs: boolean (default false): fit the window beside the FTC Driver Station at every start.
     *   dsDockSide: DsSide (default 'right'): where the space for the Driver Station is.
     *   dsDockSize: number, DIPs (480 for left or right, 260 for bottom; 200..1200): how much space to leave.
     *   rememberWindow: boolean: restore the window position and size at start.
     */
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
    /** Absolute path; Uint8Array only; at most 64 MB; creates the folder; writes a temporary file, then renames it. */
    writeBinary(path: string, data: Uint8Array): Promise<void>;
  };
  clipboard: {
    /** Puts a PNG image on the clipboard (PNG signature checked; at most 64 MB). */
    writePng(data: Uint8Array): Promise<void>;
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
    /** Starts the installed REV Hardware Client (RHC2 preferred); fails when none is found. */
    openRevHardwareClient(): Promise<CommandResult>;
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
    /** Best-effort scan of the TeamCode sources for gamepad uses (Controllers page suggestions); [] when none. */
    scanControls(projectDir: string): Promise<ControlScanHit[]>;
  };
  /**
   * The Controllers page's project copy: <projectDir>/TeamCode/src/main/assets/kinetic/controls.json
   * (KINETIC_ASSETS_SEGMENTS + CONTROLS_FILE in shared/names.ts).  Text is a ControlsProjectFile JSON, at most
   * CONTROLS_FILE_MAX_BYTES.  Paths outside the project folder (.., symlinks) are refused.
   */
  controls: {
    /** Where the file is (whether or not it exists); nothing is created. */
    projectFile(projectDir: string): Promise<ControlsFileInfo>;
    /** The file's text, hash (autoFileHash), and modification time, or null when it does not exist. */
    read(projectDir: string): Promise<ControlsFileRead | null>;
    /**
     * dryRun: returns before and after without writing.  Otherwise copies the old file to
     * controls.json + CONTROLS_BACKUP_SUFFIX, then writes atomically.  stale = the file changed since baseHash (the hash
     * the dry run returned; null = the file did not exist), and nothing is written.
     */
    write(projectDir: string, text: string, opts: { dryRun: boolean; baseHash?: string | null }): Promise<ControlsWriteResult>;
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
  /** The app window and the custom title bar (TITLEBAR-SPEC section 6.5).  Every handler returns quietly without a window. */
  window: {
    state(): Promise<WindowState>;
    /**
     * Theme and overlay height (DIPs).  Main validates with sanitizeTitleBarRequest (shared/titlebar.ts): theme 'dark' or
     * 'light'; height finite, rounded, and clamped to 38..72, else 40.  Main picks the colors from TITLEBAR_COLORS (the
     * renderer never sends raw colors).  Stores the theme always; applies the overlay only when frame is 'overlay'.
     */
    setTitleBar(opts: { theme: 'dark' | 'light'; height: number }): Promise<void>;
    /** win.close() (the close-time bounds save and the quit cleanup run). */
    close(): Promise<void>;
    setFullScreen(on: boolean): Promise<void>;
    /** Runs an edit command on the focused field of the app page. */
    edit(cmd: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll'): Promise<void>;
    /** The app page's developer tools (also in packaged builds: Settings > Developer). */
    toggleDevTools(): Promise<void>;
    /** Reloads the app page; refused in packaged builds. */
    reload(): Promise<void>;
    /** Running builds, installs, and clones, as plain labels ("Gradle build"); nothing is stopped. */
    busy(): Promise<{ jobs: string[] }>;
    /** app.relaunch(), then app.quit(). */
    relaunch(): Promise<void>;
    /** Fits the window beside the Driver Station (settings fitBesideDs / dsDockSide / dsDockSize when opts is omitted). */
    fitBesideDs(opts?: { side?: DsSide; size?: number }): Promise<{ ok: boolean; reserve: number; clamped: boolean; tooSmall: boolean }>;
  };
}

/** The app window's frame and state ('window.state' events carry the same object). */
export interface WindowState {
  frame: FrameMode;
  maximized: boolean;
  fullScreen: boolean;
  focused: boolean;
}

// ---------------------------------------------------------------------------------------------------------------
// Controllers page (controls.json in the project, source scan).
// ---------------------------------------------------------------------------------------------------------------

/** One gamepad use found in the team's source by source.scanControls (a guess the user confirms). */
export interface ControlScanHit {
  opMode: string;
  file: string;
  line: number;
  snippet: string; // one line, at most 160 characters
  pad: 1 | 2 | null;
  control: string;
  with?: string[];
  mode: 'press' | 'hold' | 'toggle' | 'axis' | 'other';
  action: string; // '' when unknown
}
export interface ControlsFileInfo {
  file: string; // absolute path of controls.json
  exists: boolean;
}
export interface ControlsFileRead {
  text: string;
  hash: string; // autoFileHash of the bytes
  mtime: number; // ms since the epoch
}
export interface ControlsWriteResult {
  file: string;
  before: string | null; // the file's text now, null when it does not exist
  after: string; // the text that is (or would be) written
  hash: string; // autoFileHash of `after`
  baseHash: string | null; // autoFileHash of the file's bytes now (null = no file): pass it back as opts.baseHash
  written: boolean;
  stale: boolean; // the file changed since baseHash; nothing was written
  backup: string | null; // path of the backup copy, when one was made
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
  /**
   * true only when the folder holds an Auto Builder project: kinetic.project.json, a paths/ folder, or an autos/ folder.
   * The folder alone does not count (the Controllers page's controls.json also lives there).
   */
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
  'window.state': WindowState;
  /** The window started moving (open popovers close). */
  'window.moved': null;
  /** A shortcut pressed inside a robot web page (<webview>) that the app page handles. */
  'window.key': { action: WindowKeyAction };
}
