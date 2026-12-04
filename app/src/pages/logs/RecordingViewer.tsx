// Shows what is inside a recording: summary, topics (pick numeric ones to plot), the Events list under the plot (a click
// zooms the plot to the event), CSV export, and Replay.
import { useId, useMemo, useState } from 'react';
import {
  DIAG_EVENT_LABELS,
  eventZoomRange,
  extractSeries,
  recordingEvents,
  seriesToCsv,
  summarize,
  type DiagEventKind,
  type ParsedRecording,
  type RecordingEvent,
} from './recording';
import { RecordingPlot } from './RecordingPlot';
import { preferredSeries } from './preferredSeries';
import { formatDuration } from '../../lib/format';
import { saveTextFile } from '../../lib/files';
import { baseName } from '../../lib/paths';
import { notify, notifyError } from '../../components/toast';
import { Icon, type IconName } from '../../components/icons';
import { MARK_KIND_LABELS, isMarkKind, type MarkKind } from '../../robot/events';
import { SearchInput } from '../../components/pageKit';
import { navigate } from '../../lib/nav';
import { robotWallAt } from './robotLogParse';
import { setTab } from './logsUi';

function openRobotLogAt(at: number) {
  setTab('robot'); // the page may already have params.tab = 'robot' from an earlier jump, so set the tab here too
  navigate('logs', { tab: 'robot', at });
}

/**
 * "Show in robot log": opens the Robot log tab at the robot's wall-clock time of local time `lt` of the recording. Shown
 * only when the recording's hello has robot.wallMs (a robot library with the log endpoints). The viewer header uses it
 * for the time the recording started; the Events list has its own icon button per event (EventList).
 */
export function ShowInRobotLog({ rec, lt, title }: { rec: ParsedRecording; lt: number; title?: string }) {
  const at = useMemo(() => robotWallAt(rec.entries, lt), [rec, lt]);
  if (at == null) return null;
  return (
    <button
      className="btn"
      onClick={() => openRobotLogAt(at)}
      title={title ?? 'Open the robot log at this time'}
    >
      <Icon name="cpu" size={14} /> Show in robot log
    </button>
  );
}

export function RecordingViewer({ rec, onClose, onReplay }: { rec: ParsedRecording; onClose(): void; onReplay(): void }) {
  const summary = useMemo(() => summarize(rec), [rec]);
  const numericTopics = useMemo(() => summary.topics.filter((t) => t.numeric > 0), [summary]);
  const [selected, setSelected] = useState<string[]>(() => {
    const pick = preferredSeries(numericTopics);
    if (!pick.length) {
      const first = numericTopics.find((t) => !t.name.startsWith('HW/'));
      if (first) pick.push(first.name);
    }
    return pick.slice(0, 3);
  });
  const [query, setQuery] = useState('');
  const [onlyNumeric, setOnlyNumeric] = useState(true);
  const data = useMemo(() => extractSeries(rec, selected), [rec, selected]);
  const events = useMemo(() => recordingEvents(rec), [rec]);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  // A laptop-side series is listed and plotted by its plain name ("Laptop link (ms)"), not its reserved key.
  const labelOf = useMemo(() => new Map(summary.topics.map((t) => [t.name, t.label ?? t.name])), [summary]);
  const plotLabels = useMemo(() => selected.map((n) => labelOf.get(n) ?? n), [selected, labelOf]);

  const q = query.toLowerCase();
  const shown = summary.topics.filter(
    (t) => (!onlyNumeric || t.numeric > 0) && (!q || t.name.toLowerCase().includes(q) || !!t.label?.toLowerCase().includes(q)),
  );

  const toggle = (name: string) =>
    setSelected((s) => (s.includes(name) ? s.filter((n) => n !== name) : [...s, name]));

  const exportCsv = async () => {
    if (!selected.length) {
      notify('Pick at least one topic to export.', 'warn');
      return;
    }
    try {
      const csv = seriesToCsv(selected, data);
      const base = baseName(rec.name.replace(/\.jsonl$/i, ''));
      const path = await saveTextFile(`${base}.csv`, csv, [{ name: 'CSV', extensions: ['csv'] }], 'text/csv');
      if (path) notify(`Exported ${data.times.length.toLocaleString()} rows${path !== 'download' ? ` to ${path}` : ''}.`, 'ok');
    } catch (e) {
      notifyError('Could not export the CSV', e);
    }
  };

  return (
    <div className="panel rec-viewer slide-up">
      <div className="rec-viewer-head">
        <button className="btn ghost small" onClick={onClose} title="Back to the list of recordings">
          <Icon name="arrowLeft" size={14} /> All recordings
        </button>
        <h2 className="truncate" title={rec.name}>
          {baseName(rec.name)}
        </h2>
        <div className="spacer" />
        {rec.entries.length > 0 && (
          <ShowInRobotLog rec={rec} lt={rec.entries[0].lt} title="Open the robot log at the time this recording started" />
        )}
        <button
          className="btn"
          onClick={exportCsv}
          disabled={!selected.length}
          title={selected.length ? 'Time plus the selected topics, one row per sample' : 'Pick at least one topic on the left first'}
        >
          <Icon name="download" /> Export CSV
        </button>
        <button className="btn primary rec-replay-btn" onClick={onReplay} title="Play this recording back through every page and widget">
          <Icon name="play" size={14} /> Replay
        </button>
      </div>
      <div className="rec-summary">
        <span className="chip" title="Length of the recording">
          <Icon name="clock" size={13} /> {formatDuration(summary.durationMs, true)}
        </span>
        <span className="chip">{summary.messages.toLocaleString()} messages</span>
        <span className="chip">{summary.topics.length} topics</span>
        <span className="chip">{summary.logs.toLocaleString()} log lines</span>
        {summary.robotName && (
          <span className="chip">
            {summary.robotName}
            {summary.sim ? ' (simulator)' : ''}
          </span>
        )}
        {summary.build && <span className="chip">{summary.build}</span>}
        {summary.opModes.length > 0 && (
          <span className="chip truncate" title={summary.opModes.join(', ')}>
            OpModes: {summary.opModes.join(', ')}
          </span>
        )}
        {rec.badLines > 0 && <span className="badge warn">{rec.badLines} unreadable lines skipped</span>}
      </div>
      <div className="rec-body">
        <div className="rec-topics">
          <SearchInput placeholder="Search topics" aria-label="Search topics" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <label className="checkbox hint" title="Hide topics that cannot be plotted (text, booleans, objects)">
              <input type="checkbox" checked={onlyNumeric} onChange={(e) => setOnlyNumeric(e.target.checked)} />
              Numeric only
            </label>
            {selected.length > 0 && (
              <button className="btn ghost small" onClick={() => setSelected([])} title="Remove every topic from the plot">
                Clear ({selected.length})
              </button>
            )}
          </div>
          <div className="rec-topic-list scroll">
            {shown.length === 0 && (
              <div className="hint" style={{ padding: 10 }}>
                {query ? `No topic contains “${query}”.` : onlyNumeric ? 'This recording has no numeric topics. Turn off Numeric only to see the others.' : 'This recording has no topics.'}
              </div>
            )}
            {shown.map((t) => {
              const idx = selected.indexOf(t.name);
              const plottable = t.numeric > 0;
              return (
                <label
                  key={t.name}
                  className={`rec-topic ${idx >= 0 ? 'on' : ''} ${plottable ? '' : 'disabled'}`}
                  title={plottable ? (t.label ?? t.name) : `${t.label ?? t.name}: not numeric, cannot be plotted`}
                >
                  <input type="checkbox" checked={idx >= 0} disabled={!plottable} onChange={() => toggle(t.name)} />
                  <span
                    aria-hidden
                    className="rec-swatch"
                    style={{ background: idx >= 0 ? `var(--series-${(idx % 8) + 1}, currentColor)` : 'transparent' }}
                  />
                  <span className="truncate rec-topic-name">{t.label ?? t.name}</span>
                  <span className="rec-topic-meta mono">
                    {t.type}
                    {t.units ? ` · ${t.units}` : ''} · {t.samples.toLocaleString()}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
        <div className="rec-plot-col">
          <div className="rec-plot-wrap">
            <RecordingPlot times={data.times} columns={data.columns} names={selected} labels={plotLabels} zoomTo={zoom} />
          </div>
          {events.length > 0 && (
            <EventList rec={rec} events={events} plotted={selected.length > 0} onZoom={(range) => setZoom(range)} />
          )}
        </div>
      </div>
      <div className="hint">
        Drag across the chart to zoom in; double-click to zoom out. {events.length > 0 ? 'Click an event to zoom to it. ' : ''}
        Replay plays the recording through the dashboard, graphs, telemetry, and every other page as if the robot were live.
      </div>
    </div>
  );
}

/**
 * The icon of each mark kind and diagnostics event kind.  Keyed by the kinds' own types (robot/events.ts MARK_KINDS,
 * recording.ts DIAG_EVENT_KINDS), so a new kind does not compile until it has an icon here.
 */
const MARK_KIND_ICONS: Record<MarkKind, IconName> = {
  practice: 'clock',
  cue: 'clock',
  shot: 'record',
  note: 'pencil',
  gain: 'chart',
  test: 'play',
  robot: 'robot',
  diag: 'alert',
};
const DIAG_EVENT_ICONS: Record<DiagEventKind, IconName> = { hubWarning: 'alert', testerFault: 'alert', lowInput: 'battery' };

/** The icon of an event: its kind, and for a `diag` mark, link or fault. Always shown with its text. */
function eventIcon(e: RecordingEvent): IconName {
  if (e.kind === 'diag' && (e.mark?.data?.event === 'linkLost' || e.mark?.data?.event === 'linkBack')) return 'wifi';
  return (isMarkKind(e.kind) ? MARK_KIND_ICONS[e.kind] : DIAG_EVENT_ICONS[e.kind]) ?? 'info';
}

/** Plain words for an event's kind (the mark kinds' MARK_KIND_LABELS, or the diagnostics event labels). */
function eventKindLabel(e: RecordingEvent): string {
  return isMarkKind(e.kind) ? MARK_KIND_LABELS[e.kind] : DIAG_EVENT_LABELS[e.kind];
}

/** "12.3 s" from the start of the recording (the plot's time axis). */
function eventTime(t: number): string {
  return `${t.toFixed(1)} s`;
}

/**
 * The Events list under the plot (DIAGNOSTICS plan T7b, P7): time, icon plus text, one row per event in time order. A
 * click (or Enter or Space) zooms the plot to EVENT_ZOOM_HALF_S seconds either side of the event; double-click on the
 * plot still shows it all. When the recording has the robot's wall clock, each row also opens the robot log there.
 */
function EventList({
  rec,
  events,
  plotted,
  onZoom,
}: {
  rec: ParsedRecording;
  events: RecordingEvent[];
  plotted: boolean;
  onZoom(range: [number, number]): void;
}) {
  const headId = useId();
  const [active, setActive] = useState<number | null>(null);
  const [said, setSaid] = useState('');
  const endS = rec.durationMs / 1000;
  // Only whether the robot's wall clock was recorded; the time itself is worked out on a click.
  const hasWall = useMemo(() => rec.entries.length > 0 && robotWallAt(rec.entries, rec.entries[0].lt) != null, [rec]);
  const zoomTo = (e: RecordingEvent, i: number) => {
    const range = eventZoomRange(e.t, endS);
    setActive(i);
    onZoom(range);
    setSaid(plotted ? `Plot zoomed to ${range[0].toFixed(1)} to ${range[1].toFixed(1)} seconds, around ${e.label}.` : 'Pick a topic to plot to see this event.');
  };
  return (
    <section className="rec-events" aria-labelledby={headId}>
      <div className="rec-events-head">
        <h3 id={headId}>Events</h3>
        <span className="hint">
          {events.length.toLocaleString()} {events.length === 1 ? 'event' : 'events'} · {plotted ? 'Click one to zoom the plot to it.' : 'Pick a topic to plot, then click an event to zoom to it.'}
        </span>
      </div>
      <ol className="rec-event-list scroll">
        {events.map((e, i) => {
          const kind = eventKindLabel(e);
          // the kind for screen readers, unless the label already starts with it ("Hub warning: ...")
          const sayKind = !e.label.toLowerCase().startsWith(kind.toLowerCase());
          return (
            <li key={`${e.lt}-${i}`} className={`rec-event ${active === i ? 'on' : ''}`}>
              <button
                type="button"
                className="rec-event-btn"
                aria-current={active === i ? 'true' : undefined}
                title={`${kind} at ${eventTime(e.t)}: zoom the plot to it`}
                onClick={() => zoomTo(e, i)}
              >
                <span className="rec-event-time mono">{eventTime(e.t)}</span>
                <Icon name={eventIcon(e)} size={14} className="rec-event-icon" />
                <span className="rec-event-text">
                  {sayKind && <span className="sr-only">{kind}: </span>}
                  <span className="rec-event-label">{e.label}</span>
                  {e.detail && <span className="rec-event-detail">{e.detail}</span>}
                </span>
              </button>
              {hasWall && (
                <button
                  type="button"
                  className="btn ghost icon small rec-event-log"
                  aria-label={`Show in robot log: ${e.label}`}
                  title="Open the robot log at this time"
                  onClick={() => {
                    const at = robotWallAt(rec.entries, e.lt);
                    if (at != null) openRobotLogAt(at);
                  }}
                >
                  <Icon name="cpu" size={14} />
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <span className="sr-only" role="status" aria-live="polite">
        {said}
      </span>
    </section>
  );
}
