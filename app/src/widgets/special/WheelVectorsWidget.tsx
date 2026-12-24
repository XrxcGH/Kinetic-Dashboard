// Wheel vectors widget (the AdvantageScope Swerve tab idea for FTC drives): what
// the code asks each drive wheel for (commanded, role wheelPower) against what each wheel really does (measured, role
// wheelVelocity), drawn on a robot outline from the KineticDrive leaves (API-DESIGN §6.8).  Mecanum: each wheel's arrow
// points along the direction its 45 degree rollers push the robot; tank: one arrow per side.  Four wheels are drawn as
// mecanum unless the robot code declares an X-drive, a tank, or a swerve drive (a swerve drive has no resultant: its
// module angles are not known).  The chassis resultant
// (forward, left, and turn, from the wheels) is an arrow from the center and a small table.  Commanded is a solid line
// with a filled head and Measured a dashed line with an open head, each named in the text legend, so the two never
// differ by color alone.  A wheel that keeps turning against its command gets a mark and a "risk of a reversed motor"
// hint (never a verdict).  A robot that sends wheel powers but no wheel speed gets the power mode: the commanded arrows
// alone, centered on each wheel, one legend row, the Commanded column only, and a note that says why (vectorMode); the
// card switches back as soon as a measured value arrives.  Wheels are found by role first and then through the hardware monitor, like the Mecanum card
// (wheelVectors.ts, which uses mecanumTopics.ts read-only).  Reduced motion: nothing here animates; the drawing only
// redraws at the widget's update period.  It sends nothing to the robot (competition mode).
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { roleMetaOf } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps } from '../../dashboard/types';
import { useTopicValues } from '../../dashboard/widgetEnv';
import { useElementSize } from '../../lib/canvas';
import { useRobot } from '../../robot/store';
import { useRobotLive } from '../../robot/selectors';
import { useNamesWithPrefix } from '../../robot/discover';
import { groupHwNames, HW_PREFIX, useHwMonitor } from '../../robot/hw';
import { WidgetState } from '../basic/common';
import { formatNumber } from '../../lib/format';
import { num } from '../../lib/num';
import { declaredDriveType, extraDriveMotors, extraMotorsText } from './mecanumTopics';
import {
  capital,
  chassisResultant,
  growLargest,
  missingNote,
  POWER_ONLY_ADVICE,
  POWER_ONLY_NOTE,
  resultantText,
  reversedAdvice,
  reversedHint,
  reversedWheels,
  scaleValues,
  sustain,
  SWERVE_NOTE,
  vectorMode,
  velocityScale,
  wheelName,
  wheelsOf,
  wheelVector,
  wheelVectorTopics,
  type DriveKind,
  type WheelId,
  type WheelValues,
} from './wheelVectors';
import '../../components/panelKit.css';
import './mecanum.css';

// Drawing geometry (SVG user units; the picture scales with the card).  Screen up = robot forward, screen right =
// robot right (so screen x = -robot y).
const VB_W = 300;
const VB_H = 240;
const CX = VB_W / 2;
const CY = VB_H / 2;
const MEC_POS: Record<string, [number, number]> = { fl: [96, 74], fr: [204, 74], bl: [96, 166], br: [204, 166] };
const TANK_POS: Record<string, [number, number]> = { l: [81, CY], r: [219, CY] };
/** The two arrows of one wheel sit this far either side of the wheel's axis (user units), so they never hide each other. */
const SPLIT = 4;
/** Arrow length (user units) of a wheel at full power or full measured speed. */
const WHEEL_LEN: Record<DriveKind, number> = { mecanum: 44, xDrive: 44, tank: 72, fourTank: 44, swerve: 44 };
const DRIVE_NAME: Record<DriveKind, string> = { mecanum: 'Mecanum drive', xDrive: 'X-drive', tank: 'Tank drive', fourTank: 'Tank drive', swerve: 'Swerve drive' };
/** Arrow length of the chassis resultant at 1. */
const CHASSIS_LEN = 58;
// Roller direction seen from above (the four wheels draw an X): 1 = "\", -1 = "/".  Same picture as the Mecanum card.
const ROLLER: Record<string, 1 | -1> = { fl: 1, fr: -1, bl: -1, br: 1 };

const CMD_COLOR = 'var(--accent, #b79ce0)';
const MEAS_COLOR = 'var(--text, #f5f1fb)';
const DASH = '7 5';

/** The drive picture (this card's and the Mecanum card's), `vbW` user units wide: its text knows how small it is drawn. */
export function DrivePicture({ vbX = 0, vbW = VB_W, label, children }: { vbX?: number; vbW?: number; label: string; children: ReactNode }) {
  const [ref, { width, height }] = useElementSize<HTMLDivElement>();
  const scale = Math.min(width / vbW, height / VB_H);
  return (
    <div ref={ref} className="sp-mec-pic" style={{ '--units-per-px': scale > 0 ? 1 / scale : 1 } as CSSProperties}>
      <svg viewBox={`${vbX} 0 ${vbW} ${VB_H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={label}>
        {children}
      </svg>
    </div>
  );
}

/** Arrow head (a triangle) with its tip at (x, y) pointing along the unit vector (ux, uy). */
function headPoints(x: number, y: number, ux: number, uy: number, len: number, half: number): string {
  const bx = x - ux * len;
  const by = y - uy * len;
  return `${x},${y} ${bx - uy * half},${by + ux * half} ${bx + uy * half},${by - ux * half}`;
}

/**
 * One arrow from (x, y) along the screen vector (dx, dy).  Commanded: solid line, filled head.  Measured: dashed line,
 * open head (outlined only).  Nothing for an arrow shorter than 3 units.
 */
function Arrow({ x, y, dx, dy, measured, width }: { x: number; y: number; dx: number; dy: number; measured: boolean; width: number }) {
  const len = Math.hypot(dx, dy);
  if (len < 3) return null;
  const ux = dx / len;
  const uy = dy / len;
  const head = Math.min(13, len * 0.6);
  const half = Math.max(5, head * 0.62);
  const color = measured ? MEAS_COLOR : CMD_COLOR;
  return (
    <g>
      <line
        x1={x}
        y1={y}
        x2={x + dx - ux * head * 0.8}
        y2={y + dy - uy * head * 0.8}
        stroke={color}
        strokeWidth={width}
        strokeLinecap={measured ? 'butt' : 'round'}
        strokeDasharray={measured ? DASH : undefined}
      />
      <polygon
        points={headPoints(x + dx, y + dy, ux, uy, head, half)}
        fill={measured ? 'var(--panel, #1f1832)' : color}
        stroke={color}
        strokeWidth={measured ? 2 : 1.5}
        strokeLinejoin="round"
      />
    </g>
  );
}

/** A robot-frame vector (x forward, y left) on the screen (up forward, right right). */
function toScreen(v: { x: number; y: number }, len: number): [number, number] {
  return [-v.y * len, -v.x * len];
}

/** "1234 ticks/s", "-12.5 in/s", or "0.42" (no units known), for the legend and the readouts. */
function speedText(v: number, units: string | undefined): string {
  const a = Math.abs(v);
  const digits = a >= 100 ? 0 : a >= 10 ? 1 : 2;
  return `${formatNumber(v, digits)}${units ? ` ${units}` : ''}`;
}

const legendRow: CSSProperties = { display: 'flex', gap: 6, alignItems: 'flex-start', minWidth: 0 };
const legendText: CSSProperties = { minWidth: 0, overflowWrap: 'anywhere' };

/** A short line sample for the legend, in the arrow's own style. */
function LineSample({ measured }: { measured: boolean }) {
  return (
    <svg width={26} height={10} viewBox="0 0 26 10" aria-hidden style={{ flex: 'none', marginTop: 4 }}>
      <line
        x1={1}
        y1={5}
        x2={25}
        y2={5}
        stroke={measured ? MEAS_COLOR : CMD_COLOR}
        strokeWidth={measured ? 2.5 : 3.5}
        strokeDasharray={measured ? '5 3' : undefined}
        strokeLinecap={measured ? 'butt' : 'round'}
      />
    </svg>
  );
}

const cellStyle: CSSProperties = { padding: '1px 3px', textAlign: 'right', fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' };
const headStyle: CSSProperties = { padding: '1px 3px', textAlign: 'right', fontWeight: 600, color: 'var(--muted, #aa9fc2)', whiteSpace: 'nowrap' };

type Resultant = ReturnType<typeof chassisResultant>;

/** The chassis resultant as a small table: one row per component, Commanded and Measured side by side (narrow enough
 * for the 4-column card). */
function ResultantTable({ commanded, measured, powerOnly }: { commanded: Resultant; measured: Resultant; powerOnly: boolean }) {
  const rows: { label: string; title?: string; pick(r: NonNullable<Resultant>): number }[] = [
    { label: 'Forward', pick: (r) => r.vx },
    { label: 'Left', title: 'Positive = to the left', pick: (r) => r.vy },
    { label: 'Turn left', title: 'Positive = counterclockwise', pick: (r) => r.omega },
  ];
  const cell = (r: Resultant, pick: (r: NonNullable<Resultant>) => number) => <td style={cellStyle}>{r ? pick(r).toFixed(2) : '—'}</td>;
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, lineHeight: 1.35, color: 'var(--text, #f5f1fb)' }}>
      <caption className="sr-only">
        {powerOnly
          ? 'Chassis resultant from the commanded wheel powers: forward, left, and turn left (counterclockwise).'
          : 'Chassis resultant from the wheels: forward, left, and turn left (counterclockwise). Commanded is in power; measured is a share of full length.'}
      </caption>
      <thead>
        <tr>
          <th scope="col" style={{ ...headStyle, textAlign: 'left' }}>
            <span className="sr-only">Component</span>
          </th>
          <th scope="col" style={headStyle}>
            Commanded
          </th>
          {!powerOnly && (
            <th scope="col" style={headStyle}>
              Measured
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label}>
            <th scope="row" style={{ ...headStyle, textAlign: 'left', color: 'var(--text, #f5f1fb)' }} title={row.title}>
              {row.label}
            </th>
            {cell(commanded, row.pick)}
            {!powerOnly && cell(measured, row.pick)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const NO_WHEELS: WheelId[] = [];

export function WheelVectorsView({ width, height }: { width?: number; height?: number }) {
  const hw = useNamesWithPrefix(HW_PREFIX);
  const allTopics = useRobot((s) => s.topics);
  const live = useRobotLive();
  const replay = useRobot((s) => s.source === 'replay');
  const monitorOn = useHwMonitor((s) => s.enabled);
  const monitorBusy = useHwMonitor((s) => s.busy);
  const found = useMemo(() => wheelVectorTopics(allTopics, hw, groupHwNames(hw)), [allTopics, hw]);
  const kind: DriveKind = found?.kind ?? 'mecanum';
  const ids = found ? wheelsOf(found.kind) : NO_WHEELS;
  // More drive motors by name than the four wheels drawn.
  const extra = found?.via === 'monitor' && kind !== 'tank' ? extraDriveMotors(ids.map((w) => found.commanded[w] ?? found.measured[w]), groupHwNames(hw)) : [];
  // One throttled subscription: the commanded topics, then the measured ones, in wheel order.
  const names = [...ids.map((w) => found?.commanded[w]), ...ids.map((w) => found?.measured[w])];
  const raw = useTopicValues(names);
  const cmd: WheelValues = {};
  const meas: WheelValues = {};
  ids.forEach((w, i) => {
    const c = num(raw[i]);
    const m = num(raw[ids.length + i]);
    if (c != null) cmd[w] = Math.max(-1, Math.min(1, c));
    if (m != null) meas[w] = m;
  });

  // Velocity scaling (the rule is in velocityScale): the largest speed seen restarts when the measured topics change.
  const measKey = ids.map((w) => found?.measured[w] ?? '').join('\n');
  const largest = useRef({ key: '', value: 0 });
  if (largest.current.key !== measKey) largest.current = { key: measKey, value: 0 };
  largest.current.value = growLargest(largest.current.value, meas);
  const measNames = ids.map((w) => found?.measured[w]).filter((n): n is string => !!n);
  const metaMax = measNames.map((n) => {
    const m = allTopics[n]?.meta?.max;
    return typeof m === 'number' ? m : undefined;
  });
  const units = measNames.map((n) => roleMetaOf(allTopics[n]).units).find((u): u is string => typeof u === 'string' && !!u.trim());
  const { scale, rule } = velocityScale(metaMax, largest.current.value);
  const measScaled = scaleValues(meas, scale);

  // The hint, held for a moment so a command that just reversed does not flag a wheel still slowing down.
  const since = useRef(new Map<WheelId, number>());
  const held = sustain(since.current, reversedWheels(kind, cmd, measScaled), Date.now());
  since.current = held.since;
  const flagged = held.shown;
  const hint = reversedHint(flagged);
  // Values that stop changing (a paused replay, a stalled wheel) do not redraw the card: redraw once the hold is over.
  const [, setTick] = useState(0);
  const dueIn = held.dueIn;
  useEffect(() => {
    if (dueIn == null) return undefined;
    const t = window.setTimeout(() => setTick((n) => n + 1), dueIn + 20);
    return () => window.clearTimeout(t);
  }, [dueIn]);

  const hasCmd = ids.some((w) => cmd[w] != null);
  const hasMeas = ids.some((w) => meas[w] != null);
  const known = hasCmd || hasMeas;
  // No wheel speed from the robot: the commanded power alone, labeled as such (switches back when a speed arrives).
  const powerOnly = vectorMode(found, hasMeas) === 'power';
  const cmdR = chassisResultant(kind, cmd);
  const measR = chassisResultant(kind, measScaled);
  const missing = missingNote(
    kind,
    ids.filter((w) => !found?.commanded[w]),
    powerOnly ? [] : ids.filter((w) => !found?.measured[w]),
  );

  // Layout: the picture takes what is left after the legend, the table, and the hint (the extras go first when short).
  const swerve = kind === 'swerve';
  const showTable = !swerve && (height == null || height >= 340) && (width == null || width >= 200);
  const fullLegend = height == null || height >= 240;
  const showFront = height == null || height >= 260;
  const showAdvice = height == null || height >= 300;

  const scaleWords =
    scale > 0
      ? `full length ${speedText(scale, units)} (${rule === 'unitsMax' ? "the units' max" : 'fastest seen'})`
      : 'full length = the fastest wheel seen (none moving yet)';

  const drive = DRIVE_NAME[kind];
  const cmdWord = (w: WheelId) => (cmd[w] == null ? 'unknown' : cmd[w]!.toFixed(2));
  const label = !known
    ? 'Wheel vectors: no wheel data yet.'
    : powerOnly
      ? `${drive} wheel vectors from commanded power; the robot sends no wheel speed. ${capital(
          ids.map((w) => `${wheelName(w)}: commanded ${cmdWord(w)}`).join('; '),
        )}. ${swerve ? SWERVE_NOTE : `Chassis commanded ${resultantText(cmdR)}.`}`
      : `${drive} wheel vectors. ${capital(
          ids.map((w) => `${wheelName(w)}: commanded ${cmdWord(w)}, measured ${meas[w] == null ? 'unknown' : speedText(meas[w]!, units)}`).join('; '),
        )}. ${swerve ? SWERVE_NOTE : `Chassis commanded ${resultantText(cmdR)}; measured, scaled, ${resultantText(measR)}.`}`;

  // Why there is no picture yet (drawn over the faint robot outline): the Mecanum card's states.
  let state: ReactNode = null;
  if (!known) {
    if (!live) state = <WidgetState kind="offline" overlay hint="Connect to the robot, or replay a recording, to see the drive wheels." />;
    else if (!found && hw.length === 0 && !monitorOn)
      state = (
        <WidgetState
          kind="missing"
          overlay
          icon="gauge"
          title="No wheel readings"
          hint="Send the drive from the robot code with Kinetic.drive(...), or turn on the hardware monitor's device readings."
          action={replay ? null : { label: monitorBusy ? 'Turning on…' : 'Turn on readings', onClick: () => void useHwMonitor.getState().set(true), icon: 'play' }}
        />
      );
    else if (!found)
      state = (
        <WidgetState
          kind="empty"
          overlay
          icon="robot"
          title="No drive wheels found"
          hint="Send the drive from the robot code with Kinetic.drive(...), or name the drive motors like frontLeft or left_back."
          action={null}
        />
      );
    else state = <WidgetState kind="waiting" overlay title="No wheel data yet" hint="Connected. The wheels show as soon as the robot sends their power or velocity." />;
  }

  const pos = kind === 'tank' ? TANK_POS : MEC_POS;
  const wheelLen = WHEEL_LEN[kind];
  const cmdChassis = cmdR ? toScreen({ x: cmdR.vx, y: cmdR.vy }, CHASSIS_LEN) : null;
  const measChassis = measR ? toScreen({ x: measR.vx, y: measR.vy }, CHASSIS_LEN) : null;

  return (
    <div className={`sp-col sp-fill ${state ? 'ws-host' : ''}`} style={{ gap: 6 }}>
      <div className={`sp-mec ws-host ${known ? '' : 'nodata'}`}>
        <DrivePicture label={label}>
          <rect className="sp-mec-chassis" x={96} y={28} width={108} height={184} rx={22} />
          <line className="sp-mec-front" x1={128} y1={28} x2={172} y2={28} />
          {showFront && known && (
            <text className="sp-mec-label" x={CX} y={18} textAnchor="middle">
              Front
            </text>
          )}
          {ids.map((w) => {
            const [x, y] = pos[w];
            const bad = flagged.includes(w);
            if (kind === 'tank')
              return <rect key={`w-${w}`} className={`sp-mec-wheel ${bad ? 'bad' : ''}`} x={x - 12} y={y - 80} width={24} height={160} rx={9} />;
            const r = ROLLER[w];
            if (kind === 'xDrive')
              return <rect key={`w-${w}`} className={`sp-mec-wheel ${bad ? 'bad' : ''}`} x={x - 13} y={y - 24} width={26} height={48} rx={8} transform={`rotate(${45 * r} ${x} ${y})`} />;
            return (
              <g key={`w-${w}`}>
                <rect className={`sp-mec-wheel ${bad ? 'bad' : ''}`} x={x - 17} y={y - 32} width={34} height={64} rx={10} />
                {kind === 'mecanum' && [0, 16, 32].map((k) => (
                  <line key={k} className="sp-mec-roller" x1={x - 9 * r} y1={y - 24 + k} x2={x + 9 * r} y2={y - 8 + k} />
                ))}
              </g>
            );
          })}
          {/* chassis resultant: the halo keeps it readable over the outline, then commanded, then measured on top */}
          {known && cmdChassis && Math.hypot(...cmdChassis) >= 3 && (
            <line x1={CX} y1={CY} x2={CX + cmdChassis[0]} y2={CY + cmdChassis[1]} className="sp-mec-halo" />
          )}
          {known && cmdChassis && <Arrow x={CX} y={CY} dx={cmdChassis[0]} dy={cmdChassis[1]} measured={false} width={7} />}
          {known && !powerOnly && measChassis && <Arrow x={CX} y={CY} dx={measChassis[0]} dy={measChassis[1]} measured width={3.5} />}
          {/* wheel arrows: commanded under measured */}
          {known &&
            ids.map((w) => {
              const [x, y] = pos[w];
              const c = cmd[w];
              const m = measScaled[w];
              const [cdx, cdy] = c == null ? [0, 0] : toScreen(wheelVector(kind, w, c), wheelLen);
              const [mdx, mdy] = m == null ? [0, 0] : toScreen(wheelVector(kind, w, m), wheelLen);
              // the wheel's axis on screen, and its normal: commanded on one side of the axis, measured on the other
              const [ax, ay] = toScreen(wheelVector(kind, w, 1), 1);
              // power mode: the commanded arrow alone, on the axis
              const nx = powerOnly ? 0 : -ay * SPLIT;
              const ny = powerOnly ? 0 : ax * SPLIT;
              const bad = flagged.includes(w);
              const left = w === 'fl' || w === 'bl' || w === 'l';
              const markX = kind === 'tank' ? (left ? x - 18 : x + 18) : kind === 'xDrive' ? (left ? x - 35 : x + 35) : left ? x - 25 : x + 25;
              return (
                <g key={`a-${w}`}>
                  <title>
                    {powerOnly
                      ? `${capital(wheelName(w))}: commanded power ${cmdWord(w)}`
                      : `${capital(wheelName(w))}: commanded ${cmdWord(w)}, measured ${meas[w] == null ? 'unknown' : speedText(meas[w]!, units)}`}
                  </title>
                  <Arrow x={x - nx} y={y - ny} dx={cdx} dy={cdy} measured={false} width={6} />
                  {!powerOnly && <Arrow x={x + nx} y={y + ny} dx={mdx} dy={mdy} measured width={3} />}
                  {bad && (
                    <text className="sp-mec-value bad" x={markX} y={y + 6} textAnchor={left ? 'end' : 'start'}>
                      ✕
                    </text>
                  )}
                </g>
              );
            })}
        </DrivePicture>
        {state}
      </div>
      {known && (
        <div className="sp-note" style={{ flexDirection: 'column', gap: 2, alignItems: 'stretch', fontSize: 12, lineHeight: 1.35 }} role="group" aria-label="Legend">
          <div style={legendRow}>
            <LineSample measured={false} />
            <span style={legendText}>
              {fullLegend ? (
                'Commanded power, -1 to 1'
              ) : (
                <>
                  Commanded<span className="sr-only"> power, -1 to 1</span>
                </>
              )}
            </span>
          </div>
          {!powerOnly && (
            <div style={legendRow}>
              <LineSample measured />
              <span style={legendText} title={fullLegend ? undefined : `Measured velocity, ${scaleWords}`}>
                {fullLegend ? (
                  `Measured velocity, ${scaleWords}`
                ) : (
                  <>
                    Measured<span className="sr-only"> velocity, {scaleWords}</span>
                  </>
                )}
              </span>
            </div>
          )}
        </div>
      )}
      {known && swerve && (
        <div className="sp-note">
          <span aria-hidden>ⓘ</span>
          <span>{SWERVE_NOTE}</span>
        </div>
      )}
      {/* a short card has room for one note */}
      {known && powerOnly && (!swerve || fullLegend) && (
        <div className="sp-note" title={showAdvice ? undefined : POWER_ONLY_ADVICE}>
          <span aria-hidden>ⓘ</span>
          <span>
            {POWER_ONLY_NOTE}
            {showAdvice ? ` ${POWER_ONLY_ADVICE}` : <span className="sr-only"> {POWER_ONLY_ADVICE}</span>}
          </span>
        </div>
      )}
      {known && showTable && <ResultantTable commanded={cmdR} measured={measR} powerOnly={powerOnly} />}
      {known && hint && (
        <div className="sp-warn" role="status" title={showAdvice ? undefined : reversedAdvice(flagged.length)}>
          <span aria-hidden>⚠</span>
          <span>
            {hint}
            {showAdvice ? ` ${reversedAdvice(flagged.length)}` : <span className="sr-only"> {reversedAdvice(flagged.length)}</span>}
          </span>
        </div>
      )}
      {known && extra.length > 0 && (
        <div className="sp-note">
          <span aria-hidden>ⓘ</span>
          <span>{extraMotorsText(extra, !declaredDriveType(allTopics, names.filter((n): n is string => !!n)))}</span>
        </div>
      )}
      {known && !hint && missing && (
        <div className="sp-note">
          <span aria-hidden>ⓘ</span>
          <span>{missing}</span>
        </div>
      )}
    </div>
  );
}

function WheelVectorsWidget({ width, height }: WidgetProps<Record<string, never>>) {
  return <WheelVectorsView width={width} height={height} />;
}

export const wheelVectorsWidget: WidgetDefinition<Record<string, never>> = {
  type: 'wheelVectors',
  name: 'Wheel vectors',
  category: 'Robot',
  description:
    'Commanded and measured wheel vectors on a robot outline (mecanum, X-drive, tank, or swerve) with the chassis resultant, and a hint when a wheel turns against its command; commanded power alone when the robot sends no wheel speed.',
  defaultSize: { w: 4, h: 7 },
  minSize: { w: 4, h: 4 },
  icon: 'compass',
  defaultConfig: () => ({}),
  fit: (t) => {
    const role = roleMetaOf(t).role;
    return role === 'wheelPower' || role === 'wheelVelocity' ? 5 : 0;
  },
  component: WheelVectorsWidget,
};
