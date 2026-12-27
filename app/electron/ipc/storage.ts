// layouts.* and recorder.* channels: dashboard layouts (<userData>/layouts) and JSONL recordings (<userData>/recordings).
import { app, session } from 'electron';
import { once } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { LayoutFileInfo, RecordingInfo } from '../../shared/ipc';
import { replaceFile } from '../lib/atomicWrite';
import { absPath, errText, optStr, str, type Handler } from './util';

// ---------------------------------------------------------------- layouts
const layoutsDir = () => path.join(app.getPath('userData'), 'layouts');
function layoutFile(name: unknown): string {
  const n = str(name, 'layout name').trim();
  if (!n || /[\\/:*?"<>|\0]/.test(n) || n === '.' || n === '..') throw new Error(`Invalid layout name: ${n}`);
  return path.join(layoutsDir(), `${n}.json`);
}

/** A damaged layout kept under another name: never listed as a layout. */
const DAMAGED = /\.damaged-\d{8}-\d{6}(-\d+)?$/;
const READ_TRIES = 5;
const READ_RETRY_MS = 200;

/** Why a file could not be used: in plain words when another program has it open. */
const whyNot = (e: unknown) =>
  /^(EBUSY|EPERM|EACCES)$/.test((e as NodeJS.ErrnoException)?.code ?? '') ? 'another program is using it, or access is denied' : errText(e);

/** Layout files (lower case) that could not be read: what is in them is kept under another name before a save. */
const unread = new Set<string>();

/** Loads, saves, and removals run one at a time, so a slow save never lands on a newer one. */
let layoutQueue: Promise<unknown> = Promise.resolve();
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const p = layoutQueue.then(fn);
  layoutQueue = p.catch(() => undefined);
  return p;
}

/** Renames a layout file to a free name made by `name` from the date and time.  Returns the new path. */
async function keepAs(file: string, name: (when: string) => string): Promise<string> {
  const when = stamp();
  for (let i = 1; ; i++) {
    const to = path.join(path.dirname(file), `${name(i === 1 ? when : `${when}-${i}`)}.json`);
    if (await fsp.lstat(to).catch(() => null)) continue;
    await fsp.rename(file, to);
    return to;
  }
}

/** Before a save or a removal: a file that could not be read is renamed, never lost.  Returns the name of its copy, which is listed as a layout, or null. */
async function keepUnread(file: string): Promise<string | null> {
  const key = file.toLowerCase();
  if (!unread.has(key)) return null;
  const base = path.basename(file, '.json');
  let kept: string | null = null;
  try {
    kept = await keepAs(file, (when) => `${base} (kept ${when})`);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error(`${base}.json could not be read before and is still in use, so Kinetic did not write over it: ${whyNot(e)}`);
    }
  }
  unread.delete(key);
  return kept && path.basename(kept, '.json');
}

/** The layout in `file`, or null only when there is no such file.  Throws, with the file's name, when it cannot be read. */
async function loadLayout(file: string): Promise<unknown> {
  const shown = path.basename(file);
  let text: string;
  for (let attempt = 1; ; attempt++) {
    try {
      text = await fsp.readFile(file, 'utf8');
      break;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? '';
      if (code === 'ENOENT') return null;
      if (attempt >= READ_TRIES) {
        unread.add(file.toLowerCase());
        throw new Error(
          `${shown} could not be read (${whyNot(e)}). Close any program that has it open, then restart Kinetic. If you change the dashboard first, Kinetic keeps the file under another name.`,
        );
      }
      await new Promise((r) => setTimeout(r, READ_RETRY_MS));
    }
  }
  try {
    const data = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (data && Array.isArray(data.tabs)) {
      unread.delete(file.toLowerCase()); // the page has it now
      return data;
    }
  } catch {
    /* damaged, below */
  }
  unread.add(file.toLowerCase());
  const base = path.basename(file, '.json');
  const kept = await keepAs(file, (when) => `${base}.damaged-${when}`).catch(() => null);
  if (!kept) throw new Error(`${shown} is damaged. If you change the dashboard, Kinetic keeps the file under another name.`);
  unread.delete(file.toLowerCase());
  throw new Error(`${shown} is damaged. Kinetic kept it as ${path.basename(kept)} in the same folder.`);
}

// ---------------------------------------------------------------- recorder
const recordingsDir = () => path.join(app.getPath('userData'), 'recordings');
/** Where a recording goes when recordingsDir cannot be used, in this order. */
const spareDirs = () => [path.join(app.getPath('userData'), 'recordings-other'), path.join(app.getPath('documents'), 'Kinetic recordings')];
interface OpenRecording {
  file: string;
  stream: fs.WriteStream;
  /** Lines written so far. */
  lines: number;
  /** The first write error: nothing more is written. */
  error: Error | null;
}
let recording: OpenRecording | null = null;

export function stamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function openRecording(file: string): OpenRecording {
  const r: OpenRecording = { file, stream: fs.createWriteStream(file, { flags: 'a', encoding: 'utf8' }), lines: 0, error: null };
  // Without a listener a failed write (a full disk, a locked file) is an uncaught exception.  append reports it.
  r.stream.on('error', (e) => (r.error ??= e));
  return r;
}

/** A recording file in the first other folder that takes one. */
async function openSpare(name: string): Promise<OpenRecording> {
  let why: unknown;
  for (const dir of spareDirs()) {
    try {
      await fsp.mkdir(dir, { recursive: true });
      const r = openRecording(path.join(dir, name));
      await once(r.stream, 'open');
      return r;
    } catch (e) {
      why = e;
    }
  }
  throw why;
}

async function stopRecording(): Promise<{ file: string; bytes: number; lines: number } | null> {
  if (!recording) return null;
  const r = recording;
  recording = null;
  // 'close' also comes after an error, which 'finish' does not.
  if (!r.stream.closed) {
    await new Promise<void>((res) => {
      r.stream.once('close', () => res());
      r.stream.end();
    });
  }
  const st = await fsp.stat(r.file).catch(() => null);
  return { file: r.file, bytes: st?.size ?? 0, lines: r.lines };
}

/** The page has a recording that is only in memory. */
let unsavedRecording = false;
export const hasUnsavedRecording = () => unsavedRecording;

/** Closes the open recording, if any (called when the app quits). */
export async function shutdownRecorder(): Promise<void> {
  await stopRecording();
}

export const storageHandlers = {
  'layouts.list': async (): Promise<LayoutFileInfo[]> => {
    const dir = layoutsDir();
    const names = await fsp.readdir(dir).catch(() => [] as string[]);
    const out: LayoutFileInfo[] = [];
    for (const n of names) {
      if (!n.endsWith('.json') || DAMAGED.test(n.slice(0, -5))) continue;
      const file = path.join(dir, n);
      const st = await fsp.stat(file).catch(() => null);
      if (st) out.push({ name: n.slice(0, -5), file, modified: st.mtimeMs });
    }
    return out.sort((a, b) => b.modified - a.modified);
  },
  'layouts.load': async (name) => {
    const file = layoutFile(name);
    return inTurn(() => loadLayout(file));
  },
  'layouts.save': async (name, data) => {
    const file = layoutFile(name);
    const text = JSON.stringify(data, null, 2);
    await inTurn(async () => {
      await keepUnread(file);
      // Through a symbolic link, so the save never replaces the link itself.
      await replaceFile(await fsp.realpath(file).catch(() => file), text);
    });
  },
  'layouts.remove': async (name) => {
    const file = layoutFile(name);
    return inTurn(async () => {
      const kept = await keepUnread(file);
      await fsp.rm(file, { force: true }).catch((e) => {
        throw new Error(`${path.basename(file)} could not be deleted: ${whyNot(e)}.`);
      });
      return kept;
    });
  },
  'layouts.flushKept': () => session.defaultSession.flushStorageData(),

  'recorder.start': async (name, spare) => {
    await stopRecording();
    const n = optStr(name, 'name')?.replace(/[\\/:*?"<>|\0]/g, '_').trim() || stamp();
    const base = n.endsWith('.jsonl') ? n : `${n}.jsonl`;
    if (spare === true) {
      recording = await openSpare(base);
      return { file: recording.file };
    }
    await fsp.mkdir(recordingsDir(), { recursive: true }).catch((e) => {
      throw new Error(`Kinetic cannot use the folder ${recordingsDir()}. Check that it is a folder, that access to it is allowed, and that the disk is not full`, { cause: e });
    });
    recording = openRecording(path.join(recordingsDir(), base));
    return { file: recording.file };
  },
  'recorder.append': async (lines) => {
    const r = recording;
    if (!r) throw new Error('Not recording');
    if (!Array.isArray(lines)) throw new Error('lines must be an array of strings');
    if (r.error) throw r.error;
    const out = lines.filter((l) => typeof l === 'string').map((l) => (l as string).replace(/[\r\n]+/g, ' ') + '\n');
    if (!out.length) return;
    // Answers once the lines are written, so a failed write reaches the page (which then records in memory).
    await new Promise<void>((res, rej) => r.stream.write(out.join(''), (e) => (e ? rej((r.error ??= e)) : res())));
    r.lines += out.length;
  },
  'recorder.stop': () => stopRecording(),
  'recorder.setUnsaved': (on) => {
    unsavedRecording = on === true;
  },
  'recorder.list': async (): Promise<RecordingInfo[]> => {
    const out: RecordingInfo[] = [];
    for (const dir of [recordingsDir(), ...spareDirs()]) {
      const names = await fsp.readdir(dir).catch(() => [] as string[]);
      for (const n of names) {
        if (!n.endsWith('.jsonl')) continue;
        const file = path.join(dir, n);
        const st = await fsp.stat(file).catch(() => null);
        if (st) out.push({ name: n.slice(0, -6), file, size: st.size, modified: st.mtimeMs });
      }
    }
    return out.sort((a, b) => b.modified - a.modified);
  },
  'recorder.read': (file) => fsp.readFile(absPath(file, 'file'), 'utf8'),
} satisfies Record<string, Handler>;
