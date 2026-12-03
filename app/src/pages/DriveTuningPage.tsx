// Drive Tuning (item 7 plan S11a; DRIVE-TUNING-SPEC §5.2, §5.5, §5.8, §9): measure and tune the drivetrain step by step
// for any team and any drive library (Pedro Pathing 3, Road Runner 1.0, the Kinetic follower, or measure only).
//
// This is the page shell: the header, the robot gate (connection, competition mode, replay, a library with tuning tests,
// and whether the "Kinetic Drive Tuning" OpMode is in INIT or running, with an INIT button), the four step tabs with
// their lock reasons, the safety column (battery, competition mode, and the always-visible STOP with the status line and
// fault card from tuning/TestControls), and the leave-the-page confirmation while a test runs.  The steps' own parts
// (Setup, Run tests, Apply, Confirm) live in pages/drivetuning/ (S11b to S11d); the rules are in drivetuning/pageState.ts.
//
// Safety: nothing here starts a test.  Test commands go only through robot/testSession.ts, which sends nothing in
// competition mode; the gate says so in words.  Leaving the page while a test runs asks first and stops the test; if the
// page goes away anyway, the test is stopped on the way out.
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { DRIVE_TUNING_OPMODE, type DriveTestKind } from '@shared/protocol';
import { useRobot, robotRequestsBlocked, isReplaying } from '../robot/store';
import { activeOpModeName, useBatteryVolts } from '../robot/selectors';
import { testSession, useTestSession } from '../robot/testSession';
import { TestControls } from '../tuning/TestControls';
import { TEST_LABELS } from '../tuning/drive/order';
import { useOpModeActions } from '../components/OpModeRunner';
import { askConfirm } from '../components/Modal';
import { Icon, type IconName } from '../components/icons';
import { LINE_ICONS, LineIcon } from '../components/LineIcon';
import { navigate, openDoc, SETUP_DOC, useNav } from '../lib/nav';
import {
  batteryNote,
  driveRobotGate,
  driveSteps,
  leaveMessage,
  leaveNeedsConfirm,
  LEAVE_OK,
  LEAVE_TITLE,
  STOP_REASON_LEFT_PAGE,
  type DriveGate,
  type DriveRobotFacts,
  type DriveStepId,
  type DriveStepInfo,
} from './drivetuning/pageState';
import { drivePage, stepFacts, useDrivePage } from './drivetuning/pageStore';
import '../components/pageKit.css';
import './drivetuning/drivetuning.css';

// ------------------------------------------------------------------------------------------------ robot facts

/** The robot gate's facts, read with one primitive selector each (no new objects per store change). */
function useDriveGate(): DriveGate {
  const competition = useRobot((s) => robotRequestsBlocked(s));
  const competitionRobot = useRobot((s) => s.competitionRobot != null);
  const replay = useRobot((s) => s.source === 'replay') || isReplaying();
  const connected = useRobot((s) => s.status === 'connected');
  const waitingForHello = useRobot((s) => s.status === 'connected' && s.source === 'live' && s.hello == null);
  const host = useRobot((s) => s.host);
  const noLibrary = useRobot((s) => s.noLibrary);
  const tuningSig = useRobot((s) => (s.hello?.features?.tuning ? s.hello.features.tuning.join(',') : null));
  const activeOpMode = useRobot((s) => activeOpModeName(s.opModeState));
  const activeState = useRobot((s) => (activeOpModeName(s.opModeState) ? (s.opModeState?.state as 'INIT' | 'RUNNING') : null));
  const opModesKnown = useRobot((s) => s.opModes.length > 0);
  const driveOpModeListed = useRobot((s) => s.opModes.some((o) => o.name === DRIVE_TUNING_OPMODE));
  const simulator = useRobot((s) => !!s.hello?.robot?.sim);
  const facts: DriveRobotFacts = {
    competition,
    competitionRobot,
    host,
    replay,
    connected,
    waitingForHello,
    noLibrary,
    tuning: tuningSig == null ? undefined : tuningSig ? tuningSig.split(',') : [],
    activeOpMode,
    activeState,
    opModesKnown,
    driveOpModeListed,
    simulator,
  };
  return driveRobotGate(facts);
}

/** A drive test is starting or running (a stopping test is already on its way to zero). */
function driveTestRunning(s: { phase: string; target: { kind: string } | null }): boolean {
  return s.target?.kind === 'drive' && (s.phase === 'starting' || s.phase === 'running');
}

function testLabel(test: string | null): string | null {
  if (!test) return null;
  return TEST_LABELS[test as DriveTestKind] ?? test;
}

// ------------------------------------------------------------------------------------------------ leave guard

/**
 * Asks before leaving Drive Tuning while a drive test runs, for every way of leaving (the side menu, the title bar menus,
 * shortcuts, and links on other cards all go through lib/nav.ts navigate()).  The navigation is put back at once, before
 * React renders the next page, then the confirmation decides: "Stop and leave" stops the test and goes on; Cancel stays.
 * If the page unmounts anyway while a test runs, the test is stopped on the way out.
 */
function useLeaveGuard() {
  const leaving = useRef(false);
  useEffect(() => {
    let reverting = false;
    const unsub = useNav.subscribe((s, prev) => {
      if (reverting || leaving.current) return;
      if (!leaveNeedsConfirm(prev.page, s.page, driveTestRunning(testSession.getState()))) return;
      const target = { page: s.page, params: s.params };
      reverting = true;
      try {
        navigate(prev.page, prev.params);
      } finally {
        reverting = false;
      }
      void askConfirm({
        title: LEAVE_TITLE,
        message: leaveMessage(testLabel(testSession.getState().test)),
        okLabel: LEAVE_OK,
        danger: true,
      }).then((ok) => {
        if (!ok) return;
        testSession.stop(STOP_REASON_LEFT_PAGE);
        leaving.current = true;
        navigate(target.page, target.params);
      });
    });
    return () => {
      unsub();
      const st = testSession.getState();
      if (st.target?.kind === 'drive' && (st.phase === 'starting' || st.phase === 'running')) testSession.stop(STOP_REASON_LEFT_PAGE);
    };
  }, []);
}

// ------------------------------------------------------------------------------------------------ gate card

const GATE_ICON: Record<DriveGate['tone'], IconName> = { ok: 'check', info: 'info', warn: 'alert', err: 'stopSign' };

function GateCard({ gate }: { gate: DriveGate }) {
  const { busy, act } = useOpModeActions();
  const titleId = useId();
  return (
    <section className={`dt-gate dt-tone-${gate.tone}`} aria-labelledby={titleId}>
      <span className="dt-gate-icon" aria-hidden>
        <Icon name={GATE_ICON[gate.tone]} size={18} />
      </span>
      <div className="dt-gate-body" role="status">
        <h2 id={titleId} className="dt-gate-title">
          {gate.title}
        </h2>
        <p className="dt-gate-text">{gate.text}</p>
      </div>
      <GateActions gate={gate} busy={busy} onInit={() => void act('init', DRIVE_TUNING_OPMODE)} />
    </section>
  );
}

function GateActions({ gate, busy, onInit }: { gate: DriveGate; busy: string; onInit(): void }) {
  // The app setting can be turned off in Settings; a robot that announced competition mode is turned back on there.
  const competitionSetting = useRobot((s) => robotRequestsBlocked(s));
  const buttons: ReactNode[] = [];
  if (gate.canInit) {
    buttons.push(
      <button key="init" type="button" className="btn primary small" disabled={!!busy} onClick={onInit} title={`INIT "${DRIVE_TUNING_OPMODE}" on the robot`}>
        <LineIcon className="dt-ic" d={LINE_ICONS.power} size={14} />
        {busy === 'init' ? 'Starting INIT…' : 'INIT Drive Tuning'}
      </button>,
    );
  }
  if (gate.kind === 'notRunning' || gate.kind === 'otherOpMode') {
    buttons.push(
      <button key="ds" type="button" className="btn small" onClick={() => navigate('driver')} title="Drive Station: choose, INIT, START, and STOP OpModes">
        <Icon name="play" size={14} /> Open Drive Station
      </button>,
    );
  }
  if (gate.kind === 'competition' && competitionSetting) {
    buttons.push(
      <button
        key="settings"
        type="button"
        className="btn small"
        onClick={() => navigate('settings', { section: 'competition' })}
        title="Settings > Network: competition mode"
      >
        <Icon name="stopSign" size={14} /> Open Settings
      </button>,
    );
  }
  if (gate.kind === 'noLibrary' || gate.kind === 'noTuningSupport' || gate.kind === 'notListed') {
    buttons.push(
      <button key="code" type="button" className="btn small" onClick={() => navigate('code')} title="Code & Deploy: update Kinetic in the robot code, then build and deploy">
        <Icon name="download" size={14} /> Open Code &amp; Deploy
      </button>,
    );
  }
  if (gate.kind === 'disconnected' || gate.kind === 'noLibrary') {
    buttons.push(
      <button key="setup" type="button" className="btn ghost small" onClick={() => void openDoc(SETUP_DOC)} title="How to put the Kinetic robot library in your robot code">
        <Icon name="book" size={14} /> Robot setup
      </button>,
    );
  }
  if (!buttons.length) return null;
  return <div className="dt-gate-actions">{buttons}</div>;
}

// ------------------------------------------------------------------------------------------------ step tabs

const STEP_STATE_WORD: Record<DriveStepInfo['state'], string> = { current: 'Current step', done: 'Done', open: 'Not started', locked: 'Locked' };

function StepTabs({ steps, panelId, onPick }: { steps: DriveStepInfo[]; panelId: string; onPick(id: DriveStepId): void }) {
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return;
    const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]'));
    const at = tabs.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (Math.max(0, at) + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
    tabs[next]?.focus();
    e.preventDefault();
  };
  return (
    <div className="dt-steps" role="tablist" aria-label="Drive Tuning steps" onKeyDown={onKeyDown}>
      {steps.map((st, i) => {
        const current = st.state === 'current';
        const locked = st.state === 'locked';
        return (
          <button
            key={st.id}
            type="button"
            role="tab"
            id={`dt-step-${st.id}`}
            data-step={st.id}
            aria-selected={current}
            aria-controls={current ? panelId : undefined}
            aria-disabled={locked || undefined}
            tabIndex={current ? 0 : -1}
            className={`dt-step dt-step-${st.state}`}
            title={locked ? `${st.label}: ${st.reason}` : `${st.label}: ${st.hint}`}
            onClick={() => onPick(st.id)}
          >
            <span className="dt-step-num" aria-hidden>
              {st.state === 'done' ? (
                <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
              ) : locked ? (
                <LineIcon className="dt-ic" d={LINE_ICONS.lock} size={14} />
              ) : (
                i + 1
              )}
            </span>
            <span className="dt-step-text">
              <span className="dt-step-label">{st.label}</span>
              <span className="dt-step-state">{STEP_STATE_WORD[st.state]}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ step bodies

/** What each step covers (DRIVE-TUNING-SPEC §5.2), shown until its own part is in place. */
const STEP_POINTS: Record<DriveStepId, string[]> = {
  setup: [
    'Kinetic reads your project folder (the one on Code & Deploy) and preselects your drive library, with the evidence it found.',
    'The drive and localizer summary shows each value with its file and line; the hardware names are checked against the robot.',
    'The safety card checks the battery, competition mode, and the Drive Tuning OpMode before any test.',
  ],
  run: [
    'Tests run in order. A locked test says which earlier result it needs.',
    'Each test shows the space it needs, live graphs, and its stop reason. Powered tests run only while you hold the button.',
    'Each result shows the value, the change from your current value, and how confident the fit is.',
  ],
  apply: [
    'Accepted values update on the robot first, then Kinetic reads them back and says in words what took effect.',
    'One diff shows every change to your code, with a backup; Build & deploy uses the Code & Deploy flow.',
  ],
  confirm: [
    'The checklist shows what is updated on the robot, written to your code, and deployed.',
    'Validation runs compare before and after; Revert undoes the change live and in code.',
  ],
};

function StepBody({ step }: { step: DriveStepInfo }) {
  return (
    <div className="dt-step-body fade-in" key={step.id}>
      <h2 className="dt-body-title">{step.label}</h2>
      <p className="dt-body-hint">{step.hint}</p>
      <ul className="dt-points">
        {STEP_POINTS[step.id].map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <p className="dt-body-note">
        <LineIcon className="dt-ic" d={LINE_ICONS.info} size={16} />
        <span>This step&rsquo;s tools are not in this build yet. The safety column and STOP work now.</span>
      </p>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ safety column

const BATTERY_ICON = { block: LINE_ICONS.warn, warn: LINE_ICONS.warn, ok: LINE_ICONS.check, unknown: LINE_ICONS.info } as const;

function SafetyColumn({ gate }: { gate: DriveGate }) {
  const volts = useBatteryVolts();
  // Only a live robot's battery counts: not while disconnected, replaying, in competition mode, or before its hello.
  const showBattery = !(['disconnected', 'replay', 'competition', 'noLibrary', 'waiting'] as DriveGate['kind'][]).includes(gate.kind);
  const battery = batteryNote(showBattery ? volts : undefined);
  const competition = gate.kind === 'competition';
  return (
    <aside className="dt-safety panel" aria-labelledby="dt-safety-title">
      <h2 id="dt-safety-title" className="dt-safety-title">
        Safety
      </h2>
      <ul className="dt-checks">
        <li className={`dt-check dt-check-${competition ? 'block' : 'ok'}`}>
          <LineIcon className="dt-ic" d={competition ? LINE_ICONS.warn : LINE_ICONS.check} size={16} />
          <span>{competition ? 'Competition mode is on: no tests.' : 'Competition mode is off.'}</span>
        </li>
        <li className={`dt-check dt-check-${gate.ready ? 'ok' : 'warn'}`}>
          <LineIcon className="dt-ic" d={gate.ready ? LINE_ICONS.check : LINE_ICONS.lock} size={16} />
          <span>{gate.ready ? `${DRIVE_TUNING_OPMODE} is ready.` : `${DRIVE_TUNING_OPMODE} is not ready.`}</span>
        </li>
        {showBattery && (
          <li className={`dt-check dt-check-${battery.level}`}>
            <LineIcon className="dt-ic" d={BATTERY_ICON[battery.level]} size={16} />
            <span>{battery.text}</span>
          </li>
        )}
      </ul>
      <TestControls />
    </aside>
  );
}

// ------------------------------------------------------------------------------------------------ page

export default function DriveTuningPage() {
  const gate = useDriveGate();
  const page = useDrivePage((s) => s);
  const testActive = useTestSession((s) => s.target?.kind === 'drive' && (s.phase === 'starting' || s.phase === 'running' || s.phase === 'stopping'));
  const [lockNote, setLockNote] = useState<string | null>(null);
  const panelId = useId();
  useLeaveGuard();

  const steps = driveSteps(stepFacts(page, testActive));
  const current = steps.find((s) => s.state === 'current') ?? steps[0];

  // A lock note belongs to the click that made it; it goes when the step changes or a test ends.
  useEffect(() => setLockNote(null), [page.step, testActive]);

  const pick = (id: DriveStepId) => {
    const reason = drivePage.goTo(id, testActive);
    setLockNote(reason);
    if (!reason) document.getElementById(`dt-step-${id}`)?.focus();
  };

  return (
    <div className="dt-page page-anim">
      <div className="page-header">
        <h1>Drive Tuning</h1>
        <span className="page-sub">Measure your drivetrain and tune its constants, step by step, for your drive library</span>
      </div>

      <GateCard gate={gate} />

      <div className="dt-layout">
        <div className="dt-main">
          <StepTabs steps={steps} panelId={panelId} onPick={pick} />
          {lockNote && (
            <p className="dt-lock-note">
              <LineIcon className="dt-ic" d={LINE_ICONS.lock} size={16} />
              <span>{lockNote}</span>
            </p>
          )}
          {/* Always in the page, so screen readers hear a lock reason the moment it appears. */}
          <p className="sr-only" role="status">
            {lockNote ?? ''}
          </p>
          <section id={panelId} className="dt-panel panel" role="tabpanel" aria-labelledby={`dt-step-${current.id}`}>
            <StepBody step={current} />
          </section>
        </div>
        <SafetyColumn gate={gate} />
      </div>
    </div>
  );
}
