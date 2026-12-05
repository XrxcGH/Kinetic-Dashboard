// The Recordings tab: the recorder, the list of recordings, and the recording viewer. "Open file…" opens a Kinetic
// recording (.jsonl) or a WPILOG file (.wpilog, item 10 S16), which is read into an in-memory recording.
import { useEffect, useState } from 'react';
import type { RecordingInfo } from '@shared/ipc';
import { useRobot } from '../../robot/store';
import { isElectron, native } from '../../lib/ipc';
import { navigate } from '../../lib/nav';
import { notify, notifyError } from '../../components/toast';
import { openBinaryFile } from '../../lib/files';
import { formatBytes, formatDuration } from '../../lib/format';
import { baseName } from '../../lib/paths';
import { useNow } from '../../lib/hooks';
import { stopRecording, useRecordToggle, useRecorder } from '../../robot/recorder';
import { clearReplayMarks, setReplayMarks } from '../../robot/events';
import { isWpilogBytes, isWpilogName, parseRecording, wpilogToRecording, type ParsedRecording } from './recording';
import { importSummaryText } from './WpilogExport';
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

function displayName(name: string): string {
  return baseName(name).replace(/\.(jsonl|wpilog)$/i, '');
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
async function pickRecordingFile(): Promise<{ name: string; text?: string; bytes?: Uint8Array } | null> {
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

async function beginReplay(rec: ParsedRecording) {
  if (!rec.entries.length) {
    notify('This recording is empty.', 'warn');
    return;
  }
  if (useRecorder.getState().recording) {
    await stopRecording();
  }
  // The replay bar draws the match phase bands of these marks; it clears them when the replay ends.
  setReplayMarks(rec.marks);
  useRobot.getState().startReplay(displayName(rec.name), rec.entries);
  if (useRobot.getState().source !== 'replay') clearReplayMarks();
  else {
    navigate('dashboard');
    notify('Use the bar at the bottom to pause, seek, change the speed, or exit replay.', 'info', { title: `Replaying ${displayName(rec.name)}` });
  }
}

export function RecordingsTab() {
  const openRec = useLogsUi((s) => s.openRec);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);

  const load = async (item: ListedRecording): Promise<ParsedRecording | null> => {
    setLoadingKey(item.key);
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
      <RecordingsList loadingKey={loadingKey} onOpen={openItem} onReplay={replayItem} onImport={importFile} />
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
      <CardHead icon="record" title="Recorder" sub="Capture a session to plot, export, or replay">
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
              <span className="num-big">{rec.messages.toLocaleString()}</span>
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
              'Kept in memory; it downloads when you stop.'
            )}
          </div>
          {status !== 'connected' && (
            <Callout kind="warn">Not connected: nothing is captured until the robot connects.</Callout>
          )}
        </>
      ) : (
        <>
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

function RecordingsList({
  loadingKey,
  onOpen,
  onReplay,
  onImport,
}: {
  loadingKey: string | null;
  onOpen(item: ListedRecording): void;
  onReplay(item: ListedRecording): void;
  onImport(): void;
}) {
  const memory = useRecorder((s) => s.memory);
  const savedCount = useRecorder((s) => s.savedCount);
  const [files, setFiles] = useState<RecordingInfo[]>([]);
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
          setFiles(Array.isArray(l) ? l : []);
          setListError(null);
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
                <th>Name</th>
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
                    <Icon name="file" size={15} />
                    {displayName(it.name)}
                    {!it.file && (
                      <span className="badge off" style={{ marginLeft: 8 }} title="Kept in memory for this session only">
                        In memory
                      </span>
                    )}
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
