// The Robot log tab: the tail of robotControllerLog.txt on the Control Hub.
import { useEffect, useMemo, useState } from 'react';
import { HTTP_ENDPOINTS } from '@shared/protocol';
import { robotHttpUrl, useRobot } from '../../robot/store';
import { isElectron, native } from '../../lib/ipc';
import { notify, notifyError } from '../../components/toast';
import { browserDownload, fileStamp } from '../../lib/files';
import { Icon } from '../../components/icons';
import { Callout, EmptyState, SearchInput } from '../../components/pageKit';
import { highlight, useStickToBottom } from './logView';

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

export function RobotLog() {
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
      {/* The count row shows once a log is loaded: before that, the centered empty state or the loading line above says
          it (a left-aligned "Not loaded" under it read as out of line, as on the Kinetic log tab). */}
      {fetchedAt != null && (
        <div className="logs-status">
          <span className="logs-count" role="status" title={new Date(fetchedAt).toLocaleString()}>
            {`${allLines.length.toLocaleString()} lines · loaded at ${new Date(fetchedAt).toLocaleTimeString()}`}
            {q ? ` · ${matches.length.toLocaleString()} matching` : ''}
          </span>
          {allLines.length >= MAX_ROBOT_LINES && (
            <span className="hint">Showing the last {MAX_ROBOT_LINES.toLocaleString()} lines. Save the log to read all of it.</span>
          )}
        </div>
      )}
    </div>
  );
}
