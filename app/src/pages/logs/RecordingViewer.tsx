// Shows what is inside a recording: summary, topics (pick numeric ones to plot), CSV export, and Replay.
import { useMemo, useState } from 'react';
import { extractSeries, seriesToCsv, summarize, type ParsedRecording } from './recording';
import { RecordingPlot } from './RecordingPlot';
import { preferredSeries } from './preferredSeries';
import { formatDuration } from '../../lib/format';
import { saveTextFile } from '../../lib/files';
import { baseName } from '../../lib/paths';
import { notify, notifyError } from '../../components/toast';
import { Icon } from '../../components/icons';
import { SearchInput } from '../../components/pageKit';
import { navigate } from '../../lib/nav';
import { robotWallAt } from './robotLogParse';
import { setTab } from './logsUi';

/**
 * "Show in robot log": opens the Robot log tab at the robot's wall-clock time of local time `lt` of the recording. Shown
 * only when the recording's hello has robot.wallMs (a robot library with the log endpoints). The viewer header uses it
 * for the time the recording started; the Events list (when it lands) puts one on each event.
 */
export function ShowInRobotLog({ rec, lt, title }: { rec: ParsedRecording; lt: number; title?: string }) {
  const at = useMemo(() => robotWallAt(rec.entries, lt), [rec, lt]);
  if (at == null) return null;
  return (
    <button
      className="btn"
      onClick={() => {
        setTab('robot'); // the page may already have params.tab = 'robot' from an earlier jump, so set the tab here too
        navigate('logs', { tab: 'robot', at });
      }}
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

  const shown = summary.topics.filter(
    (t) => (!onlyNumeric || t.numeric > 0) && (!query || t.name.toLowerCase().includes(query.toLowerCase())),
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
                  title={plottable ? t.name : `${t.name}: not numeric, cannot be plotted`}
                >
                  <input type="checkbox" checked={idx >= 0} disabled={!plottable} onChange={() => toggle(t.name)} />
                  <span
                    aria-hidden
                    className="rec-swatch"
                    style={{ background: idx >= 0 ? `var(--series-${(idx % 8) + 1}, currentColor)` : 'transparent' }}
                  />
                  <span className="truncate rec-topic-name">{t.name}</span>
                  <span className="rec-topic-meta mono">
                    {t.type}
                    {t.units ? ` · ${t.units}` : ''} · {t.samples.toLocaleString()}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
        <div className="rec-plot-wrap">
          <RecordingPlot times={data.times} columns={data.columns} names={selected} />
        </div>
      </div>
      <div className="hint">
        Drag across the chart to zoom in; double-click to zoom out. Replay plays the recording through the dashboard, graphs,
        telemetry, and every other page as if the robot were live.
      </div>
    </div>
  );
}
