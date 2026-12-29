// The Statistics view of the Recording viewer (AdvantageScope's Statistics tab is the
// reference behavior): any measured topic against any reference topic of the recording. It shows the error (measured −
// reference, or |Error|) as the sample count, mean, RMS, standard deviation, peak, median, and 95th percentile in the
// measured topic's units, and its histogram. When both topics are angles (by role or units), the difference is wrapped
// to ±180° or ±π by default. Measured samples inside a Wi-Fi gap are left out, as in the Model check. The math is
// tuning/errorStats.ts; the histogram is a uPlot bar chart in the theme's colors (cssVar, seriesColor), rebuilt when
// the theme changes, like RecordingPlot. Mounted with one line in RecordingViewer.tsx; styles in statisticsView.css.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';
import { extractSeries, summarize, type ParsedRecording, type TopicStat } from './recording';
import { gapText } from './ModelCheck';
import { SearchInput } from '../../components/pageKit';
import { Seg } from '../../components/pickers';
import { axisSplits, axisValues } from '../../lib/plotAxis';
import { cssVar, seriesColor } from '../../lib/theme';
import { useStyleVersion } from '../../lib/canvas';
import { formatNumber } from '../../lib/format';
import { LINK_LATENCY_KEY } from '../../robot/linkStats';
import { linkGaps } from '../../tuning/plant';
import {
  angleOf,
  defaultPair,
  errorStatistics,
  HISTOGRAM_RULE,
  type AngleUnit,
  type ErrorMode,
  type Histogram,
} from '../../tuning/errorStats';
import './statisticsView.css';

const WRAP_TEXT: Record<AngleUnit, string> = { deg: '±180°', rad: '±π' };

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** A topic as the pickers list it: its plain name and units. */
function optionText(t: TopicStat): string {
  // A laptop-side series' plain name already says its units ("Laptop link (ms)").
  if (t.label) return t.label;
  return t.units ? `${t.name} (${t.units})` : t.name;
}

export function StatisticsView({ rec }: { rec: ParsedRecording }) {
  const headId = useId();
  const measuredId = useId();
  const referenceId = useId();
  const numeric = useMemo(() => summarize(rec).topics.filter((t) => t.numeric > 0), [rec]);
  const byName = useMemo(() => new Map(numeric.map((t) => [t.name, t])), [numeric]);
  const first = useMemo(() => defaultPair(numeric), [numeric]);
  const [measured, setMeasured] = useState<string>(() => first?.[0] ?? '');
  const [reference, setReference] = useState<string>(() => first?.[1] ?? '');
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<ErrorMode>('error');
  // null = automatic (on when both topics are angles; the units from the topics, else degrees)
  const [wrapPick, setWrapPick] = useState<boolean | null>(null);
  const [unitPick, setUnitPick] = useState<AngleUnit | null>(null);

  // Another recording: start again from its default pair.
  useEffect(() => {
    setMeasured(first?.[0] ?? '');
    setReference(first?.[1] ?? '');
  }, [first]);

  const mTopic = byName.get(measured);
  const rTopic = byName.get(reference);
  const mAngle = angleOf(mTopic ?? {});
  const rAngle = angleOf(rTopic ?? {});
  const bothAngles = !!mTopic && !!rTopic && mAngle.angle && rAngle.angle;
  const wrapOn = wrapPick ?? bothAngles;
  const topicUnit = mAngle.unit ?? rAngle.unit;
  const unit: AngleUnit = unitPick ?? topicUnit ?? 'deg';
  const pickTopic = (set: (v: string) => void) => (v: string) => {
    set(v);
    setWrapPick(null);
    setUnitPick(null);
  };

  // Wi-Fi gaps: the link lost and back, and slow laptop link round trips (as the Model check finds them).
  const gaps = useMemo(() => {
    let latency: { t: number[]; ms: number[] } | null = null;
    if ((rec.appSeries ?? []).some((a) => a.name === LINK_LATENCY_KEY)) {
      const d = extractSeries(rec, [LINK_LATENCY_KEY]);
      latency = { t: [], ms: [] };
      d.times.forEach((t, i) => {
        const v = d.columns[0][i];
        if (v != null) {
          latency!.t.push(t);
          latency!.ms.push(v);
        }
      });
    }
    return linkGaps({ marks: rec.marks, latency, endS: rec.durationMs / 1000 });
  }, [rec]);

  const result = useMemo(() => {
    if (!mTopic || !rTopic || measured === reference) return null;
    const d = extractSeries(rec, [measured, reference]);
    return errorStatistics(d.times, d.columns[0], d.columns[1], { mode, wrap: wrapOn ? unit : null, gaps });
  }, [rec, mTopic, rTopic, measured, reference, mode, wrapOn, unit, gaps]);

  const q = query.trim().toLowerCase();
  const listed = (keep: string) => numeric.filter((t) => t.name === keep || !q || t.name.toLowerCase().includes(q) || !!t.label?.toLowerCase().includes(q));
  const units = mTopic?.units || rTopic?.units || (wrapOn ? unit : '');
  const unitsDiffer = !!mTopic?.units && !!rTopic?.units && mTopic.units.trim().toLowerCase() !== rTopic.units.trim().toLowerCase();
  const errName = mode === 'abs' ? '|Error|' : 'Error';
  const withUnits = (x: number) => (Number.isFinite(x) ? `${formatNumber(x)}${units ? ` ${units}` : ''}` : 'None');

  return (
    <section className="rec-stats" aria-labelledby={headId}>
      <div className="rec-stats-head">
        <h3 id={headId}>Statistics</h3>
        <span className="hint">Compares any topic with a reference topic, sample by sample, leaving out Wi-Fi gaps.</span>
      </div>
      {numeric.length < 2 ? (
        <p className="hint rec-stats-note">
          Statistics needs two numeric topics, and this recording has {numeric.length === 1 ? 'only one' : 'none'}.
        </p>
      ) : (
        <div className="rec-stats-panel">
          <div className="rec-stats-pickers">
            <SearchInput
              wrapClassName="rec-stats-search"
              placeholder="Search topics"
              aria-label="Search the topics of both pickers"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <label className="rec-stats-field" htmlFor={measuredId}>
              <span>Measured</span>
              <select id={measuredId} className="select" value={measured} title={mTopic ? optionText(mTopic) : undefined} onChange={(e) => pickTopic(setMeasured)(e.target.value)}>
                {listed(measured).map((t) => (
                  <option key={t.name} value={t.name}>
                    {optionText(t)}
                  </option>
                ))}
              </select>
            </label>
            <label className="rec-stats-field" htmlFor={referenceId}>
              <span>Reference</span>
              <select id={referenceId} className="select" value={reference} title={rTopic ? optionText(rTopic) : undefined} onChange={(e) => pickTopic(setReference)(e.target.value)}>
                {listed(reference).map((t) => (
                  <option key={t.name} value={t.name}>
                    {optionText(t)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="rec-stats-options">
            <Seg<ErrorMode>
              ariaLabel="Error shown"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'error', label: 'Error', title: 'Measured minus reference, with its sign' },
                { value: 'abs', label: '|Error|', title: 'The size of the error, without its sign' },
              ]}
            />
            <label className="checkbox rec-stats-wrap" title="Wrap the difference of two angles, so 179° against -179° is 2°">
              <input type="checkbox" checked={wrapOn} onChange={(e) => setWrapPick(e.target.checked)} />
              Wrap angles to {WRAP_TEXT[unit]}
            </label>
            {wrapOn && !topicUnit && (
              <Seg<AngleUnit>
                ariaLabel="Angle units"
                value={unit}
                onChange={setUnitPick}
                options={[
                  { value: 'deg', label: 'Degrees' },
                  { value: 'rad', label: 'Radians' },
                ]}
              />
            )}
            {wrapPick == null && bothAngles && <span className="hint">On because both topics are angles.</span>}
          </div>
          {measured === reference ? (
            <p className="hint rec-stats-note">Pick two different topics to compare.</p>
          ) : !result ? null : result.aligned === 0 ? (
            <p className="hint rec-stats-note">
              These topics do not overlap in time: no measured sample has a reference sample at or before it.
            </p>
          ) : result.n === 0 ? (
            <p className="hint rec-stats-note">Every measured sample with a reference value is inside a Wi-Fi gap, so there is nothing to compare.</p>
          ) : (
            <>
              <div className="rec-stats-body">
                <div className="table-box rec-stats-table" role="region" aria-label={`${errName} statistics`} tabIndex={0}>
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">Statistic</th>
                        <th scope="col">{errName}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <th scope="row">Samples</th>
                        <td className="mono">{result.n.toLocaleString('en-US')}</td>
                      </tr>
                      <tr>
                        <th scope="row">Mean</th>
                        <td className="mono">{withUnits(result.mean)}</td>
                      </tr>
                      <tr>
                        <th scope="row">RMS</th>
                        <td className="mono">{withUnits(result.rms)}</td>
                      </tr>
                      <tr>
                        <th scope="row" title="Population standard deviation, about the mean">
                          Standard deviation
                        </th>
                        <td className="mono">{withUnits(result.std)}</td>
                      </tr>
                      <tr>
                        <th scope="row">Peak |error|</th>
                        <td className="mono">{withUnits(result.peak)}</td>
                      </tr>
                      <tr>
                        <th scope="row">Median</th>
                        <td className="mono">{withUnits(result.p50)}</td>
                      </tr>
                      <tr>
                        <th scope="row" title="95% of the samples are at or below this value">
                          95th percentile
                        </th>
                        <td className="mono">{withUnits(result.p95)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <ErrorHistogram hist={result.histogram} label={`${errName}${units ? ` (${units})` : ''}`} units={units} />
              </div>
              <p className="hint rec-stats-note">
                Compared {plural(result.n, 'measured sample', 'measured samples')}, each with the newest reference sample at or before it.{' '}
                {gapText(result.gaps)} The histogram uses {HISTOGRAM_RULE}.
              </p>
              {unitsDiffer && (
                <p className="hint rec-stats-note">
                  The topics have different units ({mTopic!.units} and {rTopic!.units}), so the error is in mixed units.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

/** The histogram as bars (uPlot), described in words for screen readers. */
function ErrorHistogram({ hist, label, units }: { hist: Histogram; label: string; units: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const styleVersion = useStyleVersion();
  const k = hist.counts.length;
  const lo = hist.edges[0];
  const hi = hist.edges[k];
  const tallest = hist.counts.reduce((best, c, i) => (c > hist.counts[best] ? i : best), 0);
  const u = units ? ` ${units}` : '';
  const summary = k
    ? `Histogram of ${label}: ${plural(k, 'bin', 'bins')} from ${formatNumber(lo)} to ${formatNumber(hi)}${u}. The tallest bin, ${formatNumber(
        hist.edges[tallest],
      )} to ${formatNumber(hist.edges[tallest + 1])}${u}, has ${plural(hist.counts[tallest], 'sample', 'samples')}.`
    : '';

  useEffect(() => {
    const el = hostRef.current;
    if (!el || !k) return;
    const text = cssVar('--text-2') || '#b9afd2';
    const grid = cssVar('--grid-line') || 'rgba(127,127,127,0.1)';
    const border = cssVar('--border') || '#444';
    const color = seriesColor(0);
    const tickFont = '11px ' + (cssVar('--font-mono') || 'monospace');
    const axis = (name: string): uPlot.Axis => ({
      splits: axisSplits,
      values: axisValues,
      stroke: text,
      grid: { stroke: grid, width: 1 },
      ticks: { stroke: border, width: 1 },
      label: name,
      labelFont: '12px ' + (cssVar('--font-ui') || 'sans-serif'),
      font: tickFont,
    });
    // One bin of width 0 (every error the same) is drawn as a bar in a range around it.
    const pad = hist.width > 0 ? 0 : Math.abs(lo) * 0.1 || 1;
    const centers = hist.counts.map((_, i) => (hist.width > 0 ? (hist.edges[i] + hist.edges[i + 1]) / 2 : lo));
    const top = Math.max(1, ...hist.counts);
    const opts: uPlot.Options = {
      width: Math.max(200, el.clientWidth),
      height: Math.max(120, el.clientHeight),
      scales: {
        x: { time: false, range: () => [lo - pad, hi + pad] },
        y: { range: () => [0, Math.ceil(top * 1.1)] },
      },
      legend: { show: false },
      cursor: { show: false },
      series: [
        {},
        {
          label: 'Samples',
          stroke: color,
          fill: color,
          width: 1,
          points: { show: false },
          paths: uPlot.paths.bars!({ size: [hist.width > 0 ? 0.92 : 0.2, Infinity], align: 0 }),
        },
      ],
      axes: [{ ...axis(label), space: 60 }, axis('Samples')], // 60 px a number: "-1,200" and a gap
    };
    const plot = new uPlot(opts, [centers, hist.counts] as unknown as uPlot.AlignedData, el);
    const ro = new ResizeObserver(() => plot.setSize({ width: Math.max(200, el.clientWidth), height: Math.max(120, el.clientHeight) }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      plot.destroy();
    };
  }, [hist, label, k, lo, hi, styleVersion]);

  if (!k) return null;
  return (
    <div className="rec-stats-hist">
      <div ref={hostRef} className="rec-stats-hist-plot" role="img" aria-label={summary} />
    </div>
  );
}
