// The robot files service for the FTC Kinetic library (plan item 12 P1; robot/files/types.ts): the Kinetic server's HTTP
// endpoints, reached over the current route (robot/store.ts robotHttpUrl: the robot's address on Wi-Fi, the adb forward
// of the server's port on a USB cable), and a device's log files over adb on a USB cable (the 1.9.8 USB robot-log list).
import { HTTP_ENDPOINTS, type ResultMsg } from '@shared/protocol';
import { USB_LOG_DIRS } from '@shared/ipc';
import { native } from '../../lib/ipc';
import { DATA_LOG_FIND_CMD, isDataLogName, parseDataLogFind, withLogKinds, type DataLogFile } from '../../pages/logs/hubLogs';
import { robotHttpUrl, robotServerEndpoint, useRobot } from '../store';
import { canWriteToRobot, WriteRefusedError, type RobotWriteAction } from '../writeGate';
import type { RobotFiles, RobotFilesInit } from './types';

/** Folders per adb.listFiles call (electron/ipc/adb.ts MAX_LIST_DIRS). */
const LIST_DIRS_PER_CALL = 8;

/**
 * Every data log on the device: one `find` for *.wpilog under /sdcard/ (hubLogs.ts DATA_LOG_FIND_CMD), with `ls` for
 * the folders whose files it could not time, each with the kind its header names. null when the device shell could
 * not run it (the caller keeps the data logs of the usual folders then).
 */
async function listDataLogs(serial: string): Promise<DataLogFile[] | null> {
  let found: ReturnType<typeof parseDataLogFind>;
  try {
    const r = await native.adb.shell(DATA_LOG_FIND_CMD, serial);
    if (r.code === -1 && !r.stdout) return null;
    found = parseDataLogFind(r.stdout);
  } catch {
    return null;
  }
  const out = [...found.files];
  for (let i = 0; i < found.dirs.length; i += LIST_DIRS_PER_CALL) {
    try {
      const listed = await native.adb.listFiles(found.dirs.slice(i, i + LIST_DIRS_PER_CALL), serial);
      for (const f of listed) if (isDataLogName(f.path)) out.push(f);
    } catch {
      // A folder that cannot be listed leaves its files out; the rest of the list still shows.
    }
  }
  return withLogKinds(out, found.kinds);
}

/** GET (or `init.method`) of a path on the Kinetic server. */
function get(path: string, init?: RobotFilesInit & { method?: string; headers?: Record<string, string>; body?: string }): Promise<Response> {
  return fetch(robotHttpUrl(path), init);
}

/** Rejects (WriteRefusedError, the gate's reason) when the robot-write gate refuses the action. */
function gate(action: RobotWriteAction): void {
  const v = canWriteToRobot(action);
  if (!v.ok) throw new WriteRefusedError(v.reason);
}

const autoFile = (path: string) => `${HTTP_ENDPOINTS.autosFile}?path=${encodeURIComponent(path)}`;

export const kineticRobotFiles: RobotFiles = {
  kind: 'kinetic',
  info: (init) => get(HTTP_ENDPOINTS.info, init),
  robotLog: (full, init) => get(full ? HTTP_ENDPOINTS.robotLogFull : HTTP_ENDPOINTS.robotLog, init),
  listLogs: (init) => get(HTTP_ENDPOINTS.logsList, init),
  async usbLogs(serial) {
    const files = await native.adb.listFiles([...USB_LOG_DIRS], serial);
    return { files, dataLogs: await listDataLogs(serial) };
  },
  logFile: (name, init) => get(HTTP_ENDPOINTS.logFile + encodeURIComponent(name), init),
  sourceZip: (init) => get(HTTP_ENDPOINTS.sourceZip, init),
  listAutos: (init) => get(HTTP_ENDPOINTS.autos, init),
  getAuto: (path, init) => get(autoFile(path), init),
  async putAuto(path, text, init) {
    gate({ kind: 'file', op: 'putAuto', path });
    return get(autoFile(path), { ...init, method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: text });
  },
  async deleteAuto(path, init) {
    gate({ kind: 'file', op: 'deleteAuto', path });
    return get(autoFile(path), { ...init, method: 'DELETE' });
  },
  activeConfig: (init) => get(HTTP_ENDPOINTS.activeConfig, init),
  getLayout: (init) => get(HTTP_ENDPOINTS.layout, init),
  // A Kinetic command: the store's request() asks the gate.
  putLayout: (layout): Promise<ResultMsg> => useRobot.getState().request({ t: 'layoutPut', layout }),
  cameraProxy: (path) => robotHttpUrl(path),
  downloadEndpoint: () => robotServerEndpoint(),
};
