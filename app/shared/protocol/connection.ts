// Ports, the robot's address, and the HTTP endpoints.

export const PROTOCOL_VERSION = 1;
export const DEFAULT_PORT = 5810;
/** The port the robot tries when DEFAULT_PORT is in use, or first when it yields 5810 to NextFTC (server.json). */
export const FALLBACK_PORT = 5812;
/**
 * Why the robot server is on its port: 'configured' = the port from server.json (5810 by default); 'fallback-busy' =
 * the configured port was in use when the Robot Controller app started; 'fallback-nextftc' = NextFTC's telemetry server
 * is in the robot code and the policy is 'yield'.
 */
export type ServerPortReason = 'configured' | 'fallback-busy' | 'fallback-nextftc';
/**
 * The robot's saved port settings (server.json in the Kinetic storage folder, /sdcard/FIRST/kinetic/server.json).
 * nextFtc: 'yield' = start on fallbackPort when NextFTC is in the robot code; 'keep' = stay on port (NextFTC's server
 * then cannot start).
 */
export interface ServerConfigInfo { port: number; fallbackPort: number; nextFtc: 'yield' | 'keep' }
/** hello.serverPort: the bound port, why, and (when the robot read server.json) the saved settings. */
export interface ServerPortInfo { port: number; reason: ServerPortReason; config?: ServerConfigInfo }
/** Other dashboards and libraries the robot can find in the robot code (hello.coexist ids). */
export const COEXIST_IDS = ['ftcDashboard', 'ftcDashboardLimelight', 'panels', 'panelsLimelight', 'nextFtc',
  'nextFtcCore', 'ivy', 'nextControl', 'nextFtcV2OpMode', 'ftclib', 'solverslib', 'pedroAutoTune'] as const;
/** One hello.coexist entry: a tool found in the robot code (id from COEXIST_IDS; unknown ids are allowed). */
export interface CoexistEntry { id: string; version?: string; ports?: number[]; note?: string }
export const DEFAULT_ROBOT_HOST = '192.168.43.1';

export const HTTP_ENDPOINTS = {
  info: '/api/info', // HelloMsg payload (without t)
  build: '/api/build', // BuildInfo JSON, 404 if the APK has no Kinetic snapshot
  sourceZip: '/api/source.zip', // zip of TeamCode/src/main (+ build.json) embedded at build time, 404 if none
  tunables: '/api/tunables', // TunablesMsg payload
  topics: '/api/topics', // {topics: TopicInfo[], values: Record<string, TopicValue>}
  /**
   * text/plain, tail (last ~512 KB, cut at a line) of the RC log: wherever RobotLog.getLogFilename points (usually
   * /sdcard/FIRST/robotControllerLog.txt).
   */
  robotLog: '/api/logs/robot',
  /**
   * text/plain, the WHOLE RC log, streamed (hello.features.logsFull).  Cap 32 MB: a larger file sends its last 32 MB
   * with the response header "X-Kinetic-Truncated: 1".  404 on an older robot (the app then falls back to robotLog).
   */
  robotLogFull: '/api/logs/robot/full',
  /**
   * JSON [{name, size, modified}] (hello.features.logsFull): only the RC log file and its siblings named
   * robotControllerLog*.txt, plus the files directly in the match-log folder (FIRST/matchlogs on a robot,
   * <storage>/FIRST/matchlogs in the simulator; omitted when unset or missing).
   */
  logsList: '/api/logs/list',
  /**
   * Prefix: '/api/logs/file/' + encodeURIComponent(name), one file from logsList, streamed.  The name must equal a listed
   * name exactly (after URL decoding); a name with '/', '\', or '..' is refused with 404.  Same 32 MB cap and header.
   */
  logFile: '/api/logs/file/',
  limelightStream: '/camera/limelight', // multipart/x-mixed-replace MJPEG proxied from the Limelight (172.29.0.1:5800)
  /**
   * Dashboard layout stored ON THE ROBOT (like Elastic's "Load layout from robot"): GET returns the JSON saved with
   * LayoutPutCmd (/sdcard/FIRST/kinetic/layout.json), else the APK asset kinetic/layout.json, else 404.
   */
  layout: '/api/layout',
  /** Auto Builder files on the robot: GET = RobotAutoList (SD card copies merged with APK assets, newer wins). */
  autos: '/api/autos',
  /**
   * One Auto Builder file, ?path=<rel> (see isValidAutoPath): GET = the file (header X-Kinetic-Source: sdcard | apk),
   * PUT = store the JSON body on the SD card (RobotAutoPutResult; atomic, max AUTO_FILE_MAX_BYTES), DELETE = remove the
   * SD card copy (RobotAutoDeleteResult).  Errors: 400 bad path or JSON, 404 missing, 411, 413, 415, 503 no storage.
   */
  autosFile: '/api/autos/file',
} as const;
