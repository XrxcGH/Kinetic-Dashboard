// Link and power: the laptop link's round trip and the robot's power on one time axis.
//   Top plot: Kinetic's own connection (robot/linkStats.ts), with dashed guides at 5, 50, and 250 ms worded after
//   ftc-docs' Driver Station ping advice (in Kinetic's words), missed pongs as ticks, and lost links as shaded spans.
//   Bottom plot: the battery and each hub's input voltage, with a dashed 9 V line (REV: 9 V or lower while code runs is
//   a brownout sign).
//   Readouts: the round trip's median and worst in the window, missed pongs, lost links, and values messages per second.
//   A Vision link row (frames per second, latency, and capture age, by role) shows only while a camera publishes them.
// The always-visible caption says what the link is: the laptop's link to Kinetic, NOT the Driver Station link.
// A short widget (under LINK_SMALL_BELOW_PX of body height) shows one plot and the one-line summary, so it never scrolls
// or squeezes two plots to a few pixels each (linkPlotsFor).
// LinkChart is the Hardware page's Link and power card body and this widget's body.  It sends nothing to the robot
// (competition mode): it reads the link record, robot/history.ts, and topics the robot already publishes (hub
// inputs appear while a Hubs card or Hub health widget asks for hub readings).
import { useMemo, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { hubTopic, resolveRoleTopic, type DeviceInfo, type TopicInfo } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useTopicValues } from '../../dashboard/widgetEnv';
import { linkStats, useRobot } from '../../robot/store';
import { batteryTopic } from '../../robot/selectors';
import { getSeries, latestTime } from '../../robot/history';
import { hubDevices } from '../../robot/hubs';
import { BROWNOUT_V } from '../../robot/powerLimits';
import { LINK_LATENCY_KEY, type LinkSummary } from '../../robot/linkStats';
import { formatNumber, leafName } from '../../lib/format';
import { navigate } from '../../lib/nav';
import { useBoxSize } from '../../components/diag/useBoxSize';
import { Row } from '../../components/pickers';
import { InlineState, Stat } from '../../components/panelKit';
import { WidgetState } from '../basic/common';
import { TimeChart, type ChartGuide, type ChartSeries, type ChartXMark } from '../basic/TimeChart';
import '../../components/panelKit.css';

const NO_DEVICES: DeviceInfo[] = [];

/** The caption every Link and power view shows, word for word. */
export const LINK_CAPTION = "Laptop link (Kinetic's own connection), not the Driver Station link";

/** The window choices, in minutes. */
export const LINK_WINDOWS_MIN = [2, 5, 10] as const;
export type LinkWindowMin = (typeof LINK_WINDOWS_MIN)[number];

/**
 * The round-trip guides.  ftc-docs' Driver Station ping advice: 5 ms or less is very good, under 50 ms is responsive,
 * and 250 ms or more for a while is poor.  The laptop link is a different link, so these are a yardstick only.
 */
export const LINK_GUIDES: ChartGuide[] = [
  { value: 5, label: '5 ms: very good', expand: true, priority: 1 },
  { value: 50, label: '50 ms: responsive', expand: true, priority: 2 },
  { value: 250, label: '250 ms: poor', color: 'var(--warn)', priority: 3 },
];

/** The 9 V line on the power plot. */
export const POWER_GUIDES: ChartGuide[] = [{ value: BROWNOUT_V, label: `${BROWNOUT_V} V: brownout sign`, color: 'var(--stop)', expand: true }];

/** The vision roles the Vision link row reads (plain strings: `visionCaptureAge` may be newer than this app). */
const VISION_ROLES = ['fps', 'latencyMs', 'visionCaptureAge'] as const;

// ------------------------------------------------------------------------------------------------ pure helpers

/**
 * The link record as chart marks, in robot seconds: each missed pong a tick, each lost link a shaded "Link lost" span
 * (open while the link is still lost).  Entries without a robot time (NaN: before the first hello) are left out.
 */
export function linkXMarks(stats: Pick<typeof linkStats, 'missedPongs' | 'outages'>): ChartXMark[] {
  const marks: ChartXMark[] = [];
  for (const o of stats.outages()) {
    if (!Number.isFinite(o.lost.robot)) continue;
    const to = o.back ? (Number.isFinite(o.back.robot) ? o.back.robot : o.lost.robot) : null;
    marks.push({ t: o.lost.robot, to, label: 'Link lost', color: 'var(--stop)', priority: 2 });
  }
  for (const m of stats.missedPongs()) {
    if (Number.isFinite(m.at.robot)) marks.push({ t: m.at.robot, color: 'var(--warn)' });
  }
  return marks;
}

/** "4 ms", "12.5 ms", or "—". */
export function latencyText(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  return ms >= 10 ? `${Math.round(ms)} ms` : `${formatNumber(Math.round(ms * 10) / 10, 1)} ms`;
}

/** Local clock time "14:02:05" for a Date.now()-style ms value. */
export function clockHMS(ms: number): string {
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
}

/** A Link and power widget body shorter than this (px) shows one plot: the round trip, or in a replay the power. */
export const LINK_SMALL_BELOW_PX = 220;

/** The plots a widget body `height` px tall shows (0: not measured yet, so both). */
export function linkPlotsFor(height: number, replay: boolean): ('link' | 'power')[] {
  if (height > 0 && height < LINK_SMALL_BELOW_PX) return [replay ? 'power' : 'link'];
  return ['link', 'power'];
}

/** The readouts as one plain sentence (the compact widget, and the screen-reader summary of both plots). */
export function summaryText(s: LinkSummary, windowMin: number): string {
  const parts = [
    s.samples ? `round trip median ${latencyText(s.medianMs)}, worst ${latencyText(s.worstMs)}` : 'no round trip measured',
    `${s.missed} missed ${s.missed === 1 ? 'reply' : 'replies'}`,
    `${s.disconnects} lost ${s.disconnects === 1 ? 'link' : 'links'}`,
  ];
  return `Last ${windowMin} minutes: ${parts.join(', ')}.`;
}

// ------------------------------------------------------------------------------------------------ hooks

/** Re-renders when the link record changes (each pong, missed pong, lost or restored link). */
function useLinkVersion(): number {
  return useSyncExternalStore(linkStats.subscribe, linkStats.version, linkStats.version);
}

/** The power plot's series: the battery, then each hub's input voltage. */
function usePowerSeries(): ChartSeries[] {
  const topics = useRobot((s) => s.topics);
  const devices = useRobot((s) => s.devices?.devices ?? NO_DEVICES);
  return useMemo(() => {
    const out: ChartSeries[] = [{ topic: batteryTopic(topics), label: 'Battery', color: 'var(--series-1)' }];
    hubDevices(devices).forEach((d, i) => {
      out.push({ topic: hubTopic(d.name, 'inputV'), label: d.name, color: `var(--series-${((i + 1) % 8) + 1})` });
    });
    return out;
  }, [topics, devices]);
}

/**
 * The power plot's top: at least 15 V, and 0.5 V over the highest battery or hub input voltage in the window, so a
 * full battery's line never rides the top edge of the plot.
 */
function powerYMax(series: readonly ChartSeries[], windowSec: number): number {
  const t0 = latestTime() - windowSec;
  let hi = -Infinity;
  for (const s of series) {
    const d = getSeries(s.topic);
    if (!d) continue;
    for (let i = d.t.length - 1; i >= 0; i--) {
      if (d.v[i] > hi) hi = d.v[i];
      if (d.t[i] < t0) break; // the value held into the window
    }
  }
  return Math.max(15, hi + 0.5);
}

interface VisionReading {
  role: (typeof VISION_ROLES)[number];
  topic: string;
  value: number;
  units: string;
}

/** The Vision link readings that a camera publishes right now (by role), or none. */
function useVisionLink(): VisionReading[] {
  const topics = useRobot((s) => s.topics);
  const names = useMemo(() => VISION_ROLES.map((r) => resolveRoleTopic(topics, r)), [topics]);
  const values = useTopicValues(names);
  const out: VisionReading[] = [];
  VISION_ROLES.forEach((role, i) => {
    const topic = names[i];
    const v = values[i];
    if (!topic || typeof v !== 'number' || !Number.isFinite(v)) return;
    const info: TopicInfo | undefined = topics[topic];
    out.push({ role, topic, value: v, units: info?.meta?.units ?? (role === 'fps' ? 'fps' : 'ms') });
  });
  return out;
}

// ------------------------------------------------------------------------------------------------ parts

const VISION_WORDS: Record<VisionReading['role'], string> = { fps: 'Frame rate', latencyMs: 'Latency', visionCaptureAge: 'Capture age' };

function VisionRow({ readings }: { readings: VisionReading[] }) {
  // "Open vision health" opens the Vision page at its Health card.
  return (
    <div className="hint" role="group" aria-label="Vision link" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 12px', minWidth: 0 }}>
      <span style={{ fontWeight: 600, color: 'var(--text)' }}>Vision link</span>
      {readings.map((r) => (
        <span key={r.role} className="mono" title={r.topic}>
          {VISION_WORDS[r.role]} {formatNumber(Math.round(r.value * 10) / 10, r.value % 1 ? 1 : 0)} {r.units}
        </span>
      ))}
      <button type="button" className="btn ghost small" onClick={() => navigate('vision', { focus: 'health' })} title="The Vision page's Health card: capture age, frame rate, and camera hints">
        Open vision health
      </button>
    </div>
  );
}

/** A plot with a small title over it; `grow` lets it share the leftover height (widget), else it is `height` tall. */
function Plot({ title, grow, height, children }: { title: string; grow?: boolean; height?: number; children: (w: number, h: number) => ReactNode }) {
  const [ref, size] = useBoxSize<HTMLDivElement>();
  const box: CSSProperties = grow ? { flex: '1 1 0', minHeight: 36, minWidth: 0 } : { height, minWidth: 0 };
  return (
    <div className="sp-col" style={{ gap: 2, minWidth: 0, ...(grow ? { flex: '1 1 0', minHeight: 56 } : null) }}>
      <span className="hint" style={{ fontSize: 12, lineHeight: 1.3 }}>
        {title}
      </span>
      <div ref={ref} style={{ position: 'relative', ...box }}>
        {size.width > 20 && size.height > 20 && children(size.width, size.height)}
      </div>
    </div>
  );
}

function Legend({ series }: { series: ChartSeries[] }) {
  return (
    <div className="hint" style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 10px', fontSize: 12, minWidth: 0 }} aria-hidden>
      {series.map((s) => (
        <span key={s.topic} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0, maxWidth: '100%' }} title={s.topic}>
          <span style={{ width: 12, height: 3, borderRadius: 2, background: s.color, flex: '0 0 auto' }} />
          <span style={{ overflowWrap: 'anywhere' }}>{s.label ?? leafName(s.topic)}</span>
        </span>
      ))}
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
        <span style={{ width: 12, borderTop: '2px dashed var(--stop)', flex: '0 0 auto' }} />
        {BROWNOUT_V} V line
      </span>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ LinkChart

export interface LinkChartProps {
  windowMin: LinkWindowMin;
  /** Widget layout: the plots share the height, the readouts are one sentence. */
  compact?: boolean;
  /** Page-style states (one row) instead of widget states. */
  page?: boolean;
}

/**
 * The laptop link and power plots, readouts, and Vision link row.  It shows its own states: nothing measured yet, and
 * a replay (the link is measured live only; a recording keeps it as the "Laptop link (ms)" series).
 */
export function LinkChart({ windowMin, compact, page }: LinkChartProps) {
  useLinkVersion();
  const status = useRobot((s) => s.status);
  const replay = useRobot((s) => s.source === 'replay');
  const power = usePowerSeries();
  const vision = useVisionLink();
  const windowSec = windowMin * 60;
  const now = performance.now();
  const summary = linkStats.summary(now, windowSec * 1000);
  const hasLink = linkStats.latencies().length > 0 || linkStats.outages().length > 0;
  const marks = linkXMarks(linkStats);
  const [boxRef, box] = useBoxSize<HTMLDivElement>();
  const plots = compact ? linkPlotsFor(box.height, replay) : linkPlotsFor(0, replay);
  const small = plots.length === 1;
  const connected = status === 'connected' && !replay;
  const live = connected || replay;

  const caption = (
    <p className="sp-note" style={{ margin: 0, fontSize: compact ? 12 : undefined, lineHeight: 1.35 }}>
      <span aria-hidden>ⓘ</span>
      <span>{LINK_CAPTION}.</span>
    </p>
  );

  if (!hasLink && !live) {
    const title = 'Waiting for the robot';
    const hint = 'Connect to the robot to see the laptop link and the robot power.';
    return (
      <div className={compact ? 'sp-col sp-fill ws-host' : 'sp-col'} style={{ gap: 8, minWidth: 0 }}>
        {caption}
        {page ? <InlineState kind="offline" title={title} hint={hint} what="its link and power" /> : <WidgetState kind="offline" title={title} hint={hint} compact />}
      </div>
    );
  }

  const linkPlot = (w: number, h: number) =>
    replay ? (
      <WidgetState
        kind="empty"
        compact
        title="Live only"
        hint="The laptop link is measured live. A recording keeps it as the Laptop link (ms) series in Logs."
      />
    ) : (
      <TimeChart
        series={[{ topic: LINK_LATENCY_KEY, label: 'Round trip', color: 'var(--accent)' }]}
        width={w}
        height={h}
        windowSec={windowSec}
        yMin={0}
        guides={LINK_GUIDES}
        xMarks={marks}
        ariaLabel={`Laptop link round trip over the last ${windowMin} minutes. ${summaryText(summary, windowMin)}`}
      />
    );
  const powerPlot = (w: number, h: number) => (
    <TimeChart
      series={power}
      width={w}
      height={h}
      windowSec={windowSec}
      yMax={powerYMax(power, windowSec)}
      guides={POWER_GUIDES}
      ariaLabel={`Battery and hub input voltage over the last ${windowMin} minutes, with the ${BROWNOUT_V} volt brownout line`}
    />
  );

  const lost = summary.lostSince && !connected && !replay;
  return (
    // A short widget shows one plot (linkPlotsFor); the scroll is only a last resort, so nothing is ever cut off.
    <div ref={compact ? boxRef : undefined} className={compact ? 'sp-col sp-fill' : 'sp-col'} style={{ gap: compact ? 6 : 10, minWidth: 0, ...(compact ? { overflowY: 'auto', overflowX: 'hidden' } : null) }}>
      {caption}
      {lost && (
        <div className="sp-warn err" role="status">
          <span aria-hidden>✕</span>
          <span>Link lost at {clockHMS(summary.lostSince!.wall)}. Kinetic keeps trying to reconnect.</span>
        </div>
      )}
      {plots.includes('link') && (
        <Plot title="Round trip (ms)" grow={compact} height={130}>
          {linkPlot}
        </Plot>
      )}
      {plots.includes('power') && (
        <Plot title="Battery and hub input (V)" grow={compact} height={130}>
          {powerPlot}
        </Plot>
      )}
      {!compact && <Legend series={power} />}
      {compact ? (
        <p className="hint" style={{ margin: 0, fontSize: 12, lineHeight: 1.35 }}>
          {replay ? 'Replay: the power plot shows the recording.' : summaryText(summary, windowMin)}
        </p>
      ) : (
        !replay && (
          <div className="sp-stats dense sp-stats-label" role="group" aria-label={`Laptop link, last ${windowMin} minutes`}>
            <Stat label="Median" title="Half of the round trips were this fast or faster">
              {latencyText(summary.medianMs)}
            </Stat>
            <Stat label="Worst">{latencyText(summary.worstMs)}</Stat>
            <Stat label="Missed replies" title="Pings with no answer within 2 seconds (dotted ticks on the plot)">
              {summary.missed}
            </Stat>
            <Stat label="Lost links" title="Times the connection dropped (shaded on the plot)">
              {summary.disconnects}
            </Stat>
            <Stat label="Values each second" title="Messages of robot values each second">
              {summary.valuesPerSec == null ? '—' : formatNumber(Math.round(summary.valuesPerSec), 0)}
            </Stat>
          </div>
        )
      )}
      {vision.length > 0 && !small && <VisionRow readings={vision} />}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ window picker

/** 2, 5, or 10 minutes, as a segmented control. */
export function LinkWindowPicker({ value, onChange }: { value: LinkWindowMin; onChange(v: LinkWindowMin): void }) {
  return (
    <div className="seg" role="group" aria-label="Time window">
      {LINK_WINDOWS_MIN.map((m) => (
        <button key={m} type="button" className={m === value ? 'active' : ''} aria-pressed={m === value} onClick={() => onChange(m)}>
          {m} min
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ widget

export interface LinkPowerConfig {
  windowMin: LinkWindowMin;
}

export const LINK_POWER_DEFAULTS: LinkPowerConfig = { windowMin: 2 };

function windowOf(v: unknown): LinkWindowMin {
  return (LINK_WINDOWS_MIN as readonly number[]).includes(v as number) ? (v as LinkWindowMin) : LINK_POWER_DEFAULTS.windowMin;
}

function LinkPowerWidget({ config }: WidgetProps<LinkPowerConfig>) {
  return <LinkChart windowMin={windowOf(config?.windowMin)} compact />;
}

function LinkPowerSettings({ config, setConfig }: WidgetSettingsProps<LinkPowerConfig>) {
  return (
    <div className="form-grid">
      <Row label="Time window">
        <LinkWindowPicker value={windowOf(config?.windowMin)} onChange={(windowMin) => setConfig({ windowMin })} />
      </Row>
    </div>
  );
}

export const linkPowerWidget: WidgetDefinition<LinkPowerConfig> = {
  type: 'linkPower',
  name: 'Link and power',
  category: 'Robot',
  description: "The laptop's link to Kinetic (round trip, missed replies, and lost links) and the battery and hub input voltage on one time axis.",
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 4, h: 3 },
  icon: 'wifi',
  defaultConfig: () => ({ ...LINK_POWER_DEFAULTS }),
  component: LinkPowerWidget,
  settings: LinkPowerSettings,
};
