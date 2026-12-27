// The Graph widget's settings: its lines (topic, color, label, axis, dashed, and stepped), the time shown, and the axes.
import type { WidgetSettingsProps } from '../../dashboard/types';
import { SERIES_COLORS } from '../../lib/theme';
import { Check, Field, FieldGrid, NumberInput, Seg, TopicPicker } from './common';
import type { GraphCfg } from './GraphWidget';
import type { ChartSeries } from './TimeChart';

export function GraphSettings({ config, setConfig }: WidgetSettingsProps<GraphCfg>) {
  const series = config.series ?? [];
  const patchLine = (i: number, patch: Partial<ChartSeries>) => setConfig({ series: series.map((x, j) => (j === i ? withLineOptions(x, patch) : x)) });
  const anyRight = series.some((s) => s.axis === 'right');
  const split = anyRight && series.some((s) => s.axis !== 'right');
  return (
    <>
      <Field label="Lines" group hint="You can also drop a topic on the graph to add a line.">
        <div className="bw-settings-rows">
          {series.map((s, i) => (
            <div key={i} className="bw-settings-row bw-graph-line">
              <div className="bw-graph-line-main">
                <input
                  type="color"
                  className="input bw-color-input"
                  value={s.color || SERIES_COLORS[i % SERIES_COLORS.length]}
                  aria-label={`Color of line ${i + 1}`}
                  title="Line color"
                  onChange={(e) => setConfig({ series: series.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)) })}
                />
                <div className="bw-grow">
                  <TopicPicker value={s.topic} ariaLabel={`Topic of line ${i + 1}`} onChange={(topic) => setConfig({ series: series.map((x, j) => (j === i ? { ...x, topic } : x)) })} />
                </div>
                <input
                  className="input bw-row-label"
                  placeholder="Label"
                  aria-label={`Label of line ${i + 1}`}
                  value={s.label ?? ''}
                  onChange={(e) => setConfig({ series: series.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })}
                />
                <button type="button" className="btn ghost small icon" aria-label={`Remove line ${i + 1}`} title="Remove line" onClick={() => setConfig({ series: series.filter((_, j) => j !== i) })}>
                  ✕
                </button>
              </div>
              <div className="bw-line-options">
                <Seg
                  label={`Axis of line ${i + 1}`}
                  value={s.axis === 'right' ? 'right' : 'left'}
                  options={[
                    { value: 'left', label: 'Left axis' },
                    { value: 'right', label: 'Right axis' },
                  ]}
                  onChange={(axis) => patchLine(i, { axis })}
                />
                <Check checked={!!s.dashed} onChange={(dashed) => patchLine(i, { dashed })}>
                  Dashed<span className="sr-only">, line {i + 1}</span>
                </Check>
                <Check checked={!!s.stepped} onChange={(stepped) => patchLine(i, { stepped })}>
                  Stepped<span className="sr-only">, line {i + 1}</span>
                </Check>
              </div>
            </div>
          ))}
          {series.length === 0 && <span className="hint">No lines yet.</span>}
          <div>
            <button type="button" className="btn small" onClick={() => setConfig({ series: [...series, { topic: '' }] })}>
              + Add a line
            </button>
          </div>
        </div>
      </Field>
      <FieldGrid>
        <Field label="Seconds shown">
          <NumberInput value={config.windowSec} onChange={(windowSec) => setConfig({ windowSec: windowSec ?? 10 })} />
        </Field>
        <Field label="Y minimum" hint={split ? 'Left axis. Empty = automatic.' : 'Empty = automatic.'}>
          <NumberInput value={config.yMin} onChange={(yMin) => setConfig({ yMin })} placeholder="Automatic" />
        </Field>
        <Field label="Y maximum" hint={split ? 'Left axis. Empty = automatic.' : 'Empty = automatic.'}>
          <NumberInput value={config.yMax} onChange={(yMax) => setConfig({ yMax })} placeholder="Automatic" />
        </Field>
      </FieldGrid>
      {anyRight && (
        <Field label="Right axis label" hint="Shown up the right edge. The right axis shows while at least one line stays on the left.">
          <input
            className="input"
            value={config.rightLabel ?? ''}
            placeholder="For example: Applied volts"
            onChange={(e) => setConfig({ rightLabel: e.target.value || undefined })}
          />
        </Field>
      )}
      <Check checked={!!config.zeroLine} onChange={(zeroLine) => setConfig({ zeroLine: zeroLine || undefined })}>
        Show a line at zero (the range widens to include it)
      </Check>
      <Check checked={config.showLegend !== false} onChange={(showLegend) => setConfig({ showLegend })}>
        Show the legend with live values
      </Check>
    </>
  );
}

/**
 * A line with these options changed.  An option set back to its default is removed, not saved as false or 'left', so a
 * line whose options were tried and undone saves exactly as before.
 */
export function withLineOptions(s: ChartSeries, patch: Partial<ChartSeries>): ChartSeries {
  const out: ChartSeries = { ...s, ...patch };
  if (!out.dashed) delete out.dashed;
  if (!out.stepped) delete out.stepped;
  if (out.axis !== 'right') delete out.axis;
  return out;
}
