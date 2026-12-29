// The Kinetic log tab: live messages from the robot code and Kinetic, with level, source, and text filters.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { LogLevel, LogMsg } from '@shared/protocol';
import { isReplaying, robotNowMs, useRobot } from '../../robot/store';
import { notify, notifyError } from '../../components/toast';
import { formatCount } from '../../lib/format';
import { saveTextFile, fileStamp } from '../../lib/files';
import { Icon } from '../../components/icons';
import { EmptyState, SearchInput } from '../../components/pageKit';
import { COMPETITION_SETTINGS_PLACE, useCompetitionOffKind } from '../../components/notConnected';
import { DEFAULT_LEVELS, isDefaultLevels } from './logLevels';
import { highlight, useStickToBottom } from './logView';
import { PRODUCT } from '@shared/names';

const LEVELS: LogLevel[] = ['error', 'warn', 'info', 'debug'];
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

/**
 * The laptop's clock time (ms) of a line, fixed the first time it is shown: the robot stamps each line with its own
 * uptime.  Null in a replay, or before the robot's clock is known (the uptime is shown then).
 */
const logWall = new WeakMap<LogMsg, number>();
function logWallMs(m: LogMsg): number | null {
  let w = logWall.get(m);
  if (w == null) {
    const now = isReplaying() ? 0 : robotNowMs();
    if (now <= 0) return null;
    w = Date.now() - (now - m.ts);
    logWall.set(m, w);
  }
  return w;
}
const uptimeText = (m: LogMsg) => (m.ts / 1000).toFixed(3);
/** Local HH:MM:SS.mmm of the line, or the robot uptime in seconds when the clock time is not known. */
function timeText(m: LogMsg): string {
  const w = logWallMs(m);
  if (w == null) return uptimeText(m);
  const d = new Date(w);
  const p = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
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

export function LiveLog() {
  const [paused, setPaused] = useState(false);
  const [levels, setLevels] = useState<Set<LogLevel>>(() => new Set(DEFAULT_LEVELS));
  const [src, setSrc] = useState('');
  const [query, setQuery] = useState('');
  const logs = useThrottledLogs(paused);
  // Competition mode keeps Kinetic off the robot: the empty state says why no robot messages arrive.
  const competition = useCompetitionOffKind();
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
  const filtersChanged = !isDefaultLevels(levels) || !!src || !!query.trim();
  const resetFilters = () => {
    setLevels(new Set(DEFAULT_LEVELS));
    setSrc('');
    setQuery('');
  };
  /** The empty list's button: every level, Debug too (the default levels may be what hides the messages). */
  const showAll = () => {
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
    const lines = filtered.map((m) => `${timeText(m)}\t${m.level.toUpperCase()}\t${m.src}\t${m.msg.replace(/\n/g, ' | ')}`);
    try {
      const path = await saveTextFile(`kinetic-log-${fileStamp()}.txt`, lines.join('\n') + '\n', [{ name: 'Text', extensions: ['txt', 'log'] }]);
      if (path) notify(`Exported ${formatCount(lines.length)} ${lines.length === 1 ? 'message' : 'messages'}${path !== 'download' ? ` to ${path}` : ''}.`, 'ok');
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
              className={`lvl-toggle ${l} ${levels.has(l) ? 'on' : ''} ${levelCounts[l] ? '' : 'none'}`}
              onClick={() => toggleLevel(l)}
              aria-pressed={levels.has(l)}
              title={`${levels.has(l) ? 'Hide' : 'Show'} ${LEVEL_LABEL[l].toLowerCase()} messages`}
            >
              <span className="lvl-mark" aria-hidden>
                <Icon name="check" size={10} />
              </span>
              {LEVEL_LABEL[l]}
              <span className="lvl-n">{formatCount(levelCounts[l])}</span>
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
        <SearchInput placeholder="Search the log" aria-label="Search the Kinetic log" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="logs-actions">
          {paused && (
            <span className="log-paused-banner" role="status">
              <Icon name="pause" size={12} /> Frozen
            </span>
          )}
          {/* Freeze, not Pause (as on the Graph card): next to live robot data "Pause" reads like pausing the robot. */}
          <button
            className={`btn small ${paused ? 'go' : ''}`}
            onClick={() => setPaused(!paused)}
            title={paused ? 'Show new messages again' : 'Freeze the view to read it (messages are still collected)'}
          >
            <Icon name={paused ? 'play' : 'pause'} size={14} /> {paused ? 'Unfreeze' : 'Freeze'}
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
      </div>
      <div className="log-list" ref={ref} onScroll={onScroll} role="log" aria-label="Kinetic log messages" tabIndex={0}>
        {rows.length === 0 &&
          (logs.length === 0 ? (
            <EmptyState icon="list" title="No messages yet">
              {competition === 'local'
                ? `Competition mode is on, so no robot messages arrive. Kinetic notices still show up here; turn competition mode off in ${COMPETITION_SETTINGS_PLACE} to see the robot's.`
                : competition === 'robot'
                  ? 'The robot has competition mode on, so no robot messages arrive. Kinetic notices still show up here.'
                  : 'Messages from the robot code, telemetry.log() lines, and Kinetic notices show up here as they arrive.'}
            </EmptyState>
          ) : (
            <EmptyState
              icon="filter"
              title="No messages match the filters"
              actions={
                <button className="btn small" onClick={showAll}>
                  Show all messages
                </button>
              }
            >
              {formatCount(logs.length)} message{logs.length === 1 ? ' is' : 's are'} hidden by the level, source, or search filter.
            </EmptyState>
          ))}
        {rows.map((m) => {
          const id = logId(m);
          const nl = m.src === 'notify' ? m.msg.indexOf('\n') : -1;
          return (
            <div key={id} className={`log-row ${m.level} ${id > (firstId.current ?? 0) ? 'new' : ''}`}>
              <span className="log-ts" title={`Robot time ${uptimeText(m)} s (seconds since the ${PRODUCT} server started)`}>
                {timeText(m)}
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
      {/* The count row shows once there is something to count: with no messages, the centered empty state above says it
          (a left-aligned "Showing 0 of 0 messages" under it read as out of line).  Not the hidden attribute: the row's
          display: flex would override it. */}
      {logs.length > 0 && (
        <div className="logs-status">
          <span className="logs-count" role="status">
            Showing {formatCount(filtered.length)} of {formatCount(logs.length)} {logs.length === 1 ? 'message' : 'messages'}
            {filtered.length > MAX_ROWS ? ` (the last ${formatCount(MAX_ROWS)} are listed)` : ''}
          </span>
          {filtersChanged && (
            <button className="btn ghost small" onClick={resetFilters}>
              Reset filters
            </button>
          )}
        </div>
      )}
    </div>
  );
}
