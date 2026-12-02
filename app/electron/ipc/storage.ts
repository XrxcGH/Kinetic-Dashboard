// layouts.* and recorder.* channels: dashboard layouts (<userData>/layouts) and JSONL recordings (<userData>/recordings).
import { app } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { LayoutFileInfo, RecordingInfo } from '../../shared/ipc';
import { absPath, optStr, str, type Handler } from './util';

// ---------------------------------------------------------------- layouts
const layoutsDir = () => path.join(app.getPath('userData'), 'layouts');
function layoutFile(name: unknown): string {
  const n = str(name, 'layout name').trim();
  if (!n || /[\\/:*?"<>|\0]/.test(n) || n === '.' || n === '..') throw new Error(`Invalid layout name: ${n}`);
  return path.join(layoutsDir(), `${n}.json`);
}

// ---------------------------------------------------------------- recorder
const recordingsDir = () => path.join(app.getPath('userData'), 'recordings');
let recording: { file: string; stream: fs.WriteStream } | null = null;

function stamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function stopRecording(): Promise<{ file: string; bytes: number } | null> {
  if (!recording) return null;
  const r = recording;
  recording = null;
  await new Promise<void>((res) => r.stream.end(() => res()));
  const st = await fsp.stat(r.file).catch(() => null);
  return { file: r.file, bytes: st?.size ?? 0 };
}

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
      if (!n.endsWith('.json')) continue;
      const file = path.join(dir, n);
      const st = await fsp.stat(file).catch(() => null);
      if (st) out.push({ name: n.slice(0, -5), file, modified: st.mtimeMs });
    }
    return out.sort((a, b) => b.modified - a.modified);
  },
  'layouts.load': async (name) => {
    try {
      return JSON.parse(await fsp.readFile(layoutFile(name), 'utf8'));
    } catch {
      return null;
    }
  },
  'layouts.save': async (name, data) => {
    const file = layoutFile(name);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, JSON.stringify(data, null, 2), 'utf8');
  },
  'layouts.remove': async (name) => {
    await fsp.rm(layoutFile(name), { force: true });
  },

  'recorder.start': async (name) => {
    await stopRecording();
    const n = optStr(name, 'name')?.replace(/[\\/:*?"<>|\0]/g, '_').trim() || stamp();
    await fsp.mkdir(recordingsDir(), { recursive: true });
    const file = path.join(recordingsDir(), n.endsWith('.jsonl') ? n : `${n}.jsonl`);
    recording = { file, stream: fs.createWriteStream(file, { flags: 'a', encoding: 'utf8' }) };
    return { file };
  },
  'recorder.append': async (lines) => {
    if (!recording) throw new Error('Not recording');
    if (!Array.isArray(lines)) throw new Error('lines must be an array of strings');
    const text = lines.filter((l) => typeof l === 'string').map((l) => (l as string).replace(/[\r\n]+/g, ' ') + '\n').join('');
    if (text) recording.stream.write(text);
  },
  'recorder.stop': () => stopRecording(),
  'recorder.list': async (): Promise<RecordingInfo[]> => {
    const dir = recordingsDir();
    const names = await fsp.readdir(dir).catch(() => [] as string[]);
    const out: RecordingInfo[] = [];
    for (const n of names) {
      if (!n.endsWith('.jsonl')) continue;
      const file = path.join(dir, n);
      const st = await fsp.stat(file).catch(() => null);
      if (st) out.push({ name: n.slice(0, -6), file, size: st.size, modified: st.mtimeMs });
    }
    return out.sort((a, b) => b.modified - a.modified);
  },
  'recorder.read': (file) => fsp.readFile(absPath(file, 'file'), 'utf8'),
} satisfies Record<string, Handler>;
