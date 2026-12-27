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
export interface AdbDevice { serial: string; state: string; model?: string; transport: 'usb' | 'wifi' }

// ---------------------------------------------------------------------------------------------------------------
// Robot link over a USB cable (usbLink.*): adb forwards the robot ports Kinetic uses to free ports on this laptop, so
// the app reaches the robot at 127.0.0.1 while the laptop's Wi-Fi stays on another network.  Host-side adb commands
// only (devices, forward, forward --list, forward --remove): nothing on the robot changes.  The helpers below are pure,
// so tests/usbLink.test.mjs imports this file directly.
// ---------------------------------------------------------------------------------------------------------------

/** How the app reaches the robot: Automatic (USB when exactly one Control Hub is plugged in), Wi-Fi, or a USB cable. */
export type ConnectOver = 'auto' | 'wifi' | 'usb';
export const CONNECT_OVER: readonly ConnectOver[] = ['auto', 'wifi', 'usb'];

/** A USB device adb lists, with whether it looks like a REV Control Hub. */
export interface UsbRobotDevice extends AdbDevice {
  controlHub: boolean;
}

/** What usbLink.status() found: adb (or where Kinetic looked for it) and the USB devices. */
export interface UsbLinkStatus {
  /** The adb Kinetic runs, or null when it was not found. */
  adb: string | null;
  /** Where Kinetic looks for adb, and how to get it (shown when adb is null). */
  adbHelp: string;
  /** The USB devices adb lists (Wi-Fi adb devices are left out). */
  devices: UsbRobotDevice[];
  /** adb failed to list devices (its message); the list is empty then. */
  error?: string;
}

/** The forwards of one device: robot port -> laptop port on 127.0.0.1. */
export interface UsbLinkInfo {
  serial: string;
  model?: string;
  ports: Record<number, number>;
}

/** One IPv4 address of a laptop network adapter (os.networkInterfaces). */
export interface NetAdapter {
  /** The adapter's name as the system shows it ("Wi-Fi 2", "en0"). */
  name: string;
  address: string;
  netmask: string;
  internal: boolean;
}

/**
 * A REV Control Hub by what `adb devices -l` says (its model or product names a Control Hub, or a REV hub).  Every REV
 * Control Hub v1.0 reports "product:ch_v1_box model:Control_Hub_v1_0 device:rk3328_box": either the model or the
 * product (ch_v<n>) is enough, and the device word (the board's chip) is not used.  A phone used as a Robot Controller
 * is not one: pick it by serial (Connect over: USB cable).
 */
export function isControlHub(d: { model?: string; product?: string }): boolean {
  const s = `${d.model ?? ''} ${d.product ?? ''}`;
  if (/control[\s_-]*hub|\brev[\s_-]*ch\b|\brev\b.*\bhub\b/i.test(s)) return true;
  return /^ch_v\d+(?:_|$)/i.test((d.product ?? '').trim());
}

/** Why there is no USB device to use. */
export type UsbPickError = 'none' | 'several' | 'missing' | 'unauthorized' | 'offline';

/**
 * The USB device to use, or why there is none.  serial: the one the user picked (it must be listed and ready).  No
 * serial: in `controlHubOnly` mode (Automatic) exactly one ready Control Hub; else exactly one ready Control Hub, or
 * the only ready USB device.
 */
export function pickUsbDevice(
  devices: readonly UsbRobotDevice[],
  serial: string | null | undefined,
  controlHubOnly: boolean,
): { device: UsbRobotDevice; error?: undefined } | { device?: undefined; error: UsbPickError } {
  const usb = devices.filter((d) => d.transport === 'usb');
  if (serial) {
    const d = usb.find((x) => x.serial === serial);
    if (!d) return { error: 'missing' };
    if (d.state === 'unauthorized') return { error: 'unauthorized' };
    if (d.state !== 'device') return { error: 'offline' };
    return { device: d };
  }
  const ready = usb.filter((d) => d.state === 'device');
  const hubs = ready.filter((d) => d.controlHub);
  if (hubs.length === 1) return { device: hubs[0] };
  if (hubs.length > 1) return { error: 'several' };
  if (controlHubOnly) return { error: 'none' };
  if (ready.length === 1) return { device: ready[0] };
  if (ready.length > 1) return { error: 'several' };
  if (usb.some((d) => d.state === 'unauthorized')) return { error: 'unauthorized' };
  if (usb.length) return { error: 'offline' };
  return { error: 'none' };
}

/** A device as the user knows it: "REV Control Hub (serial 1234ABCD)". */
export function usbDeviceLabel(d: { serial: string; model?: string }): string {
  return d.model ? `${d.model} (serial ${d.serial})` : `Serial ${d.serial}`;
}

/** The sentence for a pickUsbDevice error (the serial when the user picked one). */
export function usbPickErrorText(error: UsbPickError, serial?: string | null): string {
  switch (error) {
    case 'missing':
      return `The USB device ${serial ? `${serial} ` : ''}is not plugged in. Plug in the robot's USB cable, or pick another device in Settings > Network.`;
    case 'several':
      return 'Several USB devices are plugged in. Pick the robot in Settings > Network > Connect over.';
    case 'unauthorized':
      return 'The USB device has not allowed USB debugging from this laptop. Allow it on the device (a phone asks on its screen), then try again.';
    case 'offline':
      return 'The USB device is still starting or offline. Wait for the robot to finish starting, or plug the cable in again.';
    default:
      return 'No robot is plugged into this laptop by USB. Connect the Control Hub with a USB-C cable (a data cable, not a charge-only one).';
  }
}

/** One regular file on an Android device, from `ls -l` (adb.listFiles). */
export interface AdbFile {
  /** Full device path, e.g. /sdcard/robotControllerLog.txt. */
  path: string;
  /** The file name as `ls` printed it (may contain spaces). */
  name: string;
  size: number;
  /** Modification time, epoch ms, by the device's clock. */
  modified: number;
}

// ---------------------------------------------------------------------------------------------------------------
// USB log pull rules, shared by electron/ipc/adb.ts (which enforces them)
// and the USB panel (pages/logs/UsbLogs.tsx).  Pure, so tests/diag/usbLogs.test.mjs imports this file directly.
// ---------------------------------------------------------------------------------------------------------------

/** The device folders the USB panel lists: the top of shared storage, FIRST, and the match logs. */
export const USB_LOG_DIRS: readonly string[] = ['/sdcard/', '/sdcard/FIRST/', '/sdcard/FIRST/matchlogs/'];

/** A folder adb.listFiles may list: under /sdcard/, only letters, digits, space, and _ . / -, and no "..". */
export function isDeviceLogDir(dir: unknown): dir is string {
  return typeof dir === 'string' && dir.length <= 200 && /^\/sdcard\/[A-Za-z0-9 _./-]*$/.test(dir) && !dir.includes('..');
}

/** A file adb.pullLog may pull: under /sdcard/, not a folder, no "..", no backslash or control characters. */
export function isDevicePullPath(p: unknown): p is string {
  return (
    typeof p === 'string' &&
    p.length <= 300 &&
    p.startsWith('/sdcard/') &&
    !p.endsWith('/') &&
    !p.includes('..') &&
    !/[\u0000-\u001f\u007f\\]/.test(p)
  );
}

/** What a device file is to the USB panel: a robot or driver station log, a match log, or a configuration file. */
export type UsbFileKind = 'log' | 'match' | 'config';

/**
 * The panel's candidates: `*Log*.txt` (and rotated `.txt.1`) at the top of shared storage and in FIRST, every file in
 * FIRST/matchlogs, and the configuration files FIRST/*.xml.  Anything else is null (not offered).
 */
export function usbFileKind(path: string): UsbFileKind | null {
  const m = /^\/sdcard\/(?:(FIRST\/matchlogs\/)|(FIRST\/))?([^/]+)$/.exec(path);
  if (!m) return null;
  const name = m[3];
  if (m[1]) return 'match';
  if (m[2] && /\.xml$/i.test(name)) return 'config';
  return /log/i.test(name) && /\.txt(\.\d+)?$/i.test(name) ? 'log' : null;
}

/** The candidate files of an adb.listFiles result, each once: logs, then match logs (newest first), then configurations by name. */
export function usbCandidates(files: readonly AdbFile[]): (AdbFile & { kind: UsbFileKind })[] {
  const seen = new Set<string>();
  const out: (AdbFile & { kind: UsbFileKind })[] = [];
  for (const f of files) {
    const kind = usbFileKind(f.path);
    if (!kind || seen.has(f.path)) continue;
    seen.add(f.path);
    out.push({ ...f, kind });
  }
  const order: Record<UsbFileKind, number> = { log: 0, match: 1, config: 2 };
  return out.sort(
    (a, b) =>
      order[a.kind] - order[b.kind] ||
      (a.kind === 'config' ? a.name.localeCompare(b.name) : b.modified - a.modified || a.name.localeCompare(b.name)),
  );
}

/** The laptop folder name for a device's pulled files (`<userData>/robot-logs/<this>/`): the serial, safe on every OS. */
export function usbDeviceFolder(serial: string | null | undefined): string {
  const s = (serial ?? '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
  return !s || /^\.+$/.test(s) ? 'device' : s;
}

/** The laptop file name for a pulled device file: its base name with the characters Windows refuses replaced. */
export function usbLocalName(devicePath: string): string {
  const base = devicePath.slice(devicePath.lastIndexOf('/') + 1);
  let s = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  if (!s) s = 'file.txt';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = `_${s}`;
  return s.slice(0, 180);
}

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
  /** ok, but worth showing (for example "2 comments between rows were dropped", or an expression replaced by a literal). */
  warning?: string;
  /** ok, and the source already holds this value: nothing is written for this field. */
  unchanged?: boolean;
  /** autoFileHash of the file's bytes when it was read: pass it back in opts.baseHashes to re-check before a write. */
  baseHash?: string;
  /** The file changed since opts.baseHashes said; nothing was written to it. */
  stale?: boolean;
  /** Where the old file was copied before this write (only on a real write that changed the file). */
  backup?: string;
}

/** The optional last argument of source.writeTunables and source.writeTargets. */
export interface SourceWriteOptions {
  /**
   * The baseHash each file had in the preview (dry run), keyed by the absolute path the preview returned (`file`) or by
   * the path the request used.  A file whose bytes changed since then is not written: its results say `stale`.
   */
  baseHashes?: Record<string, string>;
}
export interface FieldDoc { className: string; field: string; doc: string; marker?: string; file: string; line: number }

// ---------------------------------------------------------------------------------------------------------------
// Drive Tuning and Mechanisms writers.  source.writeTargets edits
// one value per TargetEdit in the team's Java or Kotlin code through app/electron/lib/javaPatterns.ts (a .kt file in its
// Kotlin mode, INTEROP-SPEC §6.8): scoped by file + class chain + member (never a name alone); only the value tokens
// change; comments, line endings, and indentation are kept; a second run changes nothing.
// ---------------------------------------------------------------------------------------------------------------

/**
 * One step into a call inside a value expression: the call must be the whole expression, then the writer continues
 * in argument `index` (0-based).  `call` is "new PIDFCoefficients", "new SparkFunOTOS.Pose2D", "Controller.proportional",
 * "Vector2D.cartesian", "Matrix.diag", "OptionalDouble.of", ...  A shorter or longer qualified name in the code matches
 * when one ends with the other ("new Pose2D" matches "new SparkFunOTOS.Pose2D"; "proportional" matches
 * "Controller.proportional").
 */
export interface ArgStep {
  call: string;
  index: number;
}

/** Where a value expression is, inside the edit's class chain. */
export type ValueSite =
  /** `<modifiers> <Type> <member> = <expr>;` directly in the class (static: true or false requires it; absent: either). */
  | { at: 'field'; static?: boolean }
  /**
   * `<receiver>.<member>.set(<expr>)` anywhere in the class, bound by the receiver's type (a lambda parameter of
   * `<configType>.create(c -> ...)` or `new <configType>(...)`, a field or local of that type), never by its name.
   */
  | { at: 'configVar'; configType?: string }
  /** `[this.]<member> = <expr>;` inside `method` (default: the constructors of the last class of the chain). */
  | { at: 'assignment'; method?: string }
  /** Argument `index` of the one call `[<receiver>.]<member>(...)` in the class. */
  | { at: 'call'; receiver?: string; index: number };

/**
 * The writer shape of a target.  `path` drills into constructor or factory arguments of the
 * value expression.  getterSet and builderCall always return status "manual" (NextFTC getters in Phase 3, Pedro 2
 * builders in Phase 2) with the exact text to type.
 */
export type TargetShape =
  /** `public static <type> NAME = <literal>;` (static final too: source only). */
  | { kind: 'staticField'; path?: ArgStep[] }
  /** `public <type> name = <literal or replaceable default>;` in a nested class (Road Runner `MecanumDrive.Params`). */
  | { kind: 'instanceField'; path?: ArgStep[] }
  /** `new PIDFCoefficients(a, b, c, d)`, `new Pose(x, y)`, `new RevHubIMU(new RevHubOrientationOnRobot(<Logo>, <Usb>))`. */
  | { kind: 'constructorArgs'; site: ValueSite; path: ArgStep[] }
  /** `Controller.proportional(x)`, `Vector2D.cartesian(a, b)`, `Matrix.diag(a, b)`, `OptionalDouble.of(x)`. */
  | { kind: 'factoryArgs'; site: ValueSite; path: ArgStep[] }
  /** Pedro 3 `c.<member>.set(<value>)`; configType binds the receiver (MecanumConfig, PinpointConfig, ...). */
  | { kind: 'configVar'; configType?: string; path?: ArgStep[] }
  /**
   * `Controller.piecewise(<secondary>).put(<threshold>, <primary>)`, each operand inline or through a local variable
   * whose declaration is edited.  gain: the path to the number inside an operand (default Controller.proportional, 0).
   */
  | { kind: 'piecewiseLocal'; site: ValueSite; role: 'secondary' | 'primary' | 'threshold'; gain?: ArgStep[] }
  /** An enum constant (value = the constant's name): `DcMotorSimple.Direction.REVERSE`; the code's qualifier is kept. */
  | { kind: 'enumConstant'; site: ValueSite; enumType: string; path?: ArgStep[] }
  /** Pedro `Encoder.FORWARD` / `Encoder.REVERSE` (value "FORWARD", "REVERSE", 1, or -1). */
  | { kind: 'encoderConstant'; site: ValueSite; path?: ArgStep[] }
  /**
   * `<member>.setDirection(<enumType>.<value>);` in `method` (default: the constructors): an active statement is
   * edited, else a commented example is uncommented, else a statement is inserted after `<member> = ...;`.
   * defaultValue (default "FORWARD") needs no statement.
   */
  | { kind: 'setDirection'; method?: string; enumType?: string; defaultValue?: string }
  /** `[this.]<member> = <value>;` in a constructor (Road Runner `initialParDirection = ...`); enumType for enum values. */
  | { kind: 'constructorAssignment'; method?: string; enumType?: string; path?: ArgStep[] }
  /** The whole expression at the site is replaced by the value, which is Java code (`new PinpointLocalizer(...)`). */
  | { kind: 'lineReplace'; site: ValueSite }
  /** Argument `index` of the one call `[<receiver>.]<member>(...)`: `setOffsets`, `setLinearScalar`, `odometryStdDevs`. */
  | { kind: 'callArgs'; receiver?: string; index: number; path?: ArgStep[] }
  /** `<receiver>.<getter>().set(<value>)` (NextFTC, Phase 3): manual until verified. */
  | { kind: 'getterSet'; getter: string }
  /** `.<member>(<value>)` in the chain of a named builder (Pedro 2, Phase 2): manual until verified. */
  | { kind: 'builderCall'; builder: string };

/** One value to write. */
export interface TargetEdit {
  /** Optional caller id, echoed in the result (a target-map id such as "inPerTick"). */
  id?: string;
  /**
   * The .java or .kt file, relative to the project folder (TeamCode/src/main/java/... or TeamCode/src/main/kotlin/...)
   * or absolute inside it.
   */
  file: string;
  /** Outer class first: ["MecanumDrive", "Params"]. */
  classChain: string[];
  /** Field, ConfigVar, variable, or method name the shape edits. */
  member: string;
  shape: TargetShape;
  /** A finite number, a boolean, an enum constant name (enum shapes), Java code (lineReplace), or a string literal. */
  value: number | boolean | string;
  /** The value Kinetic wrote last time; a different value in the code now is "you changed this in code". */
  lastWritten?: number | boolean | string;
  /** Expressions the writer may replace with a literal for this member (`inPerTick`, `Math.PI`). */
  replaceableDefaults?: string[];
  /** One line kept above the statement as `// Kinetic: <comment>` (updated in place; written only with a value change). */
  comment?: string;
  /** "You changed this in code" choice: keep yours (default) or use Kinetic's value. */
  ownership?: 'keepYours' | 'useKinetic';
}

/**
 * The result of one TargetEdit (`field` = member, `className` = the class chain joined with '$').  status: ok (written,
 * or would be in a dry run), unchanged (the code already holds the value), yoursChanged (the code differs from
 * lastWritten and from the value: kept), manual (an expression, a value that does not fit the code, a shape Kinetic
 * does not write, a file that is neither .java nor .kt, or a file that could not be saved:manualText is the text to type when there is one), reference (the code uses another constant: never written), missing (no such file, class, member, or
 * statement), stale (the file changed since the preview: nothing written).
 */
export interface TargetEditResult extends SourceEdit {
  id?: string;
  status: 'ok' | 'unchanged' | 'yoursChanged' | 'manual' | 'reference' | 'missing' | 'stale';
  /** The value expression as the code has it now (P11 preview). */
  current?: string;
  /** For manual: the statement as it should read, or the call to add. */
  manualText?: string;
  /** autoFileHash of the file's bytes when it was read ('' when the file could not be read). */
  baseHash: string;
  /** Set on a real write that changed the file (`backup` holds the same path). */
  backupInfo?: BackupInfo;
}

/** A copy of a source file made before Kinetic changed it. */
export interface BackupInfo {
  /** The file that was changed. */
  file: string;
  /** The copy: `<file>.kinetic-bak`, or a copy in the app's data folder when the project folder is read-only. */
  backup: string;
  inAppData: boolean;
  /** ms since the epoch. */
  time: number;
}

/** source.createFile: created false when the file already exists (it is never replaced). */
export interface CreateFileResult {
  file: string;
  created: boolean;
  /** autoFileHash of the file now: the new text, or the existing file's bytes. */
  hash: string;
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
    /** A sentence for the person when settings.json was damaged (said once) or cannot be read, else null. */
    settingsProblem(): Promise<string | null>;
    /** A sentence for the person while settings.json cannot be written, else null.  Changes come as an event of the same name. */
    settingsSaveProblem(): Promise<string | null>;
    checkInternet(): Promise<boolean>;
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
  /** Season packs the user imported (see the "Season packs" section below).  Shipped packs are bundled with the app. */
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
  /** The practice log (see the "Practice log" section below): saved practice matches, one file per match. */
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
  /** Auto-update from GitHub Releases (see the "Auto-update" section below).  The renderer never talks to GitHub. */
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

  // The namespaces below were typed ahead of their handlers.  Until a lane builds one, its
  // channels live in electron/ipc/pending.ts and reject with "Not available in this version of Kinetic"; no page may
  // call them before then.  Each implementing lane edits only its own marked block (here and in the types below).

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

  // --- powerSaveBlocker --- (CF-1 contract, Phase B; built in electron/ipc/powerSave.ts)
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

/** A message (alert or confirm) of a robot web page, which waits for the answer. */
export interface GuestDialog {
  id: number;
  /** The page's webContents id. */
  guest: number;
  /** confirm: OK or Cancel.  Else alert: OK alone. */
  asks: boolean;
  message: string;
  /** Not the page's first one since it loaded, or soon after its last one: offer to stop them. */
  repeated: boolean;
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
  /**
   * Set when this copy cannot install updates itself, only on macOS: an app without a Developer ID signature (Squirrel.Mac
   * refuses to install), or one running from the disk image.  Kinetic still checks GitHub, but download() opens the new
   * DMG in the browser and nothing installs on restart.  The text is one or two sentences for the user.  Absent or null
   * on Windows and Linux.
   */
  manualInstall?: string | null;
}

export interface LibraryVersions {
  /** KineticCore.VERSION of the robot library this app installs (null when it cannot be read). */
  bundled: string | null;
  /** KineticCore.VERSION in <projectDir>/TeamCode/src/main/java/com/kinetic (null when not installed or unknown). */
  project: string | null;
  /** Library files, kinetic.gradle too, that the project's copy of the same version does not have or has with other text (an update cut off halfway, or a change of the team). */
  differs?: string[];
  /** Files in the project that an install replaces with other text, as paths in the project folder.  In an older copy that is what changed since, too. */
  replaces?: string[];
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

/** A new window of a robot web page that was not opened. */
export interface PagePopup {
  /**
   * noClick: nobody clicked; another: the click already opened a window; blank: it has no address yet; form: it carries
   * the data of a form; blocked: not a web page.
   */
  why: 'noClick' | 'another' | 'blank' | 'form' | 'blocked';
  /** The address the person may still open. */
  url: string | null;
  /** The page's own address. */
  page: string;
}

/** Unsaved text of one file in the Code Editor (drafts.*). */
export interface CodeDraft {
  path: string;
  /** With \n line ends. */
  text: string;
  /** The file has CRLF line ends. */
  crlf: boolean;
  /** Modification time of the file the text is based on. */
  mtime: number | null;
  /** From an earlier run, and not answered yet: closing Kinetic keeps it. */
  kept?: boolean;
  /** When the text last changed (ms since 1970); missing in copies that 1.9.26 and older kept. */
  at?: number;
}

/** Events pushed from main to renderer. */
export interface KineticNativeEvents {
  'proc.output': ProcOutputEvent;
  'proc.exit': ProcExitEvent;
  'update.state': UpdateStatus;
  /** settings.json could not be written (a sentence for the person), or a save worked again (null). */
  'app.settingsSaveProblem': string | null;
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

// ---------------------------------------------------------------------------------------------------------------
// Season packs (seasons.*).  Imported packs live in <userData>/seasons/<name>.season.json, where
// name is the pack id (lowercase letters, digits, and dashes; SEASON_NAME_RE).  Packs shipped with Kinetic are bundled
// with the renderer (shared/seasons) and are never written, so an edited pack is always a copy.
// ---------------------------------------------------------------------------------------------------------------

/** A season file name: a pack id (lowercase letters, digits, and dashes, at most 64 characters). */
export const SEASON_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** The largest season pack seasons.write accepts (1 MB). */
export const SEASON_FILE_MAX_BYTES = 1024 * 1024;

export interface SeasonFileInfo {
  /** The pack id (the file name without .season.json). */
  name: string;
  file: string;
  size: number;
  /** ms since the epoch. */
  modified: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Practice log (practice.*).  One file per saved practice match in
// <userData>/practice/<day>/<name>.practice.json, where day is the local date (yyyy-mm-dd) of the match and name is the
// match id (lowercase letters, digits, and dashes, like practice-20261203-140322).  The renderer builds and reads the
// record itself (src/practice/record.ts); the main process only checks names, size, and the format string.
// ---------------------------------------------------------------------------------------------------------------

/** A practice log day folder: yyyy-mm-dd. */
export const PRACTICE_DAY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** A practice match file name: the match id (lowercase letters, digits, and dashes, at most 64 characters). */
export const PRACTICE_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** The largest practice match practice.write accepts (2 MB). */
export const PRACTICE_FILE_MAX_BYTES = 2 * 1024 * 1024;

export interface PracticeFileInfo {
  /** The day folder (yyyy-mm-dd). */
  day: string;
  /** The match id (the file name without .practice.json). */
  name: string;
  file: string;
  size: number;
  /** ms since the epoch. */
  modified: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Types of the namespaces typed ahead of their handlers (PARALLEL-SCHEDULE-3 A5; channels pending in
// electron/ipc/pending.ts until each lane builds them).  One marked block per namespace; a lane edits only its own.
// ---------------------------------------------------------------------------------------------------------------

// --- stats --- (types)

/** Where stats.fetch goes: FTCScout (no key) or the FTC Events API (the user's own key, Advanced). */
export type StatsSource = 'ftcscout' | 'ftcEvents';
export interface StatsFetchRequest {
  source: StatsSource;
  /**
   * The path under the source's base URL, starting with '/': FTCScout REST "/rest/v1/teams/<n>/events/<season>" or
   * "/graphql"; FTC Events "/v2.0/<season>/...".  The main process refuses anything that leaves the allowlisted host.
   */
  route: string;
  /** Query-string values (encoded by the main process). */
  query?: Record<string, string | number>;
  /** FTCScout GraphQL only (route "/graphql"): sent as a POST body. */
  graphql?: { query: string; variables?: Record<string, unknown> };
  /** Skip the cache (the Refresh button); the answer still refreshes the cache. */
  refresh?: boolean;
}
export interface StatsFetchResult {
  ok: boolean;
  /** HTTP status (0 when no answer arrived: offline, timeout, refused redirect). */
  status: number;
  /** The parsed JSON body, or null. */
  data: unknown;
  /** When the data was fetched from the source (ms since the epoch; for a cache hit, the original fetch time). */
  fetchedAt: number;
  fromCache: boolean;
  /** One sentence for the user when ok is false. */
  error?: string;
}
/** The FTC Events API key's storage (never the key itself). */
export interface StatsEventsKeyStatus {
  /** A key is available (stored, or held for this session only). */
  stored: boolean;
  /** The username that goes with the key, for "Signed in as". */
  user?: string;
  /** False when safeStorage cannot encrypt here: the key is kept for this session only and never written. */
  encrypted: boolean;
}

// --- pedroAutoTune --- (types)

/** Where Pedro's tuning server is reached: the tuners page port (10158) and the socket port (12649), or their USB forwards. */
export interface PedroPorts {
  tuners?: number;
  socket?: number;
}
/** Pedro's own ports (the same as PEDRO_TUNERS_PORT and PEDRO_SOCKET_PORT in electron/ipc/pedroAutoTune.ts). */
export const PEDRO_DEFAULT_PORTS = { tuners: 10158, socket: 12649 } as const;

/** One entry of GET /api/tuners. */
export interface PedroTuner {
  id: string;
  name: string;
  description?: string;
}
/** The id Pedro puts on confirm, inputs, and opModeRunning messages (echoed back unchanged). */
export type PedroRequestId = string | number;
export type PedroInputType = 'STRING' | 'DOUBLE' | 'INT' | 'BOOLEAN' | 'ENUM';
/** One field of an inputs message, with its default and optional bounds (ENUM: its options). */
export interface PedroInputField {
  key: string;
  label?: string;
  type: PedroInputType;
  default?: string | number | boolean;
  min?: number;
  max?: number;
  options?: string[];
}
/** A message from Pedro's tuning server.  display: Pedro's own presentation hints, passed through. */
export type PedroServerMessage =
  | { type: 'init'; name: string }
  | { type: 'confirm'; requestId: PedroRequestId; title: string; message: string; display?: unknown }
  | { type: 'inputs'; requestId: PedroRequestId; fields: PedroInputField[]; display?: unknown }
  | { type: 'opModeRunning'; requestId: PedroRequestId; canStop: boolean; name: string; display?: unknown }
  /** results: key -> value text (some keys are labels with spaces); resultCode: Pedro's generated Java, shown read-only. */
  | { type: 'complete'; results: Record<string, string>; resultCode?: string }
  | { type: 'error'; message: string };
/**
 * The client's state.  alreadyConnected: another client (Pedro's page in a browser) holds the one connection; the fix
 * is to close that tab.
 */
export interface PedroAutoTuneState {
  phase: 'idle' | 'connecting' | 'running' | 'complete' | 'error' | 'alreadyConnected' | 'closed';
  host?: string;
  /** The procedure name start() resolved. */
  procedure?: string;
  /** One sentence when phase is error. */
  error?: string;
}

// --- rrTuning --- (types)

/** The three Road Runner tuning loggers whose latest.json Kinetic reads. */
export type RrTuningKind = 'forward-ramp' | 'lateral-ramp' | 'angular-ramp';
export interface RrTuningFetchResult {
  ok: boolean;
  kind: RrTuningKind;
  /** The X-Filename header, when the robot sent one. */
  fileName?: string;
  /** The JSON text as served (parsed by src/tuning/drive/rrImport.ts). */
  text?: string;
  /** One sentence when ok is false. */
  error?: string;
}

// --- cad --- (types)

/** Simplifier presets: Low 50k, Medium 150k (default), High 400k triangles, or Original. */
export type CadQuality = 'low' | 'medium' | 'high' | 'original';
export interface CadImportOptions {
  /** The caller's id for this job: cad.cancel(jobId) and the 'cad.progress' events use it. */
  jobId: string;
  /** Default 'medium'. */
  quality?: CadQuality;
  /** A triangle budget instead of the preset's. */
  triangles?: number;
  /** The user accepted the memory warning of an earlier 'confirmMemory' result. */
  allowLowMemory?: boolean;
}
/** One part of an imported model (names from the assembly tree, colors from the faces). */
export interface CadPartSummary {
  name: string;
  /** "#RRGGBB". */
  color: string;
  triangles: number;
}
/**
 * The end of a cad.import or cad.reprocess job.  confirmMemory: the estimate (60 x the STEP size) is above 70 percent
 * of the free memory, so nothing ran; call again with allowLowMemory to go on.  Refusals (a STEP over 200 MB, an
 * unreadable file) are thrown errors with the next steps in the message.
 */
export type CadJobResult =
  | {
      status: 'ok';
      key: string;
      fromCache: boolean;
      parts: CadPartSummary[];
      triangles: number;
      originalTriangles: number;
      /** Inches: [minX, minY, minZ, maxX, maxY, maxZ]. */
      bbox: [number, number, number, number, number, number];
      /** What the reader could not use, as sentences for the person. */
      warnings: string[];
    }
  | { status: 'confirmMemory'; estimateBytes: number; freeBytes: number }
  | { status: 'canceled' };
export interface CadExportOptions {
  jobId: string;
  quality?: CadQuality;
  triangles?: number;
  /** meshopt (default): EXT_meshopt_compression + KHR_mesh_quantization; none: an uncompressed GLB (AdvantageScope). */
  compression?: 'meshopt' | 'none';
  /** The GLB file name (default robot.glb); robot3d.json is written next to it. */
  fileName?: string;
  /**
   * Parts that stay their own nodes instead of joining their color (the components' parts of the sidecar being saved;
   * an existing robot3d.json's component parts stay their own nodes too).
   */
  keepParts?: string[];
  /**
   * The align step's choices (W16-e): the worker runs shared/cad/align.ts alignModel with them on the cached
   * import.  Absent: the default alignment (the file's units or a guess, its up axis, +X forward, the lowest point as
   * the floor, and the frame center at the origin).
   */
  alignment?: CadExportAlignment;
}
/** CadExportOptions.alignment: alignModel's input (shared/cad/align.ts AlignInput) without the geometry the worker reads. */
export type CadExportAlignment = Partial<Pick<import('./cad/align').AlignInput, 'units' | 'upAxis'>> &
  Pick<import('./cad/align').AlignInput, 'forward' | 'floorOffsetIn' | 'trackingOffset' | 'centerIn'>;
export interface CadExportResult {
  status: 'ok' | 'canceled';
  glbPath?: string;
  jsonPath?: string;
  /** The GLB size (warn above 5 MB). */
  bytes?: number;
}
export interface CadCacheEntry {
  key: string;
  /** The imported file's name. */
  name?: string;
  bytes: number;
  /** ms since the epoch. */
  modified: number;
}
export interface CadCacheInfo {
  dir: string;
  bytes: number;
  /** 2 GB: the oldest entries go first above it. */
  capBytes: number;
  entries: CadCacheEntry[];
}
/** Staged progress: Reading, Building parts, Simplifying (per try), Writing. */
export interface CadProgressEvent {
  jobId: string;
  stage: 'reading' | 'building' | 'simplifying' | 'writing' | 'done';
  elapsedMs: number;
  /** Reading: about 2.5 s per MB of STEP. */
  estimateMs?: number;
  /** Simplifying: which try. */
  attempt?: number;
}
/** cad.importOfficialField's options. */
export interface OfficialFieldImportOptions {
  /** The caller's id for this import: cad.cancel(jobId) and the 'cad.progress' events use it. */
  jobId: string;
  /** The user accepted the memory warning of an earlier 'confirmMemory' result. */
  allowLowMemory?: boolean;
}
/**
 * The end of cad.importOfficialField.  confirmMemory: as for cad.import (nothing ran; call again with allowLowMemory).
 * Refusals (not a field CAD zip or STEP file, a destination inside a project or repository) are thrown errors.
 */
export type OfficialFieldImportResult =
  | { status: 'ok'; info: OfficialFieldInfo }
  | { status: 'confirmMemory'; estimateBytes: number; freeBytes: number }
  | { status: 'canceled' };
/** A preset's official field on this computer (cad.officialFieldInfo). */
export interface OfficialFieldInfo {
  presetId: string;
  /** True when the GLB and its .json are in <userData>/field-cad. */
  cached: boolean;
  /** The GLB (meters, in the official CAD's own frame; the renderer places it with the preset's officialCad map). */
  glbPath?: string;
  /** The GLB and the .json together. */
  bytes?: number;
  /** When it was imported (ms since the epoch). */
  modified?: number;
  triangles?: number;
  /** The imported file's name (the zip or the STEP file). */
  sourceName?: string;
  /** The first 8 hex digits of the STEP file's sha256. */
  sha8?: string;
}
/** cad.importAdvantageScope's options. */
export interface AdvantageScopeImportOptions {
  /** The caller's id for this import: cad.cancel(jobId) and the 'cad.progress' events use it. */
  jobId: string;
  /** Default 'medium'; the folder's disableSimplification makes it 'original'. */
  quality?: CadQuality;
  /** The user accepted the memory warning of an earlier 'confirmMemory' result. */
  allowLowMemory?: boolean;
}
/**
 * What an AdvantageScope folder brings besides the parts, in its own robot frame (inches from the published pose on the
 * floor, +X forward, +Y left, +Z up): its cameras as camera points, and its components (each "Component <n>", turning
 * about +Z through its zeroed origin, with no robot value yet), in the folder's order.
 */
export interface AdvantageScopeSeed {
  name: string;
  pois: import('./robot3d').Poi[];
  components: import('./robot3d').Component[];
  /** Plain sentences about values the folder had wrong (a default was used for each). */
  warnings: string[];
}
/** The end of cad.importAdvantageScope: as cad.import, plus the seed and the quality used. */
export type AdvantageScopeImportResult =
  | (Extract<CadJobResult, { status: 'ok' }> & { quality: CadQuality; seed: AdvantageScopeSeed })
  | { status: 'confirmMemory'; estimateBytes: number; freeBytes: number }
  | { status: 'canceled' };
/** cad.exportAdvantageScope's options. */
export interface AdvantageScopeExportOptions {
  jobId: string;
  /** The folder of the saved model (robot.glb and robot3d.json; modelStore.ts saveFolderFor). */
  sourceDir: string;
  /** Replace an existing Robot_<Name> folder (the user said yes to 'confirmReplace'). */
  replace?: boolean;
}
/** The end of cad.exportAdvantageScope: the folder written and its files, or the question before a replace. */
export type AdvantageScopeExportResult =
  | { status: 'ok'; folder: string; files: string[]; bytes: number }
  | { status: 'confirmReplace'; folder: string }
  | { status: 'canceled' };

// --- template --- (types)

/** app/shared/templateInfo.json plus where the bundled zip is. */
export interface TemplateInfo {
  /** The zip is in the app's resources (process.resourcesPath/template packaged, app/resources/template in dev). */
  available: boolean;
  name?: string;
  version?: string;
  commit?: string;
  /** The Kinetic library version the template was built against. */
  kineticVersion?: string;
  sha256?: string;
  /** The drive questions New project asks, read from the bundled template (absent when it has none, or it is unreadable). */
  newProject?: TemplateNewProjectChoices;
}
/** The drive choices of the bundled template (2.8; electron/lib/templateCreate.ts). */
export interface TemplateNewProjectChoices {
  /** kinetic.project.json robot.drivetrain as the template ships it. */
  drivetrain: string;
  /** The drivetrains New project offers, the shipped one first. */
  drivetrains: string[];
  /** Setup.DRIVE_MOTOR as shipped and its choices (catalog ids, then sdk and custom); null when the map has none. */
  driveMotor: { value: string; choices: string[] } | null;
  /** Localizer.TYPE (where the robot's position comes from) as shipped and its choices; null when the map has none. */
  localizer: { value: string; choices: string[] } | null;
  /** The chassis presets New project offers, in file order: only those whose every value the map lists. */
  chassisPresets: TemplateChassisPreset[];
}
/** One chassis preset (kinetic.template.json chassisPresets.<name>): written once as literals, ids only. */
export interface TemplateChassisPreset {
  name: string;
  label: string;
  description: string | null;
  /** robot.drivetrain, or null when the preset leaves it. */
  drivetrain: string | null;
  /** Target id to the id it writes, e.g. {"Setup.DRIVE_MOTOR": "gobilda-5203-312"}. */
  values: Record<string, string>;
}
export interface TemplateCreateRequest {
  /** Absolute folder the project folder goes in. */
  parentDir: string;
  /** The new project folder's name (no path characters); it must not exist or must be empty. */
  folderName: string;
  /** 1 to 5 digits. */
  teamNumber: string;
  teamName: string;
  robotName: string;
  /** Moves the team's Java packages (the Android namespace stays); omitted: unchanged. */
  javaPackage?: string;
  /**
   * A chassis preset of the template (TemplateChassisPreset.name), written once as literals; drivetrain, driveMotor,
   * and localizer below win over its values.  Omitted: none.
   */
  chassisPreset?: string;
  /** kinetic.project.json robot.drivetrain: mecanum, xdrive, or tank.  Omitted: as the template ships it. */
  drivetrain?: string;
  /** Setup.DRIVE_MOTOR: one of its map choices that Kinetic's motor catalog has, sdk, or custom.  Omitted: as shipped. */
  driveMotor?: string;
  /** Localizer.TYPE: one of its map choices.  Omitted: as shipped. */
  localizer?: string;
  /** git init, git add -A, and a first commit when git has a user identity (otherwise init only). */
  gitInit: boolean;
}
export interface TemplateCreateResult {
  ok: boolean;
  /** The created project folder. */
  projectDir: string;
  /** committed, initOnly (git has no user identity), off (gitInit false), or missing (git is not installed). */
  git: 'committed' | 'initOnly' | 'off' | 'missing';
  /** What was done, one line each, for the progress log. */
  log: string[];
  /** One sentence when ok is false. */
  error?: string;
}

// --- recorderVideo --- (types)

/** The size cap of one recording's video sidecar files, all cameras together (200 MB). */
export const VIDEO_SIDECAR_MAX_BYTES = 200 * 1024 * 1024;
/** Frames per second the renderer records at most. */
export const VIDEO_SIDECAR_MAX_FPS = 5;
/** The widest frame the renderer records (px; larger frames are scaled down first). */
export const VIDEO_SIDECAR_MAX_WIDTH = 640;
/** One line of <recording>.<camera>.frames.jsonl: lt = the recording's laptop time; off, len = bytes in the .mjpeg. */
export interface VideoFrameIndexEntry {
  lt: number;
  off: number;
  len: number;
}
export interface VideoAppendResult {
  /** The frame's index entry (absent when capped). */
  entry?: VideoFrameIndexEntry;
  /** Total sidecar bytes of the recording so far. */
  bytes: number;
  /** The cap was reached: this frame and every later one are not written. */
  capped: boolean;
}
export interface VideoSidecarInfo {
  camera: string;
  /** The .mjpeg file. */
  file: string;
  /** The .frames.jsonl file. */
  indexFile: string;
  bytes: number;
  frames: number;
}

// ---------------------------------------------------------------------------------------------------------------
// The simulator that ships with the app (simulator.*, electron/ipc/simulator.ts): a demo robot on this laptop, for a
// team with no robot at hand.  One at a time; it stops when Kinetic quits.  No call takes an argument, so the page can
// never choose what runs.
// ---------------------------------------------------------------------------------------------------------------

export interface SimulatorStatus {
  state: 'off' | 'starting' | 'running';
  /** The port on this laptop it answers on, while it runs. */
  port: number | null;
  /** Why the last start failed or the last run ended by itself, in plain words. */
  error: { kind: 'noJava' | 'portBusy' | 'failed' | 'stopped'; text: string } | null;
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

// --- g47-play --- (G47 Run sim on the 3D Field page; electron/ipc/simRun.ts builds it, registered in ipc/index.ts)
// The project's sim command (Settings > Project, saved on this laptop per project folder) runs in the project folder as
// an argument list: never a shell string. A Gradle wrapper named first (gradlew, ./gradlew, or gradlew.bat) runs the
// platform's wrapper with the build's JDK; on Windows a .bat or .cmd runs through cmd.exe, so its arguments must be
// plain words (SIM_CMD_ARG_RE). One run at a time; Stop and quitting Kinetic end its whole process tree. When it ends,
// the newest .wpilog that appeared in the named log folder after the start is its "Last sim run".
// The namespace is added to KineticNativeApi by declaration merging, so the contract stays one block.

/** What the renderer asks to run: the project folder, the command as arguments, and the log folder inside it. */
export interface SimRunStart {
  /** Absolute project folder: the working folder of the run. */
  dir: string;
  /** The command and its arguments, as the user wrote them (parseSimCommand). */
  argv: string[];
  /** Folder of the run's .wpilog files, relative to `dir` ('' = none). */
  logDir?: string;
}

/** A .wpilog the run wrote. */
export interface SimRunLog {
  path: string;
  name: string;
  size: number;
  /** Modification time (ms). */
  modified: number;
}

export interface SimRunStatus {
  /** idle = never ran since Kinetic started; exited = the last run ended (by itself or by Stop). */
  state: 'idle' | 'running' | 'exited';
  dir: string;
  argv: string[];
  /** Wall-clock ms. */
  startedAt: number | null;
  endedAt: number | null;
  /** Exit code once ended (null while running or when it never started). */
  exitCode: number | null;
  /** The run ended because of Stop (or Kinetic quitting). */
  stopped: boolean;
  /** Why the run could not start or failed to run, in plain words. */
  error: string | null;
  /** The run's log (set when it ends and a new .wpilog is in the log folder). */
  lastLog: SimRunLog | null;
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

/** Arguments a cmd.exe run (.bat or .cmd) may take: plain words, paths, and Gradle -P/-D flags, nothing cmd.exe expands. */
export const SIM_CMD_ARG_RE = /^[A-Za-z0-9_:.\-=/@+,\\]+$/;
/** A file older than the run's start by up to this much still counts (file system clock rounding). */
export const SIM_LOG_SLACK_MS = 2000;
/** Lines of output kept for status and errors. */
export const SIM_OUTPUT_LINES = 300;

/**
 * A command line as arguments: split at spaces; "double" or 'single' quotes keep spaces in one argument (backslashes
 * stay as written, for Windows paths). An error for an empty command or an unclosed quote.
 */
export function parseSimCommand(text: string): { argv: string[] } | { error: string } {
  const argv: string[] = [];
  let cur = '';
  let inArg = false;
  let quote: '"' | "'" | null = null;
  for (const ch of text.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      inArg = true;
    } else if (/\s/.test(ch)) {
      if (inArg) argv.push(cur);
      cur = '';
      inArg = false;
    } else {
      cur += ch;
      inArg = true;
    }
  }
  if (quote) return { error: `The command has an unclosed ${quote === '"' ? 'double' : 'single'} quote.` };
  if (inArg) argv.push(cur);
  if (!argv.length || !argv[0]) return { error: 'The command is empty.' };
  if (argv.some((a) => a.includes('\0') || /[\r\n]/.test(a))) return { error: 'The command has a character that is not allowed.' };
  return { argv };
}

/** The arguments as one line for people (an argument with a space is shown in double quotes). */
export function simCommandText(argv: readonly string[]): string {
  return argv.map((a) => (a === '' || /\s/.test(a) ? `"${a}"` : a)).join(' ');
}

/** true when the first argument names the project's Gradle wrapper (gradlew, ./gradlew, .\gradlew, or gradlew.bat). */
export function isGradleWrapperArg(a: string): boolean {
  return /^(\.[\\/])?gradlew(\.bat)?$/i.test(a);
}

/** The log folder as a relative path inside the project ('' for none), or an error for one that leaves the project. */
export function checkSimLogDir(v: unknown): { dir: string } | { error: string } {
  const s = typeof v === 'string' ? v.trim().replace(/\\/g, '/').replace(/\/+$/, '') : '';
  if (!s) return { dir: '' };
  if (s.startsWith('/') || /^[A-Za-z]:/.test(s) || s.split('/').some((p) => p === '..') || s.includes('\0')) {
    return { error: 'The log folder must be a folder inside the project folder, such as build/sim-runs.' };
  }
  return { dir: s };
}

/** The run's log: the newest .wpilog of `files` changed at or after the run started (null when none). */
export function pickSimRunLog<T extends { name: string; modified: number }>(files: readonly T[], startedAt: number): T | null {
  let best: T | null = null;
  for (const f of files) {
    if (!/\.wpilog$/i.test(f.name) || !(f.modified >= startedAt - SIM_LOG_SLACK_MS)) continue;
    if (!best || f.modified > best.modified) best = f;
  }
  return best;
}
