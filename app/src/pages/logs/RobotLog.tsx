// The Robot log tab: the robot controller log (robotControllerLog.txt on the Control Hub) over Wi-Fi, its last 512 KB or
// the whole file, with saved searches, previous and next match (F3, Shift+F3), a severity filter, a time window, and the
// OpMode runs found from Kinetic's [opmode] lines. navigate('logs', {tab: 'robot', at: wallMs}) opens it at a robot time
// (a recording's "Show in robot log"). The parsing is in robotLogParse.ts, the saved-search rules in savedSearches.ts.
// Competition mode: LogsPage does not mount this tab, and every request checks robotRequestsBlocked() again (R704).
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { HTTP_ENDPOINTS } from '@shared/protocol';
import { robotHttpUrl, robotRequestsBlocked, useRobot } from '../../robot/store';
import { isElectron, native } from '../../lib/ipc';
import { useNav } from '../../lib/nav';
import { usePersistentState } from '../../lib/storage';
import { notify, notifyError } from '../../components/toast';
import { browserDownload, fileStamp } from '../../lib/files';
import { Icon } from '../../components/icons';
import { Callout, EmptyState, SearchInput } from '../../components/pageKit';
import { highlight, useStickToBottom } from './logView';
import {
  DEFAULT_SEVERITIES,
  findHits,
  nearestLineAt,
  parseRobotLog,
  resolveTimeWindow,
  runKey,
  runLabel,
  scopeLines,
  severityCounts,
  SEVERITIES,
  splitRuns,
  stepHit,
  viewWindow,
  type Severity,
} from './robotLogParse';
import {
  addSavedSearch,
  DEFAULT_SAVED_SEARCHES,
  isDefaultList,
  isSavedSearch,
  MAX_SAVED_SEARCHES,
  normalizeSavedSearches,
  removeSavedSearch,
  SAVED_SEARCHES_KEY,
} from './savedSearches';

/** The most lines drawn at once (inside a longer list, the view follows the current match or the jump target). */
const MAX_DRAWN = 5000;
/** A jump whose nearest line is further away than this says so. */
const JUMP_NEAR_MS = 60_000;
/** The saved-search menu's last entry (not a search: no search starts with a NUL character). */
const RESTORE_SAVED = '\u0000restore';

/**
 * The nav params whose `at` was already used. Module-level, not a ref: LogsPage remounts this tab on every tab switch,
 * and coming back to it must not jump to the same time again (each navigate() call makes a new params object).
 */
let consumedNav: unknown = null;

/** Where the log comes from. USB (adb) arrives with the USB panel. */
type Source = 'tail' | 'full';
const SOURCE_LABEL: Record<Source, string> = { tail: 'Wi-Fi: last 512 KB', full: 'Wi-Fi: whole log' };
const SEVERITY_LABEL: Record<Severity, string> = { error: 'Error', warn: 'Warning', info: 'Info', debug: 'Debug' };

interface Loaded {
  text: string;
  /** What was asked for (a change of source loads again once the load in flight is done). */
  requested: Source;
  /** What was actually fetched (the whole log falls back to the tail on a robot that does not serve it). */
  source: Source;
  /** The whole log was over 32 MB, so the robot sent its last 32 MB. */
  truncated: boolean;
  at: number;
}

async function fetchRobotLog(source: Source): Promise<Omit<Loaded, 'at' | 'requested'>> {
  if (robotRequestsBlocked()) throw new Error('Competition mode is on');
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), source === 'full' ? 120_000 : 12_000);
  const url = robotHttpUrl(source === 'full' ? HTTP_ENDPOINTS.robotLogFull : HTTP_ENDPOINTS.robotLog);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (source === 'full' && res.status === 404) return await fetchRobotLog('tail');
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    const truncated = res.headers.get('X-Kinetic-Truncated') === '1';
    return { text: await res.text(), source, truncated };
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('The robot did not answer in time');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** "MM-DD HH:MM:SS" of a wall-clock time in the laptop's time zone (the form of the log's stamps). */
function formatWall(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function formatGap(ms: number): string {
  const s = Math.round(Math.abs(ms) / 1000);
  if (s < 120) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 120) return `${m} min`;
  return `${Math.round(m / 60)} h`;
}

interface Jump {
  at: number;
  /** Line number of the nearest line; null when the log has no times. */
  no: number | null;
  deltaMs: number | null;
  /** The time is before the first line of the loaded log. */
  beforeStart: boolean;
}

export function RobotLog() {
  const replaying = useRobot((s) => s.source === 'replay');
  const status = useRobot((s) => s.status);
  const logsFull = useRobot((s) => s.hello?.features?.logsFull === true);
  const navParams = useNav((s) => s.params);

  const [source, setSource] = useState<Source>('tail');
  const wanted: Source = logsFull ? source : 'tail';
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(false);
  const inflight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [onlyMatches, setOnlyMatches] = useState(true);
  const [wrap, setWrap] = useState(false);
  const [saving, setSaving] = useState(false);
  const [severities, setSeverities] = useState<ReadonlySet<Severity>>(() => new Set(DEFAULT_SEVERITIES));
  const [fromText, setFromText] = useState('');
  const [toText, setToText] = useState('');
  const [runSel, setRunSel] = useState<string | null>(null);
  const [hit, setHit] = useState(-1);
  const [jump, setJump] = useState<Jump | null>(null);
  const [pendingAt, setPendingAt] = useState<number | null>(null);
  const [scrollReq, setScrollReq] = useState(0);
  const [storedSaved, setStoredSaved] = usePersistentState<unknown>(SAVED_SEARCHES_KEY, DEFAULT_SAVED_SEARCHES);
  const saved = useMemo(() => normalizeSavedSearches(storedSaved), [storedSaved]);
  const toolbarRef = useRef<HTMLDivElement>(null);

  const load = useCallback(
    async (src: Source = wanted) => {
      if (replaying || inflight.current || robotRequestsBlocked()) return;
      inflight.current = true;
      setLoading(true);
      setError(null);
      try {
        const r = await fetchRobotLog(src);
        setLoaded({ ...r, requested: src, at: Date.now() });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        inflight.current = false;
        setLoading(false);
      }
    },
    [replaying, wanted],
  );

  useEffect(() => {
    if (!replaying && status === 'connected' && loaded == null) void load();
  }, [replaying, status]);

  // A new source loads at once once a log is shown (before that, the first load uses it). Compared with what was asked
  // for, not what came back, so a robot that answers the whole log with 404 (tail fallback) is not asked again and again;
  // a source picked during a load loads when that load is done (`loaded` changes).
  useEffect(() => {
    if (loaded && loaded.requested !== wanted && status === 'connected') void load(wanted);
  }, [wanted, loaded, status]);

  // navigate('logs', {tab: 'robot', at}): fetch a fresh copy when connected, then jump once it is in.
  useEffect(() => {
    const at = navParams.at;
    if (typeof at !== 'number' || !Number.isFinite(at) || consumedNav === navParams) return;
    consumedNav = navParams;
    setPendingAt(at);
    if (!replaying && status === 'connected') void load();
  }, [navParams]);

  const lines = useMemo(() => (loaded ? parseRobotLog(loaded.text) : []), [loaded]);
  const runs = useMemo(() => splitRuns(lines), [lines]);
  const run = useMemo(() => (runSel ? (runs.find((r) => runKey(r) === runSel) ?? null) : null), [runs, runSel]);
  const win = useMemo(() => resolveTimeWindow(lines, fromText, toText), [lines, fromText, toText]);
  const scoped = useMemo(() => scopeLines(lines, { run, from: win.from, to: win.to }), [lines, run, win.from, win.to]);
  const counts = useMemo(() => severityCounts(scoped), [scoped]);
  const visible = useMemo(() => scoped.filter((l) => severities.has(l.severity)), [scoped, severities]);
  // Deferred: searching a whole log (up to 32 MB) must not slow typing.
  const q = useDeferredValue(query).trim();
  const hits = useMemo(() => findHits(visible, q), [visible, q]);
  const shownList = useMemo(() => (q && onlyMatches ? hits.map((i) => visible[i]) : visible), [q, onlyMatches, hits, visible]);

  useEffect(() => setHit(-1), [visible, q]);

  useEffect(() => {
    // inflight: a load started by an effect earlier in this same pass (its setLoading has not rendered yet).
    if (pendingAt == null || loading || inflight.current || !loaded) return;
    setPendingAt(null);
    const near = nearestLineAt(lines, pendingAt);
    if (!near) {
      setJump({ at: pendingAt, no: null, deltaMs: null, beforeStart: false });
      return;
    }
    const line = lines[near.index];
    const firstStamped = lines.findIndex((l) => l.stamped);
    // Show the line whatever the filters were.
    setRunSel(null);
    setFromText('');
    setToText('');
    setQuery('');
    setSeverities((s) => (s.has(line.severity) ? s : new Set([...s, line.severity])));
    setJump({ at: pendingAt, no: line.no, deltaMs: near.deltaMs, beforeStart: near.index === firstStamped && near.deltaMs > JUMP_NEAR_MS });
    setScrollReq((n) => n + 1);
  }, [pendingAt, loading, loaded, lines]);

  const hitNo = hit >= 0 && hit < hits.length ? visible[hits[hit]].no : null;
  const focusNo = hitNo ?? jump?.no ?? null;
  const focusIdx = useMemo(() => (focusNo == null ? -1 : shownList.findIndex((l) => l.no === focusNo)), [shownList, focusNo]);
  const [ws, we] = viewWindow(shownList.length, focusIdx >= 0 ? focusIdx : null, MAX_DRAWN);
  const drawn = useMemo(() => shownList.slice(ws, we), [shownList, ws, we]);
  const { ref, onScroll, atBottom, jump: toEnd } = useStickToBottom(shownList);

  useLayoutEffect(() => {
    if (!scrollReq || focusNo == null) return;
    ref.current?.querySelector(`[data-no="${focusNo}"]`)?.scrollIntoView({ block: 'center' });
  }, [scrollReq]);

  const step = useCallback(
    (dir: 1 | -1) => {
      if (!q) {
        toolbarRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
        return;
      }
      if (!hits.length) return;
      setHit((h) => stepHit(hits.length, h, dir));
      setScrollReq((n) => n + 1);
    },
    [q, hits.length],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F3') return;
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step]);

  const filtersChanged =
    !!run ||
    !!fromText.trim() ||
    !!toText.trim() ||
    severities.size !== DEFAULT_SEVERITIES.length ||
    DEFAULT_SEVERITIES.some((s) => !severities.has(s));
  const resetFilters = () => {
    setRunSel(null);
    setFromText('');
    setToText('');
    setSeverities(new Set(DEFAULT_SEVERITIES));
    setQuery('');
  };
  const toggleSeverity = (s: Severity) =>
    setSeverities((cur) => {
      const next = new Set(cur);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });

  // Save saves what the source holds, and its label says which.
  const held: Source = loaded?.source ?? wanted;
  const saveLabel = held === 'full' ? (loaded?.truncated ? 'Save the last 32 MB' : 'Save the whole log') : 'Save the last 512 KB';
  const saveHint =
    held === 'full'
      ? loaded?.truncated
        ? 'The log is over 32 MB, so the robot sends its last 32 MB: save that part to a file'
        : 'Save the whole robot log to a file'
      : logsFull
        ? 'Save the last 512 KB of the robot log, the part loaded here (choose Wi-Fi: whole log as the source to save all of it)'
        : "Save the last 512 KB of the robot log, the part loaded here (this robot's Kinetic library serves only that part)";

  const save = async () => {
    const { host, port } = useRobot.getState();
    const name = `robotControllerLog-${held === 'full' ? '' : 'tail-'}${fileStamp()}.txt`;
    setSaving(true);
    try {
      if (isElectron) {
        const dest = await native.dialog.saveFile(saveLabel, name, [{ name: 'Text', extensions: ['txt', 'log'] }]);
        if (!dest) return;
        let written = dest;
        try {
          if (robotRequestsBlocked()) throw new Error('Competition mode is on');
          written = (await native.robot.downloadRobotLog(host, port, dest, held === 'full')) || dest;
        } catch (e) {
          if (loaded == null) throw e;
          await native.fs.writeText(dest, loaded.text);
        }
        notify(`Saved the robot log to ${written}.`, 'ok', {
          action: { label: 'Show in folder', onClick: () => void native.shell.showItemInFolder(written) },
        });
      } else {
        const t = loaded?.text ?? (await fetchRobotLog(held)).text;
        browserDownload(name, t);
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

  const fetchedAt = loaded?.at ?? null;
  const qSaved = isSavedSearch(saved, q);
  const sourceTitle =
    status !== 'connected'
      ? 'Where the log comes from. Connect to the robot to choose.'
      : logsFull
        ? 'Where the log comes from: its last 512 KB (quick) or the whole file (up to 32 MB)'
        : "This robot's Kinetic library serves only the last 512 KB. Update the library on the robot to load the whole log.";
  const savedFull = !qSaved && saved.length >= MAX_SAVED_SEARCHES;
  const emptyTitle = !lines.length ? 'The robot log is empty' : q && visible.length ? 'No lines match' : 'No lines match the filters';

  return (
    <div className="log-card">
      <div className="logs-toolbar" ref={toolbarRef}>
        <button className={`btn small primary ${loading ? 'busy' : ''}`} onClick={() => void load()} title="Download the robot log again">
          {!loading && <Icon name="refresh" size={14} />} Refresh
        </button>
        <select
          className="select"
          aria-label="Log source"
          title={sourceTitle}
          value={wanted}
          disabled={!logsFull}
          onChange={(e) => setSource(e.target.value as Source)}
        >
          <option value="tail">{SOURCE_LABEL.tail}</option>
          {logsFull && <option value="full">{SOURCE_LABEL.full}</option>}
        </select>
        <SearchInput
          placeholder="Search the log"
          aria-label="Search the robot log"
          title="Enter or F3: next match. Shift+Enter or Shift+F3: previous match."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          }}
        />
        <select
          className="select rl-saved"
          aria-label="Saved searches"
          title="Searches that find common robot problems; add your own with the plus button next to a search"
          value=""
          onChange={(e) => {
            const v = e.target.value;
            if (v === RESTORE_SAVED) setStoredSaved([...DEFAULT_SAVED_SEARCHES]);
            else if (v) setQuery(v);
          }}
        >
          <option value="">Saved searches</option>
          {saved.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
          {!isDefaultList(saved) && <option value={RESTORE_SAVED}>Restore the starting list</option>}
        </select>
        {q && (
          <button
            className="btn small icon ghost"
            onClick={() => setStoredSaved(qSaved ? removeSavedSearch(saved, q) : addSavedSearch(saved, q))}
            disabled={savedFull}
            aria-label={qSaved ? `Remove “${q}” from the saved searches` : `Add “${q}” to the saved searches`}
            title={
              qSaved
                ? 'Remove this search from the saved searches'
                : savedFull
                  ? `The list holds ${MAX_SAVED_SEARCHES} searches. Remove one to add this one.`
                  : 'Add this search to the saved searches'
            }
          >
            <Icon name={qSaved ? 'minus' : 'plus'} size={14} />
          </button>
        )}
        {q && (
          <div className="rl-hits" role="group" aria-label="Matches">
            <button className="btn small icon" onClick={() => step(-1)} disabled={!hits.length} aria-label="Previous match" title="Previous match (Shift+F3)">
              <Icon name="chevron" size={14} className="rl-up" />
            </button>
            <button className="btn small icon" onClick={() => step(1)} disabled={!hits.length} aria-label="Next match" title="Next match (F3)">
              <Icon name="chevron" size={14} className="rl-down" />
            </button>
            <span className="logs-count" role="status">
              {hits.length
                ? `${hit >= 0 ? `${(hit + 1).toLocaleString()} of ` : ''}${hits.length.toLocaleString()} ${hits.length === 1 ? 'match' : 'matches'}`
                : 'No matches'}
            </span>
          </div>
        )}
        <div className="spacer" />
        <button className={`btn small ${saving ? 'busy' : ''}`} onClick={save} title={saveHint}>
          {!saving && <Icon name="download" size={14} />} {saveLabel}…
        </button>
      </div>
      <div className="logs-toolbar rl-filters">
        <div className="logs-filter-group" role="group" aria-label="Show these levels">
          {SEVERITIES.map((s) => (
            <button
              key={s}
              className={`lvl-toggle ${s} ${severities.has(s) ? 'on' : ''}`}
              onClick={() => toggleSeverity(s)}
              aria-pressed={severities.has(s)}
              title={`${severities.has(s) ? 'Hide' : 'Show'} ${SEVERITY_LABEL[s].toLowerCase()} lines${s === 'debug' ? ' (debug and verbose)' : ''}`}
            >
              <span className="lvl-mark" aria-hidden>
                <Icon name="check" size={10} />
              </span>
              {SEVERITY_LABEL[s]}
              <span className="lvl-n">{counts[s].toLocaleString()}</span>
            </button>
          ))}
        </div>
        <select
          className="select small rl-runs"
          aria-label="OpMode run"
          value={run ? runKey(run) : ''}
          disabled={!runs.length}
          title={
            runs.length
              ? 'Show the lines of one OpMode run, from INIT to STOPPED'
              : 'No OpMode runs in this log. Kinetic marks each run with [opmode] lines once its library is on the robot.'
          }
          onChange={(e) => setRunSel(e.target.value || null)}
        >
          <option value="">{runs.length ? `All runs (${runs.length})` : 'No OpMode runs'}</option>
          {runs.map((r) => (
            <option key={`${runKey(r)}#${r.start}`} value={runKey(r)}>
              {runLabel(r)}
            </option>
          ))}
        </select>
        <div className="rl-window" role="group" aria-label="Time window">
          <input
            className="input small rl-time"
            aria-label="From time"
            placeholder="From"
            title="Show lines from this time: HH:MM, HH:MM:SS, or MM-DD HH:MM:SS.mmm (the robot's clock, as the log writes it)"
            value={fromText}
            aria-invalid={win.invalid.includes('from') || undefined}
            onChange={(e) => setFromText(e.target.value)}
          />
          <span className="rl-dash">to</span>
          <input
            className="input small rl-time"
            aria-label="To time"
            placeholder="To"
            title="Show lines up to this time, its whole minute or second: HH:MM, HH:MM:SS, or MM-DD HH:MM:SS.mmm"
            value={toText}
            aria-invalid={win.invalid.includes('to') || undefined}
            onChange={(e) => setToText(e.target.value)}
          />
        </div>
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
      </div>
      {error && (
        <Callout kind="err" role="alert" className="logs-error">
          Could not load the robot log: {error}. {status !== 'connected' ? 'Connect to the robot first.' : 'Is the robot app running?'}
        </Callout>
      )}
      {win.invalid.length > 0 && (
        <Callout kind="warn" role="status">
          Type the time as HH:MM, HH:MM:SS, or MM-DD HH:MM:SS.mmm, the way the log writes it.
        </Callout>
      )}
      {jump && (
        <JumpNote
          jump={jump}
          offerWhole={jump.beforeStart && logsFull && status === 'connected' && (loaded?.source ?? wanted) === 'tail'}
          onWhole={() => {
            setSource('full');
            setPendingAt(jump.at);
            setJump(null);
          }}
          onClose={() => setJump(null)}
        />
      )}
      <div className={`robot-log ${wrap ? 'wrap' : ''}`} ref={ref} onScroll={onScroll} role="log" aria-label="Robot controller log" tabIndex={0}>
        {loaded == null && !loading && !error && (
          <EmptyState
            icon="cpu"
            title={status === 'connected' ? 'The robot log is not loaded yet' : 'Connect to the robot first'}
            actions={
              status === 'connected' ? (
                <button className="btn primary small" onClick={() => void load()}>
                  <Icon name="refresh" size={14} /> Load the robot log
                </button>
              ) : undefined
            }
          >
            {status === 'connected'
              ? 'This is robotControllerLog.txt on the Control Hub: crashes, hardware warnings, and Android messages.'
              : 'Join the robot Wi-Fi. Once Kinetic is connected, the log of the Control Hub loads here.'}
          </EmptyState>
        )}
        {loaded == null && loading && (
          <div className="rec-loading" role="status">
            <span className="spinner" aria-hidden /> Loading the robot log…
          </div>
        )}
        {loaded != null && shownList.length === 0 && (
          <EmptyState
            icon={lines.length ? 'filter' : 'cpu'}
            title={emptyTitle}
            actions={
              lines.length > 0 && (filtersChanged || !!q) ? (
                <button className="btn small" onClick={resetFilters}>
                  Show all lines
                </button>
              ) : undefined
            }
          >
            {!lines.length
              ? 'The Control Hub has not written anything yet.'
              : q && visible.length
                ? `No line contains “${q}”.`
                : `${lines.length.toLocaleString()} lines are hidden by the level, run, or time filter.`}
          </EmptyState>
        )}
        {drawn.map((l) => (
          <div key={l.no} data-no={l.no} className={`rl-line ${l.lvl}${l.no === hitNo ? ' hit' : ''}${l.no === jump?.no ? ' target' : ''}`}>
            <span className="rl-no">{l.no}</span>
            {highlight(l.text, q)}
          </div>
        ))}
        {!atBottom && drawn.length > 0 && (
          <div className="log-jump">
            <button className="btn small primary pop-in" onClick={toEnd} title="Jump to the end of the log">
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
            {`${lines.length.toLocaleString()} lines (${loaded?.source === 'full' ? (loaded.truncated ? 'the last 32 MB' : 'the whole log') : 'the last 512 KB'}) · loaded at ${new Date(fetchedAt).toLocaleTimeString()}`}
            {shownList.length !== lines.length ? ` · ${shownList.length.toLocaleString()} shown` : ''}
          </span>
          {shownList.length > MAX_DRAWN && (
            <span className="hint">
              Lines {(ws + 1).toLocaleString()} to {we.toLocaleString()} of these are drawn. Search, pick a run, or set a time window to see the others.
            </span>
          )}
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

function JumpNote({ jump, offerWhole, onWhole, onClose }: { jump: Jump; offerWhole: boolean; onWhole(): void; onClose(): void }) {
  const when = formatWall(jump.at);
  const far = jump.deltaMs == null || Math.abs(jump.deltaMs) > JUMP_NEAR_MS;
  let text: string;
  if (jump.no == null || jump.deltaMs == null) text = `This log has no times, so Kinetic cannot find ${when} in it.`;
  else if (!far) text = `Showing the line nearest ${when}, the time of the recording.`;
  else if (jump.beforeStart) text = `${when} is before the start of the loaded log, which starts ${formatGap(jump.deltaMs)} later.`;
  else {
    text =
      `No line is within a minute of ${when}; the nearest is ${formatGap(jump.deltaMs)} ${jump.deltaMs > 0 ? 'later' : 'earlier'}. ` +
      "The log may not cover that time, or the robot's clock was off.";
  }
  return (
    <Callout kind={far ? 'warn' : 'info'} role="status" className="rl-jump-note">
      <span>{text}</span>
      <span className="rl-jump-actions">
        {offerWhole && (
          <button className="btn small" onClick={onWhole}>
            Load the whole log
          </button>
        )}
        <button className="btn small ghost" onClick={onClose}>
          Dismiss
        </button>
      </span>
    </Callout>
  );
}
