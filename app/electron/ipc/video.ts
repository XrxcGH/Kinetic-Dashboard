// recorderVideo.* channels (item 7c S32, VISION-TOOLS-SPEC §4.7, 7c C13): the optional camera video sidecar of a
// recording.  Each recorded camera writes <recording>.<camera>.mjpeg (JPEG frames back to back) and
// <recording>.<camera>.frames.jsonl (one {"lt","off","len"} line per frame) next to the JSONL that recorder.start
// returned, in <userData>/recordings (the folder storage.ts's recorder.* channels use).  The size cap counts every
// camera of the recording together; at the cap, append answers capped and writes nothing more.  Laptop only.
import { app } from 'electron';
import fsp, { type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { VIDEO_SIDECAR_MAX_BYTES, type VideoAppendResult, type VideoFrameIndexEntry, type VideoSidecarInfo } from '../../shared/ipc';
import { absPath, str, type Handler } from './util';

/** The largest single frame append and readFrame accept (4 MB; a 640 px JPEG is far smaller). */
export const VIDEO_FRAME_MAX_BYTES = 4 * 1024 * 1024;

const MJPEG = '.mjpeg';
const INDEX = '.frames.jsonl';

/** The recordings folder, the same one storage.ts's recorder.* channels write to. */
const recordingsDir = () => path.join(app.getPath('userData'), 'recordings');

/**
 * The recording's .jsonl path, checked: an absolute path directly inside the recordings folder, ending in .jsonl, and
 * not a sidecar index itself.  Anything else is refused, so a sidecar never lands outside the folder.
 */
export function videoRecordingFile(v: unknown): string {
  const file = absPath(v, 'recordingFile');
  const dir = recordingsDir();
  const rel = path.relative(dir, file);
  // With no separator allowed, '..' itself is the only way up (a name like '..take2.jsonl' is a plain file).
  if (!rel || rel === '..' || path.isAbsolute(rel) || rel.includes(path.sep) || rel.includes('/')) {
    throw new Error(`The recording is not in the recordings folder: ${file}`);
  }
  if (!/\.jsonl$/i.test(rel) || rel.toLowerCase().endsWith(INDEX)) throw new Error(`Not a recording file: ${file}`);
  return path.join(dir, rel);
}

/**
 * A camera name that is a plain file-name part: letters, digits, spaces, '_' and '-', 1 to 64 characters, no dots, so
 * no separators and no '..'.  The renderer turns a robot camera name into one (robot/videoSidecar.ts sidecarCameraName).
 */
export function videoCameraName(v: unknown): string {
  const c = str(v, 'camera');
  if (!/^[A-Za-z0-9_-][A-Za-z0-9 _-]{0,63}$/.test(c) || c.trim() !== c) throw new Error(`Invalid camera name: ${c}`);
  return c;
}

/** <recording> without .jsonl. */
const baseOf = (recordingFile: string) => recordingFile.replace(/\.jsonl$/i, '');
const mjpegOf = (recordingFile: string, camera: string) => `${baseOf(recordingFile)}.${camera}${MJPEG}`;
const indexOf = (recordingFile: string, camera: string) => `${baseOf(recordingFile)}.${camera}${INDEX}`;

const sizeOf = async (file: string) => (await fsp.stat(file).catch(() => null))?.size ?? 0;

/** The sidecar files of a recording on disk: camera name -> { mjpeg bytes, index bytes }. */
async function sidecarFiles(recordingFile: string): Promise<Map<string, { mjpeg: number; index: number }>> {
  const dir = path.dirname(recordingFile);
  const prefix = `${path.basename(baseOf(recordingFile))}.`;
  const names = await fsp.readdir(dir).catch(() => [] as string[]);
  const out = new Map<string, { mjpeg: number; index: number }>();
  for (const n of names) {
    if (!n.startsWith(prefix)) continue;
    const rest = n.slice(prefix.length);
    const kind = rest.endsWith(INDEX) ? 'index' : rest.endsWith(MJPEG) ? 'mjpeg' : null;
    if (!kind) continue;
    const camera = rest.slice(0, rest.length - (kind === 'index' ? INDEX.length : MJPEG.length));
    if (!/^[A-Za-z0-9_-][A-Za-z0-9 _-]{0,63}$/.test(camera)) continue;
    const e = out.get(camera) ?? { mjpeg: 0, index: 0 };
    e[kind] = await sizeOf(path.join(dir, n));
    out.set(camera, e);
  }
  return out;
}

interface OpenCamera {
  mjpeg: FileHandle;
  index: FileHandle;
  /** The next frame's byte offset in the .mjpeg. */
  off: number;
}
interface OpenRecording {
  cameras: Map<string, OpenCamera>;
  /** Sidecar bytes of the recording so far (every camera, both files). */
  bytes: number;
  capped: boolean;
  /** Appends and closes of one recording run one at a time, so offsets never interleave. */
  chain: Promise<unknown>;
}

const open = new Map<string, OpenRecording>();

async function openRecording(recordingFile: string): Promise<OpenRecording> {
  let r = open.get(recordingFile);
  if (!r) {
    // A recording that already has sidecar files (a reused name) counts them toward the cap.
    let bytes = 0;
    for (const e of (await sidecarFiles(recordingFile)).values()) bytes += e.mjpeg + e.index;
    r = open.get(recordingFile);
    if (!r) {
      r = { cameras: new Map(), bytes, capped: false, chain: Promise.resolve() };
      open.set(recordingFile, r);
    }
  }
  return r;
}

/** Runs `fn` after every earlier operation of the recording (each failure stays with its own call). */
function serial<T>(r: OpenRecording, fn: () => Promise<T>): Promise<T> {
  const p = r.chain.then(fn, fn);
  r.chain = p.catch(() => undefined);
  return p;
}

async function openCamera(recordingFile: string, r: OpenRecording, camera: string): Promise<OpenCamera> {
  let c = r.cameras.get(camera);
  if (c) return c;
  await fsp.mkdir(path.dirname(recordingFile), { recursive: true });
  const mjpegFile = mjpegOf(recordingFile, camera);
  const mjpeg = await fsp.open(mjpegFile, 'a');
  let index: FileHandle;
  try {
    index = await fsp.open(indexOf(recordingFile, camera), 'a');
  } catch (e) {
    await mjpeg.close().catch(() => undefined);
    throw e;
  }
  c = { mjpeg, index, off: (await mjpeg.stat()).size };
  r.cameras.set(camera, c);
  return c;
}

async function closeCameras(r: OpenRecording): Promise<void> {
  const cams = [...r.cameras.values()];
  r.cameras.clear();
  for (const c of cams) {
    await c.mjpeg.close().catch(() => undefined);
    await c.index.close().catch(() => undefined);
  }
}

/** The frame bytes from the renderer (a Uint8Array over IPC), checked: a JPEG of at most VIDEO_FRAME_MAX_BYTES. */
function jpegBytes(v: unknown): Buffer {
  if (!(v instanceof Uint8Array)) throw new Error('jpeg must be bytes');
  if (v.byteLength < 4 || v[0] !== 0xff || v[1] !== 0xd8) throw new Error('jpeg is not a JPEG picture');
  if (v.byteLength > VIDEO_FRAME_MAX_BYTES) throw new Error('The frame is larger than 4 MB');
  return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
}

/** Writes every byte (a write may take fewer bytes than asked; the handles are opened for appending). */
async function writeAll(fh: FileHandle, buf: Buffer): Promise<void> {
  for (let done = 0; done < buf.byteLength; ) {
    const { bytesWritten } = await fh.write(buf, done, buf.byteLength - done);
    if (bytesWritten <= 0) throw new Error('Could not write the video file');
    done += bytesWritten;
  }
}

/** A non-negative whole number argument. */
function count(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw new Error(`${what} must be a whole number of 0 or more`);
  return v;
}

/** Closes every open sidecar (for the app's quit path, like storage.ts's shutdownRecorder). */
export async function shutdownVideo(): Promise<void> {
  const all = [...open.values()];
  open.clear();
  for (const r of all) await serial(r, () => closeCameras(r)).catch(() => undefined);
}

export const videoHandlers = {
  'recorderVideo.append': async (recordingFile, camera, lt, jpeg): Promise<VideoAppendResult> => {
    const file = videoRecordingFile(recordingFile);
    const cam = videoCameraName(camera);
    if (typeof lt !== 'number' || !Number.isFinite(lt)) throw new Error('lt must be a number');
    const buf = jpegBytes(jpeg);
    const r = await openRecording(file);
    return serial(r, async (): Promise<VideoAppendResult> => {
      if (r.capped) return { bytes: r.bytes, capped: true };
      // The offset before the camera's files are opened, so a capped frame never creates empty files.
      const off = r.cameras.get(cam)?.off ?? (await sizeOf(mjpegOf(file, cam)));
      const entry: VideoFrameIndexEntry = { lt, off, len: buf.byteLength };
      const line = `${JSON.stringify(entry)}\n`;
      const need = buf.byteLength + Buffer.byteLength(line);
      if (r.bytes + need > VIDEO_SIDECAR_MAX_BYTES) {
        r.capped = true;
        return { bytes: r.bytes, capped: true };
      }
      const c = await openCamera(file, r, cam);
      await writeAll(c.mjpeg, buf);
      c.off += buf.byteLength;
      await writeAll(c.index, Buffer.from(line, 'utf8'));
      r.bytes += need;
      return { entry, bytes: r.bytes, capped: false };
    });
  },
  'recorderVideo.close': async (recordingFile): Promise<void> => {
    const file = videoRecordingFile(recordingFile);
    const r = open.get(file);
    if (!r) return;
    open.delete(file);
    await serial(r, () => closeCameras(r));
  },
  'recorderVideo.list': async (recordingFile): Promise<VideoSidecarInfo[]> => {
    const file = videoRecordingFile(recordingFile);
    const out: VideoSidecarInfo[] = [];
    for (const [camera, e] of await sidecarFiles(file)) {
      if (!e.mjpeg && !e.index) continue;
      const indexFile = indexOf(file, camera);
      const text = await fsp.readFile(indexFile, 'utf8').catch(() => '');
      let frames = 0;
      for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) frames++;
      out.push({ camera, file: mjpegOf(file, camera), indexFile, bytes: e.mjpeg + e.index, frames });
    }
    return out.sort((a, b) => a.camera.localeCompare(b.camera));
  },
  'recorderVideo.readIndex': async (recordingFile, camera): Promise<VideoFrameIndexEntry[]> => {
    const file = videoRecordingFile(recordingFile);
    const cam = videoCameraName(camera);
    const text = await fsp.readFile(indexOf(file, cam), 'utf8').catch(() => '');
    const out: VideoFrameIndexEntry[] = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const o = JSON.parse(line) as Partial<VideoFrameIndexEntry>;
        if (Number.isFinite(o.lt) && Number.isSafeInteger(o.off) && Number.isSafeInteger(o.len) && o.off! >= 0 && o.len! > 0) {
          out.push({ lt: o.lt!, off: o.off!, len: o.len! });
        }
      } catch {
        /* a torn last line (the app quit mid-write) is skipped */
      }
    }
    return out.sort((a, b) => a.lt - b.lt);
  },
  'recorderVideo.readFrame': async (recordingFile, camera, off, len): Promise<Uint8Array> => {
    const file = videoRecordingFile(recordingFile);
    const cam = videoCameraName(camera);
    const o = count(off, 'off');
    const n = count(len, 'len');
    if (n < 1 || n > VIDEO_FRAME_MAX_BYTES) throw new Error('len must be 1 byte to 4 MB');
    const fh = await fsp.open(mjpegOf(file, cam), 'r');
    try {
      const size = (await fh.stat()).size;
      if (o + n > size) throw new Error('The frame is past the end of the video file');
      const buf = Buffer.alloc(n);
      const { bytesRead } = await fh.read(buf, 0, n, o);
      return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead);
    } finally {
      await fh.close();
    }
  },
} satisfies Record<string, Handler>;
