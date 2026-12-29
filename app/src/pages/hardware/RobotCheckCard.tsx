// The Robot check, a Hardware page card under the Device Tester: sensor self-tests
// the student runs by hand while the Kinetic Device Tester OpMode reads the sensors on its OpMode thread.  The sensors
// come from the active configuration, the team's expected names first (robot/nameCheck.ts, with the Hardware page's
// precedence); never a built-in name.  At most TESTER_WATCH_MAX are watched at once: each watched sensor is resent as
// hwSet {name, prop: 'watch', value: 1} every TESTER_WATCH_RESEND_MS, only while the tester runs, the connection is live,
// and competition mode is off (the tester's own guards), and read from Tester/Sensor/<name>/<field>.  Each test
// has a step-by-step guide and its result as an icon and a word (robot/robotCheck.ts has the verdicts); the session's
// last report is kept for Test Day's robot-check step, and "Save to Test Day" adds it as evidence to the open checklist's
// robot-check step (testday/session.ts captureOnStep).  Links: the sign check (the Device Tester's motor cards), each
// mechanism's Checks (Mechanisms), and Drive Tuning's Setup (IMU orientation and odometry pods).  Drives no motor or
// servo.  Shows "Not yet hub-tested" until the on-robot Robot check with a team.
// Solo timing: one click starts a test, and a hands-on test then waits at least SOLO_WAIT_MS for
// the person to walk to the robot; a timed window (the switch "both ways within 10 s") starts at the first change, not
// at the click.  A tick plays when each expected reading is seen, and the done chime (or the fault cue) at the end.
import { NavIcon } from '../../shell/NavIcons';
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { DEVICE_TESTER_OPMODE, TESTER_WATCH_MAX, testerSensorTopic, type DeviceInfo, type TesterSensorField } from '@shared/protocol';
import { robotRequestsBlocked, useRobot, useTopicValue } from '../../robot/store';
import { useCompetitionOff } from '../../robot/selectors';
import { expectedDeviceNames } from '../../robot/discover';
import { EXPECTED_NAMES_KEY, pickExpectedNames, scanCodeDeviceNames } from '../../robot/nameCheck';
import {
  addReading,
  addRobotCheckResult,
  clearRobotCheckReport,
  clockText,
  colorChanged,
  colorReadings,
  defaultWatched,
  finishTest,
  getRobotCheckReport,
  NO_WATCH,
  reportText,
  robotCheckSensors,
  robotCheckSuggestion,
  ROBOT_CHECK_KIND_LABEL,
  ROBOT_CHECK_TESTS,
  STATUS_WORD,
  subscribeRobotCheck,
  testEnds,
  testVerdict,
  TESTS_FOR_KIND,
  toggleWatched,
  watchTargets,
  watchTick,
  type LiveStatus,
  type RobotCheckReport,
  type RobotCheckResult,
  type RobotCheckSensor,
  type RobotCheckTestId,
  type SensorSamples,
  type TestVerdict,
  type WatchState,
} from '../../robot/robotCheck';
import { Empty, Icon, PanelCard } from '../../components/panelKit';
import { NotConnected } from '../../components/notConnected';
import { notify, notifyError } from '../../components/toast';
import { StateIcon } from '../../widgets/basic/common';
import { usePersistentState } from '../../lib/storage';
import { useProjectDir } from '../../lib/appSettings';
import { isElectron, native } from '../../lib/ipc';
import { navigate } from '../../lib/nav';
import { parseChecklist, type Checklist } from '../testday/parse';
import { captureOnStep } from '../testday/session';
import { getRunSettings } from '../../tuning/runSettings';
import { playCue, prepareCues } from '../../tuning/runCues';
import { fixed } from '../../lib/num';

/** Shown until the on-robot Robot check with a team confirms the sensor reads on a hub. */
export const ROBOT_CHECK_NOT_HUB_TESTED = 'New: this check has only been tried on the simulator. On a real robot, check each result yourself.';

/**
 * Where Test Day keeps its open checklist (TestDayPage.tsx LAST_FILE_KEY and UNSAVED_KEY): the last file's path, or an
 * unsaved starter's text.  "Save to Test Day" reads them to find the checklist's robot-check step; it never writes them.
 */
export const TESTDAY_FILE_KEY = 'kinetic.testday.file';
export const TESTDAY_UNSAVED_KEY = 'kinetic.testday.unsaved';
export const TESTDAY_SLOT_KEY = 'kinetic.testday.unsavedSlot';

/** How often the card checks the watch schedule and the running test (ms). */
const TICK_MS = 100;

// ------------------------------------------------------------------------------------------------ solo timing

/** A hands-on test waits at least this long after its Start for the person to walk to the robot (ms). */
export const SOLO_WAIT_MS = 30_000;
/** The tests done by hand at the robot (the drift test is the robot left alone, so it keeps its own time). */
export const HANDS_ON_TESTS: ReadonlySet<RobotCheckTestId> = new Set<RobotCheckTestId>(['imuSign', 'switch', 'distance', 'color']);

/**
 * How long a running test has left (ms), with solo timing: a hands-on test runs at least SOLO_WAIT_MS (or its own
 * limit, when longer); the switch's window of its own limit starts at its first change (`sinceChangeMs`, null before
 * one).  The drift test keeps its own limit from Start.
 */
export function soloLeftMs(id: RobotCheckTestId, elapsedMs: number, sinceChangeMs: number | null): number {
  const limit = ROBOT_CHECK_TESTS[id].limitMs;
  if (!HANDS_ON_TESTS.has(id)) return Math.max(0, limit - elapsedMs);
  if (id === 'switch' && sinceChangeMs != null) return Math.max(0, limit - sinceChangeMs);
  return Math.max(0, Math.max(SOLO_WAIT_MS, limit) - elapsedMs);
}

/** true when a running test ends by itself with solo timing: it passed and ends on a pass, or its time is up. */
export function soloTestEnds(id: RobotCheckTestId, live: Pick<TestVerdict, 'status'>, elapsedMs: number, sinceChangeMs: number | null): boolean {
  if (!HANDS_ON_TESTS.has(id)) return testEnds(id, live, elapsedMs);
  return (ROBOT_CHECK_TESTS[id].endsOnPass && live.status === 'pass') || soloLeftMs(id, elapsedMs, sinceChangeMs) <= 0;
}

/**
 * How many of a test's expected readings have been seen so far (a tick plays for each new one): the switch's changes,
 * the IMU turned into the passing range, the color changed; the distance test ends on its one reading (the done chime).
 */
export function soloSeen(id: RobotCheckTestId, live: Pick<TestVerdict, 'status' | 'values'>, samples: SensorSamples): number {
  switch (id) {
    case 'switch':
      return Math.max(0, live.values.changes ?? 0);
    case 'imuSign':
      return live.status === 'pass' ? 1 : 0;
    case 'color': {
      const c = colorReadings(samples);
      return c.some((x) => colorChanged(c[0], x)) ? 1 : 0;
    }
    default:
      return 0;
  }
}

/** A finished result in solo timing's words: the switch that never changed waited SOLO_WAIT_MS, not its own window. */
export function soloResult(r: RobotCheckResult): RobotCheckResult {
  if (r.test !== 'switch' || !/^No change in \d+ s/.test(r.text)) return r;
  return { ...r, text: r.text.replace(/^No change in \d+ s/, `No change in ${Math.round(Math.max(SOLO_WAIT_MS, ROBOT_CHECK_TESTS.switch.limitMs) / 1000)} s`) };
}

/** Each result as an icon and a word (the badge class and its mark). */
const STATUS_LOOK: Record<LiveStatus, { badge: string; mark: string }> = {
  pass: { badge: 'ok', mark: '✓' },
  warn: { badge: 'warn', mark: '▲' },
  fail: { badge: 'err', mark: '✕' },
  info: { badge: 'info', mark: 'ⓘ' },
  waiting: { badge: 'off', mark: '○' },
};

function StatusBadge({ status }: { status: LiveStatus }) {
  const look = STATUS_LOOK[status];
  return (
    <span className={`badge ${look.badge}`}>
      <span aria-hidden>{look.mark}</span> {STATUS_WORD[status]}
    </span>
  );
}

// ------------------------------------------------------------------------------------------------ expected names

/** The team's expected device names, with the Hardware page's precedence (the code scan only when no list has any). */
function useExpectedNames(): string[] {
  const groups = useRobot((s) => s.tunables);
  const fromTunables = useMemo(() => expectedDeviceNames(groups), [groups]);
  const [custom] = usePersistentState<string[] | null>(EXPECTED_NAMES_KEY, null);
  const [projectDir] = useProjectDir();
  const wantCode = !custom && !fromTunables.length;
  const [fromCode, setFromCode] = useState<string[] | null>(null);
  useEffect(() => {
    if (!wantCode || !isElectron || !projectDir) return setFromCode(null);
    let alive = true;
    scanCodeDeviceNames(projectDir, native.fs).then(
      (r) => alive && setFromCode(r.names),
      () => alive && setFromCode(null),
    );
    return () => {
      alive = false;
    };
  }, [wantCode, projectDir]);
  return useMemo(() => pickExpectedNames(custom, fromTunables, fromCode).expected, [custom, fromTunables, fromCode]);
}

// ------------------------------------------------------------------------------------------------ Save to Test Day

/** The open Test Day checklist's robot-check step: the session key, the checklist, and the step. */
async function robotCheckStep(): Promise<{ key: string; list: Checklist; itemId: string; step: string } | null> {
  let text: string | null = null;
  let file = '';
  const unsaved = sessionStorage.getItem(TESTDAY_UNSAVED_KEY);
  if (unsaved != null) text = unsaved;
  else {
    file = localStorage.getItem(TESTDAY_FILE_KEY) || '';
    if (file && isElectron) text = await native.fs.readText(file);
  }
  if (!text) return null;
  const list = parseChecklist(text);
  const item = list.items.find((i) => (i.checks ?? []).includes('robot-check'));
  if (!item) return null;
  // a file's session is kept under its path, and one without a path under the key in TESTDAY_SLOT_KEY (TestDayPage.tsx)
  return { key: unsaved != null ? sessionStorage.getItem(TESTDAY_SLOT_KEY) || list.title : file, list, itemId: item.id, step: item.num ?? `"${item.text}"` };
}

async function saveToTestDay(report: RobotCheckReport) {
  try {
    const step = await robotCheckStep();
    if (!step) {
      notify('Open a Test Day checklist with a robot-check step first, such as the Pre-match self-check starter.', 'warn', {
        action: { label: 'Open Test Day', onClick: () => navigate('testday') },
      });
      return;
    }
    if (!captureOnStep(step.key, step.list, step.itemId, reportText(report))) {
      notify("The report could not be saved: Kinetic's storage is full or blocked.", 'err');
      return;
    }
    notify(`Saved the Robot check to Test Day step ${step.step}.`, 'ok', { action: { label: 'Open Test Day', onClick: () => navigate('testday') } });
  } catch (e) {
    notifyError('Could not read the Test Day checklist', e);
  }
}

// ------------------------------------------------------------------------------------------------ a running test

interface Run {
  id: RobotCheckTestId;
  sensor: string;
  /** performance.now() at Start. */
  started: number;
  samples: SensorSamples;
  /** Each field's valueTs when last read (a change adds a reading). */
  seen: Partial<Record<TesterSensorField, number | undefined>>;
  /** performance.now() at the first expected reading (it starts the switch's window); null before one. */
  firstChange: number | null;
  /** How many expected readings were seen (soloSeen): a tick plays for each new one. */
  heard: number;
}

/** The current value of each field of a test on a sensor, and whether any changed since `seen`. */
function readFields(sensor: string, fields: readonly TesterSensorField[], seen: Run['seen']) {
  const s = useRobot.getState();
  const reading: Partial<Record<TesterSensorField, unknown>> = {};
  const ts: Run['seen'] = {};
  let changed = false;
  for (const f of fields) {
    const topic = testerSensorTopic(sensor, f);
    reading[f] = s.values[topic];
    ts[f] = s.valueTs[topic];
    if (ts[f] !== seen[f]) changed = true;
  }
  return { reading, ts, changed };
}

// ------------------------------------------------------------------------------------------------ one sensor

/** The sensor's live reading in words ("Yaw 12.3°, rate 0.0°/s"), or null without one. */
function useLiveText(s: RobotCheckSensor): string | null {
  const t = (f: TesterSensorField) => testerSensorTopic(s.name, f);
  const yaw = useTopicValue(s.kind === 'imu' ? t('yaw') : undefined);
  const rate = useTopicValue(s.kind === 'imu' ? t('angularVelocity') : undefined);
  const state = useTopicValue(s.kind === 'switch' ? t('state') : undefined);
  const dist = useTopicValue(s.kind === 'distance' ? t('distance') : undefined);
  const red = useTopicValue(s.kind === 'color' ? t('red') : undefined);
  const green = useTopicValue(s.kind === 'color' ? t('green') : undefined);
  const blue = useTopicValue(s.kind === 'color' ? t('blue') : undefined);
  const n = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? fixed(v, d) : null);
  if (s.kind === 'imu') return n(yaw, 1) == null ? null : `Yaw ${n(yaw, 1)}°${n(rate, 1) == null ? '' : `, rate ${n(rate, 1)}°/s`}`;
  if (s.kind === 'switch') return typeof state === 'boolean' ? (state ? 'On' : 'Off') : null;
  if (s.kind === 'distance') return typeof dist === 'number' ? (Number.isFinite(dist) ? `${Math.round(dist)} mm` : 'No finite reading') : null;
  return n(red, 3) == null ? null : `Red ${n(red, 3)}, green ${n(green, 3) ?? '?'}, blue ${n(blue, 3) ?? '?'}`;
}

function TestBlock({
  id,
  sensor,
  run,
  live,
  leftS,
  last,
  reason,
  reasonId,
  onStart,
  onDone,
  onCancel,
}: {
  id: RobotCheckTestId;
  sensor: string;
  run: boolean;
  live: TestVerdict | null;
  /** The running test's time left (whole seconds); null when it is not running. */
  leftS: number | null;
  last: RobotCheckResult | undefined;
  reason: string | null;
  reasonId?: string;
  onStart(): void;
  onDone(): void;
  onCancel(): void;
}) {
  const t = ROBOT_CHECK_TESTS[id];
  const status: LiveStatus | null = run ? (live?.status ?? 'waiting') : (last?.status ?? null);
  const text = run ? (live?.text ?? 'Starting') : last?.text;
  const detail = run ? live?.detail : last?.detail;
  // what a screen reader hears: the status word as it changes, and the result when the test ends (not every reading)
  const announce = run ? `${t.label} on ${sensor}: ${STATUS_WORD[live?.status ?? 'waiting']}` : last ? `${t.label} on ${sensor}: ${STATUS_WORD[last.status]}. ${last.text}` : '';
  // Start swaps for Done and Cancel (and back), which drops the keyboard focus: it moves to the new button instead.
  // A blur without a next element (the button removed) keeps the focus counted as inside.
  const signRef = useRef<HTMLDivElement>(null);
  const focusIn = useRef(false);
  useEffect(() => {
    const a = document.activeElement;
    if (!focusIn.current || (a && a !== document.body && a !== document.documentElement)) return;
    signRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [run]);
  return (
    <div className="sp-col" style={{ gap: 6, minWidth: 0 }} data-rc-test={`${id}:${sensor}`}>
      <h4 className="sp-section-title" style={{ margin: 0 }}>
        {t.label}
      </h4>
      <ol className="hint" style={{ margin: 0, paddingLeft: 18 }}>
        {t.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <div
        className="sp-dev-sign"
        ref={signRef}
        onFocus={() => (focusIn.current = true)}
        onBlur={(e) => {
          if (e.relatedTarget) focusIn.current = !!signRef.current?.contains(e.relatedTarget as Node);
        }}
      >
        {run ? (
          <>
            {t.hasDone && (
              <button type="button" className="btn small primary" onClick={onDone} aria-label={`Done: finish the ${t.label} test on ${sensor}`}>
                <Icon name="check" size={14} /> Done
              </button>
            )}
            <button type="button" className="btn small" onClick={onCancel} aria-label={`Cancel the ${t.label} test on ${sensor}`}>
              <Icon name="x" size={14} /> Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn small"
            onClick={onStart}
            disabled={!!reason}
            aria-describedby={reason ? reasonId : undefined}
            title={reason ?? `Starts the ${t.label} test on ${sensor}`}
            aria-label={`Start the ${t.label} test on ${sensor}`}
          >
            <Icon name="play" size={14} /> Start
          </button>
        )}
        <p className="sp-check-result" data-rc-result={`${id}:${sensor}`}>
          {status ? (
            <>
              <StatusBadge status={status} />
              <span className="sp-check-text">{text}</span>
              {leftS != null && <span className="hint mono">{leftS} s left</span>}
            </>
          ) : (
            <span className="sp-check-text">Not run yet.</span>
          )}
        </p>
      </div>
      {detail ? <span className="hint mono" style={{ overflowWrap: 'anywhere' }}>{detail}</span> : null}
      <span className="sr-only" aria-live="polite">
        {announce}
      </span>
    </div>
  );
}

function SensorCard({
  sensor,
  watched,
  watchFull,
  limitId,
  refused,
  reading,
  children,
  onToggle,
}: {
  sensor: RobotCheckSensor;
  watched: boolean;
  watchFull: boolean;
  limitId: string;
  refused: string | undefined;
  reading: boolean;
  children: ReactNode;
  onToggle(): void;
}) {
  const text = useLiveText(sensor);
  const blocked = !watched && watchFull;
  return (
    <div className={`sp-dev ${watched && reading && !refused ? 'active' : ''}`} data-rc-sensor={sensor.name}>
      <div className="sp-dev-head">
        <span className="sp-dev-name" style={{ overflowWrap: 'anywhere', minWidth: 0 }}>
          {sensor.name}
        </span>
        <span className="badge off">{ROBOT_CHECK_KIND_LABEL[sensor.kind]}</span>
      </div>
      <label className="row" style={{ gap: 8 }}>
        <input type="checkbox" checked={watched} disabled={blocked} onChange={onToggle} aria-describedby={blocked ? limitId : undefined} />
        <span>
          Watch this sensor<span className="sr-only">: {sensor.name}</span>
        </span>
      </label>
      {sensor.expected && <span className="hint">On your expected names list</span>}
      <div className="sp-dev-live">
        <span>
          Reading:{' '}
          <span className="mono" data-rc-reading={watched && reading && !refused && text ? 'yes' : 'no'}>
            {!watched || !reading ? 'not watched' : refused ? 'none' : (text ?? 'none yet')}
          </span>
        </span>
      </div>
      {refused && (
        <div className="sp-warn">
          <span aria-hidden>▲</span>
          <span>The robot refused the watch: {refused}</span>
        </div>
      )}
      {children}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the card

export function RobotCheckCard({ devices }: { devices: DeviceInfo[] }) {
  const devicesMsg = useRobot((s) => s.devices);
  const has = useRobot((s) => s.opModes.some((o) => o.name === DEVICE_TESTER_OPMODE));
  const state = useRobot((s) => s.opModeState);
  const connected = useRobot((s) => s.status === 'connected');
  const live = useRobot((s) => s.source === 'live');
  const competitionOff = useCompetitionOff();
  const active = state?.name === DEVICE_TESTER_OPMODE && (state.state === 'INIT' || state.state === 'RUNNING');
  // Never a robot request in competition mode (the tester's own guard)
  const canSend = connected && live && !competitionOff;
  const allowed = active && canSend;
  const statusId = useId();
  const limitId = useId();

  const expected = useExpectedNames();
  const sensors = useMemo(() => robotCheckSensors(devices, expected), [devices, expected]);
  const [picked, setPicked] = useState<string[] | null>(null);
  const watched = useMemo(() => watchTargets(picked ?? defaultWatched(sensors), sensors), [picked, sensors]);
  const watchKey = watched.join('\n');
  const [refused, setRefused] = useState<Record<string, string>>({});
  const refusedRef = useRef(refused);
  refusedRef.current = refused;

  // ---- the watch: resent every TESTER_WATCH_RESEND_MS while allowed (robot/robotCheck.ts watchTick)
  const watchRef = useRef<WatchState>(NO_WATCH);
  useEffect(() => {
    const names = watchKey ? watchKey.split('\n') : [];
    const tick = () => {
      const s = useRobot.getState();
      const ok = allowed && s.status === 'connected' && s.source === 'live' && !robotRequestsBlocked(s);
      const before = watchRef.current.names;
      const { send, state: next } = watchTick(watchRef.current, names, ok, performance.now());
      watchRef.current = next;
      for (const m of send) {
        if (m.value === 1 && (!before.includes(m.name) || m.name in refusedRef.current || runRef.current?.sensor === m.name)) {
          // a new watch, a refused one, or the one of the running test: a checked request, so a refusal shows on the
          // sensor's card until one is accepted, and ends the test
          s.request({ t: 'hwSet', name: m.name, prop: 'watch', value: 1 }, 2000).then(
            (r) =>
              setRefused((p) => {
                if (r.ok) {
                  if (!(m.name in p)) return p;
                  const rest = { ...p };
                  delete rest[m.name];
                  return rest;
                }
                return { ...p, [m.name]: r.error ?? 'refused' };
              }),
            () => {},
          );
        } else s.send({ t: 'hwSet', name: m.name, prop: 'watch', value: m.value });
      }
    };
    tick();
    const id = window.setInterval(tick, TICK_MS);
    return () => window.clearInterval(id);
  }, [allowed, watchKey]);
  // leaving the page ends the watches at once (the robot would end them 2 s later)
  useEffect(
    () => () => {
      const s = useRobot.getState();
      const st = s.opModeState;
      const on = st?.name === DEVICE_TESTER_OPMODE && (st.state === 'INIT' || st.state === 'RUNNING');
      if (on && s.status === 'connected' && s.source === 'live' && !robotRequestsBlocked(s)) {
        for (const name of watchRef.current.names) s.send({ t: 'hwSet', name, prop: 'watch', value: 0 });
      }
      watchRef.current = NO_WATCH;
    },
    [],
  );

  // ---- the running test
  const [run, setRun] = useState<Run | null>(null);
  const runRef = useRef<Run | null>(null);
  const [, setFrame] = useState(0);
  const finish = (r: Run, keep: boolean) => {
    runRef.current = null;
    setRun(null);
    if (!keep) return;
    const { reading } = readFields(r.sensor, ROBOT_CHECK_TESTS[r.id].fields, r.seen);
    const samples = addReading(r.samples, reading, performance.now());
    const result = soloResult(finishTest(r.id, r.sensor, samples, Date.now()));
    addRobotCheckResult(result);
    playCue(result.status === 'pass' || result.status === 'info' ? 'done' : 'fault', getRunSettings());
  };
  useEffect(() => {
    if (!run) return;
    const id = window.setInterval(() => {
      const r = runRef.current;
      if (!r) return;
      const fields = ROBOT_CHECK_TESTS[r.id].fields;
      const { reading, ts, changed } = readFields(r.sensor, fields, r.seen);
      const now = performance.now();
      if (changed) {
        r.samples = addReading(r.samples, reading, now);
        r.seen = ts;
      }
      // the verdict so far, with the values that held until now
      const held = addReading(r.samples, reading, now);
      const verdict = testVerdict(r.id, held, false);
      const seen = soloSeen(r.id, verdict, held);
      const fresh = seen > r.heard;
      if (fresh) {
        r.heard = seen;
        r.firstChange ??= now;
      }
      if (soloTestEnds(r.id, verdict, now - r.started, r.firstChange == null ? null : now - r.firstChange)) finish(r, true);
      else {
        if (fresh) playCue('tick', getRunSettings());
        setFrame((x) => x + 1);
      }
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [run]);
  // the tester stopping (or the connection, or competition mode) ends a running test without a result
  useEffect(() => {
    if (!allowed && runRef.current) finish(runRef.current, false);
  }, [allowed]);

  // a refused watch brings no new readings: its test ends without a result, not with a wrong Fail
  useEffect(() => {
    if (runRef.current && runRef.current.sensor in refused) finish(runRef.current, false);
  }, [refused]);

  const start = (id: RobotCheckTestId, sensor: string) => {
    const fields = ROBOT_CHECK_TESTS[id].fields;
    const { reading, ts } = readFields(sensor, fields, {});
    const now = performance.now();
    const r: Run = { id, sensor, started: now, samples: addReading({}, reading, now), seen: ts, firstChange: null, heard: 0 };
    runRef.current = r;
    setRun(r);
    // the click is the gesture that lets the cues play
    prepareCues(getRunSettings());
  };

  // the running test's verdict so far, with the values that held until now
  const runLive = run && runRef.current ? testVerdict(run.id, addReading(runRef.current.samples, readFields(run.sensor, ROBOT_CHECK_TESTS[run.id].fields, {}).reading, performance.now()), false) : null;
  const runLeftS = (() => {
    const r = runRef.current;
    if (!run || !r) return null;
    const now = performance.now();
    return Math.ceil(soloLeftMs(r.id, now - r.started, r.firstChange == null ? null : now - r.firstChange) / 1000);
  })();

  const report = useSyncExternalStore(subscribeRobotCheck, getRobotCheckReport, getRobotCheckReport);
  const lastOf = (id: RobotCheckTestId, sensor: string) => report?.results.find((x) => x.test === id && x.sensor === sensor);
  const summary = robotCheckSuggestion(report);

  // why a test cannot start (null when it can)
  const gate = competitionOff
    ? 'Competition mode is on: the Robot check sends nothing to the robot'
    : !canSend
      ? 'Needs a live connection to the robot'
      : !has
        ? `The robot has no "${DEVICE_TESTER_OPMODE}" OpMode`
        : !active
          ? 'Start the Device Tester above first: the Robot check reads sensors only while it runs'
          : null;

  let body;
  if (!devicesMsg) {
    body = connected ? (
      <div className="sp-note" role="status">
        <span aria-hidden>ⓘ</span>
        <span>The robot has not listed its active configuration yet.</span>
      </div>
    ) : (
      <NotConnected icon="robot" what="the sensors in the robot's active configuration" compact />
    );
  } else if (!sensors.length) {
    body = (
      <Empty icon={<StateIcon name="gear" size={24} />} title="No sensors to check">
        The active configuration has no IMU, touch sensor, digital channel, distance sensor, or color sensor.
      </Empty>
    );
  } else {
    const full = watched.length >= TESTER_WATCH_MAX;
    body = (
      <div className="sp-col" style={{ gap: 8 }}>
        <h3 className="sp-section-title">Sensors</h3>
        <span className="hint" id={limitId}>
          Watch up to {TESTER_WATCH_MAX} sensors at once{full ? ': clear one to watch another' : ''}. Run one test at a time; a hands-on test waits{' '}
          {SOLO_WAIT_MS / 1000} s for you.
        </span>
        <div className="sp-dev-grid">
          {sensors.map((s) => {
            const isWatched = watched.includes(s.name);
            return (
              <SensorCard
                key={s.name}
                sensor={s}
                watched={isWatched}
                watchFull={full}
                limitId={limitId}
                refused={isWatched ? refused[s.name] : undefined}
                reading={allowed}
                onToggle={() => {
                  // its readings stop with the watch, so a test running on it ends without a result
                  if (isWatched && runRef.current?.sensor === s.name) finish(runRef.current, false);
                  setPicked(toggleWatched(watched, s.name));
                }}
              >
                {TESTS_FOR_KIND[s.kind].map((id) => {
                  const mine = run?.id === id && run.sensor === s.name;
                  const reason = gate ?? (!isWatched ? 'Watch this sensor first' : s.name in refused ? 'The robot refuses to read this sensor (see above)' : run && !mine ? 'Another test is running' : null);
                  return (
                    <TestBlock
                      key={id}
                      id={id}
                      sensor={s.name}
                      run={mine}
                      live={mine ? runLive : null}
                      leftS={mine ? runLeftS : null}
                      last={lastOf(id, s.name)}
                      reason={reason}
                      reasonId={gate ? statusId : undefined}
                      onStart={() => start(id, s.name)}
                      onDone={() => runRef.current && finish(runRef.current, true)}
                      onCancel={() => runRef.current && finish(runRef.current, false)}
                    />
                  );
                })}
              </SensorCard>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <PanelCard icon="robot" title="Robot check" sub="Sensor self-tests while the Device Tester runs: the IMU, switches, distance, and color">
      <div className="sp-col" style={{ gap: 14 }}>
        <div className="sp-note">
          <span aria-hidden>ⓘ</span>
          <span>{ROBOT_CHECK_NOT_HUB_TESTED}</span>
        </div>
        <div className="row" style={{ gap: 10 }}>
          <span aria-live="polite" data-rc-status={allowed ? 'on' : 'off'}>
            {allowed ? <span className="badge ok">● Reading sensors</span> : <span className="badge off">■ Off</span>}
          </span>
          <span className="hint" id={statusId} style={{ flex: '1 1 220px', minWidth: 0 }}>
            {gate ?? `Reading ${watched.length} sensor${watched.length === 1 ? '' : 's'} through the Device Tester. Nothing moves.`}
          </span>
        </div>
        {body}
        {report && summary && (
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }} data-rc-report>
            <p className="sp-check-result" aria-live="polite" style={{ flex: '1 1 260px' }}>
              <StatusBadge status={summary.verdict} />
              <span className="sp-check-text">
                Last report ({clockText(report.at)}): {summary.text}. Test Day's robot-check step suggests this result.
              </span>
            </p>
            <button type="button" className="btn small" data-rc-save onClick={() => void saveToTestDay(report)} title="Adds the report to the open Test Day checklist's robot-check step as evidence">
              <Icon name="save" size={14} /> Save to Test Day
            </button>
            <button type="button" className="btn ghost small" data-rc-clear onClick={clearRobotCheckReport} title="Clears this session's Robot check results">
              <Icon name="x" size={14} /> Clear results
            </button>
          </div>
        )}
        <div className="sp-col" style={{ gap: 6 }}>
          <h3 className="sp-section-title">More checks</h3>
          <p className="hint sp-mech-link">
            <span>Motor and encoder direction: press Sign check on each motor card in the Device Tester.</span>
            <button
              type="button"
              className="btn ghost small"
              onClick={() => document.querySelector('section[aria-label="Device Tester"]')?.scrollIntoView({ block: 'start' })}
              title="Scrolls to the Device Tester card"
            >
              <Icon name="sort" size={14} /> Show the Device Tester
            </button>
          </p>
          <p className="hint sp-mech-link">
            <span>Each mechanism: the Check step on the Mechanisms page.</span>
            <button type="button" className="btn ghost small" onClick={() => navigate('mechanisms')} title="Mechanisms: set up, check, and tune a mechanism">
              <NavIcon id="mechanisms" size={14} /> Open Mechanisms
            </button>
          </p>
          <p className="hint sp-mech-link">
            <span>IMU orientation and odometry pods: the Setup step of Drive Tuning.</span>
            <button type="button" className="btn ghost small" onClick={() => navigate('drivetuning')} title="Drive Tuning: its Setup step checks the IMU orientation and the odometry pods">
              <NavIcon id="drivetuning" size={14} /> Open Drive Tuning
            </button>
          </p>
        </div>
      </div>
    </PanelCard>
  );
}
