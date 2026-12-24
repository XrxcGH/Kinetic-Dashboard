// Settings > Appearance > Update rates: how often cards and graphs redraw (app settings defaultUpdatePeriodMs and
// defaultGraphPeriodMs).
import { useEffect, useState } from 'react';
import { useAppSetting } from '../../lib/appSettings';
import { DEFAULT_GRAPH_PERIOD_KEY, DEFAULT_GRAPH_PERIOD_MS, DEFAULT_UPDATE_PERIOD_KEY, DEFAULT_UPDATE_PERIOD_MS } from '../../dashboard/widgetEnv';
import { numberProblem, parseDecimal } from '../../lib/num';
import { NumberBox, refuseNumber } from '../../components/NumberBox';
import { Card, IC, num, Row } from './blocks';

function PeriodField({ id, value, onChange, presets, min = 10, max = 2000 }: { id: string; value: number; onChange(v: number): void; presets: number[]; min?: number; max?: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Math.round(parseDecimal(text));
    if (!Number.isFinite(n)) {
      if (text.trim()) refuseNumber(numberProblem(text));
      setText(String(value));
      return;
    }
    const v = Math.max(min, Math.min(max, n));
    setText(String(v));
    if (v !== value) onChange(v);
  };
  const hz = 1000 / value;
  return (
    <div className="settings-period">
      <div className="settings-period-top">
        <span className="settings-unit-wrap">
          <NumberBox
            id={id}
            className="input mono settings-period-input"
            min={min}
            max={max}
            text={text}
            onText={setText}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              else if (e.key === 'Escape') setText(String(value));
            }}
            aria-describedby={`${id}-hz`}
          />
          <span className="settings-unit" aria-hidden="true">
            ms
          </span>
        </span>
        <span className="settings-period-hz" id={`${id}-hz`}>
          about {hz >= 10 ? hz.toFixed(0) : hz.toFixed(1)} per second
        </span>
      </div>
      <div className="seg settings-seg" role="group" aria-label="Common values in milliseconds">
        {presets.map((x) => (
          <button key={x} className={value === x ? 'active' : ''} aria-pressed={value === x} onClick={() => onChange(x)}>
            {x}
          </button>
        ))}
      </div>
    </div>
  );
}

export function RatesCard() {
  const [widgetRaw, setWidget] = useAppSetting<number>(DEFAULT_UPDATE_PERIOD_KEY, DEFAULT_UPDATE_PERIOD_MS);
  const [graphRaw, setGraph] = useAppSetting<number>(DEFAULT_GRAPH_PERIOD_KEY, DEFAULT_GRAPH_PERIOD_MS);
  const widget = num(widgetRaw, 50);
  const graph = num(graphRaw, 33);
  return (
    <Card id="rates" title="Update rates" sub="How often widgets redraw. Shorter periods look smoother and use more of the laptop's CPU." icon={IC.clock} wide>
      <div className="settings-rows">
        <Row label="Default widget period" hint="Used by every widget that does not set its own update period." htmlFor="set-period" stack>
          <PeriodField id="set-period" value={widget} onChange={setWidget} presets={[20, 33, 50, 100, 200, 500]} />
        </Row>
        <Row label="Default graph period" hint="Used by every graph that does not set its own update period." htmlFor="set-graph-period" stack>
          <PeriodField id="set-graph-period" value={graph} onChange={setGraph} presets={[16, 33, 50, 100, 200]} />
        </Row>
      </div>
      <div className="toolbar settings-actions">
        <button
          className="btn"
          disabled={widget === 50 && graph === 33}
          title="50 ms and 33 ms"
          onClick={() => {
            setWidget(50);
            setGraph(33);
          }}
        >
          Reset to defaults
        </button>
      </div>
    </Card>
  );
}
