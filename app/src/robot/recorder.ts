// Session recorder: captures every message the robot sends as JSONL lines {"lt": localMs, "m": msg}, plus recording
// marks from addMark() as {"lt": localMs, "mark": {"kind", "label", "data"?}} lines (PRACTICE-MATCH-SPEC §4.9), plus one
// laptop-side line per round trip of the 1 Hz ping, {"lt": localMs, "app": {"latencyMs": n}} (DIAGNOSTICS-SPEC §4.1: the
// laptop link, a series in the recording viewer; robot/linkStats.ts).
// It lives at module level, so recording continues while the user switches pages.
// Desktop app: lines are appended every 500 ms through native.recorder.*; in a plain browser (or if the main
// process cannot record) they are kept in memory, downloaded on stop, and listed for this session.
//   const recording = useRecorder((s) => s.recording);  startRecording();  stopRecording();  useRecordToggle()
//   addMark({ kind: 'note', label: 'Swapped the left battery' })
import { useState } from 'react';
import { create } from 'zustand';
import type { ServerMsg } from '@shared/protocol';
import { isReplaying, linkStats, onRobotMessage, robotNowMs, useRobot } from './store';
import { isElectron, native } from '../lib/ipc';
import { notify, notifyError } from '../components/toast';
import { browserDownload, fileStamp } from '../lib/files';
import { formatBytes } from '../lib/format';
import { isMarkKind, type Mark } from './events';

/** "1 message", "2,048 messages" (the count with thousands separators). */
const messagesText = (n: number): string => `${n.toLocaleString()} ${n === 1 ? 'message' : 'messages'}`;

/** A recording kept in memory (browser, or when the desktop app could not write the file). */
export interface MemoryRecording {
  name: string;
  text: string;
  size: number;
  modified: number;
  messages: number;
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
}));

let unsubscribe: (() => void) | null = null;
let flushTimer: number | null = null;
let buffer: string[] = [];
let memLines: string[] = [];
let msgCount = 0;
let byteCount = 0;
let chain: Promise<void> = Promise.resolve();
let starting = false;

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
 * Writes one recording mark (PRACTICE-MATCH-SPEC §4.9) as its own line, `{"lt": <ms>, "mark": {"kind", "label",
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

/** Messages that recreate the current robot state, so a recording can be replayed on its own. */
function snapshotMessages(): ServerMsg[] {
  const s = useRobot.getState();
  const now = robotNowMs();
  const out: ServerMsg[] = [];
  if (s.hello) out.push({ ...s.hello, ts: now });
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

function switchToMemory(failedLines: string[], err: unknown) {
  const st = useRecorder.getState();
  if (st.mode === 'memory') return;
  memLines = failedLines.slice();
  useRecorder.setState({ mode: 'memory', file: null });
  notify(`The desktop app could not write the recording (${err instanceof Error ? err.message : String(err)}). Recording in memory instead; it downloads when you stop.`, 'warn');
}

function flush() {
  const st = useRecorder.getState();
  if (buffer.length) {
    const lines = buffer;
    buffer = [];
    if (st.mode === 'native') {
      chain = chain.then(
        () => native.recorder.append(lines).catch((e) => switchToMemory(lines, e)),
        () => undefined,
      );
    } else {
      for (const l of lines) memLines.push(l);
    }
  }
  if (st.messages !== msgCount || st.bytes !== byteCount) useRecorder.setState({ messages: msgCount, bytes: byteCount });
}

export async function startRecording(name?: string): Promise<void> {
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
    if (isElectron) {
      try {
        const r = await native.recorder.start(recName);
        file = r?.file ?? null;
        mode = 'native';
      } catch (e) {
        notify(`The desktop app could not start a recording file (${e instanceof Error ? e.message : String(e)}). Recording in memory instead.`, 'warn');
      }
    }
    buffer = [];
    memLines = [];
    msgCount = 0;
    byteCount = 0;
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
    useRecorder.setState({ recording: true, startedAt: Date.now(), messages: msgCount, bytes: byteCount, file, name: recName, mode });
  } catch (e) {
    // Undo a half-started recording (listener, timer, open native file) so the next attempt starts clean.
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

export async function stopRecording(): Promise<void> {
  const st = useRecorder.getState();
  if (!st.recording) return;
  detach();
  flush();
  await chain.catch(() => undefined);
  const name = st.name ?? `recording-${fileStamp()}`;
  const mode = useRecorder.getState().mode;
  if (mode === 'native') {
    try {
      const r = await native.recorder.stop();
      const file = r?.file ?? st.file;
      notify(`Saved ${formatBytes(r?.bytes ?? byteCount)} (${messagesText(msgCount)}).`, 'ok', {
        title: 'Recording saved',
        action: file ? { label: 'Show in folder', onClick: () => void native.shell.showItemInFolder(file) } : undefined,
      });
    } catch (e) {
      notifyError('Could not finish the recording file', e);
    }
  } else {
    const text = memLines.join('\n') + (memLines.length ? '\n' : '');
    const rec: MemoryRecording = { name, text, size: text.length, modified: Date.now(), messages: memLines.length };
    useRecorder.setState((s) => ({ memory: [rec, ...s.memory].slice(0, 20) }));
    try {
      browserDownload(`${name}.jsonl`, text, 'application/x-ndjson');
    } catch {
      /* the in-memory copy is still listed */
    }
    notify(`${messagesText(msgCount)} (${formatBytes(text.length)}). It was downloaded and is listed under Recordings for this session.`, 'ok', {
      title: 'Recording finished',
    });
    memLines = [];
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
  }));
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
      else await startRecording();
    } catch (e) {
      notifyError(stopping ? 'Could not stop the recording' : 'Could not start the recording', e);
    } finally {
      setBusy(false);
    }
  };
  return { busy, toggle };
}
