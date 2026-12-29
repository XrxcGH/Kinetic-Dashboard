// Registers every IPC channel of shared/ipc.ts (KineticNativeApi).  Channel name = "<namespace>.<method>", args positional.
// The `Channel` type below makes TypeScript fail if a channel of the contract has no handler.
import { ipcMain } from 'electron';
import type { KineticNativeApi } from '../../shared/ipc';
import { adbHandlers } from './adb';
import { autosHandlers } from './autos';
import { cadHandlers } from './cad';
import { apkPath, startBuild } from './build';
import { controlsHandlers } from './controls';
import { draftHandlers } from './drafts';
import { fileHandlers } from './files';
import { gitHandlers } from './git';
import { killProc } from './proc';
import { pageStorageHandlers, registerPageStorage } from './pageStorage';
import { PENDING_HANDLERS } from './pending';
import { pedroAutoTuneHandlers } from './pedroAutoTune';
import { powerSaveHandlers } from './powerSave';
import { installLib, projectInfo } from './project';
import { downloadRobotFile, downloadRobotLog, downloadSource, downloadSourceAsProject } from './robot';
import { rrTuningHandlers } from './rrTuning';
import { seasonsHandlers } from './seasons';
import { settingsHandlers } from './settings';
import { simRunHandlers } from './simRun';
import { simulatorHandlers } from './simulator';
import { statsHandlers } from './stats';
import { createFile, fieldDocs, scanControls, writeTargets, writeTunables } from './source';
import { storageHandlers } from './storage';
import { templateHandlers } from './template';
import { usbLinkHandlers } from './usbLink';
import { detectTools, findAdvantageScope, openInAndroidStudio, openInVSCode, openRevHardwareClient } from './tools';
import { str, type Handler } from './util';
import { videoHandlers } from './video';
import { windowHandlers } from './window';
import { updateHandlers } from '../updater';

type Channel = { [NS in keyof KineticNativeApi]: `${NS & string}.${keyof KineticNativeApi[NS] & string}` }[keyof KineticNativeApi];

const handlers: Record<Channel, Handler> = {
  ...settingsHandlers,
  ...fileHandlers,
  ...storageHandlers,
  ...pageStorageHandlers,
  ...draftHandlers,
  ...gitHandlers,
  ...adbHandlers,
  ...usbLinkHandlers,
  ...autosHandlers,
  ...controlsHandlers,
  ...seasonsHandlers,
  ...updateHandlers,
  ...windowHandlers,
  ...videoHandlers,
  ...pedroAutoTuneHandlers,
  ...rrTuningHandlers,
  ...cadHandlers,
  ...templateHandlers,
  ...simRunHandlers,
  ...simulatorHandlers,
  ...powerSaveHandlers,
  ...statsHandlers,
  ...PENDING_HANDLERS, // typed but not built yet; see pending.ts for the rule
  'tools.detect': () => detectTools(true),
  'tools.openInAndroidStudio': openInAndroidStudio,
  'tools.openInVSCode': openInVSCode,
  'tools.openRevHardwareClient': openRevHardwareClient,
  'tools.findAdvantageScope': findAdvantageScope,
  'project.info': projectInfo,
  'project.installKinetic': installLib,
  'build.start': startBuild,
  'build.apkPath': apkPath,
  'proc.kill': (id) => killProc(str(id, 'id')),
  'robot.downloadSource': downloadSource,
  'robot.downloadSourceAsProject': downloadSourceAsProject,
  'robot.downloadRobotLog': downloadRobotLog,
  'robot.downloadRobotFile': downloadRobotFile,
  'source.writeTunables': writeTunables,
  'source.writeTargets': writeTargets,
  'source.createFile': createFile,
  'source.fieldDocs': fieldDocs,
  'source.scanControls': scanControls,
};

export const CHANNELS = Object.keys(handlers);

export function registerIpc() {
  registerPageStorage();
  for (const [channel, fn] of Object.entries(handlers)) {
    ipcMain.handle(channel, async (e, ...args) => {
      // Only the app's own pages may call native code (embedded <webview> robot pages may not).
      if (e.sender.getType() === 'webview') throw new Error('Not allowed');
      return fn(...args);
    });
  }
}
