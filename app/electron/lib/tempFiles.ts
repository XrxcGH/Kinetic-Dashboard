// Kinetic's temporary files (fs.writeTemp, item 11 S11): plain file names under os.tmpdir()/kinetic, a folder
// Kinetic removes when it quits (electron/main.ts will-quit).  "Open in AdvantageScope" writes its .wpilog there.
// Node-only (no electron import), so `node --test` can load it (tests/interop/advantageScopeOpen.test.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The folder name under the system temporary folder. */
export const TEMP_FOLDER = 'kinetic';

/** The longest temporary file name accepted (well under every platform's 255-character limit). */
export const TEMP_NAME_MAX = 120;

/** Kinetic's temporary folder. */
export function tempRoot(tmpdir = os.tmpdir()): string {
  return path.join(tmpdir, TEMP_FOLDER);
}

/**
 * A temporary file name from the renderer: a plain name with no folders, no path or Windows-reserved characters, no
 * control characters, not "." or "..", not ending in a dot or space, and at most TEMP_NAME_MAX characters.  Throws
 * otherwise (the caller makes the name safe first; this is the backstop).
 */
export function tempFileName(v: unknown): string {
  if (typeof v !== 'string') throw new Error('name must be a string');
  if (!v || v.length > TEMP_NAME_MAX || /[<>:"/\\|?*\x00-\x1f]/.test(v) || v === '.' || v === '..' || /[. ]$/.test(v)) {
    throw new Error(`Not a plain file name: ${JSON.stringify(v.slice(0, TEMP_NAME_MAX))}`);
  }
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(v)) throw new Error(`Not a plain file name: ${v}`);
  return v;
}

/** Where fs.writeTemp puts `name`. */
export function tempFilePath(name: unknown, tmpdir = os.tmpdir()): string {
  return path.join(tempRoot(tmpdir), tempFileName(name));
}

/** Removes Kinetic's temporary folder and everything in it; never throws (a file another program holds stays). */
export function removeTempRoot(tmpdir = os.tmpdir()): void {
  try {
    fs.rmSync(tempRoot(tmpdir), { recursive: true, force: true });
  } catch {
    /* a file still open in another program; the system cleans its temporary folder later */
  }
}
