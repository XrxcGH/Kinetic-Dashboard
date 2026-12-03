// seasons.* channels: season packs the user imported, in <userData>/seasons/<name>.season.json (PRACTICE-MATCH-SPEC 4.4;
// item 7b plan S3).  Packs shipped with Kinetic are bundled with the renderer and never written here, so an edited
// pack is always a copy.  Safety: a name must be a pack id (SEASON_NAME_RE: lowercase letters, digits, and dashes), so
// a file can never leave the folder; writes must be a JSON object of at most SEASON_FILE_MAX_BYTES and are atomic
// (temp file + rename); deletes go to the OS trash.  The renderer validates the pack itself (shared/season.ts).
//
// practice.* (PRACTICE-MATCH-SPEC 4.8; item 7b plan S8): the practice log, one file per saved match in
// <userData>/practice/<day>/<name>.practice.json.  The same safety rules: day must be yyyy-mm-dd (PRACTICE_DAY_RE) and
// name a match id (PRACTICE_NAME_RE), so a file never leaves the folder; writes must be a kinetic.practice/1 JSON
// object of at most PRACTICE_FILE_MAX_BYTES and are atomic; deletes go to the OS trash.  The handlers live in
// `seasonsHandlers` too (one object spread into ipc/index.ts), so adding them needed no other main-process file.
import { app, shell } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  PRACTICE_DAY_RE,
  PRACTICE_FILE_MAX_BYTES,
  PRACTICE_NAME_RE,
  SEASON_FILE_MAX_BYTES,
  SEASON_NAME_RE,
  type PracticeFileInfo,
  type SeasonFileInfo,
} from '../../shared/ipc';
import { writeAtomic } from '../lib/atomicWrite';
import { str, type Handler } from './util';

/** File name suffix of a season pack. */
export const SEASON_FILE_SUFFIX = '.season.json';

const seasonsDir = () => path.join(app.getPath('userData'), 'seasons');

/** The checked pack id (the same rule as the validator's pack id, so a valid pack's id is always a valid name). */
export function seasonName(v: unknown): string {
  const n = str(v, 'season name');
  if (!SEASON_NAME_RE.test(n)) throw new Error(`Invalid season pack name: ${n}`);
  return n;
}

function seasonFile(name: unknown): string {
  return path.join(seasonsDir(), seasonName(name) + SEASON_FILE_SUFFIX);
}

async function fileInfo(name: string, file: string): Promise<SeasonFileInfo | null> {
  const st = await fsp.stat(file).catch(() => null);
  return st && st.isFile() ? { name, file, size: st.size, modified: st.mtimeMs } : null;
}

/** The text seasons.write accepts: a JSON object of at most SEASON_FILE_MAX_BYTES (UTF-8). */
export function checkSeasonText(v: unknown): string {
  const text = str(v, 'text');
  if (Buffer.byteLength(text, 'utf8') > SEASON_FILE_MAX_BYTES) throw new Error(`The season pack is larger than ${SEASON_FILE_MAX_BYTES / 1024 / 1024} MB.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('The season pack is not valid JSON.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('The season pack is not a JSON object.');
  return text;
}

// ------------------------------------------------------------------------------------------------ practice log

/** File name suffix of a saved practice match. */
export const PRACTICE_FILE_SUFFIX = '.practice.json';

const practiceDir = () => path.join(app.getPath('userData'), 'practice');

/** The checked day folder (yyyy-mm-dd). */
export function practiceDay(v: unknown): string {
  const d = str(v, 'practice day');
  if (!PRACTICE_DAY_RE.test(d)) throw new Error(`Invalid practice day: ${d}`);
  return d;
}

/** The checked match id (the file name). */
export function practiceName(v: unknown): string {
  const n = str(v, 'practice match name');
  if (!PRACTICE_NAME_RE.test(n)) throw new Error(`Invalid practice match name: ${n}`);
  return n;
}

function practiceFile(day: unknown, name: unknown): string {
  return path.join(practiceDir(), practiceDay(day), practiceName(name) + PRACTICE_FILE_SUFFIX);
}

async function practiceInfo(day: string, name: string, file: string): Promise<PracticeFileInfo | null> {
  const st = await fsp.stat(file).catch(() => null);
  return st && st.isFile() ? { day, name, file, size: st.size, modified: st.mtimeMs } : null;
}

/** The text practice.write accepts: a kinetic.practice/1 JSON object of at most PRACTICE_FILE_MAX_BYTES (UTF-8). */
export function checkPracticeText(v: unknown): string {
  const text = str(v, 'text');
  if (Buffer.byteLength(text, 'utf8') > PRACTICE_FILE_MAX_BYTES) throw new Error(`The practice match is larger than ${PRACTICE_FILE_MAX_BYTES / 1024 / 1024} MB.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('The practice match is not valid JSON.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('The practice match is not a JSON object.');
  const format = (parsed as { format?: unknown }).format;
  if (typeof format !== 'string' || !/^kinetic\.practice\/1(\.|$)/.test(format)) throw new Error('The practice match is not a kinetic.practice/1 file.');
  return text;
}

export const seasonsHandlers = {
  'seasons.list': async (): Promise<SeasonFileInfo[]> => {
    const dir = seasonsDir();
    const names = await fsp.readdir(dir).catch(() => [] as string[]);
    const out: SeasonFileInfo[] = [];
    for (const n of names) {
      if (!n.endsWith(SEASON_FILE_SUFFIX)) continue;
      const name = n.slice(0, -SEASON_FILE_SUFFIX.length);
      if (!SEASON_NAME_RE.test(name)) continue;
      const info = await fileInfo(name, path.join(dir, n));
      if (info) out.push(info);
    }
    return out.sort((a, b) => b.modified - a.modified || a.name.localeCompare(b.name));
  },
  'seasons.read': (name) => fsp.readFile(seasonFile(name), 'utf8'),
  'seasons.write': async (name, text): Promise<SeasonFileInfo> => {
    const n = seasonName(name);
    const file = seasonFile(n);
    await writeAtomic(file, checkSeasonText(text));
    const info = await fileInfo(n, file);
    if (!info) throw new Error(`Could not write ${file}`);
    return info;
  },
  'seasons.delete': async (name) => {
    const file = seasonFile(name);
    if (await fileInfo(seasonName(name), file)) await shell.trashItem(file);
  },
  'practice.list': async (): Promise<PracticeFileInfo[]> => {
    const root = practiceDir();
    const days = await fsp.readdir(root).catch(() => [] as string[]);
    const out: PracticeFileInfo[] = [];
    for (const day of days) {
      if (!PRACTICE_DAY_RE.test(day)) continue;
      const names = await fsp.readdir(path.join(root, day)).catch(() => [] as string[]);
      for (const n of names) {
        if (!n.endsWith(PRACTICE_FILE_SUFFIX)) continue;
        const name = n.slice(0, -PRACTICE_FILE_SUFFIX.length);
        if (!PRACTICE_NAME_RE.test(name)) continue;
        const info = await practiceInfo(day, name, path.join(root, day, n));
        if (info) out.push(info);
      }
    }
    return out.sort((a, b) => (a.day !== b.day ? (a.day < b.day ? 1 : -1) : a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
  },
  'practice.read': (day, name) => fsp.readFile(practiceFile(day, name), 'utf8'),
  'practice.write': async (day, name, text): Promise<PracticeFileInfo> => {
    const d = practiceDay(day);
    const n = practiceName(name);
    const file = practiceFile(d, n);
    await writeAtomic(file, checkPracticeText(text));
    const info = await practiceInfo(d, n, file);
    if (!info) throw new Error(`Could not write ${file}`);
    return info;
  },
  'practice.delete': async (day, name) => {
    const file = practiceFile(day, name);
    if (await practiceInfo(practiceDay(day), practiceName(name), file)) await shell.trashItem(file);
  },
} satisfies Record<string, Handler>;
