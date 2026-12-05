// "Save your Code Editor changes first?" before Code & Deploy builds, deploys, commits, or changes which version is in
// the folder.  Those act on the files on disk, so unsaved editor text would be left out of the APK or the commit (or
// later saved over another version).
//
// Kept apart from editorStore, which loads with the editor (and CodeMirror), like unsavedGuard.ts: Code & Deploy
// imports this small module, and editorStore registers the real question when it loads.  Before that, no file can be
// open, so there is nothing to save.

let ask: ((action: string) => Promise<boolean>) | null = null;

/** editorStore's question (Save all / Don't save / Cancel); true to go on. */
export function registerSaveBefore(fn: (action: string) => Promise<boolean>) {
  ask = fn;
}

/**
 * Asks about unsaved Code Editor files before `action` ("building", "committing"...).  True to go on (saved, or the
 * student chose not to save, or nothing was unsaved); false on Cancel or when a save failed.
 */
export function saveEditorBefore(action: string): Promise<boolean> {
  return ask ? ask(action) : Promise.resolve(true);
}
