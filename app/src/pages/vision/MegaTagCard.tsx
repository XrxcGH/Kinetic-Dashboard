// The Vision page's MegaTag card: a field mini-map with the MegaTag 1,
// MegaTag 2, odometry, and (when the robot has one) fused poses, each with a text label and its own marker shape, and a
// time chart of each pose's position error against odometry.  It says "MegaTag 2 needs the robot heading every frame"
// when MegaTag 2 is missing while MegaTag 1 publishes.  With no camera pose from the robot (for example robot code that
// aims from tx and ty alone), the card says why and what sends one, with Show me how (slotHelp.ts CARD_HELP.megaTag,
// megaTag.ts megaTagEmptyState).  The topics, frames, the stale rule, and the error math live in
// megaTag.ts (pure); the error lines are laptop series in robot/history.ts, added while the card is on screen.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ANY_VALUES } from '../../robot/contact';
import { useOldSince } from '../../robot/selectors';
import { robotNowMs, useRobot } from '../../robot/store';
import { pushSample } from '../../robot/history';
import { useThrottledRobot } from '../../dashboard/widgetEnv';
import { useFieldDefaults } from '../../lib/season';
import { useBoxSize } from '../../components/diag/useBoxSize';
import { InlineState, PanelCard } from '../../components/panelKit';
import { Callout } from '../../components/pageKit';
import { SlotHelpDialog } from '../../dashboard/SlotHelpDialog';
import { TimeChart, type ChartSeries } from '../../widgets/basic/TimeChart';
import { fieldSizeOf, resolveFieldConfig, tilesOf } from '../../widgets/special/fieldConfig';
import {
  ERROR_SERIES,
  LABEL_BASELINE,
  MEGATAG_STALE_MS,
  SLOT_SHORT,
  megaTagEmptyState,
  megaTagTopics,
  combinedMapLabel,
  newErrorSamples,
  placeMapLabels,
  poseStateText,
  readMegaTag,
  type MegaTagReading,
  type PlacedLabel,
  type PoseReading,
  type PoseSlot,
} from './megaTag';
import { drawable, fixed } from '../../lib/num';
import { HeadingWarning, useHeadingNotTaken } from './HeadingWarning';
import '../../components/panelKit.css';
import '../../components/pageKit.css';
import './megatag.css';

/** The error chart's time window (s) and height (px). */
const CHART_SECONDS = 30;
const CHART_H = 170;
/** The "Near the robot" map: at least this many inches on a side (2 ft), centered on odometry, and wider when a pose
 *  would fall off it (up to the whole field). */
const NEAR_IN = 24;
/** The largest map (px). */
const MAP_MAX = 440;

/** Line color of each slot (theme series tokens: both themes keep 3:1 on the card). */
const SLOT_COLOR: Record<PoseSlot, string> = {
  odometry: 'var(--text)',
  mt2: 'var(--series-2)',
  mt1: 'var(--series-3)',
  vision: 'var(--series-6)',
  fused: 'var(--series-1)',
};
/** The chart line of each slot: the non-color cue next to the label. */
const SLOT_LINE: Record<Exclude<PoseSlot, 'odometry'>, 'solid' | 'dashed' | 'stepped'> = {
  mt2: 'solid',
  mt1: 'dashed',
  vision: 'solid',
  fused: 'stepped',
};
const LINE_WORD = { solid: 'solid line', dashed: 'dashed line', stepped: 'stepped line' } as const;
const SHAPE_WORD: Record<PoseSlot, string> = { odometry: 'circle', mt2: 'square', mt1: 'triangle', vision: 'cross', fused: 'diamond' };

/** A marker shape centered on (0, 0) with radius r, pointing along +x (the heading). */
function ShapePath({ slot, r, stale, color }: { slot: PoseSlot; r: number; stale: boolean; color: string }) {
  const common = {
    stroke: color,
    strokeWidth: 2,
    fill: stale ? 'none' : color,
    fillOpacity: stale ? 0 : 0.28,
    strokeDasharray: stale ? '3 2' : undefined,
  };
  if (slot === 'odometry') return <circle r={r} {...common} />;
  if (slot === 'mt2') return <rect x={-r * 0.85} y={-r * 0.85} width={r * 1.7} height={r * 1.7} {...common} />;
  if (slot === 'mt1') return <polygon points={`${r},0 ${-r * 0.75},${-r * 0.85} ${-r * 0.75},${r * 0.85}`} {...common} />;
  if (slot === 'fused') return <polygon points={`${r},0 0,${-r} ${-r},0 0,${r}`} {...common} />;
  const t = r * 0.38;
  return <polygon points={`${t},${-r} ${t},${-t} ${r},${-t} ${r},${t} ${t},${t} ${t},${r} ${-t},${r} ${-t},${t} ${-r},${t} ${-r},${-t} ${-t},${-t} ${-t},${-r}`} {...common} />;
}

/** The legend glyph of a slot (16 px). */
function ShapeGlyph({ slot, stale }: { slot: PoseSlot; stale: boolean }) {
  return (
    <svg className="mt-glyph" width="16" height="16" viewBox="-8 -8 16 16" aria-hidden focusable="false">
      <ShapePath slot={slot} r={6} stale={stale} color={SLOT_COLOR[slot]} />
    </svg>
  );
}

/** The chart line glyph of a slot (22 x 10 px). */
function LineGlyph({ slot }: { slot: Exclude<PoseSlot, 'odometry'> }) {
  const kind = SLOT_LINE[slot];
  const color = SLOT_COLOR[slot];
  return (
    <svg className="mt-line" width="22" height="10" viewBox="0 0 22 10" aria-hidden focusable="false">
      {kind === 'stepped' ? (
        <polyline points="1,8 8,8 8,2 15,2 15,8 21,8" fill="none" stroke={color} strokeWidth="2" />
      ) : (
        <line x1="1" y1="5" x2="21" y2="5" stroke={color} strokeWidth="2" strokeDasharray={kind === 'dashed' ? '5 3' : undefined} />
      )}
    </svg>
  );
}

// The first direction each slot's map label tries (placeMapLabels: 0 = right, 1 = up right, ... 7 = down right).
const LABEL_PREFER: Record<PoseSlot, number> = { mt2: 1, mt1: 3, vision: 0, odometry: 7, fused: 5 };

function MegaTagMap({ reading, S, tiles, near }: { reading: MegaTagReading; S: number; tiles: number; near: boolean }) {
  const [ref, size] = useBoxSize<HTMLDivElement>();
  const side = Math.max(120, Math.min(MAP_MAX, Math.floor(size.width)));
  const drawn = [...reading.poses.filter((p) => p.pose), ...(reading.odometry?.pose ? [reading.odometry] : [])];
  // The shown square in Pedro inches (x right, y up): near the robot, or the whole field with a small margin.
  const center = reading.odometry?.pose ?? drawn[0]?.pose ?? null;
  let nearW = NEAR_IN;
  if (center) for (const p of drawn) nearW = Math.max(nearW, 2 * Math.max(Math.abs(p.pose![0] - center[0]), Math.abs(p.pose![1] - center[1])) + 8);
  nearW = Math.min(nearW, S * 1.08);
  const box = near && center ? { x0: center[0] - nearW / 2, y1: center[1] + nearW / 2, w: nearW } : { x0: -S * 0.04, y1: S * 1.04, w: S * 1.08 };
  const scale = side / box.w; // px per inch
  // Everything is drawn in CSS px (text keeps its real size): Pedro -> px, y down.
  const px = (x: number, y: number): [number, number] => [drawable((x - box.x0) * scale), drawable((box.y1 - y) * scale)];
  const [fx0, fy0] = px(0, S);
  const fieldW = S * scale;
  const lines: number[] = [];
  for (let i = 1; i < tiles; i++) lines.push((S * i) / tiles);
  const at = drawn.map((p) => px(p.pose![0], p.pose![1]));
  // Poses within an inch of each other share one label, on the last drawn (odometry when there is one).
  const combined = combinedMapLabel(drawn.map((p) => p.pose!));
  const words = drawn.map((p, i) => (combined ? (i === drawn.length - 1 ? combined : '') : `${SLOT_SHORT[p.slot]}${p.leftover ? ' (old)' : ''}`));
  // Labels clear of every marker and of each other (about 7.5 px per character of 12 px semibold text).  A combined
  // label is placed first, so it keeps clear of every marker; the others have none.
  const order = combined ? [drawn.length - 1, ...drawn.map((_, i) => i).slice(0, -1)] : drawn.map((_, i) => i);
  const placedInOrder = placeMapLabels(
    order.map((i) => ({ x: at[i][0], y: at[i][1], w: words[i] ? Math.ceil(words[i].length * 7.5) + 2 : 0, prefer: combined ? 1 : LABEL_PREFER[drawn[i].slot] })),
    side,
  );
  const spots: (PlacedLabel | null)[] = drawn.map(() => null);
  order.forEach((i, k) => {
    if (words[i]) spots[i] = placedInOrder[k];
  });
  const summary = drawn
    .map((p) => `${p.label} (${SHAPE_WORD[p.slot]})${p.errorIn != null ? `, ${fixed(p.errorIn, 1)} in from odometry` : ''}${p.state === 'stale' ? `, ${poseStateText(p).toLowerCase()}` : ''}`)
    .join('; ');

  return (
    <div ref={ref} className="mt-map-box">
      {size.width > 0 && (
        <svg
          className="mt-map"
          width={side}
          height={side}
          viewBox={`0 0 ${side} ${side}`}
          role="img"
          aria-label={`${near ? 'Map near the robot' : 'Field map'}: ${summary || 'no pose to draw yet'}`}
        >
          <rect x={fx0} y={fy0} width={fieldW} height={fieldW} className="mt-field" />
          {lines.map((v) => (
            <g key={v} className="mt-tile">
              <line x1={fx0 + v * scale} y1={fy0} x2={fx0 + v * scale} y2={fy0 + fieldW} />
              <line x1={fx0} y1={fy0 + v * scale} x2={fx0 + fieldW} y2={fy0 + v * scale} />
            </g>
          ))}
          {drawn.map((p, i) => {
            const [X, Y] = at[i];
            const h = p.pose![2];
            const r = 7;
            const stale = p.state === 'stale';
            const color = SLOT_COLOR[p.slot];
            const spot = spots[i];
            return (
              <g key={p.topic} className={stale ? 'mt-stale' : undefined}>
                <g transform={`translate(${X} ${Y}) rotate(${(-(h % (2 * Math.PI)) * 180) / Math.PI})`}>
                  <ShapePath slot={p.slot} r={r} stale={stale} color={color} />
                  <line x1={0} y1={0} x2={r * 1.9} y2={0} stroke={color} strokeWidth={2} />
                </g>
                {spot && (
                  <text x={spot.left} y={spot.top + LABEL_BASELINE} className="mt-label">
                    {words[i]}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

function ErrorChart({ series }: { series: ChartSeries[] }) {
  const [ref, size] = useBoxSize<HTMLDivElement>();
  return (
    <div ref={ref} className="mt-chart">
      {size.width > 40 && (
        <TimeChart
          series={series}
          width={size.width}
          height={CHART_H}
          windowSec={CHART_SECONDS}
          yMin={0}
          zeroLine
          ariaLabel={`Position error against odometry in inches, over the last ${CHART_SECONDS} seconds: ${series.map((s) => s.label).join(', ')}`}
        />
      )}
    </div>
  );
}

function stateIcon(p: PoseReading): string {
  if (p.state === 'fresh') return '✓';
  if (p.state === 'stale') return '⚠';
  return '✕';
}

/**
 * A topic name that wraps after each "/" when the row is narrow ("Field/" then "Limelight MT1"), and anywhere inside a
 * part longer than the row, so it never clips.
 */
function TopicName({ name }: { name: string }) {
  const parts = name.split('/');
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {part}
          {i < parts.length - 1 && (
            <>
              /<wbr />
            </>
          )}
        </Fragment>
      ))}
    </>
  );
}

function LegendRow({ p }: { p: PoseReading }) {
  const stale = p.state === 'stale';
  return (
    <li className="mt-row">
      <span className="mt-glyphs">
        <ShapeGlyph slot={p.slot} stale={stale} />
        {p.slot !== 'odometry' && !p.leftover ? <LineGlyph slot={p.slot} /> : <span className="mt-line" aria-hidden />}
      </span>
      <span className="mt-name">
        <span className="mt-label-text">
          {p.label}
          {p.leftover ? ' (old topic)' : ''}
          <span className="sp-sr-only">
            {`, ${SHAPE_WORD[p.slot]} on the map`}
            {p.slot !== 'odometry' && !p.leftover ? `, ${LINE_WORD[SLOT_LINE[p.slot]]} on the chart` : ''}
          </span>
        </span>
        <span className="mono muted mt-topic" title={p.topic}>
          <TopicName name={p.topic} />
        </span>
      </span>
      <span className={`mt-state ${p.state}`}>
        <span aria-hidden>{stateIcon(p)}</span> {poseStateText(p)}
      </span>
      <span className="mono mt-err">{p.errorIn != null ? `${fixed(p.errorIn, 1)} in` : '—'}</span>
    </li>
  );
}

/** A compact key of what the card shows, so it re-renders only when that changes. */
function readingKey(r: MegaTagReading): string {
  const one = (p: PoseReading | undefined) =>
    p ? `${p.topic}|${p.slot}|${p.label}|${p.state}|${p.why ?? ''}|${p.pose ? p.pose.map((v) => v.toFixed(1)).join(',') : '-'}|${p.errorIn?.toFixed(1) ?? '-'}|${p.ageMs != null ? Math.round(p.ageMs / 100) : '-'}` : '';
  return `${one(r.odometry)};${r.poses.map(one).join(';')};${r.mt2Missing}`;
}

export default function MegaTagCard() {
  const topics = useRobot((s) => s.topics);
  const found = useMemo(() => megaTagTopics(topics), [topics]);
  const appDefaults = useFieldDefaults();
  const field = useMemo(() => resolveFieldConfig({}, appDefaults), [appDefaults]);
  const S = fieldSizeOf(field);
  const tiles = tilesOf(field);
  const frame = field.frame;
  const [near, setNear] = useState(true);
  const [help, setHelp] = useState(false);
  const headingOld = useHeadingNotTaken();

  const read = useRef((s: Parameters<typeof readMegaTag>[0]) => readMegaTag(s, found, robotNowMs(), frame, S));
  read.current = (s) => readMegaTag(s, found, robotNowMs(), frame, S);
  const live = useThrottledRobot((s) => read.current(s), (a, b) => readingKey(a) === readingKey(b));
  // After the connection is lost nothing changes in the store, so the stale rule needs its own clock.
  const old = useOldSince([ANY_VALUES]) != null;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!old) return;
    const id = window.setInterval(() => setTick((n) => (n + 1) % 1_000_000), 500);
    return () => window.clearInterval(id);
  }, [old]);
  const reading = old ? read.current(useRobot.getState()) : live;

  // The error lines: one sample per new camera pose value, timed at that value (laptop series, robot clock).
  const pushed = useRef(new Map<string, number>());
  useEffect(() => {
    let lastTs: unknown = null;
    const add = (s: Parameters<typeof readMegaTag>[0]) => {
      // Only a new value can add a sample (the store also changes for status, topics, and logs).
      if (s.valueTs === lastTs) return;
      lastTs = s.valueTs;
      for (const e of newErrorSamples(read.current(s), pushed.current)) pushSample(e.series, e.tSec, e.value, false);
    };
    add(useRobot.getState());
    return useRobot.subscribe(add);
  }, []);

  const hasCamera = !!found.main || found.alts.length > 0;
  // The page shows this card for a connected robot with a Limelight (VisionSources.limelight), and after the connection
  // is lost while a camera pose stays.
  let body;
  if (!hasCamera) {
    // No camera pose: say why (a robot that aims from tx and ty alone sends none) and what sends one.
    const empty = megaTagEmptyState(topics);
    body = (
      <div className="mt-empty" data-mt="empty" data-aim-only={empty.aimOnly ? '1' : undefined}>
        <InlineState kind={empty.aimOnly ? 'missing' : 'waiting'} icon="camera" title={empty.title} hint={empty.hint} />
        <button type="button" className="btn small" onClick={() => setHelp(true)} aria-label="Show me how to send the camera's field pose">
          Show me how
        </button>
        {help && <SlotHelpDialog help="megaTag" onClose={() => setHelp(false)} />}
      </div>
    );
  } else {
    const lines = reading.poses.filter((p): p is PoseReading & { slot: Exclude<PoseSlot, 'odometry'> } => p.slot !== 'odometry' && !p.leftover);
    const seen = new Set<string>();
    const series: ChartSeries[] = [];
    for (const p of lines) {
      const topic = ERROR_SERIES[p.slot];
      if (seen.has(topic)) continue;
      seen.add(topic);
      series.push({ topic, label: p.label, color: SLOT_COLOR[p.slot], dashed: SLOT_LINE[p.slot] === 'dashed', stepped: SLOT_LINE[p.slot] === 'stepped' });
    }
    const rows = [...(reading.odometry ? [reading.odometry] : []), ...reading.poses];
    // "Near the robot" centers on odometry: without one, the whole field.
    const canNear = !!reading.odometry?.pose;
    const nearOn = near && canNear;
    body = (
      <div className="mt-body">
        {headingOld && <HeadingWarning />}
        {reading.mt2Missing && !headingOld && (
          <Callout kind="warn" role="status">
            <strong>MegaTag 2 needs the robot heading every frame.</strong> MegaTag 1 publishes, but MegaTag 2 is missing.
            Send the robot heading to the Limelight every loop (KineticAdapters.limelightHeading) before reading its result. This
            call needs robot library 1.9.36 or newer: update the library on Code &amp; Deploy.
          </Callout>
        )}
        <div className="mt-grid">
          <div className="mt-col">
            <div className="mt-view" role="group" aria-label="Map view">
              <button type="button" className={`btn small ${nearOn ? '' : 'ghost'}`} aria-pressed={nearOn} onClick={() => setNear(true)} disabled={!canNear}>
                {nearOn && <span aria-hidden>✓</span>}
                Near the robot
              </button>
              <button type="button" className={`btn small ${!nearOn ? '' : 'ghost'}`} aria-pressed={!nearOn} onClick={() => setNear(false)}>
                {!nearOn && <span aria-hidden>✓</span>}
                Whole field
              </button>
            </div>
            <MegaTagMap reading={reading} S={S} tiles={tiles} near={nearOn} />
          </div>
          <div className="mt-col">
            <h3 className="mt-title">Position error against odometry (in)</h3>
            {!reading.odometry ? (
              <p className="hint mt-note">No odometry pose on this robot, so there is no error to chart.</p>
            ) : series.length ? (
              <ErrorChart series={series} />
            ) : (
              <p className="hint mt-note">No camera pose to compare yet.</p>
            )}
            <ul className="mt-legend" aria-label="Poses">
              {rows.map((p) => (
                <LegendRow key={p.topic} p={p} />
              ))}
            </ul>
            <p className="hint mt-note">
              A camera pose is drawn stale (dashed and hollow) when its camera sees no target, its capture age reaches {MEGATAG_STALE_MS / 1000} s, or it has not
              had a new value for {MEGATAG_STALE_MS / 1000}&nbsp;s, as with the old topic left behind when the robot code switches MegaTag.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <PanelCard icon="route" title="MegaTag and odometry" className="vp-card">
      {body}
    </PanelCard>
  );
}
