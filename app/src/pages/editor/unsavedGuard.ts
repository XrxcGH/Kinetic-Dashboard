// The Code Editor's unsaved-changes question before a quit Kinetic starts itself (Restart now in Settings, Restart and
// update).  The window's own unload question (electron/main.ts) comes too late for these: by then the update
// installer is already running, or a relaunch is armed, so a Cancel there would leave Kinetic half quit.
//
// Kept apart from editorStore, which loads with the editor (and CodeMirror): Settings and the update prompt import
// this small module, and editorStore registers the real question when it loads.  Before that, no file can be open.

let ask: ((action: string) => Promise<boolean>) | null = null;
/** When the student chose to quit without saving (ms), or null. */
let allowedAt: number | null = null;
/**
 * How long that choice holds.  A restart that does not quit (electron-updater reports a failed install as an 'error'
 * event and keeps running, without throwing) must not leave the unload question off for the rest of the session.
 */
const ALLOW_MS = 20_000;

/** editorStore's question (Save all / Don't save / Cancel); true to go on. */
export function registerUnsavedAsk(fn: (action: string) => Promise<boolean>) {
  ask = fn;
}

/** Asks about unsaved Code Editor files before `action` ("restarting"); false = Cancel.  Call keepUnsavedGuard() if the quit then fails. */
export function confirmUnsavedBeforeQuit(action: string): Promise<boolean> {
  return ask ? ask(action) : Promise.resolve(true);
}

/** The student chose to quit without saving: the window's unload question is skipped for the next ALLOW_MS. */
export function allowUnloadOnce() {
  allowedAt = Date.now();
}

/** The quit that confirmUnsavedBeforeQuit allowed did not happen: closing asks about unsaved changes again. */
export function keepUnsavedGuard() {
  allowedAt = null;
}

export function unloadAllowed(): boolean {
  if (allowedAt != null && Date.now() - allowedAt > ALLOW_MS) allowedAt = null;
  return allowedAt != null;
}
