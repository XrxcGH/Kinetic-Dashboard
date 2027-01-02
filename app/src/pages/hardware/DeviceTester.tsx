// Device Tester card: runs one motor or servo at a time through the built-in "Kinetic Device Tester" OpMode.
import { LineIcon, LINE_ICONS } from '../../components/LineIcon';
import { ReadingsOffNote } from './ReadingsOffNote';
import { NavIcon } from '../../shell/NavIcons';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { DEVICE_TESTER_OPMODE, DIAG_TOPICS, type DeviceInfo } from '@shared/protocol';
import { useRobot, useTopicValue } from '../../robot/store';
import { useCompetitionOff } from '../../robot/selectors';
import { OFF_NOT_RESPONDING } from '../../robot/opMode';
import { initThenStart } from '../../robot/initThenStart';
import { useNotResponding } from '../../robot/reach';
import { useHwMonitor } from '../../robot/hw';
import { useOpModeActions } from '../../components/OpModeRunner';
import { notify } from '../../components/toast';
import { useRunSession, useRunSettings } from '../../tuning/runSettings';
import { LEGENDS, POWER_OFF } from '../../tuning/runModel';
import { PracticeStop } from '../../tuning/PracticeStop';
import { Empty, Icon, PanelCard } from '../../components/panelKit';
import { navigate } from '../../lib/nav';
import { StateIcon } from '../../widgets/basic/common';
import { gateReason, stopAll } from './testerCommands';
import { TESTER_COUNTDOWN_S } from './TesterRun';
import { PairNudge } from './TesterChecks';
import { STRIP_SECONDS } from './DeviceReadings';
import { MotorCard } from './MotorCard';
import { ServoCard } from './ServoCard';
import { FaultBanner, LimitControl } from './TesterGuard';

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
  // Never a device command in competition mode (the app makes no connection then, and the robot refuses hwSet)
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
        <div className="sp-banner" role="alert" style={{ flexWrap: 'nowrap', gap: 8, alignItems: 'flex-start' }}>
          {/* One paragraph, so the sentence runs on after the bold lead-in and wraps to the banner's full width. */}
          <span className="sp-banner-mark" aria-hidden>
            <LineIcon className="" d={LINE_ICONS.warn} size={16} />
          </span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <b>Robot on blocks.</b> Wheels off the floor; hands and cables clear.{' '}
            {requireHold
              ? 'Motors run only while you hold the button. Esc or STOP ALL stops everything.'
              : `A motor runs for the time on its card, then stops. ${LEGENDS.opmode} ${POWER_OFF}`}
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
          <button className="btn stop sp-stop-all" data-own-stop="devices" onClick={() => { cancelStart.current = true; stopAll(); }} disabled={!connected} aria-label="Stop all devices">
            <Icon name="stop" size={22} /> STOP ALL
          </button>
          <span className="hint">
            Shortcut: <span className="kbd">Esc</span>
          </span>
        </div>
        {/* Each heading is grouped with its grid (8 px under it); the groups follow the card's 14 px rhythm. */}
        <fieldset className="sp-tester-body" disabled={!active} aria-label="Devices to test" style={{ gap: 14 }}>
          {!monitorOn && (motors.length > 0 || servos.length > 0) && (
            <ReadingsOffNote>to see the last {STRIP_SECONDS} s of each device in a chart on its card.</ReadingsOffNote>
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
            <Empty icon={<StateIcon name="list" size={24} />} title="No motors or servos" page>
              {connected ? 'The active configuration has none.' : 'Connect to the robot to list them.'}
            </Empty>
          )}
        </fieldset>
        <p className="hint sp-mech-link">
          <span>Setting up a lift, arm, turret, flywheel, roller, or servo? The Mechanisms page checks and tunes it step by step.</span>
          <button type="button" className="btn ghost small" onClick={() => navigate('mechanisms')} title="Mechanisms: set up, check, and tune a mechanism">
            <NavIcon id="mechanisms" size={14} /> Open Mechanisms
          </button>
        </p>
      </div>
    </PanelCard>
  );
}
