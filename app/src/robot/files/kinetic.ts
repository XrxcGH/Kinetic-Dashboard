// The robot files service for the FTC Kinetic library (plan item 12 P1; robot/files/types.ts): the Kinetic server's HTTP
// endpoints, reached over the current route (robot/store.ts robotHttpUrl: the robot's address on Wi-Fi, the adb forward
// of the server's port on a USB cable).
import { HTTP_ENDPOINTS, type ResultMsg } from '@shared/protocol';
import { robotHttpUrl, robotServerEndpoint, useRobot } from '../store';
import { canWriteToRobot, WriteRefusedError, type RobotWriteAction } from '../writeGate';
import type { RobotFiles, RobotFilesInit } from './types';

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
  getLayout: (init) => get(HTTP_ENDPOINTS.layout, init),
  // A Kinetic command: the store's request() asks the gate.
  putLayout: (layout): Promise<ResultMsg> => useRobot.getState().request({ t: 'layoutPut', layout }),
  cameraProxy: (path) => robotHttpUrl(path),
  downloadEndpoint: () => robotServerEndpoint(),
};
