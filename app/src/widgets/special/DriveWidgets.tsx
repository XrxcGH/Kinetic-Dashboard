// Mecanum drive widget (wheel arrows sized by power + chassis motion + a flag on a wheel that disagrees) and the
// odometry widget (pose readout, distance traveled and moved since a reset, speed: "push 48 in, read about 48").
import { useEffect, useState } from 'react';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useTopicValue } from '../../robot/store';
import { useTopicNamesOfKind } from '../../special/discover';
import { getTravel, poseSpeed, trackPose } from '../../special/poseTrail';
import { NumberInput, Row, Seg, TopicInput } from '../../special/pickers';
import { deg, fx, num, numArray, useInterval, wrapDeg } from '../../special/util';
import '../../special/special.css';

// ------------------------------------------------------------------------------------------------ mecanum

export interface MecanumConfig {
  source: 'power' | 'velocity';
  fl: string;
  fr: string;
  bl: string;
  br: string;
}

function mecanumTopics(source: 'power' | 'velocity'): Omit<MecanumConfig, 'source'> {
  return { fl: `HW/frontLeft/${source}`, fr: `HW/frontRight/${source}`, bl: `HW/backLeft/${source}`, br: `HW/backRight/${source}` };
}
export const MECANUM_DEFAULTS: MecanumConfig = { source: 'power', ...mecanumTopics('power') };

type Wheel = 'fl' | 'fr' | 'bl' | 'br';
const WHEELS: Wheel[] = ['fl', 'fr', 'bl', 'br'];
const WHEEL_NAMES: Record<Wheel, string> = { fl: 'front left', fr: 'front right', bl: 'back left', br: 'back right' };
// expected sign of each wheel for each motion (standard mecanum, X roller pattern)
const PATTERN: Record<'forward' | 'strafe' | 'turn', Record<Wheel, number>> = {
  forward: { fl: 1, fr: 1, bl: 1, br: 1 },
  strafe: { fl: 1, fr: -1, bl: -1, br: 1 }, // right
  turn: { fl: 1, fr: -1, bl: 1, br: -1 }, // clockwise
};

export function analyzeMecanum(p: Record<Wheel, number>) {
  const forward = (p.fl + p.fr + p.bl + p.br) / 4;
  const strafe = (p.fl - p.fr - p.bl + p.br) / 4;
  const turn = (p.fl - p.fr + p.bl - p.br) / 4;
  const mags = { forward: Math.abs(forward), strafe: Math.abs(strafe), turn: Math.abs(turn) };
  const dominant = (Object.keys(mags) as (keyof typeof mags)[]).reduce((a, b) => (mags[a] >= mags[b] ? a : b));
  const comp = { forward, strafe, turn }[dominant];
  const maxAbs = Math.max(...WHEELS.map((w) => Math.abs(p[w])));
  const flags: Partial<Record<Wheel, string>> = {};
  const others = mags.forward + mags.strafe + mags.turn - mags[dominant];
  // only judge a clean single motion (e.g. "drive straight forward"), where every wheel should agree
  if (maxAbs > 0.15 && mags[dominant] > 0.1 && others < mags[dominant] * 0.6) {
    for (const w of WHEELS) {
      const expected = PATTERN[dominant][w] * Math.sign(comp);
      if (Math.abs(p[w]) < maxAbs * 0.25) flags[w] = 'barely turning';
      else if (Math.sign(p[w]) !== expected) flags[w] = 'turning the wrong way';
    }
  }
  return { forward, strafe, turn, dominant, flags, maxAbs };
}

export function MecanumView({ config: raw }: { config: MecanumConfig }) {
  const config = { ...MECANUM_DEFAULTS, ...raw };
  const vals: Record<Wheel, number | undefined> = {
    fl: num(useTopicValue(config.fl)),
    fr: num(useTopicValue(config.fr)),
    bl: num(useTopicValue(config.bl)),
    br: num(useTopicValue(config.br)),
  };
  const known = WHEELS.every((w) => vals[w] != null);
  const scaleTo = config.source === 'velocity' ? Math.max(1, ...WHEELS.map((w) => Math.abs(vals[w] ?? 0))) : 1;
  const p = Object.fromEntries(WHEELS.map((w) => [w, (vals[w] ?? 0) / scaleTo])) as Record<Wheel, number>;
  const a = analyzeMecanum(p);
  const W = 200;
  const H = 220;
  const pos: Record<Wheel, [number, number]> = { fl: [45, 50], fr: [155, 50], bl: [45, 170], br: [155, 170] };
  const flagged = WHEELS.filter((w) => a.flags[w]);
  return (
    <div className="sp-col sp-fill" style={{ gap: 6 }}>
      <div className="sp-grow" style={{ minHeight: 120 }}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: '100%' }} role="img" aria-label={`Mecanum wheels: ${WHEELS.map((w) => `${WHEEL_NAMES[w]} ${fx(vals[w], 2)}`).join(', ')}`}>
          <rect x={40} y={35} width={120} height={150} rx={10} fill="var(--accent-soft)" stroke="var(--border-strong)" strokeWidth={2} />
          <line x1={60} y1={38} x2={140} y2={38} stroke="var(--accent)" strokeWidth={4} />
          <text x={100} y={28} textAnchor="middle" fontSize={10} fill="var(--muted)">
            FRONT
          </text>
          {WHEELS.map((w) => {
            const [x, y] = pos[w];
            const v = p[w];
            const len = Math.max(-1, Math.min(1, v)) * 40;
            const bad = !!a.flags[w];
            const color = bad ? 'var(--stop)' : v >= 0 ? 'var(--accent)' : 'var(--info)';
            return (
              <g key={w}>
                <rect x={x - 11} y={y - 20} width={22} height={40} rx={4} fill="var(--panel-2)" stroke={bad ? 'var(--stop)' : 'var(--border-strong)'} strokeWidth={bad ? 3 : 1.5} />
                {Math.abs(len) > 1.5 && (
                  <g stroke={color} fill={color} strokeWidth={4}>
                    <line x1={x} y1={y} x2={x} y2={y - len} />
                    <polygon points={`${x - 6},${y - len + Math.sign(len) * 7} ${x + 6},${y - len + Math.sign(len) * 7} ${x},${y - len - Math.sign(len) * 3}`} strokeWidth={0} />
                  </g>
                )}
                <text x={w === 'fl' || w === 'bl' ? x - 16 : x + 16} y={y + 4} textAnchor={w === 'fl' || w === 'bl' ? 'end' : 'start'} fontSize={12} fontFamily="var(--font-mono)" fill={bad ? 'var(--stop)' : 'var(--text)'} fontWeight={600}>
                  {vals[w] == null ? '—' : vals[w]!.toFixed(config.source === 'velocity' ? 0 : 2)}
                  {bad ? ' ✕' : ''}
                </text>
              </g>
            );
          })}
          {/* chassis motion */}
          {(Math.abs(a.forward) > 0.02 || Math.abs(a.strafe) > 0.02) && (
            <g stroke="var(--go)" fill="var(--go)" strokeWidth={3}>
              <line x1={100} y1={110} x2={100 + a.strafe * 45} y2={110 - a.forward * 45} />
              <circle cx={100 + a.strafe * 45} cy={110 - a.forward * 45} r={4} />
            </g>
          )}
          {Math.abs(a.turn) > 0.02 && (
            <path
              d={`M ${100 - 22} ${110} A 22 22 0 0 ${a.turn > 0 ? 1 : 0} ${100 + 22} ${110}`}
              fill="none"
              stroke="var(--warn)"
              strokeWidth={2.5}
              strokeDasharray="4 3"
            />
          )}
        </svg>
      </div>
      <div className="sp-stats">
        <div className="sp-stat">
          <span className="label">Forward</span>
          <span className="v">{fx(a.forward, 2)}</span>
        </div>
        <div className="sp-stat">
          <span className="label">Strafe right</span>
          <span className="v">{fx(a.strafe, 2)}</span>
        </div>
        <div className="sp-stat">
          <span className="label">Turn CW</span>
          <span className="v">{fx(a.turn, 2)}</span>
        </div>
      </div>
      {!known ? (
        <div className="hint">Waiting for {config.source} readings of all four wheels (turn on the hardware monitor).</div>
      ) : flagged.length ? (
        <div className="sp-warn err" role="alert">
          ✕ {flagged.map((w) => `${WHEEL_NAMES[w]} is ${a.flags[w]}`).join('; ')} while the robot drives {a.dominant === 'turn' ? 'in a turn' : a.dominant}.
        </div>
      ) : a.maxAbs > 0.15 ? (
        <div className="hint text-go">✓ All four wheels agree ({a.dominant}).</div>
      ) : null}
    </div>
  );
}

function MecanumWidget({ config }: WidgetProps<MecanumConfig>) {
  return <MecanumView config={config} />;
}

function MecanumSettings({ config: raw, setConfig }: WidgetSettingsProps<MecanumConfig>) {
  const config = { ...MECANUM_DEFAULTS, ...raw };
  return (
    <div className="form-grid">
      <Row label="Show" hint="Power = what the code asks for. Velocity = what the wheels really do (finds a reversed motor).">
        <Seg value={config.source} onChange={(v) => setConfig({ source: v, ...mecanumTopics(v) })} options={[{ value: 'power', label: 'Power' }, { value: 'velocity', label: 'Velocity' }]} />
      </Row>
      {WHEELS.map((w) => (
        <Row key={w} label={WHEEL_NAMES[w]}>
          <TopicInput value={config[w]} onChange={(v) => setConfig({ [w]: v } as Partial<MecanumConfig>)} />
        </Row>
      ))}
    </div>
  );
}

export const mecanumWidget: WidgetDefinition<MecanumConfig> = {
  type: 'mecanum',
  name: 'Mecanum Drive',
  category: 'Robot',
  description: 'Four wheel arrows sized by power or velocity, the chassis motion, and a flag on a wheel that disagrees.',
  defaultSize: { w: 4, h: 5 },
  minSize: { w: 3, h: 3 },
  defaultConfig: () => ({ ...MECANUM_DEFAULTS }),
  component: MecanumWidget,
  settings: MecanumSettings,
};

// ------------------------------------------------------------------------------------------------ odometry

export interface OdometryConfig {
  poseTopic: string; // '' = first pose topic
  reference: { x: number; y: number; h: number; travel: number } | null;
  expectedIn: number;
  toleranceIn: number;
}

export const ODOMETRY_DEFAULTS: OdometryConfig = { poseTopic: '', reference: null, expectedIn: 48, toleranceIn: 1.5 };

export function OdometryView({ config: raw, setConfig }: { config: OdometryConfig; setConfig(p: Partial<OdometryConfig>): void }) {
  const config = { ...ODOMETRY_DEFAULTS, ...raw };
  const poses = useTopicNamesOfKind('pose');
  const topic = config.poseTopic || poses[0] || '';
  const pose = numArray(useTopicValue(topic || undefined));
  const [speed, setSpeed] = useState<{ speed: number; omegaDegS: number } | null>(null);
  const [travel, setTravel] = useState(0);
  useEffect(() => {
    if (topic) trackPose(topic);
  }, [topic]);
  useInterval(() => {
    if (!topic) return;
    setSpeed(poseSpeed(topic));
    setTravel(getTravel(topic));
  }, 150);
  const ref = config.reference;
  const x = pose?.[0];
  const y = pose?.[1];
  const h = pose?.[2];
  const dx = ref && x != null ? x - ref.x : undefined;
  const dy = ref && y != null ? y - ref.y : undefined;
  const moved = dx != null && dy != null ? Math.hypot(dx, dy) : undefined;
  const dh = ref && h != null ? wrapDeg(deg(h - ref.h)) : undefined;
  const traveled = ref ? travel - ref.travel : travel;
  const close = moved != null && config.expectedIn > 0 ? Math.abs(moved - config.expectedIn) <= config.toleranceIn : false;
  const reset = () => {
    if (x == null || y == null) return;
    setConfig({ reference: { x, y, h: h ?? 0, travel: getTravel(topic) } });
  };
  if (!topic) return <div className="nodata">No pose topic yet (kind 'pose', [x, y, heading]).</div>;
  return (
    <div className="sp-col sp-fill" style={{ gap: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="mono muted sp-ellipsis" title={topic}>
          {topic}
        </span>
        <button className="btn small primary" onClick={reset} disabled={x == null} title="Remember this pose; the numbers below count from here">
          ⌖ Reset here
        </button>
      </div>
      <div className="sp-stats" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(90px, 1fr))' }}>
        <div className="sp-stat">
          <span className="label">x (in)</span>
          <span className="sp-big-num">{fx(x)}</span>
        </div>
        <div className="sp-stat">
          <span className="label">y (in)</span>
          <span className="sp-big-num">{fx(y)}</span>
        </div>
        <div className="sp-stat">
          <span className="label">heading</span>
          <span className="sp-big-num">{h != null ? `${wrapDeg(deg(h)).toFixed(1)}°` : '—'}</span>
        </div>
      </div>
      <div className="sp-stats">
        <div className="sp-stat" title="Straight-line distance from the reset point">
          <span className="label">Moved</span>
          <span className={`v ${ref && config.expectedIn > 0 ? (close ? 'text-go' : '') : ''}`}>{fx(moved)} in</span>
        </div>
        <div className="sp-stat">
          <span className="label">dx / dy</span>
          <span className="v">
            {fx(dx)} / {fx(dy)}
          </span>
        </div>
        <div className="sp-stat">
          <span className="label">Turned</span>
          <span className="v">{fx(dh)}°</span>
        </div>
        <div className="sp-stat" title="Path length (adds up every wiggle)">
          <span className="label">Traveled</span>
          <span className="v">{fx(traveled)} in</span>
        </div>
        <div className="sp-stat">
          <span className="label">Speed</span>
          <span className="v">{fx(speed?.speed)} in/s</span>
        </div>
        <div className="sp-stat">
          <span className="label">Turn rate</span>
          <span className="v">{fx(speed?.omegaDegS, 0)}°/s</span>
        </div>
      </div>
      <div className="row" style={{ gap: 6 }}>
        <span className="hint">Expect</span>
        <NumberInput value={config.expectedIn} onChange={(v) => setConfig({ expectedIn: v })} min={0} width={70} title="Distance you push the robot (in)" />
        <span className="hint">±</span>
        <NumberInput value={config.toleranceIn} onChange={(v) => setConfig({ toleranceIn: v })} min={0} step={0.5} width={60} title="Tolerance (in)" />
        <span className="hint">in</span>
        {ref && moved != null && config.expectedIn > 0 && (
          <span className={`badge ${close ? 'ok' : 'warn'}`}>
            {close ? `✓ ${moved.toFixed(1)} in, matches` : `! ${moved.toFixed(1)} in (${(moved - config.expectedIn).toFixed(1)})`}
          </span>
        )}
        {!ref && <span className="hint">Press Reset here, push the robot along the tape, then read Moved.</span>}
      </div>
    </div>
  );
}

function OdometryWidget({ config, setConfig }: WidgetProps<OdometryConfig>) {
  return <OdometryView config={config} setConfig={setConfig} />;
}

function OdometrySettings({ config: raw, setConfig }: WidgetSettingsProps<OdometryConfig>) {
  const config = { ...ODOMETRY_DEFAULTS, ...raw };
  return (
    <div className="form-grid">
      <Row label="Pose topic" hint="Empty = the first pose topic.">
        <TopicInput value={config.poseTopic} onChange={(v) => setConfig({ poseTopic: v })} filter={(t) => t.kind === 'pose' || t.type === 'double[]'} />
      </Row>
    </div>
  );
}

export const odometryWidget: WidgetDefinition<OdometryConfig> = {
  type: 'odometry',
  name: 'Odometry',
  category: 'Robot',
  description: 'x, y, and heading with distance moved since a reset, path length, and speed (push 48 in, read about 48).',
  defaultSize: { w: 4, h: 4 },
  minSize: { w: 3, h: 3 },
  defaultConfig: (topic) => ({ ...ODOMETRY_DEFAULTS, poseTopic: topic?.kind === 'pose' ? topic.name : '' }),
  fit: (t) => (t.kind === 'pose' ? 6 : 0),
  component: OdometryWidget,
  settings: OdometrySettings,
};

