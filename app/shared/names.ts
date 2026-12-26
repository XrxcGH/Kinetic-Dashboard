// Names in one place, so the product / library rename is one edit.
export const PRODUCT = 'Kinetic';
/** Robot-library id used in paths: TeamCode/src/main/java/com/<LIB>, TeamCode/<LIB>.gradle. */
export const LIB = 'kinetic';
/** TeamCode's Java source root inside an FTC project ('/'-separated; split it for an OS path). */
export const TEAMCODE_JAVA_PATH = 'TeamCode/src/main/java';
/** TeamCode's Kotlin source root (the standard Gradle Kotlin source set), next to the Java one. */
export const TEAMCODE_KOTLIN_PATH = 'TeamCode/src/main/kotlin';
export const LIB_JAVA_PATH = `${TEAMCODE_JAVA_PATH}/com/${LIB}`;
export const LIB_GRADLE = `${LIB}.gradle`;
/** Folder in the project folder that keeps the files a library update replaced. */
export const LIB_BACKUP_DIR = `${LIB}-backup`;
export const DEFAULT_TASK = ':TeamCode:assembleDebug';
/** The debug APK inside an FTC project ('/'-separated; split it for an OS path). */
export const APK_REL = 'TeamCode/build/outputs/apk/debug/TeamCode-debug.apk';
export const WIFI_ADB = '192.168.43.1:5555';
/** The desktop app's releases page (the updater's release notes and downloads, and the browser build's download link). */
export const RELEASES_URL = 'https://github.com/XrxcGH/Kinetic-Dashboard/releases';
export const DEFAULT_COMMIT_MESSAGE = `Tuned values from ${PRODUCT}`;
/**
 * The Groundwork endorsement (brand brief 4.6): Kinetic keeps its own name, icon, and palette (Iris; the Groundwork
 * product colors are the Graphite theme), and carries this line with the Groundwork mark
 * (src/components/brand/groundworkGeometry.ts) in Settings > About and at
 * the foot of the READMEs.  Set in Spline Sans Mono caps.
 */
export const GROUNDWORK_LINE = 'A GROUNDWORK ROBOTICS PROJECT';
/** The name-only credit (Groundwork AGENTS.md, decided 2026-12-20): the installer sidebar and the disk image carry it alone. */
export const GROUNDWORK_NAME = 'Groundwork Robotics';
/** The startup screen's footer: the name only, with no Groundwork mark and no caps line. */
export const STARTUP_CREDIT = `${PRODUCT} by ${GROUNDWORK_NAME}`;
export const GROUNDWORK_URL = 'https://groundworkrobotics.org';
/** The main process's first log line: "Kinetic 1.9.9, a Groundwork Robotics project". */
export function startupLogLine(version: string): string {
  return `${PRODUCT} ${version}, a Groundwork Robotics project`;
}
/** URL scheme the main process uses to serve local images (docs pictures). */
export const LOCAL_FILE_SCHEME = `${LIB}-file`;
/** --bg of the default theme (Iris) in dark and light (styles/brand.css): the window color before the first paint. */
export const INK_BG = '#15101f';
export const PAPER_BG = '#f6f2fb';
/**
 * The Kinetic assets folder of an FTC project, as path segments: Auto Builder files and the Controllers page's
 * controls.json live here (electron/ipc/autos.ts calls it PROJECT_SUFFIX).
 */
export const KINETIC_ASSETS_SEGMENTS = ['TeamCode', 'src', 'main', 'assets', 'kinetic'] as const;
/** The Controllers page's project copy of the control profiles, inside KINETIC_ASSETS_SEGMENTS. */
export const CONTROLS_FILE = 'controls.json';
/** Appended to a file's name for the copy kept before it is overwritten ("controls.json.kinetic-bak"). */
export const CONTROLS_BACKUP_SUFFIX = '.kinetic-bak';
/** Largest controls.json the app reads or writes (bytes, UTF-8). */
export const CONTROLS_FILE_MAX_BYTES = 262144;
