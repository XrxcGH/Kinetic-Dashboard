// Session recorder: captures every message the robot sends as JSONL lines {"lt": localMs, "m": msg}, plus recording
// marks from addMark() as {"lt": localMs, "mark": {"kind", "label", "data"?}} lines, plus one
// laptop-side line per round trip of the 1 Hz ping, {"lt": localMs, "app": {"latencyMs": n}} (DIAGNOSTICS-SPEC §4.1: the
// laptop link, a series in the recording viewer; robot/linkStats.ts).
// It lives at module level, so recording continues while the user switches pages.
// Desktop app: lines are appended every 500 ms through native.recorder.*; in a plain browser (or if the main
// process cannot record) they are kept in memory, downloaded on stop, and listed for this session.
//   const recording = useRecorder((s) => s.recording);  startRecording();  stopRecording();  useRecordToggle()
//   addMark({ kind: 'note', label: 'Swapped the left battery' })
// Camera video: off by default.  startRecording(name, { video: true }) also
// records each robot camera into a sidecar next to the JSONL (robot/videoSidecar.ts); the Recordings tab's switch sets
// videoOption, which useRecordToggle passes.  The JSONL format does not change (one note line when the video stops early).
import { useState } from 'react';
import { create } from 'zustand';
import type { ServerMsg } from '@shared/protocol';
import { robotHttpUrl } from './robotUrls';
import { flushRobotValues, isReplaying, linkStats, onRobotMessage, robotNowMs, robotRequestsBlocked, robotWallMsAt, useRobot } from './store';
import { ipcErrorText, isElectron, native, onNative } from '../lib/ipc';
import { notify, notifyError } from '../components/toast';
import { browserDownload, fileStamp, saveTextFile } from '../lib/files';
import { formatBytes } from '../lib/format';
import { baseName } from '../lib/paths';
import { isMarkKind, type Mark } from './events';
import {
  captureFps,
  startSidecarLoop,
  streamSource,
  uniqueCameraNames,
  VIDEO_CAP_MB,
  VIDEO_COMPETITION_NOTE,
  VideoSidecar,
  type SidecarStatus,
} from './videoSidecar';

/** "1 message", "2,048 messages" (the count with thousands separators). */
const messagesText = (n: number): string => `${n.toLocaleString()} ${n === 1 ? 'message' : 'messages'}`;

/** "1 line", "2,048 lines". */
const linesText = (n: number): string => `${n.toLocaleString()} ${n === 1 ? 'line' : 'lines'}`;

/** A recording kept in memory (browser, or when the desktop app could not write the file). */
export interface MemoryRecording {
  name: string;
  text: string;
  size: number;
  modified: number;
  messages: number;
  /** Exported to a file since. */
  exported?: boolean;
}

export interface RecorderState {
  recording: boolean;
  /** Date.now() when the recording started. */
  startedAt: number | null;
  /** Messages and bytes captured so far (updated every 500 ms). */
  messages: number;
  bytes: number;
  /** File being written (desktop app), null in memory mode. */
  file: string | null;
  name: string | null;
  mode: 'native' | 'memory' | null;
  /** Recordings kept in memory during this session (newest first). */
  memory: MemoryRecording[];
  /** Increments every time a recording is finished, so lists know to refresh. */
  savedCount: number;
  /** The "Record camera video" switch: whether the next recording started with useRecordToggle records camera video (off by default, not saved). */
  videoOption: boolean;
  /** The camera video of the recording running now (null when it records no video). */
  video: SidecarStatus | null;
}

export const useRecorder = create<RecorderState>(() => ({
  recording: false,
  startedAt: null,
  messages: 0,
  bytes: 0,
  file: null,
  name: null,
  mode: null,
  memory: [],
  savedCount: 0,
  videoOption: false,
  video: null,
}));

/** A recording is only in memory, so closing Kinetic loses it. */
export function recordingUnsaved(s: RecorderState): boolean {
  return (s.recording && s.mode === 'memory') || s.memory.some((m) => !m.exported);
}

/** The recording `name` was exported to a file: when it was only in memory, closing Kinetic no longer asks about it. */
export function markExported(name: string): void {
  if (useRecorder.getState().memory.some((m) => m.name === name && !m.exported))
    useRecorder.setState((s) => ({ memory: s.memory.map((m) => (m.name === name ? { ...m, exported: true } : m)) }));
}

/** Sets the "Record camera video" switch for the next recording. */
export function setRecordVideo(on: boolean): void {
  useRecorder.setState({ videoOption: on });
}

let unsubscribe: (() => void) | null = null;
let flushTimer: number | null = null;
let buffer: string[] = [];
let memLines: string[] = [];
let msgCount = 0;
let byteCount = 0;
/** Lines handed to flush, and the ones the desktop app wrote. */
let lineCount = 0;
let savedLines = 0;
/** The start of a recording whose file could no longer be written (the rest is in a second file, or in memory). */
let firstPart: { file: string; lines: number } | null = null;
/** The recording is in the other folder already: when that fails too, it goes on in memory. */
let onSpare = false;
let chain: Promise<void> = Promise.resolve();
let starting = false;
/** The camera video of the running recording: its capture loop and the .jsonl it belongs to. */
let video: { sidecar: VideoSidecar; stopLoop: () => void; file: string } | null = null;

/**
 * Starts the camera video of a native recording: every robot camera of the hello, unless competition mode blocks
 * requests to the robot or no camera is listed; it stops with a note if competition mode turns on mid-recording.  A
 * failure only skips the video (the recording goes on).
 */
function startVideo(file: string) {
  const cams = useRobot.getState().hello?.cameras ?? [];
  // The switch already reads Off, with the reason, in both cases.
  if (!cams.length || robotRequestsBlocked()) return;
  const sources: ReturnType<typeof streamSource>[] = [];
  try {
    const names = uniqueCameraNames(cams.map((c) => c.name));
    cams.forEach((c, i) => sources.push(streamSource(names[i], robotHttpUrl(c.url), captureFps(c.stream?.maxFps))));
    const sidecar = new VideoSidecar(sources, {
      append: (camera, lt, jpeg) => native.recorderVideo.append(file, camera, lt, jpeg),
      note: (label, lt) => void addMark({ kind: 'note', label }, lt),
      now: () => performance.now(),
      onChange: (s) => useRecorder.setState({ video: s }),
    });
    const stopTicks = startSidecarLoop(sidecar);
    // Competition mode turned on mid-recording: no more camera requests to the robot (the recording goes on).
    const unwatch = useRobot.subscribe((s) => {
      if (robotRequestsBlocked(s)) sidecar.halt(VIDEO_COMPETITION_NOTE);
    });
    const stopLoop = () => {
      stopTicks();
      unwatch();
    };
    video = { sidecar, stopLoop, file };
    useRecorder.setState({ video: sidecar.status });
  } catch (e) {
    // Release any stream already opened (its hidden <img>), so a failed start leaves nothing behind.
    for (const s of sources) s.close();
    notify(`Could not start the camera video (${e instanceof Error ? e.message : String(e)}). Recording without video.`, 'warn');
  }
}

/** Stops the camera video, waits for its last frames, and closes its files.  Returns its final status. */
async function stopVideo(): Promise<SidecarStatus | null> {
  const v = video;
  video = null;
  if (!v) return null;
  v.stopLoop();
  await v.sidecar.stop().catch(() => undefined);
  await native.recorderVideo.close(v.file).catch(() => undefined);
  return v.sidecar.status;
}

/** Camera video was wanted, but the recording is not in the usual folder, the only place for its video. */
let videoLeftOut = false;

/** The saved message's video part: " Camera video: 1,234 frames.", the cap, or that there is none. */
function videoText(s: SidecarStatus | null): string {
  if (!s) return videoLeftOut ? ' It has no camera video.' : '';
  if (s.capped) return ` Camera video stopped at the ${VIDEO_CAP_MB} MB cap.`;
  return ` Camera video: ${s.frames.toLocaleString()} ${s.frames === 1 ? 'frame' : 'frames'}.`;
}

/** Adds one message to the buffer as a JSONL line and counts it. */
function capture(lt: number, m: ServerMsg) {
  const l = JSON.stringify({ lt, m });
  buffer.push(l);
  msgCount++;
  byteCount += l.length + 1;
}

/**
 * Writes one laptop-side line, `{"lt": <ms>, "app": {"latencyMs": n}}`: the laptop link round trip measured when the
 * pong at `lt` arrived.  Not a message (not counted in `messages`); readers that do not know the kind skip it.
 */
function captureApp(lt: number, latencyMs: number) {
  const l = JSON.stringify({ lt, app: { latencyMs: Math.round(latencyMs * 10) / 10 } });
  buffer.push(l);
  byteCount += l.length + 1;
}

/**
 * Writes one recording mark as its own line, `{"lt": <ms>, "mark": {"kind", "label",
 * "data"?}}`, in the same file as the messages. `lt` defaults to now on the recorder's clock (`performance.now()`, the
 * same clock as the message lines). A no-op when no recording is running, so writers call it freely. Returns true when
 * the mark was written. The kinds and the mark model live in `robot/events.ts`.
 *   addMark({ kind: 'cue', label: 'Cue: 0:20 left' });  addMark(phaseMark('auto', 'AUTO'));
 */
export function addMark(mark: Mark, lt: number = performance.now()): boolean {
  if (!useRecorder.getState().recording || unsubscribe == null) return false;
  if (!isMarkKind(mark.kind) || typeof mark.label !== 'string' || !Number.isFinite(lt)) return false;
  const body: Mark = { kind: mark.kind, label: mark.label };
  if (mark.data !== undefined) body.data = mark.data;
  const l = JSON.stringify({ lt, mark: body });
  buffer.push(l);
  byteCount += l.length + 1;
  return true;
}

/** Stops listening to the robot and stops the flush timer. */
function detach() {
  if (unsubscribe) {
    unsubscribe();
    unsubscribe = null;
  }
  if (flushTimer != null) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
}

/** Messages that recreate the current robot state, so a recording can be replayed on its own.  `agoMs`: their time. */
function snapshotMessages(agoMs = 0): ServerMsg[] {
  flushRobotValues();
  const s = useRobot.getState();
  const now = Math.max(0, robotNowMs() - agoMs);
  const out: ServerMsg[] = [];
  // The hello is from when Kinetic connected: its wall clock is brought up to now, like its ts.
  if (s.hello) out.push({ ...s.hello, ts: now, robot: { ...s.hello.robot, wallMs: robotWallMsAt(now) } });
  out.push({ t: 'topics', topics: Object.values(s.topics) });
  if (s.opModes.length) out.push({ t: 'opmodes', list: s.opModes });
  if (s.opModeState) out.push(s.opModeState);
  if (s.tunables.length) out.push({ t: 'tunables', groups: s.tunables });
  if (s.devices) out.push(s.devices);
  if (s.gamepadStatus) out.push(s.gamepadStatus);
  if (s.telemetry) out.push(s.telemetry);
  if (Object.keys(s.values).length) out.push({ t: 'values', ts: now, v: s.values });
  return out;
}

/** Starts a file in another folder with `lines`, or null.  What is in a file survives a shutdown of the computer. */
async function startSpare(name: string, lines: string[]): Promise<string | null> {
  if (onSpare) return null;
  onSpare = true;
  try {
    const { file } = await native.recorder.start(name, true);
    if (lines.length) await native.recorder.append(lines);
    return file;
  } catch {
    await native.recorder.stop().catch(() => undefined);
    return null;
  }
}

/**
 * The robot's state in front of `lines`, the start of a second part: the robot sends most values only when they change.
 * It has the time of the first of these lines, though a value can be up to about a second newer.
 */
function withSnapshot(lines: string[]): string[] {
  const lt = (JSON.parse(lines[0]) as { lt: number }).lt;
  const snapshot = snapshotMessages(performance.now() - lt).map((m) => JSON.stringify({ lt, m }));
  lineCount += snapshot.length;
  return [...snapshot, ...lines];
}

/** Closes the file that could not be written and goes on from `failedLines` on: in another folder, else in memory. */
async function leaveFile(failedLines: string[], err: unknown) {
  const { file, name } = useRecorder.getState();
  memLines = failedLines.slice();
  useRecorder.setState({ mode: 'memory', file: null });
  const r = await native.recorder.stop().catch(() => null);
  const lines = r?.lines ?? savedLines;
  firstPart = file && lines > 0 ? { file, lines } : null;
  if (firstPart) memLines = failedLines = withSnapshot(failedLines);
  const spare = await startSpare(`${name}${firstPart ? '-part2' : ''}`, failedLines);
  if (spare) {
    memLines = [];
    savedLines = failedLines.length;
    useRecorder.setState({ mode: 'native', file: spare });
    notify(`The desktop app could not write the recording (${ipcErrorText(err)}). ${firstPart ? `The first part is in ${baseName(firstPart.file)}. The rest` : 'The recording'} goes to ${spare}.`, 'warn');
    return;
  }
  const what = firstPart ? `The first part is in ${baseName(firstPart.file)}. The rest is recorded in memory; it is saved` : 'Recording in memory instead; it is saved';
  notify(`The desktop app could not write the recording (${ipcErrorText(err)}). ${what} when you stop.`, 'warn');
}

function flush() {
  const st = useRecorder.getState();
  if (buffer.length) {
    const lines = buffer;
    buffer = [];
    lineCount += lines.length;
    // The mode is read in turn: lines flushed while a write was failing follow it into memory, in order.
    chain = chain.then(async () => {
      if (useRecorder.getState().mode !== 'native') {
        for (const l of lines) memLines.push(l);
        return;
      }
      try {
        await native.recorder.append(lines);
        savedLines += lines.length;
      } catch (e) {
        await leaveFile(lines, e);
      }
    });
  }
  if (st.messages !== msgCount || st.bytes !== byteCount) useRecorder.setState({ messages: msgCount, bytes: byteCount });
}

/** Options of one recording: `video` also records the robot's cameras (off by default). */
export interface RecordingOptions {
  video?: boolean;
}

export async function startRecording(name?: string, opts: RecordingOptions = {}): Promise<void> {
  const st = useRecorder.getState();
  if (st.recording || starting) return;
  if (isReplaying()) {
    notify('You cannot record while replaying a recording. Exit replay first.', 'warn');
    return;
  }
  starting = true;
  // Whatever happens below, clear the guard: a throw must not leave later start attempts silently ignored.
  let mode: 'native' | 'memory' = 'memory';
  try {
    const recName = (name || `recording-${fileStamp()}`).replace(/[\\/:*?"<>|]/g, '_');
    let file: string | null = null;
    onSpare = false;
    videoLeftOut = false;
    if (isElectron) {
      try {
        const r = await native.recorder.start(recName);
        file = r?.file ?? null;
        mode = 'native';
      } catch (e) {
        file = await startSpare(recName, []);
        if (file) mode = 'native';
        videoLeftOut = !!opts.video && !!useRobot.getState().hello?.cameras?.length && !robotRequestsBlocked();
        const noVideo = videoLeftOut ? ' It has no camera video, which is only saved in the usual folder.' : '';
        notify(`The desktop app could not start a recording file: ${ipcErrorText(e).replace(/\.$/, '')}. ${file ? `The recording goes to ${file} instead.` : 'Recording in memory instead.'}${noVideo}`, 'warn');
      }
    }
    buffer = [];
    memLines = [];
    msgCount = 0;
    byteCount = 0;
    lineCount = 0;
    savedLines = 0;
    firstPart = null;
    chain = Promise.resolve();
    const t0 = performance.now();
    for (const m of snapshotMessages()) capture(t0, m);
    // testSamples are bulk rows for a tuning page, which exports them as CSV; testProgress and testResult are kept.
    unsubscribe = onRobotMessage((msg, lt) => {
      if (msg.t !== 'testSamples') capture(lt, msg);
      // The store measured this pong's round trip just before the listeners ran (once a second, with the ping).
      if (msg.t === 'pong') {
        const s = linkStats.latest();
        if (s && s.id === msg.id) captureApp(lt, s.ms);
      }
    });
    flushTimer = window.setInterval(flush, 500);
    useRecorder.setState({ recording: true, startedAt: Date.now(), messages: msgCount, bytes: byteCount, file, name: recName, mode, video: null });
    if (opts.video && mode === 'native' && file && !onSpare) startVideo(file); // video files go in the usual folder only
  } catch (e) {
    // Undo a half-started recording (listener, timer, open native file) so the next attempt starts clean.
    await stopVideo();
    detach();
    buffer = [];
    memLines = [];
    if (mode === 'native') await native.recorder.stop().catch(() => undefined);
    throw e;
  } finally {
    starting = false;
  }
  flush();
}

/**
 * Desktop app: writes the lines kept in memory as a new file beside the other recordings or in another folder, or, when
 * both fail, where the person picks.  Returns the file, or null when there is none.
 */
async function saveMemory(name: string, lines: string[], text: string): Promise<string | null> {
  for (const spare of [false, true]) {
    try {
      await native.recorder.start(name, spare);
      const failed = await native.recorder.append(lines).then(() => null, (e) => e);
      const r = await native.recorder.stop();
      if (!failed && r && r.lines >= lines.length) return r.file;
    } catch {
      /* the other folder, then ask below */
    }
  }
  return saveTextFile(`${name}.jsonl`, text, [{ name: 'Recording', extensions: ['jsonl'] }]).catch(() => null);
}

export async function stopRecording(): Promise<void> {
  const st = useRecorder.getState();
  if (!st.recording) return;
  // The video stops at once (no frame or note after this call returns); its last frames finish while the messages flush.
  const videoDone = stopVideo();
  detach();
  flush();
  await chain.catch(() => undefined);
  const videoStatus = await videoDone;
  const name = st.name ?? `recording-${fileStamp()}`;
  const mode = useRecorder.getState().mode;
  if (mode === 'native') {
    try {
      const r = await native.recorder.stop();
      const file = r?.file ?? st.file;
      const lines = r?.lines ?? savedLines;
      const part = firstPart;
      const all = lines >= lineCount - (part?.lines ?? 0);
      const saved = all && part
        ? `The first ${linesText(part.lines)} are in ${baseName(part.file)}. The rest (${linesText(lines)}) is in ${file ? baseName(file) : 'a second file'}.`
        : all
        ? `Saved ${formatBytes(r?.bytes ?? byteCount)} (${messagesText(msgCount)}).`
        : `Only ${lines.toLocaleString()} of ${linesText(lineCount)} were written${file ? ` to ${baseName(file)}` : ''}.`;
      notify(`${saved}${videoText(videoStatus)}`, all ? 'ok' : 'warn', {
        title: !all ? 'Recording incomplete' : part ? 'Recording saved in two parts' : 'Recording saved',
        action: file ? { label: 'Show in folder', onClick: () => void native.shell.showItemInFolder(file) } : undefined,
      });
    } catch (e) {
      notifyError('Could not finish the recording file', e);
    }
  } else {
    const text = memLines.join('\n') + (memLines.length ? '\n' : '');
    const part = firstPart;
    const memName = part ? `${name}-part2` : name;
    const rec: MemoryRecording = { name: memName, text, size: text.length, modified: Date.now(), messages: memLines.length };
    const saved = isElectron ? await saveMemory(memName, memLines, text) : null;
    if (!saved) useRecorder.setState((s) => ({ memory: [rec, ...s.memory].slice(0, 20) }));
    if (isElectron) {
      const file = saved ?? part?.file;
      const rest = `${part ? `The first ${linesText(part.lines)} are in ${baseName(part.file)}. The rest` : 'The recording'} (${linesText(memLines.length)})`;
      notify(
        `${rest} ${saved ? `is in ${baseName(saved)}` : 'is only in memory: export it under Recordings before you close Kinetic'}.${videoText(videoStatus)}`,
        saved ? 'warn' : 'err',
        {
          title: saved ? (part ? 'Recording saved in two parts' : 'Recording saved') : 'Recording not saved',
          timeoutMs: saved ? undefined : 0,
          action: file ? { label: 'Show in folder', onClick: () => void native.shell.showItemInFolder(file) } : undefined,
        },
      );
    } else {
      try {
        browserDownload(`${memName}.jsonl`, text, 'application/x-ndjson');
      } catch {
        /* the in-memory copy is still listed */
      }
      notify(`${messagesText(msgCount)} (${formatBytes(text.length)}). It was downloaded and is listed under Recordings for this session.`, 'ok', {
        title: 'Recording finished',
      });
    }
    memLines = [];
    firstPart = null;
  }
  buffer = [];
  useRecorder.setState((s) => ({
    recording: false,
    startedAt: null,
    file: null,
    name: null,
    mode: null,
    messages: msgCount,
    bytes: byteCount,
    savedCount: s.savedCount + 1,
    video: null,
  }));
}

/**
 * Called once when the page starts.  A page that starts records nothing, so a file the desktop app still has open was
 * left by the page before it, which crashed or was reloaded: it is closed, and the person is told.
 */
export async function finishLeftRecording(): Promise<void> {
  if (!isElectron) return;
  const r = await native.recorder.stop().catch(() => null);
  if (!r) return;
  await native.recorderVideo.close(r.file).catch(() => undefined);
  useRecorder.setState((s) => ({ savedCount: s.savedCount + 1 }));
  notify(`Kinetic restarted its page, and that ended the recording. What was recorded until then is saved in ${baseName(r.file)}. Press Record to start a new one.`, 'warn', {
    title: 'Recording ended early',
    timeoutMs: 0,
    action: { label: 'Show in folder', onClick: () => void native.shell.showItemInFolder(r.file) },
  });
}

// Windows signs out or shuts down: the last half second goes to the file, too.
onNative('window.sessionEnding', flush);

// In a browser the recording is only in memory: leaving or reloading the page asks first.  The desktop app
// asks when it could not write the file (recordingGuard.ts).
if (!isElectron && typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (e) => {
    if (!useRecorder.getState().recording) return;
    e.preventDefault();
    e.returnValue = '';
  });
}

/**
 * React hook for a Record / Stop button: `toggle` starts or stops the recording and reports a failure; `busy` is true
 * while it runs.
 */
export function useRecordToggle(): { busy: boolean; toggle(): Promise<void> } {
  const recording = useRecorder((s) => s.recording);
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    // Capture the action before awaiting, so the error names what the user actually clicked.
    const stopping = recording;
    setBusy(true);
    try {
      if (stopping) await stopRecording();
      else await startRecording(undefined, { video: useRecorder.getState().videoOption });
    } catch (e) {
      notifyError(stopping ? 'Could not stop the recording' : 'Could not start the recording', e);
    } finally {
      setBusy(false);
    }
  };
  return { busy, toggle };
}
