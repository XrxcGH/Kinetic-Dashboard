// The contract itself: every channel (KineticNativeApi) and every pushed event (KineticNativeEvents).
import type {
  AdvantageScopeExportOptions, AdvantageScopeExportResult, AdvantageScopeImportOptions, AdvantageScopeImportResult,
  CadCacheInfo, CadExportOptions, CadExportResult, CadImportOptions, CadJobResult, CadProgressEvent,
  OfficialFieldImportOptions, OfficialFieldImportResult, OfficialFieldInfo,
} from './cad.ts';
import type {
  AppInfo, BuildOptions, CommandResult, FileFilter, GitBranch, GitCommit, GitFileStatus, GitStash, LayoutFileInfo,
  ProcExitEvent, ProcHandle, ProcOutputEvent, ProjectInfo, RecordingInfo, ToolsInfo,
} from './project.ts';
import type { PageStorageChange } from './pageStorage.ts';
import type { VideoAppendResult, VideoFrameIndexEntry, VideoSidecarInfo } from './recorderVideo.ts';
import type { SimRunStart, SimRunStatus, SimulatorStatus } from './simulator.ts';
import type {
  ControlScanHit, ControlsFileInfo, ControlsFileRead, ControlsWriteResult, CreateFileResult, FieldDoc, SourceEdit,
  SourceWriteOptions, TargetEdit, TargetEditResult, TunableChange,
} from './source.ts';
import type { StatsEventsKeyStatus, StatsFetchRequest, StatsFetchResult } from './stats.ts';
import type { TemplateCreateRequest, TemplateCreateResult, TemplateInfo } from './template.ts';
import type {
  PedroAutoTuneState, PedroPorts, PedroRequestId, PedroServerMessage, PedroTuner, RrTuningFetchResult, RrTuningKind,
} from './tuningServers.ts';
import type { LibraryVersions, UpdateStatus } from './update.ts';
import type { AdbDevice, AdbFile, NetAdapter, UsbLinkInfo, UsbLinkStatus } from './usb.ts';
import type { AutoFileEntry, AutoRootInfo, CodeDraft, PracticeFileInfo, SeasonFileInfo } from './userFiles.ts';
import type { GuestDialog, PagePopup, WindowState } from './window.ts';
import type { DsSide } from '../windowFit.ts';
import type { FrameMode, WindowKeyAction } from '../titlebar.ts';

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
    /** After a damaged settings.json: fills in the settings it lost from the page's own copy.  Returns the settings. */
    restoreSettings(copy: Record<string, unknown>): Promise<Record<string, unknown>>;
    /** A sentence for the person when settings.json was damaged (said once), else null. */
    settingsProblem(): Promise<string | null>;
    /** A sentence for the person while settings.json cannot be read or written, else null.  Changes come as an event of the same name. */
    settingsSaveProblem(): Promise<string | null>;
    checkInternet(): Promise<boolean>;
  };
  pageStorage: {
    /** Changes of localStorage, for its copy in the app data folder (src/lib/storageCopy.ts). */
    save(change: PageStorageChange): Promise<void>;
    /** Whether the changes can be written to no file.  Changes come as an event of the same name. */
    saveProblem(): Promise<boolean>;
  };
  dialog: {
    openFolder(title?: string, defaultPath?: string): Promise<string | null>;
    openFile(title?: string, filters?: FileFilter[]): Promise<string | null>;
    saveFile(title?: string, defaultName?: string, filters?: FileFilter[]): Promise<string | null>;
    /** The page opens (true) or closed (false) a file input: STOP keeps working meanwhile, as with the ones above. */
    fileInput(open: boolean): Promise<void>;
  };
  fs: {
    readText(path: string): Promise<string>;
    /** keepEncoding: 	ext is an edit of the file there now; one that is not UTF-8 keeps its bytes, or the save is refused. */
    writeText(path: string, text: string, keepEncoding?: boolean): Promise<void>;
    exists(path: string): Promise<boolean>;
    listDir(path: string): Promise<{ name: string; dir: boolean }[]>;
    findFiles(dir: string, pattern: string): Promise<string[]>; // glob-ish: '*.md' searched recursively, skips build/.git/node_modules
    /** Size and modification time (ms) of a file or folder, or null when it does not exist. */
    stat(path: string): Promise<{ size: number; modified: number; dir: boolean } | null>;
    /** Absolute path; Uint8Array only; at most 64 MB; creates the folder; writes a temporary file, then renames it. */
    writeBinary(path: string, data: Uint8Array): Promise<void>;
    /** The bytes of a file (images in the Code Editor); fails above 32 MB. */
    readBinary(path: string): Promise<Uint8Array>;
    /** Renames or moves a file or folder; fails when the target exists. */
    rename(from: string, to: string): Promise<void>;
    /** Moves a file or folder to the Recycle Bin (never a permanent delete). */
    trash(path: string): Promise<void>;
    /** Creates a folder and its parents. */
    mkdir(path: string): Promise<void>;
    // --- fs.writeTemp --- (built in electron/ipc/files.ts)
    /**
     * Writes bytes to a temporary file named `name` (a plain file name: no folders and no path characters) under
     * os.tmpdir()/kinetic/<id of the data folder> and returns its absolute path (for example a .wpilog to open in AdvantageScope).  Uint8Array
     * only, at most 64 MB.  Kinetic removes that folder when the app quits.
     */
    writeTemp(name: string, bytes: Uint8Array): Promise<string>;
  };
  doc: {
    /**
     * Prints a complete HTML document (scripts off) to a PDF file.  baseDir resolves its relative links and images
     * (a Markdown file's folder).  US Letter, backgrounds printed.
     */
    htmlToPdf(html: string, outPath: string, baseDir?: string): Promise<void>;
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
    // --- tools.findAdvantageScope --- (built in electron/ipc/tools.ts)
    /** The installed AdvantageScope program (absolute path), or null when none is found. */
    findAdvantageScope(): Promise<string | null>;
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
    /** The last n commits of HEAD, or of ref (a branch) when given. */
    log(dir: string, n?: number, ref?: string): Promise<GitCommit[]>;
    /** Checks out one commit on its own (detached HEAD) to test an older version; branches stay as they are. */
    checkoutCommit(dir: string, hash: string): Promise<CommandResult>;
    /** How many commits only HEAD reaches (made while testing an older version); 0 on a branch. */
    unreachable(dir: string): Promise<number>;
    /**
     * A new commit that undoes `hash`; on a conflict it is aborted and nothing changes.  Refuses merge commits, a dirty
     * folder, and a revert or cherry-pick already in progress.
     */
    revert(dir: string, hash: string): Promise<CommandResult>;
    /** Creates a branch (from the current commit, or from `from`) and switches to it. */
    createBranch(dir: string, name: string, from?: string): Promise<CommandResult>;
    /** Puts uncommitted changes (new files too) aside. */
    stash(dir: string, message?: string): Promise<CommandResult>;
    stashList(dir: string): Promise<GitStash[]>;
    /**
     * Brings back put-aside changes (the newest, or ref stash@{n}).  With hash (GitStash.hash), refuses when ref no
     * longer points at that stash.  On a conflict nothing is brought back and the stash is kept.
     */
    stashPop(dir: string, ref?: string, hash?: string): Promise<CommandResult>;
    /** One commit's message, file list, and patch (at most 1 MB). */
    show(dir: string, hash: string): Promise<string>;
    diff(dir: string): Promise<string>;
    commit(dir: string, message: string, files?: string[]): Promise<CommandResult>;
    /**
     * Uncommitted changes in dir, or of one file (absolute, or relative to dir), so a writer can warn before it edits a
     * file with changes of the student's.  Never throws for a folder outside git: { repo: false, ... }.
     */
    status(dir: string, file?: string): Promise<GitFileStatus>;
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
    /**
     * The regular files in each device folder (one `ls -l` per folder, parsed by parseLsLong).  Every folder must pass
     * isDeviceLogDir (under /sdcard/, no ".."); a folder that does not exist lists nothing.  Throws on an adb error
     * (no device, unauthorized, offline).
     */
    listFiles(dirs: string[], serial?: string): Promise<AdbFile[]>;
    /**
     * Pulls one device file (isDevicePullPath: under /sdcard/, no "..") and returns the laptop path: destFile when given
     * (Save as…), else `<userData>/robot-logs/<usbDeviceFolder(serial)>/<usbLocalName(remote)>`.  Read-only on the device.
     */
    pullLog(remote: string, serial?: string, destFile?: string): Promise<string>;
  };
  usbLink: {
    /** adb (or where Kinetic looks for it) and the USB devices it lists.  Never throws; host-side adb only. */
    status(): Promise<UsbLinkStatus>;
    /**
     * Forwards each robot port of `robotPorts` on the device (serial, or pickUsbDevice without one) to a free port on
     * 127.0.0.1 (adb forward tcp:0 tcp:<port>), keeps the forwards that are still there, re-creates the ones adb dropped
     * (unplug), and removes Kinetic's forwards to any other device.  Resolves with every forward of the device.
     * Throws a sentence when there is no adb or no usable device.
     */
    open(serial: string | null, robotPorts: number[], controlHubOnly?: boolean): Promise<UsbLinkInfo>;
    /** Removes Kinetic's own forwards (adb forward --remove for each); other programs' forwards stay. */
    close(): Promise<void>;
    /** The laptop's IPv4 addresses, one per adapter address (os.networkInterfaces). */
    adapters(): Promise<NetAdapter[]>;
  };
  proc: {
    kill(id: string): Promise<void>;
  };
  robot: {
    /**
     * Downloads http://host:port/api/source.zip and extracts it into destDir; returns the folder written.  host and port
     * come from robotServerEndpoint (robot/store.ts), so a USB link uses its forward.  rcPort (every download here):
     * where the same host reaches the Robot Controller console, checked after a failed download to say the robot
     * library is missing; 0 skips that check, and leaving it out means 8080.
     */
    downloadSource(host: string, port: number, destDir: string, rcPort?: number): Promise<{ dir: string; build: unknown }>;
    /**
     * downloadSource, then makes the folder buildable when the zip holds only TeamCode sources: copies the Gradle
     * wrapper, settings, FtcRobotController, and the rest of templateProjectDir (not .git, build outputs, or TeamCode/src/main).
     */
    downloadSourceAsProject(
      host: string,
      port: number,
      destDir: string,
      templateProjectDir: string,
      rcPort?: number,
    ): Promise<{ dir: string; build: unknown; buildable: boolean }>;
    /**
     * Saves the robot log to destFile and returns its path: the tail (HTTP_ENDPOINTS.robotLog, last 512 KB), or with
     * `full` (pass hello.features.logsFull) the whole log (robotLogFull, at most its last 32 MB); a robot that answers
     * 404 for the whole log gets the tail.
     */
    downloadRobotLog(host: string, port: number, destFile: string, full?: boolean, rcPort?: number): Promise<string>;
    /** Saves one file of HTTP_ENDPOINTS.logsList (by its listed name: no folder, no "..") to destFile; returns destFile. */
    downloadRobotFile(host: string, port: number, name: string, destFile: string, rcPort?: number): Promise<string>;
  };
  source: {
    /**
     * dryRun=true: compute the edits without writing.  Finds each class's .java under projectDir/TeamCode/src/main/java;
     * a class with no .java file is looked up in the .kt files of TeamCode/src/main/java and TeamCode/src/main/kotlin.
     * A real write copies each changed file to `<file>.kinetic-bak` first (SourceEdit.backup).  opts.baseHashes: the
     * SourceEdit.baseHash values of the preview; a file that changed since then is not written (stale).
     */
    writeTunables(projectDir: string, changes: TunableChange[], dryRun: boolean, opts?: SourceWriteOptions): Promise<SourceEdit[]>;
    /**
     * Drive Tuning and Mechanisms writer: one TargetEditResult per edit, in request order.  dryRun=true is the preview
     * (current text, line, status, and baseHash per target).  A real write re-checks opts.baseHashes (stale), copies each
     * changed file to `<file>.kinetic-bak` (or to the app's data folder when the project folder is read-only), and
     * writes atomically.  Files must be .java or .kt inside projectDir (the language comes from the extension).
     */
    writeTargets(projectDir: string, edits: TargetEdit[], dryRun: boolean, opts?: SourceWriteOptions): Promise<TargetEditResult[]>;
    /** Exclusive create (folders made as needed): an existing file is never replaced (created false). */
    createFile(path: string, text: string): Promise<CreateFileResult>;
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
    /** null only when there is no such file.  Rejects when it cannot be read; a damaged file is kept under another name. */
    load(name: string): Promise<unknown | null>;
    /** Atomic.  A file that load could not read is first kept under another name. */
    save(name: string, data: unknown): Promise<void>;
    /** The name of the copy when load could not read the file (it is kept, as for save), else null. */
    remove(name: string): Promise<string | null>;
    /** Puts the page's localStorage on disk now (Chromium can wait a minute), so a layout kept there survives a crash. */
    flushKept(): Promise<void>;
  };
  recorder: {
    /** `spare`: in another folder, because the usual one cannot be used. */
    start(name?: string, spare?: boolean): Promise<{ file: string }>;
    append(lines: string[]): Promise<void>; // JSONL lines; rejects when they could not be written
    /** `lines`: the lines really written. */
    stop(): Promise<{ file: string; bytes: number; lines: number } | null>;
    /** A recording is only in memory (or no longer): what the question before closing is about. */
    setUnsaved(on: boolean): Promise<void>;
    list(): Promise<RecordingInfo[]>;
    read(file: string): Promise<string>;
  };
  /** The Code Editor's unsaved text, kept on disk while someone types. */
  drafts: {
    /** What the last run left; [] when nothing. */
    load(): Promise<CodeDraft[]>;
    /** Replaces them all. */
    save(drafts: CodeDraft[]): Promise<void>;
  };
  /** Auto Builder files in a project folder (types in userFiles.ts). */
  autos: {
    /** <projectDir>/TeamCode/src/main/assets/kinetic (not created). */
    projectRoot(projectDir: string): Promise<AutoRootInfo>;
    /** Folder dialog; the chosen folder becomes an allowed root (saved in the app setting autoBuilderFolders). */
    chooseFolder(defaultPath?: string): Promise<string | null>;
    /** The folder inside `dir` where the Auto Builder files belong, when `dir` is another part of a robot project or has a kinetic folder with files.  Null: `dir` itself is fine. */
    folderInside(dir: string): Promise<string | null>;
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
  /** Season packs the user imported (types in userFiles.ts).  Shipped packs are bundled with the app. */
  seasons: {
    /** Imported packs, newest first ([] when the folder does not exist). */
    list(): Promise<SeasonFileInfo[]>;
    /** The text of <name>.season.json. */
    read(name: string): Promise<string>;
    /** Writes <name>.season.json atomically; text must be a JSON object of at most SEASON_FILE_MAX_BYTES. */
    write(name: string, text: string): Promise<SeasonFileInfo>;
    /** Moves <name>.season.json to the OS trash (nothing happens when it does not exist). */
    delete(name: string): Promise<void>;
  };
  /** The practice log (types in userFiles.ts): saved practice matches, one file per match. */
  practice: {
    /** Every saved match of every day, newest first ([] when the folder does not exist). */
    list(): Promise<PracticeFileInfo[]>;
    /** The text of <day>/<name>.practice.json. */
    read(day: string, name: string): Promise<string>;
    /** Writes <day>/<name>.practice.json atomically; text must be a kinetic.practice/1 JSON object of at most PRACTICE_FILE_MAX_BYTES. */
    write(day: string, name: string, text: string): Promise<PracticeFileInfo>;
    /** Moves <day>/<name>.practice.json to the OS trash (nothing happens when it does not exist). */
    delete(day: string, name: string): Promise<void>;
  };
  /** Auto-update from GitHub Releases (types in update.ts).  The renderer never talks to GitHub. */
  update: {
    /** The current state; the same object 'update.state' events push on every change. */
    status(): Promise<UpdateStatus>;
    /** Checks now (Settings > About "Check for updates").  Errors show in the state, never thrown. */
    checkNow(): Promise<UpdateStatus>;
    /**
     * Downloads the available update (when "Download updates automatically" is off).  When status.manualInstall is set
     * (a Mac app without a Developer ID signature), opens the new version's DMG (or its release page) in the browser.
     */
    download(): Promise<UpdateStatus>;
    /** Quits, installs the downloaded update silently, and starts the new version (never with status.manualInstall). */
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
  /** The app window and the custom title bar.  Every handler returns quietly without a window. */
  window: {
    state(): Promise<WindowState>;
    /**
     * Mode, overlay height (DIPs), and the theme's derived bar colors.  Main validates with sanitizeTitleBarRequest
     * (shared/titlebar.ts): theme 'dark' or 'light'; height finite, rounded, and clamped to 38..72, else 40; colors
     * kept only when bg, text, and dim are all 6-digit hex colors, else (and when omitted, the default theme) main uses
     * TITLEBAR_COLORS.  Stores the theme and colors always; applies the overlay only when frame is 'overlay'.
     */
    setTitleBar(opts: { theme: 'dark' | 'light'; height: number; colors?: { bg: string; text: string; dim: string } }): Promise<void>;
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
    /** Test Day results are only in memory (or no longer): what the question before closing is about. */
    setUnsavedResults(on: boolean): Promise<void>;
    /** The question of 'window.unloadAsk' shows.  Without this soon, main asks with a system dialog. */
    unloadShown(): Promise<void>;
    /** Its answer.  True continues the close, quit, reload, or restart that was started. */
    unloadAnswer(leave: boolean): Promise<void>;
    /** The answer to a 'window.pageMessage'.  `stop`: the page shows no more messages until the person reloads it or it goes to another page. */
    pageMessageAnswer(id: number, ok: boolean, stop: boolean): Promise<void>;
    /** The person reloads the robot page with this webContents id: stopped messages show again. */
    pageMessagesAgain(guest: number): Promise<void>;
    /** app.relaunch(), then app.quit(). */
    relaunch(): Promise<void>;
    /** Resolves after `ms` (50 to 1000), on time also while the window is hidden (src/lib/steadyInterval.ts). */
    wait(ms: number): Promise<void>;
    /** Fits the window beside the Driver Station (settings fitBesideDs / dsDockSide / dsDockSize when opts is omitted). */
    fitBesideDs(opts?: { side?: DsSide; size?: number }): Promise<{ ok: boolean; reserve: number; clamped: boolean; tooSmall: boolean }>;
  };

  // The namespaces below were typed ahead of their handlers.  A channel with no handler yet
  // lives in electron/ipc/pending.ts and rejects with "Not available in this version of Kinetic"; no page may
  // call it before it is built.  Each namespace has its own marked block here; its types are in the other files of this folder.

  // --- stats --- (built in electron/ipc/stats.ts; the key is pending)
  /**
   * Public season stats, fetched by the main process only (allowlist api.ftcscout.org and ftc-api.firstinspires.org,
   * 10 s timeout, no redirect to another host, cache in <userData>/stats-cache/).  The FTC Events API key is stored by
   * the main process and never returned to the renderer: there is no getter for it, ever.
   */
  stats: {
    /** One request (nothing is polled).  A failure is a result with ok false and a message, never a thrown error. */
    fetch(req: StatsFetchRequest): Promise<StatsFetchResult>;
    /** Empties <userData>/stats-cache/. */
    cacheClear(): Promise<void>;
    /** Whether an FTC Events API key is stored, and how (never the key). */
    eventsKeyStatus(): Promise<StatsEventsKeyStatus>;
    /** Stores the user's own FTC Events API username and key (safeStorage; session-only when encryption is unavailable). */
    eventsKeySet(user: string, key: string): Promise<StatsEventsKeyStatus>;
    /** Deletes the stored username and key. */
    eventsKeyRemove(): Promise<StatsEventsKeyStatus>;
  };

  // --- pedroAutoTune --- (built in electron/ipc/pedroAutoTune.ts)
  /**
   * The Pedro Pathing 3 AutoTune client in the main process: GET http://<host>:10158/api/tuners, then the one-client
   * WebSocket ws://<host>:12649.  Server messages arrive as 'pedroAutoTune.message' events and the connection state as
   * 'pedroAutoTune.state' events.  `ports` replaces 10158 and 12649 (robotEndpointAt in robot/store.ts: the USB forwards
   * on 127.0.0.1 over a USB link).
   */
  pedroAutoTune: {
    /** The procedures the robot's tuning server lists now (ids change on every scan, so resolve by name). */
    tuners(host: string, ports?: PedroPorts): Promise<PedroTuner[]>;
    /**
     * Resolves `procedure` by name, opens the WebSocket, and sends init {id}.  When another client holds the one
     * connection, the state's phase is alreadyConnected.
     */
    start(host: string, procedure: string, ports?: PedroPorts): Promise<PedroAutoTuneState>;
    /** Client confirm {requestId}: the step's OpMode starts by itself after it. */
    confirm(requestId: PedroRequestId): Promise<void>;
    /** Client inputs {requestId, values}. */
    inputs(requestId: PedroRequestId, values: Record<string, string | number | boolean>): Promise<void>;
    /** Client stopOpMode {requestId} (only when the running step has canStop true). */
    stopOpMode(requestId: PedroRequestId): Promise<void>;
    /** Client abort, then the socket closes (STOP sends it always). */
    abort(): Promise<void>;
    /** The current connection state (the same object 'pedroAutoTune.state' events push). */
    state(): Promise<PedroAutoTuneState>;
  };

  // --- rrTuning --- (built in electron/ipc/rrTuning.ts)
  rrTuning: {
    /**
     * GET http://<host>:8080/tuning/<kind>/latest.json (road-runner-ftc FileServing), or `port` instead of 8080 (the USB
     * forward of 8080 from robotEndpointAt).  Fails soft: ok false with "Download the file from the robot's /tuning page
     * and open it here", never a thrown error.
     */
    fetch(host: string, kind: RrTuningKind, port?: number): Promise<RrTuningFetchResult>;
  };

  // --- cad --- (built in electron/ipc/cad.ts over the utility process electron/cad/cadWorker.ts)
  /**
   * CAD import in an Electron utility process (cancel = kill the process).  Meshes stay in <userData>/cad-cache/<key>/;
   * bytes never cross IPC.  Progress arrives as 'cad.progress' events with the caller's jobId.
   */
  cad: {
    /** Imports a STEP, IGES, STL, OBJ, glTF, or 3MF file (absolute path), or answers from the cache. */
    import(path: string, options: CadImportOptions): Promise<CadJobResult>;
    /** Runs the simplifier again on a cached import with new options. */
    reprocess(key: string, options: CadImportOptions): Promise<CadJobResult>;
    /** Writes the GLB and robot3d.json of a cached import into destDir (the utility process writes them). */
    export(key: string, options: CadExportOptions, destDir: string): Promise<CadExportResult>;
    /** Kills the job's utility process (any stage); its call then resolves with status 'canceled'. */
    cancel(jobId: string): Promise<void>;
    /** The cache folder, its entries, total size, and cap. */
    cacheInfo(): Promise<CadCacheInfo>;
    /** Deletes every cached import. */
    cacheClear(): Promise<void>;
    /**
     * Imports FIRST's official field CAD for a season preset, on this computer only: the
     * zip from FIRST's download page or the STEP file inside it (absolute path) goes through the same utility process
     * as cad.import and lands in <userData>/field-cad/official-field-<presetId>-<sha8>.glb and .json.  Kinetic never
     * ships the CAD.  Progress arrives as 'cad.progress' events with options.jobId; cad.cancel(jobId) stops it.
     */
    importOfficialField(path: string, presetId: string, options: OfficialFieldImportOptions): Promise<OfficialFieldImportResult>;
    /** Whether a preset's official field is imported on this computer, with its size and date. */
    officialFieldInfo(presetId: string): Promise<OfficialFieldInfo>;
    /** Deletes a preset's imported official field (its GLB and .json). */
    officialFieldClear(presetId: string): Promise<void>;
    /**
     * Imports an AdvantageScope robot folder (Robot_<Name>/ with config.json, model.glb, and model_<n>.glb)
     * in the same utility process: the parts go into the cache like cad.import (preview, Align and save, and Save then
     * work by its key), and the answer adds the camera points and components to start the robot3d.json with.
     */
    importAdvantageScope(folder: string, options: AdvantageScopeImportOptions): Promise<AdvantageScopeImportResult>;
    /**
     * Writes the saved model (robot.glb and robot3d.json in options.sourceDir) as an AdvantageScope robot folder,
     * Robot_<Name>/, into destDir: config.json, model.glb, and model_<n>.glb per component, uncompressed.  An existing
     * folder of that name is replaced only with options.replace (else the answer is 'confirmReplace' and nothing is
     * written).  Never writes the official field CAD.
     */
    exportAdvantageScope(options: AdvantageScopeExportOptions, destDir: string): Promise<AdvantageScopeExportResult>;
  };

  // --- template --- (built in electron/ipc/template.ts and electron/lib/templateCreate.ts)
  /** "New robot project from the Kinetic template": the template zip bundled with the app. */
  template: {
    /** templateInfo.json and whether the bundled zip is there. */
    info(): Promise<TemplateInfo>;
    /** Creates a project from the template; refuses a non-empty target folder. */
    create(req: TemplateCreateRequest): Promise<TemplateCreateResult>;
  };

  // --- recorderVideo --- ("recorder.video"; built in electron/ipc/video.ts)
  /**
   * The optional camera video sidecar of a recording, under <userData>/recordings next to the
   * JSONL: <recording>.<camera>.mjpeg (JPEG frames back to back) and <recording>.<camera>.frames.jsonl (one
   * VideoFrameIndexEntry per line).  `recordingFile` is the .jsonl path recorder.start returned; camera names are
   * sanitized like recording names.  Laptop only; nothing leaves the laptop.
   */
  recorderVideo: {
    /**
     * Appends one JPEG frame and its index line.  At VIDEO_SIDECAR_MAX_BYTES (all cameras of the recording together)
     * nothing more is written and the result says capped (the recording goes on without video).
     */
    append(recordingFile: string, camera: string, lt: number, jpeg: Uint8Array): Promise<VideoAppendResult>;
    /** Closes the sidecar files of a recording (recorder.stop calls it too). */
    close(recordingFile: string): Promise<void>;
    /** The cameras with a sidecar for this recording ([] when there is none). */
    list(recordingFile: string): Promise<VideoSidecarInfo[]>;
    /** The frame index of one camera (lt ascending). */
    readIndex(recordingFile: string, camera: string): Promise<VideoFrameIndexEntry[]>;
    /** The bytes of one frame (off and len from its index entry; at most 4 MB). */
    readFrame(recordingFile: string, camera: string, off: number, len: number): Promise<Uint8Array>;
  };

  // --- powerSaveBlocker --- (built in electron/ipc/powerSave.ts)
  /**
   * Keeps the display awake while a test run view is open (Electron powerSaveBlocker 'prevent-display-sleep'), next to
   * the renderer's navigator.wakeLock.  Main process only; the renderer never picks another blocker type.  The main
   * process stops every blocker a window started when that window reloads or its webContents is destroyed.  The
   * renderer holds one through holdPowerSaveBlocker() (src/lib/ipc.ts), which does nothing in the browser build.
   */
  powerSaveBlocker: {
    /** Starts blocking display sleep; resolves with the id to pass to stop (rejects once 4 are held). */
    start(): Promise<number>;
    /** Stops the blocker with this id (an unknown or already stopped id does nothing). */
    stop(id: number): Promise<void>;
    /** Whether the blocker with this id is still blocking. */
    isStarted(id: number): Promise<boolean>;
  };
}

export interface KineticNativeApi {
  simulator: {
    /** Starts it and resolves once it answers or has failed (see `error`).  While one runs, returns that one's status. */
    start(): Promise<SimulatorStatus>;
    /** Stops it and resolves once its process is gone. */
    stop(): Promise<SimulatorStatus>;
    status(): Promise<SimulatorStatus>;
  };
}

export interface KineticNativeApi {
  simRun: {
    /** Starts the run (rejects while one is running, or when the command or folder is not valid). */
    start(opts: SimRunStart): Promise<SimRunStatus>;
    /** Stops the run and its process tree (no-op when none runs). */
    stop(): Promise<SimRunStatus>;
    status(): Promise<SimRunStatus>;
    /** The last `lines` lines the run printed (stdout and stderr together; default 40, at most 300). */
    output(lines?: number): Promise<string[]>;
    /** The local port where a Kinetic host answers /api/info (5810, then 5812), or null. */
    probe(): Promise<number | null>;
  };
}

/** Events pushed from main to renderer. */
export interface KineticNativeEvents {
  'proc.output': ProcOutputEvent;
  'proc.exit': ProcExitEvent;
  'update.state': UpdateStatus;
  /** settings.json could not be written (a sentence for the person), or a save worked again (null). */
  'app.settingsSaveProblem': string | null;
  /** The copy of localStorage can be written to no file (true), or a write worked again. */
  'pageStorage.saveProblem': boolean;
  'window.state': WindowState;
  /** The window started moving (open popovers close). */
  'window.moved': null;
  /** A shortcut pressed inside a robot web page (<webview>) that the app page handles. */
  'window.key': { action: WindowKeyAction };
  /** Something is not saved, and the window was about to close or reload: ask (src/shell/UnloadQuestion.tsx). */
  'window.unloadAsk': { message: string; detail: string };
  /** A file window of the system is over Kinetic's window (src/shell/FileWindowNotice.tsx), or null once it closed. */
  'window.fileWindow': 'usable' | 'blocked' | null;
  /** Windows signs out or shuts down: what is not on disk yet is written now. */
  'window.sessionEnding': null;
  /** A robot web page shows a message and waits for the answer (electron/lib/guestDialogs.ts). */
  'window.pageMessage': GuestDialog;
  /** A robot web page wanted a new window, and Kinetic did not open it (electron/lib/webPermissions.ts newWindows). */
  'window.pagePopup': PagePopup;
  /** That page went away: its message (the id) needs no answer any more. */
  'window.pageMessageGone': number;
  // --- pedroAutoTune --- (events)
  /** One message from Pedro's tuning server, as received. */
  'pedroAutoTune.message': PedroServerMessage;
  /** The client's connection state changed. */
  'pedroAutoTune.state': PedroAutoTuneState;
  // --- cad --- (events)
  /** A stage of a cad.import, cad.reprocess, cad.export, or cad.importOfficialField job. */
  'cad.progress': CadProgressEvent;
  /** The shipped simulator started, stopped, or failed (simulator.*). */
  'simulator.status': SimulatorStatus;
}
