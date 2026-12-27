// The Gyro widget: a compass dial for the robot's heading.
import { useRef } from 'react';
import { roleMetaOf } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps } from '../../dashboard/types';
import { useThrottledTopic } from '../../dashboard/widgetEnv';
import { toNumber } from '../../robot/history';
import { formatNumber } from '../../lib/format';
import { wrapDeg } from '../../lib/num';
import { Check, Field, Seg, TopicPicker, TopicState, Unbound, WidgetState, clamp, droppable, useTopicState } from './common';
import { arcPath } from './GaugeDial';

interface GyroCfg {
  topic: string;
  units: 'deg' | 'rad';
  ccwPositive: boolean;
  /** Pose topics carry [x, y, heading]: take element 2. */
  fromPose?: boolean;
}

function Gyro({ config, width, height, updatePeriodMs }: WidgetProps<GyroCfg>) {
  const raw = useThrottledTopic(config.topic);
  // Rotation that never jumps the long way round when the heading wraps (359 -> 0).
  const turn = useRef<number | null>(null);
  const st = useTopicState(config.topic, raw !== undefined);
  if (st === 'unbound') return <Unbound what="a heading topic" />;
  if (st) return <TopicState kind={st} topic={config.topic} />;
  const n = Array.isArray(raw) ? Number(raw[2]) : toNumber(raw);
  const sent = config.units === 'rad' || Array.isArray(raw) ? (n * 180) / Math.PI : n;
  if (!Number.isFinite(sent)) return <WidgetState kind="error" title="Not a heading" hint={`Choose a number topic or a pose topic [x, y, heading] in the settings.`} />;
  // In the range of the dial's labels, as on the Field card.
  // Rounded as shown before the wrap (never 360.0 or -180.0), and + 0 takes the sign off -0.
  const shown = Math.round((sent % 360) * 10) / 10;
  const deg = (config.ccwPositive ? wrapDeg(shown) : (shown + 360) % 360) + 0;
  // Screen angle: 0 deg points up; counter-clockwise positive turns the pointer left.
  const target = config.ccwPositive ? -deg : deg;
  let rot = target;
  if (turn.current != null) rot = turn.current + ((((target - turn.current) % 360) + 540) % 360) - 180;
  turn.current = rot;

  const R = Math.min(width, height) / 2;
  const sw = Math.max(4, R * 0.1);
  const r = Math.max(6, R - sw / 2 - 1);
  const cx = width / 2;
  const cy = height / 2;
  const inner = r - sw / 2 - 2;
  const showTicks = r >= 26;
  const showLabels = r >= 44;
  const labelFont = clamp(r * 0.15, 11, 16);
  const text = `${formatNumber(deg, 1)}°`;
  const valueFont = clamp(Math.min(r * 0.3, (r * 0.86) / Math.max(1, text.length * 0.6)), 12, 48);
  const labels = [
    { a: 0, t: '0' },
    { a: 90, t: '90' },
    { a: 180, t: '180' },
    { a: 270, t: config.ccwPositive ? '-90' : '270' },
  ];
  const smooth = (updatePeriodMs ?? 50) >= 50;
  const arc = (14 * Math.PI) / 180;
  const tip = inner;
  const base = Math.max(r * 0.5, inner - Math.max(10, r * 0.34));
  const half = Math.max(4, r * 0.1);
  return (
    <svg className="bw-dial" width={width} height={height} role="img" tabIndex={0} aria-label={`Heading ${formatNumber(deg, 1)} degrees`}>
      <circle className="bw-dial-face" cx={cx} cy={cy} r={r} strokeWidth={sw} />
      {showTicks &&
        Array.from({ length: 36 }, (_, i) => {
          const ta = (i * 10 * Math.PI) / 180 - Math.PI / 2;
          const major = i % 9 === 0;
          const len = major ? r * 0.12 : i % 3 === 0 ? r * 0.08 : r * 0.045;
          return (
            <line
              key={i}
              className={major ? 'bw-dial-tick major' : 'bw-dial-tick'}
              x1={cx + inner * Math.cos(ta)}
              y1={cy + inner * Math.sin(ta)}
              x2={cx + (inner - len) * Math.cos(ta)}
              y2={cy + (inner - len) * Math.sin(ta)}
            />
          );
        })}
      {showLabels &&
        labels.map((l) => {
          const la = ((config.ccwPositive ? -l.a : l.a) * Math.PI) / 180 - Math.PI / 2;
          const lr = inner - r * 0.12 - labelFont * 0.85;
          return (
            <text key={l.a} className="bw-dial-label mono" x={cx + lr * Math.cos(la)} y={cy + lr * Math.sin(la)} fontSize={labelFont} textAnchor="middle" dominantBaseline="central">
              {l.t}
            </text>
          );
        })}
      <g className={`bw-needle ${smooth ? 'smooth' : ''}`} style={{ transform: `rotate(${rot}deg)`, transformOrigin: `${cx}px ${cy}px` }}>
        <path className="bw-dial-value" d={arcPath(cx, cy, r, -Math.PI / 2 - arc, -Math.PI / 2 + arc)} strokeWidth={sw} />
        <path className="bw-dial-pointer" d={`M ${cx} ${cy - tip} L ${cx + half} ${cy - base} L ${cx - half} ${cy - base} Z`} />
      </g>
      <text className="bw-dial-number mono" x={cx} y={cy} textAnchor="middle" dominantBaseline="central" fontSize={valueFont}>
        {text}
      </text>
    </svg>
  );
}

export const gyro: WidgetDefinition<GyroCfg> = droppable<GyroCfg>({
  type: 'gyro',
  name: 'Gyro (heading dial)',
  category: 'Robot',
  description: 'A compass dial for the robot heading (IMU or odometry). Works with degrees, radians, or a pose topic.',
  icon: 'compass',
  bodyPadding: 8,
  defaultSize: { w: 3, h: 3 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '', units: t?.kind === 'pose' || /rad/i.test(t?.name ?? '') ? 'rad' : 'deg', ccwPositive: true, fromPose: t?.kind === 'pose' }),
  fit: (t) => (roleMetaOf(t).role === 'heading' ? 8 : t.kind === 'pose' ? 3 : /heading|yaw|gyro|imu/i.test(t.name) ? 7 : 0),
  component: Gyro,
  settings: ({ config, setConfig }) => (
    <>
      <Field label="Topic" hint="A heading number, or a pose topic [x, y, heading].">
        <TopicPicker value={config.topic} onChange={(topic) => setConfig({ topic })} />
      </Field>
      <Field label="Units" group>
        <Seg
          label="Heading units"
          value={config.units === 'rad' ? 'rad' : 'deg'}
          options={[
            { value: 'deg', label: 'Degrees' },
            { value: 'rad', label: 'Radians' },
          ]}
          onChange={(units) => setConfig({ units })}
        />
      </Field>
      <Check checked={config.ccwPositive} onChange={(ccwPositive) => setConfig({ ccwPositive })}>
        Counterclockwise is positive (FTC IMU, Pedro Pathing)
      </Check>
    </>
  ),
});
