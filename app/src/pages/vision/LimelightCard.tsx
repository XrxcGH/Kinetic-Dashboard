// The Vision page's Limelight card: status (temperature, CPU, fps, and the
// pipeline), the pipeline list from pipeline-atindex with Switch (practice only, confirmed first; while an OpMode is in
// INIT or running the question names the pipeline it may expect, and the card switches back when the user leaves the
// page or the OpMode stops: pipelineGuard.ts), Capture snapshot,
// the live results table, and links to the Limelight web pages the robot forwards.  Every request goes through the
// robot's Limelight proxy (limelightApi.ts); while competition mode is on the card says the proxy is off and sends
// nothing.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { robotHttpUrl, robotUrl } from '../../robot/robotUrls';
import { robotRequestsBlocked, useRobot } from '../../robot/store';
import { HeadButton, InlineState, PanelCard, Stat } from '../../components/panelKit';
import { Callout } from '../../components/pageKit';
import { COMPETITION_SETTINGS_PLACE } from '../../components/notConnected';
import { Icon } from '../../components/icons';
import { askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { openExternal } from '../../lib/ipc';
import {
  LIMELIGHT_LINES,
  createLimelightClient,
  listPipelines,
  parseResults,
  parseStatus,
  pipelineTypeLabel,
  type LimelightAnswer,
  type LimelightClient,
  type LimelightFailure,
  type LimelightPipeline,
} from './limelightApi';
import {
  NO_GUARD,
  afterRestore,
  afterSwitch,
  expectedPipeline,
  observeActive,
  offersRestore,
  opModeActive,
  opModeStopped,
  pendingNote,
  readRestoreSetting,
  restoreLabel,
  restoreTarget,
  restoredText,
  switchQuestion,
  writeRestoreSetting,
  type PipelineGuard,
} from './pipelineGuard';
import { convertPose, frameLabel, posePartsText, rawPoseText } from '../../widgets/special/limelightPose';
import { useDisplayFrame } from '../../widgets/special/useDisplayFrame';
import { fixed } from '../../lib/num';
import { HeadingWarning, useHeadingNotTaken } from './HeadingWarning';
import './vision.css';

/** How often the card reads the status and the results while it is on screen, milliseconds. */
const STATUS_MS = 2000;
const RESULTS_MS = 500;
/** The Limelight web pages the robot forwards (LimelightLink): settings on 5801, the camera stream on 5800. */
const WEB_UI_PORT = 5801;
const STREAM_PORT = 5800;

let shared: LimelightClient | null = null;
/** The one client of the app: requests through the robot (robotHttpUrl), none in competition mode. */
function client(): LimelightClient {
  return (shared ??= createLimelightClient({ url: robotHttpUrl, blocked: () => robotRequestsBlocked() }));
}

/**
 * Reads `read` now and then every `ms` while `on` (one request at a time, none while the window is hidden).  A `busy`
 * answer keeps the last good one: another view of the same robot asked at the same moment.
 */
function usePolled<T>(read: () => Promise<LimelightAnswer<T>>, ms: number, on: boolean): [LimelightAnswer<T> | null, () => void] {
  const [answer, setAnswer] = useState<LimelightAnswer<T> | null>(null);
  const readRef = useRef(read);
  readRef.current = read;
  const [kick, setKick] = useState(0);
  useEffect(() => {
    if (!on) {
      setAnswer(null);
      return;
    }
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      if (!alive) return;
      if (document.visibilityState !== 'hidden') {
        const a = await readRef.current();
        if (!alive) return;
        setAnswer((prev) => (!a.ok && a.failure === 'busy' && prev?.ok ? prev : a));
      }
      if (alive) timer = window.setTimeout(() => void tick(), ms);
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [on, ms, kick]);
  return [answer, useCallback(() => setKick((k) => k + 1), [])];
}

const STATE_TITLE: Partial<Record<LimelightFailure, string>> = {
  noProxy: 'No Limelight proxy on this robot',
  unavailable: 'Limelight proxy is off',
  forbidden: 'The robot refused the request',
  timeout: 'The robot did not answer in time',
  network: 'The robot did not answer',
};

const fmt = (v: number | null | undefined, digits = 1, unit = '') => (v == null ? '–' : `${fixed(v, digits)}${unit}`);

/** A pipeline with no name of its own: no description, or the Limelight's default "Pipeline_Name". */
const unnamedPipeline = (p: LimelightPipeline) => !p.desc.trim() || p.desc.trim() === 'Pipeline_Name';

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The switch dialog's checkbox: switch back to the pipeline the OpMode may expect (remembered on this laptop). */
function RestoreCheck({ pipeline, initial, onChange }: { pipeline: number; initial: boolean; onChange(on: boolean): void }) {
  const [on, setOn] = useState(initial);
  return (
    <label className="checkbox vp-restore-check">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          setOn(e.target.checked);
          onChange(e.target.checked);
        }}
      />
      {restoreLabel(pipeline)}
    </label>
  );
}

/** The Limelight's robot pose (always in the FTC frame) in the dashboard's field frame, named; as sent in the tooltip. */
function LimelightPose({ pose }: { pose: { xIn: number; yIn: number; headingDeg: number } }) {
  const { frame, size } = useDisplayFrame();
  const raw = [pose.xIn, pose.yIn, (pose.headingDeg * Math.PI) / 180];
  return (
    <p className="hint vp-ll-note" title={rawPoseText(raw, 'ftc')}>
      Robot pose from the Limelight ({frameLabel(frame)} frame): {posePartsText(convertPose(raw, 'ftc', frame, size)).join(', ')}
    </p>
  );
}

export default function LimelightCard() {
  const headingOld = useHeadingNotTaken();
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  const blocked = useRobot(robotRequestsBlocked);
  const on = connected && !blocked;

  const [statusAnswer, refreshStatus] = usePolled(() => client().get('status'), STATUS_MS, on);
  const status = statusAnswer?.ok ? parseStatus(statusAnswer.data) : null;
  const reachable = !!status;
  const [resultsAnswer] = usePolled(() => client().get('results'), RESULTS_MS, on && reachable);
  const results = resultsAnswer?.ok ? parseResults(resultsAnswer.data) : null;

  const [pipes, setPipes] = useState<LimelightAnswer<LimelightPipeline[]> | null>(null);
  const loadingPipes = useRef(false);
  const loadPipes = useCallback(async () => {
    if (loadingPipes.current) return;
    loadingPipes.current = true;
    try {
      setPipes(await listPipelines(client()));
    } finally {
      loadingPipes.current = false;
    }
  }, []);
  useEffect(() => {
    if (!on || !reachable) {
      if (!on) setPipes(null);
      return;
    }
    if (pipes == null) void loadPipes();
  }, [on, reachable, pipes, loadPipes]);

  const [busy, setBusy] = useState<'switch' | 'snapshot' | null>(null);
  // Unnamed pipelines (no description, or the Limelight's default "Pipeline_Name") fold away behind one button.
  const [showUnnamed, setShowUnnamed] = useState(false);

  // The pipeline guard (pipelineGuard.ts): the pipeline to restore, and the one Kinetic switched to.
  const active = status?.pipelineIndex ?? null;
  const [guard, setGuard] = useState<PipelineGuard>(NO_GUARD);
  const guardRef = useRef<PipelineGuard>(NO_GUARD);
  const setGuardBoth = useCallback((g: PipelineGuard) => {
    guardRef.current = g;
    setGuard(g);
  }, []);
  const activeRef = useRef<number | null>(null);
  const restoreOn = useRef(readRestoreSetting(storage()));
  useEffect(() => {
    if (active == null) return;
    activeRef.current = active;
    const next = observeActive(guardRef.current, active);
    if (next !== guardRef.current) setGuardBoth(next);
  }, [active, setGuardBoth]);

  // Switch back to the remembered pipeline (when the page is left, or the OpMode stops), with a toast.
  const mounted = useRef(true);
  const restore = useCallback(async () => {
    const g = guardRef.current;
    const target = restoreTarget(g, { restoreOn: restoreOn.current, blocked: robotRequestsBlocked(), active: activeRef.current });
    if (g.switchedTo == null) return;
    setGuardBoth(afterRestore(g));
    // Not connected (the robot restarted or left): nothing can reach the Limelight, and the robot code sets its own
    // pipeline when it starts again.
    const st = useRobot.getState();
    if (target == null || st.status !== 'connected' || st.source !== 'live') return;
    const a = await client().post('pipeline-switch', { index: target });
    if (a.ok) {
      activeRef.current = target;
      notify(restoredText(target), 'ok');
    } else notify(`Could not restore pipeline ${target}. ${a.message}`, 'err');
    if (mounted.current) refreshStatus();
  }, [refreshStatus, setGuardBoth]);
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void restoreRef.current();
    };
  }, []);
  const opRunning = useRobot((s) => opModeActive(s.opModeState));
  const wasRunning = useRef(opRunning);
  useEffect(() => {
    if (opModeStopped(wasRunning.current, opRunning)) void restoreRef.current();
    wasRunning.current = opRunning;
  }, [opRunning]);

  const switchTo = async (p: LimelightPipeline) => {
    if (robotRequestsBlocked()) return;
    const running = opModeActive(useRobot.getState().opModeState);
    const expected = expectedPipeline(guardRef.current, activeRef.current);
    const q = switchQuestion(p.index, expected, running, p.desc || undefined);
    let keep = restoreOn.current;
    const offer = offersRestore(p.index, expected);
    const ok = await askConfirm({
      title: q.title,
      message: (
        <div className="vp-switch-ask">
          <p>{q.message}</p>
          {offer && <RestoreCheck pipeline={expected} initial={keep} onChange={(on) => (keep = on)} />}
        </div>
      ),
      okLabel: 'Switch',
      focusCancel: true,
    });
    if (!ok || robotRequestsBlocked()) return;
    if (offer && keep !== restoreOn.current) {
      restoreOn.current = keep;
      writeRestoreSetting(storage(), keep);
    }
    const from = activeRef.current;
    setBusy('switch');
    const a = await client().post('pipeline-switch', { index: p.index });
    setBusy(null);
    if (a.ok) {
      setGuardBoth(afterSwitch(guardRef.current, from, p.index));
      activeRef.current = p.index;
      notify(`The Limelight switched to pipeline ${p.index}.`, 'ok');
    } else notify(a.message, 'err');
    refreshStatus();
  };
  // The pipeline a restore would go back to now (none once the robot code has moved the pipeline itself).
  const pending = restoreTarget(guard, { restoreOn: restoreOn.current, blocked, active });

  const snapshot = async () => {
    setBusy('snapshot');
    const a = await client().post('capture-snapshot');
    setBusy(null);
    if (a.ok) notify('The Limelight saved a snapshot of its camera image.', 'ok');
    else notify(a.message, 'err');
  };

  const refreshAll = () => {
    refreshStatus();
    setPipes(null);
  };

  let body: ReactNode;
  if (blocked) {
    body = (
      <div data-ll="off">
        <Callout kind="info" icon="stopSign" role="status">
          {LIMELIGHT_LINES.competition} Turn it off in {COMPETITION_SETTINGS_PLACE} to use this card.
        </Callout>
      </div>
    );
  } else if (!connected) {
    body = <InlineState kind="offline" title="Not connected" hint="Connect to the robot to see the Limelight’s status, pipelines, and results." what="its Limelight" />;
  } else if (!statusAnswer) {
    body = <InlineState kind="waiting" title="Asking the Limelight" hint="Reading its status through the robot." />;
  } else if (!statusAnswer.ok || !status) {
    const failure = statusAnswer.ok ? 'badAnswer' : statusAnswer.failure;
    const line = statusAnswer.ok ? LIMELIGHT_LINES.badAnswer : statusAnswer.message;
    body = (
      <div className="vp-ll-state" data-ll="error" data-failure={failure}>
        <InlineState kind={failure === 'noProxy' ? 'missing' : 'error'} title={STATE_TITLE[failure] ?? 'The Limelight did not answer'} hint={line} />
        <button type="button" className="btn small" onClick={refreshAll}>
          <Icon name="refresh" size={14} /> Try again
        </button>
      </div>
    );
  } else {
    const activeIndex = status.pipelineIndex;
    // Named pipelines and the active one show; the unnamed rest fold behind one button.
    const pipeList = pipes?.ok ? pipes.data : [];
    const folded = pipeList.filter((p) => p.index !== activeIndex && unnamedPipeline(p)).length;
    const shownPipes = showUnnamed ? pipeList : pipeList.filter((p) => p.index === activeIndex || !unnamedPipeline(p));
    body = (
      <div className="vp-ll">
        <div className="vp-ll-block" data-ll="status">
          <div className="sp-stats dense">
            <Stat label="Temperature" title="The Limelight’s temperature">
              {fmt(status.temp, 1, ' °C')}
            </Stat>
            <Stat label="CPU" title="The Limelight’s CPU use">
              {fmt(status.cpu, 0, '%')}
            </Stat>
            <Stat label="Camera rate" title="Frames the pipeline processes each second">
              {fmt(status.fps, 0)}
            </Stat>
            <Stat label="Pipeline" title={`The active pipeline: ${pipelineTypeLabel(status.pipelineType)}`}>
              {activeIndex == null ? '–' : activeIndex}
            </Stat>
          </div>
          {status.simulated && <p className="hint vp-ll-note">The simulator’s demo Limelight: these values are made up.</p>}
        </div>

        <div className="vp-ll-grid">
          <section className="vp-ll-block" aria-labelledby="vp-ll-pipes" data-ll="pipelines">
            <h3 id="vp-ll-pipes" className="vp-ll-title">
              Pipelines
            </h3>
            <p className="hint vp-ll-note">Switching is for practice only. Robot code may switch it back.</p>
            {pending != null && (
              <p className="hint vp-ll-note" role="status">
                {pendingNote(pending)}
              </p>
            )}
            {pipes == null ? (
              <InlineState kind="waiting" title="Reading the pipelines" hint="One at a time, through the robot." />
            ) : !pipes.ok ? (
              <InlineState kind="error" title="No pipeline list" hint={pipes.message} />
            ) : (
              <ul className="vp-pipes">
                {shownPipes.map((p) => {
                  const isActive = p.index === activeIndex;
                  return (
                    <li key={p.index} className={`vp-pipe ${isActive ? 'active' : ''}`}>
                      <span className="vp-pipe-index mono">{p.index}</span>
                      <span className="vp-pipe-text">
                        <span className="vp-pipe-desc">{unnamedPipeline(p) ? `Pipeline ${p.index}` : p.desc}</span>
                        <span className="hint">{pipelineTypeLabel(p.type)}</span>
                      </span>
                      {isActive ? (
                        <span className="badge ok">
                          <Icon name="check" size={12} /> Active
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="btn small"
                          disabled={busy != null}
                          onClick={() => void switchTo(p)}
                          aria-label={`Switch the Limelight to pipeline ${p.index}`}
                          title="Practice only: robot code may switch it back"
                        >
                          Switch
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {folded > 0 && (
              <button type="button" className="btn small ghost vp-pipes-more" aria-expanded={showUnnamed} onClick={() => setShowUnnamed((v) => !v)}>
                <Icon name="chevron" size={14} className="vp-pipes-chev" />
                {showUnnamed ? 'Hide unnamed pipelines' : `Show ${folded} unnamed pipeline${folded === 1 ? '' : 's'}`}
              </button>
            )}
          </section>

          <section className="vp-ll-block" aria-labelledby="vp-ll-results" data-ll="results">
            <h3 id="vp-ll-results" className="vp-ll-title">
              Live results
            </h3>
            {!results ? (
              <InlineState
                kind={resultsAnswer && !resultsAnswer.ok ? 'error' : 'waiting'}
                title={resultsAnswer && !resultsAnswer.ok ? 'No results' : 'Reading the results'}
                hint={resultsAnswer && !resultsAnswer.ok ? resultsAnswer.message : 'Twice a second, through the robot.'}
              />
            ) : (
              <>
                <div className="sp-stats dense">
                  <Stat label="Target" title="Whether the pipeline sees a target">
                    {results.valid ? '✓ Yes' : '✕ No'}
                  </Stat>
                  <Stat label="tx" title="Horizontal angle to the target, degrees">
                    {results.valid ? fmt(results.tx, 1, '°') : '–'}
                  </Stat>
                  <Stat label="ty" title="Vertical angle to the target, degrees">
                    {results.valid ? fmt(results.ty, 1, '°') : '–'}
                  </Stat>
                  <Stat label="Latency" title="Pipeline and capture latency, milliseconds">
                    {fmt(results.latencyMs, 0, ' ms')}
                  </Stat>
                </div>
                {results.robotPose && <LimelightPose pose={results.robotPose} />}
                {results.tags.length ? (
                  <div className="table-box vp-table-box">
                    <table className="table vp-table">
                      <caption className="sp-sr-only">AprilTags the Limelight sees</caption>
                      <thead>
                        <tr>
                          <th scope="col">Tag</th>
                          <th scope="col">Family</th>
                          <th scope="col">tx</th>
                          <th scope="col">ty</th>
                          <th scope="col">Area</th>
                        </tr>
                      </thead>
                      <tbody>
                        {results.tags.map((t, i) => (
                          <tr key={`${t.id}-${i}`}>
                            <td className="mono">{t.id}</td>
                            <td>{t.family || '–'}</td>
                            <td className="mono">{fmt(t.tx, 1, '°')}</td>
                            <td className="mono">{fmt(t.ty, 1, '°')}</td>
                            <td className="mono">{fmt(t.ta, 2, ' %')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="hint vp-ll-note">{results.valid ? 'A target, but no AprilTags in the answer.' : 'No target in view.'}</p>
                )}
              </>
            )}
          </section>
        </div>

        <div className="vp-ll-actions">
          <button type="button" className="btn" disabled={busy != null} onClick={() => void snapshot()} title="Save the current camera image on the Limelight, to build pipelines from later">
            <Icon name="camera" size={15} /> Capture snapshot
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={() => openExternal(robotUrl(WEB_UI_PORT), (e) => notify(String(e), 'err'))}
            title="The Limelight’s own settings pages, forwarded by the robot, in your browser"
          >
            <Icon name="external" size={15} /> Limelight web pages
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={() => openExternal(robotUrl(STREAM_PORT), (e) => notify(String(e), 'err'))}
            title="The Limelight’s camera stream, forwarded by the robot, in your browser"
          >
            <Icon name="video" size={15} /> Camera stream
          </button>
        </div>
      </div>
    );
  }

  return (
    <PanelCard
      icon="eye"
      title="Limelight"
      className="vp-card"
      actions={on ? <HeadButton icon="rotate" label="Read the Limelight again" onClick={refreshAll} /> : undefined}
    >
      <div className="vp-ll">
        {/* in every state: a camera that hangs does not answer this card either */}
        {on && headingOld && <HeadingWarning />}
        {body}
      </div>
    </PanelCard>
  );
}
