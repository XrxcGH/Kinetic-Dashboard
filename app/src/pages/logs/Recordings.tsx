// The Recordings tab: the recorder, the list of recordings, and the recording viewer. "Open file…" opens a Kinetic
// recording (.jsonl) or a WPILOG file (.wpilog), which is read into an in-memory recording.
// The 3D Field page opens files through the same helpers (pickRecordingFile, parseRecordingFile) and replays
// them where it is: beginReplay takes the page to show (the Logs page keeps going to the dashboard). Every replay also
// sets its phase marks (field/3d/phaseSource.ts: practice marks, else Match/Phase, else the OpMode runs and the season
// timing) for the replay bar's bands and phase jumps.
// Each listed recording can also open in AdvantageScope (desktop app only): advantageScope.ts writes it
// as a temporary .wpilog and opens it with the OS when AdvantageScope is installed, or shows the file in its folder.
// The recorder's "Record camera video" switch (off by default) and the list's Video badges read the
// recording's camera video sidecar (robot/videoSidecar.ts, recorderVideo.*); the list hides the sidecar index files.
import { useEffect, useState } from 'react';
import { VIDEO_SIDECAR_MAX_FPS, VIDEO_SIDECAR_MAX_WIDTH, type RecordingInfo } from '@shared/ipc';
import { robotRequestsBlocked, useRobot } from '../../robot/store';
import { ipcErrorText, isElectron, native } from '../../lib/ipc';
import { navigate, useNav } from '../../lib/nav';
import { notify, notifyError } from '../../components/toast';
import { openBinaryFile } from '../../lib/files';
import { formatBytes, formatCount, formatDuration } from '../../lib/format';
import { baseName } from '../../lib/paths';
import { useNow } from '../../lib/hooks';
import { setRecordVideo, stopRecording, useRecordToggle, useRecorder } from '../../robot/recorder';
import { isSidecarIndexName, sidecarAtCap, VIDEO_CAP_MB } from '../../robot/videoSidecar';
import { Switch } from '../../components/Switch';
import { clearReplayMarks, setReplayMarks, setReplayPhaseMarks } from '../../robot/replayMarks';
import { recordingPhaseMarks } from '../../field/3d/phaseSource';
import { getSeasonTiming } from '../../lib/season';
import { isWpilogBytes, isWpilogName, parseRecording, wpilogToRecording, type ParsedRecording } from './recording';
import { importSummaryText } from './WpilogExport';
import { advantageScopeMessage, advantageScopeWpilog, openInAdvantageScope } from './advantageScope';
import { RecordingViewer } from './RecordingViewer';
import { Icon } from '../../components/icons';
import { Callout, CardHead, EmptyState, PathText } from '../../components/pageKit';
import { useLogsUi } from './logsUi';

interface ListedRecording {
  key: string;
  name: string;
  modified: number;
  size: number;
  /** Desktop file path, or null for an in-memory recording. */
  file: string | null;
  memoryText?: string;
}

export function displayName(name: string): string {
  return baseName(name).replace(/\.(jsonl|wpilog)$/i, '');
}

/** How much of a name's end always shows: the time of a default name. */
const END = 8;
/** A name cut in the middle where there is no room, so names that begin alike can be told apart. */
function CutName({ name }: { name: string }) {
  const cut = name.length > 2 * END ? name.length - END : name.length;
  return (
    <span className="rec-cut">
      <Icon name="file" size={15} />
      <span className="rec-cut-start" data-audit-allow-truncate>{name.slice(0, cut)}</span>
      {name.slice(cut)}
    </span>
  );
}

/** The file types "Open file…" accepts: Kinetic recordings and WPILOG files. */
const OPEN_FILTERS = [
  { name: 'Recording or WPILOG', extensions: ['jsonl', 'json', 'txt', 'wpilog'] },
  { name: 'Kinetic recording', extensions: ['jsonl', 'json', 'txt'] },
  { name: 'WPILOG', extensions: ['wpilog'] },
];

/**
 * Lets the user pick a recording or a WPILOG file, and reads it. The desktop app reads a .wpilog as bytes and anything
 * else as text (so a large recording is not held to the 32 MB binary read); a browser reads the bytes and tells a
 * WPILOG file by its header.
 */
export async function pickRecordingFile(): Promise<{ name: string; text?: string; bytes?: Uint8Array } | null> {
  if (isElectron) {
    const path = await native.dialog.openFile('Open a recording', OPEN_FILTERS);
    if (!path) return null;
    if (isWpilogName(path)) return { name: path, bytes: await native.fs.readBinary(path) };
    return { name: path, text: await native.fs.readText(path) };
  }
  const f = await openBinaryFile(OPEN_FILTERS);
  if (!f) return null;
  if (isWpilogBytes(f.bytes)) return { name: f.name, bytes: f.bytes };
  return { name: f.name, text: new TextDecoder().decode(f.bytes) };
}

/**
 * A picked or dropped file as a recording: a WPILOG file (by its header) is imported, anything else is read as
 * recording lines. Throws a WpilogError, with a message for people, for a broken WPILOG file.
 */
export function parseRecordingFile(f: { name: string; text?: string; bytes?: Uint8Array }): ParsedRecording {
  if (f.bytes && isWpilogBytes(f.bytes)) return wpilogToRecording(f.name, f.bytes);
  return parseRecording(f.name, f.text ?? new TextDecoder().decode(f.bytes ?? new Uint8Array()));
}

/**
 * Replays a recording through every page and shows `page` (the dashboard from the Logs page; the 3D Field page replays
 * where it is). Returns whether the replay started.
 */
export async function beginReplay(rec: ParsedRecording, page = 'dashboard'): Promise<boolean> {
  if (!rec.entries.length) {
    notify('This recording is empty.', 'warn');
    return false;
  }
  if (useRecorder.getState().recording) {
    await stopRecording();
  }
  // The replay bar draws the match phase bands of these marks; it clears them when the replay ends.
  setReplayMarks(rec.marks);
  setReplayPhaseMarks(recordingPhaseMarks(rec, getSeasonTiming()).marks);
  useRobot.getState().startReplay(displayName(rec.name), rec.entries);
  if (useRobot.getState().source !== 'replay') {
    clearReplayMarks();
    return false;
  }
  if (useNav.getState().page !== page) navigate(page);
  notify('Use the bar at the bottom to pause, seek, change the speed, or exit replay.', 'info', { title: `Replaying ${displayName(rec.name)}` });
  return true;
}

export function RecordingsTab() {
  const openRec = useLogsUi((s) => s.openRec);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);

  /** Reads and parses a listed recording; `busyKey` names the button that shows it is busy (Open by default). */
  const load = async (item: ListedRecording, busyKey = item.key): Promise<ParsedRecording | null> => {
    setLoadingKey(busyKey);
    try {
      const text = item.memoryText ?? (item.file ? await native.recorder.read(item.file) : '');
      // Let the spinner paint before parsing a large file.
      await new Promise((r) => setTimeout(r, 16));
      const rec = parseRecording(item.name, text);
      if (!rec.entries.length) {
        notify('This recording has no readable messages.', 'warn');
        return null;
      }
      return rec;
    } catch (e) {
      notifyError('Could not open the recording', e);
      return null;
    } finally {
      setLoadingKey(null);
    }
  };

  const openItem = async (item: ListedRecording) => {
    const rec = await load(item);
    if (rec) useLogsUi.setState({ openRec: rec });
  };
  const replayItem = async (item: ListedRecording) => {
    const rec = await load(item);
    if (rec) await beginReplay(rec);
  };
  const ascopeItem = async (item: ListedRecording) => {
    const busyKey = `ascope:${item.key}`;
    const rec = await load(item, busyKey);
    if (!rec) return;
    setLoadingKey(busyKey);
    try {
      const wpilog = advantageScopeWpilog(rec);
      if (!wpilog.entries.length) {
        notify('This recording has no topics or marks to send to AdvantageScope.', 'warn');
        return;
      }
      const outcome = await openInAdvantageScope(rec.name, wpilog.bytes, {
        writeTemp: native.fs.writeTemp,
        findAdvantageScope: native.tools.findAdvantageScope,
        openPath: native.shell.openPath,
        showItemInFolder: native.shell.showItemInFolder,
      });
      const msg = advantageScopeMessage(outcome, displayName(rec.name));
      notify(msg.text, msg.kind);
    } catch (e) {
      notify(`Could not open the recording in AdvantageScope: ${ipcErrorText(e)}`, 'err');
    } finally {
      setLoadingKey(null);
    }
  };
  const importFile = async () => {
    try {
      const f = await pickRecordingFile();
      if (!f) return;
      setLoadingKey('import');
      await new Promise((r) => setTimeout(r, 16));
      if (f.bytes) {
        const rec = wpilogToRecording(f.name, f.bytes);
        if (!rec.entries.length) notify('That WPILOG file has no entries Kinetic can show.', 'warn');
        else {
          useLogsUi.setState({ openRec: rec });
          if (rec.wpilog) notify(`Imported ${displayName(f.name)}: ${importSummaryText(rec.wpilog)}.`, rec.wpilog.skipped.length ? 'info' : 'ok');
        }
        return;
      }
      const rec = parseRecording(f.name, f.text ?? '');
      if (!rec.entries.length) notify('That file has no readable recording lines.', 'warn');
      else useLogsUi.setState({ openRec: rec });
    } catch (e) {
      notifyError('Could not open the file', e);
    } finally {
      setLoadingKey(null);
    }
  };

  if (openRec) {
    // keyed by the recording, so the zoom, the topics, the legend, and the selected event start over for another one
    return <RecordingViewer key={openRec.name} rec={openRec} onClose={() => useLogsUi.setState({ openRec: null })} onReplay={() => void beginReplay(openRec)} />;
  }

  return (
    <div className="rec-grid">
      <RecorderPanel />
      <RecordingsList loadingKey={loadingKey} onOpen={openItem} onReplay={replayItem} onAdvantageScope={ascopeItem} onImport={importFile} />
    </div>
  );
}

function RecorderPanel() {
  const rec = useRecorder();
  const status = useRobot((s) => s.status);
  const replaying = useRobot((s) => s.source === 'replay');
  const now = useNow(1000, rec.recording);
  const { busy, toggle: click } = useRecordToggle();

  return (
    <div className={`panel pg-card rec-control ${rec.recording ? 'on' : ''}`}>
      <CardHead icon="record" title="Recorder" sub="Record a session to replay later">
        {rec.recording ? (
          <span className="badge err" role="status">
            <span className="rec-dot pulse" aria-hidden /> Recording
          </span>
        ) : (
          <span className="badge off">○ Idle</span>
        )}
      </CardHead>
      {/* The status and its button: stacked in the narrow column, side by side when the card spans the page. */}
      <div className="rec-main">
        <div className={`rec-hero ${rec.recording ? 'on' : ''}`}>
          <span className="rec-orb" aria-hidden>
            <span className="rec-orb-dot" />
          </span>
          <div className="rec-hero-text">
            <span className="rec-hero-title">{rec.recording ? 'Recording' : replaying ? 'Replaying a recording' : 'Ready to record'}</span>
            <span className="rec-hero-time" aria-label="Recording time">
              {formatDuration(rec.recording ? now - (rec.startedAt ?? now) : 0)}
            </span>
          </div>
        </div>
        <button
          className={`btn rec-big-btn ${rec.recording ? 'stop' : ''} ${busy ? 'busy' : ''}`}
          onClick={click}
          disabled={replaying && !rec.recording}
          title={replaying ? 'You cannot record while replaying a recording' : rec.recording ? 'Stop and save the recording' : 'Start recording everything the robot sends'}
        >
          {!busy && <span className="rec-icon" aria-hidden />}
          {rec.recording ? 'Stop recording' : 'Record'}
        </button>
      </div>
      {rec.recording ? (
        <>
          <div className="rec-live">
            <div className="rec-stat">
              <div className="label">Messages</div>
              <span className="num-big">{formatCount(rec.messages)}</span>
            </div>
            <div className="rec-stat">
              <div className="label">Size</div>
              <span className="num-big">{formatBytes(rec.bytes)}</span>
            </div>
          </div>
          <div className="rec-note">
            {rec.mode === 'native' && rec.file ? (
              <>
                <span style={{ flex: 'none' }}>Saving to</span> <PathText path={rec.file} />
              </>
            ) : (
              'Kept in memory; it is saved when you stop.'
            )}
          </div>
          <VideoLive />
          {status !== 'connected' && (
            <Callout kind="warn">Not connected: nothing is captured until the robot connects.</Callout>
          )}
        </>
      ) : (
        <>
          <VideoOption />
          <ul className="rec-steps">
            <li>
              <Icon name="record" size={14} />
              <span>Records everything the robot sends: values, telemetry, logs, OpMode changes, and tunables.</span>
            </li>
            <li>
              <Icon name="chart" size={14} />
              <span>Afterward, plot it, export CSV, or replay it through every page.</span>
            </li>
            <li>
              <Icon name="check" size={14} />
              <span>Recording keeps going when you switch pages.</span>
            </li>
          </ul>
          {status !== 'connected' && !replaying && <Callout>Connect to the robot first to capture data.</Callout>}
        </>
      )}
    </div>
  );
}

/** Why camera video cannot be recorded right now, or null when it can. */
function useVideoBlocker(): string | null {
  const cameras = useRobot((s) => s.hello?.cameras?.length ?? 0);
  const blocked = useRobot(robotRequestsBlocked);
  if (!isElectron) return 'Camera video needs the Kinetic desktop app.';
  if (blocked) return 'Competition mode blocks camera streams from the robot.';
  if (!cameras) return 'No camera is listed. Connect to a robot that streams a camera.';
  return null;
}

/** The "Record camera video" switch (off by default): it applies to the next recording. */
function VideoOption() {
  const option = useRecorder((s) => s.videoOption);
  const why = useVideoBlocker();
  const on = option && !why;
  return (
    <div className="rec-video">
      <div className="rec-video-row">
        <Icon name="video" size={14} />
        <span className="rec-video-label">Record camera video</span>
        <Switch
          checked={on}
          onChange={setRecordVideo}
          disabled={!!why}
          ariaLabel="Record camera video"
          label={on ? 'On' : 'Off'}
          title={why ?? 'Also record each robot camera with the next recording'}
        />
      </div>
      <p className="rec-video-hint">
        {why ?? `Frames stay on this laptop. Limits: ${VIDEO_SIDECAR_MAX_FPS} frames a second, ${VIDEO_SIDECAR_MAX_WIDTH} px wide, and ${VIDEO_CAP_MB} MB per recording.`}
      </p>
    </div>
  );
}

/** The camera video of the running recording: frames so far, or why it stopped. */
function VideoLive() {
  const video = useRecorder((s) => s.video);
  if (!video) return null;
  if (video.capped) {
    return (
      <Callout kind="warn" role="status">
        Camera video stopped at the {VIDEO_CAP_MB} MB cap. The recording goes on without video.
      </Callout>
    );
  }
  if (video.error) {
    return (
      <Callout kind="warn" role="status">
        {video.error}
      </Callout>
    );
  }
  return (
    <div className="rec-note">
      <Icon name="video" size={14} />
      <span>
        Camera video: {formatCount(video.frames)} {video.frames === 1 ? 'frame' : 'frames'} from {video.cameras.join(', ') || 'no camera'}
      </span>
    </div>
  );
}

/** A recording's camera video, from recorderVideo.list. */
interface VideoSummary {
  bytes: number;
  frames: number;
  cameras: string[];
}

/** The camera video of each listed recording file (desktop app only; recordings without video are left out). */
async function listVideos(files: RecordingInfo[]): Promise<Map<string, VideoSummary>> {
  const out = new Map<string, VideoSummary>();
  await Promise.all(
    files.slice(0, 200).map(async (f) => {
      const list = await native.recorderVideo.list(f.file).catch(() => []);
      if (!Array.isArray(list) || !list.length) return;
      out.set(f.file, {
        bytes: list.reduce((n, v) => n + v.bytes, 0),
        frames: list.reduce((n, v) => n + v.frames, 0),
        cameras: list.map((v) => v.camera),
      });
    }),
  );
  return out;
}

/** The list's Video badge: the cameras and size, and whether the video stopped at the cap. */
function VideoBadge({ v }: { v: VideoSummary }) {
  const capped = sidecarAtCap(v.bytes);
  const title = `Camera video of ${v.cameras.join(', ')}: ${formatCount(v.frames)} ${v.frames === 1 ? 'frame' : 'frames'}, ${formatBytes(v.bytes)}${
    capped ? `. It stopped at the ${VIDEO_CAP_MB} MB cap.` : ''
  }`;
  return (
    <span className={`badge ${capped ? 'warn' : 'off'} rec-video-badge`} title={title}>
      <Icon name="video" size={12} /> {capped ? 'Video (cap reached)' : 'Video'}
      <span className="sr-only">. {title}</span>
    </span>
  );
}

function RecordingsList({
  loadingKey,
  onOpen,
  onReplay,
  onAdvantageScope,
  onImport,
}: {
  loadingKey: string | null;
  onOpen(item: ListedRecording): void;
  onReplay(item: ListedRecording): void;
  onAdvantageScope(item: ListedRecording): void;
  onImport(): void;
}) {
  const memory = useRecorder((s) => s.memory);
  const savedCount = useRecorder((s) => s.savedCount);
  const [files, setFiles] = useState<RecordingInfo[]>([]);
  const [videos, setVideos] = useState<Map<string, VideoSummary>>(new Map());
  const [listError, setListError] = useState<string | null>(null);
  const [listing, setListing] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    if (!isElectron) return;
    let alive = true;
    setListing(true);
    native.recorder
      .list()
      .then(
        (l) => {
          if (!alive) return;
          const all = Array.isArray(l) ? l : [];
          // A camera video's index (<recording>.<camera>.frames.jsonl) sits next to its recording: not a recording itself.
          const names = new Set(all.map((f) => f.name));
          const recs = all.filter((f) => !isSidecarIndexName(f.name, names));
          setFiles(recs);
          setListError(null);
          void listVideos(recs).then((v) => alive && setVideos(v));
        },
        (e) => alive && setListError(e instanceof Error ? e.message : String(e)),
      )
      .finally(() => alive && setListing(false));
    return () => {
      alive = false;
    };
  }, [savedCount, refreshTick]);

  const items: ListedRecording[] = [
    ...memory.map((m) => ({ key: `mem:${m.modified}:${m.name}`, name: m.name, modified: m.modified, size: m.size, file: null, memoryText: m.text })),
    ...files.map((f) => ({ key: `file:${f.file}`, name: f.name, modified: f.modified, size: f.size, file: f.file })),
  ].sort((a, b) => b.modified - a.modified);

  return (
    <div className="panel pg-card rec-library">
      <CardHead
        icon="list"
        title="Recordings"
        sub={items.length ? `${items.length} saved session${items.length === 1 ? '' : 's'}, newest first` : 'Saved sessions appear here'}
      >
        {isElectron && (
          <button
            className={`btn small ghost icon ${listing ? 'busy' : ''}`}
            onClick={() => setRefreshTick((t) => t + 1)}
            title="Refresh the list"
            aria-label="Refresh the list of recordings"
          >
            {!listing && <Icon name="refresh" size={14} />}
          </button>
        )}
        <button className={`btn small ${loadingKey === 'import' ? 'busy' : ''}`} onClick={onImport} title="Open a .jsonl recording or a .wpilog file from this laptop">
          {loadingKey !== 'import' && <Icon name="folder" size={14} />} Open file…
        </button>
      </CardHead>
      {listError && <Callout kind="warn">Could not list recordings: {listError}</Callout>}
      <div className="rec-list table-box">
        {items.length === 0 ? (
          <EmptyState icon="record" title="No recordings yet">
            {isElectron
              ? 'Press Record while the robot is connected. The session is saved here when you stop.'
              : 'In the browser, recordings download as .jsonl files. Use Open file… to view one again.'}
          </EmptyState>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th className="rec-name-head">Name</th>
                <th>Date</th>
                <th>Size</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="stagger">
              {items.map((it) => (
                <tr key={it.key}>
                  <td className="rec-name" title={it.file ?? it.name}>
                    <div className="rec-name-row">
                      <CutName name={displayName(it.name)} />
                      {!it.file && (
                        <span className="badge off" title="Kept in memory for this session only">
                          In memory
                        </span>
                      )}
                      {it.file && videos.has(it.file) && <VideoBadge v={videos.get(it.file)!} />}
                    </div>
                  </td>
                  <td className="muted">{new Date(it.modified).toLocaleString()}</td>
                  <td className="muted mono">{formatBytes(it.size)}</td>
                  <td>
                    <div className="rec-actions">
                      <button
                        className={`btn small ${loadingKey === it.key ? 'busy' : ''}`}
                        onClick={() => onOpen(it)}
                        disabled={!!loadingKey}
                        title="Look inside: topics, a plot, and CSV export"
                      >
                        Open
                      </button>
                      <button className="btn small primary" onClick={() => onReplay(it)} disabled={!!loadingKey} title="Play it back through every page, as if the robot were live">
                        <Icon name="play" size={12} /> Replay
                      </button>
                      {isElectron && (
                        <button
                          className={`btn small ghost icon ${loadingKey === `ascope:${it.key}` ? 'busy' : ''}`}
                          onClick={() => onAdvantageScope(it)}
                          disabled={!!loadingKey}
                          title="Open in AdvantageScope (as a WPILOG file)"
                          aria-label={`Open ${displayName(it.name)} in AdvantageScope`}
                        >
                          {loadingKey !== `ascope:${it.key}` && <Icon name="external" size={14} />}
                        </button>
                      )}
                      {it.file && (
                        <button
                          className="btn small ghost icon"
                          onClick={() => void native.shell.showItemInFolder(it.file!)}
                          title="Show in folder"
                          aria-label={`Show ${displayName(it.name)} in its folder`}
                        >
                          <Icon name="folder" size={14} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
