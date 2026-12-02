// controls.* channels: the Controllers page's project copy of the control profiles,
// <projectDir>/TeamCode/src/main/assets/kinetic/controls.json.  A separate namespace from autos.* (autos.write and
// isValidAutoPath are unchanged).  The checks and file work live in electron/lib/controlsFile.ts (node-tested).
import type { ControlsFileInfo, ControlsFileRead, ControlsWriteResult } from '../../shared/ipc';
import { controlsFileInfo, readControlsFile, writeControlsFile } from '../lib/controlsFile';
import type { Handler } from './util';

export const controlsHandlers = {
  'controls.projectFile': (projectDir): Promise<ControlsFileInfo> => controlsFileInfo(projectDir),
  'controls.read': (projectDir): Promise<ControlsFileRead | null> => readControlsFile(projectDir),
  'controls.write': (projectDir, text, opts): Promise<ControlsWriteResult> => writeControlsFile(projectDir, text, opts),
} satisfies Record<string, Handler>;
