// Logs & Recordings: the live Kinetic message log, the robot controller log, and the session recorder
// (record everything the robot sends, plot it, export CSV, or replay it through every page).
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import type { LogLevel, LogMsg } from '@shared/protocol';
import { HTTP_ENDPOINTS } from '@shared/protocol';
import type { RecordingInfo } from '@shared/ipc';
import { robotHttpUrl, useRobot } from '../robot/store';
import { isElectron, native } from '../lib/ipc';
import { navigate, useNav } from '../lib/nav';
import { notify, notifyError } from '../components/toast';
import { saveTextFile, browserDownload, fileStamp, openTextFile } from '../components/files';
import { formatBytes, formatDuration } from '../components/format';
import { startRecording, stopRecording, useRecorder } from '../components/recorder';
import { parseRecording, type ParsedRecording } from '../components/recordings/recording';
import { RecordingViewer } from '../components/recordings/RecordingViewer';
import { Icon, type IconName } from '../code/icons';
import { Callout, CardHead, EmptyState, PathText, SearchInput } from '../code/ui';
import '../styles/logs.css';

type TabId = 'live' | 'robot' | 'recordings';
const TABS: { id: TabId; label: string; hint: string; icon: IconName }[] = [
  { id: 'live', label: 'Kinetic log', hint: 'Messages from the robot code and Kinetic, live', icon: 'list' },
  { id: 'robot', label: 'Robot log', hint: 'The tail of robotControllerLog.txt on the Control Hub', icon: 'cpu' },
  { id: 'recordings', label: 'Recordings', hint: 'Record a session, plot it, export CSV, or replay it', icon: 'record' },
];

/** UI state that survives leaving the page (open recording, chosen tab). */
const useLogsUi = create<{ tab: TabId; openRec: ParsedRecording | null }>(() => ({
  tab: (() => {
    try {
      const t = localStorage.getItem('kinetic.logsTab');
      return t === 'robot' || t === 'recordings' ? t : 'live';
    } catch {
      return 'live' as TabId;
    }
  })(),
  openRec: null,
}));

function setTab(tab: TabId) {
  try {
    localStorage.setItem('kinetic.logsTab', tab);
  } catch {
    /* ignore */
  }
  useLogsUi.setState({ tab });
}

export default function LogsPage() {
  const tab = useLogsUi((s) => s.tab);
  const navTab = useNav((s) => s.params.tab);

  useEffect(() => {
    if (navTab === 'live' || navTab === 'robot' || navTab === 'recordings') setTab(navTab);
  }, [navTab]);

  return (
    <div className="logs-page page-anim">
      <div className="page-header">
        <h1>Logs &amp; Recordings</h1>
        <span className="page-sub">Robot messages, the controller log, and recorded sessions you can replay</span>
        <div className="toolbar">
          <RecordButton />
        </div>
      </div>
      <div
        className="tabs logs-tabs"
        role="tablist"
        aria-label="Logs and recordings"
        onKeyDown={(e) => {
          if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
          const i = TABS.findIndex((t) => t.id === tab);
          const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
          setTab(next.id);
          e.currentTarget.querySelector<HTMLElement>(`[data-tab="${next.id}"]`)?.focus();
          e.preventDefault();
        }}
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1}
            data-tab={t.id}
            className={`tab ${tab === t.id ? 'active' : ''}`}
            onClick={() => setTab(t.id)}
            title={t.hint}
          >
            <Icon name={t.icon} size={14} />
            {t.label}
          </button>
        ))}
      </div>
      <div className="logs-tab-body fade-in" key={tab}>
        {tab === 'live' && <LiveLog />}
        {tab === 'robot' && <RobotLog />}
        {tab === 'recordings' && <RecordingsTab />}
      </div>
    </div>
  );
}

// ================================================================================================ helpers

function useNow(intervalMs: number, enabled = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, enabled]);
  return now;
}

/** Wraps case-insensitive matches of q in <mark>. */
function highlight(text: string, q: string): ReactNode {
  if (!q) return text;
  const lower = text.toLowerCase();
  const ql = q.toLowerCase();
  let i = lower.indexOf(ql);
  if (i < 0) return text;
  const parts: ReactNode[] = [];
  let start = 0;
  let k = 0;
  while (i >= 0 && k < 50) {
    if (i > start) parts.push(text.slice(start, i));
    parts.push(<mark key={k++}>{text.slice(i, i + q.length)}</mark>);
    start = i + q.length;
    i = lower.indexOf(ql, start);
  }
  parts.push(text.slice(start));
  return <>{parts.map((p, j) => (typeof p === 'string' ? <Fragment key={`t${j}`}>{p}</Fragment> : p))}</>;
}

/** Keeps a scroll container pinned to the bottom unless the user scrolled up. */
function useStickToBottom(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [dep]);
  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const b = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
    stick.current = b;
    if (b !== atBottom) setAtBottom(b);
  };
  const jump = () => {
    const el = ref.current;
    if (!el) return;
    stick.current = true;
    setAtBottom(true);
    el.scrollTop = el.scrollHeight;
  };
  return { ref, onScroll, atBottom, jump };
}

// ================================================================================================ record button

function RecordButton() {
  const recording = useRecorder((s) => s.recording);
  const startedAt = useRecorder((s) => s.startedAt);
  const replaying = useRobot((s) => s.source === 'replay');
  const now = useNow(1000, recording);
  const [busy, setBusy] = useState(false);
  const click = async () => {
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
  if (recording) {
    return (
      <button className={`btn stop rec-header-btn ${busy ? 'busy' : ''}`} onClick={click} title="Stop recording and save the file">
        {!busy && <Icon name="stop" size={12} />} Stop recording <span className="mono">{formatDuration(now - (startedAt ?? now))}</span>
      </button>
    );
  }
  return (
    <button
      className={`btn rec-header-btn ${busy ? 'busy' : ''}`}
      onClick={click}
      disabled={replaying}
      title={replaying ? 'You cannot record while replaying a recording' : 'Record everything the robot sends, from any page'}
    >
      {!busy && <span className="rec-dot" aria-hidden />} Record
    </button>
  );
}

// ================================================================================================ live log

const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error'];
const LEVEL_LABEL: Record<LogLevel, string> = { debug: 'Debug', info: 'Info', warn: 'Warning', error: 'Error' };
const MAX_ROWS = 1500;
const logIds = new WeakMap<LogMsg, number>();
let nextLogId = 1;
function logId(m: LogMsg): number {
  let id = logIds.get(m);
  if (id == null) {
    id = nextLogId++;
    logIds.set(m, id);
  }
  return id;
}

/** store.logs, re-read at most every 150 ms (logs can arrive in bursts); frozen while paused. */
function useThrottledLogs(paused: boolean): LogMsg[] {
  const [logs, setLogs] = useState(() => useRobot.getState().logs);
  useEffect(() => {
    if (paused) return;
    setLogs(useRobot.getState().logs);
    let timer: number | null = null;
    const unsub = useRobot.subscribe((s, prev) => {
      if (s.logs === prev.logs || timer != null) return;
      timer = window.setTimeout(() => {
        timer = null;
        setLogs(useRobot.getState().logs);
      }, 150);
    });
    return () => {
      unsub();
      if (timer != null) clearTimeout(timer);
    };
  }, [paused]);
  return logs;
}

function LiveLog() {
  const [paused, setPaused] = useState(false);
  const [levels, setLevels] = useState<Set<LogLevel>>(() => new Set(LEVELS));
  const [src, setSrc] = useState('');
  const [query, setQuery] = useState('');
  const logs = useThrottledLogs(paused);
  const firstId = useRef<number | null>(null);
  if (firstId.current == null) firstId.current = logs.length ? logId(logs[logs.length - 1]) : 0;

  const sources = useMemo(() => {
    const s = new Set<string>();
    for (const m of logs) s.add(m.src);
    return Array.from(s).sort();
  }, [logs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = logs.filter(
      (m) => levels.has(m.level) && (!src || m.src === src) && (!q || m.msg.toLowerCase().includes(q) || m.src.toLowerCase().includes(q)),
    );
    return out;
  }, [logs, levels, src, query]);
  const rows = filtered.length > MAX_ROWS ? filtered.slice(filtered.length - MAX_ROWS) : filtered;
  const { ref, onScroll, atBottom, jump } = useStickToBottom(rows);

  const levelCounts = useMemo(() => {
    const c: Record<LogLevel, number> = { debug: 0, info: 0, warn: 0, error: 0 };
    for (const m of logs) if (c[m.level] != null) c[m.level]++;
    return c;
  }, [logs]);
  const filtersChanged = levels.size !== LEVELS.length || !!src || !!query.trim();
  const resetFilters = () => {
    setLevels(new Set(LEVELS));
    setSrc('');
    setQuery('');
  };

  const toggleLevel = (l: LogLevel) =>
    setLevels((s) => {
      const n = new Set(s);
      if (n.has(l)) n.delete(l);
      else n.add(l);
      return n;
    });

  const exportLog = async () => {
    const lines = filtered.map((m) => `${(m.ts / 1000).toFixed(3)}\t${m.level.toUpperCase()}\t${m.src}\t${m.msg.replace(/\n/g, ' | ')}`);
    try {
      const path = await saveTextFile(`kinetic-log-${fileStamp()}.txt`, lines.join('\n') + '\n', [{ name: 'Text', extensions: ['txt', 'log'] }]);
      if (path) notify(`Exported ${lines.length.toLocaleString()} messages${path !== 'download' ? ` to ${path}` : ''}.`, 'ok');
    } catch (e) {
      notifyError('Could not export the log', e);
    }
  };

  return (
    <div className="log-card">
      <div className="logs-toolbar">
        <div className="logs-filter-group" role="group" aria-label="Show these levels">
          {LEVELS.map((l) => (
            <button
              key={l}
              className={`lvl-toggle ${l} ${levels.has(l) ? 'on' : ''}`}
              onClick={() => toggleLevel(l)}
              aria-pressed={levels.has(l)}
              title={`${levels.has(l) ? 'Hide' : 'Show'} ${LEVEL_LABEL[l].toLowerCase()} messages`}
            >
              <span className="lvl-mark" aria-hidden>
                <Icon name="check" size={10} />
              </span>
              {LEVEL_LABEL[l]}
              <span className="lvl-n">{levelCounts[l].toLocaleString()}</span>
            </button>
          ))}
        </div>
        <select className="select" value={src} onChange={(e) => setSrc(e.target.value)} title="Show one source only" aria-label="Source">
          <option value="">All sources</option>
          {sources.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <SearchInput placeholder="Search messages" aria-label="Search messages" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="spacer" />
        {paused && (
          <span className="log-paused-banner" role="status">
            <Icon name="pause" size={12} /> Paused
          </span>
        )}
        <button
          className={`btn small ${paused ? 'go' : ''}`}
          onClick={() => setPaused(!paused)}
          title={paused ? 'Show new messages again' : 'Freeze the view to read it (messages are still collected)'}
        >
          <Icon name={paused ? 'play' : 'pause'} size={12} /> {paused ? 'Resume' : 'Pause'}
        </button>
        <button className="btn small" onClick={exportLog} disabled={!filtered.length} title="Save the messages shown (with the current filters) to a text file">
          <Icon name="download" size={14} /> Export
        </button>
        <button
          className="btn small ghost"
          onClick={() => {
            useRobot.getState().clearLogs();
            if (paused) setPaused(false);
          }}
          disabled={!logs.length}
          title="Remove every message from this view"
        >
          <Icon name="trash" size={14} /> Clear
        </button>
      </div>
      <div className="log-list" ref={ref} onScroll={onScroll} role="log" aria-label="Kinetic log messages" tabIndex={0}>
        {rows.length === 0 &&
          (logs.length === 0 ? (
            <EmptyState icon="list" title="No messages yet">
              Messages from the robot code, telemetry.log() lines, and Kinetic notices show up here as they arrive.
            </EmptyState>
          ) : (
            <EmptyState
              icon="filter"
              title="No messages match the filters"
              actions={
                <button className="btn small" onClick={resetFilters}>
                  Show all messages
                </button>
              }
            >
              {logs.length.toLocaleString()} message{logs.length === 1 ? ' is' : 's are'} hidden by the level, source, or search filter.
            </EmptyState>
          ))}
        {rows.map((m) => {
          const id = logId(m);
          const nl = m.src === 'notify' ? m.msg.indexOf('\n') : -1;
          return (
            <div key={id} className={`log-row ${m.level} ${id > (firstId.current ?? 0) ? 'new' : ''}`}>
              <span className="log-ts" title="Robot time (seconds since the Kinetic server started)">
                {(m.ts / 1000).toFixed(3)}
              </span>
              <span className="log-lvl">{LEVEL_LABEL[m.level] ?? m.level}</span>
              <span className="log-src" title={m.src}>
                {m.src}
              </span>
              <span className="log-msg">
                {nl >= 0 ? (
                  <>
                    <span className="log-title">{highlight(m.msg.slice(0, nl), query.trim())}</span> {highlight(m.msg.slice(nl + 1), query.trim())}
                  </>
                ) : (
                  highlight(m.msg, query.trim())
                )}
              </span>
            </div>
          );
        })}
        {!atBottom && rows.length > 0 && (
          <div className="log-jump">
            <button className="btn small primary pop-in" onClick={jump} title="Jump to the newest message and follow new ones">
              <Icon name="arrowDown" size={14} /> Latest
            </button>
          </div>
        )}
      </div>
      <div className="logs-status">
        <span className="logs-count" role="status">
          Showing {filtered.length.toLocaleString()} of {logs.length.toLocaleString()} messages
          {filtered.length > MAX_ROWS ? ` (the last ${MAX_ROWS.toLocaleString()} are listed)` : ''}
        </span>
        {filtersChanged && logs.length > 0 && (
          <button className="btn ghost small" onClick={resetFilters}>
            Reset filters
          </button>
        )}
      </div>
    </div>
  );
}

// ================================================================================================ robot log

const MAX_ROBOT_LINES = 5000;

function lineLevel(line: string): string {
  // logcat: "11-30 05:42:01.123  1234  1256 E Tag: message"  or  "E/Tag( 1234): message"
  const m = /^\d\d-\d\d\s+\d\d:\d\d:\d\d\.\d+\s+\d+\s+\d+\s+([VDIWEF])\s/.exec(line) || /^([VDIWEF])\/[^\s(]+\s*\(/.exec(line);
  if (!m) return '';
  const l = m[1];
  return l === 'E' || l === 'F' ? 'e' : l === 'W' ? 'w' : l === 'D' ? 'd' : l === 'V' ? 'v' : '';
}

async function fetchRobotLog(): Promise<string> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(robotHttpUrl(HTTP_ENDPOINTS.robotLog), { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    return await res.text();
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('The robot did not answer in time');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function RobotLog() {
  const replaying = useRobot((s) => s.source === 'replay');
  const status = useRobot((s) => s.status);
  const [text, setText] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [onlyMatches, setOnlyMatches] = useState(true);
  const [wrap, setWrap] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    if (replaying) return;
    setLoading(true);
    setError(null);
    try {
      const t = await fetchRobotLog();
      setText(t);
      setFetchedAt(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!replaying && status === 'connected' && text == null) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replaying, status]);

  const allLines = useMemo(() => {
    if (text == null) return [] as { no: number; text: string; lvl: string }[];
    const ls = text.split(/\r?\n/);
    if (ls.length && ls[ls.length - 1] === '') ls.pop();
    const start = Math.max(0, ls.length - MAX_ROBOT_LINES);
    const out: { no: number; text: string; lvl: string }[] = [];
    for (let i = start; i < ls.length; i++) out.push({ no: i + 1, text: ls[i], lvl: lineLevel(ls[i]) });
    return out;
  }, [text]);
  const q = query.trim();
  const matches = useMemo(() => {
    if (!q) return allLines;
    const ql = q.toLowerCase();
    return allLines.filter((l) => l.text.toLowerCase().includes(ql));
  }, [allLines, q]);
  const shown = q && onlyMatches ? matches : allLines;
  const { ref, onScroll, atBottom, jump } = useStickToBottom(shown);

  const save = async () => {
    const { host, port } = useRobot.getState();
    setSaving(true);
    try {
      if (isElectron) {
        const dest = await native.dialog.saveFile('Save the robot log', `robotControllerLog-${fileStamp()}.txt`, [
          { name: 'Text', extensions: ['txt', 'log'] },
        ]);
        if (!dest) return;
        let written = dest;
        try {
          written = (await native.robot.downloadRobotLog(host, port, dest)) || dest;
        } catch (e) {
          if (text == null) throw e;
          await native.fs.writeText(dest, text);
        }
        notify(`Saved the robot log to ${written}.`, 'ok', { action: { label: 'Show in folder', onClick: () => void native.shell.showItemInFolder(written) } });
      } else {
        const t = text ?? (await fetchRobotLog());
        browserDownload(`robotControllerLog-${fileStamp()}.txt`, t);
      }
    } catch (e) {
      notifyError('Could not save the robot log', e);
    } finally {
      setSaving(false);
    }
  };

  if (replaying) {
    return (
      <div className="panel">
        <EmptyState icon="cpu" title="Not available during a replay">
          The robot log comes straight from the Control Hub. Exit the replay (bar at the bottom) to load it from the robot.
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="log-card">
      <div className="logs-toolbar">
        <button className={`btn small primary ${loading ? 'busy' : ''}`} onClick={load} title="Download the log tail from the robot again">
          {!loading && <Icon name="refresh" size={14} />} Refresh
        </button>
        <SearchInput placeholder="Search the log" aria-label="Search the robot log" value={query} onChange={(e) => setQuery(e.target.value)} />
        {q && (
          <label className="checkbox hint" title="Hide the lines that do not contain the search text">
            <input type="checkbox" checked={onlyMatches} onChange={(e) => setOnlyMatches(e.target.checked)} />
            Only matching lines
          </label>
        )}
        <label className="checkbox hint" title="Break long lines instead of scrolling sideways">
          <input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} />
          Wrap lines
        </label>
        <div className="spacer" />
        <button className={`btn small ${saving ? 'busy' : ''}`} onClick={save} title="Save the whole robot log to a file">
          {!saving && <Icon name="download" size={14} />} Save…
        </button>
      </div>
      {error && (
        <Callout kind="err" role="alert" className="logs-error">
          Could not load the robot log: {error}. {status !== 'connected' ? 'Connect to the robot first.' : 'Is the robot app running?'}
        </Callout>
      )}
      <div className={`robot-log ${wrap ? 'wrap' : ''}`} ref={ref} onScroll={onScroll} role="log" aria-label="Robot controller log" tabIndex={0}>
        {text == null && !loading && !error && (
          <EmptyState
            icon="cpu"
            title={status === 'connected' ? 'The robot log is not loaded yet' : 'Connect to the robot first'}
            actions={
              status === 'connected' ? (
                <button className="btn primary small" onClick={load}>
                  <Icon name="refresh" size={14} /> Load the robot log
                </button>
              ) : undefined
            }
          >
            {status === 'connected'
              ? 'This is the tail of robotControllerLog.txt on the Control Hub: crashes, hardware warnings, and Android messages.'
              : 'Join the robot Wi-Fi. Once Kinetic is connected, the log of the Control Hub loads here.'}
          </EmptyState>
        )}
        {text == null && loading && (
          <div className="rec-loading" role="status">
            <span className="spinner" aria-hidden /> Loading the robot log…
          </div>
        )}
        {text != null && shown.length === 0 && (
          <EmptyState icon={q ? 'search' : 'cpu'} title={q ? 'No lines match' : 'The robot log is empty'}>
            {q ? `No line contains “${q}”.` : 'The Control Hub has not written anything yet.'}
          </EmptyState>
        )}
        {shown.map((l) => (
          <div key={l.no} className={`rl-line ${l.lvl}`}>
            <span className="rl-no">{l.no}</span>
            {highlight(l.text, q)}
          </div>
        ))}
        {!atBottom && shown.length > 0 && (
          <div className="log-jump">
            <button className="btn small primary pop-in" onClick={jump} title="Jump to the end of the log">
              <Icon name="arrowDown" size={14} /> End
            </button>
          </div>
        )}
      </div>
      <div className="logs-status">
        <span className="logs-count" role="status" title={fetchedAt ? new Date(fetchedAt).toLocaleString() : undefined}>
          {fetchedAt
            ? `${allLines.length.toLocaleString()} lines · loaded at ${new Date(fetchedAt).toLocaleTimeString()}`
            : loading
              ? 'Loading…'
              : 'Not loaded'}
          {q ? ` · ${matches.length.toLocaleString()} matching` : ''}
        </span>
        {allLines.length >= MAX_ROBOT_LINES && (
          <span className="hint">Showing the last {MAX_ROBOT_LINES.toLocaleString()} lines. Save the log to read all of it.</span>
        )}
      </div>
    </div>
  );
}

// ================================================================================================ recordings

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
  return name.replace(/^.*[\\/]/, '').replace(/\.jsonl$/i, '');
}

async function beginReplay(rec: ParsedRecording) {
  if (!rec.entries.length) {
    notify('This recording is empty.', 'warn');
    return;
  }
  if (useRecorder.getState().recording) {
    await stopRecording();
  }
  useRobot.getState().startReplay(displayName(rec.name), rec.entries);
  if (useRobot.getState().source === 'replay') {
    navigate('dashboard');
    notify('Use the bar at the bottom to pause, seek, change the speed, or exit replay.', 'info', { title: `Replaying ${displayName(rec.name)}` });
  }
}

function RecordingsTab() {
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
      const f = await openTextFile([{ name: 'Kinetic recording', extensions: ['jsonl', 'json', 'txt'] }]);
      if (!f) return;
      setLoadingKey('import');
      await new Promise((r) => setTimeout(r, 16));
      const rec = parseRecording(f.name, f.text);
      if (!rec.entries.length) notify('That file has no readable recording lines.', 'warn');
      else useLogsUi.setState({ openRec: rec });
    } catch (e) {
      notifyError('Could not open the file', e);
    } finally {
      setLoadingKey(null);
    }
  };

  if (openRec) {
    return <RecordingViewer rec={openRec} onClose={() => useLogsUi.setState({ openRec: null })} onReplay={() => void beginReplay(openRec)} />;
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
  const [busy, setBusy] = useState(false);

  const click = async () => {
    // Capture the action before awaiting, so the error names what the user actually clicked.
    const stopping = rec.recording;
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
        <button className={`btn small ${loadingKey === 'import' ? 'busy' : ''}`} onClick={onImport} title="Open a .jsonl recording file from this laptop">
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
