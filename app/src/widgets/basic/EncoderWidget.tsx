// The Encoder widget: position and speed as two numbers.
import type { WidgetDefinition, WidgetProps } from '../../dashboard/types';
import { useThrottledTopic } from '../../dashboard/widgetEnv';
import { formatNumber } from '../../lib/format';
import { toNumber } from '../../robot/history';
import { Field, TopicPicker, TopicState, Unbound, clamp, useTopicState } from './common';

interface EncoderCfg {
  position: string;
  speed: string;
  units?: string;
}

function Encoder({ config, width, height }: WidgetProps<EncoderCfg>) {
  const rawP = useThrottledTopic(config.position);
  const rawS = useThrottledTopic(config.speed);
  const st = useTopicState([config.position, config.speed], rawP !== undefined || rawS !== undefined);
  if (st === 'unbound') return <Unbound what="the encoder topics" droppable={false} />;
  if (st) return <TopicState kind={st} topic={config.position || config.speed} />;
  const p = toNumber(rawP);
  const s = toNumber(rawS);
  const units = config.units || 'ticks';
  const tiles = width >= 250 && height >= 50;
  const rows = [
    { label: 'Position', value: Number.isFinite(p) ? formatNumber(p) : '–', units },
    { label: 'Speed', value: Number.isFinite(s) ? formatNumber(s) : '–', units: `${units}/s` },
  ];
  const tight = !tiles && height < 50;
  const font = tiles ? clamp(Math.min(height * 0.3, width / 16), 14, 30) : clamp(height * 0.26, tight ? 11 : 13, 22);
  return (
    <dl className={`bw-stats ${tiles ? 'tiles' : 'rows'} ${tight ? 'tight' : ''}`}>
      {rows.map((r) => (
        <div className="bw-stat" key={r.label} title={`${r.label}: ${r.value} ${r.units}`}>
          <dt className="label">{r.label}</dt>
          <dd className="mono" style={{ fontSize: font }}>
            <span className="bw-stat-value">{r.value}</span>
            <span className="bw-units">{r.units}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export const encoder: WidgetDefinition<EncoderCfg> = {
  type: 'encoder',
  name: 'Encoder',
  category: 'Robot',
  description: 'Position and speed of an encoder (for example HW/armMotor/position and HW/armMotor/velocity).',
  icon: 'refresh',
  defaultSize: { w: 4, h: 2 },
  minSize: { w: 3, h: 2 },
  defaultConfig: (t) => {
    const base = t?.name.replace(/\/(position|velocity)$/, '') ?? '';
    return { position: base ? `${base}/position` : '', speed: base ? `${base}/velocity` : '' };
  },
  fit: (t) => (/\/(position|velocity)$/.test(t.name) && t.kind === 'hardware' ? 4 : 0),
  component: Encoder,
  settings: ({ config, setConfig }) => (
    <>
      <Field label="Position topic">
        <TopicPicker value={config.position} onChange={(position) => setConfig({ position })} />
      </Field>
      <Field label="Speed topic">
        <TopicPicker value={config.speed} onChange={(speed) => setConfig({ speed })} />
      </Field>
      <Field label="Units" hint="Speed shows these units per second.">
        <input className="input" value={config.units ?? ''} placeholder="ticks" onChange={(e) => setConfig({ units: e.target.value })} />
      </Field>
    </>
  ),
};
