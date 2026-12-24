// Test stub of the 'electron' module for the template.* IPC tests (loaded through ./templateHooks.mjs): a development
// build (isPackaged false) whose app folder is globalThis.__templateAppDir, and no windows to broadcast to.
import os from 'node:os';

export const session = {};
export const app = {
  isPackaged: false,
  getVersion: () => '0.0.0-test',
  getAppPath: () => globalThis.__templateAppDir ?? os.tmpdir(),
  getPath: () => globalThis.__templateAppDir ?? os.tmpdir(),
};

export const BrowserWindow = { getAllWindows: () => [] };

export default { app, BrowserWindow };
