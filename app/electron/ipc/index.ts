// Registers every IPC channel of shared/ipc.ts (KineticNativeApi).  Channel name = "<namespace>.<method>", args positional.
// The `Channel` type below makes TypeScript fail if a channel of the contract has no handler.
import { ipcMain } from 'electron';
import type { KineticNativeApi } from '../../shared/ipc';
import { adbHandlers } from './adb';
import { autosHandlers } from './autos';
import { apkPath, startBuild } from './build';
import { fileHandlers } from './files';
import { gitHandlers } from './git';
import { killProc } from './proc';
import { installLib, projectInfo } from './project';
import { downloadRobotLog, downloadSource, downloadSourceAsProject } from './robot';
import { settingsHandlers } from './settings';
import { fieldDocs, writeTunables } from './source';
import { storageHandlers } from './storage';
import { detectTools, openInAndroidStudio, openInVSCode } from './tools';
import { str, type Handler } from './util';
import { updateHandlers } from '../updater';

type Channel = { [NS in keyof KineticNativeApi]: `${NS & string}.${keyof KineticNativeApi[NS] & string}` }[keyof KineticNativeApi];

/** Placeholder for a contract channel whose handler lands in a later step (Controllers IPC). */
const notYet: Handler = () => {
  throw new Error('Not available yet');
};

// Stubs for the contract channels added ahead of their handlers.  The Controllers IPC step replaces the first group
// (files, clipboard, source, controls) and the title bar main-process step replaces `window.*` (electron/ipc/window.ts).
const stubHandlers = {
  'fs.writeBinary': notYet,
  'clipboard.writePng': notYet,
  'source.scanControls': notYet,
  'controls.projectFile': notYet,
  'controls.read': notYet,
  'controls.write': notYet,
  // window.*: return quietly, as the real handlers do when there is no window
  'window.state': () => ({ frame: 'native', maximized: false, fullScreen: false, focused: true }),
  'window.setTitleBar': () => undefined,
  'window.close': () => undefined,
  'window.setFullScreen': () => undefined,
  'window.edit': () => undefined,
  'window.toggleDevTools': () => undefined,
  'window.reload': () => undefined,
  'window.busy': () => ({ jobs: [] }),
  'window.relaunch': () => undefined,
  'window.fitBesideDs': () => ({ ok: false, reserve: 0, clamped: false, tooSmall: false }),
} satisfies Partial<Record<Channel, Handler>>;

const handlers: Record<Channel, Handler> = {
  ...settingsHandlers,
  ...fileHandlers,
  ...storageHandlers,
  ...gitHandlers,
  ...adbHandlers,
  ...autosHandlers,
  ...updateHandlers,
  ...stubHandlers,
  'tools.detect': () => detectTools(true),
  'tools.openInAndroidStudio': openInAndroidStudio,
  'tools.openInVSCode': openInVSCode,
  'project.info': projectInfo,
  'project.installKinetic': installLib,
  'build.start': startBuild,
  'build.apkPath': apkPath,
  'proc.kill': (id) => killProc(str(id, 'id')),
  'robot.downloadSource': downloadSource,
  'robot.downloadSourceAsProject': downloadSourceAsProject,
  'robot.downloadRobotLog': downloadRobotLog,
  'source.writeTunables': writeTunables,
  'source.fieldDocs': fieldDocs,
};

export const CHANNELS = Object.keys(handlers);

export function registerIpc() {
  for (const [channel, fn] of Object.entries(handlers)) {
    ipcMain.handle(channel, async (e, ...args) => {
      // Only the app's own pages may call native code (embedded <webview> robot pages may not).
      if (e.sender.getType() === 'webview') throw new Error('Not allowed');
      return fn(...args);
    });
  }
}
