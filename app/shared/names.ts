// Names in one place, so the product / library rename is one edit.
export const PRODUCT = 'Kinetic';
/** Robot-library id used in paths: TeamCode/src/main/java/com/<LIB>, TeamCode/<LIB>.gradle. */
export const LIB = 'kinetic';
/** TeamCode's Java source root inside an FTC project ('/'-separated; split it for an OS path). */
export const TEAMCODE_JAVA_PATH = 'TeamCode/src/main/java';
export const LIB_JAVA_PATH = `${TEAMCODE_JAVA_PATH}/com/${LIB}`;
export const LIB_GRADLE = `${LIB}.gradle`;
export const DEFAULT_TASK = ':TeamCode:assembleDebug';
/** The debug APK inside an FTC project ('/'-separated; split it for an OS path). */
export const APK_REL = 'TeamCode/build/outputs/apk/debug/TeamCode-debug.apk';
export const WIFI_ADB = '192.168.43.1:5555';
export const DEFAULT_COMMIT_MESSAGE = `Tuned values from ${PRODUCT}`;
/** URL scheme the main process uses to serve local images (docs pictures). */
export const LOCAL_FILE_SCHEME = `${LIB}-file`;
/** --bg of the ink (dark) and paper (light) themes (styles/brand.css): the window color before the first paint. */
export const INK_BG = '#15101f';
export const PAPER_BG = '#f6f2fb';
