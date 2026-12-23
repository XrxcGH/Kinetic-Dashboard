// Hardware: Robot health first (the Hubs and Loop cards, pages/hardware/HealthSection.tsx), then the robot
// configuration's devices grouped by type (with Copy device report: plain text, nothing sent), a check of the device
// names the code expects (one letter or a capital off is the usual mistake), live readings (hardware monitor), and the
// Device Tester (motor power or velocity in ticks/s with an RPM view, run for a chosen 1 to 10 s from one click after a
// 3 s countdown so one person can watch the mechanism, or hold-to-run with "Require holding the button"; Identify, the
// sign check, a 10 s strip chart on each card, the paired-motor nudge, the servo range finder, STOP ALL, the current
// limit, the guard's fault banner with Clear, and each motor's last-run statistics) through the built-in "Kinetic Device
// Tester" OpMode (DIAGNOSTICS-SPEC §3.4, §4.5; MECHANISM-TOOLS-SPEC §4.8 (a) to (g); SOLO-TESTING-SPEC §4.6).
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  DEVICE_TESTER_CHECKS,
  DEVICE_TESTER_OPMODE,
  DIAG_TOPICS,
  SIGN_CHECK_RESULTS,
  TESTER_PAIR_RESULT_TOPIC,
  pairNudgeName,
  pairNudgeStatus,
  testerTopic,
  type DeviceInfo,
  type DeviceType,
  type PairNudgeStatus,
  type SignCheckResult,
} from '@shared/protocol';
import catalogJson from '@shared/motorCatalog.json';
import { parseMotorCatalog } from '@shared/motorCatalog';
import { robotRequestsBlocked, useRobot, useTopicValue } from '../robot/store';
import { useCompetitionOff } from '../robot/selectors';
import { OFF_NOT_RESPONDING } from '../robot/opMode';
import { initThenStart } from '../robot/initThenStart';
import { useNotResponding } from '../robot/reach';
import { askConfirm } from '../components/Modal';
import { Switch } from '../components/Switch';
import { Seg } from '../components/pickers';
import { notify, notifyError } from '../components/toast';
import { expectedDeviceNames, useNamesWithPrefix } from '../robot/discover';
import { checkExpectedNames, EXPECTED_NAMES_KEY, pickExpectedNames, scanCodeDeviceNames } from '../robot/nameCheck';
import { connectionText } from '../robot/deviceLinks';
import { formatVolts } from '../robot/format';
import { groupHwNames, HW_PREFIX, sortProps, useHwMonitor } from '../robot/hw';
import { HwMonitorSwitch, HwValue } from '../widgets/special/HardwareMonitorWidget';
import { opModeStopReason, useOpModeActions } from '../components/OpModeRunner';
import { useCancelInputs, useCountdown, type CancelInput } from '../tuning/useCountdown';
import { RunOverlay } from '../tuning/RunOverlay';
import { isCancelledText, withEscNote } from '../tuning/escStop';
import { REFUSE_FOCUS, REFUSE_PRACTICE, isEscKey, startFocusOk, type RunViewState } from '../tuning/runModel';
import { getRunSettings, useRunSession, useRunSettings } from '../tuning/runSettings';
import { playCue } from '../tuning/runCues';
import { PracticeStop } from '../tuning/PracticeStop';
import { Empty, HeadButton, Icon, PanelCard } from '../components/panelKit';
import { usePersistentState } from '../lib/storage';
import { errorText } from '../lib/text';
import { navigate } from '../lib/nav';
import { TESTER_LIMIT_AMPS_RANGE, useDiagSettings, useProjectDir } from '../lib/appSettings';
import { isElectron, native } from '../lib/ipc';
import { StateIcon } from '../widgets/basic/common';
import { NotConnected } from '../components/notConnected';
import { HealthSection } from './hardware/HealthSection';
import { WiringHints } from './hardware/WiringHints';
import { RobotCheckCard } from './hardware/RobotCheckCard';
import { SettingsSnapshot } from './hardware/SettingsSnapshot';
import { TimeChart, type ChartSeries } from '../widgets/basic/TimeChart';
import { useBoxSize } from '../components/diag/useBoxSize';
import { ServoRangeFinder, requestHw, useServoCommand } from '../components/ServoRangeFinder';
import { parsePresets, rangeFromMarks, type ServoMarks, type ServoPreset } from '../components/servoRange';
import { DEVICE_TYPE_LABEL as TYPE_LABEL, DEVICE_TYPE_ORDER as TYPE_ORDER, deviceReportText } from './hardware/deviceReport';
import {
  choiceMotor,
  countsPerRev,
  IDENTIFY,
  maxTicksPerSec,
  OTHER_MOTOR,
  parseCountsPerRev,
  rpmText,
  servoWiggle,
  signed,
  snapVelocity,
  VELOCITY_PRESETS,
  velocityStep,
  type MotorChoice,
} from './hardware/velocity';
import { parseDecimal } from '../lib/num';
import '../components/panelKit.css';
import './hardware/hardware.css';

/** The FTC motor catalog (bad rows are skipped by the parser), for the velocity control's counts per revolution. */
const CATALOG = parseMotorCatalog(catalogJson).motors;

// ------------------------------------------------------------------------------------------------ expected names

/** Device names found in the project's code (null while scanning, or without a project folder). */
function useCodeDeviceNames(): { names: string[]; files: number } | null {
  const [projectDir] = useProjectDir();
  const [found, setFound] = useState<{ names: string[]; files: number } | null>(null);
  useEffect(() => {
    if (!isElectron || !projectDir) return setFound(null);
    let alive = true;
    scanCodeDeviceNames(projectDir, native.fs).then(
      (r) => alive && setFound(r),
      () => alive && setFound(null),
    );
    return () => {
      alive = false;
    };
  }, [projectDir]);
  return found;
}

function ExpectedNames({ devices, checked }: { devices: DeviceInfo[]; checked: boolean }) {
  const groups = useRobot((s) => s.tunables);
  const fromTunables = useMemo(() => expectedDeviceNames(groups), [groups]);
  const fromCode = useCodeDeviceNames();
  const [custom, setCustom] = usePersistentState<string[] | null>(EXPECTED_NAMES_KEY, null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  // Precedence: your own list, then a Hardware group of text tunables, then the names the code passes to hardwareMap.
  const { expected, autoSource } = pickExpectedNames(custom, fromTunables, fromCode?.names);
  const check = checkExpectedNames(expected, devices.map((d) => d.name));
  const { results, extra } = check;
  const missing = check.missing.length;
  const sourceHint = custom
    ? 'Your own list (saved on this laptop).'
    : autoSource === 'tunables'
      ? 'From the robot: the text constants in Hardware groups of the tunables (for example Constants.Hardware.FRONT_LEFT_MOTOR = "frontLeft").'
      : autoSource === 'code'
        ? `Found in your code: the names passed to hardwareMap in ${fromCode!.files} source file${fromCode!.files === 1 ? '' : 's'} of the project folder.`
        : fromCode
          ? 'No hardwareMap names found in the project folder. Press Edit list to type the names your code uses.'
          : 'Choose the project folder (Code & Deploy) to find the names in your code, or press Edit list to type them.';
  // With no names, the centered empty state carries the hint (one centered block, not a left-aligned line above it).
  const showEmpty = !editing && expected.length === 0;

  return (
    <PanelCard
      icon="clipboard"
      title="Expected names"
      sub="Does the robot configuration have every device the code asks for?"
      actions={
        <HeadButton
          icon={editing ? 'x' : 'pencil'}
          label={editing ? 'Cancel' : 'Edit list'}
          showLabel
          onClick={() => {
            setDraft(expected.join('\n'));
            setEditing(!editing);
          }}
        />
      }
    >
      <div className="sp-col" style={{ gap: 12 }}>
        {!showEmpty && (
          <div className="row" style={{ gap: 10 }}>
            {expected.length > 0 &&
              (!checked ? (
                <span className="badge off" aria-live="polite">
                  ○ {expected.length} name{expected.length === 1 ? '' : 's'}, not checked yet
                </span>
              ) : missing ? (
                <span className="badge err" aria-live="polite">
                  ✕ {missing} missing
                </span>
              ) : (
                <span className="badge ok" aria-live="polite">
                  ✓ All {expected.length} present
                </span>
              ))}
            <span className="hint" style={{ flex: '1 1 260px', minWidth: 0 }}>
              {sourceHint}
              {!checked && expected.length > 0 && ' Connect to the robot to check them against its configuration.'}
            </span>
          </div>
        )}
        {editing ? (
          <div className="col" style={{ gap: 10 }}>
            <textarea className="textarea mono" rows={8} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Expected device names, one per line" spellCheck={false} />
            <div className="row">
              <button
                className="btn primary"
                onClick={() => {
                  setCustom(
                    draft
                      .split(/\n|,/)
                      .map((s) => s.trim())
                      .filter(Boolean),
                  );
                  setEditing(false);
                }}
              >
                <Icon name="check" size={15} /> Save list
              </button>
              <button
                className="btn ghost"
                onClick={() => {
                  setCustom(null);
                  setEditing(false);
                }}
              >
                Use the names from the code
              </button>
            </div>
          </div>
        ) : expected.length === 0 ? (
          <Empty icon={<StateIcon name="list" size={24} />} title="No expected names yet" page>
            {custom ? 'Press Edit list and type the device names your code uses, one per line.' : sourceHint}
          </Empty>
        ) : (
          <div className="table-box">
            <table className="table sp-hw-check" aria-label="Expected device names check">
              <thead>
                <tr>
                  <th>Name in the code</th>
                  <th>In the robot configuration?</th>
                  <th>Closest configured name</th>
                </tr>
              </thead>
              <tbody className="stagger">
                {results.map((r) => (
                  <tr key={r.name}>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {r.name}
                    </td>
                    <td>
                      {!checked ? (
                        <span className="badge off">○ Not checked</span>
                      ) : r.present ? (
                        <span className="badge ok">✓ Present</span>
                      ) : (
                        <span className="badge err">✕ Missing</span>
                      )}
                    </td>
                    <td>
                      {!checked ? (
                        ''
                      ) : r.close && r.close.distance <= 4 ? (
                        <span>
                          <span className="mono text-warn">"{r.close.name}"</span> <span className="hint">({r.close.hint}; rename one to match)</span>
                        </span>
                      ) : r.present ? (
                        ''
                      ) : (
                        <span className="hint">Nothing close: add it in Configure Robot</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!editing && extra.length > 0 && devices.length > 0 && (
          <div className="hint">
            Configured but not in the list: <span className="mono">{extra.join(', ')}</span>
          </div>
        )}
      </div>
    </PanelCard>
  );
}

// ------------------------------------------------------------------------------------------------ devices

function DevicesTable({ devices, connected }: { devices: DeviceInfo[]; connected: boolean }) {
  const hwNames = useNamesWithPrefix(HW_PREFIX);
  const hw = useMemo(() => groupHwNames(hwNames), [hwNames]);
  const byType = useMemo(() => {
    const m = new Map<DeviceType, DeviceInfo[]>();
    for (const d of devices) m.set(d.type, [...(m.get(d.type) ?? []), d]);
    return TYPE_ORDER.filter((t) => m.has(t)).map((t) => [t, m.get(t)!.sort((a, b) => a.name.localeCompare(b.name))] as const);
  }, [devices]);
  if (!devices.length)
    return connected ? (
      <Empty icon={<StateIcon name="list" size={24} />} title="No devices yet" page>
        The robot has not listed its active configuration yet, or the configuration has no devices.
      </Empty>
    ) : (
      <NotConnected icon="usb" what="the devices of its active configuration" compact />
    );
  return (
    <div className="col" style={{ gap: 18 }}>
      {byType.map(([type, list]) => {
        // a hub's nine readings are in the Hubs card (Robot health) above, with their units and verdicts: here they
        // would only make the table scroll sideways
        const props = type === 'LynxModule' ? [] : sortProps(Array.from(new Set(list.flatMap((d) => hw.get(d.name) ?? []))));
        return (
          <div key={type} className="col" style={{ gap: 8 }}>
            <h3 className="sp-section-title">
              {TYPE_LABEL[type] ?? type} <span className="badge off">{list.length}</span>
            </h3>
            {type === 'LynxModule' && <div className="hint">Readings for each hub are in the Hubs card above.</div>}
            <div className="table-box">
              <table className="table" aria-label={TYPE_LABEL[type] ?? type}>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Class</th>
                    <th>Connection</th>
                    {props.map((p) => (
                      <th key={p} style={{ textAlign: 'right' }}>
                        {p}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.map((d) => (
                    <tr key={d.name}>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        {d.name}
                      </td>
                      <td className="muted sp-ellipsis" style={{ maxWidth: 240 }} title={d.className}>
                        {d.className.split('.').pop()}
                      </td>
                      <td className="muted" title={d.connection ? `SDK: ${d.connection}` : undefined}>
                        {connectionText(d, devices)}
                      </td>
                      {props.map((p) => (
                        <td key={p} style={{ textAlign: 'right' }}>
                          {hw.get(d.name)?.includes(p) ? <HwValue name={`${HW_PREFIX}${d.name}/${p}`} /> : <span className="muted">·</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ Device Tester

/** The tester's hwSet props (currentLimit and clearFault ignore the name; the robot needs hello.features.diag for them). */
type TesterProp = 'power' | 'position' | 'velocity' | 'stop' | 'currentLimit' | 'clearFault';

function sendSet(name: string, prop: TesterProp, value?: number) {
  return useRobot.getState().send({ t: 'hwSet', name, prop, value });
}

/**
 * One tester command that reports a refusal or a lost connection as an error toast (unless `quiet`, for a try that will
 * be repeated); true when the robot accepted it.
 */
async function requestSet(what: string, prop: TesterProp, value?: number, quiet = false): Promise<boolean> {
  try {
    const r = await useRobot.getState().request({ t: 'hwSet', name: '*', prop, value }, 2000);
    if (r.ok) return true;
    if (!quiet) notify(`${what}: ${r.error ?? 'refused'}`, 'err');
  } catch (e) {
    if (!quiet) notify(`${what}: ${errorText(e)}`, 'err');
  }
  return false;
}

function stopAll() {
  sendSet('*', 'stop');
}

/**
 * Hold-to-run: resends the power (or, in velocity mode, the velocity in ticks/s) every 200 ms while held (dead-man),
 * sends 0 on release.  While `blocked` (the guard's latched fault) the button is disabled and says why; a hold that is
 * running when the fault arrives is let go.
 */
function HoldButton({
  name,
  prop = 'power',
  value,
  valueText,
  onHeld,
  blocked,
  describedBy,
}: {
  name: string;
  prop?: 'power' | 'velocity';
  value: number;
  /** The value as the accessible name says it ("power 0.30", "840 ticks per second"). */
  valueText: string;
  onHeld(h: boolean): void;
  blocked?: boolean;
  describedBy?: string;
}) {
  const [held, setHeld] = useState(false);
  const heldRef = useRef(false);
  const timer = useRef<number | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const quiet = useNotResponding();
  // the prop of the running hold: the release stops what the press started
  const propRef = useRef(prop);
  const release = () => {
    const was = heldRef.current || timer.current != null;
    if (timer.current != null) {
      clearInterval(timer.current);
      timer.current = null;
    }
    heldRef.current = false;
    if (was) {
      const p = propRef.current;
      sendSet(name, p, 0);
      window.setTimeout(() => sendSet(name, p, 0), 120);
      setHeld(false);
      onHeld(false);
    }
  };
  const press = async () => {
    if (heldRef.current) return;
    heldRef.current = true;
    const p = prop;
    propRef.current = p;
    setHeld(true);
    onHeld(true);
    timer.current = window.setInterval(() => sendSet(name, p, valueRef.current), 200);
    try {
      const r = await useRobot.getState().request({ t: 'hwSet', name, prop: p, value: valueRef.current }, 2000);
      if (!r.ok) {
        notify(`${name}: ${r.error ?? 'refused'}`, 'err');
        release();
      }
    } catch (e) {
      notify(`${name}: ${errorText(e)}`, 'err');
      release();
    }
  };
  useEffect(() => {
    const onBlur = () => heldRef.current && release();
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      if (timer.current != null) {
        clearInterval(timer.current);
        timer.current = null;
        sendSet(name, propRef.current, 0);
      }
    };
  }, []);
  useEffect(() => {
    if ((blocked || quiet) && (heldRef.current || timer.current != null)) release();
  }, [blocked, quiet]);
  if (blocked)
    return (
      <button type="button" className="btn sp-hold" disabled aria-describedby={describedBy} title="The guard stopped the tester: press Clear in the fault message first">
        <Icon name="nogo" size={15} /> Clear the fault to run again
      </button>
    );
  return (
    <button
      type="button"
      className={`btn sp-hold ${held ? 'held' : 'primary'}`}
      disabled={quiet}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        void press();
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={() => heldRef.current && release()}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          void press();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') release();
      }}
      aria-pressed={held}
      aria-label={`Hold to run ${name} at ${valueText}`}
      title={quiet ? OFF_NOT_RESPONDING : 'Hold (mouse or Space) to run; let go to stop'}
    >
      <Icon name={held ? 'record' : 'play'} size={15} /> {held ? 'Running: let go to stop' : 'Hold to run'}
    </button>
  );
}

// ------------------------------------------------------------------------------------------------ timed run (SOLO-TESTING-SPEC §4.6)

/** The countdown before a timed run sends anything (s). */
export const TESTER_COUNTDOWN_S = 3;
/** A timed run's length (s): 1 to 10, 3 until the card's More sets another. */
export const TESTER_RUN_S = Object.freeze({ min: 1, max: 10, initial: 3 });
/** How long an ended run view stays before it closes by itself (a fault or a refusal stays until closed). */
const TESTER_LINGER_MS = 3000;
export const TESTER_RUN_FAULT = 'The guard stopped the tester. Read the fault message, then press Clear.';
export const TESTER_RUN_OFF = 'Stopped: the Device Tester OpMode stopped.';
export const TESTER_RUN_SILENT = `${OFF_NOT_RESPONDING}, so Kinetic ended the run.`;

/** Why a stop input ended a timed run; Esc also ended the tester OpMode. */
function testerStopReason(i: CancelInput): string {
  const why = opModeStopReason(i);
  return i.via === 'key' && isEscKey(i.key) ? withEscNote(why) : why;
}

/** A stored run length as whole seconds from 1 to 10 (3 for anything that is not a number). */
export function testerRunSeconds(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : TESTER_RUN_S.initial;
  return Math.min(TESTER_RUN_S.max, Math.max(TESTER_RUN_S.min, n));
}

/** "Ran for 3 s." */
export function testerDoneText(seconds: number): string {
  return `Ran for ${seconds} s.`;
}

type TimedRun = { phase: 'counting' } | { phase: 'running'; at: number } | { phase: 'ended'; end: RunViewState; reason: string };

interface RunProps {
  name: string;
  prop?: 'power' | 'velocity';
  value: number;
  /** The value as the accessible name says it ("power 0.30", "840 ticks per second"). */
  valueText: string;
  /** The value as the run view shows it ("Power +0.30", "+840 ticks/s"). */
  keyText: string;
  /** The timed run's length (s). */
  seconds: number;
  /** The tester runs, live, outside competition mode. */
  allowed: boolean;
  onHeld(h: boolean): void;
  blocked?: boolean;
  describedBy?: string;
}

/**
 * Timed run: one click, a TESTER_COUNTDOWN_S countdown (useCountdown: nothing is sent while it counts), then the power
 * (or the velocity in ticks/s) is resent every 200 ms for `seconds`, and 0 is sent twice at the end.  Any key (Space
 * included), a click, gamepad input, blur, a hidden window, leaving the page, a connection change, the tester stopping,
 * a latched fault, and unmount stop it; Esc also reaches STOP ALL.  The robot's 1 s dead-man stays.  The first run of
 * the app session waits for Practice stop.  While `blocked` (the guard's latched fault) the button is disabled and says
 * why.
 */
function TimedRunButton({ name, prop = 'power', value, valueText, keyText, seconds, allowed, onHeld, blocked, describedBy }: RunProps) {
  const practiced = useRunSession((s) => s.practicedThisSession);
  const countdown = useCountdown();
  const [run, setRunState] = useState<TimedRun | null>(null);
  const runRef = useRef<TimedRun | null>(null);
  const quiet = useNotResponding();
  const setRun = (r: TimedRun | null) => {
    runRef.current = r;
    setRunState(r);
  };
  const resend = useRef<number | null>(null);
  const endTimer = useRef<number | null>(null);
  const token = useRef(0);
  const valueRef = useRef(value);
  valueRef.current = value;
  // the prop and the length of the run under way: its end stops what its start sent
  const propRef = useRef(prop);
  const secondsRef = useRef(seconds);
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const onHeldRef = useRef(onHeld);
  onHeldRef.current = onHeld;
  const lastKey = useRef<string | null>(null);
  const [, setFrame] = useState(0);

  const clearTimers = () => {
    if (resend.current != null) window.clearInterval(resend.current);
    if (endTimer.current != null) window.clearTimeout(endTimer.current);
    resend.current = null;
    endTimer.current = null;
  };
  /** Ends the run: the resend stops and 0 is sent twice when it was running; the run view says why. */
  const end = (state: RunViewState, reason: string) => {
    const r = runRef.current;
    if (!r || r.phase === 'ended') return;
    if (r.phase === 'running') {
      clearTimers();
      const p = propRef.current;
      sendSet(name, p, 0);
      window.setTimeout(() => sendSet(name, p, 0), 120);
      onHeldRef.current(false);
    }
    setRun({ phase: 'ended', end: state, reason });
    // a canceled or refused countdown already played its cue (useCountdown)
    if (state !== 'cancelled' && state !== 'refused') playCue(state === 'done' ? 'done' : state === 'fault' ? 'fault' : 'stopped', getRunSettings());
  };
  const begin = () => {
    if (runRef.current?.phase !== 'counting') return;
    const p = propRef.current;
    const secs = secondsRef.current;
    const mine = ++token.current;
    setRun({ phase: 'running', at: performance.now() });
    onHeldRef.current(true);
    resend.current = window.setInterval(() => sendSet(name, p, valueRef.current), 200);
    endTimer.current = window.setTimeout(() => end('done', testerDoneText(secs)), secs * 1000);
    const refused = (why: string) => {
      if (token.current === mine && runRef.current?.phase === 'running') end('fault', `${name}: ${why}`);
    };
    useRobot
      .getState()
      .request({ t: 'hwSet', name, prop: p, value: valueRef.current }, 2000)
      .then(
        (r) => !r.ok && refused(r.error ?? 'refused'),
        (e) => refused(errorText(e)),
      );
  };
  /** The start gate: asked at the click, every second, and again at 0 (focus included). */
  const gate = (): string | null => {
    const s = useRobot.getState();
    if (robotRequestsBlocked(s)) return 'Competition mode is on: the tester sends nothing to the robot.';
    if (s.status !== 'connected' || s.source !== 'live') return 'Needs a live connection to the robot.';
    if (s.notResponding) return `${OFF_NOT_RESPONDING}.`;
    const os = s.opModeState;
    if (!(os?.name === DEVICE_TESTER_OPMODE && (os.state === 'INIT' || os.state === 'RUNNING'))) return 'Start the Device Tester first.';
    if (blockedRef.current) return TESTER_RUN_FAULT;
    if (typeof document !== 'undefined' && !startFocusOk(document)) return REFUSE_FOCUS;
    return null;
  };
  const start = (startKey: string | null) => {
    if (runRef.current || blockedRef.current || !useRunSession.getState().practicedThisSession) return;
    propRef.current = prop;
    secondsRef.current = seconds;
    setRun({ phase: 'counting' });
    countdown.start({
      seconds: TESTER_COUNTDOWN_S,
      gate,
      label: name,
      instruction: 'Step back and watch the mechanism.',
      startKey,
      onFire: begin,
      onCancel: (reason) => end(isCancelledText(reason) ? 'cancelled' : 'refused', reason),
      // a stop pressed at 0, before the run's own listeners are installed, still stops it
      onInputAfterFire: (i) => end('stopped', testerStopReason(i)),
    });
  };
  const dismiss = () => {
    const r = runRef.current;
    if (r?.phase === 'running') return;
    if (r?.phase === 'counting') countdown.cancel();
    setRun(null);
    countdown.reset();
  };

  const phase = run?.phase;
  // every stop input while it runs (the countdown's own are useCountdown's)
  useCancelInputs(phase === 'running', (i) => end('stopped', testerStopReason(i)));
  // the run view's clock
  useEffect(() => {
    if (phase !== 'running') return;
    const id = window.setInterval(() => setFrame((x) => x + 1), 200);
    return () => window.clearInterval(id);
  }, [phase]);
  // a latched fault, or the tester stopping, ends a countdown or a run
  useEffect(() => {
    const why = blocked ? TESTER_RUN_FAULT : quiet ? TESTER_RUN_SILENT : !allowed ? TESTER_RUN_OFF : null;
    if (!why) return;
    if (runRef.current?.phase === 'counting') countdown.cancel(why);
    else if (runRef.current?.phase === 'running') end(blocked ? 'fault' : 'stopped', why);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocked, quiet, allowed]);
  // an ended run view closes by itself after a moment, unless it shows a fault or a refusal
  const ended = run?.phase === 'ended' ? run.end : null;
  useEffect(() => {
    if (ended !== 'done' && ended !== 'stopped' && ended !== 'cancelled') return;
    const h = window.setTimeout(dismiss, TESTER_LINGER_MS);
    return () => window.clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended]);
  // unmount (leaving the page): the resend stops and 0 is sent twice
  useEffect(
    () => () => {
      if (runRef.current?.phase !== 'running') return;
      clearTimers();
      const p = propRef.current;
      sendSet(name, p, 0);
      window.setTimeout(() => sendSet(name, p, 0), 120);
      onHeldRef.current(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const view: RunViewState | null = !run ? null : run.phase === 'counting' ? 'counting' : run.phase === 'running' ? 'running' : run.end;
  const overlay = run && view && (
    <RunOverlay
      mode="full"
      state={view}
      title={name}
      instruction={run.phase === 'counting' ? countdown.instruction : undefined}
      keyNumber={keyText}
      secondsLeft={countdown.secondsLeft}
      elapsedS={run.phase === 'running' ? Math.min(secondsRef.current, (performance.now() - run.at) / 1000) : undefined}
      capS={secondsRef.current}
      legend="powered"
      reason={run.phase === 'ended' ? run.reason : null}
      graph={false}
      onStop={() => (run.phase === 'counting' ? countdown.cancel() : end('stopped', opModeStopReason({ via: 'click', onStop: true })))}
      onDismiss={dismiss}
    />
  );
  if (blocked)
    return (
      <>
        <button type="button" className="btn sp-hold" disabled aria-describedby={describedBy} title="The guard stopped the tester: press Clear in the fault message first">
          <Icon name="nogo" size={15} /> Clear the fault to run again
        </button>
        {overlay}
      </>
    );
  return (
    <>
      <button
        type="button"
        className="btn sp-hold primary"
        disabled={!practiced || quiet}
        onKeyDown={(e) => (lastKey.current = e.key)}
        onClick={(e) => start(e.detail === 0 && lastKey.current === 'Enter' ? 'Enter' : null)}
        aria-label={`Run ${name} at ${valueText} for ${seconds} s`}
        title={quiet ? OFF_NOT_RESPONDING : practiced ? `Runs it for ${seconds} s after a ${TESTER_COUNTDOWN_S} s countdown. Any key or a click stops it.` : REFUSE_PRACTICE}
      >
        <Icon name="play" size={15} /> Run {seconds} s
      </button>
      {overlay}
    </>
  );
}

/** A motor card's run control: the timed run, or hold-to-run with "Require holding the button" (Run options). */
function MotorRun(p: RunProps) {
  const requireHold = useRunSettings().requireHold;
  if (requireHold) return <HoldButton name={p.name} prop={p.prop} value={p.value} valueText={p.valueText} onHeld={p.onHeld} blocked={p.blocked} describedBy={p.describedBy} />;
  return <TimedRunButton {...p} />;
}

/** Track fill of a .sp-range slider from fraction a to fraction b (0..1), lined up with the thumb's center. */
function rangeFill(a: number, b: number): React.CSSProperties {
  const at = (f: number) => `calc(11px + (100% - 22px) * ${Math.max(0, Math.min(1, f)).toFixed(4)})`;
  return { ['--sp-a' as string]: at(Math.min(a, b)), ['--sp-b' as string]: at(Math.max(a, b)) } as React.CSSProperties;
}

/** A finite number from a topic value, or null. */
function finite(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * The guard's statistics of a motor's last run (Tester/<motor>/peakA and meanA) and, on the card run last, the lowest
 * hub input voltage of that run (Tester/MinV).  Nothing until the robot publishes them.
 */
function HoldStats({ name, motor, last }: { name: string; motor: boolean; last: boolean }) {
  const peak = finite(useTopicValue(motor ? testerTopic(name, 'peakA') : undefined));
  const mean = finite(useTopicValue(motor ? testerTopic(name, 'meanA') : undefined));
  const minV = finite(useTopicValue(last ? DIAG_TOPICS.testerMinV : undefined));
  const amps = [peak != null && `peak ${peak.toFixed(1)} A`, mean != null && `average ${mean.toFixed(1)} A`].filter(Boolean);
  if (!amps.length && minV == null) return null;
  return (
    <div className="sp-dev-stats" role="group" aria-label={`${name} last run`}>
      {amps.length > 0 && <span>Last run: {amps.join(', ')}</span>}
      {minV != null && <span>Lowest hub input {formatVolts(minV)}</span>}
    </div>
  );
}

/** The catalog grouped by vendor, for the motor picker. */
const VENDORS: [string, typeof CATALOG][] = [...new Set(CATALOG.map((m) => m.vendor))].map((v) => [v, CATALOG.filter((m) => m.vendor === v)]);

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

/**
 * Identify a motor or continuous servo (§4.8 (b)): IDENTIFY.power for IDENTIFY.ms, then 0 (twice, as a release does).
 * The stop is timed from the send, not from the robot's answer; a refusal shows as an error toast.
 */
async function identifyMotor(name: string) {
  const answer = useRobot
    .getState()
    .request({ t: 'hwSet', name, prop: 'power', value: IDENTIFY.power }, 2000)
    .then(
      (r) => (r.ok ? null : (r.error ?? 'refused')),
      (e) => errorText(e),
    );
  await sleep(IDENTIFY.ms);
  sendSet(name, 'power', 0);
  window.setTimeout(() => sendSet(name, 'power', 0), 120);
  const error = await answer;
  if (error) notify(`Identify ${name}: ${error}`, 'err');
}

/** Identify a positional servo: a small wiggle around its commanded position and back (servoWiggle). */
async function identifyServo(name: string, from: number): Promise<number> {
  const steps = servoWiggle(from);
  try {
    const r = await useRobot.getState().request({ t: 'hwSet', name, prop: 'position', value: steps[0] }, 2000);
    if (!r.ok) {
      notify(`Identify ${name}: ${r.error ?? 'refused'}`, 'err');
      return from;
    }
  } catch (e) {
    notify(`Identify ${name}: ${errorText(e)}`, 'err');
    return from;
  }
  for (const p of steps.slice(1)) {
    await sleep(IDENTIFY.servoStepMs);
    sendSet(name, 'position', p);
  }
  return steps[steps.length - 1];
}

/**
 * The Identify button: disabled with the reason (title, and aria-describedby the text that explains it) when it cannot
 * run.  Busy while the nudge runs.
 */
function IdentifyButton({ name, reason, describedBy, run }: { name: string; reason: string | null; describedBy?: string; run(): Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={`btn small sp-identify ${busy ? 'busy' : ''}`}
      disabled={!!reason}
      aria-disabled={busy || undefined}
      aria-describedby={reason ? describedBy : undefined}
      aria-label={`Identify ${name}`}
      title={reason ?? 'Moves it a little, so you can see which device has this name'}
      onClick={async () => {
        // busy stays focusable (aria-disabled), so a keyboard user keeps their place while the nudge runs
        if (busy) return;
        setBusy(true);
        try {
          await run();
        } finally {
          setBusy(false);
        }
      }}
    >
      <Icon name="target" size={14} /> Identify
    </button>
  );
}

/** Why a device cannot be commanded right now (null when it can), and the id of the text that says so. */
interface CardGate {
  /** The tester runs (INIT or RUNNING). */
  active: boolean;
  /** Connected, live, and not in competition mode (R704). */
  canSend: boolean;
  /** Connected, but the robot is not responding. */
  quiet: boolean;
  /** Competition mode is on (it says so rather than asking for a connection). */
  competition: boolean;
  /** The id of the tester status text (it says to start the tester). */
  notActiveId: string;
}

function gateReason(g: CardGate): [string | null, string | undefined] {
  // competition mode first: the tester cannot be started then, so "start the tester" would send the team the wrong way
  if (g.competition) return ['Competition mode is on: the tester sends nothing to the robot', undefined];
  if (!g.active) return ['Start the Device Tester first', g.notActiveId];
  if (!g.canSend) return ['Needs a live connection to the robot', undefined];
  if (g.quiet) return [OFF_NOT_RESPONDING, undefined];
  return [null, undefined];
}

// ------------------------------------------------------------------------------------------------ sign check (§4.8 (d))

/** The sign check's power: the middle of the robot's range (DEVICE_TESTER_CHECKS), forward. */
const SIGN_POWER = Math.round(((DEVICE_TESTER_CHECKS.signMinPower + DEVICE_TESTER_CHECKS.signMaxPower) / 2) * 100) / 100;

/** A check result as a badge (a mark and a word, never color alone) and a sentence that says what to do. */
interface CheckText {
  kind: 'ok' | 'warn' | 'err';
  mark: string;
  word: string;
  text: string;
}

const SIGN_TEXT: Record<SignCheckResult, CheckText> = {
  ok: { kind: 'ok', mark: '✓', word: 'OK', text: 'Positive power made the encoder count up.' },
  reversed: {
    kind: 'warn',
    mark: '⇄',
    word: 'Reversed',
    text: 'Positive power made the encoder count down. Reverse the motor (or the encoder) in your code so forward counts up.',
  },
  'no encoder change': {
    kind: 'err',
    mark: '✕',
    word: 'No encoder change',
    text: 'The encoder did not count. Check the encoder cable and that it is in the same port number as the motor.',
  },
  'current with no motion': {
    kind: 'err',
    mark: '✕',
    word: 'Current, no motion',
    text: 'It pulled current but did not move: a jam, an end stop, or a brake. Free it before running it again.',
  },
};

const isSignResult = (t: string): t is SignCheckResult => (SIGN_CHECK_RESULTS as readonly string[]).includes(t);

/** How long a check may take before the card says no result came (the checks themselves run 0.3 s). */
const CHECK_WAIT_MS = 2500;

/**
 * Waits for a check's result topic: after the press the robot empties it while the check runs, then writes the result
 * (or leaves it empty when the check was interrupted or refused on the robot).  Busy until then, or for at most
 * CHECK_WAIT_MS; `timedOut` says no result came in time (until the next press or a new result).
 */
function useCheckRun(text: string): { busy: boolean; timedOut: boolean; start(): void; stop(): void } {
  const [phase, setPhase] = useState<'idle' | 'sent' | 'running'>('idle');
  const [timedOut, setTimedOut] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (phase === 'sent' && !text) setPhase('running');
    else if (phase === 'running' && text) {
      window.clearTimeout(timer.current);
      setPhase('idle');
    }
  }, [phase, text]);
  // a result that arrives late replaces the message
  useEffect(() => {
    if (text) setTimedOut(false);
  }, [text]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return {
    busy: phase !== 'idle',
    timedOut,
    start() {
      setPhase('sent');
      setTimedOut(false);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        setPhase('idle');
        setTimedOut(true);
      }, CHECK_WAIT_MS);
    },
    stop() {
      window.clearTimeout(timer.current);
      setPhase('idle');
    },
  };
}

function CheckResult({ busy, timedOut = false, result }: { busy: boolean; timedOut?: boolean; result: CheckText | null }) {
  return (
    <p className="sp-check-result" aria-live="polite">
      {busy ? (
        <span className="badge off">○ Checking…</span>
      ) : timedOut ? (
        <>
          <span className="badge warn">
            <span aria-hidden>▲</span> No result
          </span>
          <span className="sp-check-text">
            The robot sent no result within {CHECK_WAIT_MS / 1000} s. It refuses a check while another motor is running, and a stopped check reports
            nothing. Stop the other motors and try again.
          </span>
        </>
      ) : result ? (
        <>
          <span className={`badge ${result.kind}`}>
            <span aria-hidden>{result.mark}</span> {result.word}
          </span>
          <span className="sp-check-text">{result.text}</span>
        </>
      ) : (
        <span className="sp-check-text">Not checked yet.</span>
      )}
    </p>
  );
}

/**
 * Sign check (§4.8 (d)): +SIGN_POWER for 0.3 s on the robot (hwSet signCheck), then Tester/<motor>/SignCheck says ok,
 * reversed, no encoder change, or current with no motion.  Only while nothing else moves (the robot refuses otherwise).
 */
function SignCheck({ name, reason, describedBy }: { name: string; reason: string | null; describedBy?: string }) {
  const raw = useTopicValue(testerTopic(name, 'SignCheck'));
  const text = typeof raw === 'string' ? raw.trim() : '';
  const run = useCheckRun(text);
  const result = !run.busy && isSignResult(text) ? SIGN_TEXT[text] : null;
  const press = async () => {
    if (run.busy) return;
    run.start();
    if (!(await requestHw(name, 'signCheck', SIGN_POWER, `Sign check ${name}`))) run.stop();
  };
  return (
    <div className="sp-dev-sign">
      <button
        type="button"
        className={`btn small sp-sign ${run.busy ? 'busy' : ''}`}
        disabled={!!reason}
        aria-disabled={run.busy || undefined}
        aria-describedby={reason ? describedBy : undefined}
        aria-label={`Sign check ${name}: power +${SIGN_POWER.toFixed(2)} for ${DEVICE_TESTER_CHECKS.signMs / 1000} s`}
        title={reason ?? `Runs it forward at +${SIGN_POWER} power for ${DEVICE_TESTER_CHECKS.signMs / 1000} s and checks that the encoder counts up`}
        onClick={() => void press()}
      >
        <Icon name="check" size={14} /> Sign check
      </button>
      <CheckResult busy={run.busy} timedOut={run.timedOut} result={result} />
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ strip chart (§4.8 (f))

/** The strip chart's window (s). */
const STRIP_SECONDS = 10;

type StripKind = 'motor' | 'crservo' | 'servo';

/**
 * The last 10 s of a device's live readings (hardware monitor): a motor's position (ticks) and velocity (ticks/s,
 * dashed, on its own scale), a continuous servo's power, a servo's commanded position; a motor's current in its own
 * strip only while the monitor sends it (HW/<motor>/current, at 5 Hz or slower).  A strip shows the shape of the motion
 * (no axis labels: the numbers are the live readings under it); nothing until the readings arrive.  Every line is
 * stepped: the robot sends a reading only when it changes, so a device at rest sends one sample and the line holds it
 * to now (a plain line would draw a lone dot, then nothing once that sample is 10 s old).
 */
function StripChart({ name, kind }: { name: string; kind: StripKind }) {
  const names = useNamesWithPrefix(`${HW_PREFIX}${name}/`);
  const has = (p: string) => names.includes(`${HW_PREFIX}${name}/${p}`);
  const topic = (p: string) => `${HW_PREFIX}${name}/${p}`;
  const series: ChartSeries[] = [];
  const legend: { label: string; color: string; dashed?: boolean }[] = [];
  if (kind === 'motor') {
    if (has('position')) {
      series.push({ topic: topic('position'), label: 'Position', color: 'var(--series-1)', stepped: true });
      legend.push({ label: 'Position (ticks)', color: 'var(--series-1)' });
    }
    if (has('velocity')) {
      const right = has('position');
      series.push({ topic: topic('velocity'), label: 'Velocity', color: 'var(--series-2)', dashed: true, stepped: true, axis: right ? 'right' : 'left' });
      legend.push({ label: right ? 'Velocity (ticks/s, own scale)' : 'Velocity (ticks/s)', color: 'var(--series-2)', dashed: true });
    }
  } else if (kind === 'crservo') {
    if (has('power')) {
      series.push({ topic: topic('power'), label: 'Power', color: 'var(--series-1)', stepped: true });
      legend.push({ label: 'Power', color: 'var(--series-1)' });
    }
  } else if (has('position')) {
    series.push({ topic: topic('position'), label: 'Commanded position', color: 'var(--series-1)', stepped: true });
    legend.push({ label: 'Commanded position', color: 'var(--series-1)' });
  }
  const current = kind === 'motor' && has('current');
  if (!series.length && !current) return null;
  return (
    <div className="sp-dev-strip" role="group" aria-label={`${name}, last ${STRIP_SECONDS} seconds`}>
      {series.length > 0 && (
        <>
          <Strip series={series} height={64} label={`${name}: ${legend.map((l) => l.label.toLowerCase()).join(' and ')} over the last ${STRIP_SECONDS} seconds`} yRange={kind === 'servo' ? [0, 1] : kind === 'crservo' ? [-1, 1] : undefined} />
          <ul className="sp-dev-legend">
            <li className="sp-dev-legend-when">Last {STRIP_SECONDS} s:</li>
            {legend.map((l) => (
              <li key={l.label}>
                <span className={`sp-dev-swatch ${l.dashed ? 'dashed' : ''}`} style={{ ['--sw' as string]: l.color } as React.CSSProperties} aria-hidden />
                {l.label}
              </li>
            ))}
          </ul>
        </>
      )}
      {current && (
        <>
          <Strip series={[{ topic: topic('current'), label: 'Current', color: 'var(--series-3)', stepped: true }]} height={40} label={`${name}: current in amps over the last ${STRIP_SECONDS} seconds`} yRange={[0, undefined]} />
          <ul className="sp-dev-legend">
            <li>
              <span className="sp-dev-swatch" style={{ ['--sw' as string]: 'var(--series-3)' } as React.CSSProperties} aria-hidden />
              Current (A)
            </li>
          </ul>
        </>
      )}
    </div>
  );
}

function Strip({ series, height, label, yRange }: { series: ChartSeries[]; height: number; label: string; yRange?: [number, number | undefined] }) {
  const [ref, size] = useBoxSize<HTMLDivElement>();
  return (
    <div ref={ref} className="sp-dev-chart" style={{ height }}>
      {size.width > 20 && size.height > 10 && (
        <TimeChart series={series} width={size.width} height={size.height} windowSec={STRIP_SECONDS} yMin={yRange?.[0]} yMax={yRange?.[1]} axes={false} grid={false} lineWidth={1.75} ariaLabel={label} />
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ paired nudge (§4.8 (g))

/** The pair nudge's quick powers (either sign, inside DEVICE_TESTER_CHECKS' pair range). */
const PAIR_POWERS = [-0.3, -0.2, -0.1, 0.1, 0.2, 0.3] as const;

const PAIR_TEXT: Record<PairNudgeStatus, Omit<CheckText, 'text'>> = {
  ok: { kind: 'ok', mark: '✓', word: 'Together' },
  diverged: { kind: 'err', mark: '✕', word: 'Diverged' },
  opposite: { kind: 'err', mark: '⇄', word: 'Opposite' },
  'no encoder change': { kind: 'err', mark: '✕', word: 'No encoder change' },
};

/**
 * Paired-motor nudge (§4.8 (g)): two motors that drive one mechanism (a two-motor lift) run together for 0.3 s at a low
 * power (hwSet pairNudge, name = pairNudgeName(a, b)), and the robot stops them early when their encoders diverge.
 * The result (TESTER_PAIR_RESULT_TOPIC) says whether they moved together.  Same guards as the other checks.
 */
function PairNudge({ motors, reason, describedBy }: { motors: string[]; reason: string | null; describedBy?: string }) {
  const id = useId();
  const [picked, setPicked] = useState<string[]>([]);
  const [power, setPower] = useState(0.2);
  const raw = useTopicValue(TESTER_PAIR_RESULT_TOPIC);
  const text = typeof raw === 'string' ? raw.trim() : '';
  const run = useCheckRun(text);
  const status = pairNudgeStatus(text);
  const at = text.indexOf(': ');
  const sentence = status && at >= 0 ? text.slice(at + 2) : '';
  const result: CheckText | null = !run.busy && status ? { ...PAIR_TEXT[status], text: sentence } : null;
  const chosen = picked.filter((n) => motors.includes(n));
  const why = reason ?? (chosen.length !== 2 ? 'Pick two motors first' : null);
  const toggle = (n: string, on: boolean) => setPicked((p) => (on ? [...p.filter((x) => x !== n), n].slice(-2) : p.filter((x) => x !== n)));
  const press = async () => {
    if (run.busy || chosen.length !== 2) return;
    run.start();
    if (!(await requestHw(pairNudgeName(chosen[0], chosen[1]), 'pairNudge', power, `Nudge ${chosen[0]} and ${chosen[1]}`))) run.stop();
  };
  const pct = (p: number) => `${p > 0 ? '+' : '−'}${Math.abs(p).toFixed(1)}`;
  return (
    <div className="sp-pair" data-pair-nudge>
      <fieldset className="sp-pair-pick">
        <legend className="sp-pair-legend" id={`${id}-legend`}>
          Two motors that drive one mechanism
        </legend>
        <div className="sp-pair-motors">
          {motors.map((n) => (
            <label key={n} className="checkbox sp-pair-motor" title={n}>
              <input type="checkbox" checked={chosen.includes(n)} onChange={(e) => toggle(n, e.target.checked)} />
              <span className="mono sp-ellipsis">{n}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="sp-pair-run">
        <div className="sp-chiprow" role="group" aria-label="Pair nudge power">
          {PAIR_POWERS.map((p) => (
            <button type="button" key={p} className={`sp-quick ${power === p ? 'on' : ''}`} aria-pressed={power === p} onClick={() => setPower(p)} aria-label={`Nudge power ${pct(p)}`}>
              {pct(p)}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`btn small sp-pair-go ${run.busy ? 'busy' : ''}`}
          disabled={!!why}
          aria-disabled={run.busy || undefined}
          aria-describedby={reason ? describedBy : undefined}
          title={why ?? `Runs both at ${pct(power)} power for ${DEVICE_TESTER_CHECKS.pairMs / 1000} s; stops early if they drift apart`}
          onClick={() => void press()}
        >
          <Icon name="play" size={14} /> Nudge both
        </button>
      </div>
      <p className="hint sp-pair-hint">
        {chosen.length === 2
          ? `${chosen[0]} and ${chosen[1]} run together for ${DEVICE_TESTER_CHECKS.pairMs / 1000} s at ${pct(power)} power and stop early if their encoders drift apart.`
          : 'Pick the two motors of a two-motor lift or arm. They run together briefly, and the check says whether they moved the same way and the same amount.'}
      </p>
      <CheckResult busy={run.busy} timedOut={run.timedOut} result={result} />
    </div>
  );
}

type DriveMode = 'power' | 'velocity';

function MotorCard({
  d,
  blocked,
  describedBy,
  last,
  onHold,
  gate,
}: {
  d: DeviceInfo;
  blocked: boolean;
  describedBy: string;
  last: boolean;
  onHold(name: string): void;
  gate: CardGate;
}) {
  // velocity control is the hub's (DcMotorEx.setVelocity, RUN_USING_ENCODER): motors only, not continuous servos
  const canVelocity = d.type === 'DcMotor';
  const [savedMode, setMode] = usePersistentState<DriveMode>(`kinetic.hw.driveMode.${d.name}`, 'power');
  const mode: DriveMode = canVelocity && savedMode === 'velocity' ? 'velocity' : 'power';
  const [power, setPower] = useState(0.3);
  const [savedChoice, setChoice] = usePersistentState<MotorChoice>(`kinetic.hw.motorModel.${d.name}`, { motor: '' });
  const choice: MotorChoice = savedChoice && typeof savedChoice.motor === 'string' ? savedChoice : { motor: '' };
  const [cprText, setCprText] = useState(choice.cpr != null ? String(choice.cpr) : '');
  const cpr = countsPerRev(choice, CATALOG);
  const picked = choiceMotor(choice, CATALOG);
  const max = maxTicksPerSec(choice, CATALOG);
  const step = velocityStep(max);
  const lim = Math.floor(max / step) * step;
  const [rawTicks, setTicks] = useState(() => snapVelocity(0.3 * max, max));
  // kept inside the picked motor's range (a slower motor picked after a fast one)
  const ticks = snapVelocity(rawTicks, max);
  const rpm = rpmText(ticks, cpr);
  const [held, setHeld] = useState(false);
  const id = useId();
  const onHeld = (h: boolean) => {
    setHeld(h);
    if (h) onHold(d.name);
  };
  const requireHold = useRunSettings().requireHold;
  const [savedSeconds, setSeconds] = usePersistentState<number>(`kinetic.hw.runSeconds.${d.name}`, TESTER_RUN_S.initial);
  const seconds = testerRunSeconds(savedSeconds);
  const allowed = gate.active && gate.canSend;
  const [gateText, gateId] = gateReason(gate);
  const identifyReason =
    gateText ?? (blocked ? 'The guard stopped the tester: press Clear in the fault message first' : held ? (requireHold ? 'Let go of Hold to run first' : 'Wait for the run to end') : null);
  const identifyDescribedBy = gateText ? gateId : blocked ? describedBy : undefined;
  const commitCpr = () => {
    const n = parseCountsPerRev(cprText);
    setChoice({ motor: OTHER_MOTOR, cpr: n });
    setCprText(n != null ? String(n) : '');
  };
  const pct = (f: number) => `${f > 0 ? '+' : '−'}${Math.round(Math.abs(f) * 100)}%`;
  return (
    <div className={`sp-dev ${held ? 'active' : ''}`}>
      <div className="sp-dev-head">
        <span className="sp-dev-name sp-ellipsis" title={d.name}>
          {d.name}
        </span>
        <span className="badge off">{d.type === 'CRServo' ? 'CR servo' : 'Motor'}</span>
      </div>
      <div className="sp-dev-tools">
        {canVelocity && (
          <Seg<DriveMode>
            ariaLabel={`${d.name} control`}
            value={mode}
            disabled={held}
            onChange={setMode}
            options={[
              { value: 'power', label: 'Power', title: 'Run it at a power from −1 to +1' },
              { value: 'velocity', label: 'Velocity', title: 'Run it at a speed in ticks/s (the hub’s velocity control; the motor’s encoder must be plugged in)' },
            ]}
          />
        )}
        <IdentifyButton name={d.name} reason={identifyReason} describedBy={identifyDescribedBy} run={() => identifyMotor(d.name)} />
      </div>
      {mode === 'power' ? (
        <>
          <div className="sp-dev-head">
            <span className="label">Power</span>
            <span className="sp-dev-value">
              {power > 0 ? '+' : power < 0 ? '−' : ''}
              {Math.abs(power).toFixed(2)}
            </span>
          </div>
          <input
            type="range"
            className="sp-range"
            min={-1}
            max={1}
            step={0.05}
            value={power}
            onChange={(e) => setPower(Number(e.target.value))}
            style={rangeFill(0.5, (power + 1) / 2)}
            aria-label={`${d.name} power`}
          />
          <div className="sp-chiprow" role="group" aria-label={`${d.name} power presets`}>
            {[-1, -0.5, -0.2, 0.2, 0.5, 1].map((p) => (
              <button type="button" key={p} className={`sp-quick ${power === p ? 'on' : ''}`} aria-pressed={power === p} onClick={() => setPower(p)} aria-label={`Set power ${p}`}>
                {p > 0 ? '+' : '−'}
                {Math.abs(p)}
              </button>
            ))}
          </div>
          <MotorRun
            name={d.name}
            value={power}
            valueText={`power ${power.toFixed(2)}`}
            keyText={`Power ${power > 0 ? '+' : power < 0 ? '−' : ''}${Math.abs(power).toFixed(2)}`}
            seconds={seconds}
            allowed={allowed}
            onHeld={onHeld}
            blocked={blocked}
            describedBy={describedBy}
          />
        </>
      ) : (
        <>
          <label className="sp-dev-field" htmlFor={`${id}-motor`}>
            <span className="label">Motor</span>
            <select
              id={`${id}-motor`}
              className="select small"
              value={choice.motor}
              title={picked ? `${picked.vendor} ${picked.model}` : undefined}
              disabled={held}
              onChange={(e) => {
                const v = e.target.value;
                setChoice(v === OTHER_MOTOR ? { motor: v, cpr: parseCountsPerRev(cprText) } : { motor: v });
              }}
            >
              <option value="">Not chosen (no RPM)</option>
              {VENDORS.map(([vendor, motors]) => (
                <optgroup key={vendor} label={vendor}>
                  {motors.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.model}
                    </option>
                  ))}
                </optgroup>
              ))}
              <option value={OTHER_MOTOR}>Other (type the counts)</option>
              {choice.motor && choice.motor !== OTHER_MOTOR && !picked && <option value={choice.motor}>{choice.motor} (not in this version’s motor list)</option>}
            </select>
          </label>
          {choice.motor === OTHER_MOTOR && (
            <label className="sp-dev-field" htmlFor={`${id}-cpr`}>
              <span className="label">Counts per revolution</span>
              <input
                id={`${id}-cpr`}
                className="input small mono sp-dev-cpr"
                inputMode="decimal"
                value={cprText}
                placeholder="537.7"
                onChange={(e) => setCprText(e.target.value.replace(/[^\d.,]/g, ''))}
                onBlur={commitCpr}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
            </label>
          )}
          <div className="sp-dev-head">
            <span className="label">Velocity</span>
            <span className="sp-dev-value">
              {signed(ticks)} <span className="sp-dev-unit">ticks/s</span>
            </span>
          </div>
          <div className="sp-dev-rpm">
            {rpm ?? (choice.motor === OTHER_MOTOR ? 'Type the counts per revolution to see RPM' : 'Pick the motor to see RPM')}
          </div>
          <input
            type="range"
            className="sp-range"
            min={-lim}
            max={lim}
            step={step}
            value={ticks}
            onChange={(e) => setTicks(Number(e.target.value))}
            style={rangeFill(0.5, (ticks + lim) / (2 * lim))}
            aria-label={`${d.name} velocity in ticks per second`}
            aria-valuetext={`${ticks} ticks per second${rpm ? `, ${rpm}` : ''}`}
          />
          <div className="sp-chiprow" role="group" aria-label={`${d.name} velocity presets, percent of free speed`}>
            {VELOCITY_PRESETS.map((f) => {
              const v = snapVelocity(f * max, max);
              const what = `${pct(f)} of free speed: ${signed(v)} ticks/s${cpr ? ` (${rpmText(v, cpr)})` : ''}`;
              return (
                <button type="button" key={f} className={`sp-quick ${ticks === v ? 'on' : ''}`} aria-pressed={ticks === v} onClick={() => setTicks(v)} aria-label={`Set velocity ${what}`} title={what}>
                  {pct(f)}
                </button>
              );
            })}
          </div>
          <MotorRun
            name={d.name}
            prop="velocity"
            value={ticks}
            valueText={`${ticks} ticks per second${rpm ? ` (${rpm})` : ''}`}
            keyText={`${signed(ticks)} ticks/s${rpm ? ` (${rpm})` : ''}`}
            seconds={seconds}
            allowed={allowed}
            onHeld={onHeld}
            blocked={blocked}
            describedBy={describedBy}
          />
        </>
      )}
      {!requireHold && (
        <details className="sp-details">
          <summary>More</summary>
          <div className="sp-details-body">
            <label className="sp-dev-field" htmlFor={`${id}-seconds`}>
              <span className="label">Run time</span>
              <select id={`${id}-seconds`} className="select small" value={seconds} disabled={held} onChange={(e) => setSeconds(testerRunSeconds(Number(e.target.value)))}>
                {Array.from({ length: TESTER_RUN_S.max - TESTER_RUN_S.min + 1 }, (_, i) => TESTER_RUN_S.min + i).map((n) => (
                  <option key={n} value={n}>
                    {n} s
                  </option>
                ))}
              </select>
            </label>
          </div>
        </details>
      )}
      {/* the sign check needs an encoder: motors only, not continuous servos */}
      {d.type === 'DcMotor' && <SignCheck name={d.name} reason={identifyReason} describedBy={identifyDescribedBy} />}
      <HoldStats name={d.name} motor={d.type === 'DcMotor'} last={last} />
      <StripChart name={d.name} kind={d.type === 'DcMotor' ? 'motor' : 'crservo'} />
      <LiveLine name={d.name} />
    </div>
  );
}

/** What the Hardware page keeps for a servo on this laptop: the marks, the named positions, and the feedback wire. */
interface ServoSaved {
  min: number | null;
  max: number | null;
  presets: ServoPreset[];
  feedback: string | null;
}
const NO_SERVO_SAVED: ServoSaved = { min: null, max: null, presets: [], feedback: null };
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function ServoCard({ d, gate, faulted, analogInputs }: { d: DeviceInfo; gate: CardGate; faulted: boolean; analogInputs: string[] }) {
  const [rawSaved, setSaved] = usePersistentState<ServoSaved>(`kinetic.hw.servoRange.${d.name}`, NO_SERVO_SAVED);
  const saved: ServoSaved = rawSaved && typeof rawSaved === 'object' ? rawSaved : NO_SERVO_SAVED;
  const marks: ServoMarks = { min: num(saved.min), max: num(saved.max) };
  const presets = parsePresets(saved.presets);
  const feedback = typeof saved.feedback === 'string' ? saved.feedback : null;
  const marked = rangeFromMarks(marks);
  const cmd = useServoCommand(d.name, marked.ok ? marked.range : null);
  const save = (patch: Partial<ServoSaved>) => setSaved({ min: marks.min, max: marks.max, presets, feedback, ...patch });
  // Identify wiggles around where the servo was told to go: this card's last command, else the robot's reading of it
  const from = cmd.from;
  const [gateText, gateId] = gateReason(gate);
  const reason = gateText ?? (from == null ? 'Set a position first: Identify wiggles the servo around where it was told to go' : null);
  return (
    <div className="sp-dev">
      <div className="sp-dev-head">
        <span className="sp-dev-name sp-ellipsis" title={d.name}>
          {d.name}
        </span>
        <span className="badge off">Servo</span>
      </div>
      <div className="sp-dev-tools">
        <IdentifyButton
          name={d.name}
          reason={reason}
          describedBy={gateId}
          run={async () => {
            if (from == null) return;
            cmd.setPos(await identifyServo(d.name, from));
          }}
        />
      </div>
      <ServoRangeFinder
        cmd={cmd}
        reason={gateText}
        describedBy={gateId}
        faulted={faulted}
        marks={marks}
        onMarks={(m) => save({ min: m.min, max: m.max })}
        presets={presets}
        onPresets={(p) => save({ presets: p })}
        analogInputs={analogInputs}
        feedback={feedback}
        onFeedback={(f) => save({ feedback: f })}
        compact
      />
      <StripChart name={d.name} kind="servo" />
      <LiveLine name={d.name} />
    </div>
  );
}

function LiveLine({ name }: { name: string }) {
  const raw = useNamesWithPrefix(`${HW_PREFIX}${name}/`);
  if (!raw.length) return null;
  const names = sortProps(raw.map((n) => n.split('/').pop() ?? n)).map((p) => `${HW_PREFIX}${name}/${p}`);
  return (
    <div className="sp-dev-live" aria-label={`${name} live readings`}>
      {names.map((n) => (
        <span key={n}>
          {n.split('/').pop()} <HwValue name={n} />
        </span>
      ))}
    </div>
  );
}

/**
 * The tester's current limit (DIAGNOSTICS-SPEC §4.5): 0.1 to 15 A for this session, starting at the Settings value
 * (diag.testerLimitAmps), sent as hwSet currentLimit when the tester starts and on every change while it runs.  "Off"
 * (currentLimit 0: no current or current-alert checks for this run; brownout and hub checks stay) only after a
 * confirmation that names the risk, and it turns back on when the tester stops.  Nothing is sent without a live
 * connection, in competition mode (R704), or to a robot library without the guard (hello.features.diag).
 */
function LimitControl({ active, canSend, supported }: { active: boolean; canSend: boolean; supported: boolean }) {
  const { testerLimitAmps } = useDiagSettings();
  const [amps, setAmps] = useState(testerLimitAmps);
  const [text, setText] = useState(String(testerLimitAmps));
  const [off, setOff] = useState(false);
  const id = useId();
  useEffect(() => {
    setAmps(testerLimitAmps);
    setText(String(testerLimitAmps));
  }, [testerLimitAmps]);
  useEffect(() => {
    if (!active) setOff(false);
  }, [active]);
  const value = off ? 0 : amps;
  const sent = useRef<number | null>(null);
  useEffect(() => {
    if (!active || !canSend || !supported) {
      sent.current = null;
      return;
    }
    if (sent.current === value) return;
    sent.current = value;
    // The robot reports INIT a moment before the tester OpMode takes device commands, so a refusal right at the start
    // is tried again (twice, 500 ms apart) before it shows as an error.
    let cancelled = false;
    let retry: number | undefined;
    const attempt = (left: number) => {
      void requestSet('Current limit', 'currentLimit', value, left > 0).then((ok) => {
        if (ok || cancelled) return;
        if (left > 0) retry = window.setTimeout(() => attempt(left - 1), 500);
        else if (sent.current === value) sent.current = null;
      });
    };
    attempt(2);
    return () => {
      cancelled = true;
      window.clearTimeout(retry);
    };
  }, [active, canSend, supported, value]);
  const { min, max } = TESTER_LIMIT_AMPS_RANGE;
  const commit = () => {
    const n = parseDecimal(text);
    if (!text.trim() || !Number.isFinite(n)) {
      setText(String(amps));
      return;
    }
    const v = Math.round(Math.min(max, Math.max(min, n)) * 10) / 10;
    setText(String(v));
    setAmps(v);
  };
  const setChecks = async (on: boolean) => {
    if (on) return setOff(false);
    const ok = await askConfirm({
      title: 'Turn off the current limit?',
      message:
        'The tester will not stop a stalled or jammed motor. A stalled motor keeps pulling high current while it runs: it can overheat, burn out, or break the mechanism. Brownout and hub checks stay on, and the limit turns back on when the tester stops.',
      okLabel: 'Turn off the limit',
      danger: true,
    });
    if (ok) setOff(true);
  };
  return (
    <div className="sp-limit">
      <div className="sp-limit-row">
        <label className="sp-limit-label" htmlFor={off ? undefined : id}>
          Current limit
        </label>
        {off ? (
          <span className="badge err">✕ Off</span>
        ) : (
          <span className="sp-limit-field">
            <input
              id={id}
              className="input mono sp-limit-input"
              inputMode="decimal"
              value={text}
              aria-describedby={`${id}-hint`}
              onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, ''))}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
                // Esc restores the field and, as everywhere on the card while the tester runs, still stops everything
                else if (e.key === 'Escape') setText(String(amps));
              }}
            />
            <span className="sp-limit-unit" aria-hidden="true">
              A
            </span>
          </span>
        )}
        <Switch
          checked={!off}
          onChange={(v) => void setChecks(v)}
          label="Current checks"
          disabled={!off && !(active && canSend && supported)}
          title={off || (active && canSend && supported) ? undefined : 'Current checks can be turned off only while the tester runs'}
        />
        <span className="hint sp-limit-hint" id={`${id}-hint`}>
          Stops a motor that stays above the limit for 0.3 s. {min} to {max} A; the starting value is in Settings &gt; Network &gt; Robot health.
        </span>
      </div>
      {!off && amps < 2 && (
        <div className="sp-warn">
          <span aria-hidden>▲</span>
          <span>Only for checking the guard on a free-spinning motor.</span>
        </div>
      )}
      {off && (
        <div className="sp-warn err">
          <span aria-hidden>▲</span>
          <span>Current checks are off until the tester stops: a stalled motor keeps pulling current while it runs.</span>
        </div>
      )}
      {!supported && <div className="sp-note">The robot's Kinetic library has no current limit or fault guard. Update the robot code with the current Kinetic robot library.</div>}
    </div>
  );
}

/** The guard's latched trip (Tester/Fault) with Clear (hwSet clearFault, which also re-enables a disabled motor). */
function FaultBanner({ id, message, canSend }: { id: string; message: string; canSend: boolean }) {
  const quiet = useNotResponding();
  const [clearing, setClearing] = useState(false);
  const clear = async () => {
    setClearing(true);
    try {
      await requestSet('Clear', 'clearFault');
    } finally {
      setClearing(false);
    }
  };
  return (
    <div className="sp-banner err sp-tester-fault" role="alert">
      <span className="sp-tester-fault-text" id={id}>
        <b>Fault:</b> {message}
      </span>
      <button type="button" className={`btn small ${clearing ? 'busy' : ''}`} onClick={() => void clear()} disabled={!canSend || quiet || clearing} title={quiet ? OFF_NOT_RESPONDING : undefined} aria-describedby={id}>
        <Icon name="check" size={14} /> Clear
      </button>
    </div>
  );
}

export function DeviceTester({ devices }: { devices: DeviceInfo[] }) {
  const has = useRobot((s) => s.opModes.some((o) => o.name === DEVICE_TESTER_OPMODE));
  const state = useRobot((s) => s.opModeState);
  const connected = useRobot((s) => s.status === 'connected');
  const live = useRobot((s) => s.source === 'live');
  const diag = useRobot((s) => !!s.hello?.features.diag);
  const competitionOff = useCompetitionOff();
  const rawFault = useTopicValue(DIAG_TOPICS.testerFault);
  const quiet = useNotResponding();
  const { busy, act } = useOpModeActions();
  const [lastHeld, setLastHeld] = useState<string | null>(null);
  const faultId = useId();
  const statusId = useId();
  const active = state?.name === DEVICE_TESTER_OPMODE && (state.state === 'INIT' || state.state === 'RUNNING');
  const otherRunning = !!state && !!state.name && state.state !== 'STOPPED' && !active && state.name !== '$Stop$Robot$';
  // R704: never a device command in competition mode (the app makes no connection then, and the robot refuses hwSet)
  const canSend = connected && live && !competitionOff;
  const fault = active && typeof rawFault === 'string' && rawFault.trim() ? rawFault.trim() : null;
  const motors = devices.filter((d) => d.type === 'DcMotor' || d.type === 'CRServo');
  const servos = devices.filter((d) => d.type === 'Servo');
  const gate = { active, canSend, quiet, competition: competitionOff, notActiveId: statusId };
  const pairMotors = devices.filter((d) => d.type === 'DcMotor').map((d) => d.name);
  const analogInputs = useMemo(() => devices.filter((d) => d.type === 'AnalogInput').map((d) => d.name), [devices]);
  const [gateText, gateId] = gateReason(gate);
  const pairReason = gateText ?? (fault ? 'The guard stopped the tester: press Clear in the fault message first' : null);
  const pairDescribedBy = gateText ? gateId : fault ? faultId : undefined;
  const monitorOn = useHwMonitor((s) => s.enabled);
  const requireHold = useRunSettings().requireHold;
  const practiced = useRunSession((s) => s.practicedThisSession);
  // Practice stop stays on the card for the rest of this visit once it showed: passing it must not unmount its run view
  // before it says how it was stopped.  The next visit hides it.
  const [drill, setDrill] = useState(!practiced);
  if (!practiced && !drill) setDrill(true);

  // Escape = STOP ALL while the tester runs
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') stopAll();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      stopAll();
    };
  }, [active]);

  const [starting, setStarting] = useState(false);
  /** STOP ALL was pressed, or the page went away, since Start Device Tester. */
  const cancelStart = useRef(false);
  useEffect(() => () => void (cancelStart.current = true), []);
  async function startTester() {
    cancelStart.current = false;
    setStarting(true);
    try {
      const why = await initThenStart(DEVICE_TESTER_OPMODE, 'the Device Tester', act, () => cancelStart.current);
      if (why) notify(why, 'err');
    } finally {
      setStarting(false);
    }
  }

  return (
    <PanelCard icon="cpu" title="Device Tester" sub="Run one motor or servo at a time">
      <div className="sp-col" style={{ gap: 14 }}>
        <div className="row" style={{ gap: 10 }}>
          <span aria-live="polite">
            {active ? <span className="badge ok">● {state!.state === 'RUNNING' ? 'Running' : 'INIT'}</span> : <span className="badge off">{state ? '■ Off' : '? Unknown'}</span>}
          </span>
          <span className="hint" id={statusId} style={{ flex: '1 1 220px', minWidth: 0 }}>
            {active
              ? requireHold
                ? 'The tester OpMode is running. Hold a button to run a motor.'
                : `The tester OpMode is running. Run starts a motor after a ${TESTER_COUNTDOWN_S} s countdown.`
              : `Starts the "${DEVICE_TESTER_OPMODE}" OpMode on the robot. Run, identify, and move devices once it runs.`}
          </span>
          {active ? (
            <button className={`btn ${busy === 'stop' ? 'busy' : ''}`} onClick={() => act('stop')} disabled={busy === 'stop'}>
              <Icon name="stop" size={15} /> Stop the tester OpMode
            </button>
          ) : (
            <button
              className={`btn primary ${busy || starting ? 'busy' : ''}`}
              onClick={startTester}
              disabled={!canSend || quiet || !has || !!busy || starting || otherRunning}
              title={quiet ? OFF_NOT_RESPONDING : `INIT and START "${DEVICE_TESTER_OPMODE}"`}
            >
              <Icon name="play" size={15} /> Start Device Tester
            </button>
          )}
        </div>
        {fault && <FaultBanner id={faultId} message={fault} canSend={canSend} />}
        <div className="sp-banner" role="alert">
          {/* One paragraph, so the sentence runs on after the bold lead-in and wraps to the banner's full width. */}
          <span>
            <b>⚠ Robot on blocks.</b> Wheels off the floor; hands and cables clear.{' '}
            {requireHold
              ? 'Motors run only while you hold the button. Esc or STOP ALL stops everything.'
              : 'A motor runs for the time on its card, then stops. Any key, a click, or STOP stops it sooner.'}
          </span>
        </div>
        {!requireHold && drill && <PracticeStop compact />}
        {!has && connected && <div className="sp-note">The robot has no "{DEVICE_TESTER_OPMODE}" OpMode. Update the robot code with the current Kinetic robot library.</div>}
        {otherRunning && (
          <div className="sp-warn">
            <span aria-hidden>▲</span>
            <span>Another OpMode ({state?.name}) is running. Stop it first.</span>
          </div>
        )}
        <LimitControl active={active} canSend={canSend} supported={!connected || diag} />
        <div className="sp-stop-row">
          <button className="btn stop sp-stop-all" onClick={() => { cancelStart.current = true; stopAll(); }} disabled={!connected} aria-label="Stop all devices">
            <Icon name="stop" size={22} /> STOP ALL
          </button>
          <span className="hint">
            Shortcut: <span className="kbd">Esc</span>
          </span>
        </div>
        {/* Each heading is grouped with its grid (8 px under it); the groups follow the card's 14 px rhythm. */}
        <fieldset className="sp-tester-body" disabled={!active} aria-label="Devices to test" style={{ gap: 14 }}>
          {!monitorOn && (motors.length > 0 || servos.length > 0) && (
            <div className="sp-note">Turn on live readings (top right) to see the last {STRIP_SECONDS} s of each device in a chart on its card.</div>
          )}
          {motors.length > 0 && (
            <div className="sp-col" style={{ gap: 8 }}>
              <h3 className="sp-section-title">Motors and continuous servos</h3>
              <div className="sp-dev-grid">
                {motors.map((d) => (
                  <MotorCard key={d.name} d={d} blocked={!!fault} describedBy={faultId} last={lastHeld === d.name} onHold={setLastHeld} gate={gate} />
                ))}
              </div>
            </div>
          )}
          {pairMotors.length >= 2 && (
            <div className="sp-col" style={{ gap: 8 }}>
              <h3 className="sp-section-title">Paired motors</h3>
              <PairNudge motors={pairMotors} reason={pairReason} describedBy={pairDescribedBy} />
            </div>
          )}
          {servos.length > 0 && (
            <div className="sp-col" style={{ gap: 8 }}>
              <h3 className="sp-section-title">Servos</h3>
              <div className="sp-dev-grid">
                {servos.map((d) => (
                  <ServoCard key={d.name} d={d} gate={gate} faulted={!!fault} analogInputs={analogInputs} />
                ))}
              </div>
            </div>
          )}
          {!motors.length && !servos.length && (
            <Empty icon={<StateIcon name="gear" size={24} />} title="No motors or servos" page>
              {connected ? 'The active configuration has none.' : 'Connect to the robot to list them.'}
            </Empty>
          )}
        </fieldset>
        <p className="hint sp-mech-link">
          <span>Setting up a lift, arm, turret, flywheel, roller, or servo? The Mechanisms page checks and tunes it step by step.</span>
          <button type="button" className="btn ghost small" onClick={() => navigate('mechanisms')} title="Mechanisms: set up, check, and tune a mechanism">
            <Icon name="sliders" size={14} /> Open Mechanisms
          </button>
        </p>
      </div>
    </PanelCard>
  );
}

export default function HardwarePage() {
  const devicesMsg = useRobot((s) => s.devices);
  const devices = devicesMsg?.devices ?? [];
  const monitorOn = useHwMonitor((s) => s.enabled);
  const connected = useRobot((s) => s.status === 'connected');
  const copyReport = () => {
    const st = useRobot.getState();
    const readings: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(st.values)) if (k.startsWith(HW_PREFIX)) readings[k] = v;
    const text = deviceReportText(st.devices?.devices ?? [], readings, {
      configName: st.devices?.configName,
      library: st.hello?.server,
      sdk: st.hello?.robot.sdk,
      rcApp: st.hello?.robot.rcApp,
      sim: st.hello?.robot.sim,
      monitorOn: useHwMonitor.getState().enabled,
    });
    // no await before the write: the clipboard needs the click's user activation
    navigator.clipboard.writeText(text).then(
      () => notify(`Copied the device report (${devices.length} device${devices.length === 1 ? '' : 's'}) to the clipboard.`, 'ok'),
      (e) => notifyError('Could not copy the device report', e),
    );
  };
  return (
    <div className="sp-page">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <h1>Hardware</h1>
        <span className="page-sub">{devicesMsg ? `Configuration "${devicesMsg.configName ?? '?'}": ${devices.length} device${devices.length === 1 ? '' : 's'}` : 'Not connected'}</span>
        <div className="toolbar">
          <HwMonitorSwitch />
        </div>
      </div>
      <HealthSection />
      <ExpectedNames devices={devices} checked={!!devicesMsg} />
      <WiringHints />
      <PanelCard
        icon="usb"
        title="Configured devices"
        sub={monitorOn ? 'Live readings are on' : undefined}
        actions={
          <HeadButton
            icon="copy"
            label="Copy device report"
            showLabel
            onClick={copyReport}
            disabled={!devicesMsg}
            title={devicesMsg ? 'Copies the devices and their latest readings as plain text (nothing is sent)' : 'Connect to the robot to list its devices first'}
          />
        }
      >
        <div className="sp-col" style={{ gap: 12 }}>
          {!monitorOn && devices.length > 0 && <div className="sp-note">Turn on live readings (top right) to see power, position, velocity, and current.</div>}
          <DevicesTable devices={devices} connected={connected} />
        </div>
      </PanelCard>
      <DeviceTester devices={devices} />
      <RobotCheckCard devices={devices} />
      <SettingsSnapshot devices={devices} />
    </div>
  );
}
