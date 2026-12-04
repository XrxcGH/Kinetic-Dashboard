// Test stub of the 'electron' module for the 7b S3 IPC tests (loaded through ./seasonHooks.mjs).  userData is the
// folder in globalThis.__kineticUserData; the trash deletes the file (the test checks that it is gone).
import fsp from 'node:fs/promises';

export const app = {
  getPath(name) {
    if (name !== 'userData') throw new Error(`stub: no path ${name}`);
    if (!globalThis.__kineticUserData) throw new Error('stub: set globalThis.__kineticUserData first');
    return globalThis.__kineticUserData;
  },
};

export const shell = {
  async trashItem(file) {
    (globalThis.__kineticTrashed ??= []).push(file);
    await fsp.rm(file, { force: true });
  },
};

export default { app, shell };
