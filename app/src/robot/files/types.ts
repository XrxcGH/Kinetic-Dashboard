// The robot files service (FRC-SPEC §3.2 and §3.5, plan item 12 prerequisite P1): pages never fetch robot URLs
// themselves; they ask robotFiles() (robot/files/index.ts).  KineticRobotFiles (robot/files/kinetic.ts) wraps the Kinetic
// server's HTTP endpoints (shared/protocol.ts HTTP_ENDPOINTS) over the current route, Wi-Fi or the USB cable's adb
// forwards; an FRC service (plan S16: SFTP, the team's WebServer, riolog) implements the same interface.
//
// The read methods answer with the server's Response, so each caller keeps its own status handling (404 on an older
// robot, the truncation header, its timeout through init.signal).  Every write asks the robot-write gate
// (robot/writeGate.ts canWriteToRobot) first and rejects with its reason when refused.
//
// Type-only module.
import type { ResultMsg } from '@shared/protocol';
import type { AdbFile } from '@shared/ipc';
import type { DataLogFile } from '../../pages/logs/hubLogs';

/** The fetch options a caller may pass: its own abort signal (timeouts) and cache mode. */
export type RobotFilesInit = Pick<RequestInit, 'signal' | 'cache'>;

/** The USB robot-log list (1.9.8): one device's log files over its USB cable. */
export interface UsbLogList {
  /** The files of the usual log folders (shared/ipc.ts USB_LOG_DIRS), data logs among them. */
  files: AdbFile[];
  /**
   * Every data log (.wpilog) found on the device, each with the kind its header names (pages/logs/hubLogs.ts); null
   * when the device shell could not run the search (the caller keeps the usual folders' data logs then).
   */
  dataLogs: DataLogFile[] | null;
}

export interface RobotFiles {
  /** Which robot software serves the files. */
  readonly kind: 'kinetic';
  /** The robot's hello as JSON (HelloMsg without t): coexisting tools, the server port, cameras. */
  info(init?: RobotFilesInit): Promise<Response>;
  /** The robot log as text: its tail (last ~512 KB), or with `full` the whole log (404 on a robot that cannot). */
  robotLog(full: boolean, init?: RobotFilesInit): Promise<Response>;
  /** The robot's log files as JSON [{name, size, modified}] (the robot log and its siblings, and the match logs). */
  listLogs(init?: RobotFilesInit): Promise<Response>;
  /**
   * The USB robot-log list (1.9.8; desktop app only): a device's log files on a USB cable, by its adb serial.  Rejects
   * when the usual folders cannot be listed.
   */
  usbLogs(serial: string): Promise<UsbLogList>;
  /** One file of listLogs, by its listed name. */
  logFile(name: string, init?: RobotFilesInit): Promise<Response>;
  /** The zip of the robot code's source embedded at build time (404 when none). */
  sourceZip(init?: RobotFilesInit): Promise<Response>;
  /** Auto Builder: the robot's auto files (RobotAutoList JSON). */
  listAutos(init?: RobotFilesInit): Promise<Response>;
  /** Auto Builder: one auto file's text, by its relative path ("paths/Left 1.kpath"). */
  getAuto(path: string, init?: RobotFilesInit): Promise<Response>;
  /** Auto Builder: writes one auto file (RobotAutoPutResult JSON).  Gated. */
  putAuto(path: string, text: string, init?: RobotFilesInit): Promise<Response>;
  /** Auto Builder: deletes one auto file (RobotAutoDeleteResult JSON).  Gated. */
  deleteAuto(path: string, init?: RobotFilesInit): Promise<Response>;
  /** The robot's active hardware configuration as ActiveConfigJson (404 when it has none, or on an older library). */
  activeConfig(init?: RobotFilesInit): Promise<Response>;
  /** The dashboard layout stored on the robot (404 when none). */
  getLayout(init?: RobotFilesInit): Promise<Response>;
  /** Stores a dashboard layout on the robot; the robot's answer.  Gated. */
  putLayout(layout: unknown): Promise<ResultMsg>;
  /** The URL of a camera stream or camera API path through the robot ("/camera/limelight", or a full robot URL). */
  cameraProxy(path: string): string;
  /**
   * Where the main process reaches the robot server for its downloads (robot code, the robot log, one log file) over
   * the current route: the robot's address on Wi-Fi, or the 1.8.2 USB adb forwards of the server port and of the RC
   * console port (rcPort 0 when that port has no forward yet).
   */
  downloadEndpoint(): { host: string; port: number; rcPort: number };
}
