// Mecanum drive widget (a robot outline with four wheel arrows sized by power, a bold chassis arrow, and a flag on a
// wheel that disagrees; its wheels are found by role first, mecanumTopics.ts; a two-sided drive is drawn like the Wheel
// vectors card), the odometry widget (pose readout,
// distance traveled and moved since Zero here, speed: "push 48 in, read about 48"), and the Robot speed dial.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { findTopicByRole, roleMetaOf, type DriveType, type TopicInfo } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import type { RoleBind } from '../../dashboard/roleBind';
import { BIND_HELP } from '../../dashboard/slotHelp';
import { useOpenSettings, useThrottledTopic, useTopicValues } from '../../dashboard/widgetEnv';
import { useRobot } from '../../robot/store';
import { useOldSince, useRobotLive } from '../../robot/selectors';
import { useNamesWithPrefix, useRankedPoseTopics } from '../../robot/discover';
import { groupHwNames, HW_PREFIX, useHwMonitor } from '../../robot/hw';
import { MissingState, WidgetState, useOpModeSeen } from '../basic/common';
import { GaugeDial } from '../basic/GaugeDial';
import { getTravel, poseSpeed, trackPose } from '../../robot/poseTrail';
import { NumberInput, Row, Seg, TopicInput } from '../../components/pickers';
import { useElementSize } from '../../lib/canvas';
import { useInterval } from '../../lib/hooks';
import { clamp, deg, fixed, fx, num, numArray, shownDeg } from '../../lib/num';
import { listText } from '../../lib/text';
import { Icon, InlineState, Stat } from '../../components/panelKit';
import { askConfirm } from '../../components/Modal';
import { ZERO_HERE_CONFIRM } from './fieldToolbar';
import { builtInWheelTopics, declaredDriveType, extraDriveMotors, extraMotorsText, hwSides, hwWheelTopics, isAutomaticWheels, mecanumRoleTopics, wheelOfDevice, WHEELS, type Wheel } from './mecanumTopics';
import { dialPrecision, growRange, type GrowingRange } from './MechanismWidgets';
import { DrivePicture, WheelVectorsView } from './WheelVectorsWidget';
import '../../components/panelKit.css';
import './mecanum.css';

// ------------------------------------------------------------------------------------------------ mecanum

export interface MecanumConfig {
  source: 'power' | 'velocity';
  fl: string;
  fr: string;
  bl: string;
  br: string;
  /** The drive type the user chose for four wheels; auto = the type the robot code declares.  'other' = tank or swerve. */
  drive?: 'auto' | 'mecanum' | 'other';
}

export const MECANUM_DEFAULTS: MecanumConfig = { source: 'power', ...builtInWheelTopics('power') };

const WHEEL_NAMES: Record<Wheel, string> = { fl: 'front left', fr: 'front right', bl: 'back left', br: 'back right' };

/** The same topic for the other value: only a trailing /power or /velocity changes, so custom topics survive. */
function swapSource(topic: string, source: 'power' | 'velocity'): string {
  return topic.replace(/\/(power|velocity)$/, `/${source}`);
}

/** wheelOfDevice lives in mecanumTopics.ts (pure, node-tested); re-exported for older importers. */
export { wheelOfDevice };

interface WheelTopics {
  topics: Record<Wheel, string>;
  present: Record<Wheel, boolean>;
  motors: string[];
  hwCount: number;
  /** A two-sided (left and right) drive, by role or by motor names: the card draws it as Wheel vectors. */
  twoSided: boolean;
  /** The type the robot code declares for these wheels. */
  declared: DriveType | undefined;
  /** More drive motors by name than the four wheels. */
  extra: string[];
}

/**
 * The four wheel topics to read.  While all four keys are on the built-in names, the drive the
 * robot sends by role (wheelPower or wheelVelocity, by meta.wheel, in the first drive group) wins.  Only when that
 * finds nothing does a wheel still on the built-in name that the robot does not publish read the hardware monitor's
 * HW/<motor>/<power|velocity> topic whose motor name means that wheel (one match only).
 */
function useWheelTopics(config: MecanumConfig): WheelTopics {
  const hw = useNamesWithPrefix(HW_PREFIX);
  const allTopics = useRobot((s) => s.topics);
  const auto = isAutomaticWheels(config, config.source);
  const byRole = useMemo(() => (auto ? mecanumRoleTopics(allTopics, config.source) : null), [auto, allTopics, config.source]);
  const groups = groupHwNames(hw);
  const motors = Array.from(groups.entries())
    .filter(([, props]) => props.includes('power') || props.includes('velocity'))
    .map(([dev]) => dev)
    .sort();
  const declaredFor = (t: Record<Wheel, string>) => declaredDriveType(allTopics, WHEELS.map((w) => t[w]));
  if (byRole?.kind === 'mecanum') {
    const present = { fl: true, fr: true, bl: true, br: true };
    return { topics: byRole.topics, present, motors, hwCount: hw.length, twoSided: false, declared: declaredFor(byRole.topics), extra: [] };
  }
  const named: Record<Wheel, string> = { fl: config.fl, fr: config.fr, bl: config.bl, br: config.br };
  const topics = byRole?.kind === 'twoSided' ? named : hwWheelTopics(named, config.source, hw, groups);
  const present = { fl: hw.includes(topics.fl), fr: hw.includes(topics.fr), bl: hw.includes(topics.bl), br: hw.includes(topics.br) };
  return { topics, present, motors, hwCount: hw.length, twoSided: byRole?.kind === 'twoSided' || (auto && !!hwSides(groups)), declared: declaredFor(topics), extra: extraDriveMotors(WHEELS.map((w) => topics[w]), groups) };
}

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
  const judged = maxAbs > 0.15 && mags[dominant] > 0.1 && others < mags[dominant] * 0.6;
  if (judged) {
    for (const w of WHEELS) {
      const expected = PATTERN[dominant][w] * Math.sign(comp);
      if (Math.abs(p[w]) < maxAbs * 0.25) flags[w] = 'barely turning';
      else if (Math.sign(p[w]) !== expected) flags[w] = 'turning the wrong way';
    }
  }
  return { forward, strafe, turn, dominant, flags, maxAbs, judged };
}

// Drawing geometry (SVG user units; the picture scales with the card).
const VB_W = 300;
const VB_H = 240;
const CX = VB_W / 2;
const CY = VB_H / 2;
const WHEEL_POS: Record<Wheel, [number, number]> = { fl: [96, 74], fr: [204, 74], bl: [96, 166], br: [204, 166] };
// Roller direction seen from above (the four wheels draw an X): 1 = "\", -1 = "/".
const ROLLER: Record<Wheel, 1 | -1> = { fl: 1, fr: -1, bl: -1, br: 1 };

/** Arrow head (a triangle) with its tip at (x, y) pointing along the unit vector (ux, uy). */
function headPoints(x: number, y: number, ux: number, uy: number, len: number, half: number): string {
  const bx = x - ux * len;
  const by = y - uy * len;
  return `${x},${y} ${bx - uy * half},${by + ux * half} ${bx + uy * half},${by - ux * half}`;
}

function describeMotion(a: ReturnType<typeof analyzeMecanum>): string {
  const parts: string[] = [];
  if (Math.abs(a.forward) > 0.05) parts.push(a.forward > 0 ? 'forward' : 'backward');
  if (Math.abs(a.strafe) > 0.05) parts.push(a.strafe > 0 ? 'strafing right' : 'strafing left');
  if (Math.abs(a.turn) > 0.05) parts.push(a.turn > 0 ? 'turning clockwise' : 'turning counterclockwise');
  return parts.length ? listText(parts) : 'stopped';
}

/** Content width (px) the three Forward, Strafe, and Turn tiles need side by side: each fits its caption and "-0.00". */
const MECANUM_TILES_MIN_W = 224;
const PICK_MOTORS = 'This card draws two or four drive motors. Name two like left_drive and right_drive, or pick four in the card settings.';
/** Content size (px) a two-sided drive's picture needs with its legend (about the Wheel vectors card's 4 x 4 minimum). */
const TWO_SIDED_MIN = { w: 200, h: 168 };

export function MecanumView({
  config: raw,
  height,
  width,
}: {
  config: MecanumConfig;
  /** Content height in px when known (the widget hides the extras when it is short). */
  height?: number;
  /** Content width in px when known (the widget hides the tiles when they would not fit). */
  width?: number;
}) {
  const config = { ...MECANUM_DEFAULTS, ...raw };
  const wheels = useWheelTopics(config);
  const live = useRobotLive();
  const replay = useRobot((s) => s.source === 'replay');
  const monitorOn = useHwMonitor((s) => s.enabled);
  const monitorBusy = useHwMonitor((s) => s.busy);
  const cardSettings = useOpenSettings();
  // One throttled subscription (the widget's update period) for the four wheel topics.
  const wheelRaw = useTopicValues([wheels.topics.fl, wheels.topics.fr, wheels.topics.bl, wheels.topics.br]);
  const vals: Record<Wheel, number | undefined> = {
    fl: num(wheelRaw[0]),
    fr: num(wheelRaw[1]),
    bl: num(wheelRaw[2]),
    br: num(wheelRaw[3]),
  };
  const known = WHEELS.every((w) => vals[w] != null);
  // The default TeleOp tab has this card for every robot, so a tank drive gets its own picture here.
  const roomForSides = (width == null || width >= TWO_SIDED_MIN.w) && (height == null || height >= TWO_SIDED_MIN.h);
  if (wheels.twoSided && !known && roomForSides) return <WheelVectorsView width={width} height={height} />;
  const scaleTo = config.source === 'velocity' ? Math.max(1, ...WHEELS.map((w) => Math.abs(vals[w] ?? 0))) : 1;
  const p = Object.fromEntries(WHEELS.map((w) => [w, (vals[w] ?? 0) / scaleTo])) as Record<Wheel, number>;
  // A tank or swerve drive: the wheels' values alone, since the mecanum sums and checks do not apply to it.
  const type = config.drive && config.drive !== 'auto' ? config.drive : wheels.declared;
  const plain = type === 'other' || type === 'tank' || type === 'swerve';
  const plainName = type === 'tank' ? 'Tank drive' : type === 'swerve' ? 'Swerve drive' : 'Four-wheel drive';
  const xDrive = type === 'xDrive';
  const a = analyzeMecanum(p);
  if (plain) a.flags = {};
  const flagged = WHEELS.filter((w) => a.flags[w]);
  const assumed = !type;

  const showTiles = !plain && (height == null || height >= 236) && (width == null || width >= MECANUM_TILES_MIN_W);
  const showStatus = height == null || height >= 168;
  const pictureH = height == null ? 240 : height - (showTiles ? 64 : 0) - (showStatus ? 28 : 0);
  const showValues = pictureH >= 150;
  const digits = config.source === 'velocity' ? 0 : 2;

  // chassis arrow (translation) and turn arc
  const dx = clamp(a.strafe, -1, 1) * 36;
  const dy = -clamp(a.forward, -1, 1) * 58;
  const mag = Math.hypot(dx, dy);
  const moving = known && !plain && mag > 3;
  const ux = moving ? dx / mag : 0;
  const uy = moving ? dy / mag : -1;
  const headLen = Math.min(22, mag * 0.7);
  const turning = known && !plain && Math.abs(a.turn) > 0.02;
  const sweep = clamp(a.turn, -1, 1) * 270;
  const sweepShown = Math.sign(sweep) * Math.max(24, Math.abs(sweep));
  const R = 31;
  const th = ((-90 + sweepShown) * Math.PI) / 180;
  const ex = CX + R * Math.cos(th);
  const ey = CY + R * Math.sin(th);
  const cw = sweepShown > 0;
  const tx = cw ? -Math.sin(th) : Math.sin(th);
  const ty = cw ? Math.cos(th) : -Math.cos(th);

  // An X-drive's wheels and their arrows are turned 45 degrees, so its numbers sit further out.
  const turned = (w: Wheel) => (xDrive ? `rotate(${45 * ROLLER[w]} ${WHEEL_POS[w][0]} ${WHEEL_POS[w][1]})` : undefined);
  const textDx = xDrive ? 35 : 25;

  const label = known
    ? `${plain ? plainName : `${xDrive ? 'X-drive' : 'Mecanum drive'}, ${describeMotion(a)}`}. Wheels: ${WHEELS.map((w) => `${WHEEL_NAMES[w]} ${fx(vals[w], digits)}${a.flags[w] ? ` (${a.flags[w]})` : ''}`).join(', ')}.`
    : 'Mecanum drive: no wheel data yet.';

  // Why there is no picture yet (drawn over the faint robot outline).
  let state: ReactNode = null;
  if (!known) {
    const fromHw = WHEELS.every((w) => wheels.topics[w].startsWith(HW_PREFIX));
    const unresolved = fromHw && WHEELS.some((w) => !wheels.present[w]);
    if (!live) state = <WidgetState kind="offline" overlay hint="Connect to the robot, or replay a recording, to see the four wheels." />;
    else if (wheels.twoSided)
      state = (
        <WidgetState
          kind="empty"
          overlay
          icon="robot"
          title="This robot has a two-sided drive"
          hint="Make this card larger to see the left and right sides."
          action={null}
        />
      );
    else if (fromHw && wheels.hwCount === 0 && !monitorOn)
      state = (
        <WidgetState
          kind="missing"
          overlay
          icon="gauge"
          title="No wheel readings"
          hint="Wheel values come from the hardware monitor. Turn on its device readings."
          action={replay ? null : { label: monitorBusy ? 'Turning on…' : 'Turn on readings', onClick: () => void useHwMonitor.getState().set(true), icon: 'play' }}
        />
      );
    else if (unresolved && wheels.hwCount > 0)
      state = (
        <WidgetState
          kind="missing"
          overlay
          title="Choose the drive motors"
          hint={
            wheels.motors.length
              ? `Motors on this robot: ${listText(wheels.motors.slice(0, 6))}${wheels.motors.length > 6 ? ', and more' : ''}. ${PICK_MOTORS}`
              : `The hardware monitor lists no motors yet. ${PICK_MOTORS}`
          }
          action={cardSettings ? { label: 'Choose motors', onClick: cardSettings, icon: 'gear' } : null}
        />
      );
    else state = <WidgetState kind="waiting" overlay title="No wheel data yet" hint={`Connected. The wheels show as soon as the robot sends their ${config.source}.`} />;
  }

  return (
    <div className={`sp-col sp-fill ${state ? 'ws-host' : ''}`} style={{ gap: 8 }}>
      <div className={`sp-mec ws-host ${known ? '' : 'nodata'}`}>
        <DrivePicture vbX={showValues ? 0 : xDrive ? 54 : 62} vbW={showValues ? VB_W : xDrive ? 192 : 176} label={label}>
          <rect className="sp-mec-chassis" x={96} y={28} width={108} height={184} rx={22} />
          <line className="sp-mec-front" x1={128} y1={28} x2={172} y2={28} />
          {/* With no wheel data the drawing is a faint ghost under the state: no "Front" word to read at low contrast
              (the accent bar still marks the front). */}
          {showValues && known && (
            <text className="sp-mec-label" x={CX} y={18} textAnchor="middle">
              Front
            </text>
          )}
          {WHEELS.map((w) => {
            const [x, y] = WHEEL_POS[w];
            const bad = !!a.flags[w];
            const r = ROLLER[w];
            const [hw, hh] = xDrive ? [13, 24] : [17, 32];
            return (
              <g key={`w-${w}`}>
                <rect className={`sp-mec-wheel ${bad ? 'bad' : ''}`} x={x - hw} y={y - hh} width={2 * hw} height={2 * hh} rx={10} transform={turned(w)} />
                {!plain && !xDrive && [0, 16, 32].map((k) => (
                  <line key={k} className="sp-mec-roller" x1={x - 9 * r} y1={y - 24 + k} x2={x + 9 * r} y2={y - 8 + k} />
                ))}
              </g>
            );
          })}
          {/* chassis rotation, then the bold chassis arrow on top */}
          {turning && (
            <g>
              <path className="sp-mec-turn" d={`M ${CX} ${CY - R} A ${R} ${R} 0 ${Math.abs(sweepShown) > 180 ? 1 : 0} ${cw ? 1 : 0} ${ex} ${ey}`} />
              <polygon className="sp-mec-turn-head" points={headPoints(ex + tx * 9, ey + ty * 9, tx, ty, 13, 8)} />
            </g>
          )}
          {moving ? (
            <g>
              <line className="sp-mec-halo" x1={CX} y1={CY} x2={CX + dx - ux * headLen * 0.5} y2={CY + dy - uy * headLen * 0.5} />
              <line className="sp-mec-chassis-arrow" x1={CX} y1={CY} x2={CX + dx - ux * headLen * 0.6} y2={CY + dy - uy * headLen * 0.6} />
              <polygon className="sp-mec-chassis-arrow" style={{ strokeWidth: 3 }} points={headPoints(CX + dx + ux * 4, CY + dy + uy * 4, ux, uy, headLen + 4, Math.max(9, headLen * 0.72))} />
            </g>
          ) : (
            known && !plain && <circle className="sp-mec-rest" cx={CX} cy={CY} r={6} />
          )}
          {/* wheel arrows and numbers */}
          {WHEELS.map((w) => {
            const [x, y] = WHEEL_POS[w];
            const v = clamp(p[w], -1, 1);
            const len = v * 42;
            const s = Math.sign(len);
            const hs = Math.min(14, Math.abs(len) * 0.8);
            const bad = !!a.flags[w];
            const left = w === 'fl' || w === 'bl';
            return (
              <g key={`a-${w}`}>
                {known && Math.abs(len) > 2.5 && (
                  <g className={`sp-mec-arrow ${bad ? 'bad' : ''}`} transform={turned(w)}>
                    <line x1={x} y1={y} x2={x} y2={y - len + s * hs} />
                    <polygon strokeWidth={2} strokeLinejoin="round" points={headPoints(x, y - len, 0, -s, hs, 9)} />
                  </g>
                )}
                {showValues && known && (
                  <text className={`sp-mec-value ${bad ? 'bad' : ''}`} x={left ? x - textDx : x + textDx} y={y + 6} textAnchor={left ? 'end' : 'start'}>
                    {vals[w] == null ? '—' : fixed(vals[w]!, digits)}
                  </text>
                )}
                {bad && (
                  <text className="sp-mec-value bad" x={left ? x - textDx : x + textDx} y={y + 6} dy={showValues && known ? '1.2em' : undefined} textAnchor={left ? 'end' : 'start'}>
                    ✕
                  </text>
                )}
              </g>
            );
          })}
        </DrivePicture>
        {state}
      </div>
      {showTiles && (
        <div className="sp-stats dense" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          <Stat label="Forward">{known ? fx(a.forward, 2) : '—'}</Stat>
          <Stat label="Strafe" title="Positive = to the right">
            {known ? fx(a.strafe, 2) : '—'}
          </Stat>
          <Stat label="Turn" title="Positive = clockwise">
            {known ? fx(a.turn, 2) : '—'}
          </Stat>
        </div>
      )}
      {showStatus &&
        known &&
        (plain ? (
          <div className="sp-note sp-note-mid">{type === 'other' ? `Each wheel's ${config.source} only: this drive type has no check.` : `${plainName}: each wheel's ${config.source} only, without a check.`}</div>
        ) : flagged.length ? (
          <div className="sp-warn err" role="alert">
            <span aria-hidden>✕</span>
            <span>
              {assumed && 'As a mecanum drive: '}
              {flagged.map((w, i) => `${i || assumed ? WHEEL_NAMES[w] : WHEEL_NAMES[w].charAt(0).toUpperCase() + WHEEL_NAMES[w].slice(1)} is ${a.flags[w]}`).join('; ')} while the robot drives {a.dominant === 'turn' ? 'in a turn' : a.dominant}.
            </span>
          </div>
        ) : a.maxAbs > 0.15 && !a.judged ? (
          <div className="sp-note sp-note-mid">{`${assumed ? 'As a mecanum drive: the' : 'The'} wheels add up to ${describeMotion(a)}.`}</div>
        ) : a.maxAbs > 0.15 ? (
          <div className="sp-note sp-note-mid go">
            <span aria-hidden>✓</span>
            <span>{`${assumed ? 'As a mecanum drive: all' : 'All'} four wheels agree (${describeMotion(a)}).`}</span>
          </div>
        ) : (
          <div className="sp-note sp-note-mid">Wheels are stopped.</div>
        ))}
      {known && wheels.extra.length > 0 && (showStatus ? <div className="sp-note sp-note-mid">{extraMotorsText(wheels.extra, assumed, true)}</div> : <span className="sr-only">{extraMotorsText(wheels.extra, assumed, true)}</span>)}
    </div>
  );
}

function MecanumWidget({ config, width, height }: WidgetProps<MecanumConfig>) {
  return <MecanumView config={config} width={width} height={height} />;
}

function MecanumSettings({ config: raw, setConfig }: WidgetSettingsProps<MecanumConfig>) {
  const config = { ...MECANUM_DEFAULTS, ...raw };
  const automatic = isAutomaticWheels(config, config.source);
  return (
    <div className="form-grid">
      <Row label="Show" hint="Power = what the code asks for. Velocity = what the wheels really do (finds a reversed motor).">
        <Seg
          ariaLabel="Value to show"
          value={config.source}
          onChange={(v) => setConfig({ source: v, fl: swapSource(config.fl, v), fr: swapSource(config.fr, v), bl: swapSource(config.bl, v), br: swapSource(config.br, v) })}
          options={[
            { value: 'power', label: 'Power' },
            { value: 'velocity', label: 'Velocity' },
          ]}
        />
      </Row>
      <Row label="Drive type" hint="Automatic uses the type your robot code declares with Kinetic.drive(...).type(...). Without one, it reads four wheels as a mecanum drive. A tank or swerve drive shows each wheel's value without a direction or a check.">
        <select className="select" value={config.drive ?? 'auto'} onChange={(e) => setConfig({ drive: e.target.value as MecanumConfig['drive'] })} aria-label="Drive type">
          <option value="auto">Automatic</option>
          <option value="mecanum">Mecanum or X-drive</option>
          <option value="other">Tank or swerve</option>
        </select>
      </Row>
      {WHEELS.map((w) => (
        <Row
          key={w}
          label={WHEEL_NAMES[w].charAt(0).toUpperCase() + WHEEL_NAMES[w].slice(1)}
          hint={
            w === 'br'
              ? 'With the built-in names, the card reads the drive your robot code sends with Kinetic.drive(...). If your code does not call it, the card reads the hardware monitor (HW/<motor>/power or /velocity) and matches motors named like leftFront, front_left, or rearRight automatically.'
              : undefined
          }
        >
          <TopicInput value={config[w]} onChange={(v) => setConfig({ [w]: v } as Partial<MecanumConfig>)} reads={automatic ? '' : undefined} />
        </Row>
      ))}
    </div>
  );
}

export const mecanumWidget: WidgetDefinition<MecanumConfig> = {
  type: 'mecanum',
  name: 'Mecanum drive',
  category: 'Robot',
  description: 'A robot outline with four wheel arrows sized by power or velocity, a bold chassis arrow, and a flag on a wheel that disagrees.',
  defaultSize: { w: 4, h: 5 },
  minSize: { w: 3, h: 3 },
  icon: 'wheel',
  defaultConfig: () => ({ ...MECANUM_DEFAULTS }),
  component: MecanumWidget,
  settings: MecanumSettings,
};

// ------------------------------------------------------------------------------------------------ odometry

export interface OdometryConfig {
  poseTopic: string; // '' = the robot's main pose (mainPoseTopic)
  reference: { x: number; y: number; h: number; travel: number } | null;
  expectedIn: number;
  toleranceIn: number;
}

export const ODOMETRY_DEFAULTS: OdometryConfig = { poseTopic: '', reference: null, expectedIn: 48, toleranceIn: 1.5 };

/** No pose topic chosen and none published: offline, waiting for the list, or "the robot publishes no pose". */
/** inline: the one-row form for an auto-height panel (the Autos page); a dashboard cell uses the full form. */
function OdometryEmpty({ inline }: { inline?: boolean }) {
  const live = useRobotLive();
  const listed = useRobot((s) => s.topicsListed);
  if (!live) {
    const hint = 'Connect to the robot, or replay a recording, to see its position.';
    return inline ? <InlineState kind="offline" what="its position" title="Waiting for the robot" hint={hint} /> : <WidgetState kind="offline" hint={hint} />;
  }
  if (!listed) {
    const props = { kind: 'waiting', icon: 'field', title: 'Looking for a pose', hint: "Connected. Waiting for the robot's list of topics." } as const;
    return inline ? <InlineState {...props} /> : <WidgetState {...props} />;
  }
  const props = {
    kind: 'missing',
    icon: 'field',
    title: 'No pose topic',
    hint: 'Publish [x, y, heading] with Kinetic.pose(...), or choose a topic in the settings.',
  } as const;
  return inline ? <InlineState {...props} /> : <WidgetState {...props} />;
}

export function OdometryView({
  config: raw,
  setConfig,
  inline,
  card,
}: {
  config: OdometryConfig;
  setConfig(p: Partial<OdometryConfig>): void;
  /** The dashboard card and its size: rows that do not fit its height leave, the least important first. */
  card?: { ref: RefObject<HTMLDivElement>; size: string };
  /** Placed in an auto-height panel: its empty states use the one-row form. */
  inline?: boolean;
}) {
  const config = { ...ODOMETRY_DEFAULTS, ...raw };
  // The robot's main pose (robot/poseRank.ts): an odometry pose, then Field/Robot, never a vision pose while another
  // pose exists, so a running Kinetic Auto's planned pose (Field/AutoPose) does not take over.
  const poses = useRankedPoseTopics();
  const topic = config.poseTopic || poses[0] || '';
  const pose = numArray(useThrottledTopic(topic || undefined));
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
  const heading = h != null ? `${fixed(shownDeg(deg(h)), 1)}°` : '—';
  const dh = ref && h != null ? shownDeg(deg(h - ref.h)) : undefined;
  const traveled = ref ? travel - ref.travel : travel;
  const old = useOldSince([topic]) != null;
  const checking = !!ref && moved != null && config.expectedIn > 0 && !old;
  const close = checking ? Math.abs(moved! - config.expectedIn) <= config.toleranceIn : false;
  // Rows left out so far: 1 = Traveled, Speed, and Turn rate, 2 = all the small tiles, 3 = the check line and its note
  // too, 4 = the Heading tile (one short line has it then). Every change of what is shown starts again from all rows; it
  // settles before the card is painted.
  const shown = [card?.size, topic, !!ref, checking].join();
  const [cut, setCut] = useState({ shown: '', rows: 0 });
  const rows = cut.shown === shown ? cut.rows : 0;
  useLayoutEffect(() => {
    const el = card?.ref.current;
    if (el && topic && rows < 4 && el.scrollHeight > el.clientHeight + 1) setCut({ shown, rows: rows + 1 });
  }, [shown, rows]);
  // Zero here (the Field card's name for the same action): asks first (Escape cancels) only when it would replace a
  // reference point, then reads the pose of the moment OK is pressed; the first one is set at once.
  const zeroHere = async () => {
    if (x == null || y == null) return;
    if (ref && !(await askConfirm(ZERO_HERE_CONFIRM))) return;
    const now = numArray(useRobot.getState().values[topic]);
    if (!now || now.length < 2) return;
    setConfig({ reference: { x: now[0], y: now[1], h: now[2] ?? 0, travel: getTravel(topic) } });
  };
  if (!topic) return <OdometryEmpty inline={inline} />;
  const unit = (u: string) => <span className="u">{u}</span>;
  // While the Moved tile is left out, a line of its own shows it: Zero here has its result there.
  const movedLine = !!ref && rows >= 2;
  return (
    <div className="sp-col sp-cq" style={{ gap: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'nowrap' }}>
        <span className="mono muted sp-ellipsis" style={{ fontSize: 12 }} title={topic}>
          {topic}
        </span>
        <button className="btn small" style={{ flex: 'none' }} onClick={() => void zeroHere()} disabled={x == null} title="Remember this pose; the numbers below count from here">
          <Icon name="crosshair" size={14} /> Zero here
        </button>
      </div>
      <div className={`sp-stats sp-pose ${old ? 'is-old' : ''}`}>
        <Stat label="X (in)" big>
          {fx(x)}
        </Stat>
        <Stat label="Y (in)" big>
          {fx(y)}
        </Stat>
        {rows < 4 && (
          <Stat label="Heading" big>
            {heading}
          </Stat>
        )}
      </div>
      {(movedLine || rows >= 4) && (
        <div className={`row mono ${old ? 'is-old' : ''}`} style={{ justifyContent: 'space-between', gap: 4, flexWrap: 'nowrap', fontSize: 12, lineHeight: 1.3, whiteSpace: 'nowrap' }}>
          {rows >= 4 && <span title="Heading">{heading}</span>}
          {movedLine && <span title="Straight-line distance from the reference point">Moved {fx(moved)} in</span>}
        </div>
      )}
      {rows < 2 && <div className={`sp-stats dense ${old ? 'is-old' : ''}`}>
        <Stat label="Moved" title="Straight-line distance from the reference point" tone={checking ? (close ? 'go' : 'warn') : undefined}>
          {fx(moved)}
          {unit('in')}
        </Stat>
        <Stat label="ΔX">
          {fx(dx)}
          {unit('in')}
        </Stat>
        <Stat label="ΔY">
          {fx(dy)}
          {unit('in')}
        </Stat>
        <Stat label="Turned">{dh != null ? `${fixed(dh, 1)}°` : '—'}</Stat>
        {rows < 1 && (
          <>
            <Stat label="Traveled" title="Path length (adds up every wiggle)">
              {fx(traveled)}
              {unit('in')}
            </Stat>
            <Stat label="Speed">
              {fx(speed?.speed)}
              {unit('in/s')}
            </Stat>
            <Stat label="Turn rate">
              {fx(speed?.omegaDegS, 0)}
              {unit('°/s')}
            </Stat>
          </>
        )}
      </div>}
      {rows < 3 && <div className="row" style={{ gap: 8 }}>
        <span className="hint">Expect</span>
        <NumberInput className="input mono small" value={config.expectedIn} onChange={(v) => setConfig({ expectedIn: v })} min={0} width={72} title="Distance you push the robot (in)" />
        <span className="hint">±</span>
        <NumberInput className="input mono small" value={config.toleranceIn} onChange={(v) => setConfig({ toleranceIn: v })} min={0} step={0.5} width={64} title="Tolerance (in)" />
        <span className="hint">in</span>
        {checking && (
          <span className={`badge ${close ? 'ok' : 'warn'}`} aria-live="polite">
            {close ? `✓ ${fixed(moved!, 1)} in, matches` : `▲ ${fixed(moved!, 1)} in (${moved! - config.expectedIn > 0 ? '+' : ''}${fixed(moved! - config.expectedIn, 1)})`}
          </span>
        )}
      </div>}
      {!ref && rows < 3 && <div className="sp-note">Press Zero here, push the robot along the tape, then read Moved.</div>}
    </div>
  );
}

function OdometryWidget({ config, setConfig }: WidgetProps<OdometryConfig>) {
  const [ref, box] = useElementSize<HTMLDivElement>();
  return (
    <div ref={ref} className="sp-bleed">
      <OdometryView config={config} setConfig={setConfig} card={{ ref, size: `${box.width} ${box.height}` }} />
    </div>
  );
}

function OdometrySettings({ config: raw, setConfig }: WidgetSettingsProps<OdometryConfig>) {
  const config = { ...ODOMETRY_DEFAULTS, ...raw };
  return (
    <div className="form-grid">
      <Row label="Pose topic" hint="Empty = the robot's main pose: its odometry pose when it sends one, and a camera pose only when it sends no other.">
        <TopicInput value={config.poseTopic} onChange={(v) => setConfig({ poseTopic: v })} filter={(t) => t.kind === 'pose' || t.type === 'double[]'} />
      </Row>
    </div>
  );
}

export const odometryWidget: WidgetDefinition<OdometryConfig> = {
  type: 'odometry',
  name: 'Odometry',
  category: 'Robot',
  description: 'X, Y, and heading with distance moved since Zero here, path length, and speed (push 48 in, read about 48).',
  defaultSize: { w: 5, h: 6 },
  minSize: { w: 3, h: 3 },
  icon: 'pin',
  defaultConfig: (topic) => ({ ...ODOMETRY_DEFAULTS, poseTopic: topic?.kind === 'pose' ? topic.name : '' }),
  fit: (t) => (t.kind === 'pose' ? 6 : 0),
  component: OdometryWidget,
  settings: OdometrySettings,
};

// ------------------------------------------------------------------------------------------------ robot speed

export interface RobotSpeedConfig {
  /** A chassisSpeeds topic ([vx, vy, omega]) or a pose topic; '' = automatic. */
  topic: string;
  /** The dial's top end; 0 or absent = the topic's meta.max, else a nice maximum that grows from 60 in/s (speedStartMax). */
  max?: number;
  /** Role binds (empty keys are found automatically by the dashboard). */
  roles?: RoleBind[];
}

/**
 * The automatic top end of the speed dial before the robot goes faster: 60 in/s, or about the same speed in the
 * topic's units, so a team that sends m/s or ft/s does not get a 0-60 dial.
 */
function speedStartMax(units: string): number {
  const u = units.toLowerCase().replace(/\s+/g, '');
  return u === 'm/s' ? 2 : u === 'cm/s' ? 200 : u === 'mm/s' ? 2000 : u === 'ft/s' ? 5 : 60;
}

/** The linear units of a chassisSpeeds topic: the first part of meta.units ("in/s, in/s, rad/s" is in/s), else in/s. */
function linearUnits(t: TopicInfo | undefined): string {
  const u = roleMetaOf(t).units;
  const first = typeof u === 'string' ? u.split(',')[0].trim() : '';
  return first || 'in/s';
}

/** true when a chassisSpeeds topic sends its turn rate in degrees (the library sends rad/s). */
function omegaInDegrees(t: TopicInfo | undefined): boolean {
  const u = roleMetaOf(t).units;
  const third = typeof u === 'string' ? (u.split(',')[2] ?? '').trim() : '';
  return /^(deg|°)/i.test(third);
}

/**
 * The topic the card reads: the user's topic, else a chassisSpeeds topic (by role), else the robot's main pose (the
 * speed is then worked out from its last positions).
 */
function useSpeedTopic(configured: string): { topic: string; info: TopicInfo | undefined; fromPose: boolean } {
  const topics = useRobot((s) => s.topics);
  const poses = useRankedPoseTopics();
  const auto = useMemo(() => findTopicByRole(topics, 'chassisSpeeds') ?? poses[0] ?? '', [topics, poses]);
  const topic = configured || auto;
  const info = topics[topic];
  return { topic, info, fromPose: info?.kind === 'pose' };
}

function RobotSpeedWidget({ config, width, height, updatePeriodMs }: WidgetProps<RobotSpeedConfig>) {
  const { topic, info, fromPose } = useSpeedTopic(config.topic ?? '');
  const live = useRobotLive();
  const listed = useRobot((s) => s.topicsListed);
  const known = useRobot((s) => (topic ? topic in s.topics || s.values[topic] !== undefined : false));
  const opModeSeen = useOpModeSeen();
  const raw = useThrottledTopic(topic || undefined);
  const [fromTrail, setFromTrail] = useState<{ speed: number; omegaDegS: number } | null>(null);
  const grown = useRef<{ units: string; range: GrowingRange } | null>(null);
  useEffect(() => {
    if (fromPose && topic) trackPose(topic);
  }, [fromPose, topic]);
  useInterval(() => {
    if (fromPose && topic) setFromTrail(poseSpeed(topic));
  }, 150);

  let speed: number | undefined;
  let omegaDegS: number | undefined;
  if (fromPose) {
    // A pose that does not change is not sent again, so a robot standing still has no trail to measure: speed 0.
    if (raw !== undefined) {
      speed = fromTrail?.speed ?? 0;
      omegaDegS = fromTrail?.omegaDegS ?? 0;
    }
  } else {
    const v = numArray(raw);
    if (v && v.length >= 2) {
      speed = Math.hypot(v[0], v[1]);
      if (v.length >= 3 && Number.isFinite(v[2])) omegaDegS = omegaInDegrees(info) ? v[2] : (v[2] * 180) / Math.PI;
    }
  }
  const units = fromPose ? 'in/s' : linearUnits(info);
  const metaMax = roleMetaOf(info).max;
  // The automatic range only grows during a session (it starts over when the units change).
  if (grown.current?.units !== units) grown.current = { units, range: { lo: 0, hi: speedStartMax(units) } };
  if (speed !== undefined) grown.current.range = growRange(grown.current.range, [speed]);
  const max = config.max && config.max > 0 ? config.max : typeof metaMax === 'number' && metaMax > 0 ? metaMax : grown.current.range.hi;

  if (speed === undefined) {
    const help = BIND_HELP.speed;
    if (!live) return <WidgetState kind="offline" icon="gauge" hint="Connect to the robot, or replay a recording, to see its speed." />;
    if (!topic || (listed && !known)) {
      if (!listed) return <WidgetState kind="waiting" icon="gauge" title="Looking for the speed" hint="Connected. Waiting for the robot's list of topics." />;
      if (config.topic)
        return <MissingState topic={config.topic} icon="gauge" />;
      if (!opModeSeen)
        return <WidgetState kind="empty" icon="gauge" title="The robot's speed isn't sent yet" hint="Many robots send this only while an OpMode runs. INIT one to see it." action={null} />;
      return <WidgetState kind="empty" icon="gauge" title={help.notFound} hint={help.hint} action={null} />;
    }
    return (
      <WidgetState
        kind="waiting"
        icon="gauge"
        title="No speed from the robot yet"
        hint={fromPose ? 'Connected. The speed shows once the robot sends its pose.' : 'Connected. The speed shows as soon as the robot sends it.'}
      />
    );
  }

  const turnText =
    omegaDegS === undefined ? '' : Math.abs(omegaDegS) < 1 ? 'not turning' : `turning ${fixed(Math.abs(omegaDegS), 0)}°/s ${omegaDegS > 0 ? 'left' : 'right'}`;
  const turnLine = turnText.charAt(0).toUpperCase() + turnText.slice(1);
  const lineH = turnText ? 20 : 0;
  return (
    <div className="sp-col sp-fill" style={{ gap: 0, alignItems: 'center' }}>
      <GaugeDial
        value={speed}
        min={0}
        max={max}
        units={units}
        precision={dialPrecision(0, max)}
        options={{ scale: 'nice' }}
        width={Math.max(40, width)}
        height={Math.max(40, height - lineH)}
        name={`Robot speed${turnText ? `, ${turnText}` : ''}`}
        smooth={(updatePeriodMs ?? 50) >= 50}
        focusable
      />
      {turnText && (
        <div className="muted sp-ellipsis" style={{ height: lineH, lineHeight: `${lineH}px`, fontSize: 13, maxWidth: '100%', flex: 'none' }} title={turnLine} aria-hidden>
          {turnLine}
        </div>
      )}
    </div>
  );
}

function RobotSpeedSettings({ config, setConfig }: WidgetSettingsProps<RobotSpeedConfig>) {
  return (
    <div className="form-grid">
      <Row label="Topic" hint="Empty = found automatically: the robot's velocities, or else its main pose (the card works out the speed from it).">
        <TopicInput
          value={config.topic ?? ''}
          onChange={(topic) => setConfig({ topic })}
          placeholder="Automatic"
          filter={(t) => t.kind === 'pose' || roleMetaOf(t).role === 'chassisSpeeds' || t.type === 'double[]'}
        />
      </Row>
      <Row label="Maximum" hint="The top of the dial. 0 = automatic: the topic's maximum, or a round number that grows with the fastest speed seen.">
        <NumberInput value={config.max ?? 0} onChange={(v) => setConfig({ max: v })} min={0} ariaLabel="Maximum speed" />
      </Row>
    </div>
  );
}

export const robotSpeedWidget: WidgetDefinition<RobotSpeedConfig> = {
  type: 'robot-speed',
  name: 'Robot speed',
  category: 'Robot',
  description: 'How fast the robot drives and turns, from its velocities or worked out from its pose, on a dial with round numbers.',
  icon: 'gauge',
  defaultSize: { w: 3, h: 3 },
  minSize: { w: 3, h: 3 },
  // A card added with no topic finds its topic by role, like the default tabs' Speed card.
  defaultConfig: (t) => (t ? { topic: t.name } : { topic: '', roles: [{ key: 'topic', bind: 'speed' }] }),
  fit: (t) => (roleMetaOf(t).role === 'chassisSpeeds' ? 6 : t.kind === 'pose' ? 2 : 0),
  topicsOf: (c) => (c.topic ? [c.topic] : []),
  component: RobotSpeedWidget,
  settings: RobotSpeedSettings,
};
