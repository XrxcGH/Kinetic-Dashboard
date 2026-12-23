// Mechanisms wizard, step 3 (§3.6 SWEEP and JOG): where zero and the far end
// are, so positions can be in inches or degrees.  A lift, arm, or turret is moved by hand from end stop to end stop while
// the motors float (SWEEP), and the student marks Zero, Top, and (arms) Horizontal from the streamed readings; "Can't move
// it by hand" switches to JOG: hold-to-run up and down at low power inside a small window until Zero and Top are marked.
// The typed travel gives ticks per unit; two sweeps must agree within 3%; soft limits are proposed 3% inside each end.
// Servo positions find the servo's safe range with the range finder (components/ServoRangeFinder.tsx) through the
// Device Tester, which the step asks to INIT; its named positions are the setpoints.  A flywheel or roller needs no
// calibration.  A live view of the mechanism (the Mechanism view card's drawing) shows it move, with its
// target and this setup's soft limits.  When an extension of the project's robot.envelope names the mechanism, one line
// shows its reach and the expansion check (item 10 S55: practice/legality.ts envelopeCheck, the one R105 function; this
// step runs no comparison of its own) with a link to Project settings > Extensions in the Auto Builder.
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { DEVICE_TESTER_OPMODE, DIAG_TOPICS } from '@shared/protocol';
import { contact, useRobot } from '../../robot/store';
import { HW_PREFIX } from '../../robot/hw';
import { activeOpModeName, useCompetitionOff, useOldSince } from '../../robot/selectors';
import { OFF_NOT_RESPONDING } from '../../robot/opMode';
import { useNotResponding } from '../../robot/reach';
import { useOpModeActions } from '../../components/OpModeRunner';
import { ServoRangeFinder, useServoCommand } from '../../components/ServoRangeFinder';
import { rangeFromMarks, type ServoMarks, type ServoPreset } from '../../components/servoRange';
import { isTestActive, useTestSession } from '../../robot/testSession';
import { Icon } from '../../components/icons';
import {
  MECHANISM_TYPE_LABELS,
  UNIT_NAMES,
  encoderMotor,
  isPositionType,
  travelUnits,
  type KineticMechanism,
  type MechLimits,
} from '../../mechanisms/types';
import { proposeSoftLimits, sweepSpread, SWEEP_TOLERANCE } from '../../mechanisms/validate';
import {
  JOG_POWER_CAP,
  JOG_WINDOW_TICKS,
  calibrationFromMarks,
  latestTicks,
  sweepValue,
  testParams,
  type CalibrationMarks,
} from '../../mechanisms/mechanismStore';
import { MechanismViewPanel } from '../../widgets/special/MechanismViewWidget';
import { useAutoBuilder } from '../../autobuilder/store';
import { robotEnvelope } from '../../autobuilder/model';
import { envelopeBoxFor, envelopeCheck, type EnvelopeReach, type EnvelopeResult } from '../../practice/legality';
import { useActiveSeason } from '../../lib/season';
import { navigate } from '../../lib/nav';
import { Issues } from './DevicesStep';
import { MarkLater, NumberField, TestCard, cardKey, useCardRun, useOpenDefault, type MechStepProps } from './TestCard';
// Automatic marks and gamepad A during the sweep (Phase B).
import { useRef } from 'react';
import { useNav } from '../../lib/nav';
import { getRunSettings } from '../../tuning/runSettings';
import { playCue } from '../../tuning/runCues';
import { onPadEvent, padReal, useRemoteStatus } from '../../tuning/useGamepadRemote';
import { STILL_START, nextMark, padMarks, stillStep, type MarkName } from './autoMark';

// ------------------------------------------------------------------------------------------------ marks (per mechanism)

interface MarkState extends CalibrationMarks {
  /** The typed travel between Zero and Top, in the mechanism's units. */
  travel: number | null;
  /** JOG's window center (raw ticks): the reading at the first jog. */
  jogCenter: number | null;
  jog: boolean;
}
const EMPTY_MARKS: MarkState = { zero: null, top: null, horizontal: null, travel: null, jogCenter: null, jog: false };

const useMarks = create<Record<string, MarkState>>(() => ({}));
const marksOf = (name: string) => useMarks.getState()[name] ?? EMPTY_MARKS;
const setMarks = (name: string, patch: Partial<MarkState>) => useMarks.setState((s) => ({ [name]: { ...(s[name] ?? EMPTY_MARKS), ...patch } }));

const fmt = (x: number | null | undefined, d = 3) => (x == null || !Number.isFinite(x) ? '—' : String(Number(x.toPrecision(d))));
const today = () => new Date().toISOString().slice(0, 10);

/** The newest encoder reading: the running test's, else the hardware monitor's, else the end of the last test.  `old`: not live. */
function useCurrentTicks(name: string, kinetic: KineticMechanism, lastEnd: number | null): { ticks: number | null; from: string; old?: boolean } {
  const enc = encoderMotor(kinetic)?.name ?? kinetic.motors[0]?.name ?? null;
  const active = useTestSession((s) => isTestActive(s) && s.target?.kind === 'mechanism' && s.target.group === name);
  const values = useTestSession((s) => s.values);
  const hw = useRobot((s) => (enc ? s.values[`${HW_PREFIX}${enc}/position`] : undefined));
  const silent = useNotResponding();
  const old = useOldSince(enc ? [`${HW_PREFIX}${enc}/position`] : []) != null;
  if (active) {
    const t = latestTicks(values, null, []);
    if (t != null) return { ticks: t, from: 'the running test', old: silent };
  }
  if (typeof hw === 'number' && Number.isFinite(hw)) return { ticks: hw, from: `${enc}'s encoder`, old };
  if (lastEnd != null) return { ticks: lastEnd, from: 'the end of the last test' };
  return { ticks: null, from: '' };
}

// ------------------------------------------------------------------------------------------------ step

/** One unit's name ("ticks per inch"). */
const UNIT_ONE: Record<KineticMechanism['units'], string> = { in: 'inch', deg: 'degree', rev: 'revolution', ticks: 'tick' };

export function CalibrateStep(p: MechStepProps) {
  const k = p.kinetic;
  if (k.type === 'servo') return <ServoRange {...p} />;
  if (!isPositionType(k.type)) {
    return (
      <div className="mx-step-body" data-mech-body="calibrate">
        <div className="mx-body-head">
          <h2 className="mx-body-title">Calibrate</h2>
          <p className="mx-body-hint">A {MECHANISM_TYPE_LABELS[k.type].toLowerCase()} needs no calibration: its speed is measured in encoder ticks per second.</p>
        </div>
        <p className="mx-callout">
          <Icon name="info" size={16} />
          <span>Check confirms which way it spins next.</span>
        </p>
        <div className="mx-actions mx-actions-end">{p.footer}</div>
      </div>
    );
  }
  return <PositionCalibrate {...p} />;
}

function PositionCalibrate({ name, kinetic: k, session, issues, onBlocks, dispatch, footer }: MechStepProps) {
  const id = useId();
  const marks = useMarks((s) => s[name] ?? EMPTY_MARKS);
  const sweepKey = cardKey(name, 'sweep');
  const jogKey = cardKey(name, 'jog');
  const sweepRun = useCardRun(sweepKey);
  const jogRun = useCardRun(jogKey);
  useOpenDefault([marks.jog ? jogKey : sweepKey]);
  const lastRun = marks.jog ? jogRun : sweepRun;
  const lastEnd = typeof lastRun?.values?.endTicks === 'number' ? (lastRun.values.endTicks as number) : null;
  const current = useCurrentTicks(name, k, lastEnd);
  // What a mark may take: never an old reading, which also looks like a mechanism held still.
  const ticks = current.old ? null : current.ticks;
  const label = MECHANISM_TYPE_LABELS[k.type].toLowerCase();
  const arm = k.type === 'arm';
  const falls = arm || (k.type === 'lift' && k.gains.gravity === 'STATIC');
  const far = k.type === 'turret' ? 'far end' : 'top';
  const markFar = k.type === 'turret' ? 'Mark far end' : 'Mark top';
  const upWord = k.type === 'turret' ? 'forward' : 'up';
  const zeroEnd = k.type === 'turret' ? 'one end stop' : k.type === 'arm' ? 'its lower stop' : 'its bottom stop';
  const ticksUnits = k.units === 'ticks';
  const made = calibrationFromMarks(marks, k.units, marks.travel, today());
  const travel = travelUnits(k);
  const spread = sweepSpread(session.sweeps);
  const [jogDir, setJogDir] = useState<1 | -1>(1);
  const jogWord = jogDir > 0 ? upWord : k.type === 'turret' ? 'backward' : 'down';
  // JOG's window stays where the first jog started (until Zero and Top are marked and saved).
  const jogCenter = marks.jogCenter ?? (ticks != null ? Math.round(ticks) : null);
  useEffect(() => {
    const v = jogRun?.values;
    if (marks.jogCenter != null || !v) return;
    const lo = typeof v.windowMinTicks === 'number' ? v.windowMinTicks : null;
    const hi = typeof v.windowMaxTicks === 'number' ? v.windowMaxTicks : null;
    if (lo != null && hi != null) setMarks(name, { jogCenter: Math.round((lo + hi) / 2) });
  }, [jogRun, marks.jogCenter, name]);

  const mark = (which: 'zero' | 'top' | 'horizontal') => {
    if (ticks == null) return;
    setMarks(name, { [which]: Math.round(ticks) });
  };

  const save = () => {
    if (!made.ok) return;
    const next: KineticMechanism = { ...k, calibration: made.calibration, ticksPerUnit: made.ticksPerUnit };
    const proposed = proposeSoftLimits(next);
    const limits: MechLimits | null = proposed
      ? { min: round3(proposed.min), max: round3(proposed.max), maxPower: k.limits?.maxPower ?? 1 }
      : k.limits;
    dispatch({ type: 'edit', name, at: new Date().toISOString(), patch: { calibration: made.calibration, ticksPerUnit: made.ticksPerUnit, limits } });
    dispatch({ type: 'addSweep', name, ticksPerUnit: sweepValue(k.units, made.ticksPerUnit, made.travelTicks) });
    setMarks(name, { zero: null, top: null, horizontal: null, jogCenter: null });
  };

  /** Fills the marks the student missed from the sweep's ends (Zero at the end it started nearest). */
  const fillFromEnds = () => {
    const v = sweepRun?.values;
    const lo = typeof v?.minTicks === 'number' ? v.minTicks : null;
    const hi = typeof v?.maxTicks === 'number' ? v.maxTicks : null;
    const start = typeof v?.startTicks === 'number' ? v.startTicks : null;
    if (lo == null || hi == null) return;
    let zero = marks.zero;
    if (zero == null) zero = start != null && Math.abs(start - hi) < Math.abs(start - lo) ? hi : lo;
    const top = marks.top ?? (Math.abs(hi - zero) >= Math.abs(lo - zero) ? hi : lo);
    setMarks(name, { zero: Math.round(zero), top: Math.round(top) });
  };

  // Automatic marks (SOLO §4.4 item 7, Phase B; autoMark.ts): while the sweep runs, 1.5 s of stillness after the
  // mechanism moved sets the next unmarked mark, with a chime and Undo; gamepad A (a real pad, this page) sets it too.
  // A is read only while the sweep is live, so it is never taken as anything else here.
  const sweepLive = useTestSession((s) => s.phase === 'running' && s.test === 'SWEEP' && s.target?.kind === 'mechanism' && s.target.group === name);
  const [autoMarked, setAutoMarked] = useState<{ which: MarkName; ticks: number } | null>(null);
  const undone = useRef<number[]>([]);
  const ticksNow = useRef(ticks);
  ticksNow.current = ticks;
  // Stillness reads only the sweep's own readings: a value left from the last test or the monitor is not a still point.
  const liveTicks = useRef<number | null>(null);
  liveTicks.current = current.from === 'the running test' ? ticks : null;
  const markNext = useRef<() => void>(() => undefined);
  markNext.current = () => {
    const t = ticksNow.current;
    const which = nextMark(marksOf(name), arm);
    if (t == null || !which) return;
    setMarks(name, { [which]: Math.round(t) });
    setAutoMarked({ which, ticks: Math.round(t) });
    playCue('done', getRunSettings());
  };
  useEffect(() => {
    if (!sweepLive) return;
    let still = STILL_START;
    undone.current = [];
    const timer = setInterval(() => {
      const t = liveTicks.current;
      if (t == null) {
        still = { ...still, anchor: null }; // held still counts from the next live reading
        return;
      }
      const m = marksOf(name);
      const taken = [m.zero, m.top, m.horizontal].filter((v): v is number => v != null).concat(undone.current);
      // Timed by the robot's last message: a robot that has gone silent is not one held still.
      const step = stillStep(still, t, contact.at(), taken);
      still = step.state;
      if (step.mark != null) markNext.current();
    }, 100);
    const unPad = onPadEvent((e) => {
      if (padMarks(e, { sweepLive: true, page: useNav.getState().page, padReal: padReal(e.slot) })) markNext.current();
    });
    return () => {
      clearInterval(timer);
      unPad();
    };
  }, [sweepLive, name, arm]);
  // The note goes once its mark changes (marked again, cleared, or saved).
  useEffect(() => {
    if (autoMarked && marks[autoMarked.which] !== autoMarked.ticks) setAutoMarked(null);
  }, [marks, autoMarked]);
  const undoAutoMark = () => {
    if (!autoMarked) return;
    if (marksOf(name)[autoMarked.which] === autoMarked.ticks) setMarks(name, { [autoMarked.which]: null });
    undone.current.push(autoMarked.ticks);
    setAutoMarked(null);
  };
  const markWord: Record<MarkName, string> = { zero: 'Zero', top: k.type === 'turret' ? 'Far end' : 'Top', horizontal: 'Horizontal' };
  const upNext = sweepLive ? nextMark(marks, arm) : null;
  const padReady = useRemoteStatus().ready;
  const holdHow: Record<MarkName, string> = {
    zero: `Move it to ${zeroEnd} and hold it still to mark zero`,
    top: `Move it to the ${far} and hold it still to mark the ${far}`,
    horizontal: 'Hold the arm level and still to mark horizontal',
  };

  // The sweep's running view announces an automatic mark (live); the Marks card shows the same line without announcing it.
  const markBlock = (live: boolean) => (
    <div className="mx-marks" role="group" aria-label="Marks">
      <p className={`mx-marks-reading ${current.old ? 'is-old' : ''}`}>
        Reading: <span className="mono">{current.ticks == null ? '—' : `${Math.round(current.ticks)} ticks`}</span>
        {current.from && <span className="mx-marks-from"> (from {current.from})</span>}
      </p>
      <div className="mx-actions">
        <span className="mx-mark-pair">
          <button type="button" className="btn small" disabled={ticks == null} onClick={() => mark('zero')} data-mech-mark="zero">
            Mark zero
          </button>
          <MarkLater label="Mark zero" which="zero" disabled={ticks == null} onMark={() => mark('zero')} />
        </span>
        <span className="mx-mark-pair">
          <button type="button" className="btn small" disabled={ticks == null} onClick={() => mark('top')} data-mech-mark="top">
            {markFar}
          </button>
          <MarkLater label={markFar} which="top" disabled={ticks == null} onMark={() => mark('top')} />
        </span>
        {arm && (
          <span className="mx-mark-pair">
            <button type="button" className="btn small" disabled={ticks == null} onClick={() => mark('horizontal')} data-mech-mark="horizontal">
              Mark horizontal
            </button>
            <MarkLater label="Mark horizontal" which="horizontal" disabled={ticks == null} onMark={() => mark('horizontal')} />
          </span>
        )}
      </div>
      {upNext && (
        <p className="mx-note" data-mech-auto-next>
          <span>{`${holdHow[upNext]}${padReady ? ', or press A on the gamepad' : ''}.`}</span>
        </p>
      )}
      {(live || autoMarked) && (
        <div role={live ? 'status' : undefined}>
          {autoMarked && (
            <p className="mx-note" data-mech-auto-mark={autoMarked.which}>
              <Icon name="check" size={16} />
              <span>
                {markWord[autoMarked.which]} marked at <span className="mono">{autoMarked.ticks}</span> ticks.{' '}
                <button type="button" className="btn ghost small" onClick={undoAutoMark} data-mech-auto-undo>
                  Undo
                </button>
              </span>
            </p>
          )}
        </div>
      )}
      <dl className="mx-facts">
        <div>
          <dt>Zero</dt>
          <dd className="mono">{marks.zero == null ? 'Not marked' : `${marks.zero} ticks`}</dd>
        </div>
        <div>
          <dt>{k.type === 'turret' ? 'Far end' : 'Top'}</dt>
          <dd className="mono">{marks.top == null ? 'Not marked' : `${marks.top} ticks`}</dd>
        </div>
        {arm && (
          <div>
            <dt>Horizontal</dt>
            <dd className="mono">{marks.horizontal == null ? 'Not marked' : `${marks.horizontal} ticks`}</dd>
          </div>
        )}
      </dl>
    </div>
  );
  const markButtons = markBlock(false);

  const holdNote: ReactNode = falls ? (
    <p className="mx-callout mx-callout-warn">
      <Icon name="alert" size={16} />
      <span>Hold the mechanism. When power is cut it will fall.</span>
    </p>
  ) : null;

  const timeInput = [{ key: 'timeoutS', label: 'Time limit', unit: 's', default: 120, min: 10, max: 600 }];

  return (
    <div className="mx-step-body" data-mech-body="calibrate">
      <div className="mx-body-head">
        <h2 className="mx-body-title">Calibrate</h2>
        <p className="mx-body-hint">
          Find zero and the {far} of the {label}, then type how far it moved, so Kinetic can work in {UNIT_NAMES[k.units]}.
          {arm ? ' Mark horizontal too: gravity pulls hardest there.' : ''}
        </p>
      </div>

      {k.calibration && (
        <section className="mx-card" aria-labelledby={`${id}-now`}>
          <h3 id={`${id}-now`} className="mx-card-title">
            Saved calibration
          </h3>
          <dl className="mx-facts">
            <div>
              <dt>Zero</dt>
              <dd className="mono">{k.calibration.zeroTicks} ticks</dd>
            </div>
            <div>
              <dt>{k.type === 'turret' ? 'Far end' : 'Top'}</dt>
              <dd className="mono">{k.calibration.topTicks} ticks</dd>
            </div>
            <div>
              <dt>Travel</dt>
              <dd className="mono">{travel == null ? '—' : `${fmt(travel)} ${k.units}`}</dd>
            </div>
            {!ticksUnits && (
              <div>
                <dt>Ticks per {UNIT_ONE[k.units]}</dt>
                <dd className="mono">{fmt(k.ticksPerUnit, 5)}</dd>
              </div>
            )}
            {arm && (
              <div>
                <dt>Horizontal</dt>
                <dd className="mono">{k.calibration.horizontalTicks == null ? 'Not marked' : `${k.calibration.horizontalTicks} ticks`}</dd>
              </div>
            )}
            <div>
              <dt>Sweeps this session</dt>
              <dd>
                {session.sweeps.length}
                {session.sweeps.length >= 2 && ` (they differ by ${fmt(spread * 100, 2)}%${spread > SWEEP_TOLERANCE ? ', more than 3%' : ''})`}
              </dd>
            </div>
          </dl>
          {session.sweeps.length < 2 && <p className="mx-note"><span>Sweep once more so Kinetic can confirm the ticks per unit: two sweeps must agree within 3%.</span></p>}
        </section>
      )}

      <EnvelopeLine name={name} />

      <fieldset className="mx-card mx-modes">
        <legend className="mx-card-title">How it moves</legend>
        <label className="mx-check">
          <input type="radio" name={`${id}-mode`} checked={!marks.jog} onChange={() => setMarks(name, { jog: false })} data-mech-mode="sweep" />
          <span>By hand: the motors float while you move it</span>
        </label>
        <label className="mx-check">
          <input type="radio" name={`${id}-mode`} checked={marks.jog} onChange={() => setMarks(name, { jog: true })} data-mech-jog />
          <span>Can&rsquo;t move it by hand: jog it with the motors at low power</span>
        </label>
      </fieldset>

      {!marks.jog ? (
        <TestCard
          cardKey={sweepKey}
          id="sweep"
          title="Sweep by hand"
          summary={`Kinetic reads the encoder while you move the ${label} from end stop to end stop.`}
          test="SWEEP"
          stopEnds
          liveEdit
          mechanism={name}
          kinetic={k}
          powered={false}
          what={`Nothing is powered. You move the ${label} by hand.`}
          howFar={`From ${zeroEnd} to the ${far}, and back if you like.`}
          cap={null}
          onBlocks={onBlocks}
          startLabel="Start the sweep"
          inputs={timeInput}
          params={(v) => testParams(name, k, { limits: { timeoutS: v.timeoutS } })}
          blockedReason={k.motors.length ? null : 'Add the motors in Devices first.'}
          setup={
            <>
              {holdNote}
              <ol className="mx-steps">
                <li>Put the {label} at {zeroEnd}, then Start.</li>
                <li>Press Mark zero, move it slowly all the way to the {far}, and press {markFar}.</li>
                {arm && <li>Hold the arm level (horizontal, pointing forward) and press Mark horizontal.</li>}
                <li>Press STOP when you are done; nothing moves on its own.</li>
              </ol>
            </>
          }
          running={() => markBlock(true)}
          result={(run) => (
            <div className="mx-test-out">
              <dl className="mx-facts">
                <div>
                  <dt>Lowest reading</dt>
                  <dd className="mono">{fmt(run.values?.minTicks as number, 6)} ticks</dd>
                </div>
                <div>
                  <dt>Highest reading</dt>
                  <dd className="mono">{fmt(run.values?.maxTicks as number, 6)} ticks</dd>
                </div>
                {typeof run.values?.switchPressedAtTicks === 'number' && (
                  <div>
                    <dt>Limit switch pressed at</dt>
                    <dd className="mono">{fmt(run.values.switchPressedAtTicks as number, 6)} ticks</dd>
                  </div>
                )}
              </dl>
              {(marks.zero == null || marks.top == null) && (
                <div className="mx-actions">
                  <button type="button" className="btn small" onClick={fillFromEnds} data-mech-use-ends>
                    Use the ends of the sweep
                  </button>
                </div>
              )}
            </div>
          )}
        />
      ) : (
        <TestCard
          cardKey={jogKey}
          id="jog"
          title="Jog"
          summary={`Hold to drive the ${label} slowly; let go to stop. Mark zero and the ${far} as you reach them.`}
          test="JOG"
          stopEnds
          mechanism={name}
          kinetic={k}
          powered
          what={`Every motor of the ${label}, ${jogWord}, while you hold the button.`}
          howFar={
            k.calibration
              ? 'Inside the soft limits.'
              : `Inside the window either side of where the first jog started (${JOG_WINDOW_TICKS} ticks unless you change it below), until zero and the ${far} are marked.`
          }
          cap={JOG_POWER_CAP}
          onBlocks={onBlocks}
          startLabel={`Hold to jog ${jogWord}`}
          inputs={[
            { key: 'power', label: 'Power', default: JOG_POWER_CAP, min: 0.05, max: JOG_POWER_CAP, step: 0.01 },
            { key: 'windowTicks', label: 'Window', unit: 'ticks either side', default: JOG_WINDOW_TICKS, min: 20, max: 100000, step: 10 },
          ]}
          params={(v) =>
            testParams(name, k, { direction: jogDir, power: v.power, windowTicks: v.windowTicks, ...(jogCenter != null ? { windowCenterTicks: jogCenter } : {}) }, JOG_POWER_CAP)
          }
          blockedReason={k.motors.length ? null : 'Add the motors in Devices first.'}
          setup={
            <>
              {holdNote}
              <p className="mx-note">
                <span>
                  Jog toward {zeroEnd} and press Mark zero, then toward the {far} and press {markFar}. The stall guard stops a motor pushing
                  into a stop. If the window ends a jog early, widen it.
                </span>
              </p>
            </>
          }
          running={() => markButtons}
          result={(run) => (
            <dl className="mx-facts">
              <div>
                <dt>Moved</dt>
                <dd className="mono">{fmt(run.values?.movedTicks as number, 5)} ticks</dd>
              </div>
              <div>
                <dt>Encoder</dt>
                <dd>
                  {run.values?.encoderSign === 1
                    ? `Counts up when it moves ${upWord}`
                    : run.values?.encoderSign === -1
                      ? `Counts down when it moves ${upWord}`
                      : 'Moved too little to tell'}
                </dd>
              </div>
              {run.values?.atEdge === true && (
                <div>
                  <dt>Window</dt>
                  <dd>Reached its edge</dd>
                </div>
              )}
            </dl>
          )}
        >
          <fieldset className="mx-inline-choice">
            <legend>Direction</legend>
            <label className="mx-check">
              <input type="radio" name={`${id}-dir`} checked={jogDir > 0} onChange={() => setJogDir(1)} data-mech-jog-dir="up" />
              <span>{k.type === 'turret' ? 'Forward' : 'Up'}</span>
            </label>
            <label className="mx-check">
              <input type="radio" name={`${id}-dir`} checked={jogDir < 0} onChange={() => setJogDir(-1)} data-mech-jog-dir="down" />
              <span>{k.type === 'turret' ? 'Backward' : 'Down'}</span>
            </label>
          </fieldset>
        </TestCard>
      )}

      <section className="mx-card" aria-labelledby={`${id}-marks`} data-mech-marks>
        <h3 id={`${id}-marks`} className="mx-card-title">
          Marks and travel
        </h3>
        {markButtons}
        {!ticksUnits && (
          <div className="mx-form-grid">
            <NumberField
              label={`How far it moved from zero to the ${far}`}
              unit={k.units}
              min={0}
              value={marks.travel}
              onCommit={(v) => setMarks(name, { travel: v != null && v > 0 ? v : null })}
              data="travel"
            />
          </div>
        )}
        {made.ok ? (
          <p className="mx-note">
            <span>
              {fmt(made.travelTicks, 6)} ticks{ticksUnits ? '' : ` = ${fmt(made.ticksPerUnit, 5)} ticks per ${UNIT_ONE[k.units]}`}. The encoder counts{' '}
              {made.calibration.encoderSign > 0 ? 'up' : 'down'} toward the {far}.
            </span>
          </p>
        ) : (
          <p className="mx-note">
            <span>{made.why}</span>
          </p>
        )}
        <div className="mx-actions">
          <button type="button" className="btn primary small" disabled={!made.ok} onClick={save} data-mech-save-calibration>
            <Icon name="check" size={14} /> {k.calibration ? 'Use this sweep' : 'Save the calibration'}
          </button>
          {(marks.zero != null || marks.top != null || marks.horizontal != null) && (
            <button type="button" className="btn ghost small" onClick={() => setMarks(name, { zero: null, top: null, horizontal: null, jogCenter: null })}>
              Clear the marks
            </button>
          )}
        </div>
      </section>

      {k.calibration && <SoftLimits name={name} kinetic={k} issues={issues} dispatch={dispatch} />}

      <section className="mx-card" aria-labelledby={`${id}-view`} data-mech-live-view>
        <h3 id={`${id}-view`} className="mx-card-title">
          Live view
        </h3>
        <MechanismViewPanel group={name} label={label} limits={k.limits ? { min: k.limits.min, max: k.limits.max, units: k.units } : null} />
      </section>

      <Issues list={issues.filter((i) => /^(calibration|ticksPerUnit)/.test(i.field))} />
      <div className="mx-actions mx-actions-end">{footer}</div>
    </div>
  );
}

const round3 = (x: number) => Number(x.toPrecision(3));

// ------------------------------------------------------------------------------------------------ expansion check

/** "2.5" (one decimal at most). */
const inch1 = (v: number) => String(Math.round(v * 10) / 10);

/** One extension's reach in words: "Arm reaches 6.5 in past the front bumper (hard stops)". */
function reachWords(r: EnvelopeReach): string {
  if (r.reachIn === null) return `${r.name}: reach not known`;
  const where = r.side === 'up' ? 'from the floor' : `past the ${r.side} bumper`;
  const from = r.source === 'software' ? 'software stop only' : 'hard stops';
  return `${r.name} reaches ${inch1(r.reachIn)} in ${where} (${from})`;
}

/**
 * The expansion line of the mechanism being calibrated: each extension that names it, with its reach, then the check's
 * words ("risk of", never "legal").  null when no extension names it.
 */
function envelopeLineText(result: EnvelopeResult, mechanism: string): string | null {
  const mine = result.reaches.filter((r) => r.mechanism === mechanism);
  if (!mine.length) return null;
  return `${mine.map(reachWords).join('; ')}. ${result.text}.`;
}

/** Opens the Auto Builder's Project settings at Extensions (the dialog reads the nav param and scrolls there). */
function openExtensions() {
  useAutoBuilder.getState().setDialog({ kind: 'project', tab: 'controller' });
  navigate('autobuilder', { projectSettings: 'extensions' });
}

/** The project's expansion check for this mechanism, in one line with a link to the Extensions section. */
function EnvelopeLine({ name }: { name: string }) {
  const robot = useAutoBuilder((s) => s.project.robot);
  const { pack } = useActiveSeason();
  const result = useMemo(() => envelopeCheck(robotEnvelope(robot), robot, robot.mechanisms, envelopeBoxFor(pack)), [robot, pack]);
  const text = envelopeLineText(result, name);
  if (!text) return null;
  const risk = result.status === 'risk';
  return (
    <p className={`mx-callout${risk ? ' mx-callout-warn' : result.status === 'inside' ? ' mx-callout-ok' : ''}`} data-mech-envelope={result.status}>
      <Icon name={risk ? 'alert' : result.status === 'inside' ? 'check' : 'info'} size={16} />
      <span>
        <strong>Expansion check:</strong> {text}{' '}
        <button type="button" className="btn ghost small" onClick={openExtensions}>
          Set up extensions
        </button>
      </span>
    </p>
  );
}

function SoftLimits({ name, kinetic: k, issues, dispatch }: Pick<MechStepProps, 'name' | 'kinetic' | 'issues' | 'dispatch'>) {
  const id = useId();
  const proposed = proposeSoftLimits(k);
  const l = k.limits;
  const set = (patch: Partial<MechLimits>) => {
    const base: MechLimits = l ?? { min: proposed ? round3(proposed.min) : 0, max: proposed ? round3(proposed.max) : 0, maxPower: 1 };
    dispatch({ type: 'edit', name, at: new Date().toISOString(), patch: { limits: { ...base, ...patch } } });
  };
  return (
    <section className="mx-card" aria-labelledby={`${id}-limits`} data-mech-limits>
      <h3 id={`${id}-limits`} className="mx-card-title">
        Soft limits
      </h3>
      <p className="mx-note">
        <span>
          Tests and the generated code never drive past these. Kinetic proposes 3% inside each end stop
          {proposed ? ` (${fmt(proposed.min)} to ${fmt(proposed.max)} ${k.units})` : ''}.
        </span>
      </p>
      <div className="mx-form-grid">
        <NumberField label="Lower limit" unit={k.units} value={l?.min ?? null} onCommit={(v) => v != null && set({ min: v })} data="limit-min" />
        <NumberField label="Upper limit" unit={k.units} value={l?.max ?? null} onCommit={(v) => v != null && set({ max: v })} data="limit-max" />
        <NumberField
          label="Max power in your code"
          unit="%"
          min={1}
          max={100}
          value={l ? Math.round(l.maxPower * 100) : null}
          onCommit={(v) => v != null && set({ maxPower: v / 100 })}
          data="limit-power"
        />
      </div>
      {proposed && (
        <div className="mx-actions">
          <button type="button" className="btn small" onClick={() => set({ min: round3(proposed.min), max: round3(proposed.max) })}>
            Use the proposal
          </button>
        </div>
      )}
      <Issues list={issues.filter((i) => i.field === 'limits' || i.field === 'limits.maxPower')} />
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ servo positions

/**
 * Servo positions (§4.1 step 3 with the range finder of §4.8 (e), item 7a A5): the servo moves through the built-in
 * "Kinetic Device Tester" OpMode, which this step asks to INIT (the mechanism tuning OpMode drives no servo).  Mark min
 * and Mark max give the servo's safe range (saved as servoRange; later commands are clamped to it), and the named
 * positions are the mechanism's setpoints (the generated Setpoint enum).  Nothing is sent in competition mode.
 */
function ServoRange({ name, kinetic: k, issues, dispatch, footer }: MechStepProps) {
  const id = useId();
  const r = k.servoRange ?? null;
  const at = () => new Date().toISOString();
  const set = (patch: Partial<{ min: number; max: number }>) => dispatch({ type: 'edit', name, at: at(), patch: { servoRange: { min: r?.min ?? 0, max: r?.max ?? 1, ...patch } } });
  // the marks while finding the range; a complete range (min below max) is saved, Clear the marks removes it
  const [marks, setMarksState] = useState<ServoMarks>({ min: r?.min ?? null, max: r?.max ?? null });
  useEffect(() => {
    setMarksState((m) => {
      const done = rangeFromMarks(m);
      if (r && (!done.ok || done.range.min !== r.min || done.range.max !== r.max)) return { min: r.min, max: r.max };
      return m;
    });
  }, [r?.min, r?.max]);
  const onMarks = (m: ServoMarks) => {
    setMarksState(m);
    const done = rangeFromMarks(m);
    if (done.ok) dispatch({ type: 'edit', name, at: at(), patch: { servoRange: { min: done.range.min, max: done.range.max } } });
    else if (m.min == null && m.max == null && r) dispatch({ type: 'edit', name, at: at(), patch: { servoRange: null } });
  };
  const marked = rangeFromMarks(marks);
  const servo = k.servo || null;
  const cmd = useServoCommand(servo ?? '', marked.ok ? marked.range : null);
  const presets: ServoPreset[] = k.setpoints.map((sp) => ({ name: sp.name, value: sp.value }));
  // a kept setpoint keeps any other keys it carries (the project file round-trips unknown keys)
  const toSetpoints = (p: ServoPreset[]) => p.map((q) => ({ ...k.setpoints.find((sp) => sp.name === q.name), name: q.name, value: q.value }));
  const tester = useTesterGate();
  const reason = !servo ? 'Pick the servo in Devices first' : tester.reason;
  return (
    <div className="mx-step-body" data-mech-body="calibrate">
      <div className="mx-body-head">
        <h2 className="mx-body-title">Calibrate</h2>
        <p className="mx-body-hint">
          Find the servo&rsquo;s safe range: jog it to each end it can reach without pushing on anything and mark it. Commands outside the range are clamped. Then name
          the positions your code uses.
        </p>
      </div>
      <section className="mx-card" aria-labelledby={`${id}-tester`} data-mech-servo-tester>
        <h3 id={`${id}-tester`} className="mx-card-title">
          Device Tester
        </h3>
        <p className="mx-note" id={`${id}-why`}>
          <Icon name="info" size={16} />
          <span>{tester.text}</span>
        </p>
        {tester.action && <div className="mx-actions">{tester.action}</div>}
      </section>
      <section className="mx-card" aria-labelledby={`${id}-range`} data-mech-servo-range>
        <h3 id={`${id}-range`} className="mx-card-title">
          {servo ? `Range of ${servo}` : 'Range'}
        </h3>
        {servo ? (
          <ServoRangeFinder
            cmd={cmd}
            reason={reason}
            describedBy={`${id}-why`}
            faulted={tester.faulted}
            marks={marks}
            onMarks={onMarks}
            presets={presets}
            onPresets={(p) => dispatch({ type: 'edit', name, at: at(), patch: { setpoints: toSetpoints(p) } })}
          />
        ) : (
          <p className="mx-note">
            <Icon name="info" size={16} />
            <span>Pick the servo in Devices first.</span>
          </p>
        )}
        <p className="mx-note">
          <span>Or type the range (0 to 1):</span>
        </p>
        <div className="mx-form-grid">
          <NumberField label="Min position" min={0} max={1} value={r?.min ?? null} onCommit={(v) => v != null && set({ min: v })} data="servo-min" />
          <NumberField label="Max position" min={0} max={1} value={r?.max ?? null} onCommit={(v) => v != null && set({ max: v })} data="servo-max" />
        </div>
        <Issues list={issues.filter((i) => i.field === 'servoRange' || i.field.startsWith('setpoints'))} />
      </section>
      <div className="mx-actions mx-actions-end">{footer}</div>
    </div>
  );
}

/**
 * The Device Tester for the servo step: why nothing can be sent yet (null when it can), a sentence for the card, and
 * the button that INITs the tester (or stops another OpMode first, or stops the tester when the step is done).
 */
function useTesterGate(): { reason: string | null; text: string; action: ReactNode; faulted: boolean } {
  const has = useRobot((s) => s.opModes.some((o) => o.name === DEVICE_TESTER_OPMODE));
  const state = useRobot((s) => s.opModeState);
  const connected = useRobot((s) => s.status === 'connected');
  const live = useRobot((s) => s.source === 'live');
  const competition = useCompetitionOff();
  const fault = useRobot((s) => s.values[DIAG_TOPICS.testerFault]);
  const quiet = useNotResponding();
  const { busy, act } = useOpModeActions();
  const running = activeOpModeName(state);
  const active = running === DEVICE_TESTER_OPMODE;
  const faulted = active && typeof fault === 'string' && !!fault.trim();
  if (competition) return { reason: 'Competition mode is on: nothing is sent to the robot', text: 'Competition mode is on: Kinetic sends nothing to the robot.', action: null, faulted };
  if (!connected || !live) return { reason: 'Needs a live connection to the robot', text: 'Connect to the robot to move the servo.', action: null, faulted };
  if (!has)
    return {
      reason: `The robot has no "${DEVICE_TESTER_OPMODE}" OpMode`,
      text: `The robot has no "${DEVICE_TESTER_OPMODE}" OpMode. Update the robot code with the current Kinetic robot library.`,
      action: null,
      faulted,
    };
  if (running && !active)
    return {
      reason: `Stop ${running} first`,
      text: `${running} is running. Stop it, then INIT "${DEVICE_TESTER_OPMODE}" to move the servo.`,
      action: (
        <button type="button" className={`btn small ${busy === 'stop' ? 'busy' : ''}`} disabled={busy === 'stop'} onClick={() => void act('stop')}>
          <Icon name="stop" size={14} /> Stop {running}
        </button>
      ),
      faulted,
    };
  if (!active)
    return {
      reason: 'INIT the Device Tester first',
      text: `The servo moves through "${DEVICE_TESTER_OPMODE}". INIT it to jog and mark the servo; a servo holds its position, so keep hands clear.`,
      action: (
        <button type="button" className={`btn primary small ${busy === 'init' ? 'busy' : ''}`} disabled={quiet || !!busy} onClick={() => void act('init', DEVICE_TESTER_OPMODE)} title={quiet ? OFF_NOT_RESPONDING : undefined} data-mech-tester-init>
          <Icon name="play" size={14} /> INIT the Device Tester
        </button>
      ),
      faulted,
    };
  return {
    reason: quiet ? OFF_NOT_RESPONDING : null,
    text: quiet ? `${OFF_NOT_RESPONDING}, so the servo cannot be moved until it answers.` : `"${DEVICE_TESTER_OPMODE}" is ${state?.state === 'RUNNING' ? 'running' : 'in INIT'}. Stop it when you are done, before the next test.`,
    action: (
      <button type="button" className={`btn small ${busy === 'stop' ? 'busy' : ''}`} disabled={busy === 'stop'} onClick={() => void act('stop')} data-mech-tester-stop>
        <Icon name="stop" size={14} /> Stop the Device Tester
      </button>
    ),
    faulted,
  };
}
