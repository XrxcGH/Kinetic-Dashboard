// Shows what is inside a recording: summary, topics (pick numeric ones to plot), the marks and events drawn on the plot
// (with the match phase bands of a practice match), the Events list under the plot with its legend (a click zooms the
// plot to the event; the legend shows or hides each kind), CSV and marks.csv export, and Replay.
// Camera video: when the recording has a video sidecar, the frame nearest the
// plot's cursor (or the Time slider) with a ±500 ms sync-offset slider per camera, and "Add to frame library"; a plain
// line when it has none.  The sidecar readers are the Camera widget's (widgets/special/recordedVideo.ts).
import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react';
import {
  DIAG_EVENT_KINDS,
  DIAG_EVENT_LABELS,
  eventZoomRange,
  extractSeries,
  marksToCsv,
  recordingEvents,
  seriesToCsv,
  summarize,
  type DiagEventKind,
  type ParsedRecording,
  type RecordingEvent,
  type RecordingEventKind,
} from './recording';
import { RecordingPlot } from './RecordingPlot';
import { holdRules } from './holdLine';
import { WpilogExport } from './WpilogExport';
import { preferredSeries } from './preferredSeries';
import { formatDuration } from '../../lib/format';
import { saveTextFile } from '../../lib/files';
import { baseName } from '../../lib/paths';
import { notify, notifyError } from '../../components/toast';
import { Icon, type IconName } from '../../components/icons';
import { MARK_KINDS, MARK_KIND_LABELS, isMarkKind, type MarkKind } from '../../robot/events';
import {
  MARK_KIND_COLORS, MARK_KIND_PRIORITY, PHASE_BAND_COLOR, marksToPlotBands, startsPhaseBand, type MarkPlotData,
  type PlotMark,
} from '../../robot/markPlot';
import { SearchInput } from '../../components/pageKit';
import { navigate } from '../../lib/nav';
import { robotWallAt } from './robotLogParse';
import { setTab } from './logsUi';
import { ModelCheck } from './ModelCheck';
import { StepAnalysis } from './StepAnalysis';
import { FusionReplay } from './FusionReplay';
import { StatisticsView } from './StatisticsView';
import { isElectron } from '../../lib/ipc';
import { plural } from '../../lib/text';
import { Seg } from '../../components/pickers';
import { readSidecarFrame, useRecordingVideo, useSidecarFrame } from '../../widgets/special/recordedVideo';
import {
  FRAME_GAP_NOTE_MS,
  SYNC_OFFSET_LIMIT_MS,
  SYNC_OFFSET_STEP_MS,
  clampOffset,
  frameLibrary,
  offsetText,
  recordingDisplayName,
  sidecarWallMs,
  telemetryAt,
} from '../vision/frameLibraryModel';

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
  const hold = useMemo(() => holdRules(rec, selected), [rec, selected]);
  const events = useMemo(() => recordingEvents(rec), [rec]);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  // The legend's hidden kinds (and PHASES_KEY for the match phase bands), and the event picked in the list.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [active, setActive] = useState<RecordingEvent | null>(null);
  const bands = useMemo(() => marksToPlotBands(rec.marks, (m) => m.t, rec.durationMs / 1000), [rec]);
  const shownEvents = useMemo(() => events.filter((e) => !hidden.has(e.kind)), [events, hidden]);
  const plotMarks = useMemo<MarkPlotData>(() => {
    const showBands = !hidden.has(PHASES_KEY) && bands.length > 0;
    const marks: PlotMark[] = shownEvents.map((e) => ({
      t: e.t,
      // a mark that starts a phase is a bare tick while its band (which has the text) is drawn
      ...(showBands && e.mark && startsPhaseBand(e.mark) ? {} : { label: e.label }),
      color: eventColor(e.kind),
      priority: eventPriority(e.kind),
      active: e === active,
    }));
    return { marks, bands: showBands ? bands : [] };
  }, [shownEvents, bands, hidden, active]);
  const toggleKind = (key: string) =>
    setHidden((h) => {
      const next = new Set(h);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  // A laptop-side series is listed and plotted by its plain name ("Laptop link (ms)"), not its reserved key.
  const labelOf = useMemo(() => new Map(summary.topics.map((t) => [t.name, t.label ?? t.name])), [summary]);
  const plotWrapRef = useRef<HTMLDivElement>(null);
  const plotLabels = useMemo(() => selected.map((n) => labelOf.get(n) ?? n), [selected, labelOf]);

  const q = query.toLowerCase();
  const shown = summary.topics.filter(
    (t) => (!onlyNumeric || t.numeric > 0) && (!q || t.name.toLowerCase().includes(q) || !!t.label?.toLowerCase().includes(q)),
  );

  const toggle = (name: string) =>
    setSelected((s) => (s.includes(name) ? s.filter((n) => n !== name) : [...s, name]));

  const exportMarks = async () => {
    try {
      const base = baseName(rec.name.replace(/\.jsonl$/i, ''));
      const path = await saveTextFile(`${base}-marks.csv`, marksToCsv(rec.marks), [{ name: 'CSV', extensions: ['csv'] }], 'text/csv');
      if (path) notify(`Exported ${rec.marks.length.toLocaleString()} ${rec.marks.length === 1 ? 'mark' : 'marks'}${path !== 'download' ? ` to ${path}` : ''}.`, 'ok');
    } catch (e) {
      notifyError('Could not export the marks', e);
    }
  };

  const exportCsv = async () => {
    if (!selected.length) {
      notify('Pick at least one topic to export.', 'warn');
      return;
    }
    try {
      const csv = seriesToCsv(selected, data);
      const base = baseName(rec.name.replace(/\.jsonl$/i, ''));
      const path = await saveTextFile(`${base}.csv`, csv, [{ name: 'CSV', extensions: ['csv'] }], 'text/csv');
      if (path) notify(`Exported ${data.times.length.toLocaleString()} ${data.times.length === 1 ? 'row' : 'rows'}${path !== 'download' ? ` to ${path}` : ''}.`, 'ok');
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
        <WpilogExport rec={rec} />
        <button className="btn primary rec-replay-btn" onClick={onReplay} title="Play this recording back through every page and card">
          <Icon name="play" size={14} /> Replay
        </button>
      </div>
      <div className="rec-summary">
        <span className="chip" title="Length of the recording">
          <Icon name="clock" size={13} /> {formatDuration(summary.durationMs, true)}
        </span>
        <span className="chip">{summary.messages.toLocaleString()} {summary.messages === 1 ? 'message' : 'messages'}</span>
        <span className="chip">{plural(summary.topics.length, 'topic')}</span>
        <span className="chip">{summary.logs.toLocaleString()} log {summary.logs === 1 ? 'line' : 'lines'}</span>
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
        {rec.badLines > 0 && <span className="badge warn">{plural(rec.badLines, 'unreadable line')} skipped</span>}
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
          <div className="rec-plot-wrap" ref={plotWrapRef}>
            <RecordingPlot times={data.times} columns={data.columns} names={selected} labels={plotLabels} zoomTo={zoom} marks={plotMarks} hold={hold} />
          </div>
          {events.length > 0 && (
            <EventList
              rec={rec}
              events={events}
              shown={shownEvents}
              hasBands={bands.length > 0}
              hidden={hidden}
              onToggle={toggleKind}
              active={active}
              onActive={setActive}
              plotted={selected.length > 0}
              onZoom={(range) => setZoom(range)}
              onExportMarks={rec.marks.length > 0 ? exportMarks : undefined}
            />
          )}
        </div>
      </div>
      <RecordingVideoView rec={rec} plotHost={plotWrapRef} />
      <ModelCheck rec={rec} />
      <StepAnalysis rec={rec} />
      <FusionReplay rec={rec} />
      <StatisticsView rec={rec} />
      <div className="hint">
        Drag across the chart to zoom in; double-click to zoom out. {events.length > 0 ? 'Click an event to zoom to it. ' : ''}
        Replay plays the recording through the dashboard, graphs, telemetry, and every other page as if the robot were live.
      </div>
    </div>
  );
}

/** The legend key of the match phase bands (not an event kind). */
const PHASES_KEY = 'phases';

/** The plot color of each diagnostics event kind (the mark kinds use MARK_KIND_COLORS); 3:1 on the plot in both themes. */
const DIAG_EVENT_COLORS: Record<DiagEventKind, string> = {
  hubWarning: 'var(--warn)',
  lowInput: 'var(--stop)',
  testerFault: 'var(--stop)',
};

/** The plot color of an event kind. */
function eventColor(kind: RecordingEventKind): string {
  return isMarkKind(kind) ? MARK_KIND_COLORS[kind] : DIAG_EVENT_COLORS[kind];
}

/** Which event labels win room on the plot: faults and warnings first (as `diag` marks), then the mark kinds' order. */
function eventPriority(kind: RecordingEventKind): number {
  return isMarkKind(kind) ? MARK_KIND_PRIORITY[kind] : MARK_KIND_PRIORITY.diag;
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

/** The icon of an event kind (the legend). Always shown with text. */
function kindIcon(kind: RecordingEventKind): IconName {
  return (isMarkKind(kind) ? MARK_KIND_ICONS[kind] : DIAG_EVENT_ICONS[kind]) ?? 'info';
}

/** The icon of an event: its kind, and for a `diag` mark, link or fault. Always shown with its text. */
function eventIcon(e: RecordingEvent): IconName {
  if (e.kind === 'diag' && (e.mark?.data?.event === 'linkLost' || e.mark?.data?.event === 'linkBack')) return 'wifi';
  return kindIcon(e.kind);
}

/** Plain words for an event kind. */
function kindLabel(kind: RecordingEventKind): string {
  return isMarkKind(kind) ? MARK_KIND_LABELS[kind] : DIAG_EVENT_LABELS[kind];
}

/** Plain words for an event's kind (the mark kinds' MARK_KIND_LABELS, or the diagnostics event labels). */
function eventKindLabel(e: RecordingEvent): string {
  return kindLabel(e.kind);
}

/** Every event kind in legend order: the mark kinds, then the diagnostics events. */
const LEGEND_ORDER: readonly RecordingEventKind[] = [...MARK_KINDS, ...DIAG_EVENT_KINDS];

/**
 * The legend of what the plot draws: one toggle button per event kind in this recording (icon, a
 * swatch of its tick, its name, and how many), plus "Match phases" for the phase bands. Pressed = shown on the plot and
 * in the list. Keyboard: Tab to each button, Enter or Space to toggle.
 */
function MarkLegend({
  events,
  hasBands,
  hidden,
  onToggle,
}: {
  events: readonly RecordingEvent[];
  hasBands: boolean;
  hidden: ReadonlySet<string>;
  onToggle(key: string): void;
}) {
  const counts = useMemo(() => {
    const c = new Map<RecordingEventKind, number>();
    for (const e of events) c.set(e.kind, (c.get(e.kind) ?? 0) + 1);
    return c;
  }, [events]);
  const kinds = LEGEND_ORDER.filter((k) => counts.has(k));
  if (kinds.length + (hasBands ? 1 : 0) < 1) return null;
  return (
    <div className="rec-legend" role="group" aria-label="Show or hide on the plot and in the list">
      {hasBands && (
        <button
          type="button"
          className="rec-legend-item"
          aria-pressed={!hidden.has(PHASES_KEY)}
          title={hidden.has(PHASES_KEY) ? 'Show the match phase bands on the plot' : 'Hide the match phase bands on the plot'}
          onClick={() => onToggle(PHASES_KEY)}
        >
          <span aria-hidden className="rec-legend-band" style={{ color: PHASE_BAND_COLOR }} />
          <Icon name="clock" size={13} className="rec-legend-icon" />
          <span>Match phases</span>
        </button>
      )}
      {kinds.map((k) => {
        const label = kindLabel(k);
        // A mark kind's label starts lower case in the text (gain change), but "Device Tester fault" keeps its product name
        const inText = label.charAt(0).toLowerCase() + label.slice(1);
        const n = counts.get(k) ?? 0;
        const off = hidden.has(k);
        return (
          <button
            key={k}
            type="button"
            className="rec-legend-item"
            aria-pressed={!off}
            title={off ? `Show ${inText} events` : `Hide ${inText} events`}
            onClick={() => onToggle(k)}
          >
            <span aria-hidden className="rec-legend-tick" style={{ color: eventColor(k) }} />
            <Icon name={kindIcon(k)} size={13} className="rec-legend-icon" />
            <span>{label}</span>
            <span className="rec-legend-count mono">{n.toLocaleString()}</span>
          </button>
        );
      })}
    </div>
  );
}

/** "12.3 s" from the start of the recording (the plot's time axis). */
function eventTime(t: number): string {
  return `${t.toFixed(1)} s`;
}

/**
 * The Events list under the plot: time, icon plus text, one row per event in time order. A
 * click (or Enter or Space) zooms the plot to EVENT_ZOOM_HALF_S seconds either side of the event; double-click on the
 * plot still shows it all. When the recording has the robot's wall clock, each row also opens the robot log there.
 */
function EventList({
  rec,
  events,
  shown,
  hasBands,
  hidden,
  onToggle,
  active,
  onActive,
  plotted,
  onZoom,
  onExportMarks,
}: {
  rec: ParsedRecording;
  events: RecordingEvent[];
  /** The events the legend leaves shown, in time order. */
  shown: RecordingEvent[];
  hasBands: boolean;
  hidden: ReadonlySet<string>;
  onToggle(key: string): void;
  active: RecordingEvent | null;
  onActive(e: RecordingEvent): void;
  plotted: boolean;
  onZoom(range: [number, number]): void;
  /** Saves the marks as marks.csv (only when the recording has marks). */
  onExportMarks?(): void;
}) {
  const headId = useId();
  const [said, setSaid] = useState('');
  const endS = rec.durationMs / 1000;
  // Only whether the robot's wall clock was recorded; the time itself is worked out on a click.
  const hasWall = useMemo(() => rec.entries.length > 0 && robotWallAt(rec.entries, rec.entries[0].lt) != null, [rec]);
  const zoomTo = (e: RecordingEvent) => {
    const range = eventZoomRange(e.t, endS);
    onActive(e);
    onZoom(range);
    setSaid(plotted ? `Plot zoomed to ${range[0].toFixed(1)} to ${range[1].toFixed(1)} seconds, around ${e.label}.` : 'Pick a topic to plot to see this event.');
  };
  return (
    <section className="rec-events" aria-labelledby={headId}>
      <div className="rec-events-head">
        <h3 id={headId}>Events</h3>
        <span className="hint">
          {shown.length < events.length ? `${shown.length.toLocaleString()} of ` : ''}
          {events.length.toLocaleString()} {events.length === 1 ? 'event' : 'events'} · {plotted ? 'Click one to zoom the plot to it.' : 'Pick a topic to plot, then click an event to zoom to it.'}
        </span>
        {onExportMarks && (
          <button
            type="button"
            className="btn ghost small rec-events-export"
            onClick={onExportMarks}
            title="Save the recording's marks as a CSV file: time, kind, label, and data"
          >
            <Icon name="download" size={14} /> Export marks
          </button>
        )}
      </div>
      <MarkLegend events={events} hasBands={hasBands} hidden={hidden} onToggle={onToggle} />
      {shown.length === 0 ? (
        <div className="hint rec-events-none">Every kind is hidden. Turn one on above to list its events.</div>
      ) : (
        <ol className="rec-event-list scroll">
          {shown.map((e, i) => {
            const kind = eventKindLabel(e);
            // the kind for screen readers, unless the label already starts with it ("Hub warning: ...")
            const sayKind = !e.label.toLowerCase().startsWith(kind.toLowerCase());
            return (
              <li key={`${e.lt}-${e.kind}-${i}`} className={`rec-event ${active === e ? 'on' : ''}`}>
                <button
                  type="button"
                  className="rec-event-btn"
                  aria-current={active === e ? 'true' : undefined}
                  title={`${kind} at ${eventTime(e.t)}: zoom the plot to it`}
                  onClick={() => zoomTo(e)}
                >
                  <span className="rec-event-time mono">{eventTime(e.t)}</span>
                  <span className="rec-event-icon" style={{ color: eventColor(e.kind) }}>
                    <Icon name={eventIcon(e)} size={14} />
                  </span>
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
      )}
      <span className="sr-only" role="status" aria-live="polite">
        {said}
      </span>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ camera video

/**
 * Follows the plot's cursor: uPlot's live legend writes the time under the cursor into its first row (Time (s)), so a
 * change there is the cursor moving.  Calls `onTime` with that time in seconds (at most once a frame); off the plot the
 * legend shows a dash and nothing is called, so the last time stays.
 */
function usePlotCursor(host: RefObject<HTMLDivElement | null>, on: boolean, onTime: (t: number) => void) {
  const cb = useRef(onTime);
  cb.current = onTime;
  useEffect(() => {
    const el = host.current;
    if (!on || !el || typeof MutationObserver === 'undefined') return;
    let raf = 0;
    const read = () => {
      raf = 0;
      const text = el.querySelector('.u-legend .u-series:first-child .u-value')?.textContent ?? '';
      const t = text.trim() ? Number(text) : NaN;
      if (Number.isFinite(t)) cb.current(t);
    };
    const mo = new MutationObserver(() => {
      if (!raf) raf = requestAnimationFrame(read);
    });
    mo.observe(el, { subtree: true, childList: true, characterData: true });
    return () => {
      mo.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [host, on]);
}

/** "12.30 s" from the start of the recording. */
const secondsText = (t: number) => `${t.toFixed(2)} s`;

/**
 * The recording's camera video: the frame nearest the plot's cursor or the Time slider, the camera
 * (when several were recorded), a sync-offset slider per camera (±500 ms; a positive offset shows a later frame, for
 * video that arrived behind the telemetry), and "Add to frame library".  A recording without video gets one line.
 */
function RecordingVideoView({ rec, plotHost }: { rec: ParsedRecording; plotHost: RefObject<HTMLDivElement | null> }) {
  const uid = useId();
  const video = useRecordingVideo(rec.wpilog ? null : rec.name);
  const cams = video.state === 'ready' ? video.cameras : [];
  const [pick, setPick] = useState<string | null>(null);
  const info = cams.find((c) => c.camera === pick) ?? cams[0] ?? null;
  const camera = info?.camera ?? null;
  const [offsets, setOffsets] = useState<Record<string, number>>({});
  const offset = camera ? (offsets[camera] ?? 0) : 0;
  const durS = Math.max(0, rec.durationMs / 1000);
  const t0 = rec.entries[0]?.lt ?? 0;
  const [t, setT] = useState(0);
  const ready = video.state === 'ready';
  usePlotCursor(plotHost, ready, (x) => setT(Math.min(durS, Math.max(0, x))));
  const view = useSidecarFrame(ready ? video.file : null, camera, info?.frames ?? 0, ready ? t0 + t * 1000 : null, offset);
  const [adding, setAdding] = useState(false);

  const head = (hint: string) => (
    <div className="rec-vid-head">
      <h3 id={`${uid}-h`}>Camera video</h3>
      <span className="hint">{hint}</span>
    </div>
  );
  if (video.state === 'loading') {
    return (
      <section className="rec-vid" aria-labelledby={`${uid}-h`} data-rec-video="loading">
        {head('Looking for camera video saved with this recording.')}
      </section>
    );
  }
  if (video.state === 'none' || !info || !camera) {
    return (
      <section className="rec-vid" aria-labelledby={`${uid}-h`} data-rec-video="none">
        {head(
          video.state === 'none' && video.empty?.length
            ? `Camera video was on, but no frame of ${new Intl.ListFormat('en-US', { type: 'conjunction' }).format(video.empty)} was saved. The camera server may not allow the app to read its picture.`
            : rec.wpilog
              ? 'A WPILOG file has no camera video. Camera video is saved with Kinetic recordings.'
              : isElectron
                ? 'This recording has no camera video. Turn on Record camera video in the recorder to save it with your next recording.'
                : 'This recording has no camera video. Camera video is saved with recordings in the Kinetic desktop app.',
        )}
      </section>
    );
  }

  const frameT = view.frame ? (view.frame.entry.lt - t0) / 1000 : null;
  const gap = view.frame && Math.abs(view.frame.gapMs) > FRAME_GAP_NOTE_MS ? view.frame.gapMs : null;
  const setOffset = (ms: number) => setOffsets((o) => ({ ...o, [camera]: clampOffset(ms) }));

  const addToLibrary = async () => {
    const f = view.frame;
    if (!f || video.state !== 'ready') return;
    setAdding(true);
    try {
      const bytes = await readSidecarFrame(video.file, camera, f.entry);
      const lt = f.entry.lt;
      const wall = sidecarWallMs(rec.name, t0, lt, robotWallAt(rec.entries, lt)) ?? Date.now();
      const at = (lt - t0) / 1000;
      frameLibrary.add([
        {
          source: 'sidecar',
          wallMs: wall,
          camera,
          recording: recordingDisplayName(rec.name),
          lt,
          t: at,
          image: { bytes: bytes.slice(), mime: 'image/jpeg' },
          telemetry: telemetryAt(rec.entries, lt),
        },
      ]);
      notify(`Added the ${camera} frame at ${secondsText(at)} to the frame library on the Vision page.`, 'ok');
    } catch (e) {
      notifyError('Could not add the frame to the frame library', e);
    } finally {
      setAdding(false);
    }
  };

  return (
    <section className="rec-vid" aria-labelledby={`${uid}-h`} data-rec-video="ready">
      {head(`${info.frames.toLocaleString()} ${info.frames === 1 ? 'frame' : 'frames'} of ${camera}. The picture follows the cursor on the plot, or move the Time slider.`)}
      <div className="rec-vid-body">
        <div className="rec-vid-frame">
          {view.url ? (
            <img src={view.url} alt={`${camera} at ${frameT != null ? secondsText(frameT) : secondsText(t)}`} />
          ) : (
            <span className="hint">{view.state === 'error' ? `The camera video could not be read: ${view.error ?? 'unknown error'}.` : 'Reading the frame…'}</span>
          )}
        </div>
        <div className="rec-vid-ctl">
          {cams.length > 1 && (
            <div className="rec-vid-field">
              <span className="rec-vid-label" aria-hidden>
                Camera
              </span>
              <Seg ariaLabel="Camera" value={camera} onChange={(v) => setPick(v)} options={cams.map((c) => ({ value: c.camera, label: c.camera }))} />
            </div>
          )}
          <div className="rec-vid-field">
            <label className="rec-vid-label" htmlFor={`${uid}-t`}>
              Time
            </label>
            <input
              id={`${uid}-t`}
              type="range"
              className="rec-vid-range"
              min={0}
              max={durS || 0.05}
              step={0.05}
              value={t}
              onChange={(e) => setT(Number(e.target.value))}
              aria-valuetext={`${t.toFixed(2)} seconds`}
            />
            <output htmlFor={`${uid}-t`} className="rec-vid-value mono">
              {secondsText(t)}
            </output>
          </div>
          <div className="rec-vid-field">
            <label className="rec-vid-label" htmlFor={`${uid}-off`}>
              Sync offset
            </label>
            <input
              id={`${uid}-off`}
              type="range"
              className="rec-vid-range"
              min={-SYNC_OFFSET_LIMIT_MS}
              max={SYNC_OFFSET_LIMIT_MS}
              step={SYNC_OFFSET_STEP_MS}
              value={offset}
              onChange={(e) => setOffset(Number(e.target.value))}
              aria-valuetext={`${offset} milliseconds`}
              aria-describedby={`${uid}-off-hint`}
            />
            <output htmlFor={`${uid}-off`} className="rec-vid-value mono">
              {offsetText(offset)}
            </output>
            <button type="button" className="btn ghost small" onClick={() => setOffset(0)} disabled={offset === 0} title={`Set the ${camera} sync offset back to 0 ms`}>
              Reset
            </button>
          </div>
          <p className="hint rec-vid-hint" id={`${uid}-off-hint`}>
            A positive offset shows a later frame, for video that arrives behind the telemetry. Each camera keeps its own offset.
          </p>
          <p className="rec-vid-status">
            {frameT != null ? `Showing the frame at ${secondsText(frameT)}.` : ''}
            {gap != null ? ` No frame within ${FRAME_GAP_NOTE_MS / 1000} s of this time: the nearest is ${(Math.abs(gap) / 1000).toFixed(1)} s ${gap > 0 ? 'later' : 'earlier'}.` : ''}
          </p>
          <div className="rec-vid-actions">
            <button type="button" className={`btn small ${adding ? 'busy' : ''}`} onClick={() => void addToLibrary()} disabled={!view.frame || adding} title="Keep this frame with the telemetry at its time in the Vision page's frame library">
              {!adding && <Icon name="plus" size={14} />} Add to frame library
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
