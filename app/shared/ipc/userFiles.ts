// Files Kinetic lists, reads, and writes for the person: Auto Builder files, unsaved code, season packs, and the practice log.

// ---------------------------------------------------------------------------------------------------------------
// Auto Builder.  root = an absolute folder that ends with TeamCode/src/main/assets/kinetic, or one chosen with
// autos.chooseFolder.  relPath = "kinetic.project.json" | "paths/<name>.kpath" | "autos/<name>.kauto"
// (isValidAutoPath in shared/protocol.ts).  Files outside the root (.., symlinks) are refused.
// ---------------------------------------------------------------------------------------------------------------

export interface AutoRootInfo {
  root: string;
  /**
   * true only when the folder holds an Auto Builder project: kinetic.project.json, a paths/ folder, or an autos/ folder.
   * The folder alone does not count (the Controllers page's controls.json also lives there).
   */
  exists: boolean;
  projectDir: string | null;
}
export interface AutoFileEntry {
  path: string; // relative, forward slashes
  size: number;
  mtime: number; // ms since the epoch
  hash: string; // autoFileHash (FNV-1a 32) of the bytes
}

/** Unsaved text of one file in the Code Editor (drafts.*). */
export interface CodeDraft {
  path: string;
  /** With \n line ends. */
  text: string;
  /** The file has CRLF line ends. */
  crlf: boolean;
  /** Modification time of the file the text is based on. */
  mtime: number | null;
  /** From an earlier run, and not answered yet: closing Kinetic keeps it. */
  kept?: boolean;
  /** When the text last changed (ms since 1970); missing in copies that 1.9.26 and older kept. */
  at?: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Season packs (seasons.*).  Imported packs live in <userData>/seasons/<name>.season.json, where
// name is the pack id (lowercase letters, digits, and dashes; SEASON_NAME_RE).  Packs shipped with Kinetic are bundled
// with the renderer (shared/seasons) and are never written, so an edited pack is always a copy.
// ---------------------------------------------------------------------------------------------------------------

/** A season file name: a pack id (lowercase letters, digits, and dashes, at most 64 characters). */
export const SEASON_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** The largest season pack seasons.write accepts (1 MB). */
export const SEASON_FILE_MAX_BYTES = 1024 * 1024;

export interface SeasonFileInfo {
  /** The pack id (the file name without .season.json). */
  name: string;
  file: string;
  size: number;
  /** ms since the epoch. */
  modified: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Practice log (practice.*).  One file per saved practice match in
// <userData>/practice/<day>/<name>.practice.json, where day is the local date (yyyy-mm-dd) of the match and name is the
// match id (lowercase letters, digits, and dashes, like practice-20261203-140322).  The renderer builds and reads the
// record itself (src/practice/record.ts); the main process only checks names, size, and the format string.
// ---------------------------------------------------------------------------------------------------------------

/** A practice log day folder: yyyy-mm-dd. */
export const PRACTICE_DAY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** A practice match file name: the match id (lowercase letters, digits, and dashes, at most 64 characters). */
export const PRACTICE_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** The largest practice match practice.write accepts (2 MB). */
export const PRACTICE_FILE_MAX_BYTES = 2 * 1024 * 1024;

export interface PracticeFileInfo {
  /** The day folder (yyyy-mm-dd). */
  day: string;
  /** The match id (the file name without .practice.json). */
  name: string;
  file: string;
  size: number;
  /** ms since the epoch. */
  modified: number;
}
