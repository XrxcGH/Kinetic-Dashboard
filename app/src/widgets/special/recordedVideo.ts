// A recording's camera video sidecar: the recordings-folder file of a recording, its recorded cameras
// (recorderVideo.list), each camera's frame index (recorderVideo.readIndex, read once and kept), and the frame nearest a
// laptop time (recorderVideo.readFrame) as an object URL.  The Camera widget plays it in a replay; the recording viewer
// (pages/logs/RecordingViewer.tsx) and the frame library (pages/vision/FrameLibrary.tsx) use the same readers.  Desktop
// app only: a browser has no sidecar files.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { VideoFrameIndexEntry, VideoSidecarInfo } from '@shared/ipc';
import { ipcErrorText, isElectron, native } from '../../lib/ipc';
import { useLogsUi } from '../../pages/logs/logsUi';
import { nearestFrame, recordingDisplayName, recordingFileFor, replayStartLt, startLtOfRecordingText } from '../../pages/vision/frameLibraryModel';

/**
 * What a recording has of camera video: still reading, none, or its file and the cameras with frames.  `empty` names the
 * cameras whose video files exist without a single frame (a camera server that does not allow the app to read its
 * picture, by CORS, records nothing).
 */
type RecordingVideo = { state: 'loading' } | { state: 'none'; empty?: string[] } | { state: 'ready'; file: string; cameras: VideoSidecarInfo[] };

const NO_VIDEO: RecordingVideo = { state: 'none' };
export const NO_SIDECARS: VideoSidecarInfo[] = [];
const LOADING_VIDEO: RecordingVideo = { state: 'loading' };

/**
 * The recordings-folder file of a recording (a listed name or the path it was opened from), or null: not in the
 * desktop app, or not a recording in the recordings folder.
 */
async function recordingFileOf(name: string): Promise<string | null> {
  if (!isElectron || !name) return null;
  const listed = await native.recorder.list().catch(() => []);
  return recordingFileFor(name, listed);
}

/** The recorded cameras of a recording that have frames (none when there are none, or when they cannot be read). */
async function recordingVideoOf(name: string): Promise<RecordingVideo> {
  const file = await recordingFileOf(name);
  if (!file) return NO_VIDEO;
  const all = await native.recorderVideo.list(file).catch(() => [] as VideoSidecarInfo[]);
  const cameras = all.filter((c) => c.frames > 0);
  if (cameras.length) return { state: 'ready', file, cameras };
  return all.length ? { state: 'none', empty: all.map((c) => c.camera) } : NO_VIDEO;
}

/** recordingVideoOf for a view: loading, then the answer; none for an empty name. */
export function useRecordingVideo(name: string | null | undefined): RecordingVideo {
  const [v, setV] = useState<{ name: string; video: RecordingVideo } | null>(null);
  useEffect(() => {
    if (!name) return;
    let alive = true;
    void recordingVideoOf(name).then((video) => alive && setV({ name, video }));
    return () => {
      alive = false;
    };
  }, [name]);
  if (!name) return NO_VIDEO;
  return v && v.name === name ? v.video : LOADING_VIDEO;
}

const indexCache = new Map<string, Promise<VideoFrameIndexEntry[]>>();

/** One camera's frame index (lt ascending), read once per recording, camera, and frame count. */
export function readSidecarIndex(file: string, camera: string, frames = 0): Promise<VideoFrameIndexEntry[]> {
  const key = `${file}\n${camera}\n${frames}`;
  let p = indexCache.get(key);
  if (!p) {
    p = native.recorderVideo.readIndex(file, camera);
    p.catch(() => indexCache.delete(key));
    indexCache.set(key, p);
    // a handful of indexes at most (a few cameras of the recordings opened in this session)
    if (indexCache.size > 12) indexCache.delete(indexCache.keys().next().value as string);
  }
  return p;
}

/** One frame's JPEG bytes. */
export function readSidecarFrame(file: string, camera: string, e: VideoFrameIndexEntry): Promise<Uint8Array> {
  return native.recorderVideo.readFrame(file, camera, e.off, e.len);
}

/** The frame nearest a time, as a view shows it: the index state, the picked frame, and its picture's object URL. */
interface SidecarFrameView {
  state: 'loading' | 'ready' | 'empty' | 'error';
  frames: number;
  /** The frame picked and how far it is from the time asked for (ms, positive = later). */
  frame: { entry: VideoFrameIndexEntry; at: number; gapMs: number } | null;
  /** The picture shown (the last one read; it may still be the previous frame while the picked one is read). */
  url: string | null;
  error?: string;
}

/**
 * Plays one recorded camera: reads its index, picks the frame nearest laptop time `lt` plus `offsetMs`
 * (frameLibraryModel nearestFrame), and reads that frame, one read at a time (a newer pick waits for the read in
 * flight, then reads its own).  The object URLs are revoked when replaced and when the view goes.
 */
export function useSidecarFrame(file: string | null, camera: string | null, frames: number, lt: number | null, offsetMs = 0): SidecarFrameView {
  const key = file && camera ? `${file}\n${camera}\n${frames}` : '';
  const [index, setIndex] = useState<{ key: string; list: VideoFrameIndexEntry[] | null; error?: string } | null>(null);
  useEffect(() => {
    if (!file || !camera) return;
    const k = `${file}\n${camera}\n${frames}`;
    let alive = true;
    readSidecarIndex(file, camera, frames).then(
      (list) => alive && setIndex({ key: k, list }),
      (e: unknown) => alive && setIndex({ key: k, list: null, error: ipcErrorText(e) }),
    );
    return () => {
      alive = false;
    };
  }, [file, camera, frames]);
  const list = index && index.key === key ? index.list : null;
  const frame = useMemo(() => (list && lt != null ? nearestFrame(list, lt, offsetMs) : null), [list, lt, offsetMs]);

  const [shown, setShown] = useState<{ key: string; url: string } | null>(null);
  const wantRef = useRef<{ key: string; file: string; camera: string; e: VideoFrameIndexEntry } | null>(null);
  wantRef.current = frame && file && camera ? { key, file, camera, e: frame.entry } : null;
  const loadedRef = useRef<{ key: string; off: number } | null>(null);
  const busyRef = useRef(false);
  const urlRef = useRef<string | null>(null);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
      loadedRef.current = null;
    };
  }, []);
  const wantOff = frame?.entry.off ?? -1;
  useEffect(() => {
    if (busyRef.current) return; // the read in flight picks up the newest pick when it ends
    busyRef.current = true;
    void (async () => {
      try {
        for (;;) {
          const w = wantRef.current;
          if (!w || !aliveRef.current) return;
          if (loadedRef.current && loadedRef.current.key === w.key && loadedRef.current.off === w.e.off) return;
          loadedRef.current = { key: w.key, off: w.e.off };
          const bytes = await readSidecarFrame(w.file, w.camera, w.e).catch(() => null);
          if (!aliveRef.current) return;
          if (!bytes) continue;
          const url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: 'image/jpeg' }));
          if (urlRef.current) URL.revokeObjectURL(urlRef.current);
          urlRef.current = url;
          setShown({ key: w.key, url });
        }
      } finally {
        busyRef.current = false;
      }
    })();
  }, [key, wantOff]);

  if (!key) return { state: 'empty', frames: 0, frame: null, url: null };
  if (index && index.key === key && index.error) return { state: 'error', frames: 0, frame: null, url: null, error: index.error };
  if (!list) return { state: 'loading', frames, frame: null, url: null };
  if (!list.length) return { state: 'empty', frames: 0, frame: null, url: null };
  return { state: 'ready', frames: list.length, frame, url: shown && shown.key === key ? shown.url : null };
}

const startCache = new Map<string, Promise<number | null>>();

/**
 * The laptop time a replay of the recording `file` starts at (replay position 0): from the open recording when it is
 * the one replayed (the Logs viewer's Replay), else from the file (read once per file).
 */
function replayStartOf(name: string, file: string): Promise<number | null> {
  const open = useLogsUi.getState().openRec;
  if (open && recordingDisplayName(open.name) === recordingDisplayName(name)) return Promise.resolve(replayStartLt(open.entries));
  let p = startCache.get(file);
  if (!p) {
    p = native.recorder.read(file).then(startLtOfRecordingText);
    p.catch(() => startCache.delete(file));
    startCache.set(file, p);
    if (startCache.size > 8) startCache.delete(startCache.keys().next().value as string);
  }
  return p;
}

/** The replayed recording's video, and the laptop time its position 0 is (null while it is read). */
export function useReplayVideo(on: boolean, name: string | null): { video: RecordingVideo; startLt: number | null; startKnown: boolean } {
  const video = useRecordingVideo(on ? name : null);
  const file = video.state === 'ready' ? video.file : null;
  const [start, setStart] = useState<{ file: string; lt: number | null } | null>(null);
  useEffect(() => {
    if (!file || !name) return;
    let alive = true;
    replayStartOf(name, file).then(
      (lt) => alive && setStart({ file, lt }),
      () => alive && setStart({ file, lt: null }),
    );
    return () => {
      alive = false;
    };
  }, [file, name]);
  const known = !!start && start.file === file;
  return { video, startLt: known ? start.lt : null, startKnown: known };
}
