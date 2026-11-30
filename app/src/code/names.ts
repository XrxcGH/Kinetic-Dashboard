// Names in one place, so the product / library rename is one edit.
export const PRODUCT = 'Kinetic';
/** Robot-library id used in paths: TeamCode/src/main/java/com/<LIB>, TeamCode/<LIB>.gradle. */
export const LIB = 'kinetic';
export const LIB_JAVA_PATH = `TeamCode/src/main/java/com/${LIB}`;
export const LIB_GRADLE = `${LIB}.gradle`;
export const DEFAULT_TASK = ':TeamCode:assembleDebug';
export const APK_REL = 'TeamCode/build/outputs/apk/debug/TeamCode-debug.apk';
export const WIFI_ADB = '192.168.43.1:5555';
export const DEFAULT_COMMIT_MESSAGE = `Tuned values from ${PRODUCT}`;
/** URL scheme the main process uses to serve local images (electron/main.ts LOCAL_FILE_SCHEME). */
export const LOCAL_FILE_SCHEME = `${LIB}-file`;
