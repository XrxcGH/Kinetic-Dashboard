// The folder the open dialogs start in.  Since Electron 43 a dialog without a defaultPath always starts in Downloads;
// before, the system started it in the folder used last.  Kept until Kinetic quits.
import path from 'node:path';

let lastDir: string | undefined;

/** Where a dialog starts: the path the caller asks for, else the folder the last dialog ended in. */
export function dialogStart(asked?: string): string | undefined {
  return asked || lastDir;
}

/** Remembers the folder that holds the file or folder the user chose. */
export function rememberDialogDir(chosen: string): void {
  lastDir = path.dirname(chosen);
}
