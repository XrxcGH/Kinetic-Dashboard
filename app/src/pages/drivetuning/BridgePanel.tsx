// Drive Tuning: the Pedro Pathing 3 AutoTune bridge panel.  For the "Pedro Pathing 3 (Foresight)" profile only (pedro3),
// and only when the student opens it from Run tests: Kinetic's own tests stay the default path (BridgeOffer.tsx).  The
// main process is the one client of Pedro's tuning server (electron/ipc/pedroAutoTune.ts); this panel lists the robot's
// procedures, starts one by name, and shows every server message as a card (tuning/drive/pedroAutoTune.ts).
//
// Safety: never in competition mode (the panel says so and sends nothing).  STOP sends stopOpMode when the step can stop,
// then abort always.  In a plain browser (npm run web, the UI audit) native calls reject, so the panel says the bridge is
// in the desktop app instead of showing an error.  The audit lays out each state through bridgeAuditSeed.dev.ts (preview:
// nothing is sent).
import { useEffect } from 'react';
import type { DriveTestKind } from '@shared/protocol';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { ipcErrorText, isElectron, native } from '../../lib/ipc';
import { robotRequestsBlocked, useRobot } from '../../robot/store';
import { pedroProcedureFor, type PedroSession } from '../../tuning/drive/pedroAutoTune';
import { useDrivePage } from './pageStore';
import type { DriveGate } from './pageState';
import { BRIDGE_ALREADY_FIX, BRIDGE_ALREADY_TITLE, BRIDGE_TITLE, bridgeSendBlocked, bridgeStepStatus, bridgeStop } from './bridgeModel';
import { bridge, type BridgeState, listen, pedroEndpoint, scanDrift, useBridge } from './bridgeStore';
import { ProcedurePicker } from './BridgePicker';
import { ConfirmCard } from './BridgeConfirmCard';
import { InputsCard, RunningCard } from './BridgeStepCards';
import { ResultsCard } from './BridgeResults';

const PHASE_LINE: Record<PedroSession['state']['phase'], { icon: string; tone: 'ok' | 'warn' | 'block' | 'unknown' }> = {
  idle: { icon: LINE_ICONS.info, tone: 'unknown' },
  connecting: { icon: LINE_ICONS.clock, tone: 'unknown' },
  running: { icon: LINE_ICONS.play, tone: 'ok' },
  complete: { icon: LINE_ICONS.check, tone: 'ok' },
  error: { icon: LINE_ICONS.warn, tone: 'block' },
  alreadyConnected: { icon: LINE_ICONS.warn, tone: 'warn' },
  closed: { icon: LINE_ICONS.stop, tone: 'unknown' },
};

const STEP_ICON: Record<ReturnType<typeof bridgeStepStatus>, string> = {
  current: LINE_ICONS.play,
  done: LINE_ICONS.check,
  stopped: LINE_ICONS.stop,
};

function phaseText(s: PedroSession): string {
  const name = s.procedure ?? s.state.procedure ?? 'The procedure';
  const host = s.state.host ? ` at ${s.state.host}` : '';
  switch (s.state.phase) {
    case 'idle':
      return 'No Pedro procedure is running.';
    case 'connecting':
      return `Connecting to Pedro’s tuning server${host}.`;
    case 'running':
      return `${name} is running.`;
    case 'complete':
      return `${name} finished.`;
    case 'closed':
      return `${name} ended.`;
    case 'alreadyConnected':
      return `Pedro’s tuning server${host} refused the connection.`;
    case 'error':
      return `${name} stopped with an error.`;
  }
}

export function BridgePanel({ gate, testActive }: { gate: DriveGate; testActive: boolean }) {
  const s = useBridge();
  const robotHost = useRobot((r) => r.host);
  const competitionSetting = useRobot((r) => robotRequestsBlocked(r));
  const competition = gate.kind === 'competition' || competitionSetting;
  const desktop = isElectron || s.preview;
  const blocked = bridgeSendBlocked({ desktop, competition });
  const dir = useDrivePage((p) => p.project?.dir ?? null);
  const session = s.session;
  const phase = session.state.phase;
  const live = phase === 'connecting' || phase === 'running';
  const host = s.host ?? robotHost;
  const confirmCard = session.card?.kind === 'confirm' ? session.card : null;

  useEffect(listen, []);
  useEffect(() => {
    if (!isElectron || s.preview || !dir || s.driftDir === dir) return;
    let gone = false;
    void scanDrift(dir)
      .then((drift) => {
        if (!gone) useBridge.setState({ drift, driftDir: dir });
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [dir, s.preview, s.driftDir]);

  /** Sends through native.pedroAutoTune unless blocked; a preview sends nothing. */
  const send = async (what: (api: typeof native.pedroAutoTune) => Promise<unknown>, busy: BridgeState['busy'] = 'send'): Promise<unknown> => {
    if (blocked || useBridge.getState().preview) return undefined;
    useBridge.setState({ sendError: null, busy });
    try {
      return await what(native.pedroAutoTune);
    } catch (e) {
      useBridge.setState({ sendError: ipcErrorText(e) });
      return undefined;
    } finally {
      useBridge.setState({ busy: null });
    }
  };

  const listTuners = async () => {
    if (blocked || s.preview) return;
    useBridge.setState({ tunersError: null, busy: 'tuners' });
    try {
      const at = pedroEndpoint(host);
      const tuners = await native.pedroAutoTune.tuners(at.host, at.ports);
      const known = tuners.find((t) => pedroProcedureFor(t.name));
      useBridge.setState((st) => ({ tuners, picked: st.picked && tuners.some((t) => t.name === st.picked) ? st.picked : (known ?? tuners[0])?.name ?? null }));
    } catch (e) {
      useBridge.setState({ tuners: null, tunersError: ipcErrorText(e) });
    } finally {
      useBridge.setState({ busy: null });
    }
  };

  const start = () => {
    if (!s.picked) return;
    const at = pedroEndpoint(host);
    void send((api) => api.start(at.host, s.picked as string, at.ports), 'start');
  };
  const stop = () => void send((api) => bridgeStop(useBridge.getState().session, api));
  const pickKineticTest = (test: DriveTestKind) => {
    if (live) void send((api) => api.abort());
    bridge.setOpen(false);
    useDrivePage.setState({ selectedTest: test });
  };

  return (
    <div className="dt-step-body dt-bridge fade-in" data-step-body="bridge" data-bridge-phase={phase}>
      <div className="dt-bridge-head">
        <h2 className="dt-body-title">{BRIDGE_TITLE}</h2>
        <button type="button" className="btn small ghost" onClick={() => bridge.setOpen(false)} data-bridge-close>
          <LineIcon className="dt-ic" d={LINE_ICONS.revert} size={14} />
          Back to Kinetic’s tests
        </button>
      </div>
      <p className="dt-body-hint">
        Runs Pedro Pathing’s own tuning procedures on the robot and shows each step here. Pedro sends no samples, so there are no graphs; Kinetic’s own tests have them.
      </p>

      {blocked && (
        <p className={`dt-inline-note ${competition ? 'dt-note-block' : ''}`} role="status" data-bridge-blocked={competition ? 'competition' : 'desktop'}>
          <LineIcon className="dt-ic" d={competition ? LINE_ICONS.stop : LINE_ICONS.info} size={14} />
          {blocked}
        </p>
      )}

      {s.drift.length > 0 && (
        <ul className="dt-checks" aria-label="Procedure versions" data-bridge-drift>
          {s.drift.map((w) => (
            <li key={w} className="dt-check dt-check-warn">
              <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={16} />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      )}

      {desktop && (
        <>
          {phase !== 'idle' && (
            <p className={`dt-check dt-check-${PHASE_LINE[phase].tone} dt-bridge-phase`} role="status">
              <LineIcon className="dt-ic" d={PHASE_LINE[phase].icon} size={16} />
              <span>{phaseText(session)}</span>
            </p>
          )}

          {phase === 'alreadyConnected' && (
            <section className="dt-bridge-alert" aria-labelledby="dt-bridge-already" data-bridge-card="alreadyConnected">
              <LineIcon className="dt-ic" d={LINE_ICONS.tabs} size={18} />
              <div>
                <h3 id="dt-bridge-already" className="dt-card-title">
                  {BRIDGE_ALREADY_TITLE}
                </h3>
                <p className="dt-small-note">{BRIDGE_ALREADY_FIX}</p>
              </div>
            </section>
          )}

          {session.error && (phase === 'error' || phase === 'closed') && (
            <p className="dt-bridge-error" role="alert" data-bridge-card="error">
              <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
              <span>{session.error}</span>
            </p>
          )}

          {s.sendError && (
            <p className="dt-bridge-error" role="alert">
              <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
              <span>Kinetic could not reach Pedro’s tuning server: {s.sendError}</span>
            </p>
          )}

          {live && (
            <div className="dt-bridge-stop" data-bridge-stop-bar>
              <button type="button" className="btn stop" onClick={stop} disabled={!!blocked} data-bridge-stop data-own-stop="bridge">
                <LineIcon className="dt-ic" d={LINE_ICONS.stop} size={16} />
                STOP
              </button>
              <span className="dt-small-note">
                {session.card?.kind === 'running' && session.card.canStop
                  ? 'STOP ends this step, then the procedure.'
                  : 'STOP ends the procedure. A running step that Kinetic cannot stop keeps going until the Driver Station STOP.'}
              </span>
            </div>
          )}

          {confirmCard && (
            <ConfirmCard
              key={String(confirmCard.requestId)}
              card={confirmCard}
              acked={s.ackedFor === confirmCard.requestId}
              disabled={!!blocked || s.busy === 'send'}
              blockedReason={blocked}
              onAck={(on) => useBridge.setState({ ackedFor: on ? confirmCard.requestId : null })}
              onContinue={(id) => void send((api) => api.confirm(id))}
              onKinetic={pickKineticTest}
            />
          )}
          {session.card?.kind === 'inputs' && (
            <InputsCard key={String(session.card.requestId)} card={session.card} disabled={!!blocked || s.busy === 'send'} onSend={(id, values) => void send((api) => api.inputs(id, values))} />
          )}
          {session.card?.kind === 'running' && <RunningCard card={session.card} />}

          {session.steps.length > 0 && (
            <section className="dt-bridge-steps" aria-label="Steps so far" data-bridge-steps>
              <h3 className="dt-sub-title">Steps so far</h3>
              <ol>
                {session.steps.map((name, i) => {
                  const status = bridgeStepStatus(session, i);
                  return (
                    <li key={`${i}-${name}`} className={`dt-check ${status === 'stopped' ? 'dt-check-unknown' : 'dt-check-ok'}`} data-bridge-step={status}>
                      <LineIcon className="dt-ic" d={STEP_ICON[status]} size={14} />
                      <span>
                        {name}
                        {status === 'stopped' ? <span className="dt-estimator">Stopped before it finished</span> : <span className="sr-only">{status === 'current' ? ', current step' : ', done'}</span>}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          {session.results && <ResultsCard session={session} testActive={testActive} />}

          {!live && <ProcedurePicker host={host} disabled={!!blocked} onList={() => void listTuners()} onStart={start} />}
        </>
      )}
    </div>
  );
}
