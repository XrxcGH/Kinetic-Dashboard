// The radial dial, with no topic of its own: the gauge widget, the Mechanisms card, and the Robot speed card draw their
// values with it.
import { formatNumber } from '../../lib/format';
import { STATUS_GLYPH, clamp, tickLabel } from './common';
import { needleReach, needleUnder, outsideEndLabels } from './dialLayout';
import { centeredTextBox, gaugeBands, gaugeLabels, gaugeLabelsAt, gaugeStatus, gaugeValueSize, hasLimits, niceTickMarks, type GaugeLimits, type LabelBox } from './ticks';

/** An SVG path along a circle, clockwise on screen from angle a0 to a1 (radians). */
export function arcPath(cx: number, cy: number, r: number, a0: number, a1: number) {
  const p = (a: number) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M ${x0} ${y0} A ${r} ${r} 0 ${large} 1 ${x1} ${y1}`;
}

const GAUGE_START = Math.PI * 0.8;
const GAUGE_SWEEP = Math.PI * 1.4;

/** Options of a GaugeDial beyond its range: the scale, the amber and red limits, and the target notch. */
export interface GaugeDialOptions extends GaugeLimits {
  /** 'even' (absent): 21 ticks and five labels at 0, 25, 50, 75, and 100 %.  'nice': majors at 1-2-5 steps. */
  scale?: 'even' | 'nice';
  /** The target notch: a number draws it; null keeps its room while the target is not known yet; undefined: none. */
  target?: number | null;
}

export interface GaugeDialProps {
  /** The value (undefined or not finite: no data, an idle needle and "–"). */
  value: number | undefined;
  min: number;
  max: number;
  units?: string;
  precision?: number;
  options?: GaugeDialOptions;
  width: number;
  height: number;
  /** What the dial shows, for its aria-label ("VelocityTps"). */
  name?: string;
  /** Ease the needle: only when updates are at least 50 ms apart (see the motion rules). */
  smooth?: boolean;
  /**
   * Take keyboard focus: Tab stops on the dial, which shows the widget body's focus ring and is read
   * out by its aria-label (the value, units, and range).  Off where a host already focuses a wrapper around the dial
   * (a Mechanisms card), so Tab does not stop twice.
   */
  focusable?: boolean;
}

/** Ticks closer than this (px along the tick circle) are too dense: a nice scale then drops its minor ticks. */
const MIN_TICK_GAP = 4;

/** The dial spans 252 degrees with the gap at the bottom, where the value sits. */
export function GaugeDial({ value, min, max, units, precision, options = {}, width, height, name = '', smooth = true, focusable = false }: GaugeDialProps) {
  const n = value ?? NaN;
  const has = Number.isFinite(n);
  const frac = has ? clamp((n - min) / (max - min || 1), 0, 1) : 0;
  // A target notch sits outside the arc: only a dial with one gives up that room.
  const withTarget = options.target !== undefined;
  const r0 = Math.max(10, Math.min(width / 2.2, height / 1.92));
  const notch = withTarget ? clamp(r0 * 0.09, 5, 9) : 0;
  const reserve = withTarget ? notch + 3 : 0;
  const r = withTarget ? Math.max(10, Math.min((width - 2 * reserve) / 2.2, (height - reserve) / 1.92)) : r0;
  const sw = Math.max(5, r * 0.17);
  const cx = width / 2;
  const cy = reserve + (height - reserve - r * 1.92) / 2 + r * 1.09;
  const a = GAUGE_START + GAUGE_SWEEP * frac;
  const inner = r - sw / 2 - 3;
  const showTicks = r >= 30;
  const showLabels = r >= 46;
  const tickLen = Math.max(4, r * 0.08);
  const labelFont = clamp(r * 0.13, 11, 15);
  // Amber and red: the value carries the number bar's glyph ('!' or '✕') as well as the color, and the label says
  // "low" or "too low" (never color alone).
  const limited = hasLimits(options);
  const status = has ? gaugeStatus(n, options) : ({ level: 'ok', words: '' } as const);
  const numText = has ? formatNumber(n, precision) : '–';
  const glyph = status.level === 'ok' ? '' : `${STATUS_GLYPH[status.level]} `;
  const text = glyph + numText;
  const unitsFont = clamp(r * 0.14, 11, 18);
  const showUnits = !!units && r >= 34;
  const valueY0 = cy + r * (showUnits ? 0.5 : 0.58);
  // Even: five labels around the dial, or three, or the two ends.  Nice: the majors, or every other one, or the two
  // ends.  Whichever set keeps every neighbor apart (long numbers such as -1000 or 2800 on a small dial would otherwise
  // run into each other).  The value number sits between the end labels and shrinks to stay there; on a dial too
  // small for that the end labels move outside the arc (below), or give way where the card has no room there either.
  const nice = options.scale === 'nice';
  const marks = nice ? niceTickMarks(min, max) : null;
  const majors = marks ? marks.filter((m) => m.kind === 'major').map((m) => m.v) : [];
  const labelGeo = { cx, cy, lr: inner - tickLen - labelFont * 0.95, start: GAUGE_START, sweep: GAUGE_SWEEP, font: labelFont };
  const labelsFor = (avoid: LabelBox[] = []) => (nice ? gaugeLabelsAt(majors, min, max, labelGeo, avoid) : gaugeLabels(min, max, labelGeo, avoid));
  const ring = showLabels ? labelsFor() : null;
  // The number's size and the labels that give way to it are worked out for the widest value of the range (not the
  // value shown now), so the number does not change size and the end labels do not come and go as the value moves
  // ("42" to "42.125", or to "! 42" past a limit).
  const span = max - min;
  const chars = [min, max, min + span / 7, max - span / 7].reduce((m, v) => Math.max(m, formatNumber(v, precision).length + (limited ? 2 : 0)), text.length);
  const valueMax = clamp(Math.min(r * 0.36, (r * 1.25) / Math.max(1, chars * 0.6)), 12, 64);
  const valueFont = ring ? gaugeValueSize(ring, cx, valueY0, chars, valueMax, Math.max(12, valueMax * 0.5)) : valueMax;
  // The units sit under the number's line box (its descent, about 0.25 em of the mono face, then the units' ascent,
  // about 1 em of the UI face), so a large number never runs into them; a small one keeps the 1.25-line step.  Where
  // that would push the units past the bottom of a short dial, the pair moves up a little (never onto the hub).
  const unitsStep = Math.max(unitsFont * 1.25, valueFont * 0.26 + unitsFont + 1);
  const lift = showUnits ? clamp(valueY0 + unitsStep + unitsFont * 0.25 + 1 - height, 0, r * 0.12) : 0;
  const valueY = valueY0 - lift;
  const unitsY = valueY + unitsStep;
  // On a dial too short for the units even after that lift (a Mechanisms card at 66 px), the units line is left out
  // rather than cut at the bottom; the dial's label still says them.
  const unitsDrawn = showUnits && unitsY + unitsFont * 0.25 + 1 <= height;
  const valueBoxes = [centeredTextBox(cx, valueY, chars, valueFont), ...(showUnits ? [centeredTextBox(cx, unitsY, units!.length, unitsFont)] : [])];
  const inside = ring ? labelsFor(valueBoxes) : null;
  // Where the number leaves no room for the end labels inside the dial (a small dial: the Speed card, a Mechanisms
  // card), they move outside the arc, beside its round caps, when the card has the room there.  The range then stays
  // on the dial and the number keeps its size.
  const dialLabels = (() => {
    if (!inside) return null;
    const last = inside.placed.length - 1;
    if (last < 1 || (inside.shown.includes(0) && inside.shown.includes(last))) return inside;
    const kept = inside.shown.filter((i) => i !== 0 && i !== last);
    const ends = outsideEndLabels(
      inside.placed[0].text,
      inside.placed[last].text,
      // A target notch at either end of the range sits just outside the cap, so a dial with one keeps that room too
      // (its corners reach 1.17 notch lengths out), whatever the target is now: the labels do not come and go.
      { cx, cy, r, sw, start: GAUGE_START, end: GAUGE_START + GAUGE_SWEEP, width, height, font: labelFont, clear: withTarget ? notch * 1.2 : 0 },
      [...valueBoxes, ...kept.map((i) => inside.placed[i].box)],
    );
    if (!ends) return inside;
    const placed = [...inside.placed];
    placed[0] = ends[0];
    placed[last] = ends[1];
    return { placed, shown: [0, ...kept, last] };
  })();
  // The needle ends before the scale's labels, so it never crosses one.  Where that would leave a stub (wide labels on
  // a small dial) it keeps its length and passes under them.
  const needleFull = inner - (showTicks ? tickLen * 0.4 : 0);
  const labelReach = dialLabels ? needleReach(cx, cy, dialLabels.shown.map((i) => dialLabels.placed[i].box)) : Infinity;
  const needleLen = labelReach >= r * 0.4 ? Math.min(needleFull, labelReach) : needleFull;
  const needleR = needleUnder(cx, cy, a, needleLen, centeredTextBox(cx, valueY, text.length, valueFont), r * 0.15);
  // A nice scale keeps its minor ticks only while they stay apart.
  const shownMarks = (() => {
    if (!marks) return null;
    let gap = Infinity;
    for (let k = 1; k < marks.length; k++) if (marks[k].kind === 'minor' || marks[k - 1].kind === 'minor') gap = Math.min(gap, Math.abs(marks[k].f - marks[k - 1].f) * inner * GAUGE_SWEEP);
    return gap >= MIN_TICK_GAP ? marks : marks.filter((m) => m.kind !== 'minor');
  })();
  const bands = gaugeBands(min, max, options);
  const stripe = Math.max(2, sw * 0.3);
  const target = options.target;
  const tf = target != null && Number.isFinite(target) ? clamp((target - min) / (max - min || 1), 0, 1) : null;
  const angleOf = (f: number) => GAUGE_START + GAUGE_SWEEP * f;
  // A tick at angle `ta` (radians).
  const tick = (ta: number, major: boolean, key: string | number) => {
    const len = major ? tickLen : tickLen * 0.5;
    return (
      <line
        key={key}
        className={major ? 'bw-dial-tick major' : 'bw-dial-tick'}
        x1={cx + inner * Math.cos(ta)}
        y1={cy + inner * Math.sin(ta)}
        x2={cx + (inner - len) * Math.cos(ta)}
        y2={cy + (inner - len) * Math.sin(ta)}
      />
    );
  };
  const notchPath = (() => {
    if (tf == null) return null;
    const ta = angleOf(tf);
    const r1 = r + sw / 2;
    const r2 = r1 + notch;
    const hw = notch * 0.6;
    const [c, s] = [Math.cos(ta), Math.sin(ta)];
    return `M ${cx + r1 * c} ${cy + r1 * s} L ${cx + r2 * c - hw * s} ${cy + r2 * s + hw * c} L ${cx + r2 * c + hw * s} ${cy + r2 * s - hw * c} Z`;
  })();
  const valueWords = has ? `${numText}${units ? ` ${units}` : ''}${status.words ? `, ${status.words}` : ''}` : 'no data';
  const targetWords = tf != null ? `, target ${formatNumber(target as number, precision)}` : '';
  return (
    <svg
      className="bw-dial"
      width={width}
      height={height}
      role="img"
      tabIndex={focusable ? 0 : undefined}
      aria-label={`${name ? `${name}: ` : ''}${valueWords}${targetWords}, range ${tickLabel(min)} to ${tickLabel(max)}`}
    >
      <path className="bw-dial-track" d={arcPath(cx, cy, r, GAUGE_START, GAUGE_START + GAUGE_SWEEP)} strokeWidth={sw} />
      {bands.map((b, i) => (
        <path key={`band${i}`} d={arcPath(cx, cy, r, angleOf(b.f0), angleOf(b.f1))} strokeWidth={sw} style={{ fill: 'none', stroke: b.level === 'err' ? 'var(--stop-soft)' : 'var(--warn-soft)' }} />
      ))}
      {has && frac > 0.002 && <path className="bw-dial-value" d={arcPath(cx, cy, r, GAUGE_START, a)} strokeWidth={sw} />}
      {/* A solid stripe on the inner edge of each band keeps it visible (3:1) under the value arc too. */}
      {bands.map((b, i) => (
        <path
          key={`edge${i}`}
          d={arcPath(cx, cy, r - sw / 2 + stripe / 2, angleOf(b.f0), angleOf(b.f1))}
          strokeWidth={stripe}
          style={{ fill: 'none', stroke: b.level === 'err' ? 'var(--stop)' : 'var(--warn)' }}
        />
      ))}
      {showTicks && !shownMarks && Array.from({ length: 21 }, (_, i) => tick(GAUGE_START + (GAUGE_SWEEP * i) / 20, i % 5 === 0, i))}
      {showTicks && shownMarks && shownMarks.map((m, i) => tick(angleOf(m.f), m.kind === 'major', i))}
      {notchPath && <path className="bw-dial-target" d={notchPath} />}
      <g className={`bw-needle ${smooth ? 'smooth' : ''} ${has ? '' : 'idle'}`} style={{ transform: `rotate(${(a * 180) / Math.PI}deg)`, transformOrigin: `${cx}px ${cy}px` }}>
        <line x1={cx + r * 0.12} y1={cy} x2={cx + needleR} y2={cy} strokeWidth={Math.max(2.5, r * 0.05)} />
      </g>
      <circle className="bw-dial-hub" cx={cx} cy={cy} r={Math.max(3.5, r * 0.085)} />
      {/* The scale's labels, the number, and the units have a halo in the card color (basic.css .bw-dial-halo), so a
          needle that reaches them passes under them and never runs through the digits. */}
      {dialLabels &&
        dialLabels.shown.map((i) => {
          const l = dialLabels.placed[i];
          return (
            <text key={i} className="bw-dial-label bw-dial-halo mono" x={l.x} y={l.y} fontSize={labelFont} strokeWidth={Math.max(3, labelFont * 0.3)} textAnchor="middle" dominantBaseline="central">
              {l.text}
            </text>
          );
        })}
      <text className="bw-dial-number bw-dial-halo mono" x={cx} y={valueY} textAnchor="middle" fontSize={valueFont} strokeWidth={Math.max(3, valueFont * 0.24)}>
        {glyph && <tspan style={{ fill: status.level === 'err' ? 'var(--stop)' : 'var(--warn)' }}>{glyph}</tspan>}
        {numText}
      </text>
      {unitsDrawn && (
        <text className="bw-dial-units bw-dial-halo" x={cx} y={unitsY} textAnchor="middle" fontSize={unitsFont} strokeWidth={Math.max(3, unitsFont * 0.3)}>
          {units}
        </text>
      )}
    </svg>
  );
}
